// electron/services/database/repositories/TransferRepository.js
import { getDb } from '../connection.js';

function getNowUTC() {
    return new Date().toISOString();
}

function genId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================
// 任务级
// ============================================================
export function createTransferTask(task) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const id = task.id || genId('task');
        const now = getNowUTC();

        db.run(`
            INSERT INTO transfer_task (
                id, direction, source_path, target_path,
                server_connect_id, server_user_uuid,
                status, total_files, total_size, transferred_size,
                conflict_action, verify_hash, error,
                started_at, completed_at, hidden, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            task.direction || 'upload',
            task.sourcePath || '',
            task.targetPath || '',
            task.serverConnectId || '',
            task.serverUserUuid || '',
            task.status || 'pending',
            task.totalFiles || 0,
            task.totalSize || 0,
            task.transferredSize || 0,
            task.conflictAction || 'overwrite',
            task.verifyHash ? 1 : 0,
            task.error || '',
            task.startedAt || now,
            task.completedAt || null,
            task.hidden ? 1 : 0,
            now,
            now,
        ], (err) => {
            if (err) reject(new Error(err.message));
            else resolve(id);
        });
    });
}

export function updateTransferTask(id, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const allowed = [
            'status', 'total_files', 'total_size', 'transferred_size',
            'conflict_action', 'verify_hash', 'error', 'completed_at',
            'hidden',
        ];
        const fields = [];
        const values = [];

        for (const [k, v] of Object.entries(updates)) {
            const col = k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
            if (allowed.includes(col)) {
                fields.push(`${col} = ?`);
                values.push(v);
            }
        }
        if (fields.length === 0) return resolve();

        values.push(getNowUTC());
        values.push(id);

        db.run(
            `UPDATE transfer_task SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`,
            values,
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function hideTasks(taskIds) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!taskIds || taskIds.length === 0) return resolve();

        const placeholders = taskIds.map(() => '?').join(',');
        db.run(
            `UPDATE transfer_task SET hidden = 1, updated_at = ? WHERE id IN (${placeholders})`,
            [getNowUTC(), ...taskIds],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function unhideTasks(taskIds) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!taskIds || taskIds.length === 0) return resolve();

        const placeholders = taskIds.map(() => '?').join(',');
        db.run(
            `UPDATE transfer_task SET hidden = 0, updated_at = ? WHERE id IN (${placeholders})`,
            [getNowUTC(), ...taskIds],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

// ============================================================
// 未完成任务
// ============================================================
export function getUnfinishedTasks() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(`
            SELECT * FROM transfer_task
            WHERE status IN ('pending', 'running', 'paused')
              AND (hidden IS NULL OR hidden = 0)
            ORDER BY updated_at DESC
        `, (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

export function getUnfinishedTasksByServer(serverConnectId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(`
            SELECT * FROM transfer_task
            WHERE status IN ('pending', 'running', 'paused')
              AND server_connect_id = ?
              AND (hidden IS NULL OR hidden = 0)
            ORDER BY updated_at DESC
        `, [serverConnectId], (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

// ============================================================
// 全部任务
// ============================================================
export function getAllTasksByServer(serverConnectId, limit = 200) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(`
            SELECT * FROM transfer_task
            WHERE server_connect_id = ?
              AND (hidden IS NULL OR hidden = 0)
            ORDER BY updated_at DESC
            LIMIT ?
        `, [serverConnectId, limit], (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

export function getAllTasks(limit = 200) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(`
            SELECT * FROM transfer_task
            WHERE (hidden IS NULL OR hidden = 0)
            ORDER BY updated_at DESC
            LIMIT ?
        `, [limit], (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

export function getTransferTask(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.get(`SELECT * FROM transfer_task WHERE id = ?`, [id], (err, row) => {
            if (err) reject(new Error(err.message));
            else resolve(row || null);
        });
    });
}

export function getAllTransferTasks(limit = 200) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT * FROM transfer_task WHERE (hidden IS NULL OR hidden = 0) ORDER BY updated_at DESC LIMIT ?`,
            [limit],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function deleteTransferTask(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`DELETE FROM transfer_file WHERE task_id = ?`, [id], (err) => {
            if (err) return reject(new Error(err.message));
            db.run(`DELETE FROM transfer_task WHERE id = ?`, [id], (err2) => {
                if (err2) reject(new Error(err2.message));
                else resolve();
            });
        });
    });
}

export function markRunningAsPaused() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `UPDATE transfer_task SET status = 'paused', updated_at = ? WHERE status = 'running'`,
            [getNowUTC()],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

