// electron/services/database/repositories/CodeLocalfileEventRepository.js
import { getDb } from '../connection.js';
import {
    upsertContent,
    getContentById,
    cleanupOrphanContents,
} from './CodeLocalfileContentRepository.js';

// ============================================================
// 常量
// ============================================================
export const CODE_LOCALFILE_EVENT_SOURCE = {
    INITIAL: 'initial',
    SAVE: 'save',
    PRE_RESTORE: 'pre-restore',
    RESTORE: 'restore',
};

const MAX_PER_FILE = 100;

function getNowUTC() {
    return new Date().toISOString();
}

function genId() {
    return `clfe_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ============================================================
// 创建一条 event
// ============================================================
export async function createCodeLocalfileEvent({
    filePath,
    content,
    source = CODE_LOCALFILE_EVENT_SOURCE.SAVE,
    label = '',
}) {
    if (!filePath) throw new Error('filePath 不能为空');
    if (typeof content !== 'string') throw new Error('content 必须是字符串');

    const contentRec = await upsertContent(content);

    const id = genId();
    const now = getNowUTC();

    await new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(
            `INSERT INTO code_localfile_event
                (id, file_path, content_id, hash, size, source, label, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                id,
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
        await cleanupCodeLocalfileEvents(filePath, MAX_PER_FILE);
    } catch (e) {
        console.warn('⚠️ [code_localfile_event] 自动裁剪失败:', e.message);
    }

    return id;
}

// ============================================================
// 列出某文件的 event 列表（不含 content）
// ============================================================
export function listCodeLocalfileEvents(filePath, limit = MAX_PER_FILE) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!filePath) return reject(new Error('filePath 不能为空'));

        db.all(
            `SELECT id, file_path, content_id, hash, size, source, label, created_at
             FROM code_localfile_event
             WHERE file_path = ?
             ORDER BY created_at DESC
             LIMIT ?`,
            [filePath, limit],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

// ============================================================
// 统计某文件的 event 数量
// ============================================================
export function countCodeLocalfileEvents(filePath) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!filePath) return reject(new Error('filePath 不能为空'));

        db.get(
            `SELECT COUNT(*) AS count
             FROM code_localfile_event
             WHERE file_path = ?`,
            [filePath],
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
export async function getCodeLocalfileEventWithContent(eventId) {
    if (!eventId) throw new Error('eventId 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    const event = await new Promise((resolve, reject) => {
        db.get(
            `SELECT * FROM code_localfile_event WHERE id = ?`,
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
export async function deleteCodeLocalfileEvent(eventId) {
    if (!eventId) throw new Error('eventId 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    await new Promise((resolve, reject) => {
        db.run(
            `DELETE FROM code_localfile_event WHERE id = ?`,
            [eventId],
            (err) => (err ? reject(new Error(err.message)) : resolve())
        );
    });

    try {
        await cleanupOrphanContents();
    } catch (e) {
        console.warn('⚠️ [deleteCodeLocalfileEvent] 清孤儿失败:', e.message);
    }
}

// ============================================================
// 裁剪：保留最近 keep 条 event
// ============================================================
export async function cleanupCodeLocalfileEvents(filePath, keep = MAX_PER_FILE) {
    if (!filePath) throw new Error('filePath 不能为空');

    const db = getDb();
    if (!db) throw new Error('数据库未初始化');

    if (keep <= 0) {
        await new Promise((resolve, reject) => {
            db.run(
                `DELETE FROM code_localfile_event
                 WHERE file_path = ?`,
                [filePath],
                (err) => (err ? reject(new Error(err.message)) : resolve())
            );
        });
    } else {
        await new Promise((resolve, reject) => {
            db.run(
                `DELETE FROM code_localfile_event
                 WHERE file_path = ?
                   AND id NOT IN (
                       SELECT id FROM code_localfile_event
                       WHERE file_path = ?
                       ORDER BY created_at DESC
                       LIMIT ?
                   )`,
                [filePath, filePath, keep],
                (err) => (err ? reject(new Error(err.message)) : resolve())
            );
        });
    }

    try {
        await cleanupOrphanContents();
    } catch (e) {
        console.warn('⚠️ [cleanupCodeLocalfileEvents] 清孤儿失败:', e.message);
    }
}

// ============================================================
// 清空某文件全部 event
// ============================================================
export async function clearCodeLocalfileEvents(filePath) {
    return cleanupCodeLocalfileEvents(filePath, 0);
}