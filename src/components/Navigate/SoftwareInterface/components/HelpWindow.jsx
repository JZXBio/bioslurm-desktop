import { useTranslation } from 'react-i18next';
// src/components/Navigate/SoftwareInterface/components/HelpWindow.jsx
import { createPortal } from 'react-dom';
import { formatDateTime } from '../../SoftwareBase/utils/time';

export default function HelpWindow({
    root,
    helpModal,
    helpWin,
    setHelpWin,
    setHelpModal,
    startHelpDrag,
    startHelpResize,
    switchHelpCommand,
    helpRefreshing,
    refreshAllHelp,
    helpHeadings,
    helpTocActive,
    scrollHelpEdge,
    scrollToHelpHeading,
    helpBodyRef,
    helpLines,
    helpFlashLine,
    helpLineRefs,
    setHelpMenu,
    stripAnsi,
}) {
    const { t } = useTranslation();
    if (!helpModal || !root) return null;
    return createPortal(
        <div
            className="absolute inset-0 z-[2147483600] bg-black/30"
            onMouseDown={() => setHelpModal(null)}
        >
            <div
                className="absolute bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col pointer-events-auto"
                style={{
                    left: helpWin.maximized ? 0 : helpWin.x,
                    top: helpWin.maximized ? 0 : helpWin.y,
                    width: helpWin.maximized ? '100%' : helpWin.w,
                    height: helpWin.maximized ? '100%' : helpWin.h,
                    borderRadius: helpWin.maximized ? 0 : undefined,
                }}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div
                    className="px-4 py-2.5 border-b border-[#e0e0e0] flex items-center gap-3 cursor-move select-none shrink-0"
                    onMouseDown={helpWin.maximized ? undefined : startHelpDrag}
                >
                    <span className="text-[14px] font-semibold text-[#333]">{helpModal.name} · {t('softwareInterfaceList.helpTitle')}</span>
                    {helpModal.version && <span className="text-[11px] text-[#999]">v{String(helpModal.version).replace(/^v/i, '')}</span>}
                    <span className="text-[11px] text-[#888] font-mono">{helpModal.command}</span>
                    <div className="ml-auto flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
                        <button
                            type="button"
                            onClick={() => setHelpWin((prev) => ({ ...prev, maximized: !prev.maximized }))}
                            className="w-5 h-5 text-[#888] hover:text-[#333]"
                            title={helpWin.maximized ? t('softwareInterfaceList.restore') : t('softwareInterfaceList.maximize')}
                        >{helpWin.maximized ? '❐' : '□'}</button>
                        <button type="button" onClick={() => setHelpModal(null)} className="w-5 h-5 text-[#888] hover:text-[#333]">✕</button>
                    </div>
                </div>
                {helpModal.commands?.length > 0 && (
                    <div className="px-4 py-1.5 border-b border-[#e5e5e5] bg-[#fafafa] flex flex-wrap items-center gap-1">
                        {helpModal.commands.map((command) => (
                            <button
                                key={command}
                                type="button"
                                onClick={() => switchHelpCommand(command)}
                                className={`px-2 py-0.5 rounded border text-[11px] font-mono ${helpModal.command === command ? 'bg-[#e5f0fa] border-[#4a90d9] text-[#2f6fae]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9]'}`}
                            >{command}{helpRefreshing[command] ? ` ${t('softwareInterfaceList.fetchingHelp')}` : ''}</button>
                        ))}
                    </div>
                )}
                <div className="flex-1 min-h-0 flex bg-[#fcfcfc]">
                    <aside className="w-[180px] shrink-0 border-r border-[#e5e5e5] bg-[#fafafa] overflow-y-auto p-2">
                        <button
                            type="button"
                            onClick={() => scrollHelpEdge('top')}
                            className={`block w-full text-left px-2 py-1 rounded text-[11px] ${helpTocActive === 'top' ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'text-[#444] hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                        >Top</button>
                        {helpHeadings.length > 0 ? helpHeadings.map((heading) => (
                            <button
                                key={`${heading.index}-${heading.text}`}
                                type="button"
                                onClick={() => scrollToHelpHeading(heading.index)}
                                className={`block w-full text-left px-2 py-1 rounded text-[11px] truncate ${heading.primary ? 'font-semibold text-[#222]' : 'font-normal text-[#777]'} ${helpTocActive === heading.index ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                                style={{ paddingLeft: 8 + heading.level * 10 }}
                                title={heading.text}
                            >{heading.text}</button>
                        )) : (
                            <div className="px-2 py-1 text-[11px] text-[#aaa]">{t('softwareInterfaceList.noSubtitle')}</div>
                        )}
                        <button
                            type="button"
                            onClick={() => scrollHelpEdge('bottom')}
                            className={`mt-2 block w-full text-left px-2 py-1 rounded text-[11px] ${helpTocActive === 'bottom' ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'text-[#444] hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                        >Bottom</button>
                    </aside>
                    <div
                        ref={helpBodyRef}
                        className="flex-1 min-h-0 overflow-auto p-3 select-text cursor-text"
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setHelpMenu({
                                x: e.clientX,
                                y: e.clientY,
                                selected: window.getSelection()?.toString() || '',
                                all: stripAnsi(helpModal.output),
                            });
                        }}
                    >
                    {helpModal.loading && <div className="text-[12px] text-[#888]">{t('softwareInterfaceList.fetchingHelp')}</div>}
                    {!helpModal.loading && helpModal.error && (
                        <div className="text-[12px] text-[#b03030] mb-2">{helpModal.error}</div>
                    )}
                    {!helpModal.loading && helpModal.output && (() => {
                        const lines = helpLines;
                        const navHeadingMap = new Map(helpHeadings.map((heading) => [heading.index, heading]));
                        return (
                            <div className="text-[12px] leading-5 font-mono whitespace-pre" style={{ tabSize: 8 }}>
                                {lines.map((line, index) => {
                                    const trimmed = line.trim();
                                    const indent = (line.match(/^\s*/) || [''])[0].length;
                                    const navHeading = navHeadingMap.get(index);
                                    const isUsage = /^(usage|USAGE)\b/.test(trimmed);
                                    const isDecorated = /^[*#=]{2,}\s+/.test(trimmed);
                                    const isHeader = !isUsage && (
                                        isDecorated
                                        || (/^[A-Z]/.test(trimmed) && /^(options?|commands?|arguments?|flags?|parameters?|examples?|description|synopsis|notes?|environment|files?)\b/i.test(trimmed))
                                        || (/^[A-Z][A-Z0-9 _/-]{2,}:?$/.test(trimmed) && trimmed.length <= 40)
                                    );
                                    const isOption = /^\s*-{1,2}[A-Za-z0-9?]/.test(line);
                                    const isColon = trimmed.startsWith(':');
                                    let cls = 'text-[#333]';
                                    if (navHeading) cls = navHeading.primary ? 'text-[#222] font-semibold' : 'text-[#666]';
                                    else if (isUsage) cls = 'text-[#2f7d4a] font-bold';
                                    else if (isHeader) cls = 'text-[#1f5f99] font-bold';
                                    else if (isOption) cls = 'text-[#3f7fbf] font-semibold';
                                    else if (isColon) cls = 'text-[#7a5aa0] font-semibold';
                                    else if (indent >= 4) cls = 'text-[#999]';
                                    else if (indent >= 1) cls = 'text-[#666]';
                                    const flash = helpFlashLine === index ? 'bg-[#fff2b8]' : '';
                                    if (isOption) {
                                        const m = line.match(/^(\s*)(-{1,2}\S+)(.*)$/);
                                        if (m) {
                                            return (
                                                <div key={index} ref={(el) => { helpLineRefs.current[index] = el; }} className={`transition-colors duration-500 ${flash}`}>
                                                    <span className="text-[#3f7fbf] font-semibold">{m[1]}{m[2]}</span>
                                                    <span className="text-[#777]">{m[3]}</span>
                                                </div>
                                            );
                                        }
                                    }
                                    return <div key={index} ref={(el) => { helpLineRefs.current[index] = el; }} className={`transition-colors duration-500 ${cls} ${flash}`}>{line || ' '}</div>;
                                })}
                            </div>
                        );
                    })()}
                    {!helpModal.loading && !helpModal.output && !helpModal.error && (
                        <div className="text-[12px] text-[#888]">{t('softwareInterfaceList.noHelpOutput')}</div>
                    )}
                </div>
                </div>
                <div className="px-4 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 min-w-0">
                        <button
                            type="button"
                            onClick={refreshAllHelp}
                            disabled={Object.keys(helpRefreshing).length > 0}
                            className="px-2 py-1 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-50"
                        >{t('softwareInterfaceList.redetect')}</button>
                        <span className="text-[10px] text-[#999] truncate">
                            {t('softwareInterfaceList.lastUpdated')}{helpModal.updatedAt ? formatDateTime(helpModal.updatedAt) : t('softwareInterfaceList.unknownTime')}
                        </span>
                    </div>
                    <button type="button" onClick={() => setHelpModal(null)} className="px-4 py-1.5 text-[12px] border border-[#c8c8c8] rounded bg-white shrink-0">{t('softwareInterfaceList.close')}</button>
                </div>
                {!helpWin.maximized && (
                    <div
                        onMouseDown={startHelpResize}
                        className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                        title={t('softwareInterfaceList.resize')}
                    >
                        <div className="absolute right-1 bottom-1 w-2 h-2 border-r border-b border-[#999]" />
                    </div>
                )}
            </div>
        </div>,
        root
    );
}
