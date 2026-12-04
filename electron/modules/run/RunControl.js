// electron/modules/run/RunControl.js
import { getRunSession, updateRunSession, addRunEvent, listRunSlurmJobs, upsertRunSlurmJob, listRunSamples, listRunTasks, updateRunSample, updateRunTask } from '../../services/runDatabase/index.js';
import { sendControllerAction } from './RunControllerClient.js';
import { refreshRun } from './RunMonitor.js';
import { cancelSlurmJob, submitSampleJob, waitForSlurmJobEnd } from './RunSlurm.js';
import { readRemoteJson, writeRemoteJson, runRemote, shQuote } from './RunSsh.js';
import { resolveRemoteNode, CONTROLLER_VERSION } from './RunLauncher.js';
import { reportRunStage } from './RunStage.js';
import { getSoftwareRun } from '../../services/database/repositories/SoftwareRunRepository.js';

const sampleForceTimers = new Map();

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function alivePids(pids) {
    const list = [...new Set(pids.map(Number).filter((pid) => pid > 0))];
    if (list.length === 0) return [];
    const script = list
        .map((pid) => `kill -0 ${pid} 2>/dev/null && echo ${pid}`)
        .join('; ');
    const result = await runRemote(script).catch(() => null);
    return String(result?.stdout || '')
        .split(/\s+/)
        .map(Number)
        .filter((pid) => pid > 0);
}

async function killProcesses(pids) {
    const list = [...new Set(pids.map(Number).filter((pid) => pid > 0))];
    if (list.length === 0) return;
    const states = list.map((pid) => `${pid}`).join(' ');
    const script = [
        `for p in ${states}; do`,
        '  kill -TERM "-$p" 2>/dev/null || kill -TERM "$p" 2>/dev/null || true',
        'done',
        'sleep 1',
        `for p in ${states}; do`,
        '  kill -KILL "-$p" 2>/dev/null || kill -KILL "$p" 2>/dev/null || true',
        'done',
    ].join('\n');
    await runRemote(script).catch(() => {});
}

async function requireRun(id) {
    const session = await getRunSession(id);
    if (session) return session;
    const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
    const bySource = await getRunSessionBySource(id);
    if (bySource) return bySource;
    throw new Error('运行记录不存在');
}

async function clearSampleTaskDirs(session, sampleKey) {
    const plan = session.plan_json;
    if (!plan || !Array.isArray(plan.samples)) return;
    const sample = plan.samples.find((item) => item.sampleKey === sampleKey);
    const root = String(session.remote_root || session.config_json?.intermediate_dir || '').replace(/\/+$/, '');
    if (!sample || !root) return;
    const state = await readRemoteJson(`${root}/state.json`, null).catch(() => null);
    const sampleState = state?.samples?.[sampleKey];
    for (const task of sample.tasks || []) {
        if (task.kind === 'reference') continue;
        const taskState = sampleState?.tasks?.[task.taskKey];
        if (taskState?.status === 'completed') continue;
        const dir = `${root}/samples/${sample.dirName}/tasks/${task.dirName}`;
        await runRemote(`rm -rf ${shQuote(dir)}`).catch(() => {});
    }
}

