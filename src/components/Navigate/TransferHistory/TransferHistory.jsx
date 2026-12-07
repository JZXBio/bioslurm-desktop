// src/components/Navigate/TransferHistory/TransferHistory.jsx
import { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../i18n';
import TransferHistoryToolbar from './TransferHistoryToolbar';
import TransferHistoryList from './TransferHistoryList';
import TransferHistoryToast from './TransferHistoryToast';
import useTransferHistoryToastStore from '../../../store/transferHistoryToastStore';

function TransferHistory({ visible, active, onClose, server }) {
    const { t } = useTranslation();
    const [rows, setRows] = useState([]);              // 🔥 扁平行
    const [stats, setStats] = useState({});
    const [loading, setLoading] = useState(false);
    const [selectedTaskIds, setSelectedTaskIds] = useState(() => new Set());

    const [confirmState, setConfirmState] = useState(null);
    const confirmResolveRef = useRef(null);

    const toast = useTransferHistoryToastStore();

    // ============================================================
    // 确认框 promise 封装
    // ============================================================
    const confirm = useCallback((options) => {
        return new Promise((resolve) => {
            confirmResolveRef.current = resolve;
            setConfirmState({
                title: options.title || t('transferHistory.confirmAction'),
                message: options.message || '',
                confirmText: options.confirmText || t('transferHistory.confirm'),
                cancelText: options.cancelText || t('transferHistory.cancel'),
                danger: !!options.danger,
            });
        });
    }, []);

    const closeConfirm = useCallback((result) => {
        setConfirmState(null);
        const r = confirmResolveRef.current;
        confirmResolveRef.current = null;
        if (r) r(result);
    }, []);

    // ============================================================
    // 🔥 一次 IPC 拿全（JOIN）
    // ============================================================
    const loadList = useCallback(async () => {
        setLoading(true);
        try {
            const res = await window.electronAPI.transferHistoryListJoined({});
            if (res.success) {
                setRows(res.rows || []);
                setStats(res.stats || {});
            } else {
                toast.pushToast(res.error || t('transferHistory.loadFailed'), 'error');
            }
        } catch (e) {
            toast.pushToast(e.message || t('transferHistory.loadError'), 'error');
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        if (visible && active) loadList();
    }, [visible, active, loadList]);

    // ============================================================
    // 唯一 taskId 列表（用于全选）
    // ============================================================
    const uniqueTaskIds = useMemo(() => {
        const set = new Set();
        for (const r of rows) if (r.task_id) set.add(r.task_id);
        return Array.from(set);
    }, [rows]);

    // ============================================================
    // 选择（按 task）
    // ============================================================
    const handleToggleSelect = useCallback((taskId) => {
        setSelectedTaskIds((prev) => {
            const next = new Set(prev);
            if (next.has(taskId)) next.delete(taskId);
            else next.add(taskId);
            return next;
        });
    }, []);

    const handleToggleSelectAll = useCallback(() => {
        setSelectedTaskIds((prev) => {
            if (prev.size === uniqueTaskIds.length && uniqueTaskIds.length > 0) {
                return new Set();
            }
            return new Set(uniqueTaskIds);
        });
    }, [uniqueTaskIds]);

    // ============================================================
    // 删除单任务
    // ============================================================
    const handleDelete = useCallback(async (taskId) => {
        const ok = await confirm({
            title: t('transferHistory.deleteForever'),
            message: t('transferHistory.deleteForeverMsg'),
            confirmText: t('transferHistory.delete'),
            cancelText: t('transferHistory.cancel'),
            danger: true,
        });
        if (!ok) return;

        const res = await window.electronAPI.transferHistoryDeleteTask(taskId);
        if (res.success) {
            setRows((prev) => prev.filter((r) => r.task_id !== taskId));
            setSelectedTaskIds((prev) => {
                const next = new Set(prev);
                next.delete(taskId);
                return next;
            });
            toast.pushToast(t('transferHistory.deleted'), 'success');
        } else {
            toast.pushToast(res.error || t('transferHistory.deleteFailed'), 'error');
        }
    }, [confirm, toast]);

    // ============================================================
    // 批量删除
    // ============================================================
    const handleDeleteSelected = useCallback(async () => {
        const ids = Array.from(selectedTaskIds);
        if (ids.length === 0) return;

        const ok = await confirm({
            title: t('transferHistory.deleteSelected'),
            message: t('transferHistory.deleteSelectedMsg', { count: ids.length }),
            confirmText: t('transferHistory.delete'),
            cancelText: t('transferHistory.cancel'),
            danger: true,
        });
        if (!ok) return;

        const res = await window.electronAPI.transferHistoryDeleteTasks(ids);
        if (res.success) {
            const idSet = new Set(ids);
            setRows((prev) => prev.filter((r) => !idSet.has(r.task_id)));
            setSelectedTaskIds(new Set());
            toast.pushToast(t('transferHistory.deletedCount', { count: res.deleted }), 'success');
        } else {
            toast.pushToast(res.error || t('transferHistory.deleteFailed'), 'error');
        }
    }, [selectedTaskIds, confirm, toast]);

    // ============================================================
    // 清空全部
    // ============================================================
    const handleClearAll = useCallback(async () => {
        if (uniqueTaskIds.length === 0) return;

        const ok = await confirm({
            title: t('transferHistory.clearAll'),
            message: t('transferHistory.clearAllMsg', { count: uniqueTaskIds.length }),
            confirmText: t('transferHistory.deleteAll'),
            cancelText: t('transferHistory.cancel'),
            danger: true,
        });
        if (!ok) return;

        const res = await window.electronAPI.transferHistoryClear({});
        if (res.success) {
            setRows([]);
            setStats({});
            setSelectedTaskIds(new Set());
            toast.pushToast(t('transferHistory.deletedRecords', { count: res.deleted }), 'success');
        } else {
            toast.pushToast(res.error || t('transferHistory.clearFailed'), 'error');
        }
    }, [uniqueTaskIds.length, confirm, toast]);

    const allSelected = useMemo(
        () => uniqueTaskIds.length > 0 && selectedTaskIds.size === uniqueTaskIds.length,
        [uniqueTaskIds.length, selectedTaskIds.size]
    );

    const serverLabel = server
        ? `${server.username || ''}@${server.host || ''}`
        : t('transferHistory.currentServer');

    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa] relative select-none">
            <TransferHistoryToolbar
                stats={stats}
                loading={loading}
                selectedCount={selectedTaskIds.size}
                totalCount={uniqueTaskIds.length}
                allSelected={allSelected}
                serverLabel={serverLabel}
                onToggleSelectAll={handleToggleSelectAll}
                onReload={loadList}
                onClearAll={handleClearAll}
                onDeleteSelected={handleDeleteSelected}
                onClose={onClose}
            />

            <TransferHistoryList
                rows={rows}
                loading={loading}
                selectedTaskIds={selectedTaskIds}
                onToggleSelect={handleToggleSelect}
                onDelete={handleDelete}
            />

            <TransferHistoryToast />

            {confirmState && (
                <ConfirmDialog
                    state={confirmState}
                    onConfirm={() => closeConfirm(true)}
                    onCancel={() => closeConfirm(false)}
                />
            )}
        </div>
    );
}

