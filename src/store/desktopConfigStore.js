// src/store/desktopConfigStore.js
import { create } from 'zustand';
import i18n from '../i18n';

export const PRESET_WALLPAPERS = [
    { id: 'blank', label: 'blank',   type: 'color', value: '#fafafa' },
    { id: 'blue',  label: 'blue',   type: 'image', value: './resources/blue.jpeg' },
    { id: 'red',   label: 'red',    type: 'image', value: './resources/red.jpeg' },
    { id: 'tree',  label: 'tree',   type: 'image', value: './resources/tree.jpeg' },
    { id: 'wolf',  label: 'wolf',   type: 'image', value: './resources/wolf.jpeg' },
];

const DEFAULT_FONT_COLORS = {
    blank: '#1a1a1a',
    blue:  '#ffffff',
    red:   '#ffffff',
    tree:  '#1a1a1a',
    wolf:  '#ffffff',
};

const DEFAULT_CONFIG = {
    wallpaperId: 'blue',
    fontColors: { ...DEFAULT_FONT_COLORS },
    customWallpapers: [],
    visibleApps: ['conda', 'python', 'r', 'sif', 'module', 'docker'],
    desktopBlur: 0,
};

// 旧版本的 id 迁移：default → blank、centos → blue、ubuntu → red
const WALLPAPER_ID_ALIASES = {
    default: 'blank',
    centos: 'blue',
    ubuntu: 'red',
};

function normalizeWallpaperId(id) {
    if (typeof id !== 'string' || !id) return DEFAULT_CONFIG.wallpaperId;
    return WALLPAPER_ID_ALIASES[id] || id;
}

function normalizeFontColors(raw) {
    const colors = { ...DEFAULT_FONT_COLORS };
    if (raw && typeof raw === 'object') {
        for (const [key, value] of Object.entries(raw)) {
            colors[normalizeWallpaperId(key)] = value;
        }
    }
    return colors;
}

// ============================================================
// 🔥 localStorage 镜像：同步读，首帧就准
// ============================================================
const LS_KEY = 'bioslurm_desktop_config_cache';

function normalizeConfig(raw) {
    if (!raw || typeof raw !== 'object') {
        return { ...DEFAULT_CONFIG };
    }
    return {
        wallpaperId: normalizeWallpaperId(raw.wallpaperId),
        fontColors: normalizeFontColors(raw.fontColors),
        customWallpapers: Array.isArray(raw.customWallpapers)
            ? raw.customWallpapers
            : [],
        visibleApps: Array.isArray(raw.visibleApps)
            ? raw.visibleApps
            : [...DEFAULT_CONFIG.visibleApps],
        desktopBlur:
            typeof raw.desktopBlur === 'number' ? raw.desktopBlur : 0,
    };
}

function readCacheFromLS() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return normalizeConfig(parsed);
    } catch (_) {
        return null;
    }
}

function writeCacheToLS(state) {
    try {
        localStorage.setItem(
            LS_KEY,
            JSON.stringify({
                wallpaperId: state.wallpaperId,
                fontColors: state.fontColors,
                customWallpapers: state.customWallpapers,
                visibleApps: state.visibleApps,
                desktopBlur: state.desktopBlur,
            })
        );
    } catch (_) {}
}

// ============================================================
// 写文件（主进程）+ 写 localStorage（渲染进程同步镜像）
// ============================================================
function saveToFile(state) {
    const data = {
        wallpaperId: state.wallpaperId,
        fontColors: state.fontColors,
        customWallpapers: state.customWallpapers,
        visibleApps: state.visibleApps,
        desktopBlur: state.desktopBlur,
    };
    // 1) 写主进程文件（异步，失败不影响首帧）
    try {
        window.electronAPI?.desktopConfigWrite?.(data).catch(() => {});
    } catch (_) {}
    // 2) 同步写 localStorage（首帧数据源）
    writeCacheToLS(data);
}

// ============================================================
// 初始化：同步读 localStorage
// ============================================================
const cached = readCacheFromLS();
const initialState = cached
    ? { ...cached, _isLoaded: true }
    : { ...DEFAULT_CONFIG, _isLoaded: false };