async function forceCancelRun(id) {
    const session = await getRunSession(id);
    if (!session) return false;
    // 只处理仍在取消流程中的运行，用户重新执行后不能再用旧的取消兜底杀进程
    if (!['canceling', 'canceled'].includes(session.status)) return false;
    if (session.status === 'completed') {
        reportRunStage(session.source_run_id, id, '终止完成', '运行已自然完成', 'cancel');
        return true;
    }
    const sourceRunId = session.source_run_id;
    const root = session.remote_root || session.config_json?.intermediate_dir || '';
    if (session.mode === 'slurm' && root) {
        const jobs = await readRemoteJson(`${root}/slurm/jobs.json`, {}).catch(() => ({}));
        for (const job of Object.values(jobs || {})) {
            if (job?.jobId) await runRemote(`scancel ${shQuote(String(job.jobId))}`).catch(() => {});
        }
        const gpuJobs = await readRemoteJson(`${root}/slurm/gpu-jobs.json`, {}).catch(() => ({}));
        for (const job of Object.values(gpuJobs || {})) {
            if (job?.jobId) await runRemote(`scancel ${shQuote(String(job.jobId))}`).catch(() => {});
        }
    }
    const pids = new Set();
    if (Number(session.controller_pid) > 0) pids.add(Number(session.controller_pid));
    let state = null;
    if (root) {
        const lock = await readRemoteJson(`${root}/controller.lock`, null).catch(() => null);
        if (Number(lock?.pid) > 0) pids.add(Number(lock.pid));
        state = await readRemoteJson(`${root}/state.json`, null).catch(() => null);
        for (const sample of Object.values(state?.samples || {})) {
            for (const task of Object.values(sample?.tasks || {})) {
                if (Number(task?.pid) > 0) pids.add(Number(task.pid));
            }
        }
    }

    reportRunStage(sourceRunId, id, '强制终止远程进程', pids.size > 0 ? `PID ${[...pids].join(', ')}` : '未发现运行中进程', 'cancel');
    await killProcesses([...pids]);
    let alive = await alivePids([...pids]);
    if (alive.length > 0) {
        await sleep(1200);
        await killProcesses(alive);
        alive = await alivePids(alive);
    }
    if (alive.length > 0) {
        reportRunStage(sourceRunId, id, '终止失败', `远程进程仍在运行: ${alive.join(', ')}`, 'cancel');
        await updateRunSession(id, {
            status: 'unknown',
            error: `终止未完成：远程进程仍在运行 (${alive.join(', ')})`,
        }).catch(() => {});
        await addRunEvent({ runId: id, type: 'run_cancel_failed', payload: { alive } }).catch(() => {});
        return false;
    }

    const now = Date.now();
    if (root) {
        const statePath = `${root}/state.json`;
        const finalState = state || await readRemoteJson(statePath, null).catch(() => null);
        if (finalState) {
            finalState.status = 'canceled';
            finalState.finishedAt = now;
            finalState.finished_at = now;
            finalState.error = null;
            for (const sample of Object.values(finalState.samples || {})) {
                if (!['completed', 'failed', 'canceled'].includes(sample.status)) {
                    sample.status = 'canceled';
                    sample.finishedAt = now;
                    sample.error = null;
                }
                for (const task of Object.values(sample.tasks || {})) {
                    if (['completed', 'failed', 'canceled'].includes(task.status)) continue;
                    task.status = 'canceled';
                    task.finishedAt = now;
                    task.error = '已终止';
                }
            }
            await writeRemoteJson(statePath, finalState).catch(() => {});
        }
    }
    for (const sample of await listRunSamples(id)) {
        if (['completed', 'failed', 'canceled'].includes(sample.status)) continue;
        await updateRunSample(sample.id, { status: 'canceled', finished_at: now }).catch(() => {});
    }
    for (const task of await listRunTasks(id)) {
        if (['completed', 'failed', 'canceled'].includes(task.status)) continue;
        await updateRunTask(task.id, {
            status: 'canceled',
            finished_at: now,
            error: '已终止',
        }).catch(() => {});
    }
    await updateRunSession(id, {
        status: 'canceled',
        finished_at: now,
        last_heartbeat_at: now,
        error: null,
    }).catch(() => {});
    await addRunEvent({ runId: id, type: 'run_canceled_forced' }).catch(() => {});
    reportRunStage(sourceRunId, id, '终止完成', '远程进程已确认结束', 'cancel');
    return true;
}

async function watchCancellation(id) {
    const session = await getRunSession(id);
    const sourceRunId = session?.source_run_id || '';
    for (let second = 1; second <= 5; second += 1) {
        await sleep(1000);
        const latest = await getRunSession(id);
        if (!latest) return;
        if (latest.status === 'canceled') {
            await forceCancelRun(id).catch(() => false);
            return;
        }
        if (['completed', 'failed'].includes(latest.status)) return;
        reportRunStage(sourceRunId, id, '等待任务退出', `已等待 ${second} 秒`, 'cancel');
    }
    reportRunStage(sourceRunId, id, '等待超时，准备强制终止', '', 'cancel');
    await forceCancelRun(id).catch(() => false);
}

