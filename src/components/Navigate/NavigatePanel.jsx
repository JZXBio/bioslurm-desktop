// src/components/Navigate/NavigatePanel.jsx
import { useState, useEffect, useCallback, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import LocalCodeManager from './LocalCodeManager';
import LocalAceCodeManager from './LocalAceCodeManager';
import SoftwareBase from './SoftwareBase';
import SoftwareInterfaceWorkspace from './SoftwareInterface';
import SoftwareRunWorkspace from './SoftwareRun';
import ServerConfigPanel from './ServerConfig/ServerConfigPanel';
import useTransferStore from '../../store/transferStore';
import useSoftwareCommandStore from '../../store/softwareCommandStore';

// 🔥 恢复你原本的图标引入 + 新增 SoftwareWorkspaceIcon
import {
    LocalCodeIcon,
    LocalAceCodeIcon,
    FileTransferIcon,
    SoftwareWorkspaceIcon,
    SoftwareInterfaceIcon,
    RunIcon,
    RemoteHostIcon,
    RemoteHostConnectedIcon,
    ServerConfigIcon,
} from '../icons/Navigate';

const NAV_GROUPS = [
    {
        id: 'bio-flow',
        titleKey: 'navigatePanel.bioFlow',
        items: [
            // 🔥 合并入口，使用新图标
            { id: 'workspace', type: 'cmd-script', labelKey: 'navigatePanel.commandFlow', descriptionKey: 'navigatePanel.commandFlowDesc', icon: SoftwareWorkspaceIcon },
            { id: 'soft-interface', type: 'soft-interface', labelKey: 'navigatePanel.softInterface', descriptionKey: 'navigatePanel.softInterfaceDesc', icon: SoftwareInterfaceIcon },
            { id: 'run', type: 'run', labelKey: 'navigatePanel.runJobs', descriptionKey: 'navigatePanel.runJobsDesc', icon: RunIcon },
        ],
    },
];

// 🔥 恢复原本的本地主机图标配置
const LOCAL_HOST_GROUP = {
    id: 'local-host',
    titleKey: 'navigatePanel.localHost',
    items: [
        { id: 'code-editor',     type: 'code-editor',     labelKey: 'navigatePanel.codeMonaco', icon: LocalCodeIcon },
        { id: 'ace-code-editor', type: 'ace-code-editor', labelKey: 'navigatePanel.codeAce',  icon: LocalAceCodeIcon },
    ],
};

const WINDOW_TITLE_KEYS = {
    'soft-interface': 'navigatePanel.softInterface',
    'run': 'navigatePanel.runJobs',
    'cmd-script': 'navigatePanel.commandFlow',
    'analysis-flow': 'navigatePanel.commandFlow',
    'r-plot-entry': 'navigatePanel.rPlot',
    'ace-code-editor': 'navigatePanel.localAce',
    'server-config': 'navigatePanel.serverConfig',
};

const CARD_SIZE_CLS = 'w-[200px] h-[120px]';
const formatCount = (num) => (num > 99 ? '99+' : num);

// ============================================================
// 主面板组件
// ============================================================
function NavigatePanel({
    // props
    visible, toggleSignal = 0, onClose, onToggleServerManager, onDisconnect,
    connected = false, isConnecting = false, currentServer = null,
}) {
    const { t } = useTranslation();
    const [windowState, setWindowState] = useState({ windows: [], activeId: null });
    const { windows, activeId } = windowState;
    const [confirmDisconnectOpen, setConfirmDisconnectOpen] = useState(false);
    const transferTasks = useTransferStore((s) => s.tasks);
    
    const runningTaskCount = transferTasks.filter(
        (t) => t.status === 'running' || t.status === 'pending' || t.status === 'paused'
    ).length;

    const openWindow = useCallback((item) => {
        setWindowState((prev) => {
            const existing = prev.windows.find((w) => w.type === item.type);
            if (existing) return { ...prev, activeId: existing.id };
            const newWindow = { id: `win_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`, type: item.type, title: item.labelKey ? t(item.labelKey) : item.label, icon: item.icon };
            return { windows: [...prev.windows, newWindow], activeId: newWindow.id };
        });
    }, [t]);

    useEffect(() => {
        const handler = (event) => {
            const detail = event?.detail || {};
            if (!detail.id) return;
            openWindow({ type: 'cmd-script', label: t('navigatePanel.commandFlow'), icon: SoftwareWorkspaceIcon });
            useSoftwareCommandStore.getState().requestOpenRecord(detail);
        };
        window.addEventListener('bioslurm-open-command-record', handler);
        return () => window.removeEventListener('bioslurm-open-command-record', handler);
    }, [openWindow]);

    const broadcastNavigateWindows = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-navigate-windows', {
            detail: {
                activeId,
                visible,
                windows: windows.map(({ id, type, title }) => ({ id, type, title })),
            },
        }));
    }, [windows, activeId, visible]);

    useEffect(() => {
        broadcastNavigateWindows();
    }, [broadcastNavigateWindows]);

    useEffect(() => {
        const activate = (event) => {
            const id = event?.detail?.id;
            if (!id) return;
            setWindowState((prev) => (prev.windows.some((w) => w.id === id) ? { ...prev, activeId: id } : prev));
        };
        const request = () => broadcastNavigateWindows();
        window.addEventListener('bioslurm-navigate-activate', activate);
        window.addEventListener('bioslurm-navigate-request-state', request);
        return () => {
            window.removeEventListener('bioslurm-navigate-activate', activate);
            window.removeEventListener('bioslurm-navigate-request-state', request);
        };
    }, [broadcastNavigateWindows]);

    const minimizeActiveWindow = useCallback(() => setWindowState((prev) => ({ ...prev, activeId: null })), []);
    const lastSignalRef = useRef(toggleSignal);

    useEffect(() => {
        if (toggleSignal === lastSignalRef.current) return;
        lastSignalRef.current = toggleSignal;
        if (activeId) minimizeActiveWindow();
    }, [toggleSignal, activeId, minimizeActiveWindow]);

    const closeWindow = useCallback((windowId) => {
        setWindowState((prev) => ({
            windows: prev.windows.filter((w) => w.id !== windowId),
            activeId: prev.activeId === windowId ? null : prev.activeId,
        }));
    }, []);

    useEffect(() => {
        const closeFromRail = (event) => {
            const id = event?.detail?.id;
            if (id) closeWindow(id);
        };
        window.addEventListener('bioslurm-navigate-close-window', closeFromRail);
        return () => window.removeEventListener('bioslurm-navigate-close-window', closeFromRail);
    }, [closeWindow]);

    const isWindowOpened = useCallback((type) => windows.some((w) => w.type === type), [windows]);
    const isWindowActive = useCallback((type) => {
        const w = windows.find((ww) => ww.type === type);
        return w ? activeId === w.id : false;
    }, [windows, activeId]);
    const isWindowMinimized = useCallback((type) => {
        const w = windows.find((ww) => ww.type === type);
        return w ? activeId !== w.id : false;
    }, [windows, activeId]);

    const handleConfirmDisconnect = useCallback(() => {
        setConfirmDisconnectOpen(false);
        onDisconnect?.();
    }, [onDisconnect]);

    const handleOpenTransfer = useCallback(() => window.dispatchEvent(new CustomEvent('bioslurm-toggle-transfer')), []);
    const handleOpenServerConfig = useCallback(() => {
        openWindow({ type: 'server-config', label: t('navigatePanel.serverConfig'), icon: ServerConfigIcon });
    }, [openWindow]);

    useEffect(() => {
        const handler = (event) => {
            let type = event?.detail?.type;
            if (!type) return;
            if (type === 'analysis-flow') type = 'cmd-script';
            const meta = {
                'code-editor': { labelKey: 'navigatePanel.localCodeMonaco', icon: LocalCodeIcon },
                'ace-code-editor': { labelKey: 'navigatePanel.localCodeAce', icon: LocalAceCodeIcon },
                'cmd-script': { labelKey: 'navigatePanel.commandFlow', icon: SoftwareWorkspaceIcon },
                'soft-interface': { labelKey: 'navigatePanel.softInterface', icon: SoftwareInterfaceIcon },
                'run': { labelKey: 'navigatePanel.runJobs', icon: RunIcon },
                'server-config': { labelKey: 'navigatePanel.serverConfig', icon: ServerConfigIcon },            }[type];
            if (meta) openWindow({ type, label: meta.label, icon: meta.icon });
        };
        window.addEventListener('bioslurm-navigate-open-type', handler);
        return () => window.removeEventListener('bioslurm-navigate-open-type', handler);
    }, [openWindow, connected]);
    const renderWindowContent = useCallback((w) => {
        switch (w.type) {
            // 🔥 命令脚本 / 流程统一进新的 SoftwareBase 工作区（外壳只负责标题栏与最小化/关闭）
            case 'cmd-script':
            case 'analysis-flow':
                return (
                    <WorkspaceWindow
                        title={WINDOW_TITLE_KEYS[w.type] ? t(WINDOW_TITLE_KEYS[w.type]) : w.title}
                        icon={SoftwareWorkspaceIcon}
                        onMinimize={minimizeActiveWindow}
                        onClose={() => closeWindow(w.id)}
                    >
                        <SoftwareBase pageVisible={visible} pageActive={activeId === w.id} />
                    </WorkspaceWindow>
                );
            case 'code-editor': 
                return <LocalCodeManager visible={visible} active={activeId === w.id} onMinimize={minimizeActiveWindow} onClose={() => closeWindow(w.id)} />;
            case 'ace-code-editor': 
                return <LocalAceCodeManager visible={visible} active={activeId === w.id} onMinimize={minimizeActiveWindow} onClose={() => closeWindow(w.id)} />;
            case 'soft-interface':
                return (
                    <WorkspaceWindow
                        title={WINDOW_TITLE_KEYS[w.type] ? t(WINDOW_TITLE_KEYS[w.type]) : w.title}
                        icon={SoftwareInterfaceIcon}
                        onMinimize={minimizeActiveWindow}
                        onClose={() => closeWindow(w.id)}
                    >
                        <SoftwareInterfaceWorkspace connected={connected} />
                    </WorkspaceWindow>
                );
            case 'run':
                return (
                    <WorkspaceWindow
                        title={WINDOW_TITLE_KEYS[w.type] ? t(WINDOW_TITLE_KEYS[w.type]) : w.title}
                        icon={RunIcon}
                        onMinimize={minimizeActiveWindow}
                        onClose={() => closeWindow(w.id)}
                    >
                        <SoftwareRunWorkspace visible={visible} connected={connected} />
                    </WorkspaceWindow>
                );
            case 'server-config':
                return (
                    <WorkspaceWindow
                        title={t('navigatePanel.serverParamsFull')}
                        icon={ServerConfigIcon}
                        onMinimize={minimizeActiveWindow}
                        onClose={() => closeWindow(w.id)}
                    >
                        {connected
                            ? <ServerConfigPanel key={currentServer?.id || 'none'} server={currentServer} />
                            : <DisconnectedWindow text={t('navigatePanel.serverParamsDisabled')} />}
                    </WorkspaceWindow>
                );
            case 'r-plot-entry':
                return <PlaceholderWindow title={WINDOW_TITLE_KEYS[w.type] ? t(WINDOW_TITLE_KEYS[w.type]) : w.title} icon={w.icon} onMinimize={minimizeActiveWindow} onClose={() => closeWindow(w.id)} />;
            default:
                return <PlaceholderWindow title={w.title} icon={w.icon} onMinimize={minimizeActiveWindow} onClose={() => closeWindow(w.id)} />;
        }
    }, [visible, activeId, minimizeActiveWindow, closeWindow, currentServer, connected]);

    return (
        <div
            className={`absolute inset-0 z-[9998] flex flex-col ${
                visible ? 'opacity-100 pointer-events-auto visible' : 'opacity-0 pointer-events-none invisible'
            }`}
            style={{ background: 'radial-gradient(circle at 74% 36%, rgba(132, 255, 239, .20), transparent 34%), radial-gradient(circle at 18% 78%, rgba(66, 168, 194, .22), transparent 40%), linear-gradient(135deg, #0a3b49 0%, #0e5564 48%, #13707c 100%)' }}
        >
            <style>{`
                .navigate-scroll { scrollbar-width: thin; scrollbar-color: rgba(126, 240, 220, 0.32) transparent; }
                .navigate-scroll::-webkit-scrollbar { width: 8px; height: 8px; }
                .navigate-scroll::-webkit-scrollbar-track { background: transparent; }
                .navigate-scroll::-webkit-scrollbar-thumb { background: rgba(126, 240, 220, 0.28); border-radius: 4px; }
                .navigate-scroll::-webkit-scrollbar-thumb:hover { background: rgba(126, 240, 220, 0.48); }
                .navigate-scroll::-webkit-scrollbar-corner { background: transparent; }

                .navigate-decor { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: 0; }
                .navigate-decor::after {
                    content: ''; position: absolute; inset: 0;
                    background: radial-gradient(ellipse at 50% 42%, transparent 52%, rgba(3, 24, 32, .30) 100%);
                }
                .navigate-ribbon {
                    position: absolute; right: -16%; top: 16%; width: 62vw; height: 1px;
                    background: linear-gradient(90deg, transparent, rgba(126, 240, 220, .30), rgba(126, 240, 220, .04));
                    box-shadow: 0 0 18px rgba(126, 240, 220, .22);
                    transform: rotate(-23deg); opacity: .5;
                    animation: navigateRibbon 22s ease-in-out infinite alternate;
                }
                .navigate-aurora { position: absolute; border-radius: 50%; filter: blur(80px); }
                .navigate-aurora-a {
                    width: 44vw; height: 44vw; left: -12%; top: -18%;
                    background: radial-gradient(circle, rgba(126, 240, 220, .20), transparent 66%);
                    animation: navigateDrift 24s ease-in-out infinite alternate;
                }
                .navigate-aurora-b {
                    width: 50vw; height: 50vw; right: -14%; bottom: -26%;
                    background: radial-gradient(circle, rgba(79, 180, 220, .16), transparent 68%);
                    animation: navigateDrift 30s ease-in-out -8s infinite alternate-reverse;
                }
                .navigate-aurora-c {
                    width: 28vw; height: 28vw; right: -18%; top: 36%; left: auto;
                    background: radial-gradient(circle, rgba(151, 255, 236, .10), transparent 66%);
                    animation: navigateDrift 36s ease-in-out -14s infinite alternate;
                }
                .navigate-shape {
                    position: absolute;
                    pointer-events: none;
                    opacity: .12;
                    filter: blur(.5px);
                }
                .navigate-shape-triangle {
                    width: 34vw; height: 30vw; right: -7%; top: -14%;
                    background: linear-gradient(135deg, rgba(126, 240, 220, .72), rgba(23, 105, 122, .05));
                    clip-path: polygon(50% 0, 100% 100%, 0 100%);
                    animation: navigateShapeDrift 30s ease-in-out infinite alternate;
                }
                .navigate-shape-square {
                    width: 20vw; height: 20vw; right: 7%; top: 10%;
                    background: linear-gradient(135deg, rgba(68, 190, 210, .60), rgba(8, 55, 69, .04));
                    clip-path: inset(0);
                    animation: navigateSquareDrift 36s ease-in-out -9s infinite alternate;
                }
                .navigate-shape-pentagon {
                    width: 32vw; height: 29vw; left: -10%; bottom: -14%;
                    background: linear-gradient(135deg, rgba(92, 214, 236, .92), rgba(8, 55, 69, .08));
                    clip-path: polygon(50% 0, 100% 38%, 82% 100%, 18% 100%, 0 38%);
                    opacity: .20;
                    filter: blur(.3px);
                    animation: navigateShapeDrift 38s ease-in-out -14s infinite alternate-reverse;
                }
                .navigate-shape-hexagon {
                    width: 25vw; height: 25vw; left: -18%; bottom: -8%;
                    background: linear-gradient(135deg, rgba(168, 255, 240, .82), rgba(23, 105, 122, .07));
                    clip-path: polygon(25% 0, 75% 0, 100% 50%, 75% 100%, 25% 100%, 0 50%);
                    opacity: .24;
                    filter: blur(.3px);
                    animation: navigateShapeDrift 42s ease-in-out -20s infinite alternate;
                }
                .navigate-bokeh {
                    position: absolute; display: block; border-radius: 50%;
                    background: rgba(195, 255, 247, .92);
                    box-shadow: 0 0 10px rgba(150, 255, 240, .65);
                    opacity: .32;
                    animation: navigateBokeh 12s ease-in-out infinite;
                }
                @keyframes navigateDrift {
                    from { transform: translate3d(-1%, 0, 0) scale(1); }
                    to { transform: translate3d(3%, 2%, 0) scale(1.06); }
                }
                @keyframes navigateShapeDrift {
                    from { transform: translate3d(-1%, 0, 0) rotate(-1.5deg) scale(1); }
                    to { transform: translate3d(1.5%, 1%, 0) rotate(1.5deg) scale(1.03); }
                }
                @keyframes navigateSquareDrift {
                    from { transform: rotate(16deg) translate3d(-1%, 0, 0) scale(1); }
                    to { transform: rotate(21deg) translate3d(2%, 1%, 0) scale(1.03); }
                }
                @keyframes navigateRibbon {
                    from { transform: translate3d(-1.5%, 0, 0) rotate(-23deg); opacity: .32; }
                    to { transform: translate3d(2%, 1%, 0) rotate(-23deg); opacity: .62; }
                }
                @keyframes navigateBokeh {
                    0%, 100% { opacity: .18; transform: translateY(0) scale(.85); }
                    50% { opacity: .52; transform: translateY(-8px) scale(1.1); }
                }
            `}</style>

            <div className="absolute inset-x-0 top-0 h-40 pointer-events-none" style={{ background: 'radial-gradient(ellipse at 50% 0%, rgba(126,240,220,0.14), transparent 70%)' }} />

            <div className="navigate-decor" aria-hidden="true">
                <span className="navigate-ribbon" />
                <span className="navigate-aurora navigate-aurora-a" />
                <span className="navigate-aurora navigate-aurora-b" />
                <span className="navigate-aurora navigate-aurora-c" />
                <span className="navigate-shape navigate-shape-triangle" />
                <span className="navigate-shape navigate-shape-square" />
                <span className="navigate-shape navigate-shape-pentagon" />
                <span className="navigate-shape navigate-shape-hexagon" />
                <span className="navigate-bokeh" style={{ left: '5%', top: '30%', width: 4, height: 4, animationDelay: '-2s' }} />
                <span className="navigate-bokeh" style={{ left: '12%', top: '76%', width: 3, height: 3, animationDelay: '-5s' }} />
                <span className="navigate-bokeh" style={{ left: '90%', top: '24%', width: 4, height: 4, animationDelay: '-7s' }} />
                <span className="navigate-bokeh" style={{ left: '94%', top: '68%', width: 3, height: 3, animationDelay: '-3s' }} />
            </div>

            {windows.map((w) => (
                <div key={w.id} className="absolute inset-0 z-20 flex-col" style={{ display: w.id === activeId ? 'flex' : 'none' }}>
                    {renderWindowContent(w)}
                </div>
            ))}

            {!activeId && (
                <div className="navigate-scroll relative z-10 flex-1 overflow-y-auto px-16 py-8">
                    <div className="max-w-5xl mx-auto flex flex-col gap-7">
                        <div className="flex items-center gap-3 select-none">
                            <svg viewBox="0 0 24 24" className="w-4 h-4 text-white/85" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 2L11 13" /><path d="M22 2l-7 20-4-9-9-4 20-7z" /></svg>
                            <span className="text-base font-semibold tracking-[0.2em] text-white/90">{t('navigatePanel.navTitle')}</span>
                        </div>
                        <NavGroup group={LOCAL_HOST_GROUP} trailing={<FileTransferCard onClick={handleOpenTransfer} runningTaskCount={runningTaskCount} />} onItemClick={openWindow} onItemClose={(item) => { const w = windows.find((ww) => ww.type === item.type); if (w) closeWindow(w.id); }} isWindowOpened={isWindowOpened} isWindowMinimized={isWindowMinimized} isWindowActive={isWindowActive} />
                        <RemoteHostGroup connected={connected} isConnecting={isConnecting} currentServer={currentServer} onClick={onToggleServerManager} onRequestDisconnect={() => setConfirmDisconnectOpen(true)} onOpenServerConfig={handleOpenServerConfig} onCloseServerConfig={() => { const w = windows.find((ww) => ww.type === 'server-config'); if (w) closeWindow(w.id); }} serverConfigOpened={isWindowOpened('server-config')} />
                        {NAV_GROUPS.map((group) => (
                            <NavGroup key={group.id} group={group} onItemClick={openWindow} onItemClose={(item) => { const w = windows.find((ww) => ww.type === item.type); if (w) closeWindow(w.id); }} isWindowOpened={isWindowOpened} isWindowMinimized={isWindowMinimized} isWindowActive={isWindowActive} />
                        ))}
                    </div>
                </div>
            )}

            {confirmDisconnectOpen && <DisconnectConfirm server={currentServer} onConfirm={handleConfirmDisconnect} onCancel={() => setConfirmDisconnectOpen(false)} />}
        </div>
    );
}

