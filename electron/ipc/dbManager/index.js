// electron/ipc/dbManager/index.js
import { ipcMain, app } from 'electron';
import fs from 'fs';
import path from 'path';
import { getDb } from '../../services/database/connection.js';
import { readConfig } from '../../services/config.js';

// ============================================================
// 允许清空的表白名单
//   不在此列表里的表，前端显示「保护」不可清空
// ============================================================
const CLEARABLE_TABLES = new Set([
    'command_history',
    'command_history2',
    'transfer_task',
    'transfer_file',
    'server_user_session',
    // 'server_user_favorite',   // 🔥 收藏夹：保护，不允许清空
    'code_file_content',
    'code_file_event',
    'code_localfile_content',
    'code_localfile_event',
]);

// ============================================================
// 表名 → 中文名 + 说明
// ============================================================
const TABLE_LABELS = {
    // ---- 命令历史 ----
    command_history: {
        label: '文件操作记录',
        desc: '文件管理器的复制 / 移动 / 删除 / 重命名等操作历史',
    },
    command_history2: {
        label: '终端命令记录',
        desc: '终端里执行过的命令历史',
    },

    // ---- 传输 ----
    transfer_task: {
        label: '传输任务',
        desc: '文件传输任务的总体记录',
    },
    transfer_file: {
        label: '传输文件明细',
        desc: '每个传输任务里单个文件的进度与状态',
    },

    // ---- 会话 ----
    server_user_session: {
        label: '连接会话记录',
        desc: '每次连接服务器的时间、时长、状态',
    },

    // ---- 收藏夹（保护）----
    server_user_favorite: {
        label: '收藏夹',
        desc: '文件管理器左侧收藏的目录',
    },

    // ---- 远程代码历史 ----
    code_file_content: {
        label: '远程代码内容池',
        desc: '远程代码历史版本的去重内容（同一内容只存一份）',
    },
    code_file_event: {
        label: '远程代码历史',
        desc: '远程代码编辑器的保存 / 恢复历史',
    },

    // ---- 本地代码历史 ----
    code_localfile_content: {
        label: '本地代码内容池',
        desc: '本地代码历史版本的去重内容',
    },
    code_localfile_event: {
        label: '本地代码历史',
        desc: '本地代码编辑器的保存 / 恢复历史',
    },

    // ---- 关键表（保护，不给清空，但显示出来）----
    server_connect: {
        label: '服务器配置',
        desc: '保存的服务器连接信息（IP、用户名、密钥等）',
    },
    server_user: {
        label: '远端用户身份',
        desc: '每台服务器上识别出的用户身份',
    },
};

// ============================================================
// 列所有表
// ============================================================
function listTables(db) {
    return new Promise((resolve, reject) => {
        db.all(
            `SELECT name FROM sqlite_master
             WHERE type='table' AND name NOT LIKE 'sqlite_%'
             ORDER BY name`,
            (err, rows) => {
                if (err) return reject(new Error(err.message));
                resolve((rows || []).map((r) => r.name));
            }
        );
    });
}

// ============================================================
// 单表行数
// ============================================================
function countTable(db, table) {
    return new Promise((resolve) => {
        db.get(`SELECT COUNT(*) AS c FROM "${table}"`, (err, row) => {
            if (err) return resolve(0);
            resolve(row?.c || 0);
        });
    });
}

// ============================================================
// 单表占用字节（dbstat）
// ============================================================
function tableSizeBytes(db, table) {
    return new Promise((resolve) => {
        db.get(
            `SELECT SUM(pgsize) AS bytes FROM dbstat WHERE name = ?`,
            [table],
            (err, row) => {
                if (err) return resolve(null);
                resolve(row?.bytes ?? 0);
            }
        );
    });
}

// ============================================================
// 数据库文件路径
// ============================================================
function getDbFilePath() {
    const config = readConfig();
    let dbPath = config.dbPath;
    if (!dbPath || !fs.existsSync(dbPath)) {
        dbPath = path.join(app.getPath('userData'), 'bioslurm.db');
    }
    return dbPath;
}

