// src/components/Navigate/softwareBase/MainPanel/CardView.jsx
import { useEffect, useMemo, memo, useCallback, useRef, useState } from 'react';
import i18n from '../../../../i18n';
import { useTranslation } from 'react-i18next';
import { getTypeBadge } from './badges';
import { formatContentSize } from '../utils/size';
import QuickUseButton from '../shared/QuickUseButton';
import useQuickUseStore, { makeQuickUseItem } from '../../../../store/quickUseStore';

function groupByCategory(rows) {
    const map = new Map();
    for (const r of rows) {
        // 🔥 只按分类分组：内部节点不再单独成组，没分类的统一进“未分类”
        const label = r.category || i18n.t('softwareBaseUi.uncategorized');
        if (!map.has(label)) map.set(label, []);
        map.get(label).push(r);
    }
    const cats = Array.from(map.keys()).sort((a, b) => {
        if (a === i18n.t('softwareBaseUi.uncategorized')) return 1;
        if (b === i18n.t('softwareBaseUi.uncategorized')) return -1;
        return a.localeCompare(b, 'zh');
    });
    return cats.map((cat) => {
        // 🔥 内部节点统一排在每组卡片的下方（稳定排序，不改组内原有顺序）
        const items = (map.get(cat) || []).slice().sort(
            (a, b) => Number(!!a.isInside) - Number(!!b.isInside)
        );
        return { category: cat, items };
    });
}

function CardPathTitle({ hierarchy, fullTitle, isActive }) {
    const { t } = useTranslation();
    const path = Array.isArray(hierarchy) && hierarchy.length > 0 ? hierarchy : [t('softwareBaseUi.untitled')];
    const top = path[0];
    const current = path[path.length - 1];
    const depth = path.length;
    const activeCls = isActive ? 'text-[#4a90d9]' : 'text-[#1a1a1a]';

    if (depth <= 1) {
        return (
            <span className={`truncate text-[13px] font-medium mt-[1px] ${activeCls}`} title={fullTitle}>
                {current}
            </span>
        );
    }
    return (
        <div className="flex flex-col min-w-0 leading-[1.2]">
            <div className={`flex items-center min-w-0 text-[13px] font-medium ${activeCls}`}>
                <span className="truncate min-w-0" title={fullTitle}>{top}</span>
                <span className="flex-shrink-0 whitespace-nowrap ml-0.5 text-[#004b87] font-bold" title={fullTitle}>
                    {depth === 2 ? ' /' : ' /.../'}
                </span>
            </div>
            <span className={`truncate text-[13px] font-medium ${activeCls}`} title={fullTitle}>
                {current}
            </span>
        </div>
    );
}