async function forceCancelSample(id, sampleKey) {
    const session = await getRunSession(id);
    if (!session || (session.mode === 'slurm' && session.controller_instance !== 'orchestrator')) return;
    const sourceRunId = session.source_run_id || '';
    const root = session.remote_root || session.config_json?.intermediate_dir || '';
    if (!root) return;
    if (session.mode === 'slurm') {
        const jobs = await readRemoteJson(`${root}/slurm/jobs.json`, {}).catch(() => ({}));
        const job = jobs?.[sampleKey] || Object.values(jobs || {}).find((item) => item?.sampleKey === sampleKey);
        if (job?.jobId) await runRemote(`scancel ${shQuote(String(job.jobId))}`).catch(() => {});
        const gpuJobs = await readRemoteJson(`${root}/slurm/gpu-jobs.json`, {}).catch(() => ({}));
        for (const gpuJob of Object.values(gpuJobs || {})) {
            if (gpuJob?.sampleKey === sampleKey && gpuJob?.jobId) {
                await runRemote(`scancel ${shQuote(String(gpuJob.jobId))}`).catch(() => {});
            }
        }
    }
    const now = Date.now();
    const statePath = `${root}/state.json`;
    const state = await readRemoteJson(statePath, null).catch(() => null);
    const sampleState = state?.samples?.[sampleKey];
    const pids = Object.values(sampleState?.tasks || {})
        .map((task) => Number(task?.pid))
        .filter((pid) => pid > 0);
    reportRunStage(sourceRunId, id, '强制终止样本进程', pids.length > 0 ? `PID ${pids.join(', ')}` : '', 'cancel');
    await killProcesses(pids);
    let alive = await alivePids(pids);
    if (alive.length > 0) {
        await sleep(1200);
        await killProcesses(alive);
        alive = await alivePids(alive);
    }
    if (alive.length > 0) {
        reportRunStage(sourceRunId, id, '终止失败', `样本进程仍在运行: ${alive.join(', ')}`, 'cancel');
        return;
    }
    if (sampleState) {
        sampleState.status = 'canceled';
        sampleState.finishedAt = now;
        sampleState.error = null;
        for (const taskState of Object.values(sampleState.tasks || {})) {
            if (['completed', 'failed', 'canceled'].includes(taskState.status)) continue;
            taskState.status = 'canceled';
            taskState.finishedAt = now;
            taskState.error = '已终止';
        }
        await writeRemoteJson(statePath, state).catch(() => {});
    }
    const samples = await listRunSamples(id);
    const sample = samples.find((item) => item.sample_key === sampleKey);
    if (sample) {
        await updateRunSample(sample.id, { status: 'canceled', finished_at: now, error: null }).catch(() => {});
        const tasks = await listRunTasks(id);
        for (const task of tasks.filter((item) => item.sample_id === sample.id)) {
            if (['completed', 'failed', 'canceled'].includes(task.status)) continue;
            await updateRunTask(task.id, { status: 'canceled', finished_at: now, error: '已终止' }).catch(() => {});
        }
    }
    await addRunEvent({ runId: id, type: 'sample_canceled_forced', payload: { sampleKey } }).catch(() => {});
    reportRunStage(sourceRunId, id, '终止完成', `样本 ${sampleKey} 已结束`, 'cancel');
}

export async function cancelRun(id) {
    const session = await requireRun(id);
    if (session.mode === 'slurm' && session.controller_instance !== 'orchestrator') {
        const jobs = await listRunSlurmJobs(session.id);
        await Promise.all(jobs.map(async (job) => {
            if (['completed', 'failed', 'canceled'].includes(job.status)) return;
            await cancelSlurmJob(job.slurm_job_id).catch(() => {});
            await upsertRunSlurmJob({ ...job, status: 'canceled', finished_at: Date.now() }).catch(() => {});
        }));
        await updateRunSession(id, { status: 'canceling' });
        await addRunEvent({ runId: id, type: 'run_cancel_requested' });
        return getRunSession(id);
    }
    reportRunStage(session.source_run_id, id, '发送终止请求', session.remote_root || '', 'cancel');
    await sendControllerAction(session.remote_root, 'cancel', { revision: Date.now() });
    await updateRunSession(id, { status: 'canceling' });
    await addRunEvent({ runId: id, type: 'run_cancel_requested' });
    reportRunStage(session.source_run_id, id, '等待任务退出', '已发送终止请求', 'cancel');
    const watcher = watchCancellation(id);
    watcher.catch(() => {});
    return getRunSession(id);
}

