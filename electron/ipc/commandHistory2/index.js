// electron/ipc/commandHistory2/index.js
import { ipcMain } from 'electron';
import {
    createCommandHistory2,
    getCommandHistory2List,
    getCommandHistory2Count,
    deleteCommandHistory2,
    clearCommandHistory2,
    cleanupCommandHistory2,
} from '../../services/database/index.js';
import { getSessionId } from '../../services/ssh/SSHConnectionPool.js';

export function registerCommandHistory2Ipc() {
    console.log('🔌 注册终端命令历史 IPC...');

    ipcMain.handle('command-history2:create', async (event, data) => {
        try {
            // 🔥 主进程自动注入 session_id
            const enriched = {
                ...data,
                sessionId: data.sessionId || getSessionId() || null,
            };
            const id = await createCommandHistory2(enriched);
            return { success: true, id };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history2:list', async (event, serverUserUuid, options) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const records = await getCommandHistory2List(serverUserUuid, options || {});
            const total = await getCommandHistory2Count(serverUserUuid, options || {});
            return { success: true, records, total };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('command-history2:delete', async (event, id) => {
        try {
            await deleteCommandHistory2(id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 🔥 清空全部（无 keepCount，语义明确）
    ipcMain.handle('command-history2:clear', async (event, serverUserUuid) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            console.log(`🧹 [command-history2:clear] uuid=${serverUserUuid}`);
            await clearCommandHistory2(serverUserUuid);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 清理旧记录（保留最近 keepCount 条）
    //    同样不能用 `keepCount || 1000`，0 会被吞掉
    // ============================================================
    ipcMain.handle('command-history2:cleanup', async (event, serverUserUuid, keepCount) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const keep = (typeof keepCount === 'number' && !isNaN(keepCount))
                ? keepCount
                : 1000;
            console.log(`🧹 [command-history2:cleanup] uuid=${serverUserUuid}, keep=${keep}`);
            await cleanupCommandHistory2(serverUserUuid, keep);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 终端命令历史 IPC 注册完成');
}