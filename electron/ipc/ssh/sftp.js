// electron/ipc/ssh/sftp.js
import { ipcMain } from 'electron';
import { listFiles, readLink } from '../../services/ssh/SSHFileService.js';

export function registerSshSftpIpc() {

    // 列出目录文件
    ipcMain.handle('ssh:list-files', async (event, path) => {
        const targetPath = path || '/home';
        try {
            const result = await listFiles(targetPath);
            return result;
        } catch (error) {
            console.error(`❌ SFTP 读取目录失败: ${targetPath} - ${error.message} (code=${error.code || '-'})`);
            return { success: false, message: error.message, path: targetPath };
        }
    });

    // 🔥 按需查询：读取单个软链接的目标（属性弹窗用）
    ipcMain.handle('ssh:read-link', async (event, path) => {
        try {
            const result = await readLink(path);
            return result;
        } catch (error) {
            console.error('❌ SFTP readlink 失败:', error);
            return { success: false, error: error.message };
        }
    });
}