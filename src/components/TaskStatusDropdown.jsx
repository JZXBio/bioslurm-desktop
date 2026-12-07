// src/components/TaskStatusDropdown.jsx
import { useState, useEffect, useRef } from 'react';
import useTaskStore, { TASK_STATUS, TASK_ICON, TASK_TYPE } from '../store/taskStore';
import { useTranslation } from 'react-i18next';
import { useTaskQueue } from '../components/MiddlePanel/FileManager/hooks';
import { useTimezone } from '../hooks/useTimezone';
import { formatTimeWithTimezoneSync } from '../services/timezoneService';

const TASK_STATUS_KEY = {
    running: 'inProgress',
    pending: 'waiting',
    success: 'completed',
    failed: 'failed',
    cancelled: 'cancelled',
    partial: 'partial',
};

const TASK_TYPE_KEY = {
    copy: 'copy',
    move: 'move',
    delete: 'delete',
    rename: 'rename',
    compress: 'compress',
    extract: 'extract',
    upload: 'upload',
    download: 'download',
    change_permission: 'changePermission',
};

function TaskStatusDropdown({ onClose }) {
    const { t } = useTranslation();
    const { tasks, history, clearCompleted, clearHistory, requestCancel } = useTaskStore();
    const { cancelTask } = useTaskQueue();
    const dropdownRef = useRef(null);
    const scrollContainerRef = useRef(null);

    // 🔥 订阅时区
    const tz = useTimezone();

    useEffect(() => {
        const handleClickOutside = (e) => {
            // 🔥 排除触发按钮：用 data-toggle-target="task" 标记
            const target = e.target;
            if (target && typeof target.closest === 'function') {
                if (target.closest('[data-toggle-target="task"]')) {
                    return;
                }
            }
            if (dropdownRef.current && !dropdownRef.current.contains(target)) {
                onClose?.();
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [onClose]);

    const activeTasks = tasks.filter(
        (t) => t.status === TASK_STATUS.PENDING || t.status === TASK_STATUS.RUNNING || t.status === TASK_STATUS.CANCELLED
    );

    // 🔥 completedTasks 里加上 partial
    const completedTasks = tasks.filter(
        (t) => t.status === TASK_STATUS.SUCCESS
            || t.status === TASK_STATUS.FAILED
            || t.status === TASK_STATUS.PARTIAL
    );

    const hasCompleted = completedTasks.length > 0 || history.length > 0;

    const getStatusColor = (status) => {
        switch (status) {
            case TASK_STATUS.PENDING: return 'text-yellow-400';
            case TASK_STATUS.RUNNING: return 'text-blue-400';
            case TASK_STATUS.SUCCESS: return 'text-green-400';
            case TASK_STATUS.FAILED: return 'text-red-400';
            case TASK_STATUS.CANCELLED: return 'text-gray-400';
            case TASK_STATUS.PARTIAL: return 'text-orange-400';
            default: return 'text-gray-400';
        }
    };

    const getStatusIcon = (status) => {
        switch (status) {
            case TASK_STATUS.PENDING: return '⏳';
            case TASK_STATUS.RUNNING: return '🔄';
            case TASK_STATUS.SUCCESS: return '✅';
            case TASK_STATUS.FAILED: return '❌';
            case TASK_STATUS.CANCELLED: return '⏹️';
            case TASK_STATUS.PARTIAL: return '⚠️';
            default: return '❓';
        }
    };

    const getProgress = (task) => {
        if (task.total === 0) return 0;
        return Math.min(100, Math.round((task.completed / task.total) * 100));
    };

    // 🔥 改成用时区服务（带 tz 参数）
    const formatTime = (isoString) => {
        if (!isoString) return '';
        // 只显示 HH:mm:ss
        try {
            const date = new Date(isoString);
            if (isNaN(date.getTime())) return '';
            return date.toLocaleTimeString('zh-CN', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
                timeZone: tz,
            });
        } catch {
            return '';
        }
    };

    const handleCancelTask = (taskId) => {
        cancelTask(taskId);
    };

    const handleClearHistory = () => {
        clearHistory();
        clearCompleted();
    };

    const hasActiveTasks = activeTasks.length > 0;

    return (
        <div
            ref={dropdownRef}
            className="absolute right-0 top-full mt-2 bg-[#252526] border border-[#3d3d3d] rounded-lg shadow-2xl w-[420px] max-h-[500px] flex flex-col overflow-hidden z-[99999]"
        >
            {/* 标题栏 */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-[#3d3d3d] bg-[#2d2d30] flex-shrink-0">
                <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-gray-300">{t('taskStatus.title')}</span>
                    {hasActiveTasks && (
                        <span className="text-xs text-blue-400 ml-1">
                            {t('taskStatus.activeCount', { count: activeTasks.length })}
                        </span>
                    )}
                    {!hasActiveTasks && (
                        <span className="text-xs text-gray-500 ml-1">
                            {t('taskStatus.noActive')}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-2">
                    {hasActiveTasks && (
                        <button
                            onClick={() => {
                                const tasks = useTaskStore.getState().tasks;
                                tasks.forEach((t) => {
                                    if (t.status === TASK_STATUS.PENDING || t.status === TASK_STATUS.RUNNING) {
                                        requestCancel(t.id);
                                    }
                                });
                            }}
                            className="text-xs text-red-400 hover:text-red-300 transition-colors"
                        >
                            {t('taskStatus.cancelAll')}
                        </button>
                    )}
                    <button
                        onClick={onClose}
                        className="text-gray-400 hover:text-white transition-colors"
                    >
                        ✕
                    </button>
                </div>
            </div>

            <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
                <div 
                    ref={scrollContainerRef}
                    className="flex-1 overflow-y-auto p-2"
                    style={{
                        scrollbarWidth: 'thin',
                        scrollbarColor: '#4a4a4a transparent',
                    }}
                >
                    <style>{`
                        .task-dropdown-scroll::-webkit-scrollbar {
                            width: 5px;
                        }
                        .task-dropdown-scroll::-webkit-scrollbar-track {
                            background: transparent;
                        }
                        .task-dropdown-scroll::-webkit-scrollbar-thumb {
                            background: #4a4a4a;
                            border-radius: 3px;
                        }
                        .task-dropdown-scroll::-webkit-scrollbar-thumb:hover {
                            background: #5a5a5a;
                        }
                    `}</style>

                    {activeTasks.length > 0 && (
                        <>
                            <div className="text-xs text-gray-500 px-1 py-1.5 flex items-center gap-2">
                                <span className="w-1 h-3 bg-blue-400 rounded-full"></span>
                                {t('taskStatus.inProgress')}
                            </div>
                            <div className="space-y-2 mb-4">
                                {activeTasks.map((task) => (
                                    <TaskItem
                                        key={task.id}
                                        task={task}
                                        getStatusColor={getStatusColor}
                                        getStatusIcon={getStatusIcon}
                                        getProgress={getProgress}
                                        formatTime={formatTime}
                                        onCancel={handleCancelTask}
                                    />
                                ))}
                            </div>
                        </>
                    )}

                    {(history.length > 0 || completedTasks.length > 0) && (
                        <>
                            <div className="text-xs text-gray-500 px-1 py-1.5 flex items-center gap-2 border-t border-[#3d3d3d] pt-3">
                                <span className="w-1 h-3 bg-gray-500 rounded-full"></span>
                                {t('taskStatus.history')}
                            </div>
                            <div className="space-y-2">
                                {history.map((task) => (
                                    <TaskItem
                                        key={task.id}
                                        task={task}
                                        getStatusColor={getStatusColor}
                                        getStatusIcon={getStatusIcon}
                                        getProgress={getProgress}
                                        formatTime={formatTime}
                                        isHistory
                                    />
                                ))}
                                {completedTasks.map((task) => (
                                    <TaskItem
                                        key={task.id}
                                        task={task}
                                        getStatusColor={getStatusColor}
                                        getStatusIcon={getStatusIcon}
                                        getProgress={getProgress}
                                        formatTime={formatTime}
                                        isHistory
                                    />
                                ))}
                            </div>
                        </>
                    )}

                    {!hasActiveTasks && !hasCompleted && (
                        <div className="flex flex-col items-center justify-center h-full text-gray-500 text-sm py-8">
                            <span className="text-3xl mb-2">📭</span>
                            <p>{t('taskStatus.noTasks')}</p>
                        </div>
                    )}
                </div>

                {hasCompleted && (
                    <div className="flex-shrink-0 px-3 py-2 border-t border-[#3d3d3d] bg-[#2d2d30]">
                        <button
                            onClick={handleClearHistory}
                            className="w-full py-1.5 text-xs text-gray-400 hover:text-gray-300 hover:bg-[#3d3d3d] rounded transition-colors"
                        >
                            {t('taskStatus.clearHistory')}
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}

function TaskItem({ task, getStatusColor, getStatusIcon, getProgress, formatTime, onCancel, isHistory }) {
    const { t } = useTranslation();
    const isRunning = task.status === TASK_STATUS.RUNNING;
    const isPending = task.status === TASK_STATUS.PENDING;
    const isCancelled = task.status === TASK_STATUS.CANCELLED;
    const isPartial = task.status === TASK_STATUS.PARTIAL;
    const progress = getProgress(task);
    const icon = TASK_ICON[task.type] || '📄';
    const label = t(`taskStatus.types.${TASK_TYPE_KEY[task.type] || task.type}`, { defaultValue: task.type });
    const canCancel = isRunning || isPending;

    const statusText =
        task.status === TASK_STATUS.SUCCESS ? t('taskStatus.completed') :
        task.status === TASK_STATUS.FAILED ? t('taskStatus.failed') :
        task.status === TASK_STATUS.PARTIAL ? t('taskStatus.partial') : '';

    const actionLabel = label;
    const isCompleted =
        task.status === TASK_STATUS.SUCCESS
        || task.status === TASK_STATUS.FAILED
        || task.status === TASK_STATUS.PARTIAL;

    const buildDetailText = () => {
        const parts = [];
        if (task.source) parts.push(task.source);
        if (task.target) parts.push(`→ ${task.target}`);
        return parts.join(' ') || '';
    };

    const detailText = buildDetailText();

    return (
        <div className={`bg-[#2d2d30] rounded-lg p-3 ${isHistory ? 'opacity-75' : ''}`}>
            <div className="flex items-start justify-between">
                <div className="flex items-center gap-2 flex-1 min-w-0">
                    <span className="flex items-center justify-center flex-shrink-0 w-[18px] h-[18px] text-[18px] leading-none">{icon}</span>
                    <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                            <span className="text-sm text-gray-300 truncate">{task.name}</span>
                            <span className={`text-xs ${getStatusColor(task.status)} flex-shrink-0`}>
                                {getStatusIcon(task.status)} {t(`taskStatus.${TASK_STATUS_KEY[task.status] || 'inProgress'}`)}
                            </span>
                        </div>
                        <div 
                            className="flex items-center gap-2 text-xs text-gray-500 truncate max-w-full"
                            title={detailText || label}
                        >
                            <span className="flex-shrink-0">{label}</span>
                            {detailText && (
                                <>
                                    <span className="flex-shrink-0">·</span>
                                    <span className="truncate min-w-0">{detailText}</span>
                                </>
                            )}
                        </div>
                        {task.message && (
                            <div 
                                className="text-xs text-gray-400 mt-0.5 max-w-full break-words whitespace-pre-wrap task-message-scroll"
                                style={{ 
                                    wordBreak: 'break-word',
                                    maxWidth: '100%',
                                    maxHeight: '200px',
                                    overflowY: 'auto',
                                    scrollbarWidth: 'thin',
                                    scrollbarColor: '#4a4a4a transparent',
                                }}
                                title={task.message}
                            >
                                {task.message}
                            </div>
                        )}
                    </div>
                </div>
                <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                    <div className="text-xs text-gray-500">
                        {formatTime(task.createdAt)}
                    </div>
                    {canCancel && (
                        <button
                            onClick={() => onCancel?.(task.id)}
                            className="text-xs text-red-400 hover:text-red-300 transition-colors"
                            title={t('taskStatus.cancelTask')}
                        >
                            ✕
                        </button>
                    )}
                </div>
            </div>

            {(isRunning || isPending) && !isCancelled && (
                <div className="mt-2">
                    <div className="flex items-center justify-between text-xs text-gray-400 mb-0.5">
                        <span>{task.completed} / {task.total}</span>
                        <span>{progress}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-[#3d3d3d] rounded-full overflow-hidden">
                        <div
                            className="h-full bg-blue-500 rounded-full transition-all duration-300"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                    {isRunning && (
                        <div className="text-xs text-blue-400 mt-1">{t('taskStatus.executing')}</div>
                    )}
                    {isPending && (
                        <div className="text-xs text-yellow-400 mt-1">{t('taskStatus.waiting')}</div>
                    )}
                </div>
            )}

            {(isCancelled || isCompleted) && (
                <div className="flex justify-between items-center mt-1 text-xs text-gray-400">
                    <span className="text-left truncate pl-[26px]">
                        {isCancelled
                            ? t('taskStatus.cancelled')
                            : (isPartial
                                ? `${statusText} · ${t('taskStatus.itemCount', { action: actionLabel, count: task.total })}`
                                : `${statusText} · ${t('taskStatus.itemCount', { action: actionLabel, count: task.total })}`)}
                    </span>
                    <span className="flex-shrink-0">{formatTime(task.updatedAt)}</span>
                </div>
            )}

            <style>{`
                .task-message-scroll::-webkit-scrollbar {
                    width: 5px;
                }
                .task-message-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .task-message-scroll::-webkit-scrollbar-thumb {
                    background: #4a4a4a;
                    border-radius: 3px;
                }
                .task-message-scroll::-webkit-scrollbar-thumb:hover {
                    background: #5a5a5a;
                }
            `}</style>
        </div>
    );
}

export default TaskStatusDropdown;