export async function cancelSampleRun(id, sampleKey) {
    const session = await requireRun(id);
    if (!sampleKey) throw new Error('缺少样本标识');
    if (session.mode === 'slurm' && session.controller_instance !== 'orchestrator') {
        const jobs = await listRunSlurmJobs(session.id);
        const job = jobs.find((item) => item.sample_key === sampleKey);
        if (job) {
            if (['completed', 'failed', 'canceled'].includes(job.status)) return getRunSession(id);
            if (job.slurm_job_id) await cancelSlurmJob(job.slurm_job_id).catch(() => {});
            await upsertRunSlurmJob({ ...job, status: 'canceled', finished_at: Date.now() }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'sample_cancel_requested', payload: { sampleKey } });
        return getRunSession(id);
    }
    reportRunStage(session.source_run_id, id, '发送终止样本请求', `样本 ${sampleKey}`, 'cancel');
    await sendControllerAction(session.remote_root, 'cancel-sample', {
        sampleKey,
        revision: Date.now(),
    });
    await addRunEvent({ runId: id, type: 'sample_cancel_requested', payload: { sampleKey } });
    reportRunStage(session.source_run_id, id, '等待样本任务退出', `样本 ${sampleKey}`, 'cancel');
    const timerKey = `${id}:${sampleKey}`;
    if (sampleForceTimers.has(timerKey)) clearTimeout(sampleForceTimers.get(timerKey));
    const forceTimer = setTimeout(() => {
        sampleForceTimers.delete(timerKey);
        void forceCancelSample(id, sampleKey).catch(() => {});
    }, 4000);
    forceTimer.unref?.();
    sampleForceTimers.set(timerKey, forceTimer);
    return getRunSession(id);
}

function rerunTaskKeys(sample, taskKey) {
    const keys = new Set([taskKey]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const task of sample.tasks || []) {
            if (keys.has(task.taskKey)) continue;
            if ((task.dependsOn || []).some((key) => keys.has(key))) {
                keys.add(task.taskKey);
                changed = true;
            }
        }
    }
    return keys;
}

async function removeRerunOutputs(session, sample, keys, wholeSample) {
    const root = String(session.remote_root || session.config_json?.intermediate_dir || '').replace(/\/+$/, '');
    if (!root || !sample) return;
    if (wholeSample) {
        await runRemote(`rm -rf -- ${shQuote(`${root}/samples/${sample.dirName}`)}`).catch(() => {});
        return;
    }
    for (const task of sample.tasks || []) {
        if (!keys.has(task.taskKey) || task.kind === 'reference') continue;
        const dir = `${root}/samples/${sample.dirName}/tasks/${task.dirName}`;
        await runRemote(`rm -rf -- ${shQuote(dir)}`).catch(() => {});
    }
}

async function rerunTarget(id, sampleKey, taskKey = '') {
    const session = await requireRun(id);
    const root = session.remote_root || session.config_json?.intermediate_dir || '';
    if (!root) throw new Error('该运行缺少远程目录，无法重新运行');
    const plan = session.plan_json;
    const sample = plan?.samples?.find((item) => item.sampleKey === sampleKey);
    if (!sample) throw new Error('计划中找不到该样本');
    const statePath = `${root}/state.json`;
    const state = await readRemoteJson(statePath, null).catch(() => null);
    const sampleState = state?.samples?.[sampleKey];
    if (!state || !sampleState) throw new Error('运行状态文件不存在，请重新开始运行');
    if (!taskKey && sampleState.status !== 'completed') throw new Error('只能重新运行已完成的样本');
    if (taskKey && sampleState.tasks?.[taskKey]?.status !== 'completed') throw new Error('只能重新运行已完成的步骤');
    if (taskKey && !(sample.tasks || []).some((task) => task.taskKey === taskKey)) {
        throw new Error('计划中找不到该步骤');
    }
    const wasSampleCompleted = sampleState.status === 'completed';
    const keys = taskKey ? rerunTaskKeys(sample, taskKey) : new Set((sample.tasks || []).map((task) => task.taskKey));

    await removeRerunOutputs(session, sample, keys, !taskKey);

    const dbSamples = await listRunSamples(id);
    const dbSample = dbSamples.find((item) => item.sample_key === sampleKey);
    const dbTasks = (await listRunTasks(id)).filter((task) => dbSample && task.sample_id === dbSample.id);
    if (dbSample) {
        await updateRunSample(dbSample.id, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            error: null,
        }).catch(() => {});
    }
    for (const task of dbTasks) {
        if (!keys.has(task.task_key)) continue;
        await updateRunTask(task.id, {
            status: 'pending',
            exit_code: null,
            started_at: null,
            finished_at: null,
            error: null,
        }).catch(() => {});
    }

    const action = taskKey ? 'rerun-task' : 'rerun-sample';
    const activeRun = ['running', 'preparing'].includes(state.status)
        && ['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(session.status);
    if (activeRun) {
        await sendControllerAction(root, action, {
            sampleKey,
            ...(taskKey ? { taskKey } : {}),
            revision: Date.now(),
        });
        await addRunEvent({
            runId: id,
            type: taskKey ? 'task_rerun_requested' : 'sample_rerun_requested',
            payload: { sampleKey, ...(taskKey ? { taskKey } : {}) },
        }).catch(() => {});
        return getRunSession(id);
    }

    sampleState.status = 'pending';
    sampleState.startedAt = null;
    sampleState.finishedAt = null;
    sampleState.error = null;
    for (const key of keys) {
        const taskState = sampleState.tasks?.[key];
        if (!taskState) continue;
        taskState.status = 'pending';
        taskState.pid = null;
        taskState.exitCode = null;
        taskState.startedAt = null;
        taskState.finishedAt = null;
        taskState.error = null;
    }
    state.status = 'running';
    state.finishedAt = null;
    state.error = null;
    await writeRemoteJson(statePath, state);
    await updateRunSession(id, {
        status: 'preparing',
        controller_instance: 'orchestrator',
        controller_version: CONTROLLER_VERSION,
        error: null,
        finished_at: null,
        completed_samples: wasSampleCompleted ? Math.max(0, Number(session.completed_samples || 0) - 1) : session.completed_samples,
        last_heartbeat_at: Date.now(),
    }).catch(() => {});
    await addRunEvent({
        runId: id,
        type: taskKey ? 'task_rerun_requested' : 'sample_rerun_requested',
        payload: { sampleKey, ...(taskKey ? { taskKey } : {}) },
    }).catch(() => {});
    const { restartRunController } = await import('./RunService.js');
    return restartRunController(id);
}

