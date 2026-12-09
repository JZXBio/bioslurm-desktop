// electron/ipc/serverConnect/index.js
import { ipcMain } from 'electron';
import {
    getAllServers,
    addServer,
    updateServer,
    duplicateServer,
    deleteServer,
} from '../../services/database/repositories/ServerConnectRepository.js';

export function registerServerConnectIpc() {

    // 获取所有服务器连接配置
    ipcMain.handle('db:get-servers', async () => {
        try {
            const data = await getAllServers();
            return { success: true, data };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 添加服务器连接配置
    ipcMain.handle('db:add-server', async (event, server) => {
        try {
            const id = await addServer(server);
            return { success: true, id };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 更新服务器连接配置
    ipcMain.handle('db:update-server', async (event, id, updates) => {
        try {
            await updateServer(id, updates);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 删除服务器连接配置
    // 复制服务器连接配置（主进程复制已加密凭据）
    ipcMain.handle('db:duplicate-server', async (event, id, overrides) => {
        try {
            const newId = await duplicateServer(id, overrides || {});
            return { success: true, id: newId };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('db:delete-server', async (event, id) => {
        try {
            await deleteServer(id);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}