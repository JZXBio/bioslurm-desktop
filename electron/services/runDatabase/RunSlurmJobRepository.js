// electron/services/runDatabase/RunSlurmJobRepository.js
import { execute, queryAll, queryOne } from './connection.js';

function decode(row) {
    if (!row) return null;
    const out = { ...row };
    if (typeof out.raw_json === 'string' && out.raw_json) {
        try { out.raw_json = JSON.parse(out.raw_json); } catch { /* keep raw */ }
    }
    return out;
}

export async function upsertRunSlurmJob(data = {}) {
    const now = Date.now();
    const id = data.id || `slurm_${data.run_id}_${data.sample_key}`;
    await execute(
        `INSERT INTO run_slurm_job (
            id, run_id, sample_id, sample_key, slurm_job_id,
            state_file, heartbeat_file, plan_file, script_file, partition, cpus, memory, time_limit,
            status, submitted_at, started_at, finished_at, exit_code, error,
            raw_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id, sample_id) DO UPDATE SET
            slurm_job_id = excluded.slurm_job_id,
            state_file = excluded.state_file,
            heartbeat_file = excluded.heartbeat_file,
            plan_file = excluded.plan_file,
            script_file = excluded.script_file,
            partition = excluded.partition,
            cpus = excluded.cpus,
            memory = excluded.memory,
            time_limit = excluded.time_limit,
            status = excluded.status,
            started_at = excluded.started_at,
            finished_at = excluded.finished_at,
            exit_code = excluded.exit_code,
            error = excluded.error,
            raw_json = excluded.raw_json,
            updated_at = excluded.updated_at`,
        [
            id,
            data.run_id || '',
            data.sample_id || '',
            data.sample_key || '',
            data.slurm_job_id || '',
            data.state_file || '',
            data.heartbeat_file || '',
            data.plan_file || '',
            data.script_file || '',
            data.partition || '',
            data.cpus || null,
            data.memory || '',
            data.time_limit || '',
            data.status || 'submitted',
            data.submitted_at || now,
            data.started_at || null,
            data.finished_at || null,
            data.exit_code ?? null,
            data.error || '',
            data.raw_json ? JSON.stringify(data.raw_json) : '',
            data.created_at || now,
            now,
        ]
    );
    return decode(await queryOne(
        'SELECT * FROM run_slurm_job WHERE run_id = ? AND sample_id = ?',
        [data.run_id || '', data.sample_id || '']
    ));
}

export async function listRunSlurmJobs(runId) {
    return (await queryAll(
        'SELECT * FROM run_slurm_job WHERE run_id = ? ORDER BY created_at ASC',
        [runId]
    )).map(decode);
}

export async function getRunSlurmJobBySample(runId, sampleId) {
    return decode(await queryOne(
        'SELECT * FROM run_slurm_job WHERE run_id = ? AND sample_id = ?',
        [runId, sampleId]
    ));
}
