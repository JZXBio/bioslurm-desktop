import { runMetaFile } from './runLayout.js';
import { getRunSession, listRunSamples, listRunTasks, updateRunTask, updateRunSample } from '../../services/runDatabase/index.js';
import { getRunSessionBySource } from '../../services/runDatabase/RunSessionRepository.js';
import { readRemoteJson, runRemote, shQuote } from './RunSsh.js';

export async function checkRunConsistency(id, options = {}) {
    let session = await getRunSession(id);
    if (!session) session = await getRunSessionBySource(id);
    if (!session) throw new Error('运行记录不存在');
    const root = session.remote_root || session.config_json?.intermediate_dir || '';
    if (!root) {
        return { runId: session.id, status: session.status, issues: [{ type: 'missing_remote_root' }], text: '运行缺少远程目录' };
    }
    const state = await readRemoteJson(runMetaFile(root, 'state.json'), null).catch(() => null);
    const [samples, tasks] = await Promise.all([listRunSamples(session.id), listRunTasks(session.id)]);
    const issues = [];
    const repairs = [];
    const planTasks = new Map();
    for (const sample of session.plan_json?.samples || []) {
        for (const task of sample.tasks || []) {
            planTasks.set(task.taskKey, { task, sample });
        }
    }
    const stateSamples = state?.samples || {};
    for (const sample of samples) {
        const remote = stateSamples[sample.sample_key];
        if (!remote) {
            issues.push({ type: 'missing_state_sample', sampleKey: sample.sample_key });
            continue;
        }
        if (remote.status !== sample.status) {
            issues.push({ type: 'sample_status_mismatch', sampleKey: sample.sample_key, db: sample.status, state: remote.status });
            if (options.repair) {
                await updateRunSample(sample.id, {
                    status: remote.status,
                    started_at: remote.startedAt || null,
                    finished_at: remote.finishedAt || null,
                    error: remote.error || null,
                }).catch(() => {});
                repairs.push({ type: 'sample', sampleKey: sample.sample_key, from: sample.status, to: remote.status });
            }
        }
        for (const task of tasks.filter((item) => item.sample_id === sample.id)) {
            const remoteTask = remote.tasks?.[task.task_key];
            if (!remoteTask) {
                issues.push({ type: 'missing_state_task', sampleKey: sample.sample_key, taskKey: task.task_key });
                continue;
            }
            if (remoteTask.status !== task.status) {
                issues.push({ type: 'task_status_mismatch', sampleKey: sample.sample_key, taskKey: task.task_key, db: task.status, state: remoteTask.status });
                if (options.repair) {
                    await updateRunTask(task.id, {
                        status: remoteTask.status,
                        exit_code: remoteTask.exitCode ?? null,
                        started_at: remoteTask.startedAt || null,
                        finished_at: remoteTask.finishedAt || null,
                        error: remoteTask.error || null,
                    }).catch(() => {});
                    repairs.push({ type: 'task', taskKey: task.task_key, from: task.status, to: remoteTask.status });
                }
            }
        }
        for (const taskKey of Object.keys(remote.tasks || {})) {
            if (!tasks.some((item) => item.sample_id === sample.id && item.task_key === taskKey)) {
                issues.push({ type: 'missing_db_task', sampleKey: sample.sample_key, taskKey });
            }
        }
    }
    const dirTasks = tasks.filter((task) => ['completed', 'skipped'].includes(task.status) && task.workdir);
    const dirPaths = dirTasks.slice(0, 500).map((task) => `${root}/${task.workdir}`);
    if (dirPaths.length > 0) {
        const script = dirPaths.map((item) => `[ -e ${shQuote(item)} ] && echo 1 || echo 0`).join('\n');
        const result = await runRemote(script, { timeout: 30000 }).catch(() => null);
        const lines = String(result?.stdout || '').split(/\r?\n/).map((line) => line.trim());
        dirTasks.slice(0, 500).forEach((task, index) => {
            if (lines[index] !== '1') issues.push({ type: 'missing_step_dir', sampleKey: samples.find((s) => s.id === task.sample_id)?.sample_key || '', taskKey: task.task_key });
        });
    }
    const runningPids = [];
    for (const sample of Object.values(stateSamples)) {
        for (const [taskKey, remoteTask] of Object.entries(sample?.tasks || {})) {
            if (!['running', 'starting'].includes(remoteTask?.status)) continue;
            const pid = Number(remoteTask.pid);
            if (pid > 0) runningPids.push({ taskKey, pid });
        }
    }
    if (runningPids.length > 0) {
        const script = runningPids.map((item) => `kill -0 ${item.pid} 2>/dev/null && echo "${item.pid}:alive" || echo "${item.pid}:dead"`).join('\n');
        const result = await runRemote(script, { timeout: 15000 }).catch(() => null);
        const alive = new Set(String(result?.stdout || '').split(/\r?\n/).filter((line) => line.endsWith(':alive')).map((line) => Number(line.split(':')[0])));
        for (const item of runningPids) {
            if (!alive.has(item.pid)) issues.push({ type: 'dead_running_pid', taskKey: item.taskKey, pid: item.pid });
        }
    }
    const payload = {
        generatedAt: new Date().toISOString(),
        runId: session.id,
        sessionStatus: session.status,
        stateStatus: state?.status || '',
        samples: samples.length,
        tasks: tasks.length,
        issues,
        repairs,
    };
    return {
        ...payload,
        text: `BioSlurm consistency report\n${JSON.stringify(payload, null, 2)}`,
    };
}
