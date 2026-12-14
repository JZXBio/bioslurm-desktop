// src/components/Navigate/softwareBase/index.jsx
import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import useQuickUseStore from '../../../store/quickUseStore';
import { createPortal } from 'react-dom';

import LeftSidebar from './LeftSidebar/index';
import MainPanel from './MainPanel/index';
import EditorWindow from './EditorWindow/index';
import FlowFileWindow from './FlowFileWindow';
import FlowOnboardingDialog from './FlowOnboardingDialog';
import { importFlowBundleItems, loadBuiltInSampleItems } from './flowBundleImport';
import Toast from './shared/Toast';
import ConfirmDialog from './shared/ConfirmDialog';
import ContextMenu from './shared/ContextMenu';

import { useFilterState } from './hooks/useFilterState';
import { useSoftwareList } from './hooks/useSoftwareList';
import { useWorkspaceTabs } from './hooks/useWorkspaceTabs';
import { useHistory } from './hooks/useHistory';
import { getSaveHandler } from './EditorWindow/saveRegistry';
import useSoftwareCommandStore from '../../../store/softwareCommandStore';

export default function SoftwareBase({ pageVisible = true, pageActive = true }) {
    const { t } = useTranslation();
    const {
        filterTab, setFilterTab,
        viewMode, setViewMode,
        keyword, setKeyword,
        depthMode, setDepthMode,
    } = useFilterState();

    const { allRows, rows, loading, refetch } = useSoftwareList({ filterTab, keyword, depthMode });

    const {
        historyGroups,
        pushHistory,
        clearAllHistory,
        removeHistoryRecord,
        removeHistoryGroup,
        updateHistoryRootName,
        updateHistoryName,
    } = useHistory();

    // ---- Toast ----
    const [toast, setToast] = useState(null);
    const [flowFileOpen, setFlowFileOpen] = useState(false);
    const [onboardingOpen, setOnboardingOpen] = useState(false);
    const [onboardingBusy, setOnboardingBusy] = useState(false);
    const [onboardingError, setOnboardingError] = useState('');
    const [onboardingHidden, setOnboardingHidden] = useState(() => {
        try { return localStorage.getItem('bioslurm_flow_empty_prompt_hidden') === '1'; } catch { return false; }
    });
    const hasContentRows = (allRows || []).length > 0;
    const toastTimerRef = useRef(null);
    const showToast = useCallback((message, type = 'error') => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToast({ message, type, id: Date.now() });
        toastTimerRef.current = setTimeout(() => setToast(null), 3000);
    }, []);
    useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    }, []);

    useEffect(() => {
        if (!pageVisible || !pageActive) {
            setOnboardingOpen(false);
            return;
        }
        if (loading || onboardingHidden || hasContentRows) {
            setOnboardingOpen(false);
            return;
        }
        setOnboardingOpen(true);
    }, [pageVisible, pageActive, loading, onboardingHidden, hasContentRows]);

    const handleLoadSampleFlow = useCallback(async () => {
        setOnboardingBusy(true);
        setOnboardingError('');
        try {
            const items = await loadBuiltInSampleItems();
            const { imported, errors } = await importFlowBundleItems(items, refetch);
            if (imported === 0) throw new Error(errors[0] || t('flowSample.emptyLoadFailed'));
            setOnboardingOpen(false);
            showToast(t('flowSample.emptyImported', { count: imported }), 'success');
        } catch (error) {
            setOnboardingError(error?.message || t('flowSample.emptyLoadFailed'));
        } finally {
            setOnboardingBusy(false);
        }
    }, [refetch, showToast, t]);

    const dismissOnboardingForever = useCallback(() => {
        try { localStorage.setItem('bioslurm_flow_empty_prompt_hidden', '1'); } catch { /* ignore */ }
        setOnboardingHidden(true);
        setOnboardingOpen(false);
    }, []);

    const {
        editorTabs,
        activeTabId,
        setActiveTabId,
        closeTab,
        closeAllTabs,
        markTabDirty,
        openTabSegment,
        updateTabDraft,
        handleTabNameChange,
        handleTabSaved,
        highlightSaveTabId,
        createCommand,
        createFlow,
        openCommandFromList,
        openFlowFromList,
        openHistoryRecord,
        openHistorySegment,
    } = useWorkspaceTabs({
        pushHistory,
        onHistoryRootRename: updateHistoryRootName,
        onHistoryRename: updateHistoryName,
        onToast: showToast,
    });

    // ---- 编辑器浮窗状态 ----
    const [editorMinimized, setEditorMinimized] = useState(false);
    const [editorMaximized, setEditorMaximized] = useState(false);

    // 外层窗口标题栏里的插槽（NavigatePanel 的 WorkspaceWindow 提供）
    const [titleBarSlot, setTitleBarSlot] = useState(null);
    useEffect(() => {
        const workspaceRoot = document.querySelector('[data-sb-workspace-root]');
        const slot = workspaceRoot?.closest('[data-sb-window-root]')?.querySelector('[data-sb-titlebar-slot]');
        setTitleBarSlot(slot || null);
    }, []);

    // 从列表 / 素材库打开编辑器时，若窗口处于最小化则恢复
    useEffect(() => {
        const restore = () => setEditorMinimized(false);
        window.addEventListener('bioslurm-workspace-restore-window', restore);
        return () => window.removeEventListener('bioslurm-workspace-restore-window', restore);
    }, []);

    useEffect(() => {
        if (editorTabs.length > 0) setEditorMinimized(false);
    }, [editorTabs.length]);

    // ---- {t('softwareBaseUi.closeEditor')}：有未保存内容时先确认 ----
    const [closePrompt, setClosePrompt] = useState(false);
    const [savingAll, setSavingAll] = useState(false);
    const savingTimerRef = useRef(null);

    useEffect(() => () => {
        if (savingTimerRef.current) clearTimeout(savingTimerRef.current);
    }, []);

    const dirtyTabs = editorTabs.filter(t => t.dirty);

    const requestCloseAll = useCallback(() => {
        if (editorTabs.some(t => t.dirty)) {
            setClosePrompt(true);
            return;
        }
        closeAllTabs();
    }, [editorTabs, closeAllTabs]);

    const handleDiscardAll = useCallback(() => {
        if (savingTimerRef.current) clearTimeout(savingTimerRef.current);
        setSavingAll(false);
        setClosePrompt(false);
        closeAllTabs();
    }, [closeAllTabs]);

    const handleSaveAll = useCallback(() => {
        const targets = editorTabs.filter(t => t.dirty);
        setSavingAll(true);
        targets.forEach(t => {
            const fn = getSaveHandler(t.id);
            try {
                fn?.();
            } catch (e) {
                console.warn('保存失败', e);
            }
        });
        if (savingTimerRef.current) clearTimeout(savingTimerRef.current);
        savingTimerRef.current = setTimeout(() => {
            setSavingAll(false);
            showToast(t('softwareBaseUi.savePartialFailed'));
        }, 4000);
    }, [editorTabs, showToast]);

    // 全部保存完成后自动关闭
    useEffect(() => {
        if (!savingAll) return;
        if (editorTabs.every(t => !t.dirty)) {
            if (savingTimerRef.current) clearTimeout(savingTimerRef.current);
            setSavingAll(false);
            setClosePrompt(false);
            closeAllTabs();
        }
    }, [savingAll, editorTabs, closeAllTabs]);

    // ---- 选中行 / 右键 ----
    const [activeRowId, setActiveRowId] = useState(null);
    const [contextMenu, setContextMenu] = useState({ x: null, y: null, row: null, ids: [] });
    const [selectedRowIds, setSelectedRowIds] = useState([]);
    const [lastSelectedRowId, setLastSelectedRowId] = useState(null);
    const [blankContextMenu, setBlankContextMenu] = useState(null);
    const [deleteConfirm, setDeleteConfirm] = useState(null);
    const multiSelectEnabled = filterTab === 'unit' || filterTab === 'flow';

    const handleSelect = useCallback((row) => {
        setActiveRowId(row.rowKey || row.id);
    }, []);

    const handleSelectionChange = useCallback((ids, lastId = null) => {
        if (!multiSelectEnabled) return;
        setSelectedRowIds(Array.isArray(ids) ? ids : []);
        setLastSelectedRowId(lastId);
    }, [multiSelectEnabled]);

    const handleClearSelection = useCallback(() => {
        setActiveRowId(null);
        setSelectedRowIds([]);
    }, []);

    useEffect(() => {
        if (!pageVisible || !pageActive || !multiSelectEnabled) return undefined;
        const onKey = (event) => {
            const tag = String(event.target?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) return;
            if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'a') {
                event.preventDefault();
                const ids = (rows || []).map((row) => row.rowKey || row.id);
                setSelectedRowIds(ids);
                setLastSelectedRowId(ids[ids.length - 1] || null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [pageVisible, pageActive, multiSelectEnabled, rows]);

    useEffect(() => {
        if (!multiSelectEnabled) {
            setSelectedRowIds([]);
            setLastSelectedRowId(null);
        }
    }, [multiSelectEnabled]);

    const handleOpen = useCallback((row) => {
        if (row.isInside) {
            openFlowFromList(row.rootId, row.id);
            return;
        }
        if (row.kind === 'flow') {
            openFlowFromList(row.id, null);
        } else {
            openCommandFromList(row.id, null);
        }
    }, [openFlowFromList, openCommandFromList]);

    const pendingOpenRecord = useSoftwareCommandStore((s) => s.pendingOpenRecord);
    const consumePendingOpen = useSoftwareCommandStore((s) => s.consumePendingOpen);
    useEffect(() => {
        if (!pendingOpenRecord?.id) return;
        if (pendingOpenRecord.kind === 'flow') openFlowFromList(pendingOpenRecord.id, pendingOpenRecord.nodeId || null);
        else openCommandFromList(pendingOpenRecord.id, null);
        consumePendingOpen();
    }, [pendingOpenRecord, openFlowFromList, openCommandFromList, consumePendingOpen]);

    const handleContextMenu = useCallback((e, row) => {
        e.preventDefault();
        e.stopPropagation();
        if (!multiSelectEnabled) {
            setContextMenu({ x: e.clientX, y: e.clientY, row, ids: [row.rowKey || row.id] });
            return;
        }
        const key = row.rowKey || row.id;
        const ids = selectedRowIds.includes(key) ? [...selectedRowIds] : [key];
        if (!selectedRowIds.includes(key)) {
            setSelectedRowIds([key]);
            setLastSelectedRowId(key);
        }
        setContextMenu({ x: e.clientX, y: e.clientY, row, ids });
    }, [multiSelectEnabled, selectedRowIds]);

    const closeContextMenu = useCallback(() => {
        setContextMenu({ x: null, y: null, row: null });
    }, []);

    const handleBlankContextMenu = useCallback((event) => {
        if (event.target.closest?.('[data-command-id]')) return;
        event.preventDefault();
        setContextMenu({ x: null, y: null, row: null, ids: [] });
        setBlankContextMenu({ x: event.clientX, y: event.clientY });
    }, []);

    useEffect(() => {
        if (!blankContextMenu) return undefined;
        const close = () => setBlankContextMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
    }, [blankContextMenu]);

    const { duplicateCommand, deleteCommand } = useSoftwareCommandStore();

    const handleDuplicate = useCallback(async (row) => {
        if (!row) return;
        if (row.isInside) {
            showToast(t('softwareBaseUi.copyInternal'));
            return;
        }
        const res = await duplicateCommand(row.id);
        if (res?.success) {
            showToast(t('softwareBaseUi.copied'), 'success');
            try {
                const isFlow = String(row?.command_type || row?.kind || '') === 'flow';
                const store = useSoftwareCommandStore.getState();
                if (store.markRecordSaved) store.markRecordSaved(res.id, isFlow);
                const created = (store.commands || []).find((c) => c.id === res.id);
                const name = created?.name || `${row.name || t('softwareBaseUi.untitled')}${t('softwareBaseUi.copySuffix')}`;
                pushHistory({
                    rootId: res.id,
                    rootName: name,
                    rootKind: isFlow ? 'flow' : 'command',
                    path: [name],
                    segments: [{ name, nodeId: null }],
                    kind: 'root',
                    nodeId: null,
                    title: name,
                });
            } catch (_) { /* ignore */ }
        } else showToast(res?.error || t('softwareBaseUi.copyFailed'));
    }, [duplicateCommand, showToast]);

    // 重命名：同步到素材库收藏
    useEffect(() => {
        const onRenamed = (e) => {
            const d = e.detail || {};
            if (!d.rootFlowId || !d.name) return;
            try {
                const quick = useQuickUseStore && useQuickUseStore.getState ? useQuickUseStore.getState() : null;
                const key = d.rootFlowId + '::' + (d.nodeId || 'root');
                const item = ((quick && quick.items) || []).find((it) => it.key === key);
                if (!item || item.name === d.name) return;
                if (quick.remove) quick.remove(key);
                if (quick.add) quick.add({ ...item, name: d.name });
            } catch (_) { /* ignore */ }
        };
        window.addEventListener('bioslurm-workspace-entity-renamed', onRenamed);
        return () => window.removeEventListener('bioslurm-workspace-entity-renamed', onRenamed);
    }, []);

    // 删除节点（含子孙）：清理历史与素材库里的相关条目
    useEffect(() => {
        const onRemoved = (e) => {
            const d = e.detail || {};
            if (!d.rootFlowId || !Array.isArray(d.ids) || d.ids.length === 0) return;
            const idSet = new Set(d.ids);
            try {
                const quick = useQuickUseStore && useQuickUseStore.getState ? useQuickUseStore.getState() : null;
                ((quick && quick.items) || [])
                    .filter((it) => {
                        const parts = String(it.key || '').split('::');
                        return parts[0] === d.rootFlowId && parts[1] !== 'root' && idSet.has(parts[1]);
                    })
                    .forEach((it) => { if (quick.remove) quick.remove(it.key); });
            } catch (_) { /* ignore */ }
            try {
                d.ids.forEach((id) => { if (removeHistoryRecord) removeHistoryRecord(id); });
            } catch (_) { /* ignore */ }
        };
        window.addEventListener('bioslurm-nodes-removed', onRemoved);
        return () => window.removeEventListener('bioslurm-nodes-removed', onRemoved);
    }, [removeHistoryRecord]);
    // 保存后：清理该记录里已不存在的历史/素材库条目
    useEffect(() => {
        const onSaved = async (e) => {
            const id = e.detail && e.detail.id;
            if (!id) return;
            try {
                const res = await window.electronAPI.softwareCommandGet(id);
                const rec = res && res.success ? res.record : null;
                if (!rec) return;
                const ids = new Set();
                const walk = (list) => {
                    for (const n of list || []) {
                        ids.add(n.id);
                        walk(n.snapshot && n.snapshot.nodes);
                    }
                };
                walk(rec.content_json && rec.content_json.nodes);

                const quick = useQuickUseStore && useQuickUseStore.getState ? useQuickUseStore.getState() : null;
                ((quick && quick.items) || [])
                    .filter((it) => {
                        const parts = String(it.key || '').split('::');
                        return parts[0] === id && parts[1] !== 'root' && !ids.has(parts[1]);
                    })
                    .forEach((it) => { if (quick.remove) quick.remove(it.key); });

                const nodeIdOf = (r) => {
                    if (!r) return null;
                    if (r.nodeId) return r.nodeId;
                    const segs = Array.isArray(r.segments) ? r.segments : [];
                    for (let i = segs.length - 1; i >= 0; i -= 1) {
                        if (segs[i] && segs[i].nodeId) return segs[i].nodeId;
                    }
                    return null;
                };
                const stale = (historyGroups || [])
                    .flatMap((g) => g.records || [])
                    .filter((r) => {
                        if (!r || r.rootId !== id) return false;
                        const nid = nodeIdOf(r);
                        return !!nid && !ids.has(nid);
                    });
                // 用历史记录自身的 id 删除（removeHistoryRecord 按 r.id 过滤）
                stale.forEach((r) => { if (removeHistoryRecord) removeHistoryRecord(r.id); });
            } catch (_) { /* ignore */ }
        };
        window.addEventListener('bioslurm-flow-saved', onSaved);
        return () => window.removeEventListener('bioslurm-flow-saved', onSaved);
    }, [historyGroups, removeHistoryRecord]);
    // 画布组件被提取为独立记录：写一条历史（数据库里确实多了一条）
    useEffect(() => {
        const onExtracted = (e) => {
            const d = e.detail || {};
            if (!d.name) return;
            try {
                pushHistory({
                    rootId: d.id || null,
                    rootName: d.name,
                    rootKind: d.isFlow ? 'flow' : 'command',
                    path: [d.name],
                    segments: [{ name: d.name, nodeId: null }],
                    kind: 'root',
                    nodeId: null,
                    title: d.name,
                });
            } catch (_) { /* ignore */ }
        };
        window.addEventListener('bioslurm-record-extracted', onExtracted);
        return () => window.removeEventListener('bioslurm-record-extracted', onExtracted);
    }, [pushHistory]);

    const requestDelete = useCallback((row, ids = []) => {
        if (!row && (!ids || ids.length === 0)) return;
        const targets = (ids && ids.length > 0 ? rows.filter((item) => ids.includes(item.rowKey || item.id)) : [row])
            .filter(Boolean);
        const deletable = targets.filter((item) => !item.isInside);
        if (deletable.length === 0) {
            showToast(t('softwareBaseUi.deleteInternal'));
            return;
        }
        setDeleteConfirm({ targets: deletable });
    }, [rows, showToast, t]);

    const performDelete = useCallback(async () => {
        const deletable = deleteConfirm?.targets || [];
        setDeleteConfirm(null);
        if (deletable.length === 0) return;
        let deleted = 0;
        for (const target of deletable) {
            const ok = await deleteCommand(target.id);
            if (!ok) continue;
            deleted += 1;
            removeHistoryRecord?.(target.id);
            try {
                const quick = useQuickUseStore?.getState?.();
                const items = quick?.items || [];
                items
                    .filter((it) => String(it.key || '').startsWith(`${target.id}::`))
                    .forEach((it) => quick?.remove?.(it.key));
            } catch (_) { /* ignore */ }
        }
        if (deleted > 0) {
            const deletedKeys = deletable.map((item) => item.rowKey || item.id);
            setSelectedRowIds((prev) => prev.filter((key) => !deletedKeys.includes(key)));
            if (deletedKeys.includes(lastSelectedRowId)) setLastSelectedRowId(null);
            showToast(deleted > 1 ? t('softwareBaseUi.deletedCount', { count: deleted }) : t('softwareBaseUi.deleted'), 'success');
            if (deletedKeys.includes(activeRowId)) setActiveRowId(null);
        } else {
            showToast(t('softwareBaseUi.deleteFailed'));
        }
    }, [deleteConfirm, deleteCommand, showToast, activeRowId, removeHistoryRecord, lastSelectedRowId, t]);

    // 素材库 · 快速使用：点击条目打开对应记录/节点
    const openQuickUse = useCallback((item) => {
        if (!item) return;
        if (item.nodeId) {
            openFlowFromList(item.rootId, item.nodeId);
            return;
        }
        if (item.kind === 'flow') openFlowFromList(item.rootId, null);
        else openCommandFromList(item.rootId, null);
    }, [openFlowFromList, openCommandFromList]);

    const hasEditor = editorTabs.length > 0;
    const rootRef = useRef(null);

    // 🔥 最小化后的浮窗：优先放进"命令流程"标题栏正中间，没有插槽时退回本页顶部居中
    const minimizedPill = hasEditor && editorMinimized && pageVisible ? (
        <button
            onClick={() => setEditorMinimized(false)}
            title={t('softwareBaseUi.editingCount', { count: editorTabs.length })}
            className="h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap"
        >
            {t('softwareBaseUi.editorsEditing', { count: editorTabs.length })}
        </button>
    ) : null;

    return (
        <div ref={rootRef} data-sb-workspace-root className="flex h-full bg-[#fafafa] text-[#333] relative">
            <LeftSidebar
                keyword={keyword}
                onKeywordChange={setKeyword}
                depthMode={depthMode}
                onDepthChange={setDepthMode}
                onCreateCommand={createCommand}
                onCreateFlow={createFlow}
                onOpenFlowTransfer={() => setFlowFileOpen(true)}
                historyGroups={historyGroups}
                onHistorySelect={openHistoryRecord}
                onHistorySelectSegment={openHistorySegment}
                onHistoryClearAll={clearAllHistory}
                onHistoryRemoveRecord={removeHistoryRecord}
                onHistoryRemoveGroup={removeHistoryGroup}
                onQuickUseSelect={openQuickUse}
            />

            <MainPanel
                rows={rows}
                loading={loading}
                filterTab={filterTab}
                onFilterTabChange={setFilterTab}
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                activeId={activeRowId}
                lastSavedId={useSoftwareCommandStore(s => s.lastSavedCommandId)}
                onSelect={handleSelect}
                multiSelectEnabled={multiSelectEnabled}
                selectedIds={selectedRowIds}
                lastSelectedId={lastSelectedRowId}
                onSelectionChange={handleSelectionChange}
                onClearSelection={handleClearSelection}
                onOpen={handleOpen}
                onContextMenu={handleContextMenu}
                onBlankContextMenu={handleBlankContextMenu}
            />

            {hasEditor && (
                <EditorWindow
                    visible={pageVisible && pageActive}
                    hostRef={rootRef}
                    tabs={editorTabs}
                    activeTabId={activeTabId}
                    onSelectTab={setActiveTabId}
                    onCloseTab={closeTab}
                    highlightSaveTabId={highlightSaveTabId}
                    onTabNameChange={handleTabNameChange}
                    onTabSaved={handleTabSaved}
                    minimized={editorMinimized}
                    maximized={editorMaximized}
                    onMinimize={() => setEditorMinimized(true)}
                    onToggleMaximize={() => setEditorMaximized(v => !v)}
                    onCloseWindow={requestCloseAll}
                    onTabDirtyChange={markTabDirty}
                    onOpenSegment={openTabSegment}
                    onTabDraftChange={updateTabDraft}
                />
            )}

            <FlowFileWindow
                open={flowFileOpen && pageVisible && pageActive}
                hostRef={rootRef}
                onClose={() => setFlowFileOpen(false)}
            />

            <FlowOnboardingDialog
                open={onboardingOpen && pageVisible && pageActive}
                busy={onboardingBusy}
                error={onboardingError}
                onLoadSample={handleLoadSampleFlow}
                onClose={() => setOnboardingOpen(false)}
                onNeverShow={dismissOnboardingForever}
            />

            {minimizedPill && (
                titleBarSlot
                    ? createPortal(minimizedPill, titleBarSlot)
                    : (
                        <div className="absolute top-1.5 left-1/2 -translate-x-1/2 z-[60]">
                            {minimizedPill}
                        </div>
                    )
            )}

            {closePrompt && createPortal(
                <div className="fixed inset-0 z-[1000001] bg-black/40 flex items-center justify-center">
                    <div className="bg-white rounded-lg shadow-2xl w-[420px] max-w-[calc(100vw-40px)] overflow-hidden">
                        <div className="px-4 py-3 border-b border-[#e0e0e0] text-sm font-semibold text-[#333]">
                            {t('softwareBaseUi.closeEditor')}
                        </div>
                        <div className="px-4 py-4 text-[13px] text-[#555] leading-relaxed">
                            {t('softwareBaseUi.unsavedBefore')}<span className="text-[#d9534f] font-semibold">{dirtyTabs.length}</span>{t('softwareBaseUi.unsavedAfter')}
                        </div>
                        <div className="px-4 py-2.5 border-t border-[#e0e0e0] flex justify-end gap-2 bg-[#fafafa]">
                            <button
                                onClick={() => setClosePrompt(false)}
                                disabled={savingAll}
                                className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0] disabled:opacity-50"
                            >
                                {t('softwareBaseUi.cancel')}
                            </button>
                            <button
                                onClick={handleDiscardAll}
                                disabled={savingAll}
                                className="px-4 py-1.5 text-sm rounded text-white bg-[#d9534f] hover:bg-[#c9302c] disabled:opacity-50"
                            >
                                {t('softwareBaseUi.discardAll')}
                            </button>
                            <button
                                onClick={handleSaveAll}
                                disabled={savingAll}
                                className="px-4 py-1.5 text-sm rounded text-white bg-[#4a90d9] hover:bg-[#3a7bc8] disabled:opacity-50"
                            >
                                {savingAll ? t('softwareBaseUi.savingAll') : t('softwareBaseUi.saveAll')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {blankContextMenu && createPortal(
                <div
                    className="fixed z-[999999] w-[120px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
                    style={{
                        left: Math.min(blankContextMenu.x, window.innerWidth - 130),
                        top: Math.min(blankContextMenu.y, window.innerHeight - 40),
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => { setBlankContextMenu(null); setLastSelectedRowId(null); refetch(); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 hover:bg-[#4a90d9] hover:text-white"
                    >{t('softwareBaseUi.refresh')}</button>
                </div>,
                document.body
            )}

            <ContextMenu
                x={contextMenu.x}
                y={contextMenu.y}
                row={contextMenu.row}
                ids={contextMenu.ids}
                onClose={closeContextMenu}
                onEdit={handleOpen}
                onDuplicate={handleDuplicate}
                onDelete={requestDelete}
            />

            {deleteConfirm && (
                <ConfirmDialog
                    title={t('sharedUi.deleteLabel', { defaultValue: '删除' })}
                    message={t('softwareBaseUi.deleteConfirmMessage', {
                        count: deleteConfirm.targets.length,
                        defaultValue: deleteConfirm.targets.length > 1
                            ? `确定删除这 ${deleteConfirm.targets.length} 个条目吗？删除后无法恢复。`
                            : `确定删除“${deleteConfirm.targets[0]?.name || ''}”吗？删除后无法恢复。`,
                    })}
                    danger
                    confirmText={t('sharedUi.deleteLabel', { defaultValue: '删除' })}
                    onConfirm={performDelete}
                    onCancel={() => setDeleteConfirm(null)}
                />
            )}

            <Toast toast={toast} />
        </div>
    );
}