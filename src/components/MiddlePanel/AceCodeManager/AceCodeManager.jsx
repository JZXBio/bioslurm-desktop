// src/components/MiddlePanel/AceCodeManager/AceCodeManager.jsx
import { useEffect, useRef, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useWindowPath, useWindowInfo } from '../../../store/windowPathStore';
import AceCodeManagerToolbar from './Toolbar';
import AceFileTreePanel from './FileTree';
import {
    AceCodeEditorTab,
    AceEditorPane,
    AceCodeEditorStatusBar,
} from './Editor';
import AceCodeFileHistoryPanel from './Editor/AceCodeFileHistoryPanel';
import AceCodeDiffDialog from './Editor/AceCodeDiffDialog';
import AceCodeEditorToast from './common/AceCodeEditorToast';
import ShortcutsDialog from './Toolbar/SettingsPanel/ShortcutsDialog';
import useAceFileTreeStore from '../../../store/aceCodeManager/aceFileTreeStore';
import useAceCodeEditorStore from '../../../store/aceCodeManager/aceCodeEditorStore';
import useAceCodeManagerThemeStore from '../../../store/aceCodeManager/aceCodeManagerThemeStore';
import { getFileHistoryContent } from '../../../services/codeFileHistory';

const DRAG_THRESHOLD = 5;

// 🔥 本编辑器唯一 ID
const EDITOR_ID = 'ace-remote';

const TREE_DEFAULT_WIDTH = 256;
const TREE_MIN_WIDTH = 140;
const TREE_MAX_WIDTH = 640;

const DIVIDER_HIT_EXTEND = 4;

