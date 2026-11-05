// electron/services/database/repositories/CommandHistoryRepository.js
import { getDb } from '../connection.js';

export const OPERATION_TYPE = {
    RENAME: 'rename',
    DELETE: 'delete',
    COPY: 'copy',
    MOVE: 'move',
    COMPRESS: 'compress',
    EXTRACT: 'extract',
    CHANGE_PERMISSION: 'change_permission',
    UPLOAD: 'upload',
    DOWNLOAD: 'download',
    NEW_FOLDER: 'new_folder',
    NEW_FILE: 'new_file',
};

export const STATUS = {
    PENDING: 'pending',
    RUNNING: 'running',
    SUCCESS: 'success',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
    PARTIAL: 'partial',
};

function generateId() {
    return `cmd_${Date.now()}_${Math.random().toString(36).substr(2, 8)}`;
}

function getNowUTC() {
    return new Date().toISOString();
}

export function createCommandHistory(record) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        const id = record.id || generateId();
        const now = getNowUTC();

        db.run(`
            INSERT INTO command_history (
                id, session_id,
                operation_type, operation_name,
                source_path, target_path, file_count, total_size,
                status, message, error,
                started_at, completed_at, duration_ms,
                pid, exec_id, command,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            record.sessionId || null,
            record.operationType || '',
            record.operationName || '',
            record.sourcePath || '',
            record.targetPath || '',
            record.fileCount || 0,
            record.totalSize || 0,
            record.status || STATUS.PENDING,
            record.message || '',
            record.error || '',
            record.startedAt || now,
            record.completedAt || null,
            record.durationMs || null,
            record.pid || null,
            record.execId || null,
            record.command || '',
            now,
            now
        ], (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(id);
            }
        });
    });
}

export function updateCommandHistory(id, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        const fields = [];
        const values = [];

        const allowedFields = [
            'status', 'message', 'error', 'completed_at', 'duration_ms',
            'pid', 'exec_id', 'file_count', 'total_size', 'command'
        ];

        for (const [key, value] of Object.entries(updates)) {
            if (allowedFields.includes(key)) {
                fields.push(`${key} = ?`);
                values.push(value);
            }
        }

        if (fields.length === 0) {
            resolve();
            return;
        }

        values.push(getNowUTC());
        values.push(id);

        db.run(`
            UPDATE command_history 
            SET ${fields.join(', ')}, updated_at = ? 
            WHERE id = ?
        `, values, (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve();
            }
        });
    });
}

export function completeCommandHistory(id, message = '✅ 完成') {
    return updateCommandHistory(id, {
        status: STATUS.SUCCESS,
        message: message,
        completed_at: getNowUTC(),
    });
}

export function failCommandHistory(id, error) {
    return updateCommandHistory(id, {
        status: STATUS.FAILED,
        error: error || '操作失败',
        completed_at: getNowUTC(),
    });
}

export function partialCommandHistory(id, message = '⚠️ 部分完成') {
    return updateCommandHistory(id, {
        status: STATUS.PARTIAL,
        message: message,
        completed_at: getNowUTC(),
    });
}

export function cancelCommandHistory(id, message = '⏹️ 已取消') {
    return updateCommandHistory(id, {
        status: STATUS.CANCELLED,
        message: message,
        completed_at: getNowUTC(),
    });
}

export function getCommandHistory(serverUserUuid, options = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        const { limit = 100, offset = 0, status, operationType, sessionId } = options;

        let sql = `
            SELECT
                h.*,
                s.server_user_uuid  AS session_user_uuid,
                s.server_connect_id AS session_connect_id,
                s.boot_id           AS session_boot_id,
                s.host              AS session_host,
                s.remote_username   AS session_remote_username,
                s.connected_at      AS session_connected_at
            FROM command_history h
            INNER JOIN server_user_session s ON s.id = h.session_id
            WHERE s.server_user_uuid = ?
        `;
        const params = [serverUserUuid];

        if (status) {
            sql += ' AND h.status = ?';
            params.push(status);
        }

        if (operationType) {
            sql += ' AND h.operation_type = ?';
            params.push(operationType);
        }

        if (sessionId) {
            sql += ' AND h.session_id = ?';
            params.push(sessionId);
        }

        sql += ' ORDER BY h.created_at DESC LIMIT ? OFFSET ?';
        params.push(limit, offset);

        db.all(sql, params, (err, rows) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(rows || []);
            }
        });
    });
}

export function getCommandHistoryCount(serverUserUuid, options = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        let sql = `
            SELECT COUNT(*) AS count
            FROM command_history h
            INNER JOIN server_user_session s ON s.id = h.session_id
            WHERE s.server_user_uuid = ?
        `;
        const params = [serverUserUuid];

        const { status, operationType, sessionId } = options;
        if (status) {
            sql += ' AND h.status = ?';
            params.push(status);
        }
        if (operationType) {
            sql += ' AND h.operation_type = ?';
            params.push(operationType);
        }
        if (sessionId) {
            sql += ' AND h.session_id = ?';
            params.push(sessionId);
        }

        db.get(sql, params, (err, row) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(row?.count || 0);
            }
        });
    });
}

export function getCommandHistoryById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        const sql = `
            SELECT
                h.*,
                s.server_user_uuid  AS session_user_uuid,
                s.server_connect_id AS session_connect_id,
                s.boot_id           AS session_boot_id,
                s.host              AS session_host,
                s.remote_username   AS session_remote_username,
                s.connected_at      AS session_connected_at
            FROM command_history h
            LEFT JOIN server_user_session s ON s.id = h.session_id
            WHERE h.id = ?
        `;

        db.get(sql, [id], (err, row) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(row || null);
            }
        });
    });
}

export function deleteCommandHistory(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.run('DELETE FROM command_history WHERE id = ?', [id], (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve();
            }
        });
    });
}

/**
 * 🔥 清理旧记录
 *   keepCount > 0  → 保留最近 keepCount 条
 *   keepCount <= 0 → 全删
 */
export function cleanupOldHistory(serverUserUuid, keepCount = 500) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        // 🔥 keepCount <= 0 → 全删
        if (keepCount <= 0) {
            db.run(`
                DELETE FROM command_history
                WHERE id IN (
                    SELECT h.id
                    FROM command_history h
                    INNER JOIN server_user_session s ON s.id = h.session_id
                    WHERE s.server_user_uuid = ?
                )
            `, [serverUserUuid], (err) => {
                if (err) reject(new Error(err.message));
                else resolve();
            });
            return;
        }

        // 保留型
        db.run(`
            DELETE FROM command_history
            WHERE id IN (
                SELECT h.id
                FROM command_history h
                INNER JOIN server_user_session s ON s.id = h.session_id
                WHERE s.server_user_uuid = ?
                  AND h.id NOT IN (
                      SELECT h2.id
                      FROM command_history h2
                      INNER JOIN server_user_session s2 ON s2.id = h2.session_id
                      WHERE s2.server_user_uuid = ?
                      ORDER BY h2.created_at DESC
                      LIMIT ?
                  )
            )
        `, [serverUserUuid, serverUserUuid, keepCount], (err) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve();
            }
        });
    });
}

export function getCommandHistoryGroupedBySession(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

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
            INNER JOIN command_history h ON h.session_id = s.id
            WHERE s.server_user_uuid = ?
            GROUP BY s.id
            ORDER BY s.connected_at DESC
        `;

        db.all(sql, [serverUserUuid], (err, rows) => {
            if (err) {
                reject(new Error(err.message));
            } else {
                resolve(rows || []);
            }
        });
    });
}