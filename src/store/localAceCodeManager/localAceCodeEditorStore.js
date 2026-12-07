// src/store/localAceCodeManager/localAceCodeEditorStore.js
import { create } from 'zustand';
import i18n from '../../i18n';
import {
    ace,
    aceModeName,
    extToAceMode,
} from '../../services/aceService';
import useLocalAceCodeManagerToastStore from './localAceCodeManagerToastStore';
import { countLocalFileHistory } from '../../services/localCodeFileHistory';

// 🔥 计算字符串 SHA-256（UTF-8）
async function sha256Hex(str) {
    const enc = new TextEncoder();
    const data = enc.encode(str || '');
    const buf = await crypto.subtle.digest('SHA-256', data);
    const bytes = new Uint8Array(buf);
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
        out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}

// ============================================================
// 🔥 ACE mode 名 → Monaco 风格语言 id（和远程版一致）
// ============================================================
function _aceModeToMonacoLang(aceMode) {
    const map = {
        text: 'plaintext',
        markdown: 'markdown',
        javascript: 'javascript',
        typescript: 'typescript',
        jsx: 'jsx',
        tsx: 'tsx',
        json: 'json',
        html: 'html',
        css: 'css',
        scss: 'scss',
        less: 'less',
        xml: 'xml',
        yaml: 'yaml',
        ini: 'ini',
        python: 'python',
        java: 'java',
        c_cpp: 'cpp',
        csharp: 'csharp',
        golang: 'go',
        rust: 'rust',
        php: 'php',
        ruby: 'ruby',
        sh: 'shell',
        powershell: 'powershell',
        sql: 'sql',
        r: 'r',
        dockerfile: 'dockerfile',
    };
    return map[aceMode] || 'plaintext';
}