function WorkspaceWindow({ title, icon, onMinimize, onClose, children }) {
    const { t } = useTranslation();
    const isReactIcon = typeof icon === 'function' || (icon && typeof icon === 'object');
    const IconComponent = isReactIcon ? icon : null;
    return (
        <div data-sb-window-root className="relative flex-1 flex flex-col overflow-hidden h-full min-h-0 bg-[#fafafa]">
            <div className="relative flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0">
                {/* 编辑器最小化后的浮窗会 portal 到这里，正好居中 */}
                <div data-sb-titlebar-slot className="absolute left-1/2 top-0 h-full -translate-x-1/2 flex items-center" />
                <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-shrink-0 flex items-center justify-center" style={{ width: 20, height: 20 }}>{IconComponent ? <IconComponent className="w-4 h-4" /> : <span className="text-base">{icon || '▫️'}</span>}</span>
                    <span className="text-sm font-semibold text-[#333333] truncate">{title}</span>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                    <button onClick={(e) => { e.stopPropagation(); onMinimize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] transition-colors" title={t('navigatePanel.minimize')}><svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg></button>
                    <button onClick={(e) => { e.stopPropagation(); onClose?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors" title={t('navigatePanel.close')}><svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg></button>
                </div>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
                {children}
            </div>
        </div>
    );
}

function DisconnectedWindow({ text }) {
    return (
        <div className="h-full min-h-0 flex items-center justify-center bg-[#fafafa] px-6 text-center text-[13px] text-[#999]">
            {text}
        </div>
    );
}

function PlaceholderWindow({ title, icon, onMinimize, onClose }) {
    const { t } = useTranslation();
    const isReactIcon = typeof icon === 'function' || (icon && typeof icon === 'object');
    const IconComponent = isReactIcon ? icon : null;
    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa]">
            <div className="flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-shrink-0 flex items-center justify-center" style={{ width: 20, height: 20 }}>{IconComponent ? <IconComponent className="w-4 h-4" /> : <span className="text-base">{icon || '▫️'}</span>}</span>
                    <span className="text-sm font-semibold text-[#333333] truncate">{title}</span>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                    <button onClick={(e) => { e.stopPropagation(); onMinimize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] transition-colors" title={t('navigatePanel.minimize')}><svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg></button>
                    <button onClick={(e) => { e.stopPropagation(); onClose?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors" title={t('navigatePanel.close')}><svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg></button>
                </div>
            </div>
            <div className="flex-1 flex items-center justify-center">
                <div className="text-center select-none">
                    <div className="text-6xl mb-4 text-[#cccccc]">{IconComponent ? <IconComponent className="w-20 h-20 mx-auto" /> : <span>{icon || '▫️'}</span>}</div>
                    <p className="text-lg text-[#666666]">{title}</p>
                    <p className="text-xs text-[#aaaaaa] mt-2">{t('navigatePanel.placeholder')}</p>
                </div>
            </div>
        </div>
    );
}

function RemoteHostGroup({ connected, isConnecting = false, currentServer, onClick, onRequestDisconnect, onOpenServerConfig, onCloseServerConfig, serverConfigOpened = false }) {
    const { t } = useTranslation();
    const dotClass = isConnecting ? 'bg-yellow-400 shadow-[0_0_8px_rgba(250,204,21,0.9)]' : connected ? 'bg-green-400 shadow-[0_0_8px_rgba(74,222,128,0.9)]' : 'bg-gray-400';
    const statusText = isConnecting ? t('navigatePanel.connecting') : connected ? (currentServer ? `${currentServer.username || ''}@${currentServer.host || ''}` : t('navigatePanel.connected')) : t('navigatePanel.disconnected');
    const isHostHighlighted = isConnecting || connected;
    const hostBtnClass = isHostHighlighted ? 'bg-white/25 border-white/55 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.15)_inset,0_10px_24px_-10px_rgba(0,0,0,0.6)]' : 'bg-white/10 hover:bg-white/20 border-white/15 hover:border-white/35 text-white/95 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset]';
    const hostHoverCls = isHostHighlighted ? '' : 'hover:-translate-y-0.5';

    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3 pl-1 select-none">
                <span className="inline-block w-1 h-3.5 rounded-full bg-white/60" />
                <span className="text-[13px] font-medium tracking-[0.18em] text-white/70 uppercase">{t('navigatePanel.remoteHost')}</span>
            </div>
            <div className="flex flex-wrap gap-3">
                <button type="button" onClick={onClick} title={isConnecting ? t('navigatePanel.connectingTip') : connected ? t('navigatePanel.connectedTip', { status: statusText }) : t('navigatePanel.disconnected')} className={`group relative rounded-xl px-3 py-4 border transition-all duration-200 flex flex-col items-center justify-center gap-2 ${CARD_SIZE_CLS} ${hostBtnClass} ${hostHoverCls}`}>
                    {connected && <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); onRequestDisconnect?.(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onRequestDisconnect?.(); } }} className="absolute top-1.5 right-1.5 w-5 h-5 flex items-center justify-center rounded-full text-white/70 hover:text-white bg-black/20 hover:bg-red-500/80 transition-colors cursor-pointer z-10" title={t('navigatePanel.disconnectTip')}><svg viewBox="0 0 10 10" className="w-2.5 h-2.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg></span>}
                    <span className={`absolute top-2 w-2 h-2 rounded-full ${dotClass} ${isHostHighlighted ? 'left-2' : 'right-2'}`} title={isConnecting ? t('navigatePanel.connecting') : connected ? t('navigatePanel.connected') : t('navigatePanel.disconnected')} />
                    <span className="leading-none select-none transition-transform duration-200 group-hover:scale-110 flex items-center justify-center" style={{ width: 28, height: 28 }}>{isConnecting ? <svg viewBox="0 0 24 24" className="w-7 h-7 text-white animate-spin" fill="none"><circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" /><path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg> : connected ? <RemoteHostConnectedIcon className="w-7 h-7" /> : <RemoteHostIcon className="w-7 h-7" />}</span>
                    <span className="text-sm font-medium tracking-wide text-center">{t('navigatePanel.remoteHost')}</span>
                    <span className={`text-[10px] leading-tight tracking-wide text-center truncate max-w-full px-1 ${isConnecting ? 'text-yellow-200/90' : connected ? 'text-green-200/90' : 'text-white/55'}`} title={statusText}>{statusText}</span>
                </button>

                <button
                    type="button"
                    onClick={onOpenServerConfig}
                    title={t('navigatePanel.serverParamsFull')}
                    className={`group relative rounded-xl px-3 py-4 border transition-all duration-200 flex flex-col items-center justify-center gap-2 ${CARD_SIZE_CLS} ${serverConfigOpened ? 'bg-white/25 border-white/55 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.15)_inset,0_10px_24px_-10px_rgba(0,0,0,0.6)]' : 'bg-white/10 hover:bg-white/20 border-white/15 hover:border-white/35 text-white/95 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset] hover:-translate-y-0.5'}`}
                >
                    {serverConfigOpened && (
                        <span
                            role="button"
                            tabIndex={0}
                            onClick={(event) => { event.stopPropagation(); onCloseServerConfig?.(); }}
                            onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.stopPropagation(); onCloseServerConfig?.(); } }}
                            className="absolute top-1.5 right-1.5 w-5 h-5 flex items-center justify-center rounded-full text-white/70 hover:text-white bg-black/20 hover:bg-red-500/80 transition-colors cursor-pointer z-10"
                            title={t('navigatePanel.close')}
                        >
                            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                        </span>
                    )}
                    <span className="leading-none select-none transition-transform duration-200 group-hover:scale-110 flex items-center justify-center" style={{ width: 28, height: 28 }}>
                        <ServerConfigIcon className="w-7 h-7" />
                    </span>
                    <span className="text-sm font-medium tracking-wide text-center">{t('navigatePanel.serverConfig')}</span>
                    <span className="text-[10px] leading-tight tracking-wide text-center text-white/55">{connected ? t('navigatePanel.slurmInfo') : t('navigatePanel.loginRequired')}</span>
                </button>
            </div>
        </div>
    );
}

