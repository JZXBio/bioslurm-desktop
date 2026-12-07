import { useTranslation } from 'react-i18next';
// src/components/Navigate/SoftwareInterface/components/EditorWindow.jsx

export default function EditorWindow({
    editor,
    windows = [],
    maximized = false,
    shell = { x: 0, y: 0, w: 640, h: 600 },
    shellRef,
    needsScroll = false,
    bodyRef,
    onStartDrag,
    onTabClick,
    onTabClose,
    onMinimize,
    onToggleMaximize,
    onCloseAll,
    onStartResize,
    children,
}) {
    const { t } = useTranslation();
    return (
        <div
            ref={shellRef}
            className="absolute bg-[#f7f7f7] border border-[#b8b8b8] rounded-lg shadow-2xl flex flex-col overflow-hidden"
            style={{
                left: maximized ? 0 : shell.x,
                top: maximized ? 0 : shell.y,
                width: maximized ? '100%' : shell.w,
                height: maximized ? '100%' : shell.h,
                maxHeight: maximized ? '100%' : `calc(100% - ${shell.y + 12}px)`,
                borderRadius: maximized ? 0 : undefined,
                zIndex: 1100,
            }}
        >
            <div
                className="h-8 px-2 flex items-center gap-1 bg-[#efefef] border-b border-[#d8d8d8] rounded-t-lg cursor-move flex-shrink-0 select-none"
                onMouseDown={onStartDrag}
                onDoubleClick={(e) => {
                    if (e.target.closest?.('button,[data-editor-tab]')) return;
                    onToggleMaximize();
                }}
            >
                <span className="shrink-0 px-1 text-[12px] font-semibold text-[#555]">{t('softwareInterfaceList.editor')}</span>
                <div className="flex items-end gap-1 min-w-0 flex-1 overflow-x-auto thin-scrollbar self-stretch">
                    {windows.map((win) => {
                        const isActive = win.key === editor.key;
                        return (
                            <div
                                key={win.key}
                                data-editor-tab
                                onMouseDown={(e) => e.stopPropagation()}
                                onClick={() => onTabClick(win.key)}
                                className={`group h-6 px-2 flex items-center gap-1 rounded-t border border-b-0 cursor-pointer max-w-[190px] ${isActive ? 'bg-white border-[#c8c8c8] text-[#333]' : 'bg-[#e4e4e4] border-transparent text-[#666]'}`}
                                title={win.draft.name || t('softwareInterfaceList.untitled')}
                            >
                                <span className="text-[12px] truncate">{win.draft.name || t('softwareInterfaceList.untitled')}</span>
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); onTabClose(win.key); }}
                                    className="w-4 h-4 flex items-center justify-center rounded text-[10px] text-[#888] hover:bg-[#ddd] hover:text-[#333]"
                                    title={t('softwareInterfaceList.close')}
                                >✕</button>
                            </div>
                        );
                    })}
                </div>
                <button
                    type="button"
                    onClick={() => onMinimize()}
                    className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]"
                    title={t('softwareRunEditor.minimize')}
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                </button>
                <button
                    type="button"
                    onClick={onToggleMaximize}
                    className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]"
                    title={maximized ? t('softwareInterfaceList.restore') : t('softwareInterfaceList.maximize')}
                >
                    {maximized ? (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                    ) : (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                    )}
                </button>
                <button
                    type="button"
                    onClick={onCloseAll}
                    className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#555]"
                    title={t('softwareInterfaceList.closeAllTabs')}
                >✕</button>
            </div>
            <div className={`flex-1 min-h-0 ${needsScroll ? 'overflow-y-auto' : 'overflow-y-hidden'} thin-scrollbar p-3`}>
                <div ref={bodyRef}>
                    {children}
                </div>
            </div>
            {!maximized && (
                <div
                    onMouseDown={onStartResize}
                    className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                    title={t('softwareInterfaceList.resize')}
                >
                    <div className="absolute right-1 bottom-1 w-2.5 h-2.5 border-r-2 border-b-2 border-[#999]" />
                </div>
            )}
        </div>
    );
}