const useLocalAceCodeEditorStore = create((set, get) => ({
    tabs: [],
    activeTabId: null,
    editorInstance: null,

    status: {
        path: '',
        line: 1,
        column: 1,
        tabSize: 4,
        insertSpaces: true,
        encoding: 'UTF-8',
        language: 'plaintext',
        eol: 'LF',
        version: 1,
    },

    setEditorInstance: (editor) => set({ editorInstance: editor }),

    // ----------------------------------------------------------
    // 打开文件（已有内容）
    // ----------------------------------------------------------
    openFile: (filePath, content = '') => {
        const { tabs } = get();

        const existing = tabs.find((t) => t.path === filePath);
        if (existing) {
            set({ activeTabId: existing.id });
            get()._syncStatusFromSession(existing.session, existing.path);
            return existing.id;
        }

        const name = filePath.split(/[\\/]/).pop() || filePath;
        const aceMode = extToAceMode(name);

        const session = ace.createEditSession(content);
        session.setMode(aceModeName(aceMode));

        const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const tab = {
            id,
            name,
            path: filePath,
            language: _aceModeToMonacoLang(aceMode),
            dirty: false,
            session,
            loading: false,
            originalContent: content || '',
        };

        set({ tabs: [...tabs, tab], activeTabId: id });
        get()._bindSessionEvents(tab);
        get()._syncStatusFromSession(session, filePath);
        return id;
    },

    // ----------------------------------------------------------
    // 打开文件（loading 态）
    // ----------------------------------------------------------
    openFileLoading: (filePath) => {
        const { tabs } = get();

        const existing = tabs.find((t) => t.path === filePath);
        if (existing) {
            set({ activeTabId: existing.id });
            get()._syncStatusFromSession(existing.session, existing.path);
            return existing.id;
        }

        const name = filePath.split(/[\\/]/).pop() || filePath;
        const aceMode = extToAceMode(name);

        const session = ace.createEditSession('');
        session.setMode(aceModeName(aceMode));

        const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const tab = {
            id,
            name,
            path: filePath,
            language: _aceModeToMonacoLang(aceMode),
            dirty: false,
            session,
            loading: true,
            originalContent: '',
        };

        set({ tabs: [...tabs, tab], activeTabId: id });
        get()._bindSessionEvents(tab);
        get()._syncStatusFromSession(session, filePath);
        return id;
    },

    // ----------------------------------------------------------
    // 填充内容
    // ----------------------------------------------------------
    setTabContent: (tabId, content) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;

        tab._suppressDirty = true;
        try {
            tab.session.setValue(content || '');
        } finally {
            tab._suppressDirty = false;
        }

        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId
                    ? {
                        ...t,
                        dirty: false,
                        loading: false,
                        originalContent: content || '',
                    }
                    : t
            ),
        }));
        get()._syncStatusFromSession(tab.session, tab.path);
    },

    setTabLoading: (tabId, loading) => {
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId ? { ...t, loading: !!loading } : t
            ),
        }));
    },

    // ----------------------------------------------------------
    // 关闭单个 tab
    // ----------------------------------------------------------
    closeTab: (tabId) => {
        const { tabs, activeTabId } = get();
        const tab = tabs.find((t) => t.id === tabId);
        if (!tab) return;

        if (tab._changeSub) {
            try { tab.session.off('change', tab._changeSub); } catch (e) {}
        }

        const nextTabs = tabs.filter((t) => t.id !== tabId);
        let nextActive = activeTabId;
        if (activeTabId === tabId) {
            nextActive = nextTabs.length > 0 ? nextTabs[nextTabs.length - 1].id : null;
        }

        set({ tabs: nextTabs, activeTabId: nextActive });

        const nextTab = nextTabs.find((t) => t.id === nextActive);
        if (nextTab) {
            get()._syncStatusFromSession(nextTab.session, nextTab.path);
        } else {
            set((s) => ({
                status: {
                    ...s.status,
                    path: '',
                    line: 1,
                    column: 1,
                    language: 'plaintext',
                    version: 1,
                },
            }));
        }
    },

    // ----------------------------------------------------------
    // 按路径关闭 tabs
    // ----------------------------------------------------------
    closeTabsByPaths: (paths) => {
        const arr = Array.isArray(paths) ? paths : [paths];
        if (arr.length === 0) return;

        const norm = arr.map(
            (p) => String(p).replace(/[\\/]+$/, '') || (String(p).startsWith('/') ? '/' : '')
        );

        const matches = (tabPath) => {
            const tp = String(tabPath).replace(/[\\/]+$/, '')
                || (String(tabPath).startsWith('/') ? '/' : '');

            return norm.some((p) => {
                if (p === '/' || p === '') return tp.startsWith(p);
                return tp === p || tp.startsWith(p + '/') || tp.startsWith(p + '\\');
            });
        };

        const { tabs, activeTabId } = get();
        const toClose = tabs.filter((t) => matches(t.path));
        if (toClose.length === 0) return;

        for (const tab of toClose) {
            if (tab._changeSub) {
                try { tab.session.off('change', tab._changeSub); } catch (e) {}
            }
        }

        const nextTabs = tabs.filter((t) => !matches(t.path));
        let nextActive = activeTabId;

        const activeClosed = toClose.some((t) => t.id === activeTabId);
        if (activeClosed) {
            nextActive = nextTabs.length > 0 ? nextTabs[nextTabs.length - 1].id : null;
        }

        set({ tabs: nextTabs, activeTabId: nextActive });

        const nextTab = nextTabs.find((t) => t.id === nextActive);
        if (nextTab) {
            get()._syncStatusFromSession(nextTab.session, nextTab.path);
        } else {
            set((s) => ({
                status: {
                    ...s.status,
                    path: '',
                    line: 1,
                    column: 1,
                    language: 'plaintext',
                    version: 1,
                },
            }));
        }

        console.log(`🧹 [localAceCodeEditorStore] 已关闭 ${toClose.length} 个 tab`);
    },

    // ----------------------------------------------------------
    // 关闭全部
    // ----------------------------------------------------------
    closeAllTabs: () => {
        const { tabs } = get();

        for (const tab of tabs) {
            if (tab._changeSub) {
                try { tab.session.off('change', tab._changeSub); } catch (e) {}
            }
        }

        set({
            tabs: [],
            activeTabId: null,
            status: {
                path: '',
                line: 1,
                column: 1,
                tabSize: 4,
                insertSpaces: true,
                encoding: 'UTF-8',
                language: 'plaintext',
                eol: 'LF',
                version: 1,
            },
        });

        console.log('🧹 [localAceCodeEditorStore] 已关闭所有 tab');
    },

    hasUnsavedTabs: () => get().tabs.some((t) => t.dirty),
    getUnsavedCount: () => get().tabs.filter((t) => t.dirty).length,

    setActiveTab: (tabId) => {
        set({ activeTabId: tabId });
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab) get()._syncStatusFromSession(tab.session, tab.path);
    },

    // ----------------------------------------------------------
    // 内部：写一条历史事件（本地版）
    // ----------------------------------------------------------
    _snapshotHistory: async (filePath, content, source = 'save') => {
        try {
            const res = await window.electronAPI.codeLocalfileHistoryCreate({
                filePath,
                content,
                source,
            });

            if (!res?.success) {
                console.warn('⚠️ [_snapshotHistory] 失败:', res?.error);
            } else {
                window.dispatchEvent(new CustomEvent('bioslurm-local-code-history-changed', {
                    detail: { filePath },
                }));
            }
            return res;
        } catch (e) {
            console.warn('⚠️ [_snapshotHistory] 异常:', e.message);
            return { success: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 内部：保存后写历史
    // ----------------------------------------------------------
    _snapshotAfterSave: async (tab, currentContent) => {
        try {
            const countRes = await countLocalFileHistory(tab.path);
            const existingCount = (countRes?.success && typeof countRes.count === 'number')
                ? countRes.count
                : 0;

            if (existingCount === 0) {
                await get()._snapshotHistory(
                    tab.path,
                    tab.originalContent || '',
                    'initial'
                );
            }

            await get()._snapshotHistory(tab.path, currentContent, 'save');
        } catch (e) {
            console.warn('⚠️ [_snapshotAfterSave] 异常:', e.message);
        }
    },

    // ----------------------------------------------------------
    // 保存当前 tab（本地：走 localFsWriteFile）
    // ----------------------------------------------------------
    saveTab: async (tabId) => {
        const toast = useLocalAceCodeManagerToastStore.getState();
        const tab = get().tabs.find((t) => t.id === tabId);

        if (!tab) {
            toast.pushToast(i18n.t('codeEditorStore.noOpenFile'), 'warning');
            return { ok: false };
        }
        if (tab.loading) {
            toast.pushToast(i18n.t('codeEditorStore.loadingFile'), 'info');
            return { ok: false };
        }
        if (!tab.dirty) {
            toast.pushToast(i18n.t('codeEditorStore.fileUnchanged'), 'info');
            return { ok: true, skipped: true };
        }

        const content = tab.session.getValue();

        try {
            const res = await window.electronAPI.localFsWriteFile(tab.path, content);

            if (!res || !res.success) {
                const err = res?.error || i18n.t('codeEditorStore.unknownError');
                console.error('❌ 保存失败:', err);
                toast.pushToast(i18n.t('codeEditorStore.saveFailed', { error: err }), 'error');
                return { ok: false, error: err };
            }

            get().markTabSaved(tabId);
            console.log('✅ 保存成功:', tab.path);

            await get()._snapshotAfterSave(tab, content);

            toast.pushToast(i18n.t('codeEditorStore.saved'), 'success');
            return { ok: true };
        } catch (e) {
            console.error('❌ 保存异常:', e);
            toast.pushToast(i18n.t('codeEditorStore.saveFailed', { error: e.message }), 'error');
            return { ok: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 全部保存
    // ----------------------------------------------------------
    saveAll: async () => {
        const toast = useLocalAceCodeManagerToastStore.getState();
        const dirtyTabs = get().tabs.filter((t) => t.dirty && !t.loading);

        if (dirtyTabs.length === 0) {
            toast.pushToast(i18n.t('codeEditorStore.noModifiedFiles'), 'info');
            return { ok: true, successCount: 0, failCount: 0 };
        }

        let successCount = 0;
        let failCount = 0;

        for (const tab of dirtyTabs) {
            const content = tab.session.getValue();

            try {
                const res = await window.electronAPI.localFsWriteFile(tab.path, content);

                if (!res || !res.success) {
                    console.error('❌ 保存失败:', tab.path, res?.error);
                    failCount++;
                    continue;
                }

                get().markTabSaved(tab.id);
                successCount++;
                await get()._snapshotAfterSave(tab, content);
            } catch (e) {
                console.error('❌ 保存异常:', tab.path, e);
                failCount++;
            }
        }

        if (failCount === 0 && successCount > 0) {
            toast.pushToast(i18n.t('codeEditorStore.allSaved'), 'success');
        } else if (successCount === 0 && failCount > 0) {
            toast.pushToast(i18n.t('codeEditorStore.allSaveFailed', { count: failCount }), 'error');
        } else {
            toast.pushToast(i18n.t('codeEditorStore.partialSave', { ok: successCount, failed: failCount }), 'warning');
        }

        return { ok: failCount === 0, successCount, failCount };
    },

    // ----------------------------------------------------------
    // 重新加载
    // ----------------------------------------------------------
    reloadTab: async (tabId, { force = false } = {}) => {
        const toast = useLocalAceCodeManagerToastStore.getState();
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return { ok: false };

        if (tab.dirty && !force) {
            return { needConfirm: true };
        }

        get().setTabLoading(tabId, true);

        try {
            const res = await window.electronAPI.localFsReadFile(tab.path);

            if (!res || !res.success) {
                const err = res?.error || i18n.t('codeEditorStore.unknownError');
                toast.pushToast(i18n.t('codeEditorStore.reloadFailed', { error: err }), 'error');
                get().setTabLoading(tabId, false);
                return { ok: false, error: err };
            }

            get().setTabContent(tabId, res.content || '');
            toast.pushToast(i18n.t('codeEditorStore.reloaded'), 'info');
            return { ok: true };
        } catch (e) {
            toast.pushToast(i18n.t('codeEditorStore.reloadFailed', { error: e.message }), 'error');
            get().setTabLoading(tabId, false);
            return { ok: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 从历史版本恢复（本地）
    // ----------------------------------------------------------
    restoreTabFromHistory: async (tabId, historyId) => {
        const toast = useLocalAceCodeManagerToastStore.getState();
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) {
            toast.pushToast(i18n.t('codeEditorStore.fileNotOpen'), 'error');
            return { ok: false, error: i18n.t('codeEditorStore.fileNotOpen') };
        }
        if (!historyId) {
            toast.pushToast(i18n.t('codeEditorStore.missingHistoryId'), 'error');
            return { ok: false, error: i18n.t('codeEditorStore.missingHistoryIdShort') };
        }

        // 1. 取目标历史内容
        let targetContent;
        try {
            const res = await window.electronAPI.codeLocalfileHistoryGet(historyId);
            if (!res?.success || !res.record) {
                toast.pushToast(res?.error || i18n.t('codeEditorStore.historyMissing'), 'error');
                return { ok: false, error: res?.error || i18n.t('codeEditorStore.historyMissing') };
            }
            targetContent = res.record.content;
        } catch (e) {
            toast.pushToast(i18n.t('codeEditorStore.readHistoryFailed', { error: e.message }), 'error');
            return { ok: false, error: e.message };
        }

        // 2. 判断是否需要存 pre-restore
        const currentContent = tab.session.getValue();
        let needPreRestore = true;

        try {
            const listRes = await window.electronAPI.codeLocalfileHistoryList({ filePath: tab.path });
            if (listRes?.success && Array.isArray(listRes.records) && listRes.records.length > 0) {
                const latest = listRes.records[0];
                if (latest.hash) {
                    const currentHash = await sha256Hex(currentContent);
                    if (currentHash === latest.hash) {
                        needPreRestore = false;
                    }
                }
            }
        } catch (e) {
            needPreRestore = true;
        }

        if (needPreRestore) {
            await get()._snapshotHistory(tab.path, currentContent, 'pre-restore');
        }

        // 3. 写本地文件
        try {
            const res = await window.electronAPI.localFsWriteFile(tab.path, targetContent);

            if (!res || !res.success) {
                const err = res?.error || i18n.t('codeEditorStore.unknownError');
                toast.pushToast(i18n.t('codeEditorStore.restoreFailed', { error: err }), 'error');
                return { ok: false, error: err };
            }
        } catch (e) {
            toast.pushToast(i18n.t('codeEditorStore.restoreFailed', { error: e.message }), 'error');
            return { ok: false, error: e.message };
        }

        // 4. 同步编辑器
        tab._suppressDirty = true;
        try {
            tab.session.setValue(targetContent);
        } finally {
            tab._suppressDirty = false;
        }

        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId
                    ? {
                        ...t,
                        dirty: false,
                        loading: false,
                        originalContent: targetContent,
                    }
                    : t
            ),
        }));

        get()._syncStatusFromSession(tab.session, tab.path);

        // 5. 补 restore 记录
        try {
            await get()._snapshotHistory(tab.path, targetContent, 'restore');
        } catch (e) {
            console.warn('⚠️ 恢复后补 restore 记录失败:', e.message);
        }

        toast.pushToast(i18n.t('codeEditorStore.restoredVersion'), 'success');
        return { ok: true };
    },

    markTabSaved: (tabId) => {
        set((s) => ({
            tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, dirty: false } : t)),
        }));
    },

    updateCursor: (line, column) => {
        set((s) => ({ status: { ...s.status, line, column } }));
    },

    updateStatusOptions: (options) => {
        set((s) => ({ status: { ...s.status, ...options } }));
    },

    // ----------------------------------------------------------
    // 绑定 ACE session 事件
    // ----------------------------------------------------------
    _bindSessionEvents: (tab) => {
        const handler = () => {
            const cur = get().tabs.find((t) => t.id === tab.id);
            if (!cur) return;
            if (cur._suppressDirty) return;
            if (cur.loading) return;

            if (!cur.dirty) {
                set((s) => ({
                    tabs: s.tabs.map((t) =>
                        t.id === tab.id ? { ...t, dirty: true } : t
                    ),
                }));
            }
        };
        tab.session.on('change', handler);
        tab._changeSub = handler;
    },

    // ----------------------------------------------------------
    // 同步状态栏
    //   🔥 path 从外部传入（ACE session 本身不带路径）
    // ----------------------------------------------------------
    _syncStatusFromSession: (session, path = null) => {
        if (!session) return;
        const aceMode = session.getMode().$id || '';
        const monacoLang = _aceModeToMonacoLang(
            aceMode.replace('ace/mode/', '')
        );

        set((s) => ({
            status: {
                ...s.status,
                path: path !== null ? path : s.status.path,
                tabSize: session.getTabSize() || 4,
                insertSpaces: session.getUseSoftTabs(),
                language: monacoLang,
                eol: session.getNewLineMode() === 'windows' ? 'CRLF' : 'LF',
                version: Date.now(),
            },
        }));
    },
}));

export default useLocalAceCodeEditorStore;