// electron/services/database/repositories/CodeFileEventRepository.js
import { getDb } from '../connection.js';
import {
    upsertContent,
    getContentById,
    cleanupOrphanContents,
} from './CodeFileContentRepository.js';

// ============================================================
// 常量
// ============================================================
export const CODE_FILE_EVENT_SOURCE = {
    INITIAL: 'initial',
    SAVE: 'save',
    PRE_RESTORE: 'pre-restore',
    RESTORE: 'restore',        // 🔥 新增：恢复动作落地
};

const MAX_PER_FILE = 100;

function getNowUTC() {
    return new Date().toISOString();
}

function genId() {
    return `cfe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================
// 创建一条 event
// ============================================================
export async function createCodeFileEvent({
    serverUserUuid,
    filePath,
    content,
    source = CODE_FILE_EVENT_SOURCE.SAVE,
    label = '',
}) {
    if (!serverUserUuid) throw new Error('serverUserUuid 不能为空');
    if (!filePath) throw new Error('filePath 不能为空');
    if (typeof content !== 'string') throw new Error('content 必须是字符串');

    const contentRec = await upsertContent(content);

    const id = genId();
    const now = getNowUTC();

    await new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `INSERT INTO code_file_event
                (id, server_user_uuid, file_path, content_id, hash, size, source, label, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                id,
                serverUserUuid,
                filePath,
                contentRec.id,
                contentRec.hash,
                contentRec.size,
                source,
                label,
                now,
            ],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });

    try {
        await cleanupCodeFileEvents(serverUserUuid, filePath, MAX_PER_FILE);
    } catch (e) {
        console.warn('⚠️ [code_file_event] 自动裁剪失败:', e.message);
    }

    return id;
}

// ============================================================
// 列出某文件的 event 列表（不含 content）
// ============================================================
export function listCodeFileEvents(serverUserUuid, filePath, limit = MAX_PER_FILE) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!filePath) return reject(new Error('filePath 不能为空'));

        db.all(
            `SELECT id, server_user_uuid, file_path, content_id, hash, size, source, label, created_at
             FROM code_file_event
             WHERE server_user_uuid = ? AND file_path = ?
             ORDER BY created_at DESC
             LIMIT ?`,
            [serverUserUuid, filePath, limit],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

// ============================================================
// 统计某文件的 event 数量
// ============================================================
export function countCodeFileEvents(serverUserUuid, filePath) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        if (!filePath) return reject(new Error('filePath 不能为空'));

        db.get(
            `SELECT COUNT(*) AS count
             FROM code_file_event
             WHERE server_user_uuid = ? AND file_path = ?`,
            [serverUserUuid, filePath],
            (err, row) => {
                if (err) return reject(new Error(err.message));
                resolve(row?.count || 0);
            }
        );
    });
}

// ============================================================
// 取单条 event + join content
// ============================================================
export async function getCodeFileEventWithContent(eventId) {
    if (!eventId) throw new Error('eventId 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    const event = await new Promise((resolve, reject) => {
        db.get(
            `SELECT * FROM code_file_event WHERE id = ?`,
            [eventId],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });

    if (!event) return null;

    const contentRec = await getContentById(event.content_id);

    return {
        ...event,
        content: contentRec?.content ?? '',
    };
}

// ============================================================
// 删除单条 event + 清孤儿
// ============================================================
export async function deleteCodeFileEvent(eventId) {
    if (!eventId) throw new Error('eventId 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    await new Promise((resolve, reject) => {
        db.run(
            `DELETE FROM code_file_event WHERE id = ?`,
            [eventId],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });

    try {
        await cleanupOrphanContents();
    } catch (e) {
        console.warn('⚠️ [deleteCodeFileEvent] 清孤儿失败:', e.message);
    }
}

// ============================================================
// 裁剪：保留最近 keep 条 event，其余删除 + 清孤儿
// ============================================================
export async function cleanupCodeFileEvents(serverUserUuid, filePath, keep = MAX_PER_FILE) {
    if (!serverUserUuid) throw new Error('serverUserUuid 不能为空');
    if (!filePath) throw new Error('filePath 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    if (keep <= 0) {
        await new Promise((resolve, reject) => {
            db.run(
                `DELETE FROM code_file_event
                 WHERE server_user_uuid = ? AND file_path = ?`,
                [serverUserUuid, filePath],
                (err) => (err ? reject(new Error(err.message)) : resolve())
            );
        });
    } else {
        await new Promise((resolve, reject) => {
            db.run(
                `DELETE FROM code_file_event
                 WHERE server_user_uuid = ?
                   AND file_path = ?
                   AND id NOT IN (
                       SELECT id FROM code_file_event
                       WHERE server_user_uuid = ?
                         AND file_path = ?
                       ORDER BY created_at DESC
                       LIMIT ?
                   )`,
                [serverUserUuid, filePath, serverUserUuid, filePath, keep],
                (err) => (err ? reject(new Error(err.message)) : resolve())
            );
        });
    }

    try {
        await cleanupOrphanContents();
    } catch (e) {
        console.warn('⚠️ [cleanupCodeFileEvents] 清孤儿失败:', e.message);
    }
}

// ============================================================
// 清空某文件全部 event + 清孤儿
// ============================================================
export async function clearCodeFileEvents(serverUserUuid, filePath) {
    return cleanupCodeFileEvents(serverUserUuid, filePath, 0);
}