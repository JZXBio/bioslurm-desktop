// src/store/clipboardStore.js
import { create } from 'zustand';

export const CLIPBOARD_ACTION = {
    COPY: 'copy',
    CUT: 'cut',
};

const useClipboardStore = create((set, get) => ({
    files: [],
    action: null,
    sourcePath: '',

    copy: (files, sourcePath) => {
        set({
            files: files.map(f => ({
                name: f.name,
                // 🔥 构建完整路径：如果文件有 path 就用，否则用 sourcePath + name
                path: f.path || (sourcePath === '/' ? `/${f.name}` : `${sourcePath}/${f.name}`),
                isDirectory: f.isDirectory || false,
                isLink: f.isLink || false,           // 🔥 保留软链接标记
                size: f.size || 0,
            })),
            action: CLIPBOARD_ACTION.COPY,
            sourcePath,
        });
        console.log('📋 复制:', files.length, '项');
    },

    cut: (files, sourcePath) => {
        set({
            files: files.map(f => ({
                name: f.name,
                path: f.path || (sourcePath === '/' ? `/${f.name}` : `${sourcePath}/${f.name}`),
                isDirectory: f.isDirectory || false,
                isLink: f.isLink || false,           // 🔥 保留软链接标记
                size: f.size || 0,
            })),
            action: CLIPBOARD_ACTION.CUT,
            sourcePath,
        });
        console.log('✂️ 剪切:', files.length, '项');
    },

    clear: () => {
        set({ files: [], action: null, sourcePath: '' });
    },

    // Refresh only cancels a pending cut; copied files remain available for paste.
    clearCut: () => {
        if (get().action === CLIPBOARD_ACTION.CUT) {
            set({ files: [], action: null, sourcePath: '' });
        }
    },

    hasContent: () => {
        const state = get();
        return state.files.length > 0 && state.action !== null;
    },

    getContent: () => {
        return get();
    },
}));

export default useClipboardStore;