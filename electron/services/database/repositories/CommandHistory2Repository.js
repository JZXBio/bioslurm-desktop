// electron/services/database/repositories/CommandHistory2Repository.js
import { getDb } from '../connection.js';

function generateId() {
    return `cmd2_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function getNowUTC() {
    return new Date().toISOString();
}

export function createCommandHistory2(record) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const id = record.id || generateId();
        const now = getNowUTC();

        db.run(`
            INSERT INTO command_history2 (
                id, session_id, terminal_id, display_id,
                command, cwd, exit_code,
                remote_username, hostname,
                started_at, finished_at, duration_ms,
                created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            record.sessionId || null,
            record.terminalId || '',
            record.displayId || record.terminalId || '',
            record.command || '',
            record.cwd || '',
            typeof record.exitCode === 'number' ? record.exitCode : null,
            record.remoteUsername || '',
            record.hostname || '',
            record.startedAt || null,
            record.finishedAt || null,
            typeof record.durationMs === 'number' ? record.durationMs : null,
            now,
        ], (err) => {
            if (err) reject(new Error(err.message));
            else resolve(id);
        });
    });
}

export function getCommandHistory2List(serverUserUuid, options = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const { limit = 100, offset = 0, terminalId, keyword, sessionId } = options;

        let sql = `
            SELECT
                h.*,
                s.server_user_uuid  AS session_user_uuid,
                s.server_connect_id AS session_connect_id,
                s.boot_id           AS session_boot_id,
                s.host              AS session_host,
                s.remote_username   AS session_remote_username,
                s.connected_at      AS session_connected_at
            FROM command_history2 h
            INNER JOIN server_user_session s ON s.id = h.session_id
            WHERE s.server_user_uuid = ?
        `;
        const params = [serverUserUuid];

        if (terminalId) {
            sql += ' AND h.terminal_id = ?';
            params.push(terminalId);
        }
        if (sessionId) {
            sql += ' AND h.session_id = ?';
            params.push(sessionId);
        }
        if (keyword) {
            sql += ' AND h.command LIKE ?';
            params.push(`%${keyword}%`);
        }

        sql += ' ORDER BY h.created_at DESC LIMIT ? OFFSET ?';
        params.push(limit, offset);

        db.all(sql, params, (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

export function getCommandHistory2Count(serverUserUuid, options = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const { terminalId, keyword, sessionId } = options;

        let sql = `
            SELECT COUNT(*) AS count
            FROM command_history2 h
            INNER JOIN server_user_session s ON s.id = h.session_id
            WHERE s.server_user_uuid = ?
        `;
        const params = [serverUserUuid];

        if (terminalId) {
            sql += ' AND h.terminal_id = ?';
            params.push(terminalId);
        }
        if (sessionId) {
            sql += ' AND h.session_id = ?';
            params.push(sessionId);
        }
        if (keyword) {
            sql += ' AND h.command LIKE ?';
            params.push(`%${keyword}%`);
        }

        db.get(sql, params, (err, row) => {
            if (err) reject(new Error(err.message));
            else resolve(row?.count || 0);
        });
    });
}

export function getCommandHistory2ById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const sql = `
            SELECT
                h.*,
                s.server_user_uuid  AS session_user_uuid,
                s.server_connect_id AS session_connect_id,
                s.boot_id           AS session_boot_id,
                s.host              AS session_host,
                s.remote_username   AS session_remote_username,
                s.connected_at      AS session_connected_at
            FROM command_history2 h
            LEFT JOIN server_user_session s ON s.id = h.session_id
            WHERE h.id = ?
        `;

        db.get(sql, [id], (err, row) => {
            if (err) reject(new Error(err.message));
            else resolve(row || null);
        });
    });
}

export function deleteCommandHistory2(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run('DELETE FROM command_history2 WHERE id = ?', [id], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

export function clearCommandHistory2(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`
            DELETE FROM command_history2
            WHERE id IN (
                SELECT h.id
                FROM command_history2 h
                INNER JOIN server_user_session s ON s.id = h.session_id
                WHERE s.server_user_uuid = ?
            )
        `, [serverUserUuid], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

export function cleanupCommandHistory2(serverUserUuid, keepCount = 1000) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`
            DELETE FROM command_history2
            WHERE id IN (
                SELECT h.id
                FROM command_history2 h
                INNER JOIN server_user_session s ON s.id = h.session_id
                WHERE s.server_user_uuid = ?
                  AND h.id NOT IN (
                      SELECT h2.id
                      FROM command_history2 h2
                      INNER JOIN server_user_session s2 ON s2.id = h2.session_id
                      WHERE s2.server_user_uuid = ?
                      ORDER BY h2.created_at DESC
                      LIMIT ?
                  )
            )
        `, [serverUserUuid, serverUserUuid, keepCount], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

// 🔥 过滤 clear，数字才和列表一致
export function getCommandHistory2GroupedByTerminal(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const sql = `
            SELECT
                s.id              AS session_id,
                s.boot_id         AS boot_id,
                s.host            AS host,
                s.remote_username AS remote_username,
                s.connected_at    AS connected_at,
                s.disconnected_at AS disconnected_at,
                s.status          AS status,
                h.terminal_id     AS terminal_id,
                COALESCE(h.display_id, h.terminal_id) AS display_id,
                COUNT(h.id)       AS count
            FROM server_user_session s
            INNER JOIN command_history2 h ON h.session_id = s.id
            WHERE s.server_user_uuid = ?
              AND TRIM(h.command) != 'clear'
            GROUP BY s.id, h.terminal_id, h.display_id
            ORDER BY s.connected_at DESC, h.terminal_id ASC
        `;

        db.all(sql, [serverUserUuid], (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

// 🔥 过滤 clear
export function getCommandHistory2GroupedBySession(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const sql = `
            SELECT
                s.id              AS session_id,
                s.boot_id         AS boot_id,
                s.host            AS host,
                s.remote_username AS remote_username,
                s.connected_at    AS connected_at,
                s.disconnected_at AS disconnected_at,
                s.status          AS status,
                COUNT(h.id)       AS count
            FROM server_user_session s
            INNER JOIN command_history2 h ON h.session_id = s.id
            WHERE s.server_user_uuid = ?
              AND TRIM(h.command) != 'clear'
            GROUP BY s.id
            ORDER BY s.connected_at DESC
        `;

        db.all(sql, [serverUserUuid], (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}