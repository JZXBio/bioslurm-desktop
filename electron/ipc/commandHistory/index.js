// electron/ipc/commandHistory/index.js
import { ipcMain } from 'electron';
import {
    createCommandHistory,
    updateCommandHistory,
    completeCommandHistory,
    failCommandHistory,
    cancelCommandHistory,
    partialCommandHistory,
    getCommandHistory,
    getCommandHistoryCount,
    getCommandHistoryById,
    deleteCommandHistory,
    cleanupOldHistory,
    getCommandHistoryGroupedBySession,
    getCommandHistory2List,
    getCommandHistory2GroupedByTerminal,
    OPERATION_TYPE,
    STATUS,
} from '../../services/database/index.js';
import { getSessionId } from '../../services/ssh/SSHConnectionPool.js';

/**
 * 🔥 把 history1 和 history2 的 session 分组结果合并成一棵树
 */
function buildTree(h1Sessions, h2Terminals) {
    const sessionMap = new Map();

    const ensureSession = (row) => {
        const sid = row.session_id;
        if (!sid) return null;

        if (!sessionMap.has(sid)) {
            sessionMap.set(sid, {
                sessionId: sid,
                bootId: row.boot_id || '',
                connectedAt: row.connected_at || null,
                disconnectedAt: row.disconnected_at || null,
                status: row.status || '',
                host: row.host || '',
                remoteUsername: row.remote_username || '',
                h1Count: 0,
                h2Count: 0,
                terminals: new Map(),
            });
        }
        return sessionMap.get(sid);
    };

    // history1 → 虚拟终端 __app__
    for (const row of h1Sessions) {
        const s = ensureSession(row);
        if (!s) continue;
        s.h1Count += row.count || 0;

        const appEntry = s.terminals.get('__app__') || {
            terminalId: '__app__',
            displayId: '__app__',
            kind: 'app',
            label: '🖥 应用操作',
            count: 0,
        };
        appEntry.count += row.count || 0;
        s.terminals.set('__app__', appEntry);
    }

    // history2 → 真实 terminal_id（展示用 display_id）
    for (const row of h2Terminals) {
        const s = ensureSession(row);
        if (!s) continue;
        s.h2Count += row.count || 0;

        const tid = String(row.terminal_id || '');
        if (!tid) continue;

        // 🔥 display_id 优先（用户看到的号），回退到 terminal_id
        const did = String(row.display_id || row.terminal_id || tid);

        const entry = s.terminals.get(tid) || {
            terminalId: tid,
            displayId: did,
            kind: 'terminal',
            label: `📟 终端 ${did}`,
            count: 0,
        };
        entry.count += row.count || 0;
        s.terminals.set(tid, entry);
    }

    // 按 boot 分组
    const bootMap = new Map();

    for (const s of sessionMap.values()) {
        const bootId = s.bootId || '__unknown_boot__';

        if (!bootMap.has(bootId)) {
            bootMap.set(bootId, { bootId, sessions: [] });
        }

        const terminals = Array.from(s.terminals.values()).sort((a, b) => {
            if (a.kind === 'app' && b.kind !== 'app') return -1;
            if (a.kind !== 'app' && b.kind === 'app') return 1;
            const na = parseInt(a.terminalId, 10);
            const nb = parseInt(b.terminalId, 10);
            if (!isNaN(na) && !isNaN(nb)) return na - nb;
            return String(a.terminalId).localeCompare(String(b.terminalId));
        });

        const totalCount = s.h1Count + s.h2Count;

        bootMap.get(bootId).sessions.push({
            sessionId: s.sessionId,
            bootId: s.bootId,
            connectedAt: s.connectedAt,
            disconnectedAt: s.disconnectedAt,
            status: s.status,
            host: s.host,
            remoteUsername: s.remoteUsername,
            h1Count: s.h1Count,
            h2Count: s.h2Count,
            totalCount,
            terminals,
        });
    }

    const boots = Array.from(bootMap.values()).map((b) => {
        b.sessions.sort((a, c) => {
            const ta = a.connectedAt ? new Date(a.connectedAt).getTime() : 0;
            const tc = c.connectedAt ? new Date(c.connectedAt).getTime() : 0;
            return tc - ta;
        });

        const totalCount = b.sessions.reduce((sum, s) => sum + s.totalCount, 0);

        const earliest = b.sessions.reduce((min, s) => {
            if (!s.connectedAt) return min;
            const t = new Date(s.connectedAt).getTime();
            if (min === null || t < min) return t;
            return min;
        }, null);

        return {
            bootId: b.bootId,
            bootLabel: earliest ? new Date(earliest).toISOString() : '',
            sessionCount: b.sessions.length,
            totalCount,
            sessions: b.sessions,
        };
    });

    boots.sort((a, b) => {
        const ta = a.bootLabel ? new Date(a.bootLabel).getTime() : 0;
        const tb = b.bootLabel ? new Date(b.bootLabel).getTime() : 0;
        return tb - ta;
    });

    return boots;
}

