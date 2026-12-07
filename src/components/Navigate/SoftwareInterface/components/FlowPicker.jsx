import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { formatDateTime } from '../../SoftwareBase/utils/time';
import { formatContentSize } from '../../SoftwareBase/utils/size';

export default function FlowPicker({
    open,
    root,
    win,
    setWin,
    onClose,
    onDragStart,
    onResizeStart,
    searchInput,
    setSearchInput,
    onSearch,
    loading,
    rows,
    highestCount,
    selectedFlow,
    onSelectFlow,
    onContextMenu,
    draggingRef,
    setTooltip,
    tooltip,
    contextMenu,
    onOpenInWorkspace,
}) {
    const { t } = useTranslation();
    if (!open || !root) return null;
    return createPortal(
        <div className="absolute inset-0 z-[2147483606] bg-black/20" onMouseDown={onClose}>
            <div
                className="absolute bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col"
                style={{
                    left: win.maximized ? 0 : win.x,
                    top: win.maximized ? 0 : win.y,
                    width: win.maximized ? '100%' : win.w,
                    height: win.maximized ? '100%' : win.h,
                    borderRadius: win.maximized ? 0 : undefined,
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div
                    className="px-3 py-1.5 border-b border-[#e0e0e0] bg-[#f5f5f5] flex items-center gap-2 cursor-move select-none shrink-0"
                    onMouseDown={win.maximized ? undefined : onDragStart}
                >
                    <span className="text-[13px] font-semibold text-[#444] shrink-0">{t('softwareInterfaceList.chooseFlow')}</span>
                    <div className="flex-1 min-w-0 flex items-center gap-1 ml-2" onMouseDown={(event) => event.stopPropagation()}>
                        <input
                            value={searchInput}
                            onChange={(event) => setSearchInput(event.target.value)}
                            onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                    event.preventDefault();
                                    onSearch?.();
                                }
                            }}
                            placeholder={t('softwareInterfaceList.searchFlowPlaceholder')}
                            className="flex-1 min-w-0 h-[24px] px-2 text-[11px] border border-[#d0d0d0] rounded focus:outline-none focus:border-[#4a90d9] bg-white"
                        />
                        <button type="button" onClick={onSearch} className="shrink-0 h-[24px] px-2 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff]">{t('softwareInterfaceList.search')}</button>
                    </div>
                    <div className="flex items-center gap-1" onMouseDown={(event) => event.stopPropagation()}>
                        <button type="button" onClick={() => setWin((prev) => ({ ...prev, maximized: !prev.maximized }))} className="w-5 h-5 text-[#888] hover:text-[#333]" title={win.maximized ? t('softwareInterfaceList.restore') : t('softwareInterfaceList.maximize')}>{win.maximized ? '❐' : '□'}</button>
                        <button type="button" onClick={onClose} className="w-5 h-5 text-[#888] hover:text-[#333]">✕</button>
                    </div>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 bg-[#f3f4f6]">
                    {loading && <div className="px-2 py-2 text-[11px] text-[#999]">{t('softwareInterfaceList.loading')}</div>}
                    {!loading && rows.length === 0 && (
                        <div className="px-2 py-4 text-[11px] text-[#999] text-center">
                            {highestCount === 0 ? t('softwareInterfaceList.noFlows') : t('softwareInterfaceList.noMatchFlows')}
                        </div>
                    )}
                    {!loading && rows.length > 0 && (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-1.5">
                            {rows.map((record) => (
                                <button
                                    key={record.id}
                                    type="button"
                                    onClick={() => onSelectFlow?.(record)}
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        event.stopPropagation();
                                        onContextMenu?.(event, record);
                                    }}
                                    onMouseEnter={(event) => {
                                        if (draggingRef?.current) return;
                                        const rect = event.currentTarget.getBoundingClientRect();
                                        setTooltip?.({
                                            record,
                                            left: Math.min(window.innerWidth - 280, rect.left + 8),
                                            top: Math.min(window.innerHeight - 150, rect.bottom + 4),
                                        });
                                    }}
                                    onMouseLeave={() => setTooltip?.(null)}
                                    className={`w-full h-[30px] text-left px-2 rounded border flex items-center gap-2 hover:border-[#4a90d9] hover:bg-[#eef5ff] ${selectedFlow?.id === record.id ? 'bg-[#e5f0fa] border-[#4a90d9]' : 'bg-white border-[#e0e0e0]'}`}
                                >
                                    <span className="flex-1 min-w-0 text-[12px] text-[#333] truncate">{record.name || t('softwareInterfaceList.untitled')}</span>
                                    {(record.command_type === 'flow' || Array.isArray(record.content_json?.nodes)) ? (
                                        <span className="shrink-0 px-1.5 py-[1px] rounded border text-[10px] bg-[#e2d9ff] text-[#7B61FF] border-[#cdb8ff]">flow</span>
                                    ) : (
                                        <span className="shrink-0 px-1.5 py-[1px] rounded border text-[10px] bg-[#d1fae5] text-[#047857] border-[#6ee7b7]">unit</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    )}
                </div>
                {!win.maximized && (
                    <div onMouseDown={onResizeStart} className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize" title={t('softwareInterfaceList.resize')}>
                        <div className="absolute right-1 bottom-1 w-2 h-2 border-r border-b border-[#999]" />
                    </div>
                )}
            </div>
            {tooltip && (
                <div
                    className="fixed z-[2147483602] w-[260px] rounded bg-[#2b2b2b] text-white shadow-xl px-2.5 py-2 text-[11px] pointer-events-none"
                    style={{ left: tooltip.left, top: tooltip.top }}
                >
                    <div className="text-[12px] font-semibold truncate">{tooltip.record.name || t('softwareInterfaceList.untitled')}</div>
                    <div className="mt-1 text-[#d0d0d0] truncate">{t('softwareInterfaceList.noteLabel')}{tooltip.record.content_json?.note || tooltip.record.note || t('softwareInterfaceList.none')}</div>
                    <div className="text-[#d0d0d0]">{t('softwareInterfaceList.created')}{formatDateTime(tooltip.record.created_at)}</div>
                    <div className="text-[#d0d0d0]">{t('softwareInterfaceList.updated')}{formatDateTime(tooltip.record.updated_at)}</div>
                    <div className="text-[#d0d0d0]">{t('softwareInterfaceList.size')}{formatContentSize(tooltip.record.content_size)}</div>
                </div>
            )}
            {contextMenu && (
                <div
                    data-flow-ctx-menu
                    className="fixed z-[2147483603] w-[170px] bg-white border border-[#d0d0d0] rounded shadow-xl py-0"
                    style={{
                        left: Math.min(contextMenu.x, window.innerWidth - 180),
                        top: Math.min(contextMenu.y, window.innerHeight - 50),
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => onOpenInWorkspace?.(contextMenu.record)}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareInterfaceList.jumpToFlow')}</button>
                </div>
            )}
        </div>,
        root
    );
}
