// electron/services/database/repositories/SoftwareManualRepository.js
import { getDb } from '../connection.js';

function now() { return new Date().toISOString(); }
function genId() { return `sman_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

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

export async function listSoftwareManuals(userUuid, search = '') {
    const user = String(userUuid || '');
    if (!user) return [];
    const kw = String(search || '').trim();
    if (kw) {
        return all(
            `SELECT * FROM software_manual
             WHERE user_uuid = ? AND (name LIKE ? OR version LIKE ? OR help_command LIKE ?)
             ORDER BY updated_at DESC`,
            [user, `%${kw}%`, `%${kw}%`, `%${kw}%`]
        );
    }
    return all('SELECT * FROM software_manual WHERE user_uuid = ? ORDER BY updated_at DESC', [user]);
}

export async function getSoftwareManual(id) {
    return get('SELECT * FROM software_manual WHERE id = ?', [id]);
}

export async function saveSoftwareManual(data = {}) {
    const id = data.id || genId();
    const existing = await getSoftwareManual(id);
    const ts = now();
    const record = {
        id,
        user_uuid: String(data.user_uuid || existing?.user_uuid || ''),
        software_interface_id: String(data.software_interface_id || ''),
        name: String(data.name || '').trim(),
        version: String(data.version || '').trim(),
        help_command: String(data.help_command || ''),
        help_content: String(data.help_content || ''),
        format: String(data.format || 'text'),
        note: String(data.note || ''),
        created_at: existing?.created_at || ts,
        updated_at: ts,
    };
    if (!record.user_uuid) throw new Error('缺少用户标识');
    if (!record.name) throw new Error('软件名称不能为空');
    if (existing) {
        await run(
            `UPDATE software_manual SET
                software_interface_id=?, name=?, version=?, help_command=?,
                help_content=?, format=?, note=?, updated_at=?
             WHERE id=?`,
            [record.software_interface_id, record.name, record.version, record.help_command,
                record.help_content, record.format, record.note, record.updated_at, id]
        );
    } else {
        await run(
            `INSERT INTO software_manual
                (id,user_uuid,software_interface_id,name,version,help_command,
                 help_content,format,note,created_at,updated_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [record.id, record.user_uuid, record.software_interface_id, record.name, record.version,
                record.help_command, record.help_content, record.format, record.note,
                record.created_at, record.updated_at]
        );
    }
    return getSoftwareManual(id);
}

export async function deleteSoftwareManual(id) {
    await run('DELETE FROM software_manual WHERE id = ?', [id]);
    return { success: true };
}
