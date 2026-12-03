// electron/modules/run/RunService.js
import crypto from 'crypto';
import path from 'path';
import { getSoftwareRun, saveSoftwareRun } from '../../services/database/repositories/SoftwareRunRepository.js';
import { getCommandById } from '../../services/database/repositories/SoftwareCommandRepository.js';
import { getServerConnectId, getUserUuid } from '../../services/ssh/SSHConnectionPool.js';
import {
    createRunSession,
    getRunSession,
    getRunSessionBySource,
    findReusableRunSession,
    updateRunSession,
    createRunSamples,
    createRunTasks,
    createRunTaskDeps,
    listRunSamples,
    listRunTasks,
    updateRunSample,
    updateRunTask,
    getRunTask,
    upsertRunSlurmJob,
    listRunSlurmJobs,
    listRunEvents,
} from '../../services/runDatabase/index.js';
import { buildRunSnapshot } from './RunSnapshot.js';
import { buildRunPlan } from './RunPlanner.js';
import { validatePlan, validateRunRecord } from './RunValidation.js';
import { deployController, launchRunController, resolveRemoteNode } from './RunLauncher.js';
import { waitForController } from './RunControllerClient.js';
import { refreshRun } from './RunMonitor.js';
import { readRemoteJson, runRemote, shQuote, tailRemoteFile, writeRemoteJson, ensureRemoteDir } from './RunSsh.js';
import { submitSampleJob, cancelSlurmJob } from './RunSlurm.js';
import { addRunEvent } from '../../services/runDatabase/RunEventRepository.js';
import { reportRunStage } from './RunStage.js';

let deployedControllerDir = '';

