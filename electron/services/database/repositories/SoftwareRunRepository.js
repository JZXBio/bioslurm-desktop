import { getDb } from '../connection.js';

function now() { return new Date().toISOString(); }
function genId() { return `run_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }
function safeJson(text, fallback) {
    try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
}
function rowToRecord(row) {
    if (!row) return null;
    return { ...row, config: safeJson(row.config, {}) };
}
function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.run(sql, params, function onDone(err) {
            if (err) reject(err);
            else resolve({ changes: this.changes, lastID: this.lastID });
        });
    });
}
function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
    });
}
function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row || null)));
    });
}

export async function listSoftwareRuns(userUuid = '') {
    const rows = await all(
        'SELECT * FROM software_run WHERE user_uuid = ? ORDER BY created_at DESC',
        [userUuid]
    );
    return rows
        .map(rowToRecord)
        .filter((record) => record?.config?.hidden !== true);
}

export async function getSoftwareRun(id) {
    return rowToRecord(await get('SELECT * FROM software_run WHERE id = ?', [id]));
}

export async function listHiddenSoftwareRuns(userUuid = '') {
    const rows = await all(
        'SELECT * FROM software_run WHERE user_uuid = ? ORDER BY created_at DESC',
        [userUuid]
    );
    return rows
        .map(rowToRecord)
        .filter((record) => record?.config?.hidden === true);
}

export async function listAllSoftwareRuns() {
    const rows = await all('SELECT * FROM software_run ORDER BY created_at DESC');
    return rows.map(rowToRecord);
}

export async function saveSoftwareRun(data = {}) {
    const id = data.id || genId();
    const existing = await getSoftwareRun(id);
    const ts = now();
    const record = {
        id,
        user_uuid: String(data.user_uuid ?? existing?.user_uuid ?? ''),
        name: String(data.name || '').trim(),
        status: String(data.status || existing?.status || 'pending'),
        command_flow_id: String(data.command_flow_id ?? existing?.command_flow_id ?? ''),
        command_flow_name: String(data.command_flow_name ?? existing?.command_flow_name ?? ''),
        config: JSON.stringify(data.config ?? existing?.config ?? {}),
        result: String(data.result ?? existing?.result ?? ''),
        error_message: String(data.error_message ?? existing?.error_message ?? ''),
        started_at: data.started_at ?? existing?.started_at ?? null,
        finished_at: data.finished_at ?? existing?.finished_at ?? null,
        created_at: existing?.created_at || ts,
        updated_at: ts,
    };
    if (!record.name) throw new Error('作业名称不能为空');

    if (existing) {
        await run(
            `UPDATE software_run SET
                user_uuid=?, name=?, status=?, command_flow_id=?, command_flow_name=?,
                config=?, result=?, error_message=?, started_at=?, finished_at=?, updated_at=?
             WHERE id=?`,
            [record.user_uuid, record.name, record.status, record.command_flow_id,
                record.command_flow_name, record.config, record.result, record.error_message,
                record.started_at, record.finished_at, record.updated_at, id]
        );
    } else {
        await run(
            `INSERT INTO software_run
                (id,user_uuid,name,status,command_flow_id,command_flow_name,config,result,
                 error_message,started_at,finished_at,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            [record.id, record.user_uuid, record.name, record.status, record.command_flow_id,
                record.command_flow_name, record.config, record.result, record.error_message,
                record.started_at, record.finished_at, record.created_at, record.updated_at]
        );
    }
    return getSoftwareRun(id);
}

export async function deleteSoftwareRun(id) {
    await run('DELETE FROM software_run WHERE id = ?', [id]);
    return { success: true };
}
