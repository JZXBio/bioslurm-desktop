// electron/modules/run/RunMonitor.js
import { runMetaFile } from './runLayout.js';
import { getRunSession, updateRunSession, listRunSamples, listRunTasks, updateRunSample, updateRunTask, addRunEvent, upsertRunJobAttempt, listRunSlurmJobs, upsertRunSlurmJob } from '../../services/runDatabase/index.js';
import { saveSoftwareRun } from '../../services/database/repositories/SoftwareRunRepository.js';
import { getControllerStatus } from './RunControllerClient.js';
import { readRemoteJson } from './RunSsh.js';
import { querySlurmJob, submitSampleJob } from './RunSlurm.js';
import { cancelSlurmJob } from './RunSlurm.js';
import { resolveRemoteNode } from './RunLauncher.js';
import { ensureOrchestrator, startOrchestratorRun } from './OrchestratorClient.js';

const TERMINAL = new Set(['completed', 'failed', 'canceled', 'deleted']);
const ACTIVE = new Set(['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown']);
const recoveryAttempts = new Map();

function heartbeatAlive(heartbeat) {
    if (!heartbeat?.updatedAt) return false;
    return Date.now() - Number(heartbeat.updatedAt) < 30000;
}

async function mirrorOrchestratorSlurmJobs(session, samples, state) {
    if (session.mode !== 'slurm' || session.controller_instance !== 'orchestrator' || !session.remote_root) return;
    const jobs = await readRemoteJson(runMetaFile(session.remote_root, 'slurm/jobs.json'), {}).catch(() => ({}));
    const jobsByKey = new Map(Object.values(jobs || {}).filter(Boolean).map((job) => [job.sampleKey, job]));
    for (const sample of samples) {
        const sampleState = state.samples?.[sample.sample_key];
        const remote = jobsByKey.get(sample.sample_key);
        const status = sampleState?.status === 'completed'
            ? 'completed'
            : sampleState?.status === 'failed'
                ? 'failed'
                : sampleState?.status === 'canceled'
                    ? 'canceled'
                    : remote?.ready
                        ? 'running'
                        : remote?.jobId
                            ? 'submitted'
                            : 'queued';
        await upsertRunSlurmJob({
            id: `slurm_${session.id}_${sample.id}`,
            run_id: session.id,
            sample_id: sample.id,
            sample_key: sample.sample_key,
            slurm_job_id: remote?.jobId || '',
            script_file: remote?.dir ? `${remote.dir}/job.sh` : '',
            partition: session.config_json?.slurm?.partition || '',
            cpus: Number(session.config_json?.slurm?.cpusPerSample) || null,
            memory: session.config_json?.slurm?.memory || '',
            time_limit: session.config_json?.slurm?.time || '',
            status,
            submitted_at: remote?.submittedAt || sampleState?.startedAt || Date.now(),
            started_at: remote?.ready ? (sampleState?.startedAt || remote?.submittedAt || null) : null,
            finished_at: sampleState?.finishedAt || null,
            exit_code: null,
            error: sampleState?.error || '',
            raw_json: { sampleKey: sample.sample_key, job: remote || null },
        }).catch(() => {});
    }
}