function FileTransferCard({ onClick, runningTaskCount = 0 }) {
    const { t } = useTranslation();
    return (
        <button type="button" data-toggle-target="transfer" onClick={onClick} title={runningTaskCount > 0 ? t('navigatePanel.transferRunning', { count: runningTaskCount }) : t('navigatePanel.transfer')} className={`group relative rounded-xl px-3 py-4 border transition-all duration-200 flex flex-col items-center justify-center gap-2 ${CARD_SIZE_CLS} bg-white/10 hover:bg-white/20 border-white/15 hover:border-white/35 text-white/95 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset] hover:-translate-y-0.5`}>
            {runningTaskCount > 0 && <span className="absolute top-1.5 left-1.5 flex items-center justify-center min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-semibold leading-none bg-blue-500 text-white shadow-[0_2px_6px_rgba(0,0,0,0.3)]" style={{ lineHeight: '18px' }}>{formatCount(runningTaskCount)}</span>}
            <span className="leading-none select-none transition-transform duration-200 group-hover:scale-110 flex items-center justify-center" style={{ width: 28, height: 28 }}>
                <FileTransferIcon className="w-7 h-7" />
            </span>
            <span className="text-sm font-medium tracking-wide text-center">{t('navigatePanel.transfer')}</span>
        </button>
    );
}

