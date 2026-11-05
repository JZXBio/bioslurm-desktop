// electron/ipc/serverUser/index.js
import { ipcMain } from 'electron';
import {
    getOrCreateServerUser,
    getServerUserById,
    getServerUserByUuid,
    getServerUsersByConnectId,
    updateUserLogin,
    updateUserLastConnectId,
} from '../../services/database/repositories/ServerUserRepository.js';
import { detectUserInfo } from '../../services/ssh/SSHUserDetector.js';
import { getServerConnectId } from '../../services/ssh/SSHConnectionPool.js';

/**
 * 远端用户管理 IPC 处理器
 */
export function registerServerUserIpc() {

    // 探测并获取或创建远端用户
    ipcMain.handle('server-user:detect-and-get-or-create', async (event, serverConnectId) => {
        try {
            // 1. 探测用户信息
            const userInfo = await detectUserInfo();
            if (!userInfo || !userInfo.remoteUsername || !userInfo.machineId || !userInfo.homeDir) {
                return { 
                    success: false, 
                    error: '无法获取用户信息，请检查 SSH 连接' 
                };
            }

            // 2. 获取或创建用户
            const result = await getOrCreateServerUser(serverConnectId, userInfo);
            return { 
                success: true, 
                ...result,
                userInfo 
            };
        } catch (error) {
            console.error('❌ 获取/创建用户失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 🔥 探测当前连接的用户（使用当前 serverConnectId）
    ipcMain.handle('server-user:detect-current', async () => {
        try {
            const serverConnectId = getServerConnectId();
            if (!serverConnectId) {
                return { success: false, error: '未连接到服务器' };
            }

            const userInfo = await detectUserInfo();
            if (!userInfo || !userInfo.remoteUsername || !userInfo.machineId || !userInfo.homeDir) {
                return { 
                    success: false, 
                    error: '无法获取用户信息，请检查 SSH 连接' 
                };
            }

            const result = await getOrCreateServerUser(serverConnectId, userInfo);
            return { 
                success: true, 
                ...result,
                userInfo,
                serverConnectId
            };
        } catch (error) {
            console.error('❌ 探测当前用户失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 获取或创建远端用户（传入用户信息）
    ipcMain.handle('server-user:get-or-create', async (event, serverConnectId, userInfo) => {
        try {
            if (!userInfo || !userInfo.remoteUsername || !userInfo.machineId || !userInfo.homeDir) {
                return { success: false, error: '用户信息不完整' };
            }

            const result = await getOrCreateServerUser(serverConnectId, userInfo);
            return { success: true, ...result };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 获取用户信息（通过 ID）
    ipcMain.handle('server-user:get', async (event, userId) => {
        try {
            const user = await getServerUserById(userId);
            if (user) {
                return { success: true, user };
            }
            return { success: false, error: '用户不存在' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 获取用户信息（通过 UUID）
    ipcMain.handle('server-user:get-by-uuid', async (event, uuid) => {
        try {
            const user = await getServerUserByUuid(uuid);
            if (user) {
                return { success: true, user };
            }
            return { success: false, error: '用户不存在' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 获取用户列表（通过 last_connect_id）
    ipcMain.handle('server-user:list', async (event, serverConnectId) => {
        try {
            const users = await getServerUsersByConnectId(serverConnectId);
            return { success: true, users };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 更新用户登录时间
    ipcMain.handle('server-user:update-login', async (event, userId) => {
        try {
            await updateUserLogin(userId);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 更新用户的 last_connect_id
    ipcMain.handle('server-user:update-last-connect', async (event, userId, serverConnectId) => {
        try {
            await updateUserLastConnectId(userId, serverConnectId);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}