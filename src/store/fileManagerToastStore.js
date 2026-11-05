// src/store/fileManagerToastStore.js
import { create } from 'zustand';

let nextId = 1;

const useFileManagerToastStore = create((set, get) => ({
    toasts: [],
    // { id, type, message }

    pushToast: (message, type = 'info') => {
        const id = nextId++;
        set((s) => ({
            toasts: [...s.toasts, { id, type, message }],
        }));
        // 2s 后自动移除
        setTimeout(() => {
            set((s) => ({
                toasts: s.toasts.filter((t) => t.id !== id),
            }));
        }, 2000);
    },

    removeToast: (id) => {
        set((s) => ({
            toasts: s.toasts.filter((t) => t.id !== id),
        }));
    },

    clear: () => set({ toasts: [] }),
}));

export default useFileManagerToastStore;