// src/store/serverUserSoftwareStore.js
import { create } from 'zustand';
import {
    scanSource as apiScanSource,
    getPathConfig as apiGetPathConfig,
    addPath as apiAddPath,
    removePath as apiRemovePath,
} from '../services/scannerService';

const SOURCES = ['conda', 'sif', 'docker', 'module', 'python', 'r'];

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
        if (res && res.success) {
            set((state) => ({
                pathConfig: { ...state.pathConfig, [source]: res.config },
            }));
        }
    },

    async addPath(source, path) {
        const res = await apiAddPath(source, path);
        if (res && res.success) {
            set((state) => ({
                pathConfig: { ...state.pathConfig, [source]: res.config },
            }));
            return true;
        }
        return false;
    },

    async removePath(source, path) {
        const res = await apiRemovePath(source, path);
        if (res && res.success) {
            set((state) => ({
                pathConfig: { ...state.pathConfig, [source]: res.config },
                // 🔥 移除时顺手把它从禁用列表里清掉
                disabledPaths: {
                    ...state.disabledPaths,
                    [source]: (state.disabledPaths[source] || []).filter((p) => p !== path),
                },
            }));
            return true;
        }
        return false;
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
            set((state) => ({
                data: {
                    ...state.data,
                    [source]: {
                        available: !!res.available,
                        items: res.items || [],
                        errors: res.errors || [],
                        loading: false,
                        scanned: true,
                    },
                },
            }));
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