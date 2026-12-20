// electron/services/desktopConfigStorage.js
//
// Desktop appearance storage split:
//   - per-window (per profile/userData): wallpaper selection, font colors,
//     visible apps, blur → desktop_window_config.json
//   - shared across all windows: custom wallpaper library + image files →
//     shared/wallpaper_library.json + shared/wallpapers/
//
// The legacy shared/desktop_config.json (all fields shared) is kept only as
// a migration source for existing installations.
import fs from 'fs';
import path from 'path';

const WINDOW_FIELDS = ['wallpaperId', 'fontColors', 'visibleApps', 'desktopBlur'];

function readJson(filePath) {
    try {
        if (!fs.existsSync(filePath)) return null;
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch {
        return null;
    }
}

function writeJsonAtomic(filePath, data) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const text = JSON.stringify(data, null, 2);
    const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmp, text, 'utf8');
        try {
            fs.renameSync(tmp, filePath);
        } catch {
            fs.writeFileSync(filePath, text, 'utf8');
            try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        }
    } catch (error) {
        try { fs.unlinkSync(tmp); } catch { /* ignore */ }
        throw error;
    }
}

function pickWindowConfig(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const result = {};
    for (const key of WINDOW_FIELDS) {
        if (raw[key] !== undefined) result[key] = raw[key];
    }
    return result;
}

export function createDesktopConfigStorage({ appDataDir, userDataDir, appName = 'BioSlurm' }) {
    const defaultProfileDir = path.join(appDataDir, appName);
    const sharedDataDir = path.join(defaultProfileDir, 'shared');
    const sharedWallpapersDir = path.join(sharedDataDir, 'wallpapers');
    // Legacy file: previously held every desktop field and was shared by all profiles.
    const legacySharedConfigPath = path.join(sharedDataDir, 'desktop_config.json');
    const defaultLegacyConfigPath = path.join(defaultProfileDir, 'desktop_config.json');
    const libraryPath = path.join(sharedDataDir, 'wallpaper_library.json');
    const windowConfigPath = path.join(userDataDir, 'desktop_window_config.json');

    /**
     * Migrate the original default-profile desktop_config.json into the old
     * shared location when upgrading from versions before shared desktop config.
     */
    function ensureSharedDesktopConfig() {
        fs.mkdirSync(sharedDataDir, { recursive: true });
        fs.mkdirSync(sharedWallpapersDir, { recursive: true });

        if (fs.existsSync(legacySharedConfigPath) || !fs.existsSync(defaultLegacyConfigPath)) {
            return;
        }

        try {
            const cfg = JSON.parse(fs.readFileSync(defaultLegacyConfigPath, 'utf8'));
            const oldDir = path.join(defaultProfileDir, 'wallpapers').replace(/\\/g, '/');
            const newDir = sharedWallpapersDir.replace(/\\/g, '/');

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

            writeJsonAtomic(legacySharedConfigPath, cfg);
            const oldWallpapersDir = path.join(defaultProfileDir, 'wallpapers');
            if (fs.existsSync(oldWallpapersDir)) {
                for (const name of fs.readdirSync(oldWallpapersDir)) {
                    const src = path.join(oldWallpapersDir, name);
                    const dst = path.join(sharedWallpapersDir, name);
                    try {
                        if (fs.statSync(src).isFile() && !fs.existsSync(dst)) {
                            fs.copyFileSync(src, dst);
                        }
                    } catch {
                        // Ignore individual migration failures.
                    }
                }
            }
            console.log('🖼️ 桌面配置/壁纸已迁移到共享目录:', sharedDataDir);
        } catch (e) {
            console.warn('⚠️ 迁移桌面配置失败:', e.message);
        }
    }

    /**
     * Shared custom wallpaper library. Seeded from the legacy all-in-one config
     * the first time, then independent from any window's selection.
     */
    function ensureWallpaperLibrary() {
        ensureSharedDesktopConfig();
        const existing = readJson(libraryPath);
        if (existing && Array.isArray(existing.customWallpapers)) {
            return { customWallpapers: existing.customWallpapers };
        }

        const legacy = readJson(legacySharedConfigPath) || readJson(defaultLegacyConfigPath) || {};
        const library = {
            customWallpapers: Array.isArray(legacy.customWallpapers) ? legacy.customWallpapers : [],
        };
        writeJsonAtomic(libraryPath, library);
        return library;
    }

    /**
     * Current window's appearance config, seeded from the legacy shared config
     * on first run so existing users keep their current wallpaper.
     */
    function ensureWindowConfig() {
        ensureSharedDesktopConfig();
        const existing = readJson(windowConfigPath);
        if (existing) return pickWindowConfig(existing);

        const legacy = readJson(legacySharedConfigPath) || readJson(defaultLegacyConfigPath) || {};
        const config = pickWindowConfig(legacy);
        writeJsonAtomic(windowConfigPath, config);
        return config;
    }

    function readMergedConfig() {
        const library = ensureWallpaperLibrary();
        const windowConfig = ensureWindowConfig();
        return { ...windowConfig, customWallpapers: library.customWallpapers };
    }

    function writeWindowConfig(config) {
        ensureSharedDesktopConfig();
        writeJsonAtomic(windowConfigPath, pickWindowConfig(config));
    }

    function writeWallpaperLibrary(customWallpapers) {
        if (!Array.isArray(customWallpapers)) {
            throw new Error('customWallpapers must be an array');
        }
        ensureSharedDesktopConfig();
        writeJsonAtomic(libraryPath, { customWallpapers });
    }

    return {
        ensureSharedDesktopConfig,
        ensureWallpaperLibrary,
        ensureWindowConfig,
        readMergedConfig,
        writeWindowConfig,
        writeWallpaperLibrary,
        sharedWallpapersDir,
        legacySharedConfigPath,
        libraryPath,
        windowConfigPath,
    };
}
