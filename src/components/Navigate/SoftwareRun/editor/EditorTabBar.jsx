// src/components/Navigate/softwareBase/EditorWindow/EditorTabBar.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { ArrowRightIcon, SoftwareCommandIcon, SoftwareFlowIcon } from '../../../icons/Navigate';

/**
 * 浮窗内的 tab 条。
 *
 * tooltip：
 *   - hover 层级 >= 2 的 tab 才显示（原子层级 / 最高层级不弹）
 *   - 只列“它上面”的层级（root → 父级），可用实心三角指向 tab
 *   - 左边缘与 tab 左边缘对齐，tab 与浮层之间有透明桥，鼠标移动不会中断
 *   - 浮层本身 hover 保持显示；里面的层级可点击打开对应 tab
 *   - dirty：红色圆点 + 黑色叹号
 */
function getSegments(tab) {
    if (Array.isArray(tab.segments) && tab.segments.length > 0) return tab.segments;
    const path = Array.isArray(tab.path) && tab.path.length > 0 ? tab.path : [tab.title];
    return path.map((name, i) => ({
        name,
        kind: i === path.length - 1 ? tab.kind : 'flow',
    }));
}

export default function EditorTabBar({
    tabs,
    activeTabId,
    onSelectTab,
    onCloseTab,
    onMinimize,
    onToggleMaximize,
    maximized,
    onCloseWindow,
    onDragStart,
    onToggleBarMaximize,
    onOpenSegment,
}) {
    const { t } = useTranslation();
    const [hover, setHover] = useState(null);
    const hideTimerRef = useRef(null);

    useEffect(() => () => {
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current);
    }, []);

    const cancelHide = () => {
        if (hideTimerRef.current) {
            clearTimeout(hideTimerRef.current);
            hideTimerRef.current = null;
        }
    };

    const scheduleHide = () => {
        cancelHide();
        hideTimerRef.current = setTimeout(() => setHover(null), 160);
    };

    const handleTabEnter = (e, tab) => {
        cancelHide();
        const segs = getSegments(tab);
        // 🔥 原子层级（单层命令）/ 最高层级（单层流程）没有上层 → 不弹
        if (segs.length <= 1) {
            setHover(null);
            return;
        }
        const rect = e.currentTarget.getBoundingClientRect();
        setHover({
            tabId: tab.id,
            left: rect.left,        // 左边缘对齐
            top: rect.bottom,       // 紧贴 tab 底部，之后的 pt-2 就是透明桥
            // 🔥 最近的层级在上，最高层在下；同时记住它在 segments 里的下标，点击时用
            ancestors: segs.slice(0, -1).map((seg, i) => ({ ...seg, index: i })).reverse(),
        });
    };

    const handleSegmentClick = (idx) => {
        if (!hover) return;
        onOpenSegment?.(hover.tabId, idx);
        setHover(null);
    };

    // 标题栏空白处都可以拖窗口；按钮、标签等交互元素不触发
    const isInteractiveTarget = (el) => !!(el && el.closest && el.closest('button, input, textarea, select, [data-tab="1"]'));

    const handleBarMouseDown = (e) => {
        if (!onDragStart || e.button !== 0) return;
        if (isInteractiveTarget(e.target)) return;
        onDragStart(e);
    };

    // 非交互区双击 = 进入/退出全屏
    const handleBarDoubleClick = (e) => {
        if (isInteractiveTarget(e.target)) return;
        onToggleBarMaximize?.();
    };

    return (
        <div
            className={`flex items-center bg-[#e6e6e6] border-b border-[#c8c8c8] flex-shrink-0 h-8 ${onDragStart ? 'cursor-move' : ''}`}
            onMouseDown={handleBarMouseDown}
            onDoubleClick={handleBarDoubleClick}
        >
            <div className="px-3 flex items-center gap-2 flex-shrink-0 select-none">
                <span className="text-[12px] font-semibold text-[#333]">{t('editorChrome.editor')}</span>
            </div>

            <div className="flex-1 flex items-end overflow-x-auto h-full pl-2 pr-2
                            [&::-webkit-scrollbar]:h-[4px]
                            [&::-webkit-scrollbar-track]:bg-transparent
                            [&::-webkit-scrollbar-thumb]:bg-[#c0c0c0]
                            [&::-webkit-scrollbar-thumb]:rounded-full">
                {tabs.map(tab => {
                    const isActive = activeTabId === tab.id;
                    return (
                        <div
                            key={tab.id}
                            data-tab="1"
                            onClick={() => { setHover(null); onSelectTab?.(tab.id); }}
                            onMouseEnter={(e) => handleTabEnter(e, tab)}
                            onMouseLeave={scheduleHide}
                            className={`group relative flex flex-shrink-0 items-center gap-1.5 px-3 py-1 mt-1.5 cursor-pointer select-none transition-colors text-[12px] rounded-t
                                ${isActive
                                    ? 'bg-[#fafafa] text-[#4a90d9] border border-b-0 border-[#c8c8c8]'
                                    : 'text-[#555] hover:bg-[#dcdcdc]'
                                }`}
                        >
                            <span className="flex-shrink-0 flex items-center gap-[1px]" title={tab.nodeId ? t('editorChrome.internalNode') : undefined}>
                                {tab.nodeId && <ArrowRightIcon className="w-2.5 h-2.5" />}
                                {tab.kind === 'flow'
                                    ? <SoftwareFlowIcon className="w-3 h-3" />
                                    : <SoftwareCommandIcon className="w-3 h-3" />
                                }
                            </span>
                            <span className="max-w-[150px] truncate">
                                {tab.title}
                            </span>

                            {/* 本层有未保存修改：红色圆点 + 黑色叹号 */}
                            {tab.dirty && (
                                <span
                                    className="flex-shrink-0 w-[13px] h-[13px] rounded-full bg-[#e5484d] text-black text-[9px] font-bold leading-none flex items-center justify-center"
                                    title={t('editorChrome.unsavedTab')}
                                >
                                    !
                                </span>
                            )}

                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setHover(null);
                                    onCloseTab?.(tab.id);
                                }}
                                className="ml-1 w-4 h-4 flex items-center justify-center rounded text-[10px] opacity-0 group-hover:opacity-100 hover:bg-red-500 hover:text-white transition-all"
                                title={t('editorChrome.close')}
                            >
                                ✕
                            </button>
                        </div>
                    );
                })}
            </div>

            <div className="flex items-center gap-1 px-2 flex-shrink-0">
                {onMinimize && (
                    <button onClick={onMinimize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]" title={t('editorChrome.minimize')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                    </button>
                )}
                {onToggleMaximize && (
                    <button onClick={onToggleMaximize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]" title={maximized ? t('editorChrome.restore') : t('editorChrome.maximize')}>
                        {maximized ? (
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                        ) : (
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                        )}
                    </button>
                )}
                {onCloseWindow && (
                    <button onClick={onCloseWindow} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#555]" title={t('editorChrome.closeAllTabs')}>
                        ✕
                    </button>
                )}
            </div>

            {hover && createPortal(
                <div
                    className="fixed z-[1000000]"
                    style={{ left: hover.left, top: hover.top }}
                    onMouseEnter={cancelHide}
                    onMouseLeave={scheduleHide}
                >
                    {/* pt-2 = 透明桥：从 tab 移到下拉框的过程中 hover 不中断 */}
                    <div className="pt-2 flex flex-col items-start">
                        {/* 实心三角，指向 tab */}
                        <span
                            className="ml-3"
                            style={{
                                display: 'block',
                                width: 0,
                                height: 0,
                                borderLeft: '6px solid transparent',
                                borderRight: '6px solid transparent',
                                borderBottom: '7px solid #d0d0d0',
                            }}
                        />
                        <div className="bg-white border border-[#d0d0d0] rounded-md shadow-xl px-1 py-0 flex flex-col min-w-[140px] max-w-[280px]">
                            {hover.ancestors.map((seg, i) => {
                                const Icon = seg.kind === 'command' ? SoftwareCommandIcon : SoftwareFlowIcon;
                                return (
                                    <button
                                        key={i}
                                        onClick={() => handleSegmentClick(seg.index)}
                                        className="flex items-center gap-1.5 px-1.5 py-1 rounded text-[12px] text-[#333] font-mono text-left hover:bg-[#eef4fb] hover:text-[#4a90d9] transition-colors"
                                        title={t('editorChrome.openSegment', { name: seg.name })}
                                    >
                                        <span className="flex-shrink-0 flex items-center gap-[1px]">
                                            {seg.nodeId && <ArrowRightIcon className="w-2.5 h-2.5" />}
                                            <Icon className="w-3 h-3" />
                                        </span>
                                        <span className="truncate">{seg.name}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
