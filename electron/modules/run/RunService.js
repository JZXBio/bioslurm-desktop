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

async function resumeRunSession(session) {
    const root = session.remote_root;
    if (!root) throw new Error('运行缺少恢复目录');
    const statePath = path.posix.join(root, 'state.json');
    const controlPath = path.posix.join(root, 'control.json');
    const state = await readRemoteJson(statePath, null).catch(() => null);
    if (state?.samples) {
        for (const sample of Object.values(state.samples)) {
            if (sample.status === 'completed') continue;
            sample.status = 'pending';
            sample.startedAt = null;
            sample.finishedAt = null;
            sample.error = null;
            for (const task of Object.values(sample.tasks || {})) {
                if (task.status === 'completed') continue;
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
    await updateRunSession(session.id, {
        status: 'preparing',
        error: null,
        finished_at: null,
    });
    return restartRunController(session.id);
}

async function launchSlurmRun({ id, record, config, plan }) {
    const root = await ensureRemoteDir(config.intermediate_dir);
    if (!deployedControllerDir) deployedControllerDir = await deployController();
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
            controller_version: '1.10.0',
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
    const signature = buildRunSignature(plan, await buildInputFingerprint(plan));

    const reusable = record.id ? await findReusableRunSession(record.id, signature) : null;
    if (reusable) {
        if (reusable.status === 'completed') return reusable;
        if (['failed', 'canceled'].includes(reusable.status) && reusable.mode !== 'slurm') {
            return resumeRunSession(reusable);
        }
        if (['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(reusable.status)) {
            return reusable;
        }
    }

    const now = Date.now();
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
        return launchSlurmRun({ id, record, config, plan });
    }

    try {
        if (!deployedControllerDir) deployedControllerDir = await deployController();
        const launched = await launchRunController({
            runRoot: config.intermediate_dir,
            plan,
            runMeta: { runId: id, name: record.name || '', mode: 'direct', totalSamples: plan.samples.length },
            controllerDir: deployedControllerDir,
            sampleCpus: Number(config.direct?.cpusPerSample) || 0,
        });
        await waitForController(launched.root, 12000, id);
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
        return updated;
    } catch (error) {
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
    const [samples, tasks, slurmJobs, events] = await Promise.all([
        listRunSamples(session.id),
        listRunTasks(session.id),
        listRunSlurmJobs(session.id),
        listRunEvents(session.id),
    ]);
    return { session, samples, tasks, slurmJobs, events };
}

export async function restartRunController(id) {
    const session = await getRunSession(id);
    if (!session) throw new Error('运行记录不存在');
    if (!session.remote_root || !session.plan_json) throw new Error('运行缺少恢复所需的计划信息');
    if (!deployedControllerDir) deployedControllerDir = await deployController();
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
    });
    await waitForController(launched.root, 12000, session.id);
    return updateRunSession(id, {
        status: 'running',
        remote_root: launched.root,
        controller_pid: launched.pid,
        controller_instance: deployedControllerDir,
        last_heartbeat_at: Date.now(),
        error: '',
    });
}

export async function listRunDetails(userUuid = '') {
    const { listRunSessions } = await import('../../services/runDatabase/RunSessionRepository.js');
    return listRunSessions(userUuid);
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