// ============================================================
// 确认弹窗
// ============================================================
function ConfirmDialog({ state, onConfirm, onCancel }) {
    const confirmBtnRef = useRef(null);

    useEffect(() => {
        const raf = requestAnimationFrame(() => {
            confirmBtnRef.current?.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, []);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancel();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                onConfirm();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [onConfirm, onCancel]);

    return (
        <div
            className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10000]"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                    e.stopPropagation();
                    onCancel();
                }
            }}
        >
            <div
                className="bg-[#2d2d30] rounded-lg shadow-2xl w-[400px] p-5 border border-[#3d3d3d]"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <h3 className="text-base font-semibold text-gray-200 mb-2">
                    {state.danger ? '⚠️ ' : ''}{state.title}
                </h3>
                <p className="text-sm text-gray-400 whitespace-pre-wrap leading-relaxed mb-5">
                    {state.message}
                </p>
                <div className="flex justify-end gap-2">
                    <button
                        onClick={onCancel}
                        className="px-4 py-1.5 text-sm rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                   text-gray-300 transition-colors"
                    >
                        {state.cancelText}
                    </button>
                    <button
                        ref={confirmBtnRef}
                        onClick={onConfirm}
                        className={`px-4 py-1.5 text-sm rounded text-white transition-colors ${
                            state.danger
                                ? 'bg-red-600 hover:bg-red-700'
                                : 'bg-[#4a90d9] hover:bg-[#3a7bc8]'
                        }`}
                    >
                        {state.confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default TransferHistory;