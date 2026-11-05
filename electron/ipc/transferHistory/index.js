// electron/ipc/transferHistory/index.js
import { ipcMain } from 'electron';
import {
    getAllTasksForHistory,
    getTransferHistoryStats,
    getTransferHistoryJoined,
    getTransferTaskOverview,
    getTransferTask,
    getFilesByTask,
    deleteTransferTask,
} from '../../services/database/index.js';
import { getServerConnectId } from '../../services/ssh/SSHConnectionPool.js';

export function registerTransferHistoryIpc() {
    console.log('🔌 注册传输历史 IPC 处理器...');

    // ============================================================
    // 列表（任务 + 统计）
    //   options: { allServers?: boolean, limit?: number }
    // ============================================================
    ipcMain.handle('transfer-history:list', async (event, options = {}) => {
        try {
            const { allServers = false, limit = 1000 } = options || {};
            const serverConnectId = allServers
                ? null
                : (getServerConnectId() || null);

            const [tasks, stats] = await Promise.all([
                getAllTasksForHistory(serverConnectId, limit),
                getTransferHistoryStats(serverConnectId),
            ]);

            return { success: true, tasks, stats };
        } catch (error) {
            console.error('❌ [transfer-history:list] 失败:', error);
            return {
                success: false,
                error: error.message,
                tasks: [],
                stats: {},
            };
        }
    });

    // ============================================================
    // 🔥 JOIN 一次拿全（扁平表）
    //   options: { allServers?: boolean, limit?: number }
    // ============================================================
    ipcMain.handle('transfer-history:list-joined', async (event, options = {}) => {
        try {
            const { allServers = false, limit = 5000 } = options || {};
            const serverConnectId = allServers
                ? null
                : (getServerConnectId() || null);

            const [rows, stats] = await Promise.all([
                getTransferHistoryJoined(serverConnectId, limit),
                getTransferHistoryStats(serverConnectId),
            ]);

            return { success: true, rows, stats };
        } catch (error) {
            console.error('❌ [transfer-history:list-joined] 失败:', error);
            return {
                success: false,
                error: error.message,
                rows: [],
                stats: {},
            };
        }
    });

    // ============================================================
    // 🔥 只拿任务概览（不带 file）
    //   options: { allServers?: boolean, limit?: number }
    // ============================================================
    ipcMain.handle('transfer-history:list-tasks', async (event, options = {}) => {
        try {
            const { allServers = false, limit = 1000 } = options || {};
            const serverConnectId = allServers
                ? null
                : (getServerConnectId() || null);

            const [tasks, stats] = await Promise.all([
                getTransferTaskOverview(serverConnectId, limit),
                getTransferHistoryStats(serverConnectId),
            ]);

            return { success: true, tasks, stats };
        } catch (error) {
            console.error('❌ [transfer-history:list-tasks] 失败:', error);
            return {
                success: false,
                error: error.message,
                tasks: [],
                stats: {},
            };
        }
    });

    // ============================================================
    // 单任务详情（任务 + 文件列表）
    // ============================================================
    ipcMain.handle('transfer-history:get-detail', async (event, taskId) => {
        try {
            if (!taskId) {
                return { success: false, error: 'taskId 不能为空' };
            }

            const task = await getTransferTask(taskId);
            if (!task) {
                return { success: false, error: '任务不存在' };
            }

            const files = await getFilesByTask(taskId);

            return { success: true, task, files };
        } catch (error) {
            console.error('❌ [transfer-history:get-detail] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 删除单条（真删：transfer_file + transfer_task）
    // ============================================================
    ipcMain.handle('transfer-history:delete-task', async (event, taskId) => {
        try {
            if (!taskId) {
                return { success: false, error: 'taskId 不能为空' };
            }
            await deleteTransferTask(taskId);
            return { success: true };
        } catch (error) {
            console.error('❌ [transfer-history:delete-task] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 批量删除
    // ============================================================
    ipcMain.handle('transfer-history:delete-tasks', async (event, taskIds) => {
        try {
            if (!Array.isArray(taskIds) || taskIds.length === 0) {
                return { success: false, error: 'taskIds 不能为空' };
            }

            let deleted = 0;
            for (const id of taskIds) {
                try {
                    await deleteTransferTask(id);
                    deleted++;
                } catch (e) {
                    console.warn(`⚠️ 删除任务 ${id} 失败:`, e.message);
                }
            }

            return { success: true, deleted };
        } catch (error) {
            console.error('❌ [transfer-history:delete-tasks] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 清空全部（真删）
    //   options: { allServers?: boolean }
    // ============================================================
    ipcMain.handle('transfer-history:clear', async (event, options = {}) => {
        try {
            const { allServers = false } = options || {};
            const serverConnectId = allServers
                ? null
                : (getServerConnectId() || null);

            const tasks = await getAllTasksForHistory(serverConnectId, 100000);

            let deleted = 0;
            for (const t of tasks) {
                try {
                    await deleteTransferTask(t.id);
                    deleted++;
                } catch (e) {
                    console.warn(`⚠️ 删除任务 ${t.id} 失败:`, e.message);
                }
            }

            return { success: true, deleted };
        } catch (error) {
            console.error('❌ [transfer-history:clear] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 传输历史 IPC 注册完成');
}