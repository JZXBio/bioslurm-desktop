// Current absolute path for desktop windows, used for taskbar / title hover
// tooltips. Windows update this store when their current directory or active
// file changes; TaskBar reads it instead of repeating the window title.
import { useEffect } from 'react';
import { create } from 'zustand';

const useWindowPathStore = create((set) => ({
    paths: {},
    infos: {},

    setWindowPath: (windowId, path) => {
        if (windowId == null) return;
        const value = path || '';
        set((state) => {
            if (state.paths[windowId] === value) return state;
            return { paths: { ...state.paths, [windowId]: value } };
        });
    },

    clearWindowPath: (windowId) => {
        if (windowId == null) return;
        set((state) => {
            if (!(windowId in state.paths)) return state;
            const next = { ...state.paths };
            delete next[windowId];
            return { paths: next };
        });
    },

    setWindowInfo: (windowId, info) => {
        if (windowId == null) return;
        const next = {
            tabCount: Number(info?.tabCount) || 0,
            activeName: info?.activeName || '',
            activePath: info?.activePath || '',
        };
        set((state) => {
            const current = state.infos[windowId];
            if (
                current
                && current.tabCount === next.tabCount
                && current.activeName === next.activeName
                && current.activePath === next.activePath
            ) {
                return state;
            }
            return { infos: { ...state.infos, [windowId]: next } };
        });
    },

    clearWindowInfo: (windowId) => {
        if (windowId == null) return;
        set((state) => {
            if (!(windowId in state.infos)) return state;
            const next = { ...state.infos };
            delete next[windowId];
            return { infos: next };
        });
    },
}));

export function useWindowPath(windowId, path) {
    const value = path || '';
    useEffect(() => {
        if (windowId == null) return;
        useWindowPathStore.getState().setWindowPath(windowId, value);
    }, [windowId, value]);

    useEffect(() => {
        if (windowId == null) return undefined;
        return () => {
            useWindowPathStore.getState().clearWindowPath(windowId);
        };
    }, [windowId]);
}

// Extra per-window metadata for the expanded taskbar preview (currently code
// editors: open tab count and active tab).
export function useWindowInfo(windowId, tabCount = 0, activeName = '', activePath = '') {
    useEffect(() => {
        if (windowId == null) return;
        useWindowPathStore.getState().setWindowInfo(windowId, { tabCount, activeName, activePath });
    }, [windowId, tabCount, activeName, activePath]);

    useEffect(() => {
        if (windowId == null) return undefined;
        return () => {
            useWindowPathStore.getState().clearWindowInfo(windowId);
        };
    }, [windowId]);
}

export default useWindowPathStore;
