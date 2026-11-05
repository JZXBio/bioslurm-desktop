// electron/ipc/softwareCommand/index.js
import { ipcMain } from 'electron';
import {
    listCommands,
    getCommandById,
    saveCommand,
    deleteCommand,
    duplicateCommand,
} from '../../services/database/repositories/SoftwareCommandRepository.js';

export function registerSoftwareCommandIpc() {
    console.log('🔌 注册软件命令知识库 IPC...');

    ipcMain.handle('software-command:list', async (event, options) => {
        try { return { success: true, records: await listCommands(options) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    ipcMain.handle('software-command:get', async (event, id) => {
        try { return { success: true, record: await getCommandById(id) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    ipcMain.handle('software-command:save', async (event, data) => {
        try { return { success: true, ...(await saveCommand(data)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    ipcMain.handle('software-command:delete', async (event, id) => {
        try { await deleteCommand(id); return { success: true }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    // 🔥 新增：复制
    ipcMain.handle('software-command:duplicate', async (event, sourceId) => {
        try { return { success: true, ...(await duplicateCommand(sourceId)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    console.log('✅ 软件命令知识库 IPC 注册完成');
}