function makeRunId() {
    return `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function makeSampleId(runId, index) {
    return `smp_${runId}_${index}`;
}

function buildRunSignature(plan = {}, inputFingerprint = '') {
    const canonical = {
        mode: plan.mode || 'direct',
        inputFingerprint,
        sampleCpus: plan.sampleCpus || 0,
        samples: (plan.samples || []).map((sample) => ({
            sampleKey: sample.sampleKey,
            inputs: sample.inputs || {},
            tasks: (sample.tasks || []).map((task) => ({
                logicalPath: task.logicalPath,
                command: task.command,
                links: task.links || [],
                placeholders: task.placeholders || {},
                dependsOn: task.dependsOn || [],
                cpu: task.cpu || 1,
            })),
        })),
    };
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function buildInputFingerprint(plan = {}) {
    const paths = new Set();
    for (const sample of plan.samples || []) {
        for (const value of Object.values(sample.inputs || {})) {
            const text = String(value || '');
            if (text.startsWith('/')) paths.add(text);
        }
        for (const task of sample.tasks || []) {
            for (const link of task.links || []) {
                if (link.target && String(link.target).startsWith('/')) {
                    paths.add(String(link.target));
                }
            }
        }
    }
    const list = [...paths].slice(0, 1000);
    if (list.length === 0) return '';
    try {
        const result = await runRemote(
            `stat -c '%n|%s|%Y' -- ${list.map(shQuote).join(' ')} 2>/dev/null || true`,
            { timeout: 30000 }
        );
        return String(result?.stdout || '').trim();
    } catch {
        return list.join('\n');
    }
}

export function collectFlowScripts(content, out = new Map()) {
    if (!content || typeof content !== 'object') return out;
    for (const node of content.nodes || []) {
        if (node?.id && Array.isArray(node.snapshot?.scripts) && node.snapshot.scripts.length > 0) {
            out.set(node.id, node.snapshot.scripts
                .filter((script) => script?.name)
                .map((script) => ({ name: String(script.name), content: String(script.content || '') })));
        }
        if (node?.snapshot) collectFlowScripts(node.snapshot, out);
    }
    return out;
}

async function clearIncompleteTaskDirs(root, plan, state) {
    if (!root || !plan || !state?.samples) return;
    for (const sample of plan.samples || []) {
        const sampleState = state.samples[sample.sampleKey];
        for (const task of sample.tasks || []) {
            if (task.kind === 'reference') continue;
            const taskState = sampleState?.tasks?.[task.taskKey];
            if (taskState?.status === 'completed' || taskState?.status === 'skipped') continue;
            const dir = `${root}/samples/${sample.dirName}/tasks/${task.dirName}`;
            await runRemote(`rm -rf ${shQuote(dir)}`).catch(() => {});
        }
    }
}

async function resumeRunSession(session) {
    const config = session.config_json || {};
    const root = session.remote_root || config.intermediate_dir || '';
    if (!root) throw new Error('运行缺少恢复目录');
    reportRunStage(session.source_run_id, session.id, '恢复运行状态', root);
    const statePath = path.posix.join(root, 'state.json');
    const controlPath = path.posix.join(root, 'control.json');
    let state = await readRemoteJson(statePath, null).catch(() => null);
    let plan = session.plan_json;
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Array.isArray(plan.samples)) {
        plan = buildRunPlan({ runId: session.id, config, snapshot: session.snapshot_json || {} });
    }
    if (Array.isArray(plan.samples) && plan.samples.length > 0) {
        plan.maxParallelSamples = Math.min(
            plan.samples.length,
            Math.max(1, Number(config.max_parallel_samples) || 1)
        );
        const sourceSample = plan.samples[0];
        for (const sample of plan.samples.slice(1)) {
            for (const task of sample.tasks || []) {
                if (task.kind !== 'reference' || task.referenceTaskKey) continue;
                const sourceTask = (sourceSample.tasks || []).find((item) => (
                    item.nodeId === task.nodeId && item.kind !== 'reference'
                ));
                if (sourceTask) task.referenceTaskKey = sourceTask.taskKey;
            }
        }
        for (const sample of plan.samples) {
            for (const task of sample.tasks || []) {
                if (task.kind !== 'branch' || task.sourceValue) continue;
                const sourceKey = String(
                    task.branchConfig?.sourceKey
                    || task.branchConfig?.branches?.[0]?.sourceKey
                    || ''
                );
                if (!sourceKey.startsWith('in:')) continue;
                const slotId = sourceKey.slice(3);
                const value = config.inputs?.[`input:${slotId}`] || config.inputs?.[slotId];
                if (value) {
                    task.sourceValue = String(value);
                    task.sourceSlotId = task.sourceSlotId || slotId;
                }
            }
        }
        const scriptsByNode = collectFlowScripts(session.snapshot_json?.flow || {});
        if (scriptsByNode.size > 0) {
            for (const sample of plan.samples) {
                for (const task of sample.tasks || []) {
                    if (Array.isArray(task.scripts) && task.scripts.length > 0) continue;
                    const scripts = scriptsByNode.get(task.nodeId);
                    if (scripts) task.scripts = scripts;
                }
            }
        }
    }
    if ((!state?.samples || state.runId !== plan.runId) && Array.isArray(plan.samples) && plan.samples.length > 0) {
        const [dbSamples, dbTasks] = await Promise.all([
            listRunSamples(session.id),
            listRunTasks(session.id),
        ]);
        const sampleStates = {};
        for (const sample of plan.samples) {
            const dbSample = dbSamples.find((item) => item.sample_key === sample.sampleKey);
            const tasks = {};
            for (const task of sample.tasks || []) {
                const dbTask = dbTasks.find((item) => item.task_key === task.taskKey);
                const taskStatus = ['completed', 'skipped'].includes(dbTask?.status)
                    ? dbTask.status
                    : 'pending';
                tasks[task.taskKey] = {
                    status: taskStatus,
                    exitCode: dbTask?.exit_code ?? null,
                    pid: null,
                    attempt: dbTask?.attempt || 0,
                    startedAt: dbTask?.started_at || null,
                    finishedAt: dbTask?.finished_at || null,
                    error: taskStatus === 'pending' ? null : (dbTask?.error || null),
                };
            }
            sampleStates[sample.sampleKey] = {
                status: dbSample?.status === 'completed' ? 'completed' : 'pending',
                startedAt: dbSample?.started_at || null,
                finishedAt: dbSample?.finished_at || null,
                tasks,
            };
        }
        state = {
            version: 1,
            runId: plan.runId,
            samples: sampleStates,
            status: 'pending',
            finishedAt: null,
            error: null,
        };
    }
    if (state?.samples) {
        for (const sample of Object.values(state.samples)) {
            if (sample.status === 'completed') continue;
            sample.status = 'pending';
            sample.startedAt = null;
            sample.finishedAt = null;
            sample.error = null;
            for (const task of Object.values(sample.tasks || {})) {
                if (task.status === 'completed' || task.status === 'skipped') continue;
                task.status = 'pending';
                task.exitCode = null;
                task.startedAt = null;
                task.finishedAt = null;
                task.error = null;
            }
        }
        state.status = 'pending';
        state.finishedAt = null;
        state.error = null;
        await writeRemoteJson(statePath, state);
    }
    await writeRemoteJson(controlPath, { action: '', revision: 0 });
    for (const sample of await listRunSamples(session.id)) {
        if (sample.status === 'completed') continue;
        await updateRunSample(sample.id, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            error: null,
        });
    }
    for (const task of await listRunTasks(session.id)) {
        if (task.status === 'completed') continue;
        await updateRunTask(task.id, {
            status: 'pending',
            exit_code: null,
            started_at: null,
            finished_at: null,
            error: null,
        });
    }
    reportRunStage(session.source_run_id, session.id, '清理未完成步骤目录');
    await clearIncompleteTaskDirs(root, plan, state);
    await updateRunSession(session.id, {
        status: 'preparing',
        remote_root: root,
        plan_json: plan,
        max_parallel_samples: plan.maxParallelSamples || 1,
        error: null,
        finished_at: null,
    });
    reportRunStage(session.source_run_id, session.id, '启动 Controller');
    return restartRunController(session.id);
}

async function launchSlurmRun({ id, record, config, plan }) {
    const root = await ensureRemoteDir(config.intermediate_dir);
    deployedControllerDir = await deployController();
    const nodeBin = await resolveRemoteNode();
    await updateRunSession(id, {
        mode: 'slurm',
        remote_root: root,
        controller_instance: deployedControllerDir,
        last_heartbeat_at: Date.now(),
    });
    const submitted = [];
    const concurrency = Math.max(1, Number(config.max_parallel_samples) || 1);
    for (const sample of plan.samples) {
        const sampleId = makeSampleId(id, sample.sampleIndex);
        await upsertRunSlurmJob({
            id: `slurm_${id}_${sampleId}`,
            run_id: id,
            sample_id: sampleId,
            sample_key: sample.sampleKey,
            slurm_job_id: '',
            status: 'queued',
            partition: config.slurm?.partition || '',
            cpus: Number(config.slurm?.cpusPerSample) || 1,
            memory: config.slurm?.memory || '',
            time_limit: config.slurm?.time || '',
            submitted_at: Date.now(),
        });
    }
    try {
        for (const sample of plan.samples.slice(0, concurrency)) {
            const sampleId = makeSampleId(id, sample.sampleIndex);
            const job = await submitSampleJob({
                session: { id, name: record.name || '' },
                sample,
                sampleId,
                plan,
                config,
                runRoot: root,
                controllerDir: deployedControllerDir,
                nodeBin,
            });
            await upsertRunSlurmJob({
                ...job,
                run_id: id,
                sample_id: sampleId,
                sample_key: sample.sampleKey,
            });
            submitted.push(job.slurm_job_id);
            await addRunEvent({
                runId: id,
                sampleId,
                type: 'slurm_job_submitted',
                payload: { sampleKey: sample.sampleKey, slurmJobId: job.slurm_job_id },
            });
        }
        const updated = await updateRunSession(id, {
            status: 'running',
            mode: 'slurm',
            remote_root: root,
            controller_instance: deployedControllerDir,
            controller_version: '1.11.18',
            started_at: Date.now(),
            last_heartbeat_at: Date.now(),
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'running',
                started_at: new Date().toISOString(),
            }).catch(() => {});
        }
        return updated;
    } catch (error) {
        await Promise.all(submitted.map((jobId) => cancelSlurmJob(jobId).catch(() => {})));
        await updateRunSession(id, {
            status: 'failed',
            error: error.message,
            finished_at: Date.now(),
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'failed',
                error_message: error.message,
            }).catch(() => {});
        }
        throw error;
    }
}
export async function startRun(recordOrId) {
    const record = typeof recordOrId === 'string' ? await getSoftwareRun(recordOrId) : recordOrId;
    const sourceRunId = record?.id || '';
    const errors = validateRunRecord(record);
    if (errors.length > 0) throw new Error(errors.join('；'));
    const config = record.config || {};
    const runMode = config.run_mode || 'direct';
    const previous = record.id ? await getRunSessionBySource(record.id) : null;
    if (previous && ['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(previous.status)) {
        if (previous.status === 'unknown' && previous.mode !== 'slurm') return restartRunController(previous.id);
        return previous;
    }

    const id = makeRunId();
    reportRunStage(sourceRunId, '', '生成运行计划');
    if (!config.flow_snapshot && record.command_flow_id) {
        const flowRecord = await getCommandById(record.command_flow_id);
        const content = typeof flowRecord?.content_json === 'string'
            ? (() => { try { return JSON.parse(flowRecord.content_json); } catch { return null; } })()
            : flowRecord?.content_json;
        if (content) config.flow_snapshot = content;
    }
    const snapshot = buildRunSnapshot({ ...record, config });
    const plan = buildRunPlan({ runId: id, config, snapshot });
    const planErrors = validatePlan(plan);
    if (planErrors.length > 0) throw new Error(planErrors.join('；'));
    reportRunStage(sourceRunId, '', '计算输入指纹', `检查 ${plan.samples.reduce((sum, sample) => sum + (sample.tasks?.length || 0), 0)} 个计划任务`);
    const inputFingerprint = await buildInputFingerprint(plan);
    const signature = buildRunSignature(plan, inputFingerprint);

    reportRunStage(sourceRunId, '', '检查可复用运行');
    const reusable = record.id ? await findReusableRunSession(record.id, signature) : null;
    if (reusable) {
        if (reusable.status === 'completed') return reusable;
        if (['failed', 'canceled', 'pending', 'queued'].includes(reusable.status) && reusable.mode !== 'slurm') {
            reportRunStage(sourceRunId, reusable.id, '恢复已有运行');
            return resumeRunSession(reusable);
        }
        if (['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(reusable.status)) {
            return reusable;
        }
    }

    const now = Date.now();
    reportRunStage(sourceRunId, id, '创建运行记录', `${plan.samples.length} 个样本`);
    await createRunSession({
        id,
        user_uuid: record.user_uuid || getUserUuid() || '',
        server_connect_id: getServerConnectId() || '',
        server_name: '',
        root_flow_id: record.command_flow_id || '',
        source_run_id: record.id || '',
        name: record.name || '未命名作业',
        mode: runMode,
        status: 'preparing',
        config_json: config,
        snapshot_json: snapshot,
        plan_json: plan,
        signature,
        total_samples: plan.samples.length,
        max_parallel_samples: plan.maxParallelSamples,
        output_root: config.intermediate_dir || '',
        created_at: now,
        updated_at: now,
    });

    await createRunSamples(plan.samples.map((sample) => ({
        id: makeSampleId(id, sample.sampleIndex),
        run_id: id,
        sample_index: sample.sampleIndex,
        sample_key: sample.sampleKey,
        status: 'pending',
        workdir: `samples/${sample.dirName}`,
        input_json: sample.inputs,
        snapshot_revision: 1,
    })));

    reportRunStage(sourceRunId, id, '创建任务列表', `${plan.samples.reduce((sum, sample) => sum + (sample.tasks?.length || 0), 0)} 个任务`);
    const taskRows = [];
    for (const sample of plan.samples) {
        const sampleId = makeSampleId(id, sample.sampleIndex);
        for (const task of sample.tasks) {
            taskRows.push({
                id: task.id,
                run_id: id,
                sample_id: sampleId,
                task_key: task.taskKey,
                seq: task.seq,
                node_id: task.nodeId,
                logical_path: task.logicalPath,
                workdir: `samples/${sample.dirName}/tasks/${task.dirName}`,
                status: 'pending',
                command_hash: crypto.createHash('sha256').update(String(task.command || '')).digest('hex'),
            });
        }
    }
    await createRunTasks(taskRows);
    const taskIdByKey = new Map(taskRows.map((row) => [row.task_key, row.id]));
    const taskDeps = [];
    for (const sample of plan.samples) {
        for (const task of sample.tasks || []) {
            for (const depKey of task.dependsOn || []) {
                const depId = taskIdByKey.get(depKey);
                const taskId = taskIdByKey.get(task.taskKey);
                if (depId && taskId) taskDeps.push({ task_id: taskId, depends_on_task_id: depId });
            }
        }
    }
    await createRunTaskDeps(taskDeps);
    await addRunEvent({ runId: id, type: 'run_created', payload: { samples: plan.samples.length } });

    if (runMode === 'slurm') {
        reportRunStage(sourceRunId, id, '提交 Slurm 作业');
        return launchSlurmRun({ id, record, config, plan });
    }

    try {
        reportRunStage(sourceRunId, id, '准备远程目录', config.intermediate_dir || '');
        reportRunStage(sourceRunId, id, '部署 Controller');
        deployedControllerDir = await deployController();
        reportRunStage(sourceRunId, id, '准备启动 Controller');
        const launched = await launchRunController({
            runRoot: config.intermediate_dir,
            plan,
            runMeta: { runId: id, name: record.name || '', mode: 'direct', totalSamples: plan.samples.length },
            controllerDir: deployedControllerDir,
            sampleCpus: Number(config.direct?.cpusPerSample) || 0,
            onStage: (stage, detail) => reportRunStage(sourceRunId, id, stage, detail),
        });
        reportRunStage(sourceRunId, id, '等待 Controller 就绪', launched.root || '');
        const updated = await updateRunSession(id, {
            status: 'running',
            remote_root: launched.root,
            controller_pid: launched.pid,
            controller_instance: deployedControllerDir,
            started_at: now,
            last_heartbeat_at: now,
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'running',
                started_at: new Date(now).toISOString(),
            }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'run_started', payload: { pid: launched.pid } });
        void waitForController(launched.root, 12000, id, (attempt, elapsed) => {
            reportRunStage(sourceRunId, id, '等待 Controller 就绪', `第 ${attempt} 次检查，已等待 ${Math.round(elapsed / 1000)} 秒`);
        }).then(() => {
            reportRunStage(sourceRunId, id, '运行已启动');
        }).catch(async (error) => {
            reportRunStage(sourceRunId, id, '启动失败', error.message || 'Controller 未就绪');
            await updateRunSession(id, { status: 'failed', error: error.message, finished_at: Date.now() }).catch(() => {});
            if (record.id) {
                await saveSoftwareRun({ id: record.id, status: 'failed', error_message: error.message }).catch(() => {});
            }
            await addRunEvent({ runId: id, type: 'run_failed', payload: { error: error.message } }).catch(() => {});
        });
        return updated;
    } catch (error) {
        reportRunStage(sourceRunId, id, '启动失败', error.message || '未知错误');
        await updateRunSession(id, { status: 'failed', error: error.message, finished_at: Date.now() });
        if (record.id) {
            await saveSoftwareRun({ id: record.id, status: 'failed', error_message: error.message }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'run_failed', payload: { error: error.message } });
        throw error;
    }
}

export async function getRunDetail(id) {
    let session = await getRunSession(id);
    if (!session) {
        const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
        session = await getRunSessionBySource(id);
    }
    if (!session) return null;
    await refreshRun(session.id).catch(() => {});
    session = await getRunSession(session.id);
    const [samples, dbTasks, slurmJobs, events] = await Promise.all([
        listRunSamples(session.id),
        listRunTasks(session.id),
        listRunSlurmJobs(session.id),
        listRunEvents(session.id),
    ]);
    const planTaskByKey = new Map();
    for (const sample of session.plan_json?.samples || []) {
        for (const task of sample.tasks || []) {
            if (task.taskKey) planTaskByKey.set(task.taskKey, task);
        }
    }
    const tasks = dbTasks.map((task) => {
        const planTask = planTaskByKey.get(task.task_key);
        return {
            ...task,
            kind: planTask?.kind || '',
            referenceSampleKey: planTask?.referenceSampleKey || '',
        };
    });
    return { session, samples, tasks, slurmJobs, events };
}

export async function restartRunController(id) {
    const session = await getRunSession(id);
    if (!session) throw new Error('运行记录不存在');
    if (!session.remote_root || !session.plan_json) throw new Error('运行缺少恢复所需的计划信息');
    deployedControllerDir = await deployController();
    const launched = await launchRunController({
        runRoot: session.remote_root,
        plan: session.plan_json,
        runMeta: {
            runId: session.id,
            name: session.name || '',
            mode: session.mode || 'direct',
            totalSamples: session.total_samples || 0,
        },
        controllerDir: deployedControllerDir,
        sampleCpus: Number(session.plan_json?.sampleCpus) || Number(session.config_json?.direct?.cpusPerSample) || 0,
        onStage: (stage, detail) => reportRunStage(session.source_run_id, session.id, stage, detail),
    });
    reportRunStage(session.source_run_id, session.id, '等待 Controller 就绪', launched.root || '');
    const updated = await updateRunSession(id, {
        status: 'running',
        remote_root: launched.root,
        controller_pid: launched.pid,
        controller_instance: deployedControllerDir,
        last_heartbeat_at: Date.now(),
        error: '',
    });
    void waitForController(launched.root, 12000, session.id, (attempt, elapsed) => {
        reportRunStage(session.source_run_id, session.id, '等待 Controller 就绪', `第 ${attempt} 次检查，已等待 ${Math.round(elapsed / 1000)} 秒`);
    }).then(() => {
        reportRunStage(session.source_run_id, session.id, '运行已启动');
    }).catch(async (error) => {
        reportRunStage(session.source_run_id, session.id, '启动失败', error.message || 'Controller 未就绪');
        await updateRunSession(id, { status: 'failed', error: error.message, finished_at: Date.now() }).catch(() => {});
        await addRunEvent({ runId: id, type: 'run_failed', payload: { error: error.message } }).catch(() => {});
    });
    return updated;
}

export async function listRunDetails(userUuid = '') {
    const { listRunSessions } = await import('../../services/runDatabase/RunSessionRepository.js');
    const { queryAll } = await import('../../services/runDatabase/connection.js');
    const sessions = await listRunSessions(userUuid);
    const ids = sessions.map((session) => session.id).filter(Boolean);
    if (ids.length === 0) return sessions;

    const placeholders = ids.map(() => '?').join(', ');
    const [sampleRows, taskRows, runningRows] = await Promise.all([
        queryAll(
            `SELECT run_id, status, COUNT(*) AS count FROM run_sample WHERE run_id IN (${placeholders}) GROUP BY run_id, status`,
            ids
        ),
        queryAll(
            `SELECT run_id, status, COUNT(*) AS count FROM run_task WHERE run_id IN (${placeholders}) GROUP BY run_id, status`,
            ids
        ),
        queryAll(
            `SELECT run_id, logical_path FROM run_task WHERE run_id IN (${placeholders}) AND status = 'running'`,
            ids
        ),
    ]);

    const sampleCounts = new Map();
    for (const row of sampleRows) {
        if (!sampleCounts.has(row.run_id)) sampleCounts.set(row.run_id, {});
        sampleCounts.get(row.run_id)[row.status] = Number(row.count) || 0;
    }
    const taskCounts = new Map();
    for (const row of taskRows) {
        if (!taskCounts.has(row.run_id)) taskCounts.set(row.run_id, {});
        taskCounts.get(row.run_id)[row.status] = Number(row.count) || 0;
    }
    const currentTasks = new Map();
    for (const row of runningRows) {
        if (!currentTasks.has(row.run_id) && row.logical_path) {
            currentTasks.set(row.run_id, row.logical_path);
        }
    }

    return sessions.map((session) => {
        const samples = sampleCounts.get(session.id) || {};
        const tasks = taskCounts.get(session.id) || {};
        const totalSamples = Object.values(samples).reduce((sum, count) => sum + count, 0);
        const totalTasks = Object.values(tasks).reduce((sum, count) => sum + count, 0);
        return {
            ...session,
            progress: {
                totalSamples,
                completedSamples: samples.completed || 0,
                failedSamples: samples.failed || 0,
                runningSamples: (samples.running || 0) + (samples.starting || 0),
                totalTasks,
                completedTasks: tasks.completed || 0,
                failedTasks: tasks.failed || 0,
                currentTask: currentTasks.get(session.id) || '',
            },
        };
    });
}

export async function getTaskLogs(runId, taskId) {
    let session = await getRunSession(runId);
    if (!session) {
        const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
        session = await getRunSessionBySource(runId);
    }
    if (!session) throw new Error('运行记录不存在');
    const task = await getRunTask(taskId);
    if (!task || task.run_id !== session.id) throw new Error('任务不存在');
    if (!session.remote_root || !task.workdir) return { stdout: '', stderr: '' };
    const base = `${session.remote_root}/${task.workdir}`;
    const [stdout, stderr] = await Promise.all([
        tailRemoteFile(`${base}/stdout.log`),
        tailRemoteFile(`${base}/stderr.log`),
    ]);
    return { stdout, stderr };
}
