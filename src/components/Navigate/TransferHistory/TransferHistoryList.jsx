// src/components/Navigate/TransferHistory/TransferHistoryList.jsx
import { memo, useMemo, useState, useRef, useEffect, useCallback } from 'react';
import i18n from '../../../i18n';
import { useTranslation } from 'react-i18next';

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(iso) {
    if (!iso) return '—';
    try {
        const d = new Date(iso);
        if (isNaN(d.getTime())) return iso;
        const pad = (n) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    } catch (e) {
        return iso;
    }
}

const STATUS_ICON = {
    success: '✅',
    failed: '❌',
    partial: '⚠️',
    cancelled: '⏹️',
    paused: '⏸️',
    running: '🔄',
    pending: '⏳',
    skipped: '⏭️',
    verifying: '🔍',
};

const STATUS_COLOR = {
    success: 'text-[#2d7a2d]',
    failed: 'text-[#b03030]',
    partial: 'text-[#c47a2a]',
    cancelled: 'text-[#888888]',
    paused: 'text-[#c47a2a]',
    running: 'text-[#4a90d9]',
    pending: 'text-[#888888]',
    skipped: 'text-[#c47a2a]',
    verifying: 'text-[#c47a2a]',
};

const STRIPE_BG = ['bg-white', 'bg-[#f6f7f9]'];
const STRIPE_HOVER = ['hover:bg-[#f0f4fa]', 'hover:bg-[#eef2f8]'];
const ROW_HEIGHT = 30;
const OVERSCAN = 12;
const HEADER_HEIGHT = 34;

async function copyToClipboard(text) {
    if (!text || text === '—') return false;
    try {
        const res = await window.electronAPI?.clipboardWriteText?.(text);
        if (res?.success) return true;
    } catch (e) {}
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch (e) {}
    return false;
}

function CopyToast({ x, y, text }) {
    const { t } = useTranslation();
    return (
        <div
            className="fixed z-[999999] px-2 py-1 rounded text-[11px] text-white
                       bg-black/80 pointer-events-none select-none whitespace-nowrap"
            style={{ left: x + 8, top: y + 8 }}
        >
            {text}
        </div>
    );
}

const COLUMNS = [
    { key: 'select', get label() { return i18n.t('transferHistory.colSelect'); }, width: 34, minWidth: 34, align: 'center', resizable: false },
    { key: 'direction', get label() { return i18n.t('transferHistory.colDirection'); }, width: 54, minWidth: 44, align: 'left', resizable: true },
    { key: 'user', get label() { return i18n.t('transferHistory.colUser'); }, width: 84, minWidth: 60, align: 'left', resizable: true },
    { key: 'name', get label() { return i18n.t('transferHistory.colName'); }, width: 180, minWidth: 100, align: 'left', resizable: true },
    { key: 'size', get label() { return i18n.t('transferHistory.colSize'); }, width: 80, minWidth: 60, align: 'right', resizable: true },
    { key: 'status', get label() { return i18n.t('transferHistory.colStatus'); }, width: 44, minWidth: 36, align: 'center', resizable: true },
    { key: 'source', get label() { return i18n.t('transferHistory.colSource'); }, width: null, minWidth: 120, align: 'left', resizable: true, flex: true },
    { key: 'target', get label() { return i18n.t('transferHistory.colTarget'); }, width: null, minWidth: 120, align: 'left', resizable: true, flex: true },
    { key: 'time', get label() { return i18n.t('transferHistory.colTime'); }, width: 128, minWidth: 110, align: 'left', resizable: true },
    { key: 'op', get label() { return i18n.t('transferHistory.colOp'); }, width: 40, minWidth: 36, align: 'center', resizable: false },
];

// 🔥 默认宽度（只在挂载时用一次，之后由 colRefs 直接操作 DOM）
const DEFAULT_WIDTHS = COLUMNS.reduce((acc, c) => {
    if (c.width != null) acc[c.key] = c.width;
    return acc;
}, {});

function prepareRows(rows) {
    const out = [];
    let taskIndex = -1;
    let lastTaskId = null;
    let lastTaskHadRow = false;

    for (const r of rows) {
        const tid = r.task_id || '';
        if (tid !== lastTaskId) {
            taskIndex++;
            lastTaskId = tid;
            lastTaskHadRow = false;
        }
        out.push({
            ...r,
            _taskIndex: taskIndex,
            _isTaskFirst: !lastTaskHadRow,
        });
        lastTaskHadRow = true;
    }

    return out;
}

