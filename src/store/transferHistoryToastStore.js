// src/store/transferHistoryToastStore.js
import { create } from 'zustand';

let nextId = 1;

const useTransferHistoryToastStore = create((set) => ({
    toasts: [],
    // { id, type, message }

    pushToast: (message, type = 'info') => {
        const id = nextId++;
        set((s) => ({
            toasts: [...s.toasts, { id, type, message }],
        }));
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

export default useTransferHistoryToastStore;