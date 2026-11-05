// src/store/localAceCodeManager/localAceCodeManagerToastStore.js
import { create } from 'zustand';

let nextId = 1;

const useLocalAceCodeManagerToastStore = create((set) => ({
    toasts: [],

    pushToast: (message, type = 'success') => {
        const id = nextId++;
        set((s) => ({
            toasts: [...s.toasts, { id, type, message }],
        }));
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

export default useLocalAceCodeManagerToastStore;