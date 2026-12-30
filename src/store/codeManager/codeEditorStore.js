// src/store/codeManager/codeEditorStore.js
import { create } from 'zustand';
import { monaco, extToLanguage, makeModelUri } from '../../services/monacoService';
import useCodeManagerToastStore from './codeManagerToastStore';
import { getCurrentUserUuid } from '../../services/userService';
import { countFileHistory } from '../../services/codeFileHistory';
import i18n from '../../i18n';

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
// 🔥 远端是 Linux：无换行的内容（含空文件）锁 LF
//   Monaco 的 setValue / createModel 对无换行内容会回退到
//   平台默认 EOL（Windows 上是 CRLF），这里统一纠正为 LF。
// ============================================================
function ensureLfForContentlessEol(model, content) {
    if (!model) return;
    try {
        if (!content || !/\r?\n/.test(content)) {
            model.setEOL(monaco.editor.EndOfLineSequence.LF);
        }
    } catch (e) {
        console.warn('⚠️ [codeEditorStore] setEOL(LF) 失败:', e.message);
    }
}

const useCodeEditorStore = create((set, get) => ({
    tabs: [],
    activeTabId: null,
    editorInstance: null,

    status: {
        path: '',
        line: 1,
        column: 1,
        selectedChars: 0,
        tabSize: 4,
        insertSpaces: true,
        encoding: 'UTF-8',
        language: 'plaintext',
        eol: 'LF',
        version: 1,
    },

    setEditorInstance: (editor) => set({ editorInstance: editor }),

    // ----------------------------------------------------------
    // 打开文件（已有内容，一步到位）
    // ----------------------------------------------------------
    openFile: (filePath, content = '') => {
        const { tabs } = get();

        const existing = tabs.find((t) => t.path === filePath);
        if (existing) {
            set({ activeTabId: existing.id });
            get()._syncStatusFromModel(existing.model);
            return existing.id;
        }

        const name = filePath.split('/').pop() || filePath;
        const language = extToLanguage(name);
        const uri = makeModelUri(filePath);

        let model = monaco.editor.getModel(uri);
        if (!model) {
            model = monaco.editor.createModel(content, language, uri);
            // 🔥 无换行的内容（含空文件）锁 LF
            ensureLfForContentlessEol(model, content);
        }

        const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const tab = {
            id, name, path: filePath, language,
            dirty: false, model, loading: false,
            originalContent: content || '',
        };

        set({ tabs: [...tabs, tab], activeTabId: id });
        get()._bindModelEvents(tab);
        get()._syncStatusFromModel(model);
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
            get()._syncStatusFromModel(existing.model);
            return existing.id;
        }

        const name = filePath.split('/').pop() || filePath;
        const language = extToLanguage(name);
        const uri = makeModelUri(filePath);

        let model = monaco.editor.getModel(uri);
        if (!model) {
            model = monaco.editor.createModel('', language, uri);
            // 🔥 空 model：直接锁 LF
            ensureLfForContentlessEol(model, '');
        }

        const id = `tab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const tab = {
            id, name, path: filePath, language,
            dirty: false, model,
            loading: true,
            originalContent: '',
        };

        set({ tabs: [...tabs, tab], activeTabId: id });
        get()._bindModelEvents(tab);
        get()._syncStatusFromModel(model);
        return id;
    },

    // ----------------------------------------------------------
    // 填充内容
    //   🔥 setValue 会重置 EOL 探测，这里再补一次 LF 锁定
    // ----------------------------------------------------------
    setTabContent: (tabId, content) => {
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return;

        tab._suppressDirty = true;
        try {
            tab.model.setValue(content || '');
            // 🔥 setValue 之后重锁 LF
            ensureLfForContentlessEol(tab.model, content || '');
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
        get()._syncStatusFromModel(tab.model);
    },

    setTabLoading: (tabId, loading) => {
        set((s) => ({
            tabs: s.tabs.map((t) =>
                t.id === tabId ? { ...t, loading: !!loading } : t
            ),
        }));
    },

    closeTab: (tabId) => {
        const { tabs, activeTabId } = get();
        const tab = tabs.find((t) => t.id === tabId);
        if (!tab) return;

        if (tab._contentSub) {
            try { tab._contentSub.dispose(); } catch (e) {}
        }
        try { tab.model.dispose(); } catch (e) {}

        const nextTabs = tabs.filter((t) => t.id !== tabId);
        let nextActive = activeTabId;
        if (activeTabId === tabId) {
            nextActive = nextTabs.length > 0 ? nextTabs[nextTabs.length - 1].id : null;
        }

        set({ tabs: nextTabs, activeTabId: nextActive });

        const nextTab = nextTabs.find((t) => t.id === nextActive);
        if (nextTab) {
            get()._syncStatusFromModel(nextTab.model);
        } else {
            set((s) => ({
                status: {
                    ...s.status,
                    path: '',
                    line: 1,
                    column: 1,
                    selectedChars: 0,
                    language: 'plaintext',
                    version: 1,
                },
            }));
        }
    },

    closeTabsByPaths: (paths) => {
        const arr = Array.isArray(paths) ? paths : [paths];
        if (arr.length === 0) return;

        const norm = arr.map((p) => String(p).replace(/\/+$/, '') || '/');

        const matches = (tabPath) => {
            const tp = String(tabPath).replace(/\/+$/, '') || '/';
            return norm.some((p) => {
                if (p === '/') return true;
                return tp === p || tp.startsWith(p + '/');
            });
        };

        const { tabs, activeTabId } = get();
        const toClose = tabs.filter((t) => matches(t.path));
        if (toClose.length === 0) return;

        for (const tab of toClose) {
            if (tab._contentSub) {
                try { tab._contentSub.dispose(); } catch (e) {}
            }
            try { tab.model.dispose(); } catch (e) {}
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
            get()._syncStatusFromModel(nextTab.model);
        } else {
            set((s) => ({
                status: {
                    ...s.status,
                    path: '',
                    line: 1,
                    column: 1,
                    selectedChars: 0,
                    language: 'plaintext',
                    version: 1,
                },
            }));
        }

        console.log(`🧹 [codeEditorStore] 已关闭 ${toClose.length} 个残留 tab`);
    },

    closeAllTabs: () => {
        const { tabs } = get();

        for (const tab of tabs) {
            if (tab._contentSub) {
                try { tab._contentSub.dispose(); } catch (e) {}
            }
            try { tab.model.dispose(); } catch (e) {}
        }

        set({
            tabs: [],
            activeTabId: null,
            status: {
                path: '',
                line: 1,
                column: 1,
                selectedChars: 0,
                tabSize: 4,
                insertSpaces: true,
                encoding: 'UTF-8',
                language: 'plaintext',
                eol: 'LF',
                version: 1,
            },
        });

        console.log('🧹 [codeEditorStore] 已关闭所有 tab');
    },

    hasUnsavedTabs: () => {
        return get().tabs.some((t) => t.dirty);
    },

    getUnsavedCount: () => {
        return get().tabs.filter((t) => t.dirty).length;
    },

    setActiveTab: (tabId) => {
        set({ activeTabId: tabId });
        const tab = get().tabs.find((t) => t.id === tabId);
        if (tab) get()._syncStatusFromModel(tab.model);
    },

    // ----------------------------------------------------------
    // 内部：写一条历史事件
    // ----------------------------------------------------------
    _snapshotHistory: async (filePath, content, source = 'save') => {
        try {
            const uuid = getCurrentUserUuid();
            if (!uuid) {
                console.warn('⚠️ [_snapshotHistory] 无 user uuid，跳过快照:', filePath);
                return { success: false, error: i18n.t('codeEditorStore.noUserUuid') };
            }
            const res = await window.electronAPI.codeFileHistoryCreate({
                serverUserUuid: uuid,
                filePath,
                content,
                source,
            });
            if (!res?.success) {
                console.warn('⚠️ [_snapshotHistory] 失败:', res?.error);
            } else {
                window.dispatchEvent(new CustomEvent('bioslurm-code-history-changed', {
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
    // 内部：保存后写历史（处理 initial 逻辑）
    // ----------------------------------------------------------
    _snapshotAfterSave: async (tab, currentContent) => {
        try {
            const uuid = getCurrentUserUuid();
            if (!uuid) {
                console.warn('⚠️ [_snapshotAfterSave] 无 user uuid，跳过:', tab.path);
                return;
            }

            const countRes = await countFileHistory(uuid, tab.path);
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
    // 保存当前标签
    //   🔥 v2：内容走 stdin，命令行只保留 base64 解码
    // ----------------------------------------------------------
    saveTab: async (tabId) => {
        const toast = useCodeManagerToastStore.getState();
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

        const content = tab.model.getValue();
        const b64 = btoa(unescape(encodeURIComponent(content)));

        // 🔥 命令极短：只做 base64 解码 + 重定向
        //    内容通过 stdin 发送，不再拼进命令行
        const cmd = `base64 -d > "${tab.path}"`;

        try {
            const res = await window.electronAPI.sshExec(cmd, b64);
            const exitCode = typeof res.code === 'number' ? res.code : 0;
            const stderrText = (res.stderr || '').trim();

            if (exitCode !== 0) {
                console.error('❌ 保存失败:', stderrText);
                toast.pushToast(i18n.t('codeEditorStore.saveFailedExit', { error: stderrText || i18n.t('codeEditorStore.exitCode', { code: exitCode }) }), 'error');
                return { ok: false, error: stderrText || i18n.t('codeEditorStore.exitCode', { code: exitCode }) };
            }

            if (stderrText) {
                console.log('ℹ️ [saveTab] stderr 有噪音但退出码 0，忽略:', stderrText.slice(0, 100));
            }

            get().markTabSaved(tabId);
            console.log('✅ 保存成功:', tab.path, `(${content.length} 字符)`);

            // 写历史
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
    //   🔥 v2：走 stdin
    // ----------------------------------------------------------
    saveAll: async () => {
        const toast = useCodeManagerToastStore.getState();
        const dirtyTabs = get().tabs.filter((t) => t.dirty && !t.loading);

        if (dirtyTabs.length === 0) {
            toast.pushToast(i18n.t('codeEditorStore.noModifiedFiles'), 'info');
            return { ok: true, successCount: 0, failCount: 0 };
        }

        let successCount = 0;
        let failCount = 0;

        for (const tab of dirtyTabs) {
            const content = tab.model.getValue();
            const b64 = btoa(unescape(encodeURIComponent(content)));
            const cmd = `base64 -d > "${tab.path}"`;

            try {
                const res = await window.electronAPI.sshExec(cmd, b64);
                const exitCode = typeof res.code === 'number' ? res.code : 0;
                const stderrText = (res.stderr || '').trim();

                if (exitCode !== 0) {
                    console.error('❌ 保存失败:', tab.path, stderrText);
                    failCount++;
                    continue;
                }

                if (stderrText) {
                    console.log('ℹ️ [saveAll] stderr 有噪音但退出码 0，忽略:', stderrText.slice(0, 100));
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

        return {
            ok: failCount === 0,
            successCount,
            failCount,
        };
    },

    reloadTab: async (tabId, { force = false } = {}) => {
        const toast = useCodeManagerToastStore.getState();
        const tab = get().tabs.find((t) => t.id === tabId);
        if (!tab) return { ok: false };

        if (tab.dirty && !force) {
            return { needConfirm: true };
        }

        get().setTabLoading(tabId, true);

        try {
            const res = await window.electronAPI.sshExec(`cat "${tab.path}"`);
            const exitCode = typeof res.code === 'number' ? res.code : 0;

            if (exitCode !== 0) {
                const err = (res.stderr || '').trim() || i18n.t('codeEditorStore.unknownError');
                toast.pushToast(i18n.t('codeEditorStore.reloadFailed', { error: err }), 'error');
                get().setTabLoading(tabId, false);
                return { ok: false, error: err };
            }

            get().setTabContent(tabId, res.stdout || '');
            toast.pushToast(i18n.t('codeEditorStore.reloaded'), 'info');
            return { ok: true };
        } catch (e) {
            toast.pushToast(i18n.t('codeEditorStore.reloadFailed', { error: e.message }), 'error');
            get().setTabLoading(tabId, false);
            return { ok: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 从历史版本恢复
    //   🔥 v2：写远端走 stdin
    // ----------------------------------------------------------
    restoreTabFromHistory: async (tabId, historyId) => {
        const toast = useCodeManagerToastStore.getState();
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
            const res = await window.electronAPI.codeFileHistoryGet(historyId);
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
        const currentContent = tab.model.getValue();
        let needPreRestore = true;

        try {
            const uuid = getCurrentUserUuid();
            if (uuid) {
                const listRes = await window.electronAPI.codeFileHistoryList({
                    serverUserUuid: uuid,
                    filePath: tab.path,
                });
                if (
                    listRes?.success &&
                    Array.isArray(listRes.records) &&
                    listRes.records.length > 0
                ) {
                    const latest = listRes.records[0];
                    const latestHash = latest.hash || '';

                    if (latestHash) {
                        const currentHash = await sha256Hex(currentContent);
                        if (currentHash === latestHash) {
                            needPreRestore = false;
                            console.log(
                                'ℹ️ [restoreTabFromHistory] 当前内容与最近历史一致，跳过 pre-restore'
                            );
                        }
                    }
                }
            }
        } catch (e) {
            console.warn(
                '⚠️ [restoreTabFromHistory] 判断 pre-restore 失败，默认存一条:',
                e.message
            );
            needPreRestore = true;
        }

        // 3. 需要则存 pre-restore
        if (needPreRestore) {
            await get()._snapshotHistory(tab.path, currentContent, 'pre-restore');
        }

        // 4. 写远端 —— 🔥 走 stdin
        const b64 = btoa(unescape(encodeURIComponent(targetContent)));
        const cmd = `base64 -d > "${tab.path}"`;

        try {
            const res = await window.electronAPI.sshExec(cmd, b64);
            const exitCode = typeof res.code === 'number' ? res.code : 0;
            const stderrText = (res.stderr || '').trim();

            if (exitCode !== 0) {
                toast.pushToast(
                    `恢复失败: ${stderrText || '退出码 ' + exitCode}`,
                    'error'
                );
                return { ok: false, error: stderrText || i18n.t('codeEditorStore.exitCode', { code: exitCode }) };
            }

            if (stderrText) {
                console.log(
                    'ℹ️ [restoreTabFromHistory] stderr 有噪音但退出码 0，忽略:',
                    stderrText.slice(0, 100)
                );
            }
        } catch (e) {
            toast.pushToast(i18n.t('codeEditorStore.restoreFailed', { error: e.message }), 'error');
            return { ok: false, error: e.message };
        }

        // 5. 同步编辑器
        tab._suppressDirty = true;
        try {
            tab.model.setValue(targetContent);
            ensureLfForContentlessEol(tab.model, targetContent);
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

        get()._syncStatusFromModel(tab.model);

        // 6. 补一条 restore 记录
        try {
            await get()._snapshotHistory(tab.path, targetContent, 'restore');
        } catch (e) {
            console.warn(
                '⚠️ [restoreTabFromHistory] 恢复后补 restore 记录失败:',
                e.message
            );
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

    updateSelectedChars: (count) => {
        const next = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
        set((s) => (s.status.selectedChars === next
            ? {}
            : { status: { ...s.status, selectedChars: next } }));
    },

    updateStatusOptions: (options) => {
        set((s) => ({ status: { ...s.status, ...options } }));
    },

    _bindModelEvents: (tab) => {
        const model = tab.model;
        const sub = model.onDidChangeContent(() => {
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
        });
        tab._contentSub = sub;
    },

    _syncStatusFromModel: (model) => {
        if (!model) return;
        const options = model.getOptions();
        set((s) => ({
            status: {
                ...s.status,
                path: model.uri.path,
                tabSize: options.tabSize || 4,
                insertSpaces: !!options.insertSpaces,
                language: model.getLanguageId(),
                eol: model.getEOL() === '\r\n' ? 'CRLF' : 'LF',
                version: model.getVersionId(),
                selectedChars: 0,
            },
        }));
    },
}));

export default useCodeEditorStore;
