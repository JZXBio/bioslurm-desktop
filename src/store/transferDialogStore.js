// src/store/transferDialogStore.js
import { create } from 'zustand';
import i18n from '../i18n';

let nextToastId = 1;
let nextConfirmId = 1;

const useTransferDialogStore = create((set, get) => ({
    toasts: [],

    pushToast: (message, type = 'info') => {
        const id = nextToastId++;
        set((s) => ({ toasts: [...s.toasts, { id, type, message }] }));
        setTimeout(() => {
            set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
        }, 2200);
    },

    removeToast: (id) => {
        set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
    },

    clearToasts: () => set({ toasts: [] }),

    confirmState: null,

    openConfirm: (options = {}) => {
        return new Promise((resolve) => {
            const id = nextConfirmId++;
            set({
                confirmState: {
                    id,
                    title: options.title || i18n.t('miscUi.confirm'),
                    message: options.message || '',
                    confirmText: options.confirmText || i18n.t('miscUi.ok'),
                    cancelText: options.cancelText || i18n.t('miscUi.cancel'),
                    danger: !!options.danger,
                    resolve,
                },
            });
        });
    },

    closeConfirm: (result) => {
        const state = get().confirmState;
        if (!state) return;
        set({ confirmState: null });
        try {
            state.resolve(result);
        } catch (e) {
            console.warn('⚠️ [transferDialogStore] confirm resolve 失败:', e);
        }
    },

    // ============================================================
    // 🔥 冲突选择（上传/下载前检测到同名文件）
    // ============================================================
    conflictChoiceState: null,

    openConflictChoice: (options = {}) => {
        return new Promise((resolve) => {
            set({
                conflictChoiceState: {
                    isOpen: true,
                    conflicts: options.conflicts || [],
                    action: options.action || 'upload',
                    targetPath: options.targetPath || '',
                    resolve,
                },
            });
        });
    },

    closeConflictChoice: (result) => {
        const state = get().conflictChoiceState;
        if (!state) return;
        set({ conflictChoiceState: null });
        try {
            state.resolve(result);
        } catch (e) {
            console.warn('⚠️ [transferDialogStore] conflictChoice resolve 失败:', e);
        }
    },
}));

export default useTransferDialogStore;
