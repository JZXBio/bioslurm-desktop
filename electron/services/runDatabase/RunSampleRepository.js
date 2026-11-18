// electron/services/runDatabase/RunSampleRepository.js
import { execute, queryAll, queryOne } from './connection.js';

function decode(row) {
    if (!row) return null;
    const out = { ...row };
    if (typeof out.input_json === 'string' && out.input_json) {
        try { out.input_json = JSON.parse(out.input_json); } catch { /* keep raw */ }
    }
    return out;
}

export async function createRunSamples(samples = []) {
    for (const sample of samples) {
        await execute(
            `INSERT INTO run_sample
                (id, run_id, sample_index, sample_key, status, workdir, input_json, snapshot_revision, started_at, finished_at, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                sample.id,
                sample.run_id,
                sample.sample_index,
                sample.sample_key,
                sample.status || 'pending',
                sample.workdir || '',
                sample.input_json == null ? null : JSON.stringify(sample.input_json),
                sample.snapshot_revision || 1,
                sample.started_at || null,
                sample.finished_at || null,
                sample.error || null,
            ]
        );
    }
}

export async function updateRunSample(id, patch = {}) {
    const values = { ...patch };
    if (values.input_json != null && typeof values.input_json !== 'string') {
        values.input_json = JSON.stringify(values.input_json);
    }
    const entries = Object.entries(values);
    if (entries.length === 0) return getRunSample(id);
    await execute(
        `UPDATE run_sample SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`,
        [...entries.map(([, value]) => value ?? null), id]
    );
    return getRunSample(id);
}

export async function getRunSample(id) {
    return decode(await queryOne('SELECT * FROM run_sample WHERE id = ?', [id]));
}

export async function listRunSamples(runId) {
    const rows = await queryAll('SELECT * FROM run_sample WHERE run_id = ? ORDER BY sample_index ASC', [runId]);
    return rows.map(decode);
}