const CardItem = memo(function CardItem({ row, isActive, isNew, isRecent, isQuick, isSelected, isLastSelected, onSelect, onOpen, onContextMenu, onToggleQuick }) {
    const typeBadge = getTypeBadge(row);
    const fullTitle = (row.hierarchy || [row.name]).join(' / ');

    const handleClick = useCallback(() => onSelect?.(row), [onSelect, row]);
    const handleDoubleClick = useCallback(() => onOpen?.(row), [onOpen, row]);
    const handleContextMenu = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu?.(e, row);
    }, [onContextMenu, row]);

    return (
        <div
            data-command-id={row.rowKey || row.id}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
            onContextMenu={handleContextMenu}
            style={{
                ...((isSelected || isActive) ? { backgroundColor: '#f3f8ff' } : {}),
                ...(isLastSelected ? { borderColor: '#4a90d9' } : {}),
            }}
            className={`relative rounded border px-2.5 py-2 flex flex-col justify-between select-none w-[180px] h-[82px] cursor-pointer
                ${row.isInside ? 'bg-[#f9f9f9] border-[#e0e0e0] opacity-80' : 'bg-white border-[#e0e0e0] hover:border-[#4a90d9] hover:shadow-sm'}
                ${isSelected
                    ? 'bg-[#f3f8ff]'
                    : (isActive ? 'bg-[#e5f0fa] border-[#4a90d9] shadow-sm' : '')}`}
        >
            {/* 右上角：加入/移出快速使用 */}
            <div className="absolute top-0.5 right-0.5 z-10">
                <QuickUseButton active={!!isQuick} onClick={() => onToggleQuick?.(row)} size={12} />
            </div>

            <div className="flex items-start min-w-0">
                <CardPathTitle hierarchy={row.hierarchy} fullTitle={fullTitle} isActive={isActive} />
            </div>
            {row.note && (
                <div className="mt-0.5 truncate text-[9px] leading-none text-[#999]" title={row.note}>
                    {row.note}
                </div>
            )}
            <div className="flex items-center justify-between mt-auto pt-1 gap-1">
                <span
                    className="text-[10px] text-gray-400 truncate flex-1 min-w-0 font-mono"
                    title={row.isInside ? undefined : i18n.t('softwareBaseUi.bytes', { count: row.contentSize || 0 })}
                >
                    {row.isInside ? '' : formatContentSize(row.contentSize)}
                </span>
                <div className="flex items-center gap-1 flex-shrink-0">
                    {isRecent && (
                        <span className="px-1 py-[1px] rounded-sm border text-[9px] font-medium bg-[#fff7e6] text-[#b7791f] border-[#f5d9a8]">
                            Recent
                        </span>
                    )}
                    {isNew && (
                        <span className="px-1 py-[1px] rounded-sm border text-[9px] font-medium bg-[#eff6ff] text-[#3b82f6] border-[#bfdbfe]">
                            {i18n.t('softwareBaseUi.newBadge')}
                        </span>
                    )}
                    <span className={`px-1.5 py-[1px] rounded-sm border text-[9px] font-medium tracking-wide whitespace-nowrap ${typeBadge.className}`}>
                        {typeBadge.label}
                    </span>
                </div>
            </div>
        </div>
    );
});

const CARD_W = 180;
const CARD_H = 82;
const CARD_GAP = 8;
const SECTION_HEADER_H = 26;
const SECTION_GAP = 20;
const CONTENT_PAD_Y = 24;

