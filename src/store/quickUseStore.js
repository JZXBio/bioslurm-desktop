// src/store/quickUseStore.js
// 素材库 · 快速使用（localStorage 持久化，不改数据库）
import { create } from 'zustand';
import i18n from '../i18n';

const LS_KEY = 'bioslurm_quick_use_v1';
const MAX_ITEMS = 10;   // 素材库最多保存 10 个记录

function loadItems() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(arr)) return [];
        return arr.filter(i => i && i.key && i.rootId).slice(0, MAX_ITEMS);
    } catch (e) {
        return [];
    }
}

function saveItems(items) {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify(items));
    } catch (e) {
        // ignore quota errors
    }
}

// 由列表行（卡片/列表）生成快速使用项
export function makeQuickUseItem(row) {
    if (!row || !row.rootId) return null;
    const nodeId = row.isInside ? row.id : null;
    return {
        key: `${row.rootId}::${nodeId || 'root'}`,
        rootId: row.rootId,
        nodeId,
        name: row.name || i18n.t('finalUi.untitled'),
        kind: row.kind === 'flow' ? 'flow' : 'command',
        category: row.category || '',
        addedAt: Date.now(),
    };
}

const useQuickUseStore = create((set, get) => ({
    items: loadItems(),

    add: (item) => {
        if (!item || !item.key) return;
        set((state) => {
            if (state.items.some(i => i.key === item.key)) return state;
            const next = [item, ...state.items].slice(0, MAX_ITEMS);
            saveItems(next);
            return { items: next };
        });
    },

    remove: (key) => {
        if (!key) return;
        set((state) => {
            const next = state.items.filter(i => i.key !== key);
            saveItems(next);
            return { items: next };
        });
    },

    clear: () => {
        set(() => {
            saveItems([]);
            return { items: [] };
        });
    },

    toggle: (item) => {
        if (!item || !item.key) return;
        const state = get();
        if (state.items.some(i => i.key === item.key)) {
            state.remove(item.key);
        } else {
            state.add(item);
        }
    },
}));

export default useQuickUseStore;
