// src/components/Navigate/LocalCodeManager/LocalCodeManager.jsx
import { useEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import LocalCodeManagerToolbar from './Toolbar';
import LocalFileTreePanel from './FileTree';
import {
    LocalCodeEditorTab,
    LocalMonacoEditorPane,
    LocalCodeEditorStatusBar,
} from './Editor';
import LocalCodeFileHistoryPanel from './Editor/LocalCodeFileHistoryPanel';
import LocalCodeDiffDialog from './Editor/LocalCodeDiffDialog';
import LocalCodeEditorToast from './common/LocalCodeEditorToast';
import ShortcutsDialog from './Toolbar/SettingsPanel/ShortcutsDialog';

import useLocalFileTreeStore, {
    getPersistedRoot,
    clearPersistedRoot,
} from '../../../store/localCodeManager/localFileTreeStore';
import useLocalCodeEditorStore from '../../../store/localCodeManager/localCodeEditorStore';
import useLocalCodeManagerThemeStore from '../../../store/localCodeManager/localCodeManagerThemeStore';
import { getLocalFileHistoryContent } from '../../../services/localCodeFileHistory';

// 🔥 本编辑器唯一 ID
const EDITOR_ID = 'monaco-local';

const TREE_DEFAULT_WIDTH = 256;
const TREE_MIN_WIDTH = 140;
const TREE_MAX_WIDTH = 640;

const DIVIDER_HIT_EXTEND = 4;

function LocalCodeManager({
    visible,
    active,
    onMinimize,
    onClose,
}) {
    const { t } = useTranslation();
    const initRoot = useLocalFileTreeStore((s) => s.initRoot);
    const reset = useLocalFileTreeStore((s) => s.reset);

    const pendingDelete = useLocalFileTreeStore((s) => s.pendingDelete);
    const cancelDelete = useLocalFileTreeStore((s) => s.cancelDelete);
    const confirmDelete = useLocalFileTreeStore((s) => s.confirmDelete);

    const tabs = useLocalCodeEditorStore((s) => s.tabs);
    const activeTabId = useLocalCodeEditorStore((s) => s.activeTabId);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const hasFile = !!activeTab;

    const hasInitializedRef = useRef(false);

    const uiTheme = useLocalCodeManagerThemeStore((s) => s.uiTheme);
    const getThemeVars = useLocalCodeManagerThemeStore((s) => s.getThemeVars);
    const themeVars = getThemeVars();

    const [shortcutsOpen, setShortcutsOpen] = useState(false);

    const [historyOpen, setHistoryOpen] = useState(false);
    const [diffOpen, setDiffOpen] = useState(false);
    const [diffRecord, setDiffRecord] = useState(null);

    const [pendingClose, setPendingClose] = useState(false);
    const [savingOnClose, setSavingOnClose] = useState(false);

    const [isTreeCollapsed, setIsTreeCollapsed] = useState(false);
    const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_WIDTH);

    const [isDividerHovered, setIsDividerHovered] = useState(false);
    const [isDividerDragging, setIsDividerDragging] = useState(false);

    const isResizingRef = useRef(false);
    const resizeStartRef = useRef({ mouseX: 0, startWidth: TREE_DEFAULT_WIDTH });

    const resetRef = useRef(reset);
    useEffect(() => {
        resetRef.current = reset;
    }, [reset]);

    useEffect(() => {
        return () => {
            try {
                useLocalCodeEditorStore.getState().closeAllTabs();
            } catch (e) {
                console.warn('⚠️ [LocalCodeManager] closeAllTabs 失败:', e);
            }
            try {
                resetRef.current?.();
            } catch (e) {
                console.warn('⚠️ [LocalCodeManager] reset 失败:', e);
            }
        };
    }, []);

    const handleDividerMouseDown = useCallback((e) => {
        if (e.button !== 0) return;
        if (e.target.closest && e.target.closest('button')) return;

        e.preventDefault();
        e.stopPropagation();

        isResizingRef.current = true;
        setIsDividerDragging(true);
        resizeStartRef.current = {
            mouseX: e.clientX,
            startWidth: treeWidth,
        };

        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    }, [treeWidth]);

    useEffect(() => {
        const handleMouseMove = (e) => {
            if (!isResizingRef.current) return;

            const dx = e.clientX - resizeStartRef.current.mouseX;
            let next = resizeStartRef.current.startWidth + dx;

            if (next < TREE_MIN_WIDTH) next = TREE_MIN_WIDTH;
            if (next > TREE_MAX_WIDTH) next = TREE_MAX_WIDTH;

            setTreeWidth(next);
        };

        const handleMouseUp = () => {
            if (!isResizingRef.current) return;
            isResizingRef.current = false;
            setIsDividerDragging(false);

            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, []);

    const collapsedDragArmedRef = useRef(false);

    const handleTreeMouseDown = useCallback((e) => {
        if (e.button !== 0) return;
        if (!isTreeCollapsed) return;

        e.preventDefault();
        e.stopPropagation();

        collapsedDragArmedRef.current = true;
        document.body.style.cursor = 'col-resize';
    }, [isTreeCollapsed]);

    useEffect(() => {
        const handleMouseUp = () => {
            if (!collapsedDragArmedRef.current) return;
            collapsedDragArmedRef.current = false;

            document.body.style.cursor = '';

            setIsTreeCollapsed(false);
        };

        document.addEventListener('mouseup', handleMouseUp);
        return () => document.removeEventListener('mouseup', handleMouseUp);
    }, []);

    const toggleTreeCollapse = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsTreeCollapsed((v) => !v);
    }, []);

    // ============================================================
    // 🔥 Ctrl+Q 快捷键弹窗（owner + 焦点双重判断）
    // ============================================================
    useEffect(() => {
        const onKeyDown = (e) => {
            const isMod = e.ctrlKey || e.metaKey;
            if (!isMod || e.shiftKey || e.altKey) return;
            if (e.code !== 'KeyQ') return;

            const owner = document.body.dataset.shortcutsOwner;
            if (owner && owner !== EDITOR_ID) return;

            const rootEl = rootRef.current;
            const activeEl = document.activeElement;
            if (!owner && (!rootEl || !activeEl || !rootEl.contains(activeEl))) return;

            e.preventDefault();
            e.stopPropagation();
            setShortcutsOpen((v) => !v);
        };

        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, []);

    useEffect(() => {
        if (shortcutsOpen) {
            document.body.dataset.shortcutsOpen = 'true';
            document.body.dataset.shortcutsOwner = EDITOR_ID;
        } else if (document.body.dataset.shortcutsOwner === EDITOR_ID) {
            delete document.body.dataset.shortcutsOpen;
            delete document.body.dataset.shortcutsOwner;
        }
        return () => {
            if (document.body.dataset.shortcutsOwner === EDITOR_ID) {
                delete document.body.dataset.shortcutsOpen;
                delete document.body.dataset.shortcutsOwner;
            }
        };
    }, [shortcutsOpen]);

    // ============================================================
    // 初始化本地文件树
    // ============================================================
    useEffect(() => {
        if (!visible) return;
        if (hasInitializedRef.current) return;

        const currentRoot = useLocalFileTreeStore.getState().rootPath;
        if (currentRoot) {
            hasInitializedRef.current = true;
            return;
        }

        hasInitializedRef.current = true;

        let cancelled = false;

        (async () => {
            const persistedRoot = getPersistedRoot();

            if (persistedRoot) {
                let exists = false;
                try {
                    const stat = await window.electronAPI.localFsStat(persistedRoot);
                    exists = !!stat?.success;
                } catch (_) {
                    exists = false;
                }
                if (!exists) {
                    // 旧路径已不存在：静默清掉，直接走默认目录，避免无意义的报错
                    clearPersistedRoot();
                } else {
                    try {
                        await initRoot(persistedRoot);
                        if (!cancelled) return;
                    } catch (e) {
                        console.warn(
                            '⚠️ [LocalCodeManager] 持久化路径失效，回退默认:',
                            persistedRoot,
                            e.message
                        );
                        clearPersistedRoot();
                    }
                }
            }

            if (cancelled) return;

            try {
                const res = await window.electronAPI.localFsDrivesAndShortcuts();
                if (cancelled) return;

                const shortcuts = res?.shortcuts || [];
                const desktop = shortcuts.find((s) => s.key === 'desktop')?.path;
                const home = shortcuts.find((s) => s.key === 'home')?.path;
                const target = desktop || home;

                if (!target) {
                    console.warn('⚠️ [LocalCodeManager] 未找到桌面/家目录，跳过初始化');
                    return;
                }

                const nowRoot = useLocalFileTreeStore.getState().rootPath;
                if (nowRoot) return;

                console.log('🌳 [LocalCodeManager] 默认根路径:', target);
                await initRoot(target);
            } catch (e) {
                console.error('❌ [LocalCodeManager] 初始化失败:', e);
            }
        })();

        return () => { cancelled = true; };
    }, [visible, initRoot]);

    const handleOpenHistory = useCallback(() => {
        if (!activeTab) return;
        setHistoryOpen(true);
    }, [activeTab]);

    const handleCloseHistory = useCallback(() => {
        setHistoryOpen(false);
    }, []);

    const handleOpenDiff = useCallback(async (record) => {
        if (!record?.id) return;

        try {
            const res = await getLocalFileHistoryContent(record.id);
            if (!res.success || !res.record) {
                return;
            }
            setDiffRecord(res.record);
            setDiffOpen(true);
        } catch (e) {
            console.error('❌ [LocalCodeManager] 打开对比失败:', e);
        }
    }, []);

    const handleCloseDiff = useCallback(() => {
        setDiffOpen(false);
        setDiffRecord(null);
    }, []);

    const handleRestoreFromDiff = useCallback(async () => {
        const rec = diffRecord;
        handleCloseDiff();
        if (!rec?.id) return;

        const { activeTabId, restoreTabFromHistory } = useLocalCodeEditorStore.getState();
        if (!activeTabId) return;
        await restoreTabFromHistory(activeTabId, rec.id);
    }, [diffRecord, handleCloseDiff]);

    const handleRestoreFromHistory = useCallback(async (record) => {
        if (!record?.id) return;
        const { activeTabId, restoreTabFromHistory } = useLocalCodeEditorStore.getState();
        if (!activeTabId) return;
        await restoreTabFromHistory(activeTabId, record.id);
    }, []);

    const runEditorAction = useCallback((actionId) => {
        const { editorInstance, tabs, activeTabId } = useLocalCodeEditorStore.getState();

        if (!activeTabId) return;
        const tab = tabs.find((t) => t.id === activeTabId);
        if (!tab) return;

        if (!editorInstance) {
            console.warn('⚠️ [LocalCodeManager] editorInstance 不存在');
            return;
        }

        if (editorInstance.getModel() !== tab.model) {
            editorInstance.setModel(tab.model);
        }

        editorInstance.focus();

        const action = editorInstance.getAction(actionId);
        if (action) {
            action.run().catch((e) => {
                console.warn(`⚠️ [LocalCodeManager] action ${actionId} 执行失败:`, e);
            });
        } else {
            console.warn(`⚠️ [LocalCodeManager] 未找到 action: ${actionId}`);
        }
    }, []);

    const handleFind = useCallback(() => runEditorAction('actions.find'), [runEditorAction]);
    const handleReplace = useCallback(() => runEditorAction('editor.action.startFindReplaceAction'), [runEditorAction]);
    const handleGotoLine = useCallback(() => runEditorAction('editor.action.gotoLine'), [runEditorAction]);

    const handleSave = useCallback(() => {
        const { activeTabId, saveTab } = useLocalCodeEditorStore.getState();
        if (activeTabId) saveTab(activeTabId);
    }, []);

    const handleSaveAll = useCallback(() => {
        useLocalCodeEditorStore.getState().saveAll();
    }, []);

    const [pendingReloadTabId, setPendingReloadTabId] = useState(null);

    const handleReload = useCallback(() => {
        const { activeTabId, tabs, reloadTab } = useLocalCodeEditorStore.getState();
        if (!activeTabId) return;

        const tab = tabs.find((t) => t.id === activeTabId);
        if (!tab) return;

        if (tab.dirty) {
            setPendingReloadTabId(activeTabId);
            return;
        }

        reloadTab(activeTabId);
    }, []);

    const handleConfirmReload = useCallback(() => {
        const tabId = pendingReloadTabId;
        setPendingReloadTabId(null);
        if (!tabId) return;
        useLocalCodeEditorStore.getState().reloadTab(tabId, { force: true });
    }, [pendingReloadTabId]);

    const handleCancelReload = useCallback(() => {
        setPendingReloadTabId(null);
    }, []);

    const handleWindowCloseRequest = useCallback(() => {
        const editorStore = useLocalCodeEditorStore.getState();
        const dirtyCount = editorStore.getUnsavedCount();

        if (dirtyCount > 0) {
            setPendingClose(true);
            return;
        }

        onClose?.();
    }, [onClose]);

    const handleSaveAndClose = useCallback(async () => {
        setSavingOnClose(true);

        const editorStore = useLocalCodeEditorStore.getState();
        const result = await editorStore.saveAll();

        setSavingOnClose(false);

        if (!result.ok) {
            console.warn('⚠️ [LocalCodeManager] 保存并关闭：有文件保存失败，已取消关闭');
            return;
        }

        setPendingClose(false);
        onClose?.();
    }, [onClose]);

    const handleDiscardAndClose = useCallback(() => {
        setPendingClose(false);
        onClose?.();
    }, [onClose]);

    const handleCancelClose = useCallback(() => {
        setPendingClose(false);
    }, []);

    const pendingNames = pendingDelete?.names || [];
    const pendingCount = pendingDelete?.ids?.length || 0;
    const pendingDisplay = pendingNames.length > 3
        ? t('localCodeManager.pendingWithNames', { names: pendingNames.slice(0, 3).join(t('localCodeManager.listSeparator')), count: pendingCount })
        : (pendingNames.join(t('localCodeManager.listSeparator')) || t('localCodeManager.pendingCount', { count: pendingCount }));

    const dirtyCount = tabs.filter((t) => t.dirty).length;

    const rootRef = useRef(null);

    const dividerActive = isDividerHovered || isDividerDragging;

    return (
        <div
            ref={rootRef}
            className="flex-1 flex flex-col overflow-hidden h-full bg-[#1e1e1e] relative"
            style={{ contain: 'layout style', ...themeVars }}
            data-cm-ui-theme={uiTheme}
            data-local-code-manager-root="true"
        >
            <LocalCodeManagerToolbar
                tabsCount={tabs.length}
                hasFile={hasFile}
                onSave={handleSave}
                onSaveAll={handleSaveAll}
                onReload={handleReload}
                onFind={handleFind}
                onReplace={handleReplace}
                onGotoLine={handleGotoLine}
                onOpenShortcuts={() => setShortcutsOpen(true)}
                onMinimize={onMinimize}
                onClose={handleWindowCloseRequest}
            />

            <div
                className="flex-1 flex overflow-hidden min-h-0"
                onDoubleClick={(e) => e.stopPropagation()}
            >
                {!isTreeCollapsed && (
                    <div
                        className="flex-shrink-0 overflow-hidden"
                        style={{ width: `${treeWidth}px` }}
                    >
                        <LocalFileTreePanel />
                    </div>
                )}

                <div
                    className="relative w-1 flex-shrink-0"
                    style={{ backgroundColor: 'transparent' }}
                >
                    <div
                        className="absolute inset-0 pointer-events-none transition-colors"
                        style={{
                            backgroundColor: isTreeCollapsed
                                ? 'var(--cm-border)'
                                : (dividerActive
                                    ? 'var(--cm-accent)'
                                    : 'var(--cm-border)'),
                        }}
                    />

                    <div
                        className="absolute top-0 bottom-0"
                        style={{
                            left: `-${DIVIDER_HIT_EXTEND}px`,
                            right: `-${DIVIDER_HIT_EXTEND}px`,
                            cursor: isTreeCollapsed
                                ? 'col-resize'
                                : (isDividerHovered || isDividerDragging ? 'col-resize' : 'default'),
                            zIndex: 5,
                        }}
                        onMouseDown={isTreeCollapsed ? handleTreeMouseDown : handleDividerMouseDown}
                        onMouseEnter={() => {
                            if (!isTreeCollapsed) setIsDividerHovered(true);
                        }}
                        onMouseLeave={() => {
                            setIsDividerHovered(false);
                        }}
                    >
                        {!isTreeCollapsed && dividerActive && (
                            <div
                                className="absolute inset-0 pointer-events-none"
                                style={{
                                    backgroundColor: 'var(--cm-accent)',
                                    opacity: isDividerDragging ? 0.15 : 0.08,
                                    transition: 'opacity 0.1s ease',
                                }}
                            />
                        )}
                    </div>

                    <button
                        onClick={toggleTreeCollapse}
                        onMouseDown={(e) => {
                            e.stopPropagation();
                            setIsDividerHovered(false);
                        }}
                        onMouseEnter={() => setIsDividerHovered(false)}
                        className="absolute top-1/2 -translate-y-1/2
                                   left-0
                                   w-3 h-8 flex items-center justify-center
                                   rounded-r cursor-pointer
                                   bg-[var(--cm-border)]
                                   text-[var(--cm-toolbar-btn-text)]
                                   hover:bg-[var(--cm-accent)]
                                   hover:text-white
                                   transition-colors"
                        style={{
                            boxShadow: '0 0 0 1px rgba(0,0,0,0.1)',
                            zIndex: 10,
                        }}
                        title={isTreeCollapsed ? t('localCodeManager.expandLeft') : t('localCodeManager.collapseLeft')}
                    >
                        <svg
                            viewBox="0 0 10 16"
                            className="w-2.5 h-4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        >
                            {isTreeCollapsed ? (
                                <polyline points="3 3 7 8 3 13" />
                            ) : (
                                <polyline points="7 3 3 8 7 13" />
                            )}
                        </svg>
                    </button>
                </div>

                <div className="flex-1 flex flex-col overflow-hidden min-w-0">
                    <LocalCodeEditorTab />
                    {hasFile ? (
                        <LocalMonacoEditorPane />
                    ) : (
                        <div className="flex-1 flex items-center justify-center bg-[var(--cm-tab-bg-active)] text-[var(--cm-toolbar-text-dim)] text-sm select-none">
                            {t('localCodeManager.noFileOpen')}
                        </div>
                    )}
                    <LocalCodeEditorStatusBar onOpenHistory={handleOpenHistory} />
                </div>
            </div>

            <LocalCodeEditorToast />

            {historyOpen && activeTab && (
                <LocalCodeFileHistoryPanel
                    file={{
                        name: activeTab.name,
                        path: activeTab.path,
                    }}
                    rootRef={rootRef}
                    onClose={handleCloseHistory}
                    onOpenDiff={handleOpenDiff}
                    onRestore={handleRestoreFromHistory}
                />
            )}

            {diffOpen && diffRecord && activeTab && (
                <LocalCodeDiffDialog
                    file={{
                        name: activeTab.name,
                        path: activeTab.path,
                    }}
                    historyRecord={diffRecord}
                    currentContent={activeTab.model?.getValue?.() || ''}
                    rootRef={rootRef}
                    onClose={handleCloseDiff}
                    onRestore={handleRestoreFromDiff}
                />
            )}

            {pendingReloadTabId && (
                <div
                    className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10000]"
                    onClick={(e) => {
                        if (e.target === e.currentTarget) handleCancelReload();
                    }}
                >
                    <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg shadow-2xl w-[360px] p-5">
                        <div className="text-sm text-gray-200 mb-4 leading-relaxed">
                            {t('localCodeManager.unsavedReload')}
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={handleCancelReload}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 transition-colors"
                            >
                                {t('localCodeManager.cancel')}
                            </button>
                            <button
                                onClick={handleConfirmReload}
                                className="px-3 py-1.5 text-xs rounded bg-[#4a90d9] hover:bg-[#3a7bc8] text-white transition-colors"
                            >
                                {t('localCodeManager.confirmRefresh')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {pendingDelete && (
                <div
                    className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10000]"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        if (e.target === e.currentTarget) cancelDelete();
                    }}
                >
                    <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg shadow-2xl w-[360px] p-5">
                        <div className="text-sm text-gray-200 mb-3 leading-relaxed">
                            {t('localCodeManager.deleteConfirmStart')} <span className="text-[#6ab0ff]">{pendingDisplay}</span>{t('localCodeManager.deleteConfirmEnd')}
                        </div>
                        <div className="text-xs text-red-400 mb-4">
                            {t('localCodeManager.deleteIrreversible')}
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={cancelDelete}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 transition-colors"
                            >
                                {t('localCodeManager.cancel')}
                            </button>
                            <button
                                onClick={confirmDelete}
                                className="px-3 py-1.5 text-xs rounded bg-red-600 hover:bg-red-700 text-white transition-colors"
                            >
                                {t('localCodeManager.confirmDelete')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {pendingClose && (
                <div
                    className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10001]"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                        if (e.target === e.currentTarget && !savingOnClose) {
                            handleCancelClose();
                        }
                    }}
                >
                    <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg shadow-2xl w-[400px] p-5">
                        <div className="text-sm text-gray-200 mb-2 leading-relaxed font-medium">
                            {t('localCodeManager.unsavedFilesTitle')}
                        </div>
                        <div className="text-xs text-gray-400 mb-5 leading-relaxed">
                            {t('localCodeManager.closeWarningBefore')}
                            <span className="text-[#6ab0ff] mx-1 font-medium">
                                {dirtyCount}
                            </span>
                            {t('localCodeManager.closeWarningAfter')}
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={handleCancelClose}
                                disabled={savingOnClose}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                           text-gray-300 transition-colors disabled:opacity-50"
                            >
                                {t('localCodeManager.cancel')}
                            </button>
                            <button
                                onClick={handleDiscardAndClose}
                                disabled={savingOnClose}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                           text-red-400 hover:text-red-300 transition-colors disabled:opacity-50"
                            >
                                {t('localCodeManager.dontSave')}
                            </button>
                            <button
                                onClick={handleSaveAndClose}
                                disabled={savingOnClose}
                                className="px-3 py-1.5 text-xs rounded bg-[#4a90d9] hover:bg-[#3a7bc8]
                                           text-white transition-colors disabled:opacity-50"
                            >
                                {savingOnClose ? t('localCodeManager.saving') : t('localCodeManager.saveAndClose')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {shortcutsOpen && (
                <ShortcutsDialog
                    editorId={EDITOR_ID}
                    onClose={() => setShortcutsOpen(false)}
                />
            )}
        </div>
    );
}

export default LocalCodeManager;