export default function CardView({ rows, activeId, lastSavedId, selectedIds = [], lastSelectedId = null, onSelect, onOpen, onContextMenu }) {
    const { t } = useTranslation();
    const grouped = useMemo(() => groupByCategory(rows || []), [rows]);
    const recentRowKey = useMemo(() => {
        const roots = (rows || [])
            .filter((row) => row && !row.isInside && row.updated_at)
            .slice()
            .sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
        return roots[0]?.rowKey || roots[0]?.id || null;
    }, [rows]);

    const quickItems = useQuickUseStore((s) => s.items);
    const toggleQuick = useQuickUseStore((s) => s.toggle);
    const quickSet = useMemo(
        () => new Set((quickItems || []).map((i) => i.key)),
        [quickItems]
    );

    // ---- 分页：一页 = 视口内放得下的卡片（不出现滚动条） ----
    const contentRef = useRef(null);
    const [size, setSize] = useState({ w: 0, h: 0 });
    const [page, setPage] = useState(0);

    useEffect(() => {
        const el = contentRef.current;
        if (!el) return undefined;
        const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
        measure();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(measure);
            ro.observe(el);
        }
        window.addEventListener('resize', measure);
        return () => {
            if (ro) ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    useEffect(() => { setPage(0); }, [rows]);

    const flat = useMemo(() => {
        const out = [];
        grouped.forEach((g) => {
            g.items.forEach((row, i) => out.push({ row, group: g.category, firstInGroup: i === 0 }));
        });
        return out;
    }, [grouped]);

    const pages = useMemo(() => {
        if (!size.w || !size.h || flat.length === 0) return [flat];
        const cols = Math.max(1, Math.floor((size.w + CARD_GAP) / (CARD_W + CARD_GAP)));
        const rowH = CARD_H + CARD_GAP;
        const total = Math.max(rowH, size.h - CONTENT_PAD_Y);
        const result = [];
        let i = 0;
        while (i < flat.length) {
            let remaining = total;
            const pageItems = [];
            let currentGroup = null;
            let col = 0;
            while (i < flat.length) {
                const it = flat[i];
                if (it.group !== currentGroup) {
                    const cost = SECTION_HEADER_H + (currentGroup === null ? 0 : SECTION_GAP);
                    if (remaining - cost < rowH) break;
                    remaining -= cost;
                    currentGroup = it.group;
                    col = 0;
                }
                if (col === 0) {
                    if (remaining < rowH) break;
                    remaining -= rowH;
                }
                pageItems.push(it);
                col = (col + 1) % cols;
                i += 1;
            }
            if (pageItems.length === 0) {
                pageItems.push(flat[i]);
                i += 1;
            }
            result.push(pageItems);
        }
        return result;
    }, [flat, size]);

    const pageCount = pages.length;

    useEffect(() => {
        if (page > pageCount - 1) setPage(Math.max(0, pageCount - 1));
    }, [page, pageCount]);

    const currentPage = pages[Math.min(page, pageCount - 1)] || [];

    const pageGroups = useMemo(() => {
        const map = new Map();
        currentPage.forEach((it) => {
            if (!map.has(it.group)) map.set(it.group, []);
            map.get(it.group).push(it.row);
        });
        return Array.from(map, ([category, items]) => ({ category, items }));
    }, [currentPage]);

    if (!rows || rows.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none">
                <div className="text-5xl mb-3">📜</div>
                <div className="text-base">{t('softwareBaseUi.noContent')}</div>
            </div>
        );
    }

    return (
        <div className="flex-1 flex flex-col min-h-0">
            <div ref={contentRef} className="flex-1 min-h-0 overflow-y-auto overflow-x-auto px-4 py-3">
            <div className="flex flex-col gap-5 min-w-[196px]">
                {pageGroups.map((group) => (
                    <section key={group.category}>
                        <div className="flex items-center gap-3 mb-2 select-none">
                            <span className="text-[13px] font-semibold text-[#555555] tracking-wide flex-shrink-0">
                                {group.category}
                            </span>
                            <span className="text-[11px] text-[#aaaaaa] flex-shrink-0">
                                ({group.items.length})
                            </span>
                            <span className="flex-1 h-px bg-[#d8d8d8]" />
                        </div>
                        <div className="flex flex-wrap gap-2">
                            {group.items.map((row) => (
                                <CardItem
                                    key={`${row.rootId}::${row.id}`}
                                    row={row}
                                    isActive={activeId === (row.rowKey || row.id)}
                                    isNew={!row.isInside && row.id === lastSavedId}
                                    isRecent={!row.isInside && recentRowKey === (row.rowKey || row.id)}
                                    isQuick={quickSet.has(`${row.rootId}::${row.isInside ? row.id : 'root'}`)}
                                    isSelected={selectedIds.includes(row.rowKey || row.id)}
                                    isLastSelected={lastSelectedId === (row.rowKey || row.id)}
                                    onSelect={onSelect}
                                    onOpen={onOpen}
                                    onContextMenu={onContextMenu}
                                    onToggleQuick={(r) => toggleQuick(makeQuickUseItem(r))}
                                />
                            ))}
                        </div>
                    </section>
                ))}
            </div>
            </div>

            {pageCount > 1 && (
                <div className="flex-shrink-0 flex items-center justify-center gap-3 px-4 py-1.5 border-t border-[#e5e5e5] bg-[#fafafa] text-[12px] text-[#666] select-none">
                    <button
                        onClick={() => setPage((p) => Math.max(0, p - 1))}
                        disabled={page <= 0}
                        className="px-2 py-0.5 rounded border border-[#d0d0d0] bg-white hover:bg-[#eee] disabled:opacity-40"
                    >
                        {t('softwareBaseUi.prevPage')}
                    </button>
                    <span>{t('softwareBaseUi.pageInfo', { page: Math.min(page, pageCount - 1) + 1, pages: pageCount })}</span>
                    <button
                        onClick={() => setPage((p) => Math.min(pageCount - 1, p + 1))}
                        disabled={page >= pageCount - 1}
                        className="px-2 py-0.5 rounded border border-[#d0d0d0] bg-white hover:bg-[#eee] disabled:opacity-40"
                    >
                        {t('softwareBaseUi.nextPage')}
                    </button>
                </div>
            )}
        </div>
    );
}