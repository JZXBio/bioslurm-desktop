// src/components/LeftPanel/BioSlurmFunction.jsx
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
    LocalCodeIcon,
    LocalAceCodeIcon,
    SoftwareWorkspaceIcon,
    SoftwareInterfaceIcon,
    RunIcon,
    RemoteHostIcon,
    RemoteHostConnectedIcon,
    ServerConfigIcon,
} from '../icons/Navigate';

const WINDOW_ICONS = {
    'code-editor': LocalCodeIcon,
    'ace-code-editor': LocalAceCodeIcon,
    'cmd-script': SoftwareWorkspaceIcon,
    'analysis-flow': SoftwareWorkspaceIcon,
    'soft-interface': SoftwareInterfaceIcon,
    'run': RunIcon,
    'server-config': ServerConfigIcon,
};

const WINDOW_LABELS = {
    'code-editor': 'rail.labels.codeEditorMonaco',
    'ace-code-editor': 'rail.labels.codeEditorAce',
    'cmd-script': 'rail.labels.commandFlow',
    'analysis-flow': 'rail.labels.commandFlow',
    'soft-interface': 'rail.labels.softwareInterface',
    'run': 'rail.labels.runJob',
    'server-config': 'rail.labels.serverConfig',
};

const WINDOW_ORDER = ['cmd-script', 'analysis-flow', 'soft-interface', 'run', 'server-config', 'code-editor', 'ace-code-editor'];
const WINDOW_SHORT_LABELS = {
    'code-editor': 'Monaco',
    'ace-code-editor': 'ACE',
    'cmd-script': 'rail.labels.commandFlow',
    'analysis-flow': 'rail.labels.commandFlow',
    'soft-interface': 'rail.labels.softwareInterface',
    'run': 'rail.labels.runJob',
    'server-config': 'rail.labels.serverConfig',
};
const LAYOUT_LS_KEY = 'bioslurm_left_rail_collapsed';
const RAIL_HIDDEN_LS_KEY = 'bioslurm_left_rail_hidden';
const RAIL_MODE_LS_KEY = 'bioslurm_left_rail_mode';
const RAIL_ICON_SCOPE_LS_KEY = 'bioslurm_left_rail_icon_scope';
const RAIL_ALL_TYPES = ['code-editor', 'ace-code-editor', 'cmd-script', 'soft-interface', 'run', 'server-config'];

function readCollapsed() {
    try { return localStorage.getItem(LAYOUT_LS_KEY) === '1'; } catch { return false; }
}

function readRailHidden() {
    try { return localStorage.getItem(RAIL_HIDDEN_LS_KEY) === '1'; } catch { return false; }
}

function readRailMode() {
    try { return localStorage.getItem(RAIL_MODE_LS_KEY) === 'labeled' ? 'labeled' : 'compact'; } catch { return 'compact'; }
}

function readRailIconScope() {
    try { return localStorage.getItem(RAIL_ICON_SCOPE_LS_KEY) === 'open' ? 'open' : 'all'; } catch { return 'all'; }
}