export async function rerunSample(id, sampleKey) {
    return rerunTarget(id, sampleKey, '');
}

export async function rerunTask(id, sampleKey, taskKey) {
    return rerunTarget(id, sampleKey, taskKey);
}

export async function retrySample(id, sampleKey) {
    const session = await requireRun(id);
    if (!sampleKey) throw new Error('缺少样本标识');
    const timerKey = `${id}:${sampleKey}`;
    if (sampleForceTimers.has(timerKey)) {
        clearTimeout(sampleForceTimers.get(timerKey));
        sampleForceTimers.delete(timerKey);
    }
    if (session.mode !== 'slurm' || session.controller_instance === 'orchestrator') {
        const root = session.remote_root || session.config_json?.intermediate_dir || '';
        if (!root) throw new Error('该运行缺少远程目录，无法重试');
        const active = ['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown'].includes(session.status);
        let scriptsByNode = null;
        if (session.source_run_id) {
            try {
                const record = await getSoftwareRun(session.source_run_id);
                const flow = record?.config?.flow_snapshot;
                if (flow) {
                    const { collectFlowScripts } = await import('./RunService.js');
                    const collected = collectFlowScripts(flow);
                    if (collected.size > 0) scriptsByNode = Object.fromEntries(collected);
                }
            } catch { /* use original plan scripts */ }
        }
        if (active) {
            const heartbeat = await readRemoteJson(`${root}/heartbeat.json`, null).catch(() => null);
            const heartbeatAlive = Number(heartbeat?.updatedAt) > 0
                && Date.now() - Number(heartbeat.updatedAt) < 30000;
            if (!heartbeatAlive) {
                throw new Error('Controller 无响应，为避免中断其他正在运行的样本，未执行重试');
            }
            // 先清空该样本中未完成任务的旧目录，避免旧输出/断链影响重试
            await clearSampleTaskDirs(session, sampleKey);
            // 运行中的样本只交给 Controller 重置和调度，应用不直接改远程 state.json，
            // 避免控制请求丢失时出现“数据库 pending、Controller 仍 canceled”的分裂状态
            await sendControllerAction(root, 'retry-sample', {
                sampleKey,
                revision: Date.now(),
                ...(scriptsByNode ? { scriptsByNode } : {}),
            });
            await addRunEvent({ runId: session.id, type: 'sample_retry_requested', payload: { sampleKey } });
            return getRunSession(session.id);
        }

        if (scriptsByNode) {
            const plan = session.plan_json;
            if (plan && Array.isArray(plan.samples)) {
                for (const sample of plan.samples) {
                    for (const task of sample.tasks || []) {
                        if (scriptsByNode[task.nodeId]) task.scripts = scriptsByNode[task.nodeId];
                    }
                }
                await updateRunSession(session.id, { plan_json: plan });
            }
        }

        await clearSampleTaskDirs(session, sampleKey);
        const statePath = `${root}/state.json`;
        const state = await readRemoteJson(statePath, null).catch(() => null);
        const sampleState = state?.samples?.[sampleKey];
        if (state && sampleState) {
            sampleState.status = 'pending';
            sampleState.startedAt = null;
            sampleState.finishedAt = null;
            sampleState.error = null;
            for (const taskState of Object.values(sampleState.tasks || {})) {
                if (taskState.status === 'completed') continue;
                taskState.status = 'pending';
                taskState.pid = null;
                taskState.exitCode = null;
                taskState.startedAt = null;
                taskState.finishedAt = null;
                taskState.error = null;
            }
            state.status = 'running';
            state.finishedAt = null;
            state.error = null;
            await writeRemoteJson(statePath, state);
        }
        const samples = await listRunSamples(session.id);
        const sample = samples.find((item) => item.sample_key === sampleKey);
        if (!sample) throw new Error('运行中找不到该样本');
        await updateRunSample(sample.id, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            error: null,
        });
        const tasks = await listRunTasks(session.id);
        for (const task of tasks.filter((item) => item.sample_id === sample.id)) {
            if (task.status === 'completed') continue;
            await updateRunTask(task.id, {
                status: 'pending',
                exit_code: null,
                started_at: null,
                finished_at: null,
                error: null,
            });
        }
        await addRunEvent({ runId: session.id, type: 'sample_retry_requested', payload: { sampleKey } });
        const { restartRunController } = await import('./RunService.js');
        return restartRunController(session.id);
    }
    const jobs = await listRunSlurmJobs(session.id);
    const job = jobs.find((item) => item.sample_key === sampleKey || item.sample_id === sampleKey);
    if (!job) throw new Error('该样本没有 Slurm 作业记录');
    const plan = session.plan_json || {};
    const sample = (plan.samples || []).find((item) => item.sampleKey === job.sample_key);
    if (!sample) throw new Error('运行计划中找不到该样本');
    if (job.slurm_job_id) {
        await cancelSlurmJob(job.slurm_job_id).catch(() => {});
        await waitForSlurmJobEnd(job.slurm_job_id, 6000).catch(() => {});
    }

    const state = await readRemoteJson(job.state_file, null).catch(() => null);
    if (state) {
        state.status = 'pending';
        state.finishedAt = null;
        state.error = null;
        const sampleState = state.samples?.[job.sample_key];
        if (sampleState) {
            sampleState.status = 'pending';
            sampleState.finishedAt = null;
            sampleState.error = null;
            for (const taskState of Object.values(sampleState.tasks || {})) {
                if (taskState.status !== 'completed') {
                    taskState.status = 'pending';
                    taskState.pid = null;
                    taskState.exitCode = null;
                    taskState.startedAt = null;
                    taskState.finishedAt = null;
                    taskState.error = null;
                }
            }
        }
        await writeRemoteJson(job.state_file, state);
    }

    const samples = await listRunSamples(session.id);
    const sampleRow = samples.find((item) => item.id === job.sample_id || item.sample_key === job.sample_key);
    if (sampleRow) {
        await updateRunSample(sampleRow.id, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            error: null,
        });
        const tasks = await listRunTasks(session.id);
        for (const task of tasks.filter((item) => item.sample_id === sampleRow.id && item.status !== 'completed')) {
            await updateRunTask(task.id, {
                status: 'pending',
                exit_code: null,
                started_at: null,
                finished_at: null,
                error: null,
            });
        }
    }

    const nodeBin = await resolveRemoteNode();
    const submitted = await submitSampleJob({
        session,
        sample,
        sampleId: job.sample_id,
        plan,
        config: session.config_json || {},
        runRoot: session.remote_root,
        controllerDir: session.controller_instance,
        nodeBin,
    });
    await upsertRunSlurmJob({ ...job, ...submitted, status: 'submitted', finished_at: null, error: '' });
    await updateRunSession(session.id, {
        status: 'running',
        finished_at: null,
        error: null,
    });
    await addRunEvent({ runId: session.id, sampleId: job.sample_id, type: 'sample_retry_requested', payload: { sampleKey: job.sample_key } });
    return getRunSession(session.id);
}

export async function requestRefresh(id) {
    return refreshRun(id);
}
