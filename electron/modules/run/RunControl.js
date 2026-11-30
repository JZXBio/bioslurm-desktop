// electron/modules/run/RunControl.js
import { getRunSession, updateRunSession, addRunEvent, listRunSlurmJobs, upsertRunSlurmJob, listRunSamples, listRunTasks, updateRunSample, updateRunTask } from '../../services/runDatabase/index.js';
import { sendControllerAction } from './RunControllerClient.js';
import { refreshRun } from './RunMonitor.js';
import { cancelSlurmJob, submitSampleJob, waitForSlurmJobEnd } from './RunSlurm.js';
import { readRemoteJson, writeRemoteJson } from './RunSsh.js';
import { resolveRemoteNode } from './RunLauncher.js';

async function requireRun(id) {
    const session = await getRunSession(id);
    if (session) return session;
    const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
    const bySource = await getRunSessionBySource(id);
    if (bySource) return bySource;
    throw new Error('运行记录不存在');
}

export async function pauseRun(id) {
    const session = await requireRun(id);
    if (session.mode === 'slurm') throw new Error('Slurm 模式暂不支持暂停');
    await sendControllerAction(session.remote_root, 'pause');
    await updateRunSession(id, { status: 'pausing' });
    await addRunEvent({ runId: id, type: 'run_pause_requested' });
    return getRunSession(id);
}

export async function resumeRun(id) {
    const session = await requireRun(id);
    if (session.mode === 'slurm') throw new Error('Slurm 模式暂不支持继续');
    await sendControllerAction(session.remote_root, 'resume');
    await updateRunSession(id, { status: 'resuming' });
    await addRunEvent({ runId: id, type: 'run_resume_requested' });
    return getRunSession(id);
}

export async function cancelRun(id) {
    const session = await requireRun(id);
    if (session.mode === 'slurm') {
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
    await sendControllerAction(session.remote_root, 'cancel', { revision: Date.now() });
    await updateRunSession(id, { status: 'canceling' });
    await addRunEvent({ runId: id, type: 'run_cancel_requested' });
    return getRunSession(id);
}

export async function cancelSampleRun(id, sampleKey) {
    const session = await requireRun(id);
    if (!sampleKey) throw new Error('缺少样本标识');
    if (session.mode === 'slurm') {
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
    await sendControllerAction(session.remote_root, 'cancel-sample', {
        sampleKey,
        revision: Date.now(),
    });
    await addRunEvent({ runId: id, type: 'sample_cancel_requested', payload: { sampleKey } });
    return getRunSession(id);
}

export async function retrySample(id, sampleKey) {
    const session = await requireRun(id);
    if (!sampleKey) throw new Error('缺少样本标识');
    if (session.mode !== 'slurm') {
        const sourceId = session.source_run_id;
        if (!sourceId) throw new Error('该运行没有关联作业，无法重试');
        const { startRun } = await import('./RunService.js');
        return startRun(sourceId);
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
