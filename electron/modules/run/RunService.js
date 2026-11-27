// electron/modules/run/RunService.js
import crypto from 'crypto';
import { getSoftwareRun, saveSoftwareRun } from '../../services/database/repositories/SoftwareRunRepository.js';
import { getCommandById } from '../../services/database/repositories/SoftwareCommandRepository.js';
import { getServerConnectId, getUserUuid } from '../../services/ssh/SSHConnectionPool.js';
import {
    createRunSession,
    getRunSession,
    getRunSessionBySource,
    updateRunSession,
    createRunSamples,
    createRunTasks,
    listRunSamples,
    listRunTasks,
    getRunTask,
} from '../../services/runDatabase/index.js';
import { buildRunSnapshot } from './RunSnapshot.js';
import { buildRunPlan } from './RunPlanner.js';
import { validatePlan, validateRunRecord } from './RunValidation.js';
import { deployController, launchRunController } from './RunLauncher.js';
import { waitForController } from './RunControllerClient.js';
import { refreshRun } from './RunMonitor.js';
import { tailRemoteFile } from './RunSsh.js';
import { addRunEvent } from '../../services/runDatabase/RunEventRepository.js';

let deployedControllerDir = '';

function makeRunId() {
    return `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function makeSampleId(runId, index) {
    return `smp_${runId}_${index}`;
}

export async function startRun(recordOrId) {
    const record = typeof recordOrId === 'string' ? await getSoftwareRun(recordOrId) : recordOrId;
    const errors = validateRunRecord(record);
    if (errors.length > 0) throw new Error(errors.join('；'));
    const config = record.config || {};
    if ((config.run_mode || 'direct') === 'slurm') {
        throw new Error('Slurm 运行尚未实现，请先使用直接运行');
    }
    const previous = record.id ? await getRunSessionBySource(record.id) : null;
    if (previous && ['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(previous.status)) {
        if (previous.status === 'unknown') return restartRunController(previous.id);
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

    const now = Date.now();
    await createRunSession({
        id,
        user_uuid: record.user_uuid || getUserUuid() || '',
        server_connect_id: getServerConnectId() || '',
        server_name: '',
        root_flow_id: record.command_flow_id || '',
        source_run_id: record.id || '',
        name: record.name || '未命名作业',
        mode: 'direct',
        status: 'preparing',
        config_json: config,
        snapshot_json: snapshot,
        plan_json: plan,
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
            });
        }
    }
    await createRunTasks(taskRows);
    await addRunEvent({ runId: id, type: 'run_created', payload: { samples: plan.samples.length } });

    try {
        if (!deployedControllerDir) deployedControllerDir = await deployController();
        const launched = await launchRunController({
            runRoot: config.intermediate_dir,
            plan,
            runMeta: { runId: id, name: record.name || '', mode: 'direct', totalSamples: plan.samples.length },
            controllerDir: deployedControllerDir,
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
    const [samples, tasks] = await Promise.all([
        listRunSamples(session.id),
        listRunTasks(session.id),
    ]);
    return { session, samples, tasks };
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