// ============================================================
// 探测 dbstat 是否可用
// ============================================================
function probeDbstat(db) {
    return new Promise((resolve) => {
        db.get(`SELECT COUNT(*) AS c FROM dbstat`, (err) => {
            resolve(!err);
        });
    });
}

// ============================================================
// VACUUM（回收文件空间）
//   大库会锁一下，慢；不需要可去掉调用处
// ============================================================
function vacuum(db) {
    return new Promise((resolve) => {
        db.run(`VACUUM`, () => resolve());
    });
}

export function registerDbManagerIpc() {
    console.log('🔌 注册数据库管理 IPC...');

    // ------------------------------------------------------------
    // 总览
    // ------------------------------------------------------------
    ipcMain.handle('db-manager:overview', async () => {
        const db = getDb();
        if (!db) return { success: false, error: '数据库未初始化' };

        try {
            const dbPath = getDbFilePath();

            let fileSize = 0;
            try {
                if (fs.existsSync(dbPath)) {
                    fileSize = fs.statSync(dbPath).size;
                }
            } catch (e) {}

            const tables = await listTables(db);
            const dbstatOk = await probeDbstat(db);

            const list = [];
            for (const t of tables) {
                const [rows, bytes] = await Promise.all([
                    countTable(db, t),
                    dbstatOk ? tableSizeBytes(db, t) : Promise.resolve(null),
                ]);
                const meta = TABLE_LABELS[t] || {};
                list.push({
                    name: t,
                    label: meta.label || t,
                    desc: meta.desc || '',
                    rows,
                    bytes,
                    clearable: CLEARABLE_TABLES.has(t),
                });
            }

            list.sort((a, b) => (b.bytes || 0) - (a.bytes || 0));

            return {
                success: true,
                dbPath,
                fileSize,
                dbstatOk,
                tables: list,
            };
        } catch (error) {
            console.error('❌ [db-manager:overview] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ------------------------------------------------------------
    // 清空单表
    // ------------------------------------------------------------
    ipcMain.handle('db-manager:clear-table', async (event, table) => {
        if (!table) return { success: false, error: '表名不能为空' };
        if (!CLEARABLE_TABLES.has(table)) {
            return { success: false, error: `表 "${table}" 不允许清空` };
        }

        const db = getDb();
        if (!db) return { success: false, error: '数据库未初始化' };

        try {
            const before = await countTable(db, table);

            await new Promise((resolve, reject) => {
                db.run(`DELETE FROM "${table}"`, (err) =>
                    err ? reject(new Error(err.message)) : resolve()
                );
            });

            // 重置自增序列（如果有）
            await new Promise((resolve) => {
                db.run(
                    `DELETE FROM sqlite_sequence WHERE name = ?`,
                    [table],
                    () => resolve()
                );
            });

            await vacuum(db);

            console.log(`🧹 [db-manager] 已清空表 ${table}，删除 ${before} 行`);
            return { success: true, deleted: before };
        } catch (error) {
            console.error(`❌ [db-manager:clear-table] ${table} 失败:`, error);
            return { success: false, error: error.message };
        }
    });

    // ------------------------------------------------------------
    // 批量清空
    // ------------------------------------------------------------
    ipcMain.handle('db-manager:clear-tables', async (event, tables) => {
        if (!Array.isArray(tables) || tables.length === 0) {
            return { success: false, error: '未指定表' };
        }

        const db = getDb();
        if (!db) return { success: false, error: '数据库未初始化' };

        const results = [];
        for (const t of tables) {
            if (!CLEARABLE_TABLES.has(t)) {
                results.push({ table: t, success: false, error: '不允许清空' });
                continue;
            }
            try {
                const before = await countTable(db, t);
                await new Promise((resolve, reject) => {
                    db.run(`DELETE FROM "${t}"`, (err) =>
                        err ? reject(new Error(err.message)) : resolve()
                    );
                });
                await new Promise((resolve) => {
                    db.run(
                        `DELETE FROM sqlite_sequence WHERE name = ?`,
                        [t],
                        () => resolve()
                    );
                });
                results.push({ table: t, success: true, deleted: before });
            } catch (e) {
                results.push({ table: t, success: false, error: e.message });
            }
        }

        await vacuum(db);

        return { success: true, results };
    });

    console.log('✅ 数据库管理 IPC 注册完成');
}