const useDesktopConfigStore = create((set, get) => ({
    ...initialState,

    // ============================================================
    // initConfig
    //   - 有缓存：后台与主进程文件对一次，不阻塞首帧
    //   - 无缓存：走异步加载（首次装，会有一次白闪）
    // ============================================================
    initConfig: async () => {
        const hasCache = get()._isLoaded;

        if (hasCache) {
            // ---- 后台刷新：不阻塞 ----
            try {
                const saved = await window.electronAPI?.desktopConfigRead?.();
                if (saved && typeof saved === 'object') {
                    const merged = normalizeConfig(saved);
                    set(merged);
                    writeCacheToLS(get());
                }
            } catch (e) {
                console.warn('后台刷新桌面配置失败:', e);
            }
            return;
        }

        // ---- 无缓存：首次装 ----
        try {
            const saved = await window.electronAPI?.desktopConfigRead?.();
            if (saved && typeof saved === 'object') {
                const merged = normalizeConfig(saved);
                set(merged);
                writeCacheToLS(get());
            }
        } catch (e) {
            console.warn('加载桌面配置失败:', e);
        } finally {
            set({ _isLoaded: true });
        }
    },

    // ============================================================
    // 壁纸
    // ============================================================
    setWallpaper: (wallpaperId) => {
        set({ wallpaperId });
        saveToFile(get());
    },

    setFontColor: (wallpaperId, color) => {
        set((s) => ({
            fontColors: { ...s.fontColors, [wallpaperId]: color },
        }));
        saveToFile(get());
    },

    setDesktopBlur: (desktopBlur) => {
        set({ desktopBlur });
        saveToFile(get());
    },

    toggleAppVisible: (appId) => {
        const current = get().visibleApps;
        const next = current.includes(appId)
            ? current.filter((id) => id !== appId)
            : [...current, appId];
        set({ visibleApps: next });
        saveToFile(get());
    },

    // ============================================================
    // 自定义壁纸
    // ============================================================
    addCustomWallpaper: (url, name = i18n.t('finalUi.customWallpaper'), filePath = '') => {
        const { customWallpapers } = get();
        if (customWallpapers.length >= 5) {
            return { success: false, error: i18n.t('finalUi.maxWallpapers') };
        }
        const id = `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const newWallpaper = { id, name, url, filePath, fontColor: '#ffffff' };
        set((s) => ({
            customWallpapers: [...s.customWallpapers, newWallpaper],
            wallpaperId: id,
        }));
        saveToFile(get());
        return { success: true, id };
    },

    replaceCustomWallpaper: (id, url, filePath) => {
        set((s) => ({
            customWallpapers: s.customWallpapers.map((w) =>
                w.id === id ? { ...w, url, filePath } : w
            ),
        }));
        saveToFile(get());
    },

    removeCustomWallpaper: (id) => {
        set((s) => {
            const target = s.customWallpapers.find((w) => w.id === id);
            if (target && target.filePath && window.electronAPI?.deleteWallpaper) {
                window.electronAPI.deleteWallpaper(target.filePath).catch(() => {});
            }

            const next = s.customWallpapers.filter((w) => w.id !== id);
            let nextId = s.wallpaperId;
            if (s.wallpaperId === id) {
                nextId = DEFAULT_CONFIG.wallpaperId;
            }
            const nextFontColors = { ...s.fontColors };
            delete nextFontColors[id];
            return {
                customWallpapers: next,
                wallpaperId: nextId,
                fontColors: nextFontColors,
            };
        });
        saveToFile(get());
    },

    // ============================================================
    // reset：恢复默认，但保留自定义壁纸列表
    // ============================================================
    reset: () => {
        set((state) => ({
            ...DEFAULT_CONFIG,
            customWallpapers: state.customWallpapers,
        }));
        saveToFile(get());
    },
}));

// ============================================================
// 所有 profile 共用同一份桌面配置（shared\desktop_config.json）。
// 窗口重新获得焦点时从共享文件刷新，这样在另一个窗口改的壁纸/布局
// 切回来就能看到。
// ============================================================
async function refreshFromSharedFile() {
    try {
        const saved = await window.electronAPI?.desktopConfigRead?.();
        if (!saved || typeof saved !== 'object') return;
        const merged = normalizeConfig(saved);
        useDesktopConfigStore.setState(merged);
        writeCacheToLS(useDesktopConfigStore.getState());
    } catch (_) {}
}

if (typeof window !== 'undefined') {
    window.addEventListener('focus', refreshFromSharedFile);
}

export default useDesktopConfigStore;