function AceCodeManager({
    sshConnected,
    onDisconnect,
    onWindowDragStart,
    onWindowMinimize,
    onWindowMaximize,
    onWindowClose,
    onWindowDoubleClick,
    onWindowClick,
    isWindowActive,
    isWindowMaximized,
    windowId,
}) {
    const { t } = useTranslation();

    const initRoot = useAceFileTreeStore((s) => s.initRoot);
    const reset = useAceFileTreeStore((s) => s.reset);

    const pendingDelete = useAceFileTreeStore((s) => s.pendingDelete);
    const cancelDelete = useAceFileTreeStore((s) => s.cancelDelete);
    const confirmDelete = useAceFileTreeStore((s) => s.confirmDelete);

    const tabs = useAceCodeEditorStore((s) => s.tabs);
    const activeTabId = useAceCodeEditorStore((s) => s.activeTabId);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const hasFile = !!activeTab;

    useWindowPath(windowId, activeTab?.path || '');
    useWindowInfo(windowId, tabs.length, activeTab?.name || '', activeTab?.path || '');

    const hasInitializedRef = useRef(false);

    const uiTheme = useAceCodeManagerThemeStore((s) => s.uiTheme);
    const getThemeVars = useAceCodeManagerThemeStore((s) => s.getThemeVars);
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
    // 初始化文件树
    // ============================================================
    useEffect(() => {
        console.log('🚀 [AceCodeManager] 初始化 effect 触发');
        console.log('   sshConnected =', sshConnected);
        console.log('   hasInitializedRef.current =', hasInitializedRef.current);

        if (!sshConnected) {
            console.log('⛔ [AceCodeManager] sshConnected = false，跳过初始化');
            return;
        }
        if (hasInitializedRef.current) {
            console.log('⛔ [AceCodeManager] 已经初始化过，跳过');
            return;
        }

        const currentRoot = useAceFileTreeStore.getState().rootPath;
        console.log('📂 [AceCodeManager] 当前 rootPath =', JSON.stringify(currentRoot));

        if (currentRoot) {
            hasInitializedRef.current = true;
            console.log('✅ [AceCodeManager] 已有 rootPath，跳过 initRoot');
            return;
        }

        hasInitializedRef.current = true;
        let cancelled = false;

        (async () => {
            try {
                console.log('🔍 [AceCodeManager] 调用 sshExec("echo $HOME")...');
                const res = await window.electronAPI.sshExec('echo $HOME');
                console.log('🔍 [AceCodeManager] sshExec 返回:', res);

                if (cancelled) {
                    console.log('⛔ [AceCodeManager] 已取消');
                    return;
                }

                const home = res?.stdout?.trim() || '/';
                console.log('🏠 [AceCodeManager] home =', JSON.stringify(home));

                const nowRoot = useAceFileTreeStore.getState().rootPath;
                if (nowRoot) {
                    console.log('✅ [AceCodeManager] initRoot 前已有 rootPath，跳过');
                    return;
                }

                console.log('🚀 [AceCodeManager] 调用 initRoot(', home, ')');
                await initRoot(home);
                console.log('✅ [AceCodeManager] initRoot 完成');
                console.log('   rootPath =', useAceFileTreeStore.getState().rootPath);
                console.log('   treeData.length =', useAceFileTreeStore.getState().treeData.length);
                console.log('   loading =', useAceFileTreeStore.getState().loading);
            } catch (e) {
                console.error('❌ [AceCodeManager] 初始化失败:', e);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [sshConnected, initRoot]);

    useEffect(() => {
        if (!sshConnected) {
            hasInitializedRef.current = false;
            reset();
        }
    }, [sshConnected, reset]);

    const isDraggingWindowRef = useRef(false);
    const mouseDownPosRef = useRef({ x: 0, y: 0 });

    const handleTitleMouseDown = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('select') ||
            e.target.closest('textarea') ||
            e.target.closest('a') ||
            e.target.closest('.no-drag')) {
            return;
        }

        if (onWindowClick) onWindowClick();

        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
        isDraggingWindowRef.current = false;

        const handleGlobalMouseMove = (moveEvent) => {
            const dx = moveEvent.clientX - mouseDownPosRef.current.x;
            const dy = moveEvent.clientY - mouseDownPosRef.current.y;

            if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
                if (!isDraggingWindowRef.current && onWindowDragStart) {
                    isDraggingWindowRef.current = true;
                    onWindowDragStart(e);
                }
            }
        };

        const handleGlobalMouseUp = () => {
            isDraggingWindowRef.current = false;
            document.removeEventListener('mousemove', handleGlobalMouseMove);
            document.removeEventListener('mouseup', handleGlobalMouseUp);
        };

        document.addEventListener('mousemove', handleGlobalMouseMove);
        document.addEventListener('mouseup', handleGlobalMouseUp);
    }, [onWindowDragStart, onWindowClick]);

    const handleTitleDoubleClick = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('select') ||
            e.target.closest('textarea') ||
            e.target.closest('a') ||
            e.target.closest('.no-drag')) {
            return;
        }
        e.stopPropagation();
        if (onWindowMaximize) onWindowMaximize();
    }, [onWindowMaximize]);

    const handleSave = useCallback(() => {
        const { activeTabId, saveTab } = useAceCodeEditorStore.getState();
        if (activeTabId) saveTab(activeTabId);
    }, []);

    const handleSaveAll = useCallback(() => {
        useAceCodeEditorStore.getState().saveAll();
    }, []);

    const [pendingReloadTabId, setPendingReloadTabId] = useState(null);

    const handleReload = useCallback(() => {
        const { activeTabId, tabs, reloadTab } = useAceCodeEditorStore.getState();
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
        useAceCodeEditorStore.getState().reloadTab(tabId, { force: true });
    }, [pendingReloadTabId]);

    const handleCancelReload = useCallback(() => {
        setPendingReloadTabId(null);
    }, []);

    const handleWindowCloseRequest = useCallback(() => {
        const editorStore = useAceCodeEditorStore.getState();
        const dirtyCount = editorStore.getUnsavedCount();

        if (dirtyCount > 0) {
            setPendingClose(true);
            return;
        }

        editorStore.closeAllTabs();
        onWindowClose?.();
    }, [onWindowClose]);

    const handleSaveAndClose = useCallback(async () => {
        setSavingOnClose(true);

        const editorStore = useAceCodeEditorStore.getState();
        const result = await editorStore.saveAll();

        setSavingOnClose(false);

        if (!result.ok) {
            console.warn('⚠️ [AceCodeManager] 保存并关闭：有文件保存失败，已取消关闭');
            return;
        }

        setPendingClose(false);
        editorStore.closeAllTabs();
        onWindowClose?.();
    }, [onWindowClose]);

    const handleDiscardAndClose = useCallback(() => {
        setPendingClose(false);
        useAceCodeEditorStore.getState().closeAllTabs();
        onWindowClose?.();
    }, [onWindowClose]);

    const handleCancelClose = useCallback(() => {
        setPendingClose(false);
    }, []);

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
            const res = await getFileHistoryContent(record.id);
            if (!res.success || !res.record) {
                console.warn('⚠️ [AceCodeManager] 打开对比失败:', res?.error);
                return;
            }
            setDiffRecord(res.record);
            setDiffOpen(true);
        } catch (e) {
            console.error('❌ [AceCodeManager] 打开对比失败:', e);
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

        const { activeTabId, restoreTabFromHistory } = useAceCodeEditorStore.getState();
        if (!activeTabId) return;
        await restoreTabFromHistory(activeTabId, rec.id);
    }, [diffRecord, handleCloseDiff]);

    const handleRestoreFromHistory = useCallback(async (record) => {
        if (!record?.id) return;
        const { activeTabId, restoreTabFromHistory } = useAceCodeEditorStore.getState();
        if (!activeTabId) return;
        await restoreTabFromHistory(activeTabId, record.id);
    }, []);

    const runEditorAction = useCallback((actionName) => {
        const { editorInstance } = useAceCodeEditorStore.getState();
        if (!editorInstance) {
            console.warn('⚠️ [AceCodeManager] editorInstance 不存在');
            return;
        }

        try {
            switch (actionName) {
                case 'find':
                    editorInstance.execCommand('find');
                    break;
                case 'replace':
                    editorInstance.execCommand('replace');
                    break;
                case 'gotoLine':
                    editorInstance.execCommand('gotoline');
                    break;
                default:
                    editorInstance.execCommand(actionName);
                    break;
            }
        } catch (e) {
            console.warn(`⚠️ [AceCodeManager] action ${actionName} 执行失败:`, e);
        }
    }, []);

    const handleFind = useCallback(() => runEditorAction('find'), [runEditorAction]);
    const handleReplace = useCallback(() => runEditorAction('replace'), [runEditorAction]);
    const handleGotoLine = useCallback(() => {
        const { editorInstance } = useAceCodeEditorStore.getState();
        if (!editorInstance) return;
        try {
            editorInstance.execCommand('customGotoLine');
        } catch (e) {
            console.warn('⚠️ [AceCodeManager] customGotoLine 失败:', e);
        }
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
            data-ace-cm-ui-theme={uiTheme}
            data-ace-code-manager-root="true"
        >
            <AceCodeManagerToolbar
                tabsCount={tabs.length}
                hasFile={hasFile}
                onTitleMouseDown={handleTitleMouseDown}
                onTitleDoubleClick={handleTitleDoubleClick}
                onWindowMinimize={onWindowMinimize}
                onWindowMaximize={onWindowMaximize}
                onWindowClose={handleWindowCloseRequest}
                isWindowMaximized={isWindowMaximized}
                onSave={handleSave}
                onSaveAll={handleSaveAll}
                onReload={handleReload}
                onFind={handleFind}
                onReplace={handleReplace}
                onGotoLine={handleGotoLine}
                onOpenShortcuts={() => setShortcutsOpen(true)}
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
                        <AceFileTreePanel />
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
                    <AceCodeEditorTab />
                    {hasFile ? (
                        <AceEditorPane />
                    ) : (
                        <div className="flex-1 flex items-center justify-center bg-[var(--cm-tab-bg-active)] text-[var(--cm-toolbar-text-dim)] text-sm select-none">
                            {t('localCodeManager.noFileOpen')}
                        </div>
                    )}
                    <AceCodeEditorStatusBar onOpenHistory={handleOpenHistory} />
                </div>
            </div>

            <AceCodeEditorToast />

            {historyOpen && activeTab && (
                <AceCodeFileHistoryPanel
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
                <AceCodeDiffDialog
                    file={{
                        name: activeTab.name,
                        path: activeTab.path,
                    }}
                    historyRecord={diffRecord}
                    currentContent={activeTab.session?.getValue() || ''}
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
                            {t('localCodeManager.remoteDeleteIrreversible')}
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

export default AceCodeManager;
