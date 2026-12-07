// src/store/serverUserSoftwareStore.js
import { create } from 'zustand';
import {
    scanSource as apiScanSource,
    getPathConfig as apiGetPathConfig,
} from '../services/scannerService';
import { getCurrentUserUuid, getCurrentConnectId } from '../services/userService';

const SOURCES = ['conda', 'sif', 'docker', 'module', 'python', 'r'];

const LEGACY_EXTRA_PREFIX = 'bioslurm_scanner_extra_';

function getUserUuid() {
    try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
}

function uniquePaths(list) {
    return Array.from(new Set((list || []).map((p) => String(p).trim()).filter(Boolean)));
}

function loadLegacyExtra(source) {
    try {
        const raw = localStorage.getItem(`${LEGACY_EXTRA_PREFIX}${source}`);
        const arr = raw ? JSON.parse(raw) : [];
        return uniquePaths(Array.isArray(arr) ? arr : []);
    } catch {
        return [];
    }
}

function emptySourceState() {
    return { available: false, items: [], errors: [], loading: false, scanned: false };
}

function buildInitialData() {
    const data = {};
    for (const s of SOURCES) data[s] = emptySourceState();
    return data;
}

function buildInitialDisabledPaths() {
    const d = {};
    for (const s of SOURCES) d[s] = [];
    return d;
}

