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
