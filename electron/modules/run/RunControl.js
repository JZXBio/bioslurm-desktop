// electron/modules/run/RunControl.js
import { getRunSession, updateRunSession, addRunEvent, listRunSlurmJobs, upsertRunSlurmJob } from '../../services/runDatabase/index.js';
import { sendControllerAction } from './RunControllerClient.js';
import { refreshRun } from './RunMonitor.js';
import { cancelSlurmJob } from './RunSlurm.js';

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
    await sendControllerAction(session.remote_root, 'pause');
    await updateRunSession(id, { status: 'pausing' });
    await addRunEvent({ runId: id, type: 'run_pause_requested' });
    return getRunSession(id);
}

export async function resumeRun(id) {
    const session = await requireRun(id);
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
        if (job?.slurm_job_id) {
            await cancelSlurmJob(job.slurm_job_id);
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

export async function retrySample(id, sampleId) {
    await requireRun(id);
    await addRunEvent({ runId: id, sampleId, type: 'sample_retry_requested' });
    throw new Error('样本重试尚未实现');
}

export async function requestRefresh(id) {
    return refreshRun(id);
}
