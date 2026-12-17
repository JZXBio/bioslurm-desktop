// electron/ipc/ssh/xshell.js
//
// Read-only Xshell (.xsh) session import IPC. The parser lives in
// services/ssh/connection/xshellConfig.js; secret fields are never returned.

import { ipcMain } from 'electron';
import { loadXshellSessions } from '../../services/ssh/connection/xshellConfig.js';

export function registerSshXshellIpc() {
    ipcMain.handle('ssh:xsh:list', async (_event, filePath) => {
        try {
            const result = loadXshellSessions(typeof filePath === 'string' ? filePath : '');
            if (!result.ok) {
                return {
                    success: false,
                    file: result.file || '',
                    notFound: Boolean(result.notFound),
                    error: result.error || '读取 Xshell 会话失败',
                };
            }
            return {
                success: true,
                file: result.file,
                sessions: result.sessions,
                warnings: Array.isArray(result.warnings) ? result.warnings : [],
                truncated: Boolean(result.truncated),
            };
        } catch (error) {
            return {
                success: false,
                error: `读取 Xshell 会话失败：${error?.message || error}`,
            };
        }
    });
}
