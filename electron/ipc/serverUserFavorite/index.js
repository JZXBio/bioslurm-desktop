// electron/ipc/serverUserFavorite/index.js
import { ipcMain } from 'electron';
import {
    getFavorites,
    addFavorite,
    removeFavorite,
    renameFavorite,
    reorderFavorites,
} from '../../services/database/index.js';

export function registerServerUserFavoriteIpc() {
    console.log('🔌 注册收藏夹 IPC 处理器...');

    // 列表
    ipcMain.handle('server-user-favorite:list', async (event, serverUserUuid) => {
        try {
            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            const records = await getFavorites(serverUserUuid);
            return { success: true, records };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 添加
    ipcMain.handle('server-user-favorite:add', async (event, serverUserUuid, path, name) => {
        try {
            const result = await addFavorite(serverUserUuid, path, name);
            return { success: true, record: result.record, existed: result.existed };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 移除（按 id 或 path）
    ipcMain.handle('server-user-favorite:remove', async (event, serverUserUuid, payload) => {
        try {
            const result = await removeFavorite(serverUserUuid, payload || {});
            return { success: true, changes: result.changes };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 重命名
    ipcMain.handle('server-user-favorite:rename', async (event, serverUserUuid, id, newName) => {
        try {
            await renameFavorite(serverUserUuid, id, newName);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 重新排序
    ipcMain.handle('server-user-favorite:reorder', async (event, serverUserUuid, orderedIds) => {
        try {
            await reorderFavorites(serverUserUuid, orderedIds);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 收藏夹 IPC 注册完成');
}