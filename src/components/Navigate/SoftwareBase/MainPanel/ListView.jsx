// src/components/Navigate/softwareBase/MainPanel/ListView.jsx
import { useRef, useState, useCallback, useMemo } from 'react';
import i18n from '../../../../i18n';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import { getTypeBadge } from './badges';
import { formatDateTime } from '../utils/time';
import { formatContentSize } from '../utils/size';
import QuickUseButton from '../shared/QuickUseButton';
import useQuickUseStore, { makeQuickUseItem } from '../../../../store/quickUseStore';
import { DEFAULT_COL_WIDTHS, MIN_COL_WIDTH, ROW_HEIGHT } from '../constants';

const LIST_COLUMNS = [
    { key: 'kind',   get label() { return i18n.t('softwareBaseUi.columnKind'); },     sortKey: 'kind',       minWidth: 60 },
    { key: 'name',   get label() { return i18n.t('softwareBaseUi.columnName'); },     sortKey: 'name',       minWidth: 120 },
    { key: 'category', get label() { return i18n.t('softwareBaseUi.columnCategory'); },   sortKey: 'category',   minWidth: 80 },
    { key: 'detail', get label() { return i18n.t('softwareBaseUi.columnDetail'); },     sortKey: 'detail',     minWidth: 80 },
    { key: 'size',   get label() { return i18n.t('softwareBaseUi.columnSize'); },     sortKey: 'size',       minWidth: 60 },
    { key: 'time',   get label() { return i18n.t('softwareBaseUi.columnTime'); }, sortKey: 'updated_at', minWidth: 100 },
    { key: 'quick',  label: '',         sortKey: null,         minWidth: 36 },
];

function renderDetail(row) {
    if (row.kind === 'flow') {
        const c = typeof row.childrenCount === 'number' ? row.childrenCount : null;
        return c !== null ? i18n.t('softwareBaseUi.nodesCount', { count: c }) : '';
    }
    const s = typeof row.scriptsCount === 'number' ? row.scriptsCount : null;
    return s !== null ? i18n.t('softwareBaseUi.scriptsCount', { count: s }) : '';
}

