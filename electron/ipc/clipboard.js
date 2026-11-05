// electron/ipc/clipboard.js
import { ipcMain, clipboard } from 'electron';

export function registerClipboardIpc() {
    // 读系统剪贴板文本
    ipcMain.handle('clipboard:read-text', () => {
        try {
            return { success: true, text: clipboard.readText() || '' };
        } catch (e) {
            return { success: false, error: e.message, text: '' };
        }
    });

    // 写系统剪贴板文本
    ipcMain.handle('clipboard:write-text', (event, text) => {
        try {
            clipboard.writeText(text || '');
            return { success: true };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    // 是否有文本
    ipcMain.handle('clipboard:has-text', () => {
        try {
            const t = clipboard.readText() || '';
            return { success: true, hasText: t.length > 0 };
        } catch (e) {
            return { success: false, hasText: false };
        }
    });
}