function LayoutMenuPortal({ menu, isHidden, railMode, railIconScope, onClose, onShow, onHide, onMode, onScope }) {
    const { t } = useTranslation();
    return createPortal(
        <div className="fixed inset-0 z-[2147483604]" onMouseDown={onClose}>
            <div
                className="absolute w-[220px] rounded-lg border border-[#4a4a4a] bg-[#252526] shadow-2xl p-2"
                style={{
                    left: Math.max(4, Math.min(menu.x, window.innerWidth - 228)),
                    top: Math.max(4, Math.min(menu.y, window.innerHeight - 172)),
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div className="px-1 pb-1.5 text-[10px] text-gray-500">{t('rail.layout')}</div>
                <div className="grid grid-cols-2 gap-1">
                    <button
                        type="button"
                        onClick={() => { onShow(); onClose(); }}
                        className={`h-7 px-1.5 rounded border text-[11px] transition-colors ${!isHidden ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                    >{t('rail.showRail')}</button>
                    <button
                        type="button"
                        onClick={() => { onHide(); onClose(); }}
                        className="h-7 px-1.5 rounded border border-[#4a4a4a] bg-[#333333] text-[11px] text-gray-300 hover:bg-[#3d3d3d]"
                    >{t('rail.hideRail')}</button>
                    <button
                        type="button"
                        onClick={() => { onMode('compact'); onClose(); }}
                        className={`h-7 px-1.5 rounded border text-[11px] transition-colors ${railMode === 'compact' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                    >{t('rail.compactIcons')}</button>
                    <button
                        type="button"
                        onClick={() => { onMode('labeled'); onClose(); }}
                        className={`h-7 px-1.5 rounded border text-[11px] transition-colors ${railMode === 'labeled' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                    >{t('rail.labeledIcons')}</button>
                    <button
                        type="button"
                        onClick={() => { onScope('open'); onClose(); }}
                        className={`h-7 px-1.5 rounded border text-[11px] transition-colors ${railIconScope === 'open' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                    >{t('rail.onlyOpen')}</button>
                    <button
                        type="button"
                        onClick={() => { onScope('all'); onClose(); }}
                        className={`h-7 px-1.5 rounded border text-[11px] transition-colors ${railIconScope === 'all' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                    >{t('rail.allIcons')}</button>
                </div>
            </div>
        </div>,
        document.body
    );
}

function BioSlurmFunction({ onToggleServerManager, serverManagerActive = false, onToggleNavigate, navigateActive = false, connected = false, onDisconnect, onOpenServerManager }) {
    const { t } = useTranslation();
    const [isCollapsed, setIsCollapsed] = useState(readCollapsed);
    const [isHidden, setIsHidden] = useState(readRailHidden);
    const [railMode, setRailMode] = useState(readRailMode);
    const [railIconScope, setRailIconScope] = useState(readRailIconScope);
    const [openWindows, setOpenWindows] = useState([]);
    const [activeId, setActiveId] = useState(null);
    const [pageVisible, setPageVisible] = useState(false);
    const [railMenu, setRailMenu] = useState(null);
    const [layoutMenu, setLayoutMenu] = useState(null);
    const [railServerMenu, setRailServerMenu] = useState(null);
    const [hideRailConfirm, setHideRailConfirm] = useState(false);

    const applyCollapsed = (value) => {
        setIsCollapsed(value);
        try {
            if (value) localStorage.setItem(LAYOUT_LS_KEY, '1');
            else localStorage.removeItem(LAYOUT_LS_KEY);
        } catch { /* ignore */ }
    };

    const applyRailHidden = (value) => {
        setIsHidden(value);
        try {
            if (value) localStorage.setItem(RAIL_HIDDEN_LS_KEY, '1');
            else localStorage.removeItem(RAIL_HIDDEN_LS_KEY);
        } catch { /* ignore */ }
        if (!value) applyCollapsed(false);
    };

    const applyRailMode = (value) => {
        const next = value === 'labeled' ? 'labeled' : 'compact';
        setRailMode(next);
        try { localStorage.setItem(RAIL_MODE_LS_KEY, next); } catch { /* ignore */ }
    };

    const applyRailIconScope = (value) => {
        const next = value === 'all' ? 'all' : 'open';
        setRailIconScope(next);
        try { localStorage.setItem(RAIL_ICON_SCOPE_LS_KEY, next); } catch { /* ignore */ }
    };

    useEffect(() => {
        const reset = () => {
            applyCollapsed(false);
            applyRailHidden(false);
            applyRailMode('compact');
            applyRailIconScope('all');
        };
        const applyMode = (event) => {
            if (event?.detail?.railMode) applyRailMode(event.detail.railMode);
            if (event?.detail?.railIconScope) applyRailIconScope(event.detail.railIconScope);
            if (event?.detail?.railCollapsed !== undefined) applyCollapsed(!!event.detail.railCollapsed);
            if (event?.detail?.railHidden !== undefined) applyRailHidden(!!event.detail.railHidden);
        };
        window.addEventListener('bioslurm-reset-layout', reset);
        window.addEventListener('bioslurm-layout-changed', applyMode);
        return () => {
            window.removeEventListener('bioslurm-reset-layout', reset);
            window.removeEventListener('bioslurm-layout-changed', applyMode);
        };
    }, []);

    useEffect(() => {
        const onWindows = (event) => {
            const detail = event?.detail || {};
            setOpenWindows(Array.isArray(detail.windows) ? detail.windows : []);
            setActiveId(detail.activeId || null);
            setPageVisible(!!detail.visible);
        };
        window.addEventListener('bioslurm-navigate-windows', onWindows);
        window.dispatchEvent(new CustomEvent('bioslurm-navigate-request-state'));
        return () => window.removeEventListener('bioslurm-navigate-windows', onWindows);
    }, []);

    useEffect(() => {
        if (!railMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-rail-menu]')) return;
            setRailMenu(null);
        };
        const onKeyDown = (event) => {
            if (event.key === 'Escape') setRailMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [railMenu]);

    const visibleWindows = [...openWindows]
        .filter((win) => WINDOW_ICONS[win.type])
        .sort((a, b) => WINDOW_ORDER.indexOf(a.type) - WINDOW_ORDER.indexOf(b.type));

    const railItems = railIconScope === 'all'
        ? RAIL_ALL_TYPES.map((type) => {
            const open = openWindows.find((win) => win.type === type)
                || (type === 'cmd-script' ? openWindows.find((win) => win.type === 'analysis-flow') : null);
            return open
                ? { ...open, type }
                : { id: `closed:${type}`, type, title: WINDOW_LABELS[type] || type, closed: true };
        })
        : visibleWindows;

    useEffect(() => {
        const hasContent = railItems.length > 0;
        const width = !hasContent || isCollapsed || isHidden ? 0 : (railMode === 'labeled' ? 64 : 48);
        document.documentElement.style.setProperty('--bioslurm-rail-width', `${width}px`);
    }, [railItems.length, isCollapsed, isHidden, railMode]);

    useEffect(() => () => {
        document.documentElement.style.setProperty('--bioslurm-rail-width', '0px');
    }, []);

    if (isHidden || railItems.length === 0) return null;

    if (isCollapsed) {
        return (
            <div className="relative w-0 flex-shrink-0">
                <button
                    onClick={() => applyCollapsed(false)}
                    onContextMenu={(event) => {
                        event.preventDefault();
                        event.stopPropagation();
                        setLayoutMenu({ x: event.clientX, y: event.clientY });
                    }}
                    className="absolute left-0 top-1/2 -translate-y-1/2 z-[9999] pointer-events-auto w-4 h-8 flex items-center justify-center rounded-r bg-[#242424] text-gray-500 opacity-20 hover:opacity-100 hover:text-gray-200 hover:bg-[#333333] transition-opacity"
                    title={t('rail.showRail')}
                >
                    <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="3.5,1.5 7,5 3.5,8.5" /></svg>
                </button>
                {layoutMenu && (
                    <LayoutMenuPortal
                        menu={layoutMenu}
                        isHidden={isHidden}
                        railMode={railMode}
                        railIconScope={railIconScope}
                        onClose={() => setLayoutMenu(null)}
                        onShow={() => applyRailHidden(false)}
                        onHide={() => applyRailHidden(true)}
                        onMode={applyRailMode}
                        onScope={applyRailIconScope}
                    />
                )}
            </div>
        );
    }

    return (
        <div data-bioslurm-left-rail="1" className={`group relative z-[10000] ${railMode === 'labeled' ? 'w-16' : 'w-12'} bg-[#1a1a1a] border-r border-[#2d2d2d] flex flex-col items-center py-0 gap-0 flex-shrink-0`}>
            <button
                onClick={() => applyCollapsed(true)}
                onContextMenu={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    setLayoutMenu({ x: event.clientX, y: event.clientY });
                }}
                className="absolute left-0 top-1/2 -translate-y-1/2 z-10 w-4 h-8 flex items-center justify-center rounded-r bg-[#242424] text-gray-500 opacity-0 group-hover:opacity-100 hover:text-gray-200 hover:bg-[#333333] transition-opacity"
                title={t('rail.hideRail')}
            >
                <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="6.5,1.5 3,5 6.5,8.5" /></svg>
            </button>
            <button
                type="button"
                onClick={() => onToggleNavigate?.()}
                title={t('rail.navigate')}
                className={`${railMode === 'labeled' ? 'w-16 h-14 flex-col gap-1' : 'w-12 h-10'} flex items-center justify-center transition-colors ${navigateActive ? 'bg-[#5a5a60] text-white' : 'text-gray-400 hover:text-white hover:bg-[#2d2d2d]'}`}
            >
                <svg viewBox="0 0 24 24" className={railMode === 'labeled' ? 'w-7 h-7' : 'w-6 h-6'} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M22 2L11 13" />
                    <path d="M22 2l-7 20-4-9-9-4 20-7z" />
                </svg>
                {railMode === 'labeled' && (
                    <span className="text-[10px] leading-none whitespace-nowrap">{t('rail.navigate')}</span>
                )}
            </button>
            <button
                type="button"
                onClick={() => onToggleServerManager?.()}
                onContextMenu={(event) => {
                    if (!connected) return;
                    event.preventDefault();
                    event.stopPropagation();
                    setRailServerMenu({ x: event.clientX, y: event.clientY });
                }}
                title={t('rail.remoteHost')}
                style={{ order: 20 }}
                className={`mb-1 ${railMode === 'labeled' ? 'w-16 h-14 flex-col gap-1' : 'w-12 h-10'} flex items-center justify-center transition-colors ${serverManagerActive ? 'bg-[#5a5a60] text-white' : 'text-gray-400 hover:text-white hover:bg-[#2d2d2d]'}`}
            >
                {connected
                    ? <RemoteHostConnectedIcon className={railMode === 'labeled' ? 'w-7 h-7' : 'w-6 h-6'} />
                    : <RemoteHostIcon className={railMode === 'labeled' ? 'w-7 h-7' : 'w-6 h-6'} />}
                {railMode === 'labeled' && (
                    <span className="text-[10px] leading-none whitespace-nowrap">{t('rail.remoteShort')}</span>
                )}
            </button>
            <div style={{ order: 15 }} className="w-8 border-t border-[#3a3a3a] my-1 flex-shrink-0" />
            {railItems.map((win) => {
                const Icon = WINDOW_ICONS[win.type];
                const active = !win.closed && pageVisible && win.id === activeId;
                return (
                    <button
                        key={win.id}
                        type="button"
                        onClick={() => {
                            if (win.closed) {
                                window.dispatchEvent(new CustomEvent('bioslurm-navigate-open-type', { detail: { type: win.type } }));
                                return;
                            }
                            window.dispatchEvent(new CustomEvent('bioslurm-navigate-activate', { detail: { id: win.id } }));
                            window.dispatchEvent(new CustomEvent('bioslurm-navigate-open-window', { detail: { id: win.id } }));
                        }}
                        onContextMenu={(e) => {
                            if (win.closed) return;
                            e.preventDefault();
                            e.stopPropagation();
                            setRailMenu({ x: e.clientX, y: e.clientY, win });
                        }}
                        className={`${railMode === 'labeled' ? 'w-16 h-14 flex-col gap-1' : 'w-12 h-10'} flex items-center justify-center transition-colors ${active ? 'bg-[#5a5a60] text-white' : 'text-gray-400 hover:text-white hover:bg-[#2d2d2d]'}`}
                        style={{ order: win.type === 'server-config' ? 20 : (win.type === 'code-editor' || win.type === 'ace-code-editor') ? 10 : 30 }}
                        title={WINDOW_LABELS[win.type] ? t(WINDOW_LABELS[win.type]) : (win.title || t('rail.window'))}
                    >
                        <Icon className={railMode === 'labeled' ? 'w-7 h-7' : 'w-6 h-6'} />
                        {railMode === 'labeled' && (
                            <span className="text-[10px] leading-none whitespace-nowrap">{WINDOW_SHORT_LABELS[win.type] ? t(WINDOW_SHORT_LABELS[win.type]) : win.title}</span>
                        )}
                    </button>
                );
            })}
            <div style={{ order: 25 }} className="w-8 border-t border-[#3a3a3a] my-1 flex-shrink-0" />
            {railMenu && createPortal(
                <div
                    data-rail-menu
                    className="fixed z-[2147483603] w-[88px] bg-white border border-[#d0d0d0] rounded shadow-xl py-0 overflow-hidden"
                    style={{
                        left: Math.min(railMenu.x, window.innerWidth - 98),
                        top: Math.min(railMenu.y, window.innerHeight - 72),
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {!(pageVisible && railMenu.win.id === activeId) && (
                        <button
                            type="button"
                            onClick={() => {
                                window.dispatchEvent(new CustomEvent('bioslurm-navigate-activate', { detail: { id: railMenu.win.id } }));
                                window.dispatchEvent(new CustomEvent('bioslurm-navigate-open-window', { detail: { id: railMenu.win.id } }));
                                setRailMenu(null);
                            }}
                            className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >{t('rail.open')}</button>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            window.dispatchEvent(new CustomEvent('bioslurm-navigate-close-window', { detail: { id: railMenu.win.id } }));
                            setRailMenu(null);
                        }}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('rail.close')}</button>
                </div>,
                document.body
            )}
            {railServerMenu && createPortal(
                <div
                    className="fixed inset-0 z-[2147483604]"
                    onMouseDown={() => setRailServerMenu(null)}
                    onContextMenu={(event) => { event.preventDefault(); setRailServerMenu(null); }}
                >
                    <div
                        className="absolute min-w-[90px] bg-[#f5f5f5] border border-[#d0d0d0] shadow-2xl select-none overflow-hidden"
                        style={{
                            left: Math.max(4, Math.min(railServerMenu.x, window.innerWidth - 104)),
                            top: Math.max(4, Math.min(railServerMenu.y, window.innerHeight - 70)),
                        }}
                        onMouseDown={(event) => event.stopPropagation()}
                        onContextMenu={(event) => event.preventDefault()}
                    >
                        <button
                            type="button"
                            onClick={() => { setRailServerMenu(null); onDisconnect?.(); }}
                            className="w-full block px-1 py-1 text-sm text-center text-[#333333] hover:bg-[#e0e0e0] transition-colors cursor-pointer"
                        >{t('rail.disconnect')}</button>
                        <button
                            type="button"
                            onClick={() => { setRailServerMenu(null); onOpenServerManager?.(); }}
                            className="w-full block px-1 py-1 text-sm text-center text-[#333333] hover:bg-[#e0e0e0] transition-colors cursor-pointer"
                        >{t('rail.info')}</button>
                    </div>
                </div>,
                document.body
            )}
            {layoutMenu && (
                <LayoutMenuPortal
                    menu={layoutMenu}
                    isHidden={isHidden}
                    railMode={railMode}
                    railIconScope={railIconScope}
                    onClose={() => setLayoutMenu(null)}
                    onShow={() => applyRailHidden(false)}
                    onHide={() => { setLayoutMenu(null); setHideRailConfirm(true); }}
                    onMode={applyRailMode}
                    onScope={applyRailIconScope}
                />
            )}

            {hideRailConfirm && createPortal(
                <div
                    className="fixed inset-0 z-[2147483605] flex items-center justify-center bg-black/50"
                    onMouseDown={() => setHideRailConfirm(false)}
                >
                    <div
                        className="w-[360px] rounded-lg border border-[#4a4a4a] bg-[#2d2d30] p-4 shadow-2xl"
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        <h3 className="text-sm font-semibold text-gray-200">{t('rail.hideTitle')}</h3>
                        <p className="mt-2 text-[12px] leading-5 text-gray-400">
                            {t('rail.hideDesc')}
                        </p>
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setHideRailConfirm(false)}
                                className="px-3 h-7 rounded border border-[#4a4a4a] bg-[#333333] text-[12px] text-gray-300 hover:bg-[#3d3d3d]"
                            >{t('common.cancel')}</button>
                            <button
                                type="button"
                                onClick={() => { setHideRailConfirm(false); applyRailHidden(true); }}
                                className="px-3 h-7 rounded bg-[#4a90d9] text-[12px] text-white hover:bg-[#3a7bc8]"
                            >{t('rail.confirmHide')}</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}

export default BioSlurmFunction;
