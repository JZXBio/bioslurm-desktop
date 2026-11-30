// src/components/Transfer/TransferItem.jsx
import { memo, useState, useMemo, useCallback, useEffect, useRef } from 'react';
import useTransferStore, {
    TRANSFER_STATUS,
    FILE_STATUS,
    getTaskStats,
} from '../../store/transferStore';
import { useTimezone } from '../../hooks/useTimezone';
import { useConfirm } from './hooks/useConfirm';
import { useToast } from './hooks/useToast';

function formatSize(bytes) {
    if (bytes === undefined || bytes === null) return '—';
    if (bytes === 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatStartTime(isoString, tz) {
    if (!isoString) return '—';
    try {
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return '—';

        return date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tz,
        });
    } catch (e) {
        return '—';
    }
}

// 🔥 只显示 HH:mm:ss（用于文件完成时间，节省横向空间）
function formatClockTime(ms, tz) {
    if (!ms) return '';
    try {
        const date = new Date(ms);
        if (isNaN(date.getTime())) return '';
        return date.toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tz,
        });
    } catch (e) {
        return '';
    }
}

function formatDuration(ms) {
    if (ms === null || ms === undefined || ms < 0) return '—';
    const s = Math.floor(ms / 1000);
    if (s < 60) return `${s}秒`;
    if (s < 3600) {
        const m = Math.floor(s / 60);
        const sec = s % 60;
        return sec === 0 ? `${m}分` : `${m}分${sec}秒`;
    }
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (sec === 0 && m === 0) return `${h}小时`;
    if (sec === 0) return `${h}小时${m}分`;
    return `${h}小时${m}分${sec}秒`;
}

