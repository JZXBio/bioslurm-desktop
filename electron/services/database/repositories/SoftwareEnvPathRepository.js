// electron/services/database/repositories/SoftwareEnvPathRepository.js
import { getDb } from '../connection.js';

function now() { return new Date().toISOString(); }
function genId() { return `senv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.all(sql, params, (err, rows) => (err ? reject(err) : resolve(rows || [])));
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

export async function listSoftwareEnvPaths(userUuid, source = '') {
    const user = String(userUuid || '');
    if (!user) return [];
    if (source) {
        return all(
            'SELECT * FROM software_envpath WHERE user_uuid = ? AND source = ? ORDER BY created_at ASC',
            [user, source]
        );
    }
    return all('SELECT * FROM software_envpath WHERE user_uuid = ? ORDER BY created_at ASC', [user]);
}

export async function addSoftwareEnvPath({ userUuid, source, path } = {}) {
    const user = String(userUuid || '').trim();
    const src = String(source || '').trim();
    const p = String(path || '').trim();
    if (!user) throw new Error('缺少用户标识');
    if (!src) throw new Error('缺少来源类型');
    if (!p) throw new Error('路径不能为空');
    const ts = now();
    await run(
        `INSERT OR IGNORE INTO software_envpath
            (id,user_uuid,source,path,created_at,updated_at)
         VALUES (?,?,?,?,?,?)`,
        [genId(), user, src, p, ts, ts]
    );
    return { success: true };
}

export async function removeSoftwareEnvPath({ userUuid, source, path } = {}) {
    const user = String(userUuid || '').trim();
    const src = String(source || '').trim();
    const p = String(path || '').trim();
    if (!user) throw new Error('缺少用户标识');
    await run(
        'DELETE FROM software_envpath WHERE user_uuid = ? AND source = ? AND path = ?',
        [user, src, p]
    );
    return { success: true };
}
