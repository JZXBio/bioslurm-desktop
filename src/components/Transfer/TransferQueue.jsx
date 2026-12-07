// src/components/Transfer/TransferQueue.jsx
import { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import TransferItem from './TransferItem';
import useTransferStore, { TRANSFER_STATUS } from '../../store/transferStore';
import useTransferDialogStore from '../../store/transferDialogStore';
import { useConfirm } from './hooks/useConfirm';

function TransferQueue({ onClose, showClose = true }) {
    const { t } = useTranslation();
    // ============================================================
    // 分开订阅，避免整个 store 变化导致全量重渲染
    // ============================================================
    const tasks = useTransferStore((s) => s.tasks);
    const clearCompleted = useTransferStore((s) => s.clearCompleted);
    const removeTask = useTransferStore((s) => s.removeTask);

    const confirm = useConfirm();
    const pushToast = useTransferDialogStore((s) => s.pushToast);

    const [filter, setFilter] = useState('all');

    // ============================================================
    // 下拉菜单状态
    // ============================================================
    const [menuOpen, setMenuOpen] = useState(false);
    const menuRef = useRef(null);
    const menuTriggerRef = useRef(null);

    // 点击外部关闭
    useEffect(() => {
        if (!menuOpen) return;
        const handleClickOutside = (e) => {
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            if (menuTriggerRef.current && menuTriggerRef.current.contains(e.target)) return;
            setMenuOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [menuOpen]);

    // ============================================================
    // 🔥 hover 处理
    // ============================================================
    const handleTriggerMouseLeave = useCallback((e) => {
        const related = e.relatedTarget;
        if (
            menuRef.current &&
            related instanceof Node &&
            menuRef.current.contains(related)
        ) {
            return;
        }
        setMenuOpen(false);
    }, []);

    const handleMenuMouseLeave = useCallback((e) => {
        const related = e.relatedTarget;
        if (
            menuTriggerRef.current &&
            related instanceof Node &&
            menuTriggerRef.current.contains(related)
        ) {
            return;
        }
        setMenuOpen(false);
    }, []);

    // ============================================================
    // 排序：按 createdAt 倒序
    // ============================================================
    const sortedTasks = useMemo(() => {
        const isActive = (t) =>
            t.status === TRANSFER_STATUS.RUNNING ||
            t.status === TRANSFER_STATUS.PENDING ||
            t.status === TRANSFER_STATUS.PAUSED;

        const active = [];
        const inactive = [];

        for (const t of tasks) {
            if (isActive(t)) active.push(t);
            else inactive.push(t);
        }

        const byCreatedAtDesc = (a, b) => {
            const ta = a.createdAt || 0;
            const tb = b.createdAt || 0;
            return tb - ta;
        };

        active.sort(byCreatedAtDesc);
        inactive.sort(byCreatedAtDesc);

        return [...active, ...inactive];
    }, [tasks]);

    const filteredTasks = useMemo(() => {
        return sortedTasks.filter((t) => {
            if (filter === 'all') return true;
            if (filter === 'running') {
                return t.status === TRANSFER_STATUS.RUNNING
                    || t.status === TRANSFER_STATUS.PENDING
                    || t.status === TRANSFER_STATUS.PAUSED;
            }
            if (filter === 'completed') {
                return t.status === TRANSFER_STATUS.SUCCESS
                    || t.status === TRANSFER_STATUS.CANCELLED;
            }
            if (filter === 'failed') {
                return t.status === TRANSFER_STATUS.FAILED
                    || t.status === TRANSFER_STATUS.PARTIAL;
            }
            return true;
        });
    }, [sortedTasks, filter]);

    const stats = useMemo(() => {
        let running = 0;
        let completed = 0;
        let failed = 0;
        for (const t of sortedTasks) {
            if (
                t.status === TRANSFER_STATUS.RUNNING ||
                t.status === TRANSFER_STATUS.PENDING ||
                t.status === TRANSFER_STATUS.PAUSED
            ) {
                running++;
            } else if (
                t.status === TRANSFER_STATUS.SUCCESS ||
                t.status === TRANSFER_STATUS.CANCELLED
            ) {
                completed++;
            } else if (
                t.status === TRANSFER_STATUS.FAILED ||
                t.status === TRANSFER_STATUS.PARTIAL
            ) {
                failed++;
            }
        }
        return { all: sortedTasks.length, running, completed, failed };
    }, [sortedTasks]);

    const filterButtons = [
        { key: 'all', label: t('transferQueue.all'), count: stats.all },
        { key: 'running', label: t('transferQueue.running'), count: stats.running },
        { key: 'completed', label: t('transferQueue.completed'), count: stats.completed },
        { key: 'failed', label: t('transferQueue.failed'), count: stats.failed },
    ];

    // ============================================================
    // 恢复任务
    // ============================================================
    const handleResumeTask = useCallback(async (taskId) => {
        try {
            const detail = await window.electronAPI.transferGetTaskDetail({ taskId });
            if (detail.success && detail.task) {
                useTransferStore.getState().refreshTaskEntries(taskId, {
                    entries: detail.task.entries || [],
                    totalFiles: detail.task.totalFiles || 0,
                    totalSize: detail.task.totalSize || 0,
                    transferredSize: detail.task.transferredSize || 0,
                });
            }

            const res = await window.electronAPI.transferResume({ taskId });
            if (!res.success) {
                pushToast(t('transferQueue.restoreFailed', { error: res.error || t('transferQueue.unknownError') }), 'error');
            }
        } catch (e) {
            pushToast(t('transferQueue.restoreError', { error: e.message }), 'error');
        }
    }, [pushToast]);

    // ============================================================
    // 放弃任务
    // ============================================================
    const handleDiscardTask = useCallback(async (taskId) => {
        const ok = await confirm({
            title: t('transferQueue.abandonTitle'),
            message: t('transferQueue.abandonMessage'),
            confirmText: t('transferQueue.abandon'),
            cancelText: t('transferQueue.back'),
            danger: true,
        });
        if (!ok) return;

        try {
            const res = await window.electronAPI.transferCancel(taskId);
            if (res.success) {
                useTransferStore.getState().cancelTask(taskId);
            } else {
                pushToast(t('transferQueue.abandonFailed', { error: res.error || t('transferQueue.unknownError') }), 'error');
            }
        } catch (e) {
            pushToast(t('transferQueue.abandonError', { error: e.message }), 'error');
        }
    }, [confirm, pushToast]);

    // ============================================================
    // 下拉菜单动作
    // ============================================================
    const hideTasksByIds = useCallback(async (ids) => {
        if (!ids || ids.length === 0) return;
        try {
            await window.electronAPI.transferHideTasks({ taskIds: ids });
        } catch (e) {
            console.error('❌ [hideTasksByIds] 隐藏任务失败:', e);
        }
    }, []);

    const handleClearCompleted = useCallback(async () => {
        setMenuOpen(false);
        const currentTasks = useTransferStore.getState().tasks;
        const idsToHide = currentTasks
            .filter(t =>
                t.status === TRANSFER_STATUS.SUCCESS ||
                t.status === TRANSFER_STATUS.CANCELLED
            )
            .map(t => t.id);
        if (idsToHide.length === 0) return;
        await hideTasksByIds(idsToHide);
        clearCompleted();
    }, [hideTasksByIds, clearCompleted]);

    const handleClearFailed = useCallback(async () => {
        setMenuOpen(false);
        const currentTasks = useTransferStore.getState().tasks;
        const idsToHide = currentTasks
            .filter(t =>
                t.status === TRANSFER_STATUS.FAILED ||
                t.status === TRANSFER_STATUS.PARTIAL
            )
            .map(t => t.id);
        if (idsToHide.length === 0) return;
        await hideTasksByIds(idsToHide);
        for (const id of idsToHide) {
            removeTask(id);
        }
    }, [hideTasksByIds, removeTask]);

    const handleTerminateAll = useCallback(async () => {
        setMenuOpen(false);
        const ok = await confirm({
            title: t('transferQueue.terminateAllTitle'),
            message: t('transferQueue.abandonMessage'),
            confirmText: t('transferQueue.terminateAll'),
            cancelText: t('transferQueue.back'),
            danger: true,
        });
        if (!ok) return;

        const currentTasks = useTransferStore.getState().tasks;
        const activeTasks = currentTasks.filter(
            t =>
                t.status === TRANSFER_STATUS.RUNNING ||
                t.status === TRANSFER_STATUS.PENDING ||
                t.status === TRANSFER_STATUS.PAUSED
        );

        for (const t of activeTasks) {
            try {
                await window.electronAPI.transferCancel(t.id);
            } catch (e) {
                console.error(`❌ 终止任务 ${t.id} 失败:`, e);
            }
        }

        const { cancelTask } = useTransferStore.getState();
        for (const t of activeTasks) {
            cancelTask(t.id);
        }
    }, [confirm]);

    const handleTerminateAndClearAll = useCallback(async () => {
        setMenuOpen(false);
        const ok = await confirm({
            title: t('transferQueue.terminateClearTitle'),
            message: t('transferQueue.terminateClearMessage'),
            confirmText: t('transferQueue.terminateClear'),
            cancelText: t('transferQueue.back'),
            danger: true,
        });
        if (!ok) return;

        const currentTasks = useTransferStore.getState().tasks;
        const activeTasks = currentTasks.filter(
            t =>
                t.status === TRANSFER_STATUS.RUNNING ||
                t.status === TRANSFER_STATUS.PENDING ||
                t.status === TRANSFER_STATUS.PAUSED
        );

        for (const t of activeTasks) {
            try {
                await window.electronAPI.transferCancel(t.id);
            } catch (e) {
                console.error(`❌ 终止任务 ${t.id} 失败:`, e);
            }
        }

        const allIds = currentTasks.map(t => t.id);
        if (allIds.length > 0) {
            await hideTasksByIds(allIds);
        }

        useTransferStore.getState().clearAll();
    }, [confirm, hideTasksByIds]);

    return (
        <div className="h-full w-full flex flex-col bg-[#202024] overflow-x-hidden">
            <style>{`
                .transfer-queue-scroll::-webkit-scrollbar {
                    width: 6px;
                    height: 6px;
                }
                .transfer-queue-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .transfer-queue-scroll::-webkit-scrollbar-thumb {
                    background: #4a4a4a;
                    border-radius: 3px;
                }
                .transfer-queue-scroll::-webkit-scrollbar-thumb:hover {
                    background: #5a5a5a;
                }
                .transfer-queue-scroll {
                    scrollbar-width: thin;
                    scrollbar-color: #4a4a4a transparent;
                }
            `}</style>

            {/* 过滤标签 + 清空记录下拉 */}
            <div className="flex items-center gap-1 px-2 py-1.5
                            border-b border-[#3d3d3d] flex-shrink-0 w-full">
                <div className="flex items-center gap-1 flex-1 min-w-0 flex-wrap">
                    {filterButtons.map((btn) => (
                        <button
                            key={btn.key}
                            onClick={() => setFilter(btn.key)}
                            className={`px-1.5 py-0.5 text-[10px] rounded transition-colors whitespace-nowrap ${
                                filter === btn.key
                                    ? 'bg-[#4a90d9] text-white'
                                    : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                            }`}
                            title={btn.label}
                        >
                            {btn.label}
                            {btn.count > 0 && (
                                <span className="ml-0.5 opacity-80">({btn.count})</span>
                            )}
                        </button>
                    ))}
                </div>

                <div className="relative flex-shrink-0">
                    <div
                        ref={menuTriggerRef}
                        onMouseEnter={() => setMenuOpen(true)}
                        onMouseLeave={handleTriggerMouseLeave}
                        className={`flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] rounded
                                   transition-colors whitespace-nowrap cursor-default select-none ${
                            menuOpen
                                ? 'bg-[#3d3d3d] text-white'
                                : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                        }`}
                        title={t('transferQueue.hoverExpand')}
                    >
                        <span>{t('transferQueue.clearRecords')}</span>
                        <svg
                            viewBox="0 0 16 16"
                            className={`w-2.5 h-2.5 transition-transform ${menuOpen ? 'rotate-180' : ''}`}
                            fill="currentColor"
                        >
                            <path d="M3.5 5.5l4.5 5 4.5-5z" />
                        </svg>
                    </div>

                    {menuOpen && (
                        <div
                            ref={menuRef}
                            onMouseEnter={() => setMenuOpen(true)}
                            onMouseLeave={handleMenuMouseLeave}
                            className="absolute right-0 top-full z-50 bg-[#252528]
                                       border border-[#3d3d3d] rounded shadow-2xl
                                       py-1 min-w-[140px]"
                            style={{ boxShadow: '0 10px 30px rgba(0,0,0,0.4)' }}
                        >
                            <MenuItem onClick={handleClearCompleted}>
                                {t('transferQueue.clearCompleted')}
                            </MenuItem>
                            <MenuItem onClick={handleClearFailed}>
                                {t('transferQueue.clearFailed')}
                            </MenuItem>
                            <div className="border-t border-[#3d3d3d] my-1" />
                            <MenuItem onClick={handleTerminateAll}>
                                {t('transferQueue.stopAll')}
                            </MenuItem>
                            <MenuItem
                                onClick={handleTerminateAndClearAll}
                                danger
                            >
                                {t('transferQueue.stopClearAll')}
                            </MenuItem>
                        </div>
                    )}
                </div>
            </div>

            <div className="transfer-queue-scroll flex-1 overflow-y-auto overflow-x-hidden min-h-0">
                {filteredTasks.length === 0 ? (
                    <div className="flex items-center justify-center h-full text-gray-600 text-xs">
                        <div className="text-center">
                            <div className="text-2xl mb-1">📭</div>
                            <div>{t('transferQueue.noTasks')}</div>
                        </div>
                    </div>
                ) : (
                    filteredTasks.map((task) => (
                        <TransferItem
                            key={task.id}
                            task={task}
                            onResume={handleResumeTask}
                            onDiscard={handleDiscardTask}
                        />
                    ))
                )}
            </div>
        </div>
    );
}

function MenuItem({ onClick, children, danger = false }) {
    return (
        <button
            onClick={onClick}
            className={`w-full text-left px-3 py-1.5 text-xs transition-colors
                        ${danger
                            ? 'text-red-400 hover:bg-red-500/20 hover:text-red-300'
                            : 'text-gray-300 hover:bg-[#4a90d9] hover:text-white'
                        }`}
        >
            {children}
        </button>
    );
}

export default TransferQueue;