export default function ListView({ rows, activeId, lastSavedId, selectedIds = [], lastSelectedId = null, onSelect, onOpen, onContextMenu }) {
    const { t } = useTranslation();
    const quickItems = useQuickUseStore((s) => s.items);
    const toggleQuick = useQuickUseStore((s) => s.toggle);
    const quickSet = useMemo(
        () => new Set((quickItems || []).map((i) => i.key)),
        [quickItems]
    );

    const scrollRef = useRef(null);
    const [colWidths, setColWidths] = useState(DEFAULT_COL_WIDTHS);
    const resizingRef = useRef(null);
    const [sortConfig, setSortConfig] = useState({ key: 'updated_at', direction: 'desc' });
    const tableWidth = useMemo(
        () => LIST_COLUMNS.reduce((sum, col) => sum + (colWidths[col.key] || 0), 0),
        [colWidths]
    );

    const handleSort = useCallback((key) => {
        setSortConfig((prev) => {
            if (prev.key === key) {
                return { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
            }
            const defaultDirection = (key === 'name' || key === 'category') ? 'asc' : 'desc';
            return { key, direction: defaultDirection };
        });
    }, []);

    const handleColResizeStart = useCallback((colKey, e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = colWidths[colKey];
        resizingRef.current = { colKey, startX, startWidth };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        const onMove = (ev) => {
            if (!resizingRef.current) return;
            const delta = ev.clientX - resizingRef.current.startX;
            const nextWidth = Math.max(MIN_COL_WIDTH, resizingRef.current.startWidth + delta);
            setColWidths((prev) => ({ ...prev, [resizingRef.current.colKey]: nextWidth }));
        };
        const onUp = () => {
            resizingRef.current = null;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    }, [colWidths]);

    const sortedRows = useMemo(() => {
        const sorted = [...(rows || [])];
        if (!sortConfig.key) return sorted;
        sorted.sort((a, b) => {
            let valA, valB;
            if (sortConfig.key === 'name') {
                valA = (a.name || '').toLowerCase();
                valB = (b.name || '').toLowerCase();
            } else if (sortConfig.key === 'detail') {
                valA = a.kind === 'flow' ? (a.childrenCount || 0) : (a.scriptsCount || 0);
                valB = b.kind === 'flow' ? (b.childrenCount || 0) : (b.scriptsCount || 0);
            } else if (sortConfig.key === 'size') {
                valA = a.contentSize || 0;
                valB = b.contentSize || 0;
            } else if (sortConfig.key === 'updated_at') {
                valA = a.updated_at ? new Date(a.updated_at).getTime() : 0;
                valB = b.updated_at ? new Date(b.updated_at).getTime() : 0;
            } else if (sortConfig.key === 'kind') {
                const k = (r) => (r.isInside ? 'inside-' : '') + r.kind;
                valA = k(a); valB = k(b);
            } else if (sortConfig.key === 'category') {
                // 空分类统一排最后
                valA = (a.category || '').toLowerCase();
                valB = (b.category || '').toLowerCase();
                if (!valA && valB) return 1;
                if (valA && !valB) return -1;
                if (!valA && !valB) return 0;
            }
            if (valA < valB) return sortConfig.direction === 'asc' ? -1 : 1;
            if (valA > valB) return sortConfig.direction === 'asc' ? 1 : -1;
            return 0;
        });
        return sorted;
    }, [rows, sortConfig]);

    const recentRowKey = useMemo(() => {
        const roots = (rows || [])
            .filter((row) => row && !row.isInside && row.updated_at)
            .slice()
            .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
        return roots[0]?.rowKey || roots[0]?.id || null;
    }, [rows]);

    const virtualizer = useVirtualizer({
        count: sortedRows.length,
        getScrollElement: () => scrollRef.current,
        estimateSize: () => ROW_HEIGHT,
        overscan: 10,
        getItemKey: (index) => {
            const r = sortedRows[index];
            return r ? `${r.rootId}::${r.id}` : index;
        },
    });

    if (!rows || rows.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none">
                <div className="text-5xl mb-3">📜</div>
                <div className="text-base">{t('softwareBaseUi.noContent')}</div>
            </div>
        );
    }

    return (
        <div className="flex-1 min-h-0 bg-white overflow-x-auto overflow-y-hidden">
            <div className="h-full flex flex-col" style={{ width: tableWidth, minWidth: '100%' }}>
            {/* 表头 */}
            <div className="flex bg-[#f8f8f8] border-b border-[#e0e0e0] select-none flex-shrink-0 z-10 py-2">
                {LIST_COLUMNS.map((col) => {
                    const isActive = sortConfig.key === col.sortKey;
                    return (
                        <div key={col.key} className="relative flex items-center group" style={{ width: colWidths[col.key] }}>
                            <button
                                onClick={() => col.sortKey && handleSort(col.sortKey)}
                                className={`flex items-center gap-1 hover:text-[#333] transition-colors text-xs w-full px-3 justify-start ${isActive ? 'text-[#4a90d9] font-semibold' : 'text-[#888]'}`}
                            >
                                <span className="truncate">{col.label}</span>
                                {col.sortKey && (
                                    <span className={`text-[10px] ${isActive ? 'opacity-100' : 'opacity-30'}`}>
                                        {isActive ? (sortConfig.direction === 'asc' ? '↑' : '↓') : '⇅'}
                                    </span>
                                )}
                            </button>
                            <div
                                className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize hover:bg-[#4a90d9]/30 z-20 flex items-center justify-center transition-colors"
                                onMouseDown={(e) => handleColResizeStart(col.key, e)}
                            >
                                <div className="w-[1px] h-3 bg-[#d0d0d0] group-hover:bg-[#a0a0a0]" />
                            </div>
                        </div>
                    );
                })}
            </div>

            <div ref={scrollRef} className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 relative">
                <div style={{ height: `${virtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                    {virtualizer.getVirtualItems().map((virtualItem) => {
                        const row = sortedRows[virtualItem.index];
                        if (!row) return null;
                        const typeBadge = getTypeBadge(row);
                        const fullTitle = (row.hierarchy || [row.name]).join(' / ');
                        const isActive = activeId === (row.rowKey || row.id);
                        const isNew = !row.isInside && row.id === lastSavedId;
                        const isRecent = !row.isInside && recentRowKey === (row.rowKey || row.id);

                        return (
                            <div
                                key={virtualItem.key}
                                style={{
                                    position: 'absolute', top: 0, left: 0, width: '100%',
                                    height: `${virtualItem.size}px`,
                                    transform: `translateY(${virtualItem.start}px)`,
                                }}
                            >
                                <div
                                    data-command-id={row.rowKey || row.id}
                                    style={{
                                        ...((selectedIds.includes(row.rowKey || row.id) || isActive) ? { backgroundColor: '#f3f8ff' } : {}),
                                        ...(lastSelectedId === (row.rowKey || row.id) ? { boxShadow: 'inset 0 0 0 1px #4a90d9' } : {}),
                                    }}
                                    onClick={() => onSelect?.(row)}
                                    onDoubleClick={() => onOpen?.(row)}
                                    onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); onContextMenu?.(e, row); }}
                                    className={`relative flex items-center border-b border-[#f0f0f0] select-none h-full cursor-pointer w-full
                                        ${row.isInside ? 'bg-[#f9f9f9] opacity-80' : 'hover:bg-[#f5f9ff]'}
                                        ${selectedIds.includes(row.rowKey || row.id)
                                            ? 'bg-[#f3f8ff]'
                                            : (isActive ? 'bg-[#e5f0fa]' : 'bg-white')}`}
                                >
                                    <div className="flex-shrink-0 flex items-center px-3 gap-1" style={{ width: colWidths.kind }}>
                                        {isNew && (
                                            <span className="px-1 py-[1px] rounded-sm border text-[10px] font-medium bg-[#eff6ff] text-[#3b82f6] border-[#bfdbfe] whitespace-nowrap">{t('softwareBaseUi.newBadge')}</span>
                                        )}
                                        <span className={`px-1.5 py-[1px] rounded-sm border text-[10px] font-medium tracking-wide whitespace-nowrap ${typeBadge.className}`}>
                                            {typeBadge.label}
                                        </span>
                                        {isRecent && (
                                            <span className="px-1 py-[1px] rounded-sm border text-[10px] font-medium bg-[#fff7e6] text-[#b7791f] border-[#f5d9a8] whitespace-nowrap">
                                                Recent
                                            </span>
                                        )}
                                    </div>
                                    <div className="flex-shrink-0 px-3 min-w-0" style={{ width: colWidths.name }}>
                                        <span className={`truncate text-[13px] font-medium w-full block text-left ${isActive ? 'text-[#4a90d9]' : 'text-[#1a1a1a]'}`} title={fullTitle}>
                                            {(row.hierarchy || [row.name]).join(' / ')}
                                        </span>
                                    </div>
                                    <div className="flex-shrink-0 px-3 text-[11px] text-[#666666] truncate" style={{ width: colWidths.category }}>
                                        {row.category || ''}
                                    </div>
                                    <div className="flex-shrink-0 px-3 text-[11px] text-[#999999] truncate" style={{ width: colWidths.detail }}>
                                        {renderDetail(row)}
                                    </div>
                                    <div className="flex-shrink-0 px-3 text-[11px] text-[#888888] font-mono truncate" style={{ width: colWidths.size }}>
                                        {row.isInside ? '' : formatContentSize(row.contentSize)}
                                    </div>
                                    <div className="flex-shrink-0 px-3 text-[12px] text-[#888888] font-mono truncate" style={{ width: colWidths.time }}>
                                        {formatDateTime(row.updated_at)}
                                    </div>
                                    <div className="flex-shrink-0 flex items-center justify-center" style={{ width: colWidths.quick }}>
                                        <QuickUseButton
                                            active={quickSet.has(`${row.rootId}::${row.isInside ? row.id : 'root'}`)}
                                            onClick={() => toggleQuick(makeQuickUseItem(row))}
                                            size={12}
                                        />
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>
            </div>
        </div>
    );
}