// ============================================================
// 文件级
// ============================================================
export function createTransferFile(file) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const id = file.id || genId('file');
        const now = getNowUTC();

        db.run(`
            INSERT INTO transfer_file (
                id, task_id, entry_id, entry_name, entry_is_dir,
                name, rel_path, source_path, target_path, part_path,
                is_directory, size, transferred_size,
                source_hash, target_hash, hash_verified,
                status, retry_count, error,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [
            id,
            file.taskId,
            file.entryId || '',
            file.entryName || '',
            file.entryIsDir ? 1 : 0,
            file.name,
            file.relPath || file.name,
            file.sourcePath || '',
            file.targetPath || '',
            file.partPath || '',
            file.isDirectory ? 1 : 0,
            file.size || 0,
            file.transferredSize || 0,
            file.sourceHash || '',
            file.targetHash || '',
            file.hashVerified ? 1 : 0,
            file.status || 'pending',
            file.retryCount || 0,
            file.error || '',
            now,
            now,
        ], (err) => (err ? reject(new Error(err.message)) : resolve(id)));
    });
}

export function createTransferFilesBatch(files) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!files || files.length === 0) return resolve([]);

        const now = getNowUTC();
        const ids = [];
        const rows = [];

        for (const file of files) {
            const id = file.id || genId('file');
            ids.push(id);
            rows.push([
                id,
                file.taskId,
                file.entryId || '',
                file.entryName || '',
                file.entryIsDir ? 1 : 0,
                file.name,
                file.relPath || file.name,
                file.sourcePath || '',
                file.targetPath || '',
                file.partPath || '',
                file.isDirectory ? 1 : 0,
                file.size || 0,
                file.transferredSize || 0,
                file.sourceHash || '',
                file.targetHash || '',
                file.hashVerified ? 1 : 0,
                file.status || 'pending',
                file.retryCount || 0,
                file.error || '',
                now,
                now,
            ]);
        }

        db.serialize(() => {
            db.run('BEGIN TRANSACTION');
            const stmt = db.prepare(`
                INSERT INTO transfer_file (
                    id, task_id, entry_id, entry_name, entry_is_dir,
                    name, rel_path, source_path, target_path, part_path,
                    is_directory, size, transferred_size,
                    source_hash, target_hash, hash_verified,
                    status, retry_count, error,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `);
            for (const row of rows) {
                stmt.run(row);
            }
            stmt.finalize((err) => {
                if (err) {
                    db.run('ROLLBACK');
                    return reject(new Error(err.message));
                }
                db.run('COMMIT', (err2) => {
                    if (err2) reject(new Error(err2.message));
                    else resolve(ids);
                });
            });
        });
    });
}

export function updateTransferFile(id, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const allowed = [
            'transferred_size', 'status', 'error',
            'source_hash', 'target_hash', 'hash_verified', 'retry_count',
        ];
        const fields = [];
        const values = [];

        for (const [k, v] of Object.entries(updates)) {
            const col = k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
            if (allowed.includes(col)) {
                fields.push(`${col} = ?`);
                values.push(v);
            }
        }
        if (fields.length === 0) return resolve();

        values.push(getNowUTC());
        values.push(id);

        db.run(
            `UPDATE transfer_file SET ${fields.join(', ')}, updated_at = ? WHERE id = ?`,
            values,
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function getActiveFilesByTask(taskId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.all(
            `SELECT * FROM transfer_file
             WHERE task_id = ? AND is_directory = 0
               AND status IN ('running', 'verifying', 'paused')`,
            [taskId],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function cancelUnfinishedTransferFiles(taskId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.run(
            `UPDATE transfer_file
             SET status = 'cancelled', updated_at = ?
             WHERE task_id = ? AND is_directory = 0
               AND status NOT IN ('success', 'cancelled')`,
            [getNowUTC(), taskId],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function updateTransferFileByPath(taskId, targetPath, updates) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const allowed = [
            'transferred_size', 'status', 'error',
            'source_hash', 'target_hash', 'hash_verified', 'retry_count',
        ];
        const fields = [];
        const values = [];

        for (const [k, v] of Object.entries(updates)) {
            const col = k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
            if (allowed.includes(col)) {
                fields.push(`${col} = ?`);
                values.push(v);
            }
        }
        if (fields.length === 0) return resolve();

        values.push(getNowUTC());
        values.push(taskId);
        values.push(targetPath);

        db.run(
            `UPDATE transfer_file SET ${fields.join(', ')}, updated_at = ? WHERE task_id = ? AND target_path = ?`,
            values,
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}

export function getFilesByTask(taskId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT * FROM transfer_file WHERE task_id = ? ORDER BY entry_id, rel_path`,
            [taskId],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function getPendingFilesByTask(taskId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT * FROM transfer_file 
             WHERE task_id = ? AND is_directory = 0 AND status != 'success'
             ORDER BY entry_id, rel_path`,
            [taskId],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function getFileByTaskAndPath(taskId, targetPath) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.get(
            `SELECT * FROM transfer_file WHERE task_id = ? AND target_path = ?`,
            [taskId, targetPath],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

export function deleteFilesByTask(taskId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`DELETE FROM transfer_file WHERE task_id = ?`, [taskId], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

export function cleanupOldTransferTasks(keepCount = 100) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`
            DELETE FROM transfer_file
            WHERE task_id IN (
                SELECT id FROM transfer_task
                WHERE status IN ('success', 'failed', 'cancelled', 'partial')
                ORDER BY updated_at DESC
                LIMIT -1 OFFSET ?
            )
        `, [keepCount], (err) => {
            if (err) return reject(new Error(err.message));
            db.run(`
                DELETE FROM transfer_task
                WHERE status IN ('success', 'failed', 'cancelled', 'partial')
                AND id NOT IN (
                    SELECT id FROM transfer_task
                    ORDER BY updated_at DESC
                    LIMIT ?
                )
            `, [keepCount], (err2) => {
                if (err2) reject(new Error(err2.message));
                else resolve();
            });
        });
    });
}

// ============================================================
// 🔥 传输历史：查询全部（含 hidden=1）
// ============================================================
export function getAllTasksForHistory(serverConnectId = null, limit = 1000) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let sql = `SELECT * FROM transfer_task`;
        const params = [];

        if (serverConnectId) {
            sql += ` WHERE server_connect_id = ?`;
            params.push(serverConnectId);
        }

        sql += ` ORDER BY updated_at DESC LIMIT ?`;
        params.push(limit);

        db.all(sql, params, (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

// ============================================================
// 🔥 传输历史：任务统计
// ============================================================
export function getTransferHistoryStats(serverConnectId = null) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let sql = `
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'success'   THEN 1 ELSE 0 END) AS success,
                SUM(CASE WHEN status = 'failed'    THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN status = 'partial'   THEN 1 ELSE 0 END) AS partial,
                SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
                SUM(CASE WHEN status = 'paused'    THEN 1 ELSE 0 END) AS paused,
                SUM(CASE WHEN hidden = 1           THEN 1 ELSE 0 END) AS hidden
            FROM transfer_task
        `;
        const params = [];
        if (serverConnectId) {
            sql += ` WHERE server_connect_id = ?`;
            params.push(serverConnectId);
        }

        db.get(sql, params, (err, row) => {
            if (err) reject(new Error(err.message));
            else resolve(row || {});
        });
    });
}

// ============================================================
// 🔥 传输历史：task + file JOIN，一次拿全
//   每行 = 一个 transfer_file，带上 task 级字段
// ============================================================
export function getTransferHistoryJoined(serverConnectId = null, limit = 5000) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let sql = `
            SELECT
                f.id               AS file_id,
                f.task_id          AS task_id,
                f.entry_id         AS entry_id,
                f.entry_name       AS entry_name,
                f.name             AS file_name,
                f.rel_path         AS rel_path,
                f.source_path      AS file_source_path,
                f.target_path      AS file_target_path,
                f.part_path        AS part_path,
                f.is_directory     AS is_directory,
                f.size             AS size,
                f.transferred_size AS transferred_size,
                f.source_hash      AS source_hash,
                f.target_hash      AS target_hash,
                f.hash_verified    AS hash_verified,
                f.status           AS file_status,
                f.retry_count      AS retry_count,
                f.error            AS file_error,
                f.created_at       AS file_created_at,
                f.updated_at       AS file_updated_at,

                t.direction        AS task_direction,
                t.source_path      AS task_source_path,
                t.target_path      AS task_target_path,
                t.server_connect_id AS server_connect_id,
                t.server_user_uuid AS server_user_uuid,
                t.status           AS task_status,
                t.total_files      AS total_files,
                t.total_size       AS total_size,
                t.transferred_size AS task_transferred_size,
                t.conflict_action  AS conflict_action,
                t.verify_hash      AS verify_hash,
                t.hidden           AS hidden,
                t.error            AS task_error,
                t.started_at       AS started_at,
                t.completed_at     AS completed_at,
                t.created_at       AS task_created_at,
                t.updated_at       AS task_updated_at
            FROM transfer_file f
            LEFT JOIN transfer_task t ON t.id = f.task_id
        `;

        const params = [];
        if (serverConnectId) {
            sql += ` WHERE t.server_connect_id = ?`;
            params.push(serverConnectId);
        }

        sql += ` ORDER BY t.created_at DESC, f.created_at ASC LIMIT ?`;
        params.push(limit);

        db.all(sql, params, (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}

// ============================================================
// 🔥 传输历史：只需要 task 概览（不带 file）
// ============================================================
export function getTransferTaskOverview(serverConnectId = null, limit = 1000) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let sql = `
            SELECT
                t.*,
                (SELECT COUNT(*) FROM transfer_file f WHERE f.task_id = t.id) AS file_count
            FROM transfer_task t
        `;
        const params = [];
        if (serverConnectId) {
            sql += ` WHERE t.server_connect_id = ?`;
            params.push(serverConnectId);
        }
        sql += ` ORDER BY t.created_at DESC LIMIT ?`;
        params.push(limit);

        db.all(sql, params, (err, rows) => {
            if (err) reject(new Error(err.message));
            else resolve(rows || []);
        });
    });
}