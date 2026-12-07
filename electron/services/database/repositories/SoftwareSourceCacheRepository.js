// electron/services/database/repositories/SoftwareSourceCacheRepository.js
import { getDb } from '../connection.js';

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

function now() { return new Date().toISOString(); }
function genId() { return `sscan_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

export async function getSoftwareSourceCache({ userUuid = '', connectId = '', source = '' } = {}) {
    const rows = await all(
        'SELECT * FROM software_source_cache WHERE user_uuid = ? AND connect_id = ? AND source = ? LIMIT 1',
        [String(userUuid || ''), String(connectId || ''), String(source || '')]
    );
    return rows[0] || null;
}

export async function saveSoftwareSourceCache({
    userUuid = '',
    connectId = '',
    source = '',
    payload = {},
    checkedAt = '',
} = {}) {
    const user = String(userUuid || '').trim();
    const conn = String(connectId || '').trim();
    const src = String(source || '').trim();
    if (!user) throw new Error('缺少用户标识');
    if (!src) throw new Error('缺少来源类型');
    const text = JSON.stringify(payload ?? {});
    const ts = checkedAt || now();
    await run(
        `INSERT INTO software_source_cache
            (id,user_uuid,connect_id,source,payload,checked_at,updated_at)
         VALUES (?,?,?,?,?,?,?)
         ON CONFLICT(user_uuid,connect_id,source) DO UPDATE SET
            payload=excluded.payload,
            checked_at=excluded.checked_at,
            updated_at=excluded.updated_at`,
        [genId(), user, conn, src, text, ts, now()]
    );
    return getSoftwareSourceCache({ userUuid: user, connectId: conn, source: src });
}

export async function clearSoftwareSourceCache({ userUuid = '', connectId = '' } = {}) {
    await run(
        'DELETE FROM software_source_cache WHERE user_uuid = ? AND connect_id = ?',
        [String(userUuid || ''), String(connectId || '')]
    );
    return { success: true };
}
