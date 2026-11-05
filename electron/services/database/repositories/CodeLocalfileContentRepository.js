// electron/services/database/repositories/CodeLocalfileContentRepository.js
import { getDb } from '../connection.js';
import crypto from 'crypto';

function getNowUTC() {
    return new Date().toISOString();
}

function genId() {
    return `clfc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================
// 计算 sha256
// ============================================================
export function sha256(content) {
    return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

// ============================================================
// 按 hash 找一条 content
// ============================================================
export function getContentByHash(hash) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!hash) return reject(new Error('hash 不能为空'));

        db.get(
            `SELECT * FROM code_localfile_content WHERE hash = ?`,
            [hash],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

// ============================================================
// 按 id 取 content
// ============================================================
export function getContentById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!id) return reject(new Error('id 不能为空'));

        db.get(
            `SELECT * FROM code_localfile_content WHERE id = ?`,
            [id],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

// ============================================================
// 插入 content（hash 已存在则复用）
// ============================================================
export function upsertContent(content) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (typeof content !== 'string') return reject(new Error('content 必须是字符串'));

        const hash = sha256(content);
        const size = Buffer.byteLength(content, 'utf8');

        db.get(
            `SELECT id, hash, size, created_at FROM code_localfile_content WHERE hash = ?`,
            [hash],
            (err, row) => {
                if (err) return reject(new Error(err.message));

                if (row) {
                    return resolve({
                        id: row.id,
                        hash: row.hash,
                        size: row.size,
                        created_at: row.created_at,
                        reused: true,
                    });
                }

                const id = genId();
                const now = getNowUTC();

                db.run(
                    `INSERT INTO code_localfile_content
                        (id, hash, content, size, created_at)
                     VALUES (?, ?, ?, ?, ?)`,
                    [id, hash, content, size, now],
                    (err2) => {
                        if (err2) {
                            if (err2.message && err2.message.includes('UNIQUE')) {
                                db.get(
                                    `SELECT id, hash, size, created_at FROM code_localfile_content WHERE hash = ?`,
                                    [hash],
                                    (err3, row2) => {
                                        if (err3) return reject(new Error(err3.message));
                                        if (row2) {
                                            return resolve({
                                                id: row2.id,
                                                hash: row2.hash,
                                                size: row2.size,
                                                created_at: row2.created_at,
                                                reused: true,
                                            });
                                        }
                                        reject(new Error('并发插入失败'));
                                    }
                                );
                                return;
                            }
                            return reject(new Error(err2.message));
                        }
                        resolve({
                            id,
                            hash,
                            size,
                            created_at: now,
                            reused: false,
                        });
                    }
                );
            }
        );
    });
}

// ============================================================
// 删除孤儿 content（无 event 引用）
// ============================================================
export function cleanupOrphanContents() {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `DELETE FROM code_localfile_content
             WHERE id NOT IN (
                 SELECT DISTINCT content_id FROM code_localfile_event
             )`,
            function (err) {
                if (err) return reject(new Error(err.message));
                resolve(this.changes || 0);
            }
        );
    });
}

// ============================================================
// 手动删一条 content（慎用）
// ============================================================
export function deleteContentById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!id) return reject(new Error('id 不能为空'));

        db.run(
            `DELETE FROM code_localfile_content WHERE id = ?`,
            [id],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });
}