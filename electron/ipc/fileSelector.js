// electron/ipc/fileSelector.js
import { ipcMain, dialog } from 'electron';
import path from 'path';
import os from 'os';
import fs from 'fs';

/**
 * 系统文件选择对话框 IPC 处理器
 * 用于让用户在本地文件系统中选择文件
 */
export function registerFileSelectorIpc() {

    // 选择私钥文件（默认打开 ~/.ssh/）
    ipcMain.handle('dialog:select-private-key', async () => {
        const homeDir = os.homedir();
        const sshDir = path.join(homeDir, '.ssh');
        const defaultPath = fs.existsSync(sshDir) ? sshDir : homeDir;

        const result = await dialog.showOpenDialog({
            title: '选择私钥文件',
            properties: ['openFile'],
            defaultPath: defaultPath,
            filters: [
                { name: '所有文件', extensions: ['*'] },
                { name: '私钥文件 (PEM/KEY/PPK)', extensions: ['pem', 'key', 'ppk'] },
            ],
        });

        if (!result.canceled && result.filePaths.length > 0) {
            return { success: true, path: result.filePaths[0] };
        }
        return { success: false, canceled: true };
    });

    // 🆕 未来可扩展：选择文件
    // ipcMain.handle('dialog:select-file', async () => { ... });

    // 🆕 未来可扩展：选择文件夹
    // ipcMain.handle('dialog:select-folder', async () => { ... });

    // 🆕 未来可扩展：保存文件
    // ipcMain.handle('dialog:save-file', async () => { ... });
}