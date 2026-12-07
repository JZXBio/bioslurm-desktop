// src/components/Navigate/softwareBase/LeftSidebar/index.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import CreateButtons from './CreateButtons';
import SearchBar from './SearchBar';
import HistoryList from './HistoryList';
import QuickUseList from './QuickUseList';
import InlineClearButton from '../shared/InlineClearButton';
import useQuickUseStore from '../../../../store/quickUseStore';

const MIN_PCT = 25;
const MAX_PCT = 75;

export default function LeftSidebar({
    keyword,
    onKeywordChange,
    depthMode,
    onDepthChange,
    onCreateCommand,
    onCreateFlow,
    onOpenFlowTransfer,
    historyGroups,
    onHistorySelect,
    onHistorySelectSegment,
    onHistoryClearAll,
    onHistoryRemoveRecord,
    onQuickUseSelect,
}) {
    const { t } = useTranslation();
    const quickItems = useQuickUseStore((s) => s.items);
    const clearQuick = useQuickUseStore((s) => s.clear);

    // 历史 / 素材库 的高度比例（25% ~ 75%，默认 50%）
    const [splitPct, setSplitPct] = useState(50);
    const splitRef = useRef(null);

    const [hoverHist, setHoverHist] = useState(false);
    const [hoverQuick, setHoverQuick] = useState(false);

    // 右键菜单 { x, y, section: 'history' | 'quick' } | null
    const [menu, setMenu] = useState(null);

    useEffect(() => {
        if (!menu) return undefined;
        const close = () => setMenu(null);
        const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
        document.addEventListener('mousedown', close, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('mousedown', close, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [menu]);

    const startDrag = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = splitRef.current;
        if (!el) return;

        const rect = el.getBoundingClientRect();
        const onMove = (ev) => {
            const pct = ((ev.clientY - rect.top) / rect.height) * 100;
            setSplitPct(Math.min(MAX_PCT, Math.max(MIN_PCT, pct)));
        };
        const onUp = () => {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };

        document.body.style.cursor = 'row-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    // 只在非交互区（不是某一行）右键才弹菜单
    const handleSectionMenu = (e, section) => {
        const row = e.target && e.target.closest ? e.target.closest('[data-sidebar-row="1"]') : null;
        if (row) return;
        e.preventDefault();
        e.stopPropagation();
        setMenu({ x: e.clientX, y: e.clientY, section });
    };

    const historyCount = Array.isArray(historyGroups)
        ? historyGroups.reduce((sum, g) => sum + (g.records?.length || 0), 0)
        : 0;

    return (
        <div data-sb-sidebar="1" className="w-64 bg-[#f0f0f0] border-r border-[#d0d0d0] flex flex-col flex-shrink-0 min-h-0">
            {/* 1. 新建按钮并列 */}
            <CreateButtons onCreateCommand={onCreateCommand} onCreateFlow={onCreateFlow} onOpenFlowTransfer={onOpenFlowTransfer} />

            {/* 2. 搜索框 + 浅/深滑块 */}
            <SearchBar
                keyword={keyword}
                onKeywordChange={onKeywordChange}
                depthMode={depthMode}
                onDepthChange={onDepthChange}
            />

            {/* 3. 细横线（左右贴到边框） */}
            <div className="h-px bg-[#d0d0d0] flex-shrink-0" />

            <div ref={splitRef} className="flex-1 min-h-0 flex flex-col">
                {/* 4. 历史编辑 */}
                <section
                    style={{ flex: `${splitPct} 1 0%` }}
                    className="min-h-0 flex flex-col"
                    onMouseEnter={() => setHoverHist(true)}
                    onMouseLeave={() => setHoverHist(false)}
                    onContextMenu={(e) => handleSectionMenu(e, 'history')}
                >
                    <div className="px-3 pt-2 pb-1 flex items-center justify-between flex-shrink-0 select-none">
                        <span className="text-[11px] font-semibold text-[#666666] tracking-wide uppercase">
                            {t('finalUi.historyEdit')}
                        </span>
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[#aaaaaa]">{historyCount}</span>
                            <InlineClearButton
                                visible={hoverHist}
                                label={t('softwareBaseUi.clearHistory')}
                                confirmLabel={t('softwareBaseUi.confirmClear')}
                                onClear={onHistoryClearAll}
                            />
                        </div>
                    </div>

                    <div className="flex-1 min-h-0 overflow-hidden">
                        <HistoryList
                            historyGroups={historyGroups}
                            onSelect={onHistorySelect}
                            onSelectSegment={onHistorySelectSegment}
                            onRemoveRecord={onHistoryRemoveRecord}
                        />
                    </div>
                </section>

                {/* 5. 可拖动分割线（左右贴边，25% ~ 75%） */}
                <div
                    onMouseDown={startDrag}
                    onContextMenu={(e) => handleSectionMenu(e, 'quick')}
                    className="group/divider relative h-1 flex-shrink-0 cursor-row-resize"
                    title={t('softwareBaseUi.dragHeight')}
                >
                    <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#d0d0d0]" />
                    <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[3px] bg-transparent group-hover/divider:bg-[#4a90d9]/40 transition-colors" />
                </div>

                {/* 6. 素材库 · 快速使用 */}
                <section
                    style={{ flex: `${100 - splitPct} 1 0%` }}
                    className="min-h-0 flex flex-col"
                    onMouseEnter={() => setHoverQuick(true)}
                    onMouseLeave={() => setHoverQuick(false)}
                    onContextMenu={(e) => handleSectionMenu(e, 'quick')}
                >
                    <div className="px-3 pt-1 pb-1 flex items-center justify-between flex-shrink-0 select-none">
                        <span className="text-[11px] font-semibold text-[#666666] tracking-wide uppercase">
                            {t('finalUi.libraryQuickUse')}
                        </span>
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[#aaaaaa]">{quickItems.length}</span>
                            <InlineClearButton
                                visible={hoverQuick}
                                label={t('softwareBaseUi.clearLibrary')}
                                confirmLabel={t('softwareBaseUi.confirmClear')}
                                onClear={clearQuick}
                            />
                        </div>
                    </div>

                    <div className="flex-1 min-h-0 overflow-hidden">
                        <QuickUseList onSelect={onQuickUseSelect} />
                    </div>
                </section>
            </div>

            {menu && createPortal(
                <div
                    className="fixed z-[1000010] min-w-[140px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
                    style={{ left: menu.x, top: menu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    {menu.section === 'history' && (
                        <button
                            onClick={() => { setMenu(null); onHistoryClearAll?.(); }}
                            className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                        >
                            <span className="w-4 h-4 flex items-center justify-center"></span> {t('softwareBaseUi.clearHistoryMenu')}
                        </button>
                    )}
                    <button
                        onClick={() => { setMenu(null); clearQuick(); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                    >
                        <span className="w-4 h-4 flex items-center justify-center"></span> {t('softwareBaseUi.clearLibraryMenu')}
                    </button>
                </div>,
                document.body
            )}
        </div>
    );
}
