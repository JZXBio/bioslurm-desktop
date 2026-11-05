// electron/services/database/repositories/ServerUserSessionRepository.js
import { getDb } from '../connection.js';

function getNowUTC() {
    return new Date().toISOString();
}

/**
 * 生成 session_id
 * 格式：session_${Date.now()}_${random6}
 * 与 server_connect 的 connect_xxx 风格一致，随机后缀防同毫秒冲突
 */
export function generateSessionId() {
    const rand = Math.random().toString(36).slice(2, 8);
    return `session_${Date.now()}_${rand}`;
}

/**
 * 创建一条连接会话记录（连接开始时调用）
 */
export function createServerUserSession({
    id,
    serverConnectId,
    host,
    remoteUsername,
}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const sessionId = id || generateSessionId();
        const now = getNowUTC();

        db.run(`
            INSERT INTO server_user_session (
                id, server_user_uuid, server_connect_id,
                boot_id, host, remote_username,
                connected_at, disconnected_at,
                status, error,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            sessionId,
            null,
            serverConnectId || null,
            null,
            host || '',
            remoteUsername || '',
            now,
            null,
            'connecting',
            '',
            now,
            now,
        ], (err) => {
            if (err) reject(new Error(err.message));
            else resolve(sessionId);
        });
    });
}

/**
 * 更新会话字段
 */
export function updateServerUserSession(id, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const allowed = [
            'server_user_uuid',
            'boot_id',
            'remote_username',
            'host',
            'status',
            'error',
            'disconnected_at',
        ];

        const fields = [];
        const values = [];
        for (const [k, v] of Object.entries(updates)) {
            if (allowed.includes(k)) {
                fields.push(`${k} = ?`);
                values.push(v);
            }
        }
        if (fields.length === 0) return resolve();

        values.push(getNowUTC());
        values.push(id);

        db.run(
            `UPDATE server_user_session SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`,
            values,
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

/**
 * 只回填 boot_id（如果原来是 NULL/空）
 */
export function backfillBootId(id, bootId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `UPDATE server_user_session
             SET boot_id = ?, updated_at = ?
             WHERE id = ? AND (boot_id IS NULL OR boot_id = '')`,
            [bootId, getNowUTC(), id],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

/**
 * 回填 server_user_uuid（连接成功后探测到用户时调用）
 */
export function backfillServerUserUuid(id, serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `UPDATE server_user_session
             SET server_user_uuid = ?, updated_at = ?
             WHERE id = ?`,
            [serverUserUuid, getNowUTC(), id],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function getServerUserSessionById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.get(
            `SELECT * FROM server_user_session WHERE id = ?`,
            [id],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

export function getServerUserSessionsByUser(serverUserUuid, limit = 50) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT * FROM server_user_session
             WHERE server_user_uuid = ?
             ORDER BY connected_at DESC
             LIMIT ?`,
            [serverUserUuid, limit],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

/**
 * 按 boot_id 分组，看这台机器开过几次机
 */
export function getBootsByUser(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT
                boot_id,
                MIN(connected_at) AS first_seen,
                MAX(connected_at) AS last_seen,
                COUNT(*)          AS session_count
             FROM server_user_session
             WHERE server_user_uuid = ?
               AND boot_id IS NOT NULL
               AND boot_id != ''
             GROUP BY boot_id
             ORDER BY last_seen DESC`,
            [serverUserUuid],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function deleteServerUserSession(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`DELETE FROM server_user_session WHERE id = ?`, [id], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

export function cleanupOldServerUserSessions(keepCount = 200) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`
            DELETE FROM server_user_session
            WHERE id NOT IN (
                SELECT id FROM server_user_session
                ORDER BY connected_at DESC
                LIMIT ?
            )
        `, [keepCount], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}