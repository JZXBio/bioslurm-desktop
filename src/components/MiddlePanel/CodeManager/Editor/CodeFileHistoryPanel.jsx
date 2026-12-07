// src/components/MiddlePanel/CodeManager/Editor/CodeFileHistoryPanel.jsx
import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import { listFileHistory, deleteFileHistory, clearFileHistory } from '../../../../services/codeFileHistory';
import { formatTimeWithTimezoneSync } from '../../../../services/timezoneService';
import { useTimezone } from '../../../../hooks/useTimezone';
import SizeLineChart, { SOURCE_COLOR } from './SizeLineChart';
import { DeleteIcon } from '../../../icons/ContextMenu';

// ============================================================
// 常量
// ============================================================
const DEFAULT_WIDTH = 840;
const DEFAULT_HEIGHT = 560;

const LEFT_MIN = 240;
const LEFT_MAX = 860;
const LEFT_DEFAULT = 300;

const CHART_MAX_WIDTH = 800;
const ROW_MAX_WIDTH = 800;

const RIGHT_MIN_WIDTH = 550;

const TOOLBAR_HEIGHT = 36;
const HIDE_LEFT_BELOW = 700;

// ============================================================
// 辅助
// ============================================================
function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function getSourceLabel(source) {
    if (source === 'initial') {
        return { text: i18n.t('codeHistoryPanel.initial'), cls: 'text-[#6a4ca8] bg-[#f0e8fa]' };
    }
    if (source === 'pre-restore') {
        return { text: i18n.t('codeHistoryPanel.preRestore'), cls: 'text-[#c47a2a] bg-[#fdf0e0]' };
    }
    if (source === 'restore') {
        return { text: i18n.t('codeHistoryPanel.restore'), cls: 'text-[#2d7a2d] bg-[#e6f4e6]' };
    }
    if (source === 'save') {
        return { text: i18n.t('codeHistoryPanel.save'), cls: 'text-[#2d6a9e] bg-[#e8f0fa]' };
    }
    return { text: source || i18n.t('codeHistoryPanel.unknown'), cls: 'text-[#666] bg-[#eee]' };
}

