// src/store/softwareCommandStore.js
import { create } from 'zustand';

const useSoftwareCommandStore = create((set, get) => ({
    commands: [],
    currentCommand: null,
    loading: false,
    searchKeyword: '',
    lastSavedCommandId: null,
    lastSavedFlowId: null,
    pendingOpenRecord: null,

    requestOpenRecord: (payload) => set({ pendingOpenRecord: payload }),
    consumePendingOpen: () => set({ pendingOpenRecord: null }),

    setSearchKeyword: (kw) => set({ searchKeyword: kw }),

    fetchCommands: async () => {
        set({ loading: true });
        try {
            const { searchKeyword } = get();
            const res = await window.electronAPI.softwareCommandList({
                keyword: searchKeyword,
            });
            if (res.success) {
                set({ commands: res.records });
            }
        } catch (e) {
            console.error('获取命令列表失败:', e);
        } finally {
            set({ loading: false });
        }
    },

    fetchCommandDetail: async (id) => {
        try {
            const res = await window.electronAPI.softwareCommandGet(id);
            if (res.success) {
                set({ currentCommand: res.record });
                return res.record;
            }
            return null;
        } catch (e) {
            console.error('获取命令详情失败:', e);
            return null;
        }
    },

    saveCommand: async (data) => {
        try {
            const res = await window.electronAPI.softwareCommandSave(data);
            if (res.success) {
                const isFlow =
                    data?.content_json?.kind === 'flow' ||
                    Array.isArray(data?.content_json?.nodes);
                set((state) => ({
                    ...state,
                    lastSavedCommandId: isFlow ? state.lastSavedCommandId : res.id,
                    lastSavedFlowId: isFlow ? res.id : state.lastSavedFlowId,
                }));

                try {
                    window.dispatchEvent(new CustomEvent('bioslurm-flow-saved', { detail: { id: res.id } }));
                } catch (_) { /* ignore */ }
                await get().fetchCommands();
                if (res.isNew) await get().fetchCommandDetail(res.id);
                return { success: true, id: res.id };
            }
            return { success: false, error: res.error };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    // 手动标记某条记录为“刚产生”（复制/提取后用，列表显示“新”）
    markRecordSaved: (id, isFlow = false) => set((state) => ({
        lastSavedCommandId: isFlow ? state.lastSavedCommandId : id,
        lastSavedFlowId: isFlow ? id : state.lastSavedFlowId,
    })),

    // 🔥 新增：复制
    duplicateCommand: async (id) => {
        try {
            const res = await window.electronAPI.softwareCommandDuplicate(id);
            if (res.success) {
                await get().fetchCommands();
                return {
                    success: true,
                    id: res.id,
                    sourceId: res.sourceId,
                    rootSourceId: res.rootSourceId,
                };
            }
            return { success: false, error: res.error };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    deleteCommand: async (id) => {
        try {
            const res = await window.electronAPI.softwareCommandDelete(id);
            if (res.success) {
                set((state) => ({
                    commands: state.commands.filter(c => c.id !== id),
                    currentCommand:
                        state.currentCommand?.id === id ? null : state.currentCommand,
                    lastSavedCommandId:
                        state.lastSavedCommandId === id ? null : state.lastSavedCommandId,
                    lastSavedFlowId:
                        state.lastSavedFlowId === id ? null : state.lastSavedFlowId,
                }));
                return true;
            }
            return false;
        } catch (e) {
            console.error('删除命令失败:', e);
            return false;
        }
    },

    setCurrentCommand: (cmd) => set({ currentCommand: cmd }),
    clearCurrent: () => set({ currentCommand: null }),
}));

export default useSoftwareCommandStore;