function DisconnectConfirm({ server, onConfirm, onCancel }) {
    const { t } = useTranslation();
    useEffect(() => {
        const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel?.(); } };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [onCancel]);
    const serverLabel = server ? `${server.name ? `${server.name} ` : ''}(${server.username || ''}@${server.host || ''})` : t('navigatePanel.currentServer');
    return (
        <div className="absolute inset-0 z-[10000] bg-black/50 flex items-center justify-center select-none" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel?.(); }}>
            <div className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg shadow-2xl w-[400px] p-5" onMouseDown={(e) => e.stopPropagation()}>
                <div className="flex items-center gap-2 mb-2"><span className="text-xl">⚠️</span><h3 className="text-base font-semibold text-gray-200">{t('navigatePanel.disconnectTitle')}</h3></div>
                <p className="text-sm text-gray-400 leading-relaxed mb-5 whitespace-pre-wrap">{t('navigatePanel.disconnectMessage', { server: serverLabel })}</p>
                <div className="flex justify-end gap-2"><button onClick={onCancel} className="px-4 py-1.5 text-sm rounded bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 transition-colors">{t('navigatePanel.cancel')}</button><button onClick={onConfirm} className="px-4 py-1.5 text-sm rounded bg-red-600 hover:bg-red-700 text-white transition-colors">{t('navigatePanel.disconnect')}</button></div>
            </div>
        </div>
    );
}

