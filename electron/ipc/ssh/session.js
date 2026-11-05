// electron/ipc/ssh/session.js
import { ipcMain } from 'electron';
import {
    getServerUserSessionById,
    getServerUserSessionsByUser,
    getBootsByUser,
    deleteServerUserSession,
    cleanupOldServerUserSessions,
} from '../../services/database/repositories/ServerUserSessionRepository.js';
import { getSessionId, getBootId } from '../../services/ssh/SSHConnectionPool.js';

export function registerSshSessionIpc() {
    console.log('🔌 注册 SSH 会话 IPC 处理器...');

    // 当前会话 ID
    ipcMain.handle('ssh-session:current', () => {
        return {
            success: true,
            sessionId: getSessionId(),
            bootId: getBootId(),
        };
    });

    // 按 ID 查会话
    ipcMain.handle('ssh-session:get', async (event, id) => {
        try {
            const record = await getServerUserSessionById(id);
            return { success: true, record };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 列出某用户的会话
    ipcMain.handle('ssh-session:list-by-user', async (event, serverUserUuid, limit) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const records = await getServerUserSessionsByUser(serverUserUuid, limit || 50);
            return { success: true, records };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 按 boot_id 分组
    ipcMain.handle('ssh-session:boots-by-user', async (event, serverUserUuid) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const boots = await getBootsByUser(serverUserUuid);
            return { success: true, boots };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 删除
    ipcMain.handle('ssh-session:delete', async (event, id) => {
        try {
            await deleteServerUserSession(id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 清理旧会话
    ipcMain.handle('ssh-session:cleanup', async (event, keepCount) => {
        try {
            await cleanupOldServerUserSessions(keepCount || 200);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    console.log('✅ SSH 会话 IPC 注册完成');
}