function formatSpeed(bytesPerSec) {
    if (!bytesPerSec || bytesPerSec === 0) return '—';
    if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / 1024 / 1024).toFixed(1)} MB/s`;
}

function formatETA(remainingBytes, bytesPerSec) {
    if (!bytesPerSec || bytesPerSec === 0 || remainingBytes <= 0) return '';
    const seconds = Math.round(remainingBytes / bytesPerSec);
    if (seconds < 60) return `${seconds}秒`;
    if (seconds < 3600) return `${Math.floor(seconds / 60)}分${seconds % 60}秒`;
    return `${Math.floor(seconds / 3600)}小时${Math.floor((seconds % 3600) / 60)}分`;
}

const FILE_STATUS_ICON = {
    [FILE_STATUS.PENDING]: '⏳',
    [FILE_STATUS.RUNNING]: '🔄',
    [FILE_STATUS.VERIFYING]: '🔍',
    [FILE_STATUS.SUCCESS]: '✅',
    [FILE_STATUS.FAILED]: '❌',
    [FILE_STATUS.CANCELLED]: '⏹️',
    [FILE_STATUS.SKIPPED]: '⏭️',
    [FILE_STATUS.PAUSED]: '⏸️',
};

const FILE_STATUS_COLOR = {
    [FILE_STATUS.PENDING]: 'text-gray-500',
    [FILE_STATUS.RUNNING]: 'text-blue-400',
    [FILE_STATUS.VERIFYING]: 'text-yellow-400',
    [FILE_STATUS.SUCCESS]: 'text-green-400',
    [FILE_STATUS.FAILED]: 'text-red-400',
    [FILE_STATUS.CANCELLED]: 'text-gray-500',
    [FILE_STATUS.SKIPPED]: 'text-yellow-400',
    [FILE_STATUS.PAUSED]: 'text-yellow-300',
};

const TASK_STATUS_ICON = {
    [TRANSFER_STATUS.PENDING]: '⏳',
    [TRANSFER_STATUS.RUNNING]: '🔄',
    [TRANSFER_STATUS.SUCCESS]: '✅',
    [TRANSFER_STATUS.PARTIAL]: '⚠️',
    [TRANSFER_STATUS.FAILED]: '❌',
    [TRANSFER_STATUS.CANCELLED]: '⏹️',
    [TRANSFER_STATUS.PAUSED]: '⏸️',
};

const TASK_STATUS_TEXT = {
    [TRANSFER_STATUS.PENDING]: '等待中',
    [TRANSFER_STATUS.RUNNING]: '进行中',
    [TRANSFER_STATUS.SUCCESS]: '已完成',
    [TRANSFER_STATUS.PARTIAL]: '部分完成',
    [TRANSFER_STATUS.FAILED]: '失败',
    [TRANSFER_STATUS.CANCELLED]: '已取消',
    [TRANSFER_STATUS.PAUSED]: '已暂停',
};

function TransferSpinner({ size = 12 }) {
    const delays = [0, -1.2, -0.4, -0.8];
    return (
        <span
            className="transfer-dots"
            style={{ width: size, height: size }}
            aria-hidden="true"
        >
            {delays.map((delay, index) => (
                <span
                    key={index}
                    className="transfer-dot"
                    style={{ animationDelay: `${delay}s` }}
                />
            ))}
        </span>
    );
}

function TransferPulseDots() {
    const delays = [0, -4, -2];
    return (
        <span className="transfer-pulse-dots" aria-hidden="true">
            {delays.map((delay, index) => (
                <span
                    key={index}
                    className="transfer-pulse-dot"
                    style={{ animationDelay: `${delay}s` }}
                />
            ))}
        </span>
    );
}

function isFinalStatus(status) {
    return (
        status === FILE_STATUS.SUCCESS ||
        status === FILE_STATUS.FAILED ||
        status === FILE_STATUS.CANCELLED
    );
}

function calcStats(entries) {
    let effectiveTotal = 0;
    let effectiveTransferred = 0;
    let successBytes = 0;

    let successCount = 0;
    let cancelledCount = 0;
    let failedCount = 0;
    let runningCount = 0;
    let pendingCount = 0;

    function handleFile(f) {
        const size = f.size || 0;

        if (f.status === FILE_STATUS.SUCCESS) {
            successCount++;
            successBytes += size;
            effectiveTotal += size;
            effectiveTransferred += size;
            return;
        }

        if (f.status === FILE_STATUS.CANCELLED) {
            cancelledCount++;
            return;
        }

        if (f.status === FILE_STATUS.FAILED) {
            failedCount++;
            effectiveTotal += size;
            effectiveTransferred += Math.min(f.transferredSize || 0, size);
            return;
        }

        if (f.status === FILE_STATUS.RUNNING || f.status === FILE_STATUS.VERIFYING) {
            runningCount++;
        } else {
            pendingCount++;
        }

        effectiveTotal += size;
        effectiveTransferred += Math.min(f.transferredSize || 0, size);
    }

    for (const entry of entries) {
        if (!entry.isDirectory) {
            handleFile(entry);
        } else if (entry.children) {
            for (const c of entry.children) {
                if (c.isDirectory) continue;
                handleFile(c);
            }
        }
    }

    return {
        effectiveTotal,
        effectiveTransferred,
        successBytes,
        successCount,
        cancelledCount,
        failedCount,
        runningCount,
        pendingCount,
    };
}

function useElementWidth(ref) {
    const [width, setWidth] = useState(0);

    useEffect(() => {
        const el = ref.current;
        if (!el) return;

        const update = () => {
            const w = el.getBoundingClientRect().width;
            setWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
        };

        update();

        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => update());
            ro.observe(el);
        } else {
            window.addEventListener('resize', update);
        }

        return () => {
            if (ro) ro.disconnect();
            else window.removeEventListener('resize', update);
        };
    }, [ref]);

    return width;
}

// ============================================================
// ChildRow
// ============================================================
const ChildRow = memo(function ChildRow({
    child,
    taskId,
    currentFile,
    currentFileRelPath,
    showPathColumn,
    tz,
}) {
    const cancelFile = useTransferStore((s) => s.cancelFile);
    const updateFileStatus = useTransferStore((s) => s.updateFileStatus);

    const childRel = child.relPath || child.name;
    const childName = child.name;

    const childDir = useMemo(() => {
        if (!childRel || childRel === childName) return '';
        const idx = childRel.lastIndexOf('/');
        if (idx <= 0) return '';
        return childRel.substring(0, idx);
    }, [childRel, childName]);

    const isChildRunning = child.status === FILE_STATUS.RUNNING;
    const isCurrent =
        isChildRunning &&
        (childRel === currentFileRelPath || childName === currentFile);

    const canCancel =
        !child.isDirectory &&
        (child.status === FILE_STATUS.PENDING ||
            child.status === FILE_STATUS.RUNNING ||
            child.status === FILE_STATUS.PAUSED);
    const canPause =
        !child.isDirectory &&
        (child.status === FILE_STATUS.PENDING ||
            child.status === FILE_STATUS.RUNNING);
    const canResume = !child.isDirectory && child.status === FILE_STATUS.PAUSED;
    const canRetryChild =
        !child.isDirectory &&
        (child.status === FILE_STATUS.FAILED || child.status === FILE_STATUS.CANCELLED);

    const childSize = child.size || 0;
    const childTransferred = child.transferredSize || 0;
    let childProgress = 0;
    if (childSize > 0) {
        childProgress = Math.min(
            100,
            Math.round((childTransferred / childSize) * 100)
        );
    } else if (child.status === FILE_STATUS.SUCCESS) {
        childProgress = 100;
    }

    const handlePauseChild = useCallback(async () => {
        await window.electronAPI.transferPauseFile({
            taskId,
            fileName: childName,
            relPath: child.relPath,
        });
        updateFileStatus(taskId, childName, FILE_STATUS.PAUSED, null, child.relPath);
    }, [taskId, childName, child.relPath, updateFileStatus]);

    const handleResumeChild = useCallback(async () => {
        await window.electronAPI.transferResumeFile({
            taskId,
            fileName: childName,
            relPath: child.relPath,
        });
        updateFileStatus(taskId, childName, FILE_STATUS.PENDING, null, child.relPath);
    }, [taskId, childName, child.relPath, updateFileStatus]);

    const handleRetryChild = useCallback(async () => {
        await window.electronAPI.transferResumeFile({
            taskId,
            fileName: childName,
            relPath: child.relPath,
        });
        updateFileStatus(taskId, childName, FILE_STATUS.PENDING, null, child.relPath);
    }, [taskId, childName, child.relPath, updateFileStatus]);

    const handleCancelChild = useCallback(async () => {
        await window.electronAPI.transferCancelFile({
            taskId,
            fileName: childName,
            relPath: child.relPath,
        });
        cancelFile(taskId, childName, child.relPath);
    }, [taskId, childName, child.relPath, cancelFile]);

    // 🔥 完成时间 / 进度 单元格
    const renderTimeOrProgress = () => {
        // 终态：优先用内存的 completedAt；没有（重启恢复）就用 DB 的 updatedAt
        if (isFinalStatus(child.status)) {
            const ts = child.completedAt
                || (child.updatedAt ? new Date(child.updatedAt).getTime() : null);
            const t = formatClockTime(ts, tz);
            return (
                <span
                    className="text-gray-400 self-center text-right whitespace-nowrap"
                    style={{ fontSize: '10px' }}
                    title={t ? `完成于 ${t}` : ''}
                >
                    {t || ''}
                </span>
            );
        }
        // 进行中：显示进度百分比
        if (child.status === FILE_STATUS.RUNNING || child.status === FILE_STATUS.VERIFYING) {
            return (
                <span
                    className="text-blue-300 self-center text-right whitespace-nowrap"
                    style={{ fontSize: '10px' }}
                >
                    {childProgress}%
                </span>
            );
        }
        // 未开始 / 其他：-
        return (
            <span
                className="text-gray-500 self-center text-right whitespace-nowrap"
                style={{ fontSize: '10px' }}
            >
                -
            </span>
        );
    };

    const nameColor =
        child.status === FILE_STATUS.SUCCESS ? 'text-gray-200' :
        child.status === FILE_STATUS.FAILED ? 'text-red-400' :
        child.status === FILE_STATUS.CANCELLED ? 'text-gray-500 line-through' :
        child.status === FILE_STATUS.RUNNING ? 'text-blue-300' :
        'text-gray-300';

    return (
        <div style={{ display: 'contents' }}>
            {showPathColumn && (
                <span
                    className={`font-mono truncate self-center ${
                        isCurrent ? 'text-sky-300' : 'text-gray-400'
                    }`}
                    style={{ fontSize: '10px' }}
                    title={childDir || '/'}
                >
                    {childDir || '/'}
                </span>
            )}

            <span
                className={`truncate self-center ${nameColor}`}
                style={{ fontSize: '11px' }}
                title={childRel}
            >
                {child.isDirectory ? '📁' : '📄'} {childName}
            </span>

            <span
                className="text-gray-400 self-center text-right whitespace-nowrap"
                style={{ fontSize: '10px' }}
            >
                {child.isDirectory ? '目录' : formatSize(childSize)}
            </span>

            {/* 🔥 完成时间 / 进度 */}
            {renderTimeOrProgress()}

            <span
                className={`self-center flex items-center justify-center ${
                    FILE_STATUS_COLOR[child.status] || 'text-gray-500'
                }`}
                style={{ fontSize: '11px' }}
            >
                {child.status === FILE_STATUS.RUNNING
                    ? <TransferSpinner size={12} />
                    : (FILE_STATUS_ICON[child.status] || '?')}
            </span>

            <span className="self-center flex items-center gap-1" style={{ fontSize: '11px' }}>
                {canPause && (
                    <button
                        onClick={handlePauseChild}
                        className="text-yellow-300 hover:text-yellow-200"
                        title="暂停此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="currentColor">
                            <rect x="2" y="1.5" width="2.2" height="7" rx="0.6" />
                            <rect x="5.8" y="1.5" width="2.2" height="7" rx="0.6" />
                        </svg>
                    </button>
                )}
                {canResume && (
                    <button
                        onClick={handleResumeChild}
                        className="text-green-400 hover:text-green-300"
                        title="继续此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                            <path d="M2 1.2l6.8 3.8-6.8 3.8V1.2z" />
                        </svg>
                    </button>
                )}
                {canRetryChild && (
                    <button
                        onClick={handleRetryChild}
                        className="text-emerald-300 hover:text-emerald-200"
                        title="重新传输此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="square" strokeLinejoin="miter">
                            <path d="M8.2 8.2V2H1.8V7.8" />
                            <path d="M0.7 6.6L1.8 7.8L2.9 6.6" />
                        </svg>
                    </button>
                )}
                {canCancel && (
                    <button
                        onClick={handleCancelChild}
                        className="text-red-400 hover:text-red-300"
                        title="取消此文件"
                    >
                        ✕
                    </button>
                )}
            </span>
        </div>
    );
}, (prev, next) => {
    if (prev.child !== next.child) return false;
    if (prev.taskId !== next.taskId) return false;
    if (prev.currentFile !== next.currentFile) return false;
    if (prev.currentFileRelPath !== next.currentFileRelPath) return false;
    if (prev.showPathColumn !== next.showPathColumn) return false;
    if (prev.tz !== next.tz) return false;
    return true;
});

// ============================================================
// EntryBlock
// ============================================================
const EntryBlock = memo(function EntryBlock({
    entry,
    taskId,
    currentFile,
    currentFileRelPath,
    showPathColumn,
    tz,
}) {
    const cancelFile = useTransferStore((s) => s.cancelFile);
    const updateFileStatus = useTransferStore((s) => s.updateFileStatus);
    const confirm = useConfirm();

    const [userExpanded, setUserExpanded] = useState(null);
    const [visibleChildCount, setVisibleChildCount] = useState(100);

    const isDir = entry.isDirectory;
    const childCount = entry.children.length;
    const visibleChildren = useMemo(
        () => entry.children.slice(0, visibleChildCount),
        [entry.children, visibleChildCount]
    );

    const isFinal = isFinalStatus(entry.status);
    const defaultExpanded = isFinal && childCount > 0;
    const expanded = userExpanded !== null ? userExpanded : defaultExpanded;

    const isEntryRunning =
        entry.status === FILE_STATUS.RUNNING ||
        entry.status === FILE_STATUS.PENDING;

    const canCancelEntry =
        entry.status === FILE_STATUS.PENDING ||
        entry.status === FILE_STATUS.RUNNING ||
        entry.status === FILE_STATUS.PAUSED;
    const canPauseEntry = !isDir && (
        entry.status === FILE_STATUS.PENDING ||
        entry.status === FILE_STATUS.RUNNING
    );
    const canResumeEntry = !isDir && entry.status === FILE_STATUS.PAUSED;
    const canRetryEntry = !isDir && (
        entry.status === FILE_STATUS.FAILED ||
        entry.status === FILE_STATUS.CANCELLED
    );

    const entryProgress = useMemo(() => {
        if (!isDir) {
            if (entry.size > 0) {
                return Math.min(
                    100,
                    Math.round(((entry.transferredSize || 0) / entry.size) * 100)
                );
            }
            return entry.status === FILE_STATUS.SUCCESS ? 100 : 0;
        }
        if (childCount > 0) {
            if (entry.size > 0) {
                return Math.min(
                    100,
                    Math.round(((entry.transferredSize || 0) / entry.size) * 100)
                );
            }
            const finished = entry.children.filter(
                (c) =>
                    c.status === FILE_STATUS.SUCCESS ||
                    c.status === FILE_STATUS.FAILED ||
                    c.status === FILE_STATUS.CANCELLED
            ).length;
            return Math.round((finished / childCount) * 100);
        }
        return entry.status === FILE_STATUS.SUCCESS ? 100 : 0;
    }, [entry, isDir, childCount]);

    const handleToggleExpand = useCallback(() => {
        setUserExpanded((prev) => {
            if (prev === null) return !defaultExpanded;
            return !prev;
        });
    }, [defaultExpanded]);

    const handleCancelEntry = useCallback(async () => {
        const ok = await confirm({
            title: '取消该条目',
            message: `确定要取消 "${entry.name}" 的传输？`,
            confirmText: '取消传输',
            cancelText: '返回',
            danger: true,
        });
        if (!ok) return;

        if (!isDir) {
            await window.electronAPI.transferCancelFile({
                taskId,
                fileName: entry.name,
                relPath: entry.relPath || entry.name,
            });
            cancelFile(taskId, entry.name, entry.relPath || entry.name);
            return;
        }

        for (const c of entry.children) {
            if (c.status === FILE_STATUS.SUCCESS) continue;
            if (c.status === FILE_STATUS.CANCELLED) continue;
            await window.electronAPI.transferCancelFile({
                taskId,
                fileName: c.name,
                relPath: c.relPath,
            });
            cancelFile(taskId, c.name, c.relPath);
        }
    }, [entry, isDir, taskId, cancelFile, confirm]);

    const entryRel = entry.relPath || entry.name;

    const handlePauseEntry = useCallback(async () => {
        await window.electronAPI.transferPauseFile({
            taskId,
            fileName: entry.name,
            relPath: entryRel,
        });
        updateFileStatus(taskId, entry.name, FILE_STATUS.PAUSED, null, entryRel);
    }, [taskId, entry.name, entryRel, updateFileStatus]);

    const handleResumeEntry = useCallback(async () => {
        await window.electronAPI.transferResumeFile({
            taskId,
            fileName: entry.name,
            relPath: entryRel,
        });
        updateFileStatus(taskId, entry.name, FILE_STATUS.PENDING, null, entryRel);
    }, [taskId, entry.name, entryRel, updateFileStatus]);

    const handleRetryEntry = useCallback(async () => {
        await window.electronAPI.transferResumeFile({
            taskId,
            fileName: entry.name,
            relPath: entryRel,
        });
        updateFileStatus(taskId, entry.name, FILE_STATUS.PENDING, null, entryRel);
    }, [taskId, entry.name, entryRel, updateFileStatus]);

    return (
        <div className="w-full box-border bg-[#26262b] rounded border border-[#3d3d3d]
                        overflow-hidden mb-1 last:mb-0">
            <div className="flex items-center gap-2 pl-1 pr-2 py-1.5 w-full min-w-0">
                {childCount > 0 ? (
                    <button
                        onClick={handleToggleExpand}
                        className="w-3 h-3 flex items-center justify-center flex-shrink-0
                                   text-gray-400 hover:text-white transition-colors
                                   -mr-2"
                        title={expanded ? '收起' : '展开'}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            className={`w-3 h-3 transition-transform ${expanded ? 'rotate-90' : ''}`}
                            fill="currentColor"
                        >
                            <path d="M6 4l4 4-4 4V4z" />
                        </svg>
                    </button>
                ) : (
                    <span className="w-3 h-3 flex-shrink-0 -mr-2" aria-hidden="true" />
                )}

                <span className="text-sm flex-shrink-0">
                    {isDir ? '📁' : '📄'}
                </span>

                <span
                    className={`text-xs truncate flex-1 min-w-0 ${
                        entry.status === FILE_STATUS.SUCCESS ? 'text-gray-300' :
                        entry.status === FILE_STATUS.FAILED ? 'text-red-400' :
                        entry.status === FILE_STATUS.CANCELLED ? 'text-gray-500 line-through' :
                        entry.status === FILE_STATUS.RUNNING ? 'text-blue-400' :
                        'text-gray-400'
                    }`}
                    title={entry.name}
                >
                    {entry.name}
                </span>

                {isDir ? (
                    <span className="text-[10px] text-gray-500 flex-shrink-0">
                        {childCount} 项 · {formatSize(entry.size)}
                    </span>
                ) : (
                    <span className="text-[10px] text-gray-500 flex-shrink-0">
                        {formatSize(entry.size)}
                    </span>
                )}

                <span
                    className={`text-xs flex-shrink-0 ${
                        FILE_STATUS_COLOR[entry.status] || 'text-gray-500'
                    }`}
                >
                    {entry.status === FILE_STATUS.RUNNING
                        ? <TransferPulseDots />
                        : (FILE_STATUS_ICON[entry.status] || '?')}
                </span>

                {canPauseEntry && (
                    <button
                        onClick={handlePauseEntry}
                        className="flex-shrink-0 text-yellow-300 hover:text-yellow-200
                                   w-4 h-4 flex items-center justify-center rounded
                                   hover:bg-yellow-500/20 transition-colors"
                        title="暂停此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="currentColor">
                            <rect x="2" y="1.5" width="2.2" height="7" rx="0.6" />
                            <rect x="5.8" y="1.5" width="2.2" height="7" rx="0.6" />
                        </svg>
                    </button>
                )}
                {canResumeEntry && (
                    <button
                        onClick={handleResumeEntry}
                        className="flex-shrink-0 text-green-400 hover:text-green-300
                                   w-4 h-4 flex items-center justify-center rounded
                                   hover:bg-green-500/20 transition-colors"
                        title="继续此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                            <path d="M2 1.2l6.8 3.8-6.8 3.8V1.2z" />
                        </svg>
                    </button>
                )}
                {canRetryEntry && (
                    <button
                        onClick={handleRetryEntry}
                        className="flex-shrink-0 text-emerald-300 hover:text-emerald-200
                                   w-4 h-4 flex items-center justify-center rounded
                                   hover:bg-emerald-500/20 transition-colors"
                        title="重新传输此文件"
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="square" strokeLinejoin="miter">
                            <path d="M8.2 8.2V2H1.8V7.8" />
                            <path d="M0.7 6.6L1.8 7.8L2.9 6.6" />
                        </svg>
                    </button>
                )}
                {canCancelEntry && (
                    <button
                        onClick={handleCancelEntry}
                        className="flex-shrink-0 text-red-400 hover:text-red-300 text-xs
                                   w-4 h-4 flex items-center justify-center rounded
                                   hover:bg-red-500/20 transition-colors"
                        title="取消此条目"
                    >
                        ✕
                    </button>
                )}
            </div>

            {isEntryRunning && entryProgress > 0 && entryProgress < 100 && (
                <div className="px-2 pb-1.5">
                    <div className="w-full h-0.5 bg-[#3d3d3d] rounded-full overflow-hidden">
                        <div
                            className="h-full bg-[#4a90d9] rounded-full transition-all duration-200"
                            style={{ width: `${entryProgress}%` }}
                        />
                    </div>
                </div>
            )}

            {expanded && childCount > 0 && (
                <div
                    className="border-t border-[#3d3d3d] px-2 py-1
                                max-h-[300px] overflow-y-auto overflow-x-hidden"
                    style={{
                        display: 'grid',
                        gridTemplateColumns: showPathColumn
                            ? 'minmax(60px, 30%) 1fr auto auto auto auto'
                            : '1fr auto auto auto auto',
                        columnGap: '8px',
                        rowGap: '3px',
                    }}
                >
                    {visibleChildren.map((child, idx) => (
                        <ChildRow
                            key={child.id || `${child.relPath || child.name}_${idx}`}
                            child={child}
                            taskId={taskId}
                            currentFile={currentFile}
                            currentFileRelPath={currentFileRelPath}
                            showPathColumn={showPathColumn}
                            tz={tz}
                        />
                    ))}
                    {childCount > visibleChildCount && (
                        <button
                            type="button"
                            onClick={() => setVisibleChildCount((count) => count + 100)}
                            className="mt-1 mb-1 text-[10px] text-[#6ab0ff] hover:text-white
                                       bg-[#2a2a2e] hover:bg-[#3a3a40] border border-[#3d3d3d]
                                       rounded py-1 transition-colors"
                            style={{ gridColumn: '1 / -1' }}
                        >
                            显示更多（剩余 {childCount - visibleChildCount} 项）
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}, (prev, next) => {
    if (prev.entry !== next.entry) return false;
    if (prev.taskId !== next.taskId) return false;
    if (prev.entry.status !== next.entry.status) return false;
    if (prev.showPathColumn !== next.showPathColumn) return false;
    if (prev.tz !== next.tz) return false;

    const prevActive =
        prev.entry.status === FILE_STATUS.RUNNING ||
        prev.entry.status === FILE_STATUS.PENDING;

    if (prevActive) {
        if (prev.currentFile !== next.currentFile) return false;
        if (prev.currentFileRelPath !== next.currentFileRelPath) return false;
    }
    return true;
});

// ============================================================
// TransferItem
// ============================================================
function TransferItem({ task, onResume, onDiscard }) {
    const cancelTask = useTransferStore((s) => s.cancelTask);
    const pauseTask = useTransferStore((s) => s.pauseTask);
    const retryTask = useTransferStore((s) => s.retryTask);
    const removeTask = useTransferStore((s) => s.removeTask);
    const confirm = useConfirm();
    const toast = useToast();
    const tz = useTimezone();

    const {
        id, direction, entries, targetPath, sourcePath,
        totalBytes, transferredBytes,
        bytesPerSecond, currentFile, currentFileRelPath,
        status, error, createdAt, completedAt,
    } = task;

    const rootRef = useRef(null);
    const taskWidth = useElementWidth(rootRef);

    const showPathColumn = taskWidth >= 480;

    const stats = useMemo(() => getTaskStats(task), [entries]);

    const entryCount = entries.length;

    const {
        effectiveTotal,
        effectiveTransferred,
        successBytes,
        successCount,
        cancelledCount,
        failedCount,
    } = useMemo(() => calcStats(entries), [entries]);

    const progress = useMemo(() => {
        if (effectiveTotal > 0) {
            return Math.min(
                100,
                Math.round((effectiveTransferred / effectiveTotal) * 100)
            );
        }
        if (entryCount > 0) {
            const finishedEntries = entries.filter(
                (e) =>
                    e.status === FILE_STATUS.SUCCESS ||
                    e.status === FILE_STATUS.FAILED ||
                    e.status === FILE_STATUS.CANCELLED
            ).length;
            return Math.round((finishedEntries / entryCount) * 100);
        }
        return 0;
    }, [effectiveTotal, effectiveTransferred, entries, entryCount]);

    const startTimeText = useMemo(() => {
        return formatStartTime(createdAt, tz);
    }, [createdAt, tz]);

    const durationMs = useMemo(() => {
        if (!completedAt || !createdAt) return null;
        return Math.max(0, completedAt - createdAt);
    }, [completedAt, createdAt]);

    const isDownload = direction === 'download';
    const directionText = isDownload ? '下载到本地' : '上传到远程';

    const headerBgClass = isDownload
        ? 'bg-sky-500/25'
        : 'bg-orange-500/25';

    const headerTextClass = isDownload ? 'text-sky-100' : 'text-orange-100';
    const headerSubTextClass = isDownload ? 'text-sky-200/80' : 'text-orange-200/80';
    const pathTextClass = isDownload ? 'text-sky-300' : 'text-orange-300';
    const speedTextClass = isDownload ? 'text-sky-400/80' : 'text-orange-400/80';

    const isRunning = status === TRANSFER_STATUS.RUNNING || status === TRANSFER_STATUS.PENDING;
    const isPaused = status === TRANSFER_STATUS.PAUSED;
    const isFinished = !isRunning && !isPaused;
    const canRetry = isFinished;

    const handleCancelTask = useCallback(async () => {
        const ok = await confirm({
            title: '取消传输任务',
            message: '未完成的临时文件将被删除，已完成的文件会保留。',
            confirmText: '取消任务',
            cancelText: '再想想',
            danger: true,
        });
        if (!ok) return;

        await window.electronAPI.transferCancel(id);
        cancelTask(id);
    }, [id, cancelTask, confirm]);

    const handlePauseTask = useCallback(async () => {
        try {
            const res = await window.electronAPI.transferPause({ taskId: id });
            if (!res?.success) {
                toast.error(`暂停失败: ${res?.error || '未知错误'}`);
                return;
            }
            pauseTask(id);
        } catch (e) {
            toast.error(`暂停异常: ${e.message}`);
        }
    }, [id, pauseTask, toast]);

    const handleRetryTask = useCallback(async () => {
        const ok = await confirm({
            title: '重新传输',
            message: '将重新传输该任务的全部文件，并用源文件覆盖目标目录中的同名文件。\n\n确定继续吗？',
            confirmText: '覆盖并重新传输',
            cancelText: '取消',
            danger: true,
        });
        if (!ok) return;

        try {
            const res = await window.electronAPI.transferRetry({ taskId: id });
            if (!res?.success) {
                toast.error(`重新传输失败: ${res?.error || '未知错误'}`);
                return;
            }
            retryTask(id);
        } catch (e) {
            toast.error(`重新传输异常: ${e.message}`);
        }
    }, [id, retryTask, toast, confirm]);

    const handleRemove = useCallback(async () => {
        try {
            await window.electronAPI.transferHideTasks({ taskIds: [id] });
        } catch (e) {
            console.error('❌ [TransferItem] 隐藏任务失败:', e);
        }
        removeTask(id);
    }, [id, removeTask]);

    const handleResume = useCallback(() => {
        if (onResume) onResume(id);
    }, [onResume, id]);

    const handleDiscard = useCallback(() => {
        if (onDiscard) onDiscard(id);
    }, [onDiscard, id]);

    const effectiveRemaining = Math.max(0, effectiveTotal - effectiveTransferred);
    const eta = isRunning ? formatETA(effectiveRemaining, bytesPerSecond) : '';

    const isCancelledTask = status === TRANSFER_STATUS.CANCELLED;
    const hasCancelledFile = cancelledCount > 0;
    const hasSuccessFile = successCount > 0;

    const showSummary =
        isCancelledTask ||
        hasCancelledFile ||
        (hasSuccessFile && isFinished);

    const summaryParts = [];
    if (hasSuccessFile) summaryParts.push(`✅ 已完成 ${successCount} 项`);
    if (hasCancelledFile) summaryParts.push(`⏹️ 已取消 ${cancelledCount} 项`);
    const summaryText = summaryParts.join('，');

    const summarySize =
        effectiveTotal > 0
            ? `（${formatSize(successBytes)} / ${formatSize(effectiveTotal)}）`
            : '';

    // 上传：源路径在本地；下载：源路径在远程
    const localDirPath = isDownload ? targetPath : sourcePath;
    const remoteDirPath = isDownload ? sourcePath : targetPath;

    const openPath = useCallback((side, path) => {
        if (!path) return;
        window.dispatchEvent(new CustomEvent('bioslurm-transfer-navigate-path', {
            detail: { side, path },
        }));
    }, []);


    return (
        <div
            ref={rootRef}
            className={`w-full box-border border border-[#3d3d3d] rounded
                       bg-[#1a1a1e] mx-1 my-1.5 overflow-hidden ${isPaused ? 'transfer-paused' : ''}`}
        >
            <div className={`flex items-center gap-2 px-2 py-1.5
                            w-full min-w-0 ${headerBgClass}`}>
                <span className={`text-xs font-semibold flex-shrink-0 ${headerTextClass}`}>
                    {directionText}
                </span>

                <span
                    className={`text-[10px] flex-shrink-0 ${headerSubTextClass}`}
                    title="开始时间"
                >
                    {startTimeText}
                </span>

                <span className="flex-1 min-w-0" />

                <span className={`text-[10px] flex-shrink-0 ${headerTextClass}`}>
                    {progress}%
                </span>

                <span
                    className="text-base flex-shrink-0 flex items-center justify-center"
                    title={TASK_STATUS_TEXT[status] || status}
                >
                    {status === TRANSFER_STATUS.RUNNING
                        ? <TransferSpinner size={14} />
                        : (TASK_STATUS_ICON[status] || '❓')}
                </span>

                {isRunning && (
                    <>
                        <button
                            onClick={handlePauseTask}
                            className={`text-xs flex-shrink-0
                                       w-5 h-5 flex items-center justify-center rounded
                                       transition-colors ${
                                           isDownload
                                               ? 'text-sky-100 hover:text-white hover:bg-sky-500/30'
                                               : 'text-orange-100 hover:text-white hover:bg-orange-500/30'
                                       }`}
                            title="暂停任务"
                        >
                            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="currentColor">
                                <rect x="2" y="1.5" width="2.2" height="7" rx="0.6" />
                                <rect x="5.8" y="1.5" width="2.2" height="7" rx="0.6" />
                            </svg>
                        </button>
                        <button
                            onClick={handleCancelTask}
                            className={`text-xs flex-shrink-0
                                       w-5 h-5 flex items-center justify-center rounded
                                       transition-colors ${
                                           isDownload
                                               ? 'text-sky-100 hover:text-white hover:bg-sky-500/30'
                                               : 'text-orange-100 hover:text-white hover:bg-orange-500/30'
                                       }`}
                            title="取消整个任务"
                        >
                            ✕
                        </button>
                    </>
                )}

                {isPaused && (
                    <>
                        <button
                            onClick={handleResume}
                            className="w-5 h-5 flex items-center justify-center flex-shrink-0 rounded
                                       text-green-400 hover:text-green-300 bg-green-500/10 hover:bg-green-500/20 transition-colors"
                            title="继续传输"
                        >
                            <svg viewBox="0 0 10 10" className="w-4 h-4" fill="currentColor">
                                <path d="M2 1.2l6.8 3.8-6.8 3.8V1.2z" />
                            </svg>
                        </button>
                        <button
                            onClick={handleDiscard}
                            className="w-5 h-5 flex items-center justify-center flex-shrink-0 rounded
                                       text-red-400 hover:text-red-300 bg-red-500/10 hover:bg-red-500/20 transition-colors"
                            title="放弃任务"
                        >
                            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                                <path d="M2 2l6 6M8 2L2 8" />
                            </svg>
                        </button>
                    </>
                )}

                {isFinished && (
                    <div className="-ml-1 flex items-center gap-1 flex-shrink-0">
                        {canRetry && (
                            <button
                                onClick={handleRetryTask}
                                className={`text-xs flex-shrink-0
                                           w-5 h-5 flex items-center justify-center rounded
                                           transition-colors ${
                                               isDownload
                                                   ? 'text-sky-200/70 hover:text-white hover:bg-sky-500/30'
                                                   : 'text-orange-200/70 hover:text-white hover:bg-orange-500/30'
                                           }`}
                                title="重新传输任务（会覆盖目标文件）"
                            >
                                <svg viewBox="0 0 10 10" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.1" strokeLinecap="square" strokeLinejoin="miter">
                                    <path d="M8.2 8.2V2H1.8V7.8" />
                                    <path d="M0.7 6.6L1.8 7.8L2.9 6.6" />
                                </svg>
                            </button>
                        )}
                        <button
                            onClick={handleRemove}
                            className={`text-xs flex-shrink-0
                                       w-5 h-5 flex items-center justify-center rounded
                                       transition-colors ${
                                           isDownload
                                               ? 'text-sky-200/70 hover:text-white hover:bg-sky-500/30'
                                               : 'text-orange-200/70 hover:text-white hover:bg-orange-500/30'
                                       }`}
                            title="从列表移除"
                        >
                            ✕
                        </button>
                    </div>
                )}
            </div>

            <div className="px-2 pt-1">
                <div className="select-text text-[10px] leading-tight flex flex-wrap items-center gap-x-1">
                    {localDirPath ? (
                        <button
                            type="button"
                            onClick={() => openPath('local', localDirPath)}
                            className={`text-left break-all hover:underline cursor-pointer ${pathTextClass}`}
                            title={`在本地主机打开：${localDirPath}`}
                        >
                            {localDirPath}
                        </button>
                    ) : (
                        <span className={pathTextClass}>—</span>
                    )}
                    <span className={pathTextClass}>→</span>
                    {remoteDirPath ? (
                        <button
                            type="button"
                            onClick={() => openPath('remote', remoteDirPath)}
                            className={`text-left break-all hover:underline cursor-pointer ${pathTextClass}`}
                            title={`在远程主机打开：${remoteDirPath}`}
                        >
                            {remoteDirPath}
                        </button>
                    ) : (
                        <span className={pathTextClass}>—</span>
                    )}
                </div>
            </div>

            <div className="px-2 pt-0.5 pb-1">
                {showSummary ? (
                    <div className={`text-[10px] leading-tight ${speedTextClass} break-all`}>
                        {summaryText || (isCancelledTask ? '⏹️ 已取消' : '')}
                        {summarySize && (
                            <span className="ml-1 opacity-70">{summarySize}</span>
                        )}
                        {durationMs !== null && (
                            <span className="ml-1 opacity-70">
                                · 用时 {formatDuration(durationMs)}
                            </span>
                        )}
                    </div>
                ) : effectiveTotal > 0 ? (
                    <div className={`text-[10px] leading-tight ${speedTextClass} break-all`}>
                        <span title="已传输 / 总大小">
                            {formatSize(effectiveTransferred)} / {formatSize(effectiveTotal)}
                        </span>
                        {isRunning && (bytesPerSecond > 0 || eta) && (
                            <span>
                                （
                                {formatSpeed(bytesPerSecond)}
                                {eta && `, 剩余 ${eta}`}
                                ）
                            </span>
                        )}
                    </div>
                ) : null}
            </div>

            <div className="px-2 py-1.5 flex flex-wrap gap-1">
                {entries.map((entry) => (
                    <div
                        key={entry.id || entry.name}
                        className={
                            entry.isDirectory
                                ? 'w-full'
                                : 'max-w-[220px]'
                        }
                    >
                        <EntryBlock
                            entry={entry}
                            taskId={task.id}
                            currentFile={currentFile}
                            currentFileRelPath={currentFileRelPath}
                            showPathColumn={showPathColumn}
                            tz={tz}
                        />
                    </div>
                ))}
            </div>

            {error && (
                <div className="select-text text-xs text-red-400 px-2 pb-1.5 truncate" title={error}>
                    {error}
                </div>
            )}
        </div>
    );
}

export default memo(TransferItem, (prev, next) => {
    if (prev.task === next.task) {
        return (
            prev.onResume === next.onResume &&
            prev.onDiscard === next.onDiscard
        );
    }

    const p = prev.task;
    const n = next.task;

    if (p.id !== n.id) return false;
    if (p.status !== n.status) return false;
    if (p.entries !== n.entries) return false;
    if (p.currentFile !== n.currentFile) return false;
    if (p.currentFileRelPath !== n.currentFileRelPath) return false;
    if (p.transferredBytes !== n.transferredBytes) return false;
    if (p.bytesPerSecond !== n.bytesPerSecond) return false;
    if (p.createdAt !== n.createdAt) return false;
    if (p.completedAt !== n.completedAt) return false;

    return (
        prev.onResume === next.onResume &&
        prev.onDiscard === next.onDiscard
    );
});