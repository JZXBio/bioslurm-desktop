// electron/services/database/repositories/ServerUserRepository.js
import { getDb } from '../connection.js';
import { randomUUID } from 'crypto';

function getNowUTC() {
    return new Date().toISOString();
}

function generateShortUuid() {
    return randomUUID().replace(/-/g, '').substring(0, 8);
}

function generateId() {
    return `usr_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`;
}

export function getOrCreateServerUser(serverConnectId, userInfo) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        const { remoteUsername, machineId, homeDir, hostname } = userInfo;

        if (!remoteUsername || !machineId || !homeDir) {
            reject(new Error('用户名、机器码和家目录不能为空'));
            return;
        }

        db.get(
            `SELECT id, uuid, last_connect_id FROM server_user 
             WHERE remote_username = ? AND machine_id = ? AND home_dir = ?`,
            [remoteUsername, machineId, homeDir],
            (err, row) => {
                if (err) {
                    reject(new Error(err.message));
                    return;
                }

                if (row) {
                    console.log(`✅ 用户已存在: ${remoteUsername}@${machineId} (UUID: ${row.uuid})`);
                    
                    db.run(
                        `UPDATE server_user 
                         SET last_connect_id = ?, last_login_at = ?, login_count = login_count + 1, updated_at = ?
                         WHERE id = ?`,
                        [serverConnectId, getNowUTC(), getNowUTC(), row.id],
                        (updateErr) => {
                            if (updateErr) {
                                console.warn('⚠️ 更新登录信息失败:', updateErr.message);
                            }
                            resolve({
                                id: row.id,
                                uuid: row.uuid,
                                isNew: false
                            });
                        }
                    );
                    return;
                }

                const id = generateId();
                const uuid = generateShortUuid();
                const now = getNowUTC();

                db.run(
                    `INSERT INTO server_user (
                        id, uuid, remote_username, machine_id, hostname, home_dir,
                        last_connect_id, last_login_at, login_count,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        id,
                        uuid,
                        remoteUsername,
                        machineId,
                        hostname || '',
                        homeDir || '',
                        serverConnectId,
                        now,
                        1,
                        now,
                        now
                    ],
                    (insertErr) => {
                        if (insertErr) {
                            if (insertErr.message.includes('UNIQUE')) {
                                db.get(
                                    `SELECT id, uuid FROM server_user 
                                     WHERE remote_username = ? AND machine_id = ? AND home_dir = ?`,
                                    [remoteUsername, machineId, homeDir],
                                    (retryErr, retryRow) => {
                                        if (retryErr) {
                                            reject(new Error(retryErr.message));
                                            return;
                                        }
                                        if (retryRow) {
                                            resolve({
                                                id: retryRow.id,
                                                uuid: retryRow.uuid,
                                                isNew: false
                                            });
                                        } else {
                                            reject(new Error('创建用户失败，请重试'));
                                        }
                                    }
                                );
                                return;
                            }
                            reject(new Error(insertErr.message));
                            return;
                        }

                        console.log(`✅ 创建新用户: ${remoteUsername}@${machineId} (UUID: ${uuid})`);
                        resolve({
                            id,
                            uuid,
                            isNew: true
                        });
                    }
                );
            }
        );
    });
}

export function getServerUserById(userId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.get(
            `SELECT * FROM server_user WHERE id = ?`,
            [userId],
            (err, row) => {
                if (err) {
                    reject(new Error(err.message));
                } else {
                    resolve(row);
                }
            }
        );
    });
}

export function getServerUserByUuid(uuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.get(
            `SELECT * FROM server_user WHERE uuid = ?`,
            [uuid],
            (err, row) => {
                if (err) {
                    reject(new Error(err.message));
                } else {
                    resolve(row);
                }
            }
        );
    });
}

export function getServerUsersByConnectId(serverConnectId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.all(
            `SELECT * FROM server_user WHERE last_connect_id = ? ORDER BY last_login_at DESC`,
            [serverConnectId],
            (err, rows) => {
                if (err) {
                    reject(new Error(err.message));
                } else {
                    resolve(rows);
                }
            }
        );
    });
}

export function updateUserLogin(userId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.run(
            `UPDATE server_user SET last_login_at = ?, login_count = login_count + 1, updated_at = ? WHERE id = ?`,
            [getNowUTC(), getNowUTC(), userId],
            (err) => {
                if (err) {
                    reject(new Error(err.message));
                } else {
                    resolve();
                }
            }
        );
    });
}

export function updateUserLastConnectId(userId, serverConnectId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) {
            reject(new Error('数据库未初始化'));
            return;
        }

        db.run(
            `UPDATE server_user SET last_connect_id = ?, updated_at = ? WHERE id = ?`,
            [serverConnectId, getNowUTC(), userId],
            (err) => {
                if (err) {
                    reject(new Error(err.message));
                } else {
                    resolve();
                }
            }
        );
    });
}