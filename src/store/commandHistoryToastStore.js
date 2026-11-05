// src/store/commandHistoryToastStore.js
import { create } from 'zustand';

let nextId = 1;

const useCommandHistoryToastStore = create((set, get) => ({
    toasts: [],
    // { id, type, message }

    pushToast: (message, type = 'info') => {
        const id = nextId++;
        set((s) => ({
            toasts: [...s.toasts, { id, type, message }],
        }));
        // 2.2s 后自动移除（与 CommandHistoryToast 内部的淡出时长对齐）
        setTimeout(() => {
            set((s) => ({
                toasts: s.toasts.filter((t) => t.id !== id),
            }));
        }, 2200);
    },

    removeToast: (id) => {
        set((s) => ({
            toasts: s.toasts.filter((t) => t.id !== id),
        }));
    },

    clear: () => set({ toasts: [] }),
}));

export default useCommandHistoryToastStore;