// ============================================================
// 主列表
// ============================================================
function TransferHistoryList({
    rows,
    loading,
    selectedTaskIds,
    onToggleSelect,
    onDelete,
}) {
    const { t } = useTranslation();
    const prepared = useMemo(() => prepareRows(rows || []), [rows]);
    const scrollRef = useRef(null);
    const [viewport, setViewport] = useState({ scrollTop: 0, height: 600 });

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        let frame = 0;
        const updateViewport = () => {
            setViewport((previous) => (previous.height === el.clientHeight ? previous : { ...previous, height: el.clientHeight }));
        };
        const handleScroll = () => {
            if (frame) return;
            frame = requestAnimationFrame(() => {
                frame = 0;
                setViewport((previous) => ({ ...previous, scrollTop: el.scrollTop }));
            });
        };
        updateViewport();
        el.addEventListener('scroll', handleScroll, { passive: true });
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateViewport) : null;
        observer?.observe(el);
        return () => {
            el.removeEventListener('scroll', handleScroll);
            if (frame) cancelAnimationFrame(frame);
            observer?.disconnect();
        };
    }, []);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return;
        el.scrollTop = 0;
        setViewport((previous) => ({ ...previous, scrollTop: 0 }));
    }, [rows]);

    const virtualRows = useMemo(() => {
        const start = Math.max(0, Math.floor((viewport.scrollTop - HEADER_HEIGHT) / ROW_HEIGHT) - OVERSCAN);
        const end = Math.min(
            prepared.length,
            Math.ceil((viewport.scrollTop + viewport.height - HEADER_HEIGHT) / ROW_HEIGHT) + OVERSCAN
        );
        return {
            start,
            end,
            topPadding: start * ROW_HEIGHT,
            bottomPadding: Math.max(0, (prepared.length - end) * ROW_HEIGHT),
            rows: prepared.slice(start, end),
        };
    }, [prepared, viewport]);

    // 🔥 列宽 state —— 只在拖动结束时同步一次
    const [widths, setWidths] = useState(DEFAULT_WIDTHS);
    const isResizingRef = useRef(false);
    const resizingColRef = useRef(null);
    const colRefs = useRef({});           // colKey -> <col> DOM

    const [isResizing, setIsResizing] = useState(false);  // 只用于视觉反馈

    const [copyToast, setCopyToast] = useState(null);
    const copyToastTimerRef = useRef(null);

    const showCopyToast = useCallback((x, y, text) => {
        setCopyToast({ x, y, text });
        if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current);
        copyToastTimerRef.current = setTimeout(() => {
            setCopyToast(null);
            copyToastTimerRef.current = null;
        }, 1200);
    }, []);

    useEffect(() => {
        return () => {
            if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current);
        };
    }, []);

    // ============================================================
    // 🔥 列宽拖动：拖动期间直接改 DOM，松开才 setState
    // ============================================================
    const handleResizeStart = useCallback((colKey, e) => {
        e.preventDefault();
        e.stopPropagation();

        const col = COLUMNS.find((c) => c.key === colKey);
        if (!col || !col.resizable) return;

        const colEl = colRefs.current[colKey];
        if (!colEl) return;

        // 起始宽度：优先 DOM 实际宽度，其次 state，最后默认值
        const startWidth = colEl.getBoundingClientRect().width
            || widths[colKey]
            || col.width
            || 120;
        const startX = e.clientX;
        const minWidth = col.minWidth || 40;

        isResizingRef.current = true;
        resizingColRef.current = colKey;
        setIsResizing(true);

        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        let rafId = null;
        let pendingWidth = null;
        let lastWidth = startWidth;

        const flush = () => {
            rafId = null;
            if (pendingWidth == null) return;
            colEl.style.width = `${pendingWidth}px`;
            pendingWidth = null;
        };

        const onMove = (moveEvent) => {
            const delta = moveEvent.clientX - startX;
            const next = Math.max(minWidth, startWidth + delta);
            lastWidth = next;
            pendingWidth = next;
            // 🔥 rAF 合并，同一帧内多次 move 只改一次 DOM
            if (rafId == null) rafId = requestAnimationFrame(flush);
        };

        const onUp = () => {
            if (rafId != null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            if (pendingWidth != null) {
                colEl.style.width = `${pendingWidth}px`;
            }

            // 🔥 只在这里 setState 一次
            setWidths((prev) => ({ ...prev, [colKey]: lastWidth }));
            setIsResizing(false);

            isResizingRef.current = false;
            resizingColRef.current = null;

            document.body.style.cursor = '';
            document.body.style.userSelect = '';

            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    }, [widths]);

    // ============================================================
    // 复制
    // ============================================================
    const handleCopyCell = useCallback(async (e, value) => {
        if (!value || value === '—') return;
        const sel = window.getSelection();
        if (sel && sel.toString().length > 0) return;

        const ok = await copyToClipboard(value);
        showCopyToast(e.clientX, e.clientY, ok ? t('transferHistory.copied') : t('transferHistory.copyFailed'));
    }, [showCopyToast]);

    if (loading) {
        return (
            <div className="flex-1 flex items-center justify-center text-sm text-[#888888]">
                <svg className="animate-spin h-4 w-4 mr-2 text-[#4a90d9]"
                     viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10"
                            stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                {t('transferHistory.loading')}
            </div>
        );
    }

    if (!rows || rows.length === 0) {
        return (
            <div className="flex-1 flex items-center justify-center text-sm text-[#888888]">
                <div className="text-center select-none">
                    <div className="text-4xl mb-2">📭</div>
                    <div>{t('transferHistory.noHistory')}</div>
                    <div className="text-xs text-[#aaaaaa] mt-1">
                        {t('transferHistory.noHistoryHint')}
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div ref={scrollRef} className="flex-1 min-h-0 overflow-auto
                        [&::-webkit-scrollbar]:w-2
                        [&::-webkit-scrollbar]:h-2
                        [&::-webkit-scrollbar-track]:bg-transparent
                        [&::-webkit-scrollbar-thumb]:bg-[#c0c0c0]
                        [&::-webkit-scrollbar-thumb]:rounded-full
                        [&::-webkit-scrollbar-thumb:hover]:bg-[#a0a0a0]
                        [scrollbar-width:thin]
                        [scrollbar-color:#c0c0c0_transparent]">
            <table className="w-full text-[12px] border-collapse table-fixed">
                <colgroup>
                    {COLUMNS.map((col) => {
                        if (col.flex) {
                            // 弹性列不设宽度
                            return (
                                <col
                                    key={col.key}
                                    ref={(el) => {
                                        if (el) colRefs.current[col.key] = el;
                                        else delete colRefs.current[col.key];
                                    }}
                                />
                            );
                        }
                        return (
                            <col
                                key={col.key}
                                ref={(el) => {
                                    if (el) colRefs.current[col.key] = el;
                                    else delete colRefs.current[col.key];
                                }}
                                style={{ width: `${widths[col.key] ?? col.width}px` }}
                            />
                        );
                    })}
                </colgroup>

                <thead className="sticky top-0 z-20 whitespace-nowrap">
                    <tr className="bg-[#e8e8e8] border-b border-[#d0d0d0]
                                   text-[#555555] font-medium">
                        {COLUMNS.map((col) => (
                            <th
                                key={col.key}
                                className={`relative px-2 py-2 select-none
                                            ${col.align === 'center' ? 'text-center' :
                                              col.align === 'right' ? 'text-right' : 'text-left'}`}
                                title={col.label}
                            >
                                {col.label}

                                {col.resizable && (
                                    <div
                                        className={`absolute top-0 right-0 h-full w-2 cursor-col-resize
                                                    flex items-center justify-center group
                                                    ${isResizing && resizingColRef.current === col.key
                                                        ? 'bg-[#4a90d9]/20'
                                                        : 'hover:bg-[#4a90d9]/10'}`}
                                        onMouseDown={(e) => handleResizeStart(col.key, e)}
                                        onClick={(e) => e.stopPropagation()}
                                    >
                                        <div
                                            className={`w-px h-2/3 transition-colors ${
                                                isResizing && resizingColRef.current === col.key
                                                    ? 'bg-[#4a90d9]'
                                                    : 'bg-[#c0c0c0] group-hover:bg-[#4a90d9]'
                                            }`}
                                        />
                                    </div>
                                )}
                            </th>
                        ))}
                    </tr>
                </thead>

                <tbody>
                    {virtualRows.topPadding > 0 && (
                        <tr style={{ height: virtualRows.topPadding }}>
                            <td colSpan={COLUMNS.length} className="p-0" />
                        </tr>
                    )}
                    {virtualRows.rows.map((row, idx) => (
                        <Row
                            key={`${row.task_id}__${row.file_id || virtualRows.start + idx}`}
                            row={row}
                            selected={selectedTaskIds.has(row.task_id)}
                            onToggleSelect={() => onToggleSelect(row.task_id)}
                            onDelete={() => onDelete(row.task_id)}
                            onCopyCell={handleCopyCell}
                        />
                    ))}
                    {virtualRows.bottomPadding > 0 && (
                        <tr style={{ height: virtualRows.bottomPadding }}>
                            <td colSpan={COLUMNS.length} className="p-0" />
                        </tr>
                    )}
                </tbody>
            </table>

            {copyToast && (
                <CopyToast x={copyToast.x} y={copyToast.y} text={copyToast.text} />
            )}
        </div>
    );
}

// ============================================================
// 单行
// ============================================================
const Row = memo(function Row({ row, selected, onToggleSelect, onDelete, onCopyCell }) {
    const {
        _taskIndex,
        _isTaskFirst,
        task_direction,
        server_user_uuid,
        file_name,
        is_directory,
        size,
        file_status,
        file_source_path,
        file_target_path,
        file_updated_at,
        task_updated_at,
        task_created_at,
    } = row;

    const bg = STRIPE_BG[_taskIndex % 2];
    const hoverBg = STRIPE_HOVER[_taskIndex % 2];

    const topBorder = _isTaskFirst && _taskIndex > 0
        ? 'border-t-2 border-[#d0d0d0]'
        : 'border-t border-[#ececec]';

    const showTaskFields = _isTaskFirst;

    const dirLabel = task_direction === 'download' ? i18n.t('transferHistory.download') : i18n.t('transferHistory.upload');
    const dirColor = task_direction === 'download'
        ? 'text-[#2d6a9e]'
        : 'text-[#c47a2a]';

    const userUuidShort = server_user_uuid
        ? String(server_user_uuid).slice(0, 8)
        : '—';

    const fileStatusVal = file_status || 'pending';
    const statusIcon = STATUS_ICON[fileStatusVal] || '❓';
    const statusCls = STATUS_COLOR[fileStatusVal] || 'text-[#666666]';
    const isDir = !!is_directory;

    const copyableCls = 'cursor-copy hover:bg-[#e8f0fe]/50 transition-colors';

    return (
        <tr style={{ height: `${ROW_HEIGHT}px` }} className={`${topBorder} ${bg} ${hoverBg} transition-colors`}>
            <td className="px-2 py-1.5 text-center align-middle">
                <input
                    type="checkbox"
                    checked={selected}
                    onChange={onToggleSelect}
                    onClick={(e) => e.stopPropagation()}
                    className="w-3.5 h-3.5 accent-[#4a90d9] cursor-pointer"
                />
            </td>

            <td className={`px-2 py-1.5 align-middle whitespace-nowrap ${dirColor}`}>
                {showTaskFields ? <span title={dirLabel}>{dirLabel}</span> : null}
            </td>

            <td
                className="px-2 py-1.5 align-middle font-mono text-[#666666] whitespace-nowrap"
                title={server_user_uuid || ''}
            >
                {showTaskFields ? userUuidShort : ''}
            </td>

            <td
                className={`px-2 py-1.5 align-middle text-[#333333] truncate ${copyableCls}`}
                title={`${file_name || ''}\n\n${i18n.t('transferHistory.clickCopy')}`}
                onClick={(e) => onCopyCell(e, file_name)}
            >
                <span className="inline-flex items-center gap-1 max-w-full">
                    <span className="flex-shrink-0">{isDir ? '📁' : '📄'}</span>
                    <span className="truncate">{file_name}</span>
                </span>
            </td>

            <td className="px-2 py-1.5 align-middle text-right text-[#555555] whitespace-nowrap font-mono">
                {isDir ? i18n.t('transferHistory.dir') : formatSize(size)}
            </td>

            <td className={`px-1 py-1.5 align-middle text-center whitespace-nowrap ${statusCls}`}>
                <span title={fileStatusVal}>
                    {statusIcon}
                </span>
            </td>

            <td
                className={`px-2 py-1.5 align-middle text-[#666666] truncate font-mono text-[11px] ${copyableCls}`}
                title={`${file_source_path || ''}\n\n${i18n.t('transferHistory.clickCopy')}`}
                onClick={(e) => onCopyCell(e, file_source_path)}
            >
                {file_source_path || '—'}
            </td>

            <td
                className={`px-2 py-1.5 align-middle text-[#666666] truncate font-mono text-[11px] ${copyableCls}`}
                title={`${file_target_path || ''}\n\n${i18n.t('transferHistory.clickCopy')}`}
                onClick={(e) => onCopyCell(e, file_target_path)}
            >
                {file_target_path || '—'}
            </td>

            <td className="px-2 py-1.5 align-middle text-[#888888] whitespace-nowrap font-mono text-[11px]">
                {formatTime(file_updated_at || task_updated_at || task_created_at)}
            </td>

            <td className="px-1 py-1.5 align-middle text-center">
                {showTaskFields ? (
                    <button
                        onClick={onDelete}
                        className="w-6 h-6 inline-flex items-center justify-center rounded
                                   text-[#b03030] hover:bg-[#f7e6e6]
                                   transition-colors"
                        title={i18n.t('transferHistory.deleteTask')}
                    >
                        🗑️
                    </button>
                ) : null}
            </td>
        </tr>
    );
});

export default TransferHistoryList;