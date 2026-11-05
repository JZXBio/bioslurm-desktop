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

// ============================================================
// 桌面配置/壁纸：所有 profile 共用一份
//   %APPDATA%\<appName>\shared\desktop_config.json
//   %APPDATA%\<appName>\shared\wallpapers\
// ============================================================
function defaultProfileDir() {
    return path.join(app.getPath('appData'), app.getName());
}

function sharedDataDir() {
    return path.join(defaultProfileDir(), 'shared');
}

function sharedWallpapersDir() {
    return path.join(sharedDataDir(), 'wallpapers');
}

const desktopConfigPath = () => path.join(sharedDataDir(), 'desktop_config.json');

function ensureSharedDesktopConfig() {
    const dir = sharedDataDir();
    fs.mkdirSync(dir, { recursive: true });

    const sharedCfg = desktopConfigPath();
    const sharedWall = sharedWallpapersDir();
    const defaultCfg = path.join(defaultProfileDir(), 'desktop_config.json');
    const defaultWall = path.join(defaultProfileDir(), 'wallpapers');

    fs.mkdirSync(sharedWall, { recursive: true });

    if (fs.existsSync(sharedCfg) || !fs.existsSync(defaultCfg)) {
        return;
    }

    // 首次升级：把默认 profile 的桌面配置和壁纸迁到共享目录
    try {
        const cfg = JSON.parse(fs.readFileSync(defaultCfg, 'utf8'));
        const oldDir = defaultWall.replace(/\\/g, '/');
        const newDir = sharedWall.replace(/\\/g, '/');

        if (Array.isArray(cfg.customWallpapers)) {
            cfg.customWallpapers = cfg.customWallpapers.map((w) => {
                const fp = typeof w.filePath === 'string' ? w.filePath.replace(/\\/g, '/') : '';
                if (!fp || !fp.startsWith(oldDir)) return w;
                const nextPath = fp.split(oldDir).join(newDir);
                return {
                    ...w,
                    filePath: nextPath,
                    url: `bioslurm-wallpaper://local/?path=${encodeURIComponent(nextPath).replace(/%2F/g, '/')}`,
                };
            });
        }

        fs.writeFileSync(sharedCfg, JSON.stringify(cfg, null, 2), 'utf8');

        if (fs.existsSync(defaultWall)) {
            for (const name of fs.readdirSync(defaultWall)) {
                const src = path.join(defaultWall, name);
                const dst = path.join(sharedWall, name);
                try {
                    if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
                        fs.copyFileSync(src, dst);
                    }
                } catch {
                    // 忽略单个文件的迁移失败
                }
            }
        }
        console.log('🖼️ 桌面配置/壁纸已迁移到共享目录:', dir);
    } catch (e) {
        console.warn('⚠️ 迁移桌面配置失败:', e.message);
    }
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
            ensureSharedDesktopConfig();
            const file = desktopConfigPath();
            if (fs.existsSync(file)) {
                return JSON.parse(fs.readFileSync(file, 'utf8'));
            }
        } catch (e) {
            console.warn('读取桌面配置失败:', e);
        }
        return null;
    });

    ipcMain.handle('desktop-config:write', (event, config) => {
        try {
            ensureSharedDesktopConfig();
            fs.writeFileSync(desktopConfigPath(), JSON.stringify(config, null, 2), 'utf8');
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
            ensureSharedDesktopConfig();
            const wallpapersDir = sharedWallpapersDir();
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
            const base = path.resolve(sharedWallpapersDir()) + path.sep;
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