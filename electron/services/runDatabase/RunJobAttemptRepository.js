// electron/services/runDatabase/RunJobAttemptRepository.js
import { execute, queryAll, queryOne } from './connection.js';

function decode(row) {
    if (!row) return null;
    const out = { ...row };
    if (typeof out.raw_json === 'string' && out.raw_json) {
        try { out.raw_json = JSON.parse(out.raw_json); } catch { /* keep raw */ }
    }
    return out;
}

export async function upsertRunJobAttempt(data = {}) {
    const now = Date.now();
    const id = data.id || `job_${data.task_id || 'task'}_${data.attempt || 1}`;
    await execute(
        `INSERT INTO run_job_attempt (
            id, run_id, sample_id, task_id, backend, attempt,
            external_job_id, remote_root, command_hash, status,
            submitted_at, started_at, finished_at, exit_code, error,
            raw_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(task_id, attempt) DO UPDATE SET
            external_job_id = excluded.external_job_id,
            remote_root = excluded.remote_root,
            command_hash = excluded.command_hash,
            status = excluded.status,
            submitted_at = excluded.submitted_at,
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
            data.task_id || '',
            data.backend || 'direct',
            Number(data.attempt) || 1,
            data.external_job_id || '',
            data.remote_root || '',
            data.command_hash || '',
            data.status || 'pending',
            data.submitted_at || null,
            data.started_at || null,
            data.finished_at || null,
            data.exit_code ?? null,
            data.error || '',
            data.raw_json ? JSON.stringify(data.raw_json) : '',
            data.created_at || now,
            now,
        ]
    );
    return queryOne(
        'SELECT * FROM run_job_attempt WHERE task_id = ? AND attempt = ?',
        [data.task_id || '', Number(data.attempt) || 1]
    ).then(decode);
}

export async function listRunJobAttempts(runId) {
    const rows = await queryAll(
        'SELECT * FROM run_job_attempt WHERE run_id = ? ORDER BY created_at ASC',
        [runId]
    );
    return rows.map(decode);
}