// ============================================================
// 单行历史条目
// ============================================================
function HistoryRow({
    record,
    tz,
    minSize,
    maxSize,
    onDiff,
    onRestore,
    onDelete,
    onHoverRow,
    onSelectRow,
    busy,
    hovered,
    active,
    highlighted,
}) {
    const { t } = useTranslation();
    const sourceInfo = getSourceLabel(record.source);
    const isLatest = record._isLatest;

    const range = Math.max(1, maxSize - minSize);
    const ratio = (record.size - minSize) / range;
    const pct = Math.max(0, Math.min(100, ratio * 100));
    const barColor = SOURCE_COLOR[record.source] || '#4a90d9';

    const bgClass = highlighted
        ? 'bg-[#fff8e0] border-[#e6c34a]'
        : active
            ? 'bg-[#d0e4f5] border-[#4a90d9]'
            : hovered
                ? 'bg-[#f0f7fd] border-[#b8d4ee]'
                : 'bg-white border-[#e0e0e0] hover:border-[#b8d4ee]';

    return (
        <div
            className={`relative flex items-center px-2 h-8 rounded border transition-colors cursor-pointer ${bgClass}`}
            onMouseEnter={() => onHoverRow?.(record)}
            onMouseLeave={() => onHoverRow?.(null)}
            onMouseDown={(e) => {
                if (e.button !== 0) return;
                onSelectRow?.(record, 'down');
            }}
            onMouseUp={() => {
                onSelectRow?.(record, 'up');
            }}
        >
            {highlighted && (
                <span className="absolute left-0 top-0 bottom-0 w-[3px] rounded-l bg-[#e6c34a]" />
            )}

            <span className="text-[11px] text-[#555555] font-mono flex-shrink-0 w-[128px] whitespace-nowrap">
                {formatTimeWithTimezoneSync(record.created_at, tz)}
            </span>

            <span className="flex-shrink-0 w-[84px] flex items-center gap-1 pl-2">
                <span className={`text-[10px] px-1.5 py-0.5 rounded whitespace-nowrap ${sourceInfo.cls}`}>
                    {sourceInfo.text}
                </span>
                {isLatest && (
                    <span className="text-[10px] px-1 py-0.5 rounded whitespace-nowrap text-[#2d7a2d] bg-[#e6f4e6]">
                        {t('codeHistoryPanel.latest')}
                    </span>
                )}
            </span>

            <span className="text-[10px] text-[#666666] font-mono flex-shrink-0 w-[70px] text-right pr-2 whitespace-nowrap">
                {formatSize(record.size)}
            </span>

            <div className="flex-1 min-w-0 flex items-center px-2">
                <div className="w-full h-1.5 bg-[#f0f0f0] rounded-full overflow-hidden">
                    <div
                        className="h-full rounded-full transition-all"
                        style={{ width: `${pct}%`, backgroundColor: barColor }}
                    />
                </div>
            </div>

            <div className="flex items-center gap-0.5 flex-shrink-0 w-[116px] justify-end">
                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onDiff(record); }}
                    disabled={busy}
                    className="px-1.5 h-5 text-[10px] rounded text-[#4a90d9] bg-[#e8f0fe] hover:bg-[#d6e6fc]
                               transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    title={t('codeHistoryPanel.compare')}
                >
                    {t('codeHistoryPanel.compare')}
                </button>
                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onRestore(record); }}
                    disabled={busy}
                    className="px-1.5 h-5 text-[10px] rounded text-[#2d7a2d] bg-[#e6f4e6] hover:bg-[#d6ead6]
                               transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    title={t('codeHistoryPanel.restore')}
                >
                    {t('codeHistoryPanel.restore')}
                </button>
                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => { e.stopPropagation(); onDelete(record); }}
                    disabled={busy}
                    className="w-5 h-5 flex items-center justify-center rounded
                               text-[#b03030] bg-[#f7e6e6] hover:bg-[#f0d6d6]
                               transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    title={t('codeHistoryPanel.delete')}
                >
                    <DeleteIcon className="w-3.5 h-3.5" />
                </button>
            </div>
        </div>
    );
}

