// electron/services/runDatabase/RunRevisionRepository.js
import crypto from 'crypto';
import { execute, queryAll, queryOne } from './connection.js';

export async function addRunRevision({ runId, revision, snapshot, note = '' }) {
    const id = `rev_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    await execute(
        `INSERT INTO run_revision(id, run_id, revision, snapshot_json, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [id, runId, revision, JSON.stringify(snapshot || {}), note, Date.now()]
    );
    return id;
}

export async function getLatestRevision(runId) {
    const row = await queryOne(
        'SELECT * FROM run_revision WHERE run_id = ? ORDER BY revision DESC LIMIT 1',
        [runId]
    );
    if (!row) return null;
    try { row.snapshot_json = JSON.parse(row.snapshot_json || '{}'); } catch { /* keep raw */ }
    return row;
}

export async function listRunRevisions(runId) {
    const rows = await queryAll('SELECT * FROM run_revision WHERE run_id = ? ORDER BY revision ASC', [runId]);
    return rows.map((row) => {
        const out = { ...row };
        try {
            out.snapshot_json = JSON.parse(out.snapshot_json || '{}');
        } catch { /* keep raw */ }
        return out;
    });
}
