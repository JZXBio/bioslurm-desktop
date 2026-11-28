// electron/modules/run/RunSlurm.js
import path from 'path';
import { ensureRemoteDir, runRemote, shQuote, uploadRemoteFile, writeRemoteJson } from './RunSsh.js';

function safeName(value) {
    return String(value || 'sample').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'sample';
}

export async function submitSampleJob({ session, sample, sampleId, plan, config, runRoot, controllerDir, nodeBin }) {
    const sampleKey = sample.sampleKey;
    const base = path.posix.join(runRoot, 'slurm', safeName(sampleId));
    await ensureRemoteDir(base);
    const heartbeatPath = `${runRoot}/heartbeat.${sampleKey}.json`;
    // 重试时旧 Controller 的心跳可能仍是旧的，先清掉，避免新作业刚提交就被判超时。
    await runRemote(`rm -f ${shQuote(heartbeatPath)} 2>/dev/null || true`).catch(() => {});
    const planPath = `${base}/plan.json`;
    const statePath = `${base}/state.json`;
    const scriptPath = `${base}/job.sh`;
    const outputPath = `${base}/slurm-%j.out`;
    const samplePlan = { ...plan, samples: [sample] };
    await writeRemoteJson(planPath, samplePlan);
    const slurm = config.slurm || {};
    const jobName = safeName(`bioslurm-${session.id}-${sampleKey}`);
    const script = [
        '#!/usr/bin/env bash',
        `#SBATCH --job-name=${jobName}`,
        `#SBATCH --output=${outputPath}`,
        `#SBATCH --error=${outputPath}`,
        `#SBATCH --cpus-per-task=${Number(slurm.cpusPerSample) || 1}`,
        slurm.partition ? `#SBATCH --partition=${slurm.partition}` : '',
        slurm.memory ? `#SBATCH --mem=${slurm.memory}` : '',
        slurm.time ? `#SBATCH --time=${slurm.time}` : '',
        '',
        'set -euo pipefail',
        `cd ${shQuote(runRoot)}`,
        'export BIOSLURM_SAMPLE_CPUS="${SLURM_CPUS_PER_TASK:-1}"',
        'export OMP_NUM_THREADS="${SLURM_CPUS_PER_TASK:-1}"',
        `${shQuote(nodeBin)} ${shQuote(`${controllerDir}/controller.cjs`)} --root ${shQuote(runRoot)} --plan ${shQuote(planPath)} --state ${shQuote(statePath)} --sample ${shQuote(sampleKey)}`,
        '',
    ].filter(Boolean).join('\n');
    await uploadRemoteFile(scriptPath, script, '755');
    const extra = slurm.extra ? `${slurm.extra} ` : '';
    const command = `sbatch --parsable ${extra}${shQuote(scriptPath)}`;
    const result = await runRemote(command);
    const jobId = String(result?.stdout || '').trim().split(/\s+/).pop();
    if (!jobId) throw new Error(`sbatch 未返回作业号: ${result?.stdout || ''}`);
    return {
        slurm_job_id: jobId,
        state_file: statePath,
        heartbeat_file: `${runRoot}/heartbeat.${sampleKey}.json`,
        plan_file: planPath,
        script_file: scriptPath,
        partition: slurm.partition || '',
        cpus: Number(slurm.cpusPerSample) || 1,
        memory: slurm.memory || '',
        time_limit: slurm.time || '',
        status: 'submitted',
        submitted_at: Date.now(),
        raw_json: { command, stdout: String(result?.stdout || '').trim() },
    };
}

export async function cancelSlurmJob(jobId) {
    if (!jobId) return;
    await runRemote(`scancel ${shQuote(String(jobId))}`);
}

function normalizeSlurmState(raw) {
    const state = String(raw || '').trim().toUpperCase().split(/\s+/)[0];
    if (!state) return { status: '', raw: '' };
    if (['PENDING', 'CONFIGURING', 'REQUEUED', 'RESV_DEL_HOLD', 'SUSPENDED'].includes(state)) {
        return { status: 'submitted', raw: state };
    }
    if (['RUNNING', 'COMPLETING', 'STAGE_OUT'].includes(state)) {
        return { status: 'running', raw: state };
    }
    if (state === 'COMPLETED') return { status: 'completed', raw: state };
    if (state === 'CANCELLED' || state === 'CANCELLED+') return { status: 'canceled', raw: state };
    if (['FAILED', 'TIMEOUT', 'OUT_OF_MEMORY', 'NODE_FAIL', 'PREEMPTED', 'BOOT_FAIL', 'DEADLINE'].includes(state)) {
        return { status: 'failed', raw: state };
    }
    return { status: 'submitted', raw: state };
}

export async function querySlurmJob(jobId) {
    if (!jobId) return { status: '', raw: '' };
    const id = shQuote(String(jobId));
    try {
        const running = await runRemote(`squeue -h -j ${id} -o '%T' 2>/dev/null || true`);
        const state = String(running?.stdout || '').trim().split(/\r?\n/).filter(Boolean)[0] || '';
        if (state) return normalizeSlurmState(state);
    } catch { /* scontrol fallback */ }
    try {
        const control = await runRemote(`scontrol show job ${id} 2>/dev/null || true`);
        const text = String(control?.stdout || '');
        const state = text.match(/JobState=([A-Z_+]+)/i)?.[1] || '';
        const exitCode = text.match(/ExitCode=([0-9]+:[0-9]+)/i)?.[1] || '';
        if (state) return { ...normalizeSlurmState(state), exitCode };
    } catch { /* sacct fallback */ }
    try {
        const accounting = await runRemote(
            `sacct -n -X -P -j ${id} --format=State,ExitCode 2>/dev/null || true`
        );
        const line = String(accounting?.stdout || '').trim().split(/\r?\n/).filter(Boolean)[0] || '';
        if (!line) return { status: '', raw: '' };
        const [state, exitCode] = line.split('|');
        return { ...normalizeSlurmState(state), exitCode: exitCode || '' };
    } catch {
        return { status: '', raw: '' };
    }
}

export async function waitForSlurmJobEnd(jobId, timeoutMs = 8000) {
    if (!jobId) return true;
    const deadline = Date.now() + Math.max(1000, timeoutMs);
    while (Date.now() < deadline) {
        const result = await querySlurmJob(jobId).catch(() => ({ status: '' }));
        if (['completed', 'failed', 'canceled'].includes(result.status)) return true;
        await new Promise((resolve) => setTimeout(resolve, 500));
    }
    return false;
}
