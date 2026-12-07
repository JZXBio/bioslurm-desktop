// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/NodePalette.jsx
import { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../../i18n';
import { createPortal } from 'react-dom';
import useSoftwareCommandStore from '../../../../../store/softwareCommandStore';
import useQuickUseStore from '../../../../../store/quickUseStore';
import { collectTreeRows } from '../../utils/tree';
import { ArrowRightIcon, SoftwareCommandIcon, SoftwareFlowIcon } from '../../../../icons/Navigate';
import EllipsisText from '../../shared/EllipsisText';

const TAG_CLS = {
    flow: 'bg-[#e2d9ff] text-[#7B61FF] border-[#cdb8ff]',
    unit: 'bg-[#d1fae5] text-[#047857] border-[#6ee7b7]',
    insideFlow: 'bg-[#d4e8fb] text-[#1B73E8] border-[#aed1f5]',
    insideUnit: 'bg-[#f0fdfa] text-[#0f766e] border-[#99f6e4]',
};
const TAG_LABEL = {
    flow: 'flow',
    unit: 'unit',
    insideFlow: 'inside flow',
    insideUnit: 'inside unit',
};

function kindOf(contentJson) {
    if (contentJson?.kind === 'flow') return 'flow';
    if (Array.isArray(contentJson?.nodes)) return 'flow';
    return 'command';
}

export default function NodePalette({ currentFlowId, width = 240 }) {
    const { t } = useTranslation();
    const { commands, fetchCommands } = useSoftwareCommandStore();
    const quickItems = useQuickUseStore((s) => s.items);
    const toggleQuick = useQuickUseStore((s) => s.toggle);

    const draggedRef = useRef(false);

    const [keyword, setKeyword] = useState('');
    const [includeInside, setIncludeInside] = useState(false);
    // null = 快速使用视图；数组 = 搜索结果
    const [results, setResults] = useState(null);
    // 搜索结果 hover 时的层级 tooltip
    const [hoverPath, setHoverPath] = useState(null);

    useEffect(() => {
        // 每次打开素材库都刷新一次，避免删掉元素/子节点后仍显示过期条目
        fetchCommands();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const commandMap = useMemo(() => {
        const map = new Map();
        for (const c of commands || []) map.set(c.id, c);
        return map;
    }, [commands]);

    // 只有点「搜索」或回车才会执行
    const runSearch = () => {
        const kw = keyword.trim().toLowerCase();
        if (!kw) {
            setResults(null);
            return;
        }

        const hits = [];

        for (const c of commands || []) {
            if (!c || c.id === currentFlowId) continue;
            if (!String(c.name || '').toLowerCase().includes(kw)) continue;
            hits.push({
                type: 'record',
                key: `cmd:${c.id}`,
                rootId: c.id,
                nodeId: null,
                name: c.name,
                kind: kindOf(c.content_json),
                category: c.category || '',
                hierarchy: [c.name || i18n.t('flowPaletteMeta.untitled')],
            });
        }

        if (includeInside) {
            const rows = collectTreeRows(commands || [], { includeInside: true });
            for (const r of rows) {
                if (!r.isInside) continue;
                if (r.rootId === currentFlowId) continue;
                const hay = `${r.name || ''} ${(r.hierarchy || []).join(' / ')}`.toLowerCase();
                if (!hay.includes(kw)) continue;
                hits.push({
                    type: 'node',
                    key: `node:${r.rootId}::${r.id}`,
                    rootId: r.rootId,
                    nodeId: r.id,
                    name: r.name,
                    kind: r.kind,
                    category: r.category || '',
                    hierarchy: r.hierarchy || [r.name],
                });
            }
        }

        setResults(hits);
    };

    const handleDragStart = (e, item) => {
        draggedRef.current = true;
        let payload;

        if (item.nodeId) {
            // 内部节点：拖拽时才去取它的 snapshot
            payload = {
                __nodeRef: true,
                rootId: item.rootId,
                nodeId: item.nodeId,
                name: item.name,
                kind: item.kind,
            };
        } else {
            const cmd = commandMap.get(item.rootId);
            if (!cmd) return;
            payload = cmd;
        }

        e.dataTransfer.setData('application/bioslurm-node', JSON.stringify(payload));
        e.dataTransfer.effectAllowed = 'copy';
    };

    const viewItems = results !== null
        ? results
        : (quickItems || []).map((q) => ({
            type: q.nodeId ? 'node' : 'record',
            key: q.key,
            rootId: q.rootId,
            nodeId: q.nodeId || null,
            name: q.name,
            kind: q.kind,
            category: q.category || '',
            _quick: q,
        }));

    const renderItem = (item) => {
        const Icon = item.kind === 'flow' ? SoftwareFlowIcon : SoftwareCommandIcon;
        const tagKey = item.nodeId
            ? (item.kind === 'flow' ? 'insideFlow' : 'insideUnit')
            : (item.kind === 'flow' ? 'flow' : 'unit');

        return (
            <div
                key={item.key}
                draggable
                onDragStart={(e) => handleDragStart(e, item)}
                onClick={() => {
                    if (draggedRef.current) {
                        draggedRef.current = false;
                        return;
                    }
                    window.dispatchEvent(new CustomEvent('bioslurm-workspace-open-record', {
                        detail: { id: item.rootId, kind: item.kind, nodeId: item.nodeId || null },
                    }));
                }}
                onMouseEnter={(e) => {
                    if (results === null) return;
                    const segs = Array.isArray(item.hierarchy) && item.hierarchy.length
                        ? item.hierarchy
                        : [item.name];
                    const shown = segs.length > 5
                        ? [...segs.slice(0, 2), '…', ...segs.slice(-3)]
                        : segs;
                    const r = e.currentTarget.getBoundingClientRect();
                    setHoverPath({ x: r.right, y: r.top, height: r.height, segments: shown });
                }}
                onMouseLeave={() => {
                    if (results === null) return;
                    setHoverPath(null);
                }}
                className="group flex items-center gap-1.5 pl-1.5 pr-0 py-1.5 rounded cursor-grab active:cursor-grabbing hover:bg-[#e9eef5] transition-colors select-none"
            >
                <span className="flex-shrink-0 flex items-center gap-[1px]" title={item.nodeId ? t('flowPaletteMeta.internalNode') : undefined}>
                    {item.nodeId && <ArrowRightIcon className="w-2.5 h-2.5" />}
                    <Icon className="w-3 h-3" />
                </span>
                {results !== null ? (
                    <span className="flex-1 min-w-0 truncate text-[13px] text-[#333] font-mono">
                        {item.name}
                    </span>
                ) : (
                    <EllipsisText
                        text={item.name}
                        className="flex-1 min-w-0 text-[12px] text-[#333] font-mono"
                    />
                )}
                <span className={`flex-shrink-0 px-1 py-[1px] rounded-sm border text-[9px] font-medium tracking-wide whitespace-nowrap ${TAG_CLS[tagKey]}`}>
                    {TAG_LABEL[tagKey]}
                </span>
                {results === null && item._quick && (
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            toggleQuick(item._quick);
                        }}
                        className="w-0 h-4 flex-shrink-0 overflow-hidden opacity-0 group-hover:w-4 group-hover:opacity-100 flex items-center justify-center rounded text-[10px] bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white transition-all"
                        title={t('flowPaletteMeta.removeQuick')}
                    >
                        ✕
                    </button>
                )}
            </div>
        );
    };

    return (
        <div className="flex-shrink-0 bg-[#f7f7f7] border-r border-[#e0e0e0] flex flex-col min-h-0" style={{ width }}>
            {/* 搜索区 */}
            <div className="px-2 pt-2 pb-1 flex-shrink-0">
                <div className="flex items-center gap-1">
                    <input
                        type="text"
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                runSearch();
                            }
                        }}
                        placeholder={t('flowPaletteMeta.searchMaterial')}
                        className="flex-1 min-w-0 px-2 py-1 text-[12px] bg-white border border-[#d0d0d0] rounded focus:outline-none focus:border-[#4a90d9]"
                    />
                    <button
                        onClick={runSearch}
                        className="flex-shrink-0 px-2 py-1 text-[12px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8] transition-colors"
                    >
                        {t('flowPaletteMeta.search')}
                    </button>
                </div>
                {keyword.trim().length > 0 && (
                    <label className="flex items-center gap-1 mt-1.5 text-[11px] text-[#666] select-none cursor-pointer">
                        <input
                            type="checkbox"
                            checked={includeInside}
                            onChange={(e) => setIncludeInside(e.target.checked)}
                        />
                        {t('flowPaletteMeta.searchInternal')}
                    </label>
                )}
            </div>

            {/* 标题行 */}
            <div className="px-2 py-1 flex items-center justify-between flex-shrink-0">
                <span className="text-[11px] font-semibold text-[#666] tracking-wide uppercase truncate" title={t('flowPaletteMeta.dragHint')}>
                    {results !== null ? t('flowPaletteMeta.searchResults', { count: results.length }) : t('flowPaletteMeta.libraryQuickUse')}
                </span>
                {results !== null && (
                    <button
                        onClick={() => { setResults(null); setKeyword(''); }}
                        className="flex-shrink-0 text-[11px] text-[#4a90d9] hover:underline"
                    >
                        {t('flowPaletteMeta.back')}
                    </button>
                )}
            </div>

            {/* 列表 */}
            <div className="flex-1 min-h-0 overflow-y-auto px-1 pb-2 thin-scrollbar">
                {viewItems.length === 0 ? (
                    <div className="px-2 py-6 text-center text-[11px] text-gray-400 leading-relaxed whitespace-pre-line">
                        {results !== null
                            ? t('flowPaletteMeta.noMatchMaterial')
                            : t('flowPaletteMeta.noQuickMaterials')}
                    </div>
                ) : (
                    <div className="flex flex-col gap-0.5">
                        {viewItems.map(renderItem)}
                    </div>
                )}
            </div>

            {hoverPath && createPortal(
                <div
                    className="fixed z-[2000000] pointer-events-none flex items-center bg-white text-[#333] text-[13px] leading-none px-2.5 rounded border border-[#d0d0d0] shadow-md whitespace-nowrap overflow-hidden text-ellipsis"
                    style={{
                        left: hoverPath.x,
                        top: hoverPath.y,
                        height: hoverPath.height || 28,
                        maxWidth: Math.max(160, Math.min(460, window.innerWidth - hoverPath.x - 12)),
                    }}
                >
                    {hoverPath.segments.join(' › ')}
                </div>,
                document.body
            )}
        </div>
    );
}
