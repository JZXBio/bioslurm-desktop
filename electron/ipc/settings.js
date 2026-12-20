// electron/ipc/settings.js
import { ipcMain, shell, app } from 'electron';
import path from 'path';
import fs from 'fs';
import sqlite3 from 'sqlite3';
import {
    readConfig,
    setDbPathInConfig,
    getTimezoneFromConfig,
    setTimezoneInConfig,
    getDefaultTimezone,
    getTerminalShellSetting,
    setTerminalShellSetting,
} from '../services/config.js';
import { reopenDb } from '../services/database/index.js';
import { detectUserShell } from '../services/ssh/UserShellDetector.js';
import { createDesktopConfigStorage } from '../services/desktopConfigStorage.js';

// ============================================================
// 桌面配置/壁纸存储：
//   - 每个窗口（profile）独立保存壁纸选择/字体颜色/可见应用/模糊
//   - 自定义壁纸库与图片文件在所有窗口间共享
//   - 旧的共享 desktop_config.json 仅作为迁移来源
// ============================================================
function desktopConfigStorage() {
    return createDesktopConfigStorage({
        appDataDir: app.getPath('appData'),
        userDataDir: app.getPath('userData'),
        appName: app.getName(),
    });
}

export function registerSettingsIpc() {
    // ============================================================
    // 数据库路径
    // ============================================================
    ipcMain.handle('db:get-path', () => {
        const config = readConfig();
        let dbPath = config.dbPath;

        if (!dbPath || !fs.existsSync(dbPath)) {
            dbPath = path.join(app.getPath('userData'), 'bioslurm.db');
        }

        return { success: true, path: dbPath };
    });

    ipcMain.handle('db:set-path', async (event, newPath) => {
        try {
            if (!newPath || !newPath.trim()) {
                return { success: false, error: '路径不能为空' };
            }
            const trimmedPath = newPath.trim();

            if (!fs.existsSync(trimmedPath)) {
                return { success: false, error: '文件不存在: ' + trimmedPath };
            }

            try {
                const testDb = new sqlite3.Database(trimmedPath);
                testDb.close();
            } catch {
                return { success: false, error: '不是有效的数据库文件' };
            }

            setDbPathInConfig(trimmedPath);
            reopenDb(trimmedPath);

            return { success: true, path: trimmedPath };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('db:open-folder', async () => {
        try {
            const config = readConfig();
            let dbPath = config.dbPath;

            if (!dbPath || !fs.existsSync(dbPath)) {
                dbPath = path.join(app.getPath('userData'), 'bioslurm.db');
            }

            const folder = path.dirname(dbPath);
            await shell.openPath(folder);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 时区配置
    // ============================================================
    ipcMain.handle('config:get-timezone', () => {
        const timezone = getTimezoneFromConfig();
        const defaultTimezone = getDefaultTimezone();
        return {
            success: true,
            timezone,
            defaultTimezone,
        };
    });

    ipcMain.handle('config:set-timezone', async (event, timezone) => {
        try {
            if (!timezone || !timezone.trim()) {
                return { success: false, error: '时区不能为空' };
            }
            const result = setTimezoneInConfig(timezone.trim());
            if (result) {
                return { success: true, timezone: timezone.trim() };
            } else {
                return { success: false, error: '写入配置失败' };
            }
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 终端 Shell 设置
    // ============================================================
    ipcMain.handle('config:get-terminal-shell', async () => {
        try {
            const setting = getTerminalShellSetting();
            let detected = { shell: '', source: '' };
            try {
                const r = await detectUserShell();
                detected = { shell: r.shell, source: r.source };
            } catch (e) {
                console.warn('[config:get-terminal-shell] detect 失败:', e.message);
            }
            return { success: true, setting, detected };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('config:set-terminal-shell', async (event, setting) => {
        try {
            const ok = setTerminalShellSetting(setting || {});
            return ok ? { success: true } : { success: false, error: '写入配置失败' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('config:detect-user-shell', async () => {
        try {
            const r = await detectUserShell({ force: true });
            return { success: true, shell: r.shell, source: r.source };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 本地桌面配置文件读写
    // ============================================================
    ipcMain.handle('desktop-config:read', () => {
        try {
            return desktopConfigStorage().readMergedConfig();
        } catch (e) {
            console.warn('读取桌面配置失败:', e);
            return null;
        }
    });

    ipcMain.handle('desktop-config:write', (event, config) => {
        try {
            // Only the current window's appearance fields; never overwrite the
            // shared custom wallpaper library from a window-config save.
            desktopConfigStorage().writeWindowConfig(config);
            return { success: true };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    ipcMain.handle('desktop-config:write-library', (event, customWallpapers) => {
        try {
            desktopConfigStorage().writeWallpaperLibrary(customWallpapers);
            return { success: true };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });

    // ============================================================
    // 🔥 壁纸文件本地存取
    // ============================================================
    ipcMain.handle('desktop-config:save-wallpaper', (event, { buffer, ext }) => {
        try {
            const storage = desktopConfigStorage();
            storage.ensureSharedDesktopConfig();
            const wallpapersDir = storage.sharedWallpapersDir;
            if (!fs.existsSync(wallpapersDir)) {
                fs.mkdirSync(wallpapersDir, { recursive: true });
            }
            const fileName = `bg_${Date.now()}_${Math.floor(Math.random() * 1000)}.${ext}`;
            const filePath = path.join(wallpapersDir, fileName);
            
            fs.writeFileSync(filePath, Buffer.from(buffer));
            
            // 返回路径时，把反斜杠换成斜杠，方便前端拼接 file:/// 使用
            const normalizedPath = filePath.replace(/\\/g, '/');
            return { success: true, filePath: normalizedPath };
        } catch (error) {
            console.error('❌ 保存壁纸失败:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('desktop-config:delete-wallpaper', (event, filePath) => {
        try {
            if (!filePath) return { success: true };

            // 只允许删除共享壁纸目录里的文件
            const base = path.resolve(desktopConfigStorage().sharedWallpapersDir) + path.sep;
            const target = path.resolve(filePath);
            const baseCmp = process.platform === 'win32' ? base.toLowerCase() : base;
            const targetCmp = process.platform === 'win32' ? target.toLowerCase() : target;
            if (!targetCmp.startsWith(baseCmp)) {
                return { success: false, error: '不允许删除共享壁纸目录以外的文件' };
            }

            if (fs.existsSync(target)) {
                fs.unlinkSync(target);
            }
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}