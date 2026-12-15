// electron/services/database/repositories/ServerUserFavoriteRepository.js
import { getDb } from '../connection.js';

function getNowUTC() {
    return new Date().toISOString();
}

function genId() {
    return `fav_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * 列出某个远端用户的全部收藏（按 sort_order 升序）
 */
export function getFavorites(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.all(
            `SELECT * FROM server_user_favorite
             WHERE server_user_uuid = ?
             ORDER BY sort_order ASC, created_at ASC`,
            [serverUserUuid],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

/**
 * 添加收藏
 *   - 若 (serverUserUuid, path) 已存在 → 返回已存在记录，不重复插
 *   - sort_order 默认 = 当前最小值 - 1（插入到最前面）
 */
export function addFavorite(serverUserUuid, path, name) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!path) return reject(new Error('path 不能为空'));

        // 先查重
        db.get(
            `SELECT * FROM server_user_favorite WHERE server_user_uuid = ? AND path = ?`,
            [serverUserUuid, path],
            (err, existing) => {
                if (err) return reject(new Error(err.message));
                if (existing) {
                    return resolve({ success: true, record: existing, existed: true });
                }

                // 取当前最小 sort_order，新收藏排在最上面
                db.get(
                    `SELECT MIN(sort_order) AS minOrder FROM server_user_favorite WHERE server_user_uuid = ?`,
                    [serverUserUuid],
                    (err2, row) => {
                        if (err2) return reject(new Error(err2.message));

                        const minOrder = row && typeof row.minOrder === 'number' ? row.minOrder : 0;
                        const nextOrder = minOrder - 1;
                        const id = genId();
                        const now = getNowUTC();

                        db.run(
                            `INSERT INTO server_user_favorite
                             (id, server_user_uuid, path, name, sort_order, created_at, updated_at)
                             VALUES (?, ?, ?, ?, ?, ?, ?)`,
                            [id, serverUserUuid, path, name || path, nextOrder, now, now],
                            (err3) => {
                                if (err3) return reject(new Error(err3.message));
                                resolve({
                                    success: true,
                                    record: {
                                        id,
                                        server_user_uuid: serverUserUuid,
                                        path,
                                        name: name || path,
                                        sort_order: nextOrder,
                                        created_at: now,
                                        updated_at: now,
                                    },
                                    existed: false,
                                });
                            }
                        );
                    }
                );
            }
        );
    });
}

/**
 * 移除收藏（按 id 或 path）
 */
export function removeFavorite(serverUserUuid, { id, path }) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!id && !path) return reject(new Error('必须提供 id 或 path'));

        let sql = `DELETE FROM server_user_favorite WHERE server_user_uuid = ?`;
        const params = [serverUserUuid];

        if (id) {
            sql += ` AND id = ?`;
            params.push(id);
        } else {
            sql += ` AND path = ?`;
            params.push(path);
        }

        db.run(sql, params, function (err) {
            if (err) return reject(new Error(err.message));
            resolve({ success: true, changes: this.changes });
        });
    });
}

/**
 * 重命名收藏
 */
export function renameFavorite(serverUserUuid, id, newName) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!id) return reject(new Error('id 不能为空'));
        if (!newName || !newName.trim()) return reject(new Error('名称不能为空'));

        db.run(
            `UPDATE server_user_favorite SET name = ?, updated_at = ? WHERE id = ? AND server_user_uuid = ?`,
            [newName.trim(), getNowUTC(), id, serverUserUuid],
            (err) => (err ? reject(new Error(err.message)) : resolve({ success: true }))
        );
    });
}

/**
 * 重新排序
 *   orderedIds: 完整顺序的 id 数组（前端把拖拽后的顺序传进来）
 *   用事务一次性更新 sort_order = 索引
 */
export function reorderFavorites(serverUserUuid, orderedIds) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
            return resolve({ success: true });
        }

        const now = getNowUTC();

        db.serialize(() => {
            db.run('BEGIN TRANSACTION');
            const stmt = db.prepare(
                `UPDATE server_user_favorite SET sort_order = ?, updated_at = ?
                 WHERE id = ? AND server_user_uuid = ?`
            );
            orderedIds.forEach((id, index) => {
                stmt.run([index, now, id, serverUserUuid]);
            });
            stmt.finalize((err) => {
                if (err) {
                    db.run('ROLLBACK');
                    return reject(new Error(err.message));
                }
                db.run('COMMIT', (err2) => {
                    if (err2) reject(new Error(err2.message));
                    else resolve({ success: true });
                });
            });
        });
    });
}