const useServerUserSoftwareStore = create((set, get) => ({
    data: buildInitialData(),
    pathConfig: {},

    // 🔥 路径显隐（内存态，第二批再落库）
    //   disabledPaths: { conda: ['/path', ...], python: [], ... }
    disabledPaths: buildInitialDisabledPaths(),

    async loadPathConfig(source) {
        const res = await apiGetPathConfig(source);
        if (!res || !res.success) return;
        const userUuid = getUserUuid();
        const dbRes = userUuid
            ? await window.electronAPI.softwareEnvPathList(userUuid, source)
            : { success: true, records: [] };
        const dbPaths = (dbRes?.records || []).map((r) => r.path);
        let extra = uniquePaths([...(res.config?.extra || []), ...dbPaths]);

        // 一次性迁移旧的 localStorage 地址
        const legacy = loadLegacyExtra(source);
        if (legacy.length && userUuid) {
            for (const path of legacy) {
                await window.electronAPI.softwareEnvPathAdd({ userUuid, source, path });
                extra = uniquePaths([...extra, path]);
            }
            try { localStorage.removeItem(`${LEGACY_EXTRA_PREFIX}${source}`); } catch { /* ignore */ }
        }

        set((state) => ({
            pathConfig: { ...state.pathConfig, [source]: { ...res.config, extra } },
        }));
    },

    async addPath(source, path) {
        const p = String(path || '').trim();
        const userUuid = getUserUuid();
        if (!p || !userUuid) return false;
        const res = await window.electronAPI.softwareEnvPathAdd({ userUuid, source, path: p });
        if (res?.success) {
            set((state) => {
                const current = state.pathConfig[source] || { defaults: [], extra: [] };
                return {
                    pathConfig: {
                        ...state.pathConfig,
                        [source]: { ...current, extra: uniquePaths([...(current.extra || []), p]) },
                    },
                };
            });
            return true;
        }
        return false;
    },

    async removePath(source, path) {
        const p = String(path || '').trim();
        const userUuid = getUserUuid();
        if (!userUuid) return false;
        const res = await window.electronAPI.softwareEnvPathRemove({ userUuid, source, path: p });
        if (res?.success) {
            set((state) => {
                const current = state.pathConfig[source] || { defaults: [], extra: [] };
                return {
                    pathConfig: {
                        ...state.pathConfig,
                        [source]: { ...current, extra: (current.extra || []).filter((x) => x !== p) },
                    },
                    disabledPaths: {
                        ...state.disabledPaths,
                        [source]: (state.disabledPaths[source] || []).filter((x) => x !== p),
                    },
                };
            });
            return true;
        }
        return false;
    },

    getCacheIdentity() {
        return {
            userUuid: getCurrentUserUuid() || '',
            connectId: getCurrentConnectId() || '',
        };
    },

    async loadSourceCache(source) {
        const { userUuid, connectId } = get().getCacheIdentity();
        if (!userUuid) return false;
        try {
            const res = await window.electronAPI?.softwareSourceCacheGet?.({ userUuid, connectId, source });
            const record = res?.record;
            if (!res?.success || !record) return false;
            const payload = typeof record.payload === 'string'
                ? (() => { try { return JSON.parse(record.payload); } catch { return null; } })()
                : record.payload;
            if (!payload) return false;
            set((state) => ({
                data: {
                    ...state.data,
                    [source]: {
                        available: !!payload.available,
                        items: payload.items || [],
                        errors: payload.errors || [],
                        loading: false,
                        scanned: true,
                        checkedAt: record.checked_at || '',
                    },
                },
            }));
            return true;
        } catch {
            return false;
        }
    },

    async saveSourceCache(source, payload) {
        const { userUuid, connectId } = get().getCacheIdentity();
        if (!userUuid) return;
        try {
            await window.electronAPI?.softwareSourceCacheSave?.({
                userUuid,
                connectId,
                source,
                payload,
                checkedAt: new Date().toISOString(),
            });
        } catch { /* cache failure must not break scanning */ }
    },

    async scan(source) {
        set((state) => ({
            data: {
                ...state.data,
                [source]: { ...state.data[source], loading: true },
            },
        }));

        try {
            const cfg = get().pathConfig[source];
            const res = await apiScanSource(source, cfg);
            const payload = {
                available: !!res.available,
                items: res.items || [],
                errors: res.errors || [],
            };
            set((state) => ({
                data: {
                    ...state.data,
                    [source]: { ...payload, loading: false, scanned: true },
                },
            }));
            get().saveSourceCache(source, payload);
            return res;
        } catch (e) {
            set((state) => ({
                data: {
                    ...state.data,
                    [source]: {
                        available: false,
                        items: [],
                        errors: [{ label: source, message: e.message }],
                        loading: false,
                        scanned: true,
                    },
                },
            }));
            return null;
        }
    },

    async ensureScanned(source) {
        const st = get().data[source];
        if (st && (st.scanned || st.loading)) return;
        await get().loadPathConfig(source);
        await get().scan(source);
    },

    clearSource(source) {
        set((state) => ({
            data: { ...state.data, [source]: emptySourceState() },
        }));
    },

    resetScanData() {
        set({ data: buildInitialData() });
    },

    // ============================================================
    // 🔥 路径显隐 action
    // ============================================================

    /**
     * 启用 / 禁用某个路径
     * @param {string} source   'conda' | 'python' | ...
     * @param {string} path     原始路径字符串（如 '~/miniconda3'）
     * @param {boolean} enabled true=启用（显示），false=禁用（隐藏）
     */
    setPathEnabled: (source, path, enabled) => {
        set((state) => {
            const cur = state.disabledPaths[source] || [];
            const next = enabled
                ? cur.filter((p) => p !== path)
                : Array.from(new Set([...cur, path]));
            return {
                disabledPaths: { ...state.disabledPaths, [source]: next },
            };
        });
    },

    /**
     * 全部显示（清空该 source 的禁用列表）
     */
    showAllPaths: (source) => {
        set((state) => ({
            disabledPaths: { ...state.disabledPaths, [source]: [] },
        }));
    },

    /**
     * 仅显示默认路径（把所有 extra 里不在 defaults 里的路径禁用）
     * @param {string} source
     * @param {string[]} defaults  默认路径数组（来自 pathConfig[source].defaults）
     */
    showOnlyDefaults: (source, defaults) => {
        const def = Array.isArray(defaults) ? defaults : [];
        set((state) => {
            const allExtra = state.pathConfig?.[source]?.extra || [];
            const toDisable = allExtra.filter((p) => !def.includes(p));
            return {
                disabledPaths: { ...state.disabledPaths, [source]: toDisable },
            };
        });
    },

    /**
     * 重置某 source 的显隐（例如断开连接 / 切换服务器时）
     */
    resetDisabledPaths: (source) => {
        set((state) => ({
            disabledPaths: { ...state.disabledPaths, [source]: [] },
        }));
    },

    /**
     * 重置全部显隐
     */
    resetAllDisabledPaths: () => {
        set({ disabledPaths: buildInitialDisabledPaths() });
    },
}));

export { SOURCES };
export default useServerUserSoftwareStore;