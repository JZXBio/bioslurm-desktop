// electron/services/runDatabase/RunSessionRepository.js
import { execute, queryAll, queryOne } from './connection.js';

const JSON_FIELDS = new Set(['config_json', 'snapshot_json', 'plan_json']);

function encode(row = {}) {
    const out = {};
    for (const [key, value] of Object.entries(row)) {
        out[key] = JSON_FIELDS.has(key) && value != null && typeof value !== 'string'
            ? JSON.stringify(value)
            : value;
    }
    return out;
}

function decode(row) {
    if (!row) return null;
    const out = { ...row };
    for (const key of JSON_FIELDS) {
        if (typeof out[key] === 'string' && out[key]) {
            try { out[key] = JSON.parse(out[key]); } catch { /* keep raw */ }
        }
    }
    return out;
}

export async function createRunSession(data) {
    const now = Date.now();
    const row = encode({
        status: 'queued',
        mode: 'direct',
        total_samples: 0,
        completed_samples: 0,
        failed_samples: 0,
        max_parallel_samples: 1,
        created_at: now,
        updated_at: now,
        ...data,
    });
    const columns = Object.keys(row);
    await execute(
        `INSERT INTO run_session (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
        columns.map((key) => row[key] ?? null)
    );
    return getRunSession(data.id);
}

export async function updateRunSession(id, patch = {}) {
    const row = encode({ ...patch, updated_at: patch.updated_at || Date.now() });
    const values = Object.entries(row);
    if (values.length === 0) return getRunSession(id);
    await execute(
        `UPDATE run_session SET ${values.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`,
        [...values.map(([, value]) => value ?? null), id]
    );
    return getRunSession(id);
}

export async function getRunSession(id) {
    return decode(await queryOne('SELECT * FROM run_session WHERE id = ?', [id]));
}

export async function getRunSessionBySource(sourceRunId) {
    return decode(await queryOne(
        'SELECT * FROM run_session WHERE source_run_id = ? ORDER BY created_at DESC LIMIT 1',
        [sourceRunId]
    ));
}

export async function listRunSessionsBySource(sourceRunId) {
    if (!sourceRunId) return [];
    return (await queryAll(
        'SELECT * FROM run_session WHERE source_run_id = ? ORDER BY created_at DESC',
        [sourceRunId]
    )).map(decode);
}

export async function findReusableRunSession(sourceRunId, signature) {
    if (!sourceRunId || !signature) return null;
    return decode(await queryOne(
        `SELECT * FROM run_session
         WHERE source_run_id = ? AND signature = ?
         ORDER BY created_at DESC LIMIT 1`,
        [sourceRunId, signature]
    ));
}

export async function listRunSessions(userUuid = '', limit = 100) {
    const rows = userUuid
        ? await queryAll('SELECT * FROM run_session WHERE user_uuid = ? ORDER BY created_at DESC LIMIT ?', [userUuid, limit])
        : await queryAll('SELECT * FROM run_session ORDER BY created_at DESC LIMIT ?', [limit]);
    return rows.map(decode);
}

export async function getActiveRunSessions() {
    const rows = await queryAll(
        `SELECT * FROM run_session
         WHERE status IN ('preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown')
         ORDER BY created_at ASC`
    );
    return rows.map(decode);
}

export async function deleteRunSession(id) {
    await execute('DELETE FROM run_session WHERE id = ?', [id]);
}

const KEEP_RUNS_PER_SOURCE = 5;
const PROTECTED_RUN_STATUSES = new Set([
    'preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown',
]);

export async function pruneRunSessionsPerSource(keep = KEEP_RUNS_PER_SOURCE) {
    const keepCount = Math.max(1, Number(keep) || KEEP_RUNS_PER_SOURCE);
    const rows = await queryAll(
        `SELECT id, source_run_id, status
         FROM run_session
         WHERE source_run_id IS NOT NULL AND source_run_id <> ''
         ORDER BY source_run_id ASC, created_at DESC, id DESC`
    );
    const groups = new Map();
    for (const row of rows) {
        const key = String(row.source_run_id);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
    }
    const removed = [];
    for (const group of groups.values()) {
        for (const row of group.slice(keepCount)) {
            if (PROTECTED_RUN_STATUSES.has(String(row.status || ''))) continue;
            await deleteRunSession(row.id);
            removed.push(row.id);
        }
    }
    return { removed };
}

export async function resetRunForClean(id, message = '已清理远端运行目录，点击开始执行重新运行') {
    await execute('DELETE FROM run_job_attempt WHERE run_id = ?', [id]);
    await execute('DELETE FROM run_slurm_job WHERE run_id = ?', [id]);
    await execute('DELETE FROM run_event WHERE run_id = ?', [id]);
    await execute(
        "UPDATE run_task SET status = 'pending', exit_code = NULL, started_at = NULL, finished_at = NULL, error = NULL WHERE run_id = ?",
        [id]
    );
    await execute(
        "UPDATE run_sample SET status = 'pending', started_at = NULL, finished_at = NULL, error = NULL WHERE run_id = ?",
        [id]
    );
    await execute(
        `UPDATE run_session
         SET status = 'failed', controller_instance = NULL, controller_pid = NULL, controller_version = NULL,
             started_at = NULL, finished_at = ?, last_heartbeat_at = NULL,
             completed_samples = 0, failed_samples = 0, error = ?, updated_at = ?
         WHERE id = ?`,
        [Date.now(), message, Date.now(), id]
    );
    return getRunSession(id);
}