function NavGroup({ group, onItemClick, onItemClose, isWindowOpened, isWindowMinimized, isWindowActive, trailing = null }) {
    const { t } = useTranslation();
    const hasItems = Array.isArray(group.items) && group.items.length > 0;
    return (
        <div className="flex flex-col gap-3">
            <div className="flex items-center gap-3 pl-1 select-none">
                <span className="inline-block w-1 h-3.5 rounded-full bg-white/60" />
                <span className="text-[13px] font-medium tracking-[0.18em] text-white/70 uppercase">{group.titleKey ? t(group.titleKey) : group.title}</span>
            </div>
            {hasItems && (
                <div className="flex flex-wrap gap-3">
                    {group.items.map((item) => {
                        const opened = isWindowOpened(item.type);
                        const minimized = isWindowMinimized(item.type);
                        return <NavItem key={item.id} item={item} highlight={opened} showClose={opened && minimized} onClick={() => onItemClick(item)} onClose={() => onItemClose(item)} />;
                    })}
                    {trailing}
                </div>
            )}
        </div>
    );
}

function NavItem({ item, highlight, showClose, onClick, onClose }) {
    const { t } = useTranslation();
    const baseCls = 'group relative rounded-xl px-3 py-3 border transition-all duration-200 flex flex-col items-center justify-center gap-1.5';
    const stateCls = highlight ? 'bg-white/25 border-white/55 text-white shadow-[0_0_0_1px_rgba(255,255,255,0.15)_inset,0_10px_24px_-10px_rgba(0,0,0,0.6)]' : 'bg-white/10 hover:bg-white/20 border-white/15 hover:border-white/35 text-white/95 shadow-[0_1px_0_rgba(255,255,255,0.08)_inset]';
    const hoverCls = highlight ? '' : 'hover:-translate-y-0.5';
    const isReactIcon = typeof item.icon === 'function' || (item.icon && typeof item.icon === 'object');
    const IconComponent = isReactIcon ? item.icon : null;

    return (
        <button type="button" onClick={onClick} className={`${baseCls} ${stateCls} ${hoverCls} ${CARD_SIZE_CLS}`}>
            {showClose && (
                <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); onClose?.(); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onClose?.(); } }} className="absolute top-1.5 right-1.5 w-5 h-5 flex items-center justify-center rounded-full text-white/70 hover:text-white bg-black/20 hover:bg-red-500/80 transition-colors cursor-pointer" title={t('navigatePanel.close')}>
                    <svg viewBox="0 0 10 10" className="w-2.5 h-2.5" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                </span>
            )}
            <span className="leading-none select-none transition-transform duration-200 group-hover:scale-110 flex items-center justify-center" style={{ width: 28, height: 28 }}>
                {/* 🔥 渲染 React 组件或回退到 Emoji */}
                {IconComponent ? <IconComponent className="w-7 h-7" /> : <span className="text-2xl">{item.icon || '▫️'}</span>}
            </span>
            <span className="text-sm font-medium tracking-wide text-center">{item.labelKey ? t(item.labelKey) : item.label}</span>
            {(item.description || item.descriptionKey) && (
                <span className="text-[10px] leading-4 text-white/65 text-center font-normal max-w-[168px]">{item.descriptionKey ? t(item.descriptionKey) : item.description}</span>
            )}
        </button>
    );
}

export default memo(NavigatePanel, (prev, next) => {
    return (
        prev.visible === next.visible &&
        prev.toggleSignal === next.toggleSignal &&
        prev.connected === next.connected &&
        prev.isConnecting === next.isConnecting &&
        prev.currentServer === next.currentServer &&
        prev.onClose === next.onClose &&
        prev.onToggleServerManager === next.onToggleServerManager &&
        prev.onDisconnect === next.onDisconnect
    );
});