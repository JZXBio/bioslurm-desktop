// electron/services/runDatabase/RunEventRepository.js
import crypto from 'crypto';
import { execute, queryAll } from './connection.js';

export async function addRunEvent({ runId, sampleId = null, taskId = null, type, payload = null }) {
    const id = `evt_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
    await execute(
        `INSERT INTO run_event(id, run_id, sample_id, task_id, type, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [id, runId, sampleId, taskId, type, payload == null ? null : JSON.stringify(payload), Date.now()]
    );
    return id;
}

export async function listRunEvents(runId, limit = 200) {
    const rows = await queryAll(
        'SELECT * FROM run_event WHERE run_id = ? ORDER BY created_at DESC LIMIT ?',
        [runId, limit]
    );
    return rows.map((row) => {
        const out = { ...row };
        if (typeof out.payload_json === 'string' && out.payload_json) {
            try { out.payload_json = JSON.parse(out.payload_json); } catch { /* keep raw */ }
        }
        return out;
    });
}
