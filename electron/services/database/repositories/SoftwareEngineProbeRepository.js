// electron/services/database/repositories/SoftwareEngineProbeRepository.js
import { getDb } from '../connection.js';

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) { reject(new Error('数据库未初始化')); return; }
        db.all(sql, params, (err, rows) => {
            if (err) reject(err);
            else resolve(rows || []);
        });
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
function genId() { return `seprobe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

export async function getSoftwareEngineProbe({ userUuid = '', connectId = '', engine = '' } = {}) {
    const rows = await all(
        'SELECT * FROM software_engine_probe WHERE user_uuid = ? AND connect_id = ? AND engine = ? LIMIT 1',
        [String(userUuid || ''), String(connectId || ''), String(engine || '')]
    );
    return rows[0] || null;
}

export async function saveSoftwareEngineProbe({
    userUuid = '',
    connectId = '',
    engine = '',
    found = false,
    target = '',
    message = '',
    checkedAt = '',
} = {}) {
    const user = String(userUuid || '').trim();
    const conn = String(connectId || '').trim();
    const name = String(engine || '').trim();
    if (!user) throw new Error('缺少用户标识');
    if (!name) throw new Error('缺少引擎类型');
    const ts = checkedAt || now();
    await run(
        `INSERT INTO software_engine_probe
            (id,user_uuid,connect_id,engine,found,target,message,checked_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?)
         ON CONFLICT(user_uuid,connect_id,engine) DO UPDATE SET
            found=excluded.found,
            target=excluded.target,
            message=excluded.message,
            checked_at=excluded.checked_at,
            updated_at=excluded.updated_at`,
        [
            genId(), user, conn, name,
            found ? 1 : 0,
            String(target || ''),
            String(message || ''),
            ts, now(),
        ]
    );
    return getSoftwareEngineProbe({ userUuid: user, connectId: conn, engine: name });
}

export async function clearSoftwareEngineProbes({ userUuid = '', connectId = '' } = {}) {
    await run(
        'DELETE FROM software_engine_probe WHERE user_uuid = ? AND connect_id = ?',
        [String(userUuid || ''), String(connectId || '')]
    );
    return { success: true };
}