// ============================================================
// 主面板
// ============================================================
function CodeFileHistoryPanel({
    file,
    onClose,
    onOpenDiff,
    onRestore,
    rootRef,
}) {
    const { t } = useTranslation();
    const tz = useTimezone();

    const [loading, setLoading] = useState(false);
    const [records, setRecords] = useState([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);

    const [pendingDelete, setPendingDelete] = useState(null);
    const [pendingRestore, setPendingRestore] = useState(null);
    const [pendingClearAll, setPendingClearAll] = useState(false);

    const [hoveredId, setHoveredId] = useState(null);
    const [activeId, setActiveId] = useState(null);
    const [highlightHash, setHighlightHash] = useState(null);

    const [isMaximized, setIsMaximized] = useState(false);
    const [panelSize] = useState({
        width: DEFAULT_WIDTH,
        height: DEFAULT_HEIGHT,
    });
    const hasAutoMaximizedRef = useRef(false);

    const [leftWidth, setLeftWidth] = useState(LEFT_DEFAULT);
    const [isResizing, setIsResizing] = useState(false);
    const resizeStartRef = useRef({ mouseX: 0, startWidth: LEFT_DEFAULT });

    const [containerWidth, setContainerWidth] = useState(DEFAULT_WIDTH);

    const rowRefs = useRef(new Map());
    const listRef = useRef(null);

    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => { mountedRef.current = false; };
    }, []);

    // 监听容器尺寸
    useEffect(() => {
        const container = rootRef?.current;
        if (!container) return;

        const update = () => {
            const w = container.getBoundingClientRect().width;
            setContainerWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
        };

        update();

        const ro = new ResizeObserver(update);
        ro.observe(container);
        return () => ro.disconnect();
    }, [rootRef]);

    useEffect(() => {
        if (!activeId) return;
        const onUp = () => setActiveId(null);
        document.addEventListener('mouseup', onUp);
        return () => document.removeEventListener('mouseup', onUp);
    }, [activeId]);

    // 拖拽左右分栏
    useEffect(() => {
        if (!isResizing) return;

        const onMove = (e) => {
            const dx = e.clientX - resizeStartRef.current.mouseX;
            let next = resizeStartRef.current.startWidth + dx;

            const max = isMaximized
                ? LEFT_MAX
                : Math.max(LEFT_MIN, panelSize.width - RIGHT_MIN_WIDTH - 4);

            next = Math.max(LEFT_MIN, Math.min(max, next));
            setLeftWidth(next);
        };
        const onUp = () => setIsResizing(false);

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, [isResizing, isMaximized, panelSize.width]);

    const handleResizeMouseDown = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        resizeStartRef.current = {
            mouseX: e.clientX,
            startWidth: leftWidth,
        };
        setIsResizing(true);
    };

    const handleToggleMaximize = () => {
        setIsMaximized((v) => {
            const next = !v;

            const container = rootRef?.current;
            const availW = container
                ? container.getBoundingClientRect().width
                : DEFAULT_WIDTH;

            if (next) {
                const maxLeftByRight = availW - RIGHT_MIN_WIDTH - 4;
                const target = Math.max(
                    LEFT_MIN,
                    Math.min(LEFT_MAX, maxLeftByRight)
                );
                setLeftWidth(target);
            } else {
                const maxLeft = Math.max(
                    LEFT_MIN,
                    DEFAULT_WIDTH - RIGHT_MIN_WIDTH - 4
                );
                setLeftWidth((w) => Math.min(w, maxLeft));
            }

            return next;
        });
    };

    // 首次挂载：自动最大化
    useEffect(() => {
        if (hasAutoMaximizedRef.current) return;

        const container = rootRef?.current;
        if (!container) return;

        const check = () => {
            const rect = container.getBoundingClientRect();
            const availW = rect.width;
            const availH = rect.height - TOOLBAR_HEIGHT;

            hasAutoMaximizedRef.current = true;

            if (DEFAULT_WIDTH > availW || DEFAULT_HEIGHT > availH) {
                setIsMaximized(true);

                const maxLeftByRight = availW - RIGHT_MIN_WIDTH - 4;
                const target = Math.max(
                    LEFT_MIN,
                    Math.min(LEFT_MAX, maxLeftByRight)
                );
                setLeftWidth(target);
            }
        };

        const raf = requestAnimationFrame(check);
        return () => cancelAnimationFrame(raf);
    }, [rootRef]);

    const loadList = useCallback(async () => {
        if (!file?.path) return;
        setLoading(true);
        setError('');

        try {
            const uuid = localStorage.getItem('bioslurm_user_uuid') || '';
            if (!uuid) {
                setError(t('codeHistoryPanel.noUser'));
                setRecords([]);
                return;
            }
            const res = await listFileHistory(uuid, file.path);
            if (!mountedRef.current) return;
            if (res.success) {
                const list = (res.records || [])
                    .slice()
                    .reverse()
                    .map((r, idx, arr) => ({
                        ...r,
                        _isLatest: idx === arr.length - 1,
                    }));
                setRecords(list);
            } else {
                setError(res.error || t('codeHistoryPanel.loadFailed'));
                setRecords([]);
            }
        } catch (e) {
            if (!mountedRef.current) return;
            setError(e.message || t('codeHistoryPanel.loadFailed'));
            setRecords([]);
        } finally {
            if (mountedRef.current) setLoading(false);
        }
    }, [file?.path]);

    useEffect(() => {
        loadList();
    }, [loadList]);

    useEffect(() => {
        if (loading) return;
        if (!records.length) return;
        const el = listRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.scrollTop = el.scrollHeight;
        });
        return () => cancelAnimationFrame(raf);
    }, [records, loading]);

    const sizeRange = records.reduce(
        (acc, r) => {
            const s = r.size || 0;
            return { min: Math.min(acc.min, s), max: Math.max(acc.max, s) };
        },
        { min: Infinity, max: -Infinity }
    );
    const minSize = isFinite(sizeRange.min) ? sizeRange.min : 0;
    const maxSize = isFinite(sizeRange.max) ? sizeRange.max : 1;

    const handleHoverPoint = useCallback((rawRecord) => {
        setHoveredId(rawRecord ? rawRecord.id : null);
    }, []);

    const handleHoverRow = useCallback((rawRecord) => {
        setHoveredId(rawRecord ? rawRecord.id : null);
    }, []);

    const handleSelectPoint = useCallback((rawRecord, phase) => {
        if (!rawRecord) return;
        if (phase === 'down') {
            setActiveId(rawRecord.id);
            setHighlightHash((prev) => (prev === rawRecord.hash ? null : rawRecord.hash));

            const rowEl = rowRefs.current.get(rawRecord.id);
            if (rowEl && listRef.current) {
                rowEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            }
        } else {
            setActiveId(null);
        }
    }, []);

    const handleSelectRow = useCallback((rawRecord, phase) => {
        if (!rawRecord) return;
        if (phase === 'down') {
            setActiveId(rawRecord.id);
            setHighlightHash((prev) => (prev === rawRecord.hash ? null : rawRecord.hash));
        } else {
            setActiveId(null);
        }
    }, []);

    const handleConfirmDelete = async () => {
        const rec = pendingDelete;
        setPendingDelete(null);
        if (!rec) return;

        setBusy(true);
        try {
            const res = await deleteFileHistory(rec.id);
            if (res.success) {
                setRecords((prev) => prev.filter((r) => r.id !== rec.id));
                setHighlightHash((prevHash) => {
                    if (!prevHash) return null;
                    const stillExists = records.some(
                        (r) => r.id !== rec.id && r.hash === prevHash
                    );
                    return stillExists ? prevHash : null;
                });
                window.dispatchEvent(new CustomEvent('bioslurm-code-history-changed', {
                    detail: { filePath: file?.path },
                }));
            } else {
                setError(res.error || t('codeHistoryPanel.deleteFailed'));
            }
        } catch (e) {
            setError(e.message || t('codeHistoryPanel.deleteFailed'));
        } finally {
            setBusy(false);
        }
    };

    const handleConfirmRestore = async () => {
        const rec = pendingRestore;
        setPendingRestore(null);
        if (!rec) return;

        setBusy(true);
        try {
            if (onRestore) await onRestore(rec);
            await loadList();
        } finally {
            setBusy(false);
        }
    };

    const handleConfirmClearAll = async () => {
        setPendingClearAll(false);
        if (!file?.path) return;

        setBusy(true);
        try {
            const uuid = localStorage.getItem('bioslurm_user_uuid') || '';
            if (!uuid) {
                setError(t('codeHistoryPanel.noUser'));
                return;
            }
            const res = await clearFileHistory(uuid, file.path);
            if (res.success) {
                setRecords([]);
                setHighlightHash(null);
                window.dispatchEvent(new CustomEvent('bioslurm-code-history-changed', {
                    detail: { filePath: file?.path },
                }));
            } else {
                setError(res.error || t('codeHistoryPanel.clearFailed'));
            }
        } catch (e) {
            setError(e.message || t('codeHistoryPanel.clearFailed'));
        } finally {
            setBusy(false);
        }
    };

    const panelStyle = isMaximized
        ? {
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            borderRadius: 0,
        }
        : {
            position: 'relative',
            width: `${panelSize.width}px`,
            maxWidth: '95%',
            height: `${panelSize.height}px`,
            maxHeight: '85%',
            borderRadius: '8px',
        };

    const chartWidth = Math.min(
        Math.max(leftWidth - 20, 180),
        CHART_MAX_WIDTH
    );

    // 🔥 面板实际可用宽度：
    //   - 最大化：容器宽
    //   - 非最大化：min(panelSize.width, 容器宽 × 0.95)（panelStyle 里的 maxWidth: 95%）
    const effectivePanelWidth = isMaximized
        ? containerWidth
        : Math.min(panelSize.width, containerWidth * 0.95);
    const hideLeft = effectivePanelWidth < HIDE_LEFT_BELOW;

    const content = (
        <div
            data-portal="true"
            className="absolute left-0 right-0 bottom-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
            style={{ top: `${TOOLBAR_HEIGHT}px` }}
            onMouseDown={(e) => {
                if (e.target === e.currentTarget && !busy) onClose?.();
            }}
            onClick={(e) => e.stopPropagation()}
        >
            <div
                className="bg-[#fafafa] shadow-2xl flex flex-col overflow-hidden border border-[#d0d0d0]"
                style={panelStyle}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {/* 标题栏 */}
                <div className="flex items-center gap-2 px-4 py-3
                                bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0">
                    <span className="text-base flex-shrink-0">📜</span>
                    <span className="text-sm font-semibold text-[#333333] flex-shrink-0 whitespace-nowrap">
                        {t('codeHistoryPanel.title')}
                    </span>
                    <span
                        className="flex-1 min-w-0 text-xs text-[#888888] font-mono break-all leading-tight"
                        title={file?.path || ''}
                    >
                        {file?.path || t('codeHistoryPanel.unnamed')}
                    </span>

                    <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                            onClick={handleToggleMaximize}
                            className="w-6 h-6 flex items-center justify-center rounded
                                       text-[#666666] hover:text-[#333333] hover:bg-[#d8d8d8]
                                       transition-colors"
                            title={isMaximized ? t('codeHistoryPanel.restoreTitle') : t('codeHistoryPanel.maximize')}
                        >
                            {isMaximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="1" y="1" width="8" height="8" />
                                    <rect x="0.5" y="0.5" width="6" height="6" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="0.5" y="0.5" width="9" height="9" />
                                </svg>
                            )}
                        </button>

                        <button
                            onClick={onClose}
                            disabled={busy}
                            className="w-6 h-6 flex items-center justify-center rounded
                                       text-[#666666] hover:text-[#333333] hover:bg-[#d8d8d8]
                                       transition-colors disabled:opacity-50"
                            title={t('codeHistoryPanel.close')}
                        >
                            ✕
                        </button>
                    </div>
                </div>

                {error && (
                    <div className="px-4 py-1.5 text-xs text-[#b03030] bg-[#f7e6e6]
                                    border-b border-[#f0d6d6] flex-shrink-0">
                        {error}
                    </div>
                )}

                <div className="flex-1 min-h-0 flex">
                    {/* 左栏（窄于 HIDE_LEFT_BELOW 时隐藏） */}
                    {!hideLeft && (
                        <>
                            <div
                                className="flex-shrink-0 bg-[#f7f7f9] flex flex-col overflow-hidden"
                                style={{ width: `${leftWidth}px` }}
                            >
                                <div className="px-3 py-2 text-xs font-medium text-[#666666] flex-shrink-0
                                                border-b border-[#e8e8e8]">
                                    {t('codeHistoryPanel.fileSizeChange')}
                                </div>
                                <div className="flex-1 flex items-center justify-center p-2 min-h-0 overflow-hidden">
                                    {loading ? (
                                        <span className="text-xs text-[#888888]">{t('codeHistoryPanel.loading')}</span>
                                    ) : records.length === 0 ? (
                                        <span className="text-xs text-[#aaaaaa]">{t('codeHistoryPanel.noData')}</span>
                                    ) : (
                                        <SizeLineChart
                                            records={records}
                                            width={chartWidth}
                                            height={Math.max(180, Math.min(400, records.length * 24 + 60))}
                                            hoveredId={hoveredId}
                                            activeId={activeId}
                                            highlightHash={highlightHash}
                                            onHoverPoint={handleHoverPoint}
                                            onSelectPoint={handleSelectPoint}
                                        />
                                    )}
                                </div>
                                <div className="px-3 py-2 flex items-center gap-3 flex-wrap flex-shrink-0
                                                border-t border-[#e8e8e8]">
                                    {[
                                        { key: 'initial', label: t('codeHistoryPanel.initial') },
                                        { key: 'save', label: t('codeHistoryPanel.save') },
                                        { key: 'pre-restore', label: t('codeHistoryPanel.preRestore') },
                                        { key: 'restore', label: t('codeHistoryPanel.restore') },
                                    ].map(({ key, label }) => (
                                        <div key={key} className="flex items-center gap-1">
                                            <span
                                                className="inline-block w-2 h-2 rounded-full"
                                                style={{ backgroundColor: SOURCE_COLOR[key] }}
                                            />
                                            <span className="text-[10px] text-[#888888]">{label}</span>
                                        </div>
                                    ))}
                                </div>
                                <div className="px-3 pb-2 flex items-center gap-1.5 flex-shrink-0">
                                    <span className="relative inline-flex items-center w-10 h-3.5 rounded-sm border border-[#e6c34a] bg-[#fff8e0] overflow-hidden">
                                        <span className="absolute left-0 top-0 bottom-0 w-[3px] bg-[#e6c34a]" />
                                        <span className="ml-1.5 inline-block w-6 h-[2px] rounded-full bg-[#e0d9a8]" />
                                    </span>
                                    <span className="text-[10px] text-[#888888] leading-tight">
                                        {t('codeHistoryPanel.sameContentFiles')}
                                    </span>
                                </div>
                            </div>

                            <div
                                onMouseDown={handleResizeMouseDown}
                                className={`w-1 flex-shrink-0 cursor-col-resize transition-colors ${
                                    isResizing ? 'bg-[#4a90d9]' : 'bg-[#e0e0e0] hover:bg-[#b8d4ee]'
                                }`}
                                title={t('codeHistoryPanel.resize')}
                            />
                        </>
                    )}

                    {/* 右区 */}
                    <div className={`flex-1 min-w-0 flex flex-col ${hideLeft ? '' : 'border-l border-[#e0e0e0]'}`}>
                        {loading ? (
                            <div className="flex-1 flex items-center justify-center py-12
                                            text-sm text-[#888888]">
                                <svg className="animate-spin h-4 w-4 mr-2 text-[#4a90d9]"
                                     viewBox="0 0 24 24" fill="none">
                                    <circle className="opacity-25" cx="12" cy="12" r="10"
                                            stroke="currentColor" strokeWidth="4" />
                                    <path className="opacity-75" fill="currentColor"
                                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                </svg>
                                {t('codeHistoryPanel.loading')}
                            </div>
                        ) : records.length === 0 ? (
                            <div className="flex-1 flex flex-col items-center justify-center py-12
                                            text-sm text-[#888888] select-none">
                                <div className="text-4xl mb-2">📭</div>
                                <div>{t('codeHistoryPanel.noHistory')}</div>
                                <div className="text-xs text-[#aaaaaa] mt-1">
                                    {t('codeHistoryPanel.autoRecord')}
                                </div>
                            </div>
                        ) : (
                            <div
                                ref={listRef}
                                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2 space-y-1.5"
                            >
                                {records.map((rec) => (
                                    <div
                                        key={rec.id}
                                        ref={(el) => {
                                            if (el) rowRefs.current.set(rec.id, el);
                                            else rowRefs.current.delete(rec.id);
                                        }}
                                        className="max-w-[800px] min-w-0"
                                    >
                                        <HistoryRow
                                            record={rec}
                                            tz={tz}
                                            minSize={minSize}
                                            maxSize={maxSize}
                                            busy={busy}
                                            hovered={hoveredId === rec.id}
                                            active={activeId === rec.id}
                                            highlighted={!!highlightHash && rec.hash === highlightHash}
                                            onHoverRow={handleHoverRow}
                                            onSelectRow={handleSelectRow}
                                            onDiff={(r) => onOpenDiff?.(r)}
                                            onRestore={(r) => setPendingRestore(r)}
                                            onDelete={(r) => setPendingDelete(r)}
                                        />
                                    </div>
                                ))}
                            </div>
                        )}

                        {records.length > 0 && (
                            <div className="px-3 py-2 bg-[#f0f0f0] border-t border-[#d0d0d0]
                                            flex items-center justify-between gap-2 flex-shrink-0">
                                <span className="text-[10px] text-[#888888] whitespace-nowrap">
                                    {t('codeHistoryPanel.countRecords', { count: records.length })}
                                </span>
                                <button
                                    onClick={() => setPendingClearAll(true)}
                                    disabled={busy}
                                    className="px-3 py-1 text-xs rounded
                                               text-[#b03030] bg-[#f7e6e6] hover:bg-[#f0d6d6]
                                               transition-colors
                                               disabled:opacity-50 disabled:cursor-not-allowed"
                                >
                                    {t('codeHistoryPanel.clearAll')}
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                {/* ============ 确认弹窗 ============ */}
                {pendingDelete && (
                    <div
                        className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10001]"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            if (e.target === e.currentTarget && !busy) setPendingDelete(null);
                        }}
                    >
                        <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg
                                        shadow-2xl w-[360px] p-5">
                            <div className="text-sm text-gray-200 mb-3 leading-relaxed">
                                {t('codeHistoryPanel.confirmDelete')}
                            </div>
                            <div className="text-xs text-gray-500 mb-4 font-mono">
                                {formatTimeWithTimezoneSync(pendingDelete.created_at, tz)}
                            </div>
                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={() => setPendingDelete(null)}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                               text-gray-300 transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.cancel')}
                                </button>
                                <button
                                    onClick={handleConfirmDelete}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-red-600 hover:bg-red-700 text-white
                                               transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.confirmDeleteBtn')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {pendingRestore && (
                    <div
                        className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10001]"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            if (e.target === e.currentTarget && !busy) setPendingRestore(null);
                        }}
                    >
                        <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg
                                        shadow-2xl w-[400px] p-5">
                            <div className="text-sm text-gray-200 mb-2 leading-relaxed font-medium">
                                {t('codeHistoryPanel.restoreConfirm')}
                            </div>
                            <div className="text-xs text-gray-400 mb-4 leading-relaxed">
                                {t('codeHistoryPanel.restoreMessage1')}
                                <br />
                                <span className="text-gray-500">
                                    {t('codeHistoryPanel.restoreMessage2')}
                                </span>
                            </div>
                            <div className="text-xs text-gray-500 mb-4 font-mono">
                                {formatTimeWithTimezoneSync(pendingRestore.created_at, tz)}
                            </div>
                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={() => setPendingRestore(null)}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                               text-gray-300 transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.cancel')}
                                </button>
                                <button
                                    onClick={handleConfirmRestore}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-[#4a90d9] hover:bg-[#3a7bc8] text-white
                                               transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.confirmRestore')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {pendingClearAll && (
                    <div
                        className="absolute inset-0 bg-black/40 flex items-center justify-center z-[10001]"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            if (e.target === e.currentTarget && !busy) setPendingClearAll(false);
                        }}
                    >
                        <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg
                                        shadow-2xl w-[400px] p-5">
                            <div className="text-sm text-gray-200 mb-2 leading-relaxed font-medium">
                                {t('codeHistoryPanel.clearTitle')}
                            </div>
                            <div className="text-xs text-gray-400 mb-4 leading-relaxed">
                                {t('codeHistoryPanel.clearMessage', { count: records.length })}
                            </div>
                            <div className="flex justify-end gap-2">
                                <button
                                    onClick={() => setPendingClearAll(false)}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                               text-gray-300 transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.cancel')}
                                </button>
                                <button
                                    onClick={handleConfirmClearAll}
                                    disabled={busy}
                                    className="px-3 py-1.5 text-xs rounded
                                               bg-red-600 hover:bg-red-700 text-white
                                               transition-colors
                                               disabled:opacity-50"
                                >
                                    {t('codeHistoryPanel.confirmClear')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );

    if (rootRef?.current) {
        return createPortal(content, rootRef.current);
    }
    return createPortal(content, document.body);
}

export default CodeFileHistoryPanel;