async function refreshSlurmRun(session) {
    const jobs = await listRunSlurmJobs(session.id);
    if (jobs.length === 0) return session;
    const samples = await listRunSamples(session.id);
    const tasks = await listRunTasks(session.id);
    const now = Date.now();
    const plan = session.plan_json || {};
    const config = session.config_json || {};
    const concurrency = Math.max(1, Number(session.max_parallel_samples) || 1);
    let activeJobs = jobs.filter((job) => ['submitted', 'running'].includes(job.status)).length;
    const queuedJobs = jobs.filter((job) => job.status === 'queued');
    if (queuedJobs.length > 0 && activeJobs < concurrency && session.controller_instance && ['running', 'preparing'].includes(session.status)) {
        const nodeBin = await resolveRemoteNode().catch(() => '');
        if (nodeBin) {
            for (const job of queuedJobs) {
                if (activeJobs >= concurrency) break;
                const sample = (plan.samples || []).find((item) => item.sampleKey === job.sample_key);
                if (!sample) continue;
                try {
                    const submitted = await submitSampleJob({
                        session: { id: session.id, name: session.name || '' },
                        sample,
                        sampleId: job.sample_id,
                        plan,
                        config,
                        runRoot: session.remote_root,
                        controllerDir: session.controller_instance,
                        nodeBin,
                    });
                    const updatedJob = await upsertRunSlurmJob({
                        ...job,
                        ...submitted,
                    });
                    Object.assign(job, updatedJob || submitted);
                    activeJobs += 1;
                    await addRunEvent({
                        runId: session.id,
                        sampleId: job.sample_id,
                        type: 'slurm_job_submitted',
                        payload: { sampleKey: job.sample_key, slurmJobId: submitted.slurm_job_id },
                    });
                } catch (error) {
                    await upsertRunSlurmJob({
                        ...job,
                        status: 'failed',
                        error: error.message,
                        finished_at: now,
                    }).catch(() => {});
                    job.status = 'failed';
                }
            }
        }
    }
    let completed = 0;
    let failed = 0;
    let allTerminal = true;
    let anyFailed = false;
    let anyCanceled = false;

    for (const job of jobs) {
        const state = job.state_file
            ? await readRemoteJson(job.state_file, null).catch(() => null)
            : null;
        const remoteSample = state?.samples?.[job.sample_key] || null;
        const sample = samples.find((item) => item.id === job.sample_id || item.sample_key === job.sample_key);
        if (!['completed', 'failed', 'canceled'].includes(job.status) && job.heartbeat_file) {
            const heartbeat = await readRemoteJson(job.heartbeat_file, null).catch(() => null);
            if (heartbeat?.updatedAt && now - Number(heartbeat.updatedAt) > 90000) {
                await cancelSlurmJob(job.slurm_job_id).catch(() => {});
                await upsertRunSlurmJob({
                    ...job,
                    status: 'failed',
                    finished_at: now,
                    error: 'Controller 心跳超时',
                }).catch(() => {});
                if (sample) {
                    await updateRunSample(sample.id, {
                        status: 'failed',
                        finished_at: now,
                        error: 'Controller 心跳超时',
                    }).catch(() => {});
                    sample.status = 'failed';
                }
                anyFailed = true;
                await addRunEvent({
                    runId: session.id,
                    sampleId: job.sample_id,
                    type: 'slurm_heartbeat_timeout',
                    payload: { slurmJobId: job.slurm_job_id },
                }).catch(() => {});
                continue;
            }
        }
        if (job.status === 'canceled') {
            anyCanceled = true;
            if (sample && sample.status !== 'completed' && sample.status !== 'canceled') {
                await updateRunSample(sample.id, { status: 'canceled', finished_at: job.finished_at || now }).catch(() => {});
                sample.status = 'canceled';
            }
            continue;
        }
        const terminalJob = ['completed', 'failed', 'canceled'].includes(job.status);
        const live = !terminalJob
            ? await querySlurmJob(job.slurm_job_id).catch(() => ({ status: '', raw: '' }))
            : { status: '', raw: '' };
        if (live.status) {
            let liveStatus = live.status;
            let liveError = '';
            if (liveStatus === 'completed' && remoteSample?.status !== 'completed') {
                liveStatus = 'failed';
                liveError = remoteSample
                    ? 'Slurm 作业结束，但 Controller 未完成任务'
                    : 'Slurm 作业结束，但没有收到 Controller 状态';
            }
            if (liveStatus !== job.status) {
                await upsertRunSlurmJob({
                    ...job,
                    status: liveStatus,
                    finished_at: ['completed', 'failed', 'canceled'].includes(liveStatus) ? now : null,
                    exit_code: live.exitCode || job.exit_code,
                    error: liveError || job.error || '',
                    raw_json: { ...(job.raw_json || {}), slurmState: live.raw },
                }).catch(() => {});
                await addRunEvent({
                    runId: session.id,
                    sampleId: job.sample_id,
                    type: `slurm_${liveStatus}`,
                    payload: { slurmJobId: job.slurm_job_id, state: live.raw, error: liveError },
                }).catch(() => {});
            }
            if (['completed', 'failed', 'canceled'].includes(liveStatus)) {
                if (liveStatus === 'failed') anyFailed = true;
                if (liveStatus === 'canceled') anyCanceled = true;
                if (sample && sample.status !== liveStatus) {
                    await updateRunSample(sample.id, {
                        status: liveStatus,
                        finished_at: now,
                        error: liveError || sample.error || null,
                    }).catch(() => {});
                    sample.status = liveStatus;
                    if (liveStatus === 'failed') sample.error = liveError || sample.error;
                }
                // Slurm 已经是终态时，旧 Controller 的 state.json 可能仍是 running；
                // 以 Slurm 的终态为准，避免外部 scancel 后 UI 永远停在运行中。
                continue;
            }
            allTerminal = false;
        }
        if (remoteSample && sample) {
            const nextStatus = remoteSample.status || sample.status;
            if (nextStatus !== sample.status || remoteSample.error !== sample.error) {
                await updateRunSample(sample.id, {
                    status: nextStatus,
                    started_at: remoteSample.startedAt || sample.started_at,
                    finished_at: remoteSample.finishedAt || sample.finished_at,
                    error: remoteSample.error || null,
                });
                sample.status = nextStatus;
            }
            if (nextStatus === 'completed') completed += 1;
            if (nextStatus === 'failed') failed += 1;
            if (nextStatus === 'failed') anyFailed = true;
            if (nextStatus === 'canceled') anyCanceled = true;
            if (!['completed', 'failed', 'canceled'].includes(nextStatus)) allTerminal = false;
            for (const task of tasks.filter((item) => item.sample_id === sample.id)) {
                const remoteTask = remoteSample.tasks?.[task.task_key];
                if (!remoteTask) continue;
                if (remoteTask.status !== task.status || remoteTask.exit_code !== task.exit_code) {
                    await updateRunTask(task.id, {
                        status: remoteTask.status,
                        exit_code: remoteTask.exitCode ?? null,
                        started_at: remoteTask.startedAt || task.started_at,
                        finished_at: remoteTask.finishedAt || task.finished_at,
                        error: remoteTask.error || null,
                        branch_no: remoteTask.branchNo ?? task.branch_no,
                        branch_value: remoteTask.branchValue ?? task.branch_value,
                    });
                }
            }
        } else {
            const effectiveJobStatus = live.status || job.status;
            if (['completed', 'failed', 'canceled'].includes(effectiveJobStatus)) {
                if (effectiveJobStatus === 'failed') anyFailed = true;
                if (effectiveJobStatus === 'canceled') anyCanceled = true;
                if (sample && sample.status !== effectiveJobStatus) {
                    await updateRunSample(sample.id, {
                        status: effectiveJobStatus,
                        finished_at: job.finished_at || now,
                    }).catch(() => {});
                    sample.status = effectiveJobStatus;
                    if (effectiveJobStatus === 'completed') completed += 1;
                    if (effectiveJobStatus === 'failed') failed += 1;
                }
            } else {
                allTerminal = false;
            }
        }
        const jobStatus = state?.status || live.status || job.status;
        if (jobStatus !== job.status || state) {
            await upsertRunSlurmJob({
                ...job,
                status: jobStatus,
                started_at: remoteSample?.startedAt || job.started_at,
                finished_at: remoteSample?.finishedAt || job.finished_at,
                exit_code: remoteSample?.error ? 1 : job.exit_code,
                raw_json: state || job.raw_json,
            }).catch(() => {});
            if (jobStatus !== job.status) {
                await addRunEvent({
                    runId: session.id,
                    sampleId: job.sample_id,
                    type: `slurm_${jobStatus}`,
                    payload: { slurmJobId: job.slurm_job_id, sampleStatus: remoteSample?.status || '' },
                }).catch(() => {});
            }
        }
    }

    completed = samples.filter((sample) => sample.status === 'completed').length;
    failed = samples.filter((sample) => sample.status === 'failed').length;
    const nextStatus = allTerminal ? (anyFailed ? 'failed' : anyCanceled ? 'canceled' : 'completed') : 'running';
    const updated = await updateRunSession(session.id, {
        status: nextStatus,
        completed_samples: completed,
        failed_samples: failed,
        last_heartbeat_at: now,
        finished_at: allTerminal ? (session.finished_at || now) : null,
    });
    if (session.status !== updated.status) {
        await addRunEvent({ runId: session.id, type: `run_${updated.status}` });
        if (['completed', 'failed', 'canceled'].includes(updated.status) && updated.source_run_id) {
            await saveSoftwareRun({
                id: updated.source_run_id,
                status: updated.status,
                finished_at: new Date(updated.finished_at || now).toISOString(),
                error_message: updated.status === 'failed' ? (updated.error || '运行失败') : '',
            }).catch(() => {});
        }
    }
    return updated;
}

export async function refreshRun(id, provided = null) {
    let session = await getRunSession(id);
    if (!session) {
        const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
        session = await getRunSessionBySource(id);
        if (session) id = session.id;
    }
    if (!session || !session.remote_root) return session;
    if (!ACTIVE.has(session.status)) {
        const samples = await listRunSamples(session.id);
        const hasNonTerminal = samples.some((sample) => !TERMINAL.has(sample.status));
        if (!hasNonTerminal) return session;
    }
    if (session.mode === 'slurm' && session.controller_instance !== 'orchestrator') return refreshSlurmRun(session);
    let remote;
    if (provided?.state) {
        remote = { state: provided.state, heartbeat: provided.heartbeat || { updatedAt: Date.now() } };
    } else {
    try {
        remote = await getControllerStatus(session.remote_root);
        const remoteTerminal = ['completed', 'failed', 'canceled'].includes(remote.state?.status);
        if (session.controller_instance === 'orchestrator' && !heartbeatAlive(remote.heartbeat) && !remoteTerminal) {
            await ensureOrchestrator().catch(() => null);
            remote = await getControllerStatus(session.remote_root).catch(() => remote);
            const canRecoverRuntime = remote.state
                && !['canceling', 'canceled'].includes(session.status)
                && !['completed', 'failed', 'canceled', 'canceling'].includes(remote.state.status)
                && Date.now() - Number(recoveryAttempts.get(id) || 0) > 30000;
            if (canRecoverRuntime && !heartbeatAlive(remote.heartbeat)) {
                recoveryAttempts.set(id, Date.now());
                const mode = session.mode || 'direct';
                const config = session.config_json || {};
                await startOrchestratorRun({
                    runId: session.id,
                    runRoot: session.remote_root,
                    stateFile: runMetaFile(session.remote_root, 'state.json'),
                    plan: session.plan_json,
                    config,
                    mode,
                    sampleCpus: mode === 'slurm'
                        ? Math.max(1, Number(config.slurm?.cpusPerSample) || 1)
                        : Number(config.direct?.cpusPerSample) || 0,
                    cpuBudgetTotal: mode === 'direct'
                        ? Math.max(0, Number(config.direct?.globalCpuBudget) || 0)
                        : 0,
                    sourceRunId: session.source_run_id,
                }).catch(() => null);
                remote = await getControllerStatus(session.remote_root).catch(() => remote);
            }
        }
    } catch (error) {
        await updateRunSession(id, { error: `无法读取 Controller 状态: ${error.message}` });
        return getRunSession(id);
    }
    }
    const state = remote.state;
    const heartbeat = remote.heartbeat;
    if (!state) {
        if (!heartbeatAlive(heartbeat) && ['preparing', 'running'].includes(session.status)) {
            const age = Date.now() - Number(session.updated_at || session.created_at || 0);
            if (age > 20000) {
                const isOrchestrator = session.controller_instance === 'orchestrator';
                return updateRunSession(id, {
                    status: isOrchestrator ? 'unknown' : 'failed',
                    finished_at: isOrchestrator ? null : Date.now(),
                    error: isOrchestrator
                        ? 'Orchestrator 未产生状态文件，请重试或重新开始'
                        : '旧版运行目录/Controller 已丢失，请重新开始',
                });
            }
        }
        return session;
    }

    const samples = await listRunSamples(id);
    const tasks = await listRunTasks(id);
    const sampleState = state.samples || {};
    let completed = 0;
    let failed = 0;
    for (const sample of samples) {
        const remoteSample = sampleState[sample.sample_key];
        if (!remoteSample) continue;
        const nextStatus = remoteSample.status || sample.status;
        if (nextStatus !== sample.status || remoteSample.error !== sample.error) {
            await updateRunSample(sample.id, {
                status: nextStatus,
                started_at: remoteSample.startedAt || sample.started_at,
                finished_at: remoteSample.finishedAt || sample.finished_at,
                error: remoteSample.error || null,
            });
        }
        if (nextStatus === 'completed') completed += 1;
        if (nextStatus === 'failed') failed += 1;
        for (const task of tasks.filter((item) => item.sample_id === sample.id)) {
            const remoteTask = remoteSample.tasks?.[task.task_key];
            if (!remoteTask) continue;
            const remoteBranchNo = remoteTask.branchNo ?? null;
            const remoteBranchValue = remoteTask.branchValue ?? null;
            const remoteAttempt = Number(remoteTask.attempt) || 0;
            if (
                remoteTask.status !== task.status
                || remoteTask.exit_code !== task.exit_code
                || remoteAttempt !== Number(task.attempt || 0)
                || String(remoteTask.error || '') !== String(task.error || '')
                || remoteBranchNo !== (task.branch_no ?? null)
                || String(remoteBranchValue ?? '') !== String(task.branch_value ?? '')
            ) {
                await updateRunTask(task.id, {
                    status: remoteTask.status,
                    exit_code: remoteTask.exitCode ?? null,
                    started_at: remoteTask.startedAt || task.started_at,
                    finished_at: remoteTask.finishedAt || task.finished_at,
                    error: remoteTask.error || null,
                    attempt: remoteAttempt || task.attempt || 0,
                    branch_no: remoteBranchNo ?? task.branch_no ?? null,
                    branch_value: remoteBranchValue ?? task.branch_value ?? null,
                });
            }
            if (remoteTask.pid || ['running', 'completed', 'failed', 'canceled'].includes(remoteTask.status)) {
                await upsertRunJobAttempt({
                    run_id: id,
                    sample_id: sample.id,
                    task_id: task.id,
                    backend: 'direct',
                    attempt: Number(remoteTask.attempt) || 1,
                    external_job_id: remoteTask.pid ? String(remoteTask.pid) : '',
                    remote_root: session.remote_root || '',
                    command_hash: task.command_hash || '',
                    status: remoteTask.status || 'pending',
                    started_at: remoteTask.startedAt || null,
                    finished_at: remoteTask.finishedAt || null,
                    exit_code: remoteTask.exitCode ?? null,
                    error: remoteTask.error || '',
                    raw_json: remoteTask,
                    created_at: remoteTask.startedAt || Date.now(),
                }).catch(() => {});
            }
        }
    }

    await mirrorOrchestratorSlurmJobs(session, samples, state);

    const nextSession = {
        status: state.status || session.status,
        completed_samples: completed,
        failed_samples: failed,
        last_heartbeat_at: heartbeat?.updatedAt || session.last_heartbeat_at,
        error: state.error || session.error,
    };
    if (heartbeat?.engine === 'orchestrator' && session.controller_instance !== 'orchestrator') {
        nextSession.controller_instance = 'orchestrator';
        nextSession.controller_pid = null;
    }
    const latestSession = await getRunSession(id);
    if (latestSession && Number(latestSession.updated_at || 0) > Number(session.updated_at || 0)) {
        // A newer state (for example a clean/reload/reset) happened while this
        // refresh was reading the remote controller. Do not write stale status
        // back over it.
        return latestSession;
    }
    if (latestSession && TERMINAL.has(latestSession.status) && !TERMINAL.has(nextSession.status)
        && !heartbeatAlive(heartbeat)) {
        return latestSession;
    }
    if (session.status !== 'pending' && nextSession.status === 'pending') {
        return session;
    }
    if (TERMINAL.has(nextSession.status)) {
        nextSession.finished_at = state.finishedAt || Date.now();
        recoveryAttempts.delete(id);
    }
    const updated = await updateRunSession(id, nextSession);
    if (session.status !== updated.status) {
        await addRunEvent({ runId: id, type: `run_${updated.status}` });
        if (TERMINAL.has(updated.status) && updated.source_run_id) {
            await saveSoftwareRun({
                id: updated.source_run_id,
                status: updated.status,
                finished_at: new Date(updated.finished_at || Date.now()).toISOString(),
                error_message: updated.status === 'failed' ? (updated.error || '运行失败') : '',
            }).catch(() => {});
        }
    }
    return updated;
}

export async function refreshActiveRuns() {
    const { getActiveRunSessions } = await import('../../services/runDatabase/index.js');
    const sessions = await getActiveRunSessions();
    const results = [];
    for (const session of sessions) {
        try {
            results.push(await refreshRun(session.id));
        } catch (error) {
            results.push({ ...session, error: error.message });
        }
    }
    return results;
}