export function registerCommandHistoryIpc() {
    console.log('🔌 注册命令历史 IPC 处理器...');

    // ============================================================
    // history1
    // ============================================================
    ipcMain.handle('command-history:create', async (event, data) => {
        try {
            const enriched = {
                ...data,
                sessionId: data.sessionId || getSessionId() || null,
            };
            const id = await createCommandHistory(enriched);
            return { success: true, id };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:update', async (event, id, updates) => {
        try {
            await updateCommandHistory(id, updates);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:complete', async (event, id, message) => {
        try {
            await completeCommandHistory(id, message);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:fail', async (event, id, error) => {
        try {
            await failCommandHistory(id, error);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:cancel', async (event, id, message) => {
        try {
            await cancelCommandHistory(id, message);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:partial', async (event, id, message) => {
        try {
            await partialCommandHistory(id, message);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:list', async (event, serverUserUuid, options) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const records = await getCommandHistory(serverUserUuid, options || {});
            const total = await getCommandHistoryCount(serverUserUuid, options || {});
            return { success: true, records, total };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:get', async (event, id) => {
        try {
            const record = await getCommandHistoryById(id);
            return { success: true, record };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history:delete', async (event, id) => {
        try {
            await deleteCommandHistory(id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 清理旧记录（保留最近 keepCount 条）
    //    keepCount 语义：
    //      - 传数字（>=1）→ 保留最近 keepCount 条
    //      - 传 0 或负数  → 全删（由 cleanupOldHistory 内部处理）
    //      - 不传/非数字  → 默认 500
    //
    //    ⚠️ 修复重点：
    //      不能用 `keepCount || 500`，因为 0 是 falsy，
    //      会被兜底成 500，导致"全删"退化成"保留 500 条"。
    // ============================================================
    ipcMain.handle('command-history:cleanup', async (event, serverUserUuid, keepCount) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            // 🔥 用 typeof 判断，0 是合法值，不能被吞掉
            const keep = (typeof keepCount === 'number' && !isNaN(keepCount))
                ? keepCount
                : 500;
            console.log(`🧹 [command-history:cleanup] uuid=${serverUserUuid}, keep=${keep}`);
            await cleanupOldHistory(serverUserUuid, keep);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 清空全部（语义明确，无歧义）
    // ============================================================
    ipcMain.handle('command-history:clear-all', async (event, serverUserUuid) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            console.log(`🧹 [command-history:clear-all] uuid=${serverUserUuid}`);
            await cleanupOldHistory(serverUserUuid, 0);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 统一树：boot → session → terminal
    // ============================================================
    ipcMain.handle('command-history:tree', async (event, serverUserUuid) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }

            const [h1Sessions, h2Terminals] = await Promise.all([
                getCommandHistoryGroupedBySession(serverUserUuid),
                getCommandHistory2GroupedByTerminal(serverUserUuid),
            ]);

            const tree = buildTree(h1Sessions, h2Terminals);

            return { success: true, tree };
        } catch (error) {
            console.error('❌ command-history:tree 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 统一列表：按选中层级过滤 history1 + history2
    // ============================================================
    ipcMain.handle('command-history:merged-list', async (event, serverUserUuid, options = {}) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }

            const { sessionId, terminalId, limit = 500 } = options;

            const promises = [];

            const wantH1 =
                terminalId === undefined ||
                terminalId === null ||
                terminalId === '' ||
                terminalId === '__app__';

            const wantH2 =
                terminalId === undefined ||
                terminalId === null ||
                terminalId === '' ||
                terminalId !== '__app__';

            if (wantH1) {
                const h1Opts = { limit, offset: 0 };
                if (sessionId) h1Opts.sessionId = sessionId;
                promises.push(
                    getCommandHistory(serverUserUuid, h1Opts).then((rows) =>
                        rows.map((r) => ({ ...r, __kind: 'h1' }))
                    )
                );
            } else {
                promises.push(Promise.resolve([]));
            }

            if (wantH2) {
                const h2Opts = { limit, offset: 0 };
                if (sessionId) h2Opts.sessionId = sessionId;
                if (terminalId && terminalId !== '__app__') {
                    h2Opts.terminalId = terminalId;
                }
                promises.push(
                    getCommandHistory2List(serverUserUuid, h2Opts).then((rows) =>
                        rows.map((r) => ({ ...r, __kind: 'h2' }))
                    )
                );
            } else {
                promises.push(Promise.resolve([]));
            }

            const [h1Rows, h2Rows] = await Promise.all(promises);

            const merged = [...h1Rows, ...h2Rows].sort((a, b) => {
                const ta = a.created_at ? new Date(a.created_at).getTime() : 0;
                const tb = b.created_at ? new Date(b.created_at).getTime() : 0;
                return tb - ta;
            }).slice(0, limit);

            return {
                success: true,
                records: merged,
                total: merged.length,
            };
        } catch (error) {
            console.error('❌ command-history:merged-list 失败:', error);
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 命令历史 IPC 注册完成');
}