// src/components/TitleBar.jsx
import { useState, useEffect, useRef, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useTaskStore from '../store/taskStore';
import useTransferStore from '../store/transferStore';
import TaskStatusDropdown from './TaskStatusDropdown';
import ClipboardStatus from './ClipboardStatus';
import { RemoteHostIcon, RemoteHostConnectedIcon } from './icons/Navigate';
import snailIcon from './icons/System/snail.svg';

// ============================================================
// 🔥 连接中 spinner（样式模仿文件树的 SpinnerIcon，用固定颜色）
// ============================================================
function TitleBarSpinner({ size = 14 }) {
    return (
        <svg
            className="animate-spin"
            style={{ width: size, height: size }}
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
        >
            <circle
                cx="12" cy="12" r="9"
                stroke="#6ab0ff"
                strokeWidth="3"
                opacity="0.25"
            />
            <path
                d="M21 12a9 9 0 0 0-9-9"
                stroke="#6ab0ff"
                strokeWidth="3"
                strokeLinecap="round"
            />
        </svg>
    );
}

function TitleBar({
    onToggleServerManager,
    currentServer,
    isConnected,
    isConnecting = false,
    onOpenSettings,
    onToggleTransfer,
    onToggleNavigate,
    onDisconnect,
    onOpenServerManager,        // 🔥 新增
    navigateActive = false,
    serverManagerActive = false,
    serverPageVisible = false,
}) {
    const { t } = useTranslation();
    const [isMaximized, setIsMaximized] = useState(false);
    const [showTaskDropdown, setShowTaskDropdown] = useState(false);
    const platform = window.electronAPI?.platform || 'win32';
    const isMac = platform === 'darwin';
    const [isHovered, setIsHovered] = useState(false);
    const [agentMode, setAgentMode] = useState('unknown');

    useEffect(() => {
        let cancelled = false;
        const api = window.electronAPI;
        const handler = (data) => {
            if (data?.mode) setAgentMode(data.mode);
        };
        const unsubscribe = api?.onAgentModeChanged?.(handler);
        api?.sshGetAgentMode?.().then((res) => {
            if (!cancelled && res?.success && res.mode) setAgentMode(res.mode);
        }).catch(() => {});
        return () => {
            cancelled = true;
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, [isConnected]);

    // ============================================================
    // 🔥 服务器按钮右键菜单
    // ============================================================
    const [serverMenu, setServerMenu] = useState(null); // { x, y } | null
    const serverMenuRef = useRef(null);
    const serverBtnRef = useRef(null);

    // 点击外部 / 右键外部 / Esc 关闭
    useEffect(() => {
        if (!serverMenu) return;

        const isInside = (target) => {
            if (!target || !(target instanceof Node)) return false;
            if (serverMenuRef.current && serverMenuRef.current.contains(target)) return true;
            if (serverBtnRef.current && serverBtnRef.current.contains(target)) return true;
            return false;
        };

        const handleDown = (e) => {
            if (isInside(e.target)) return;
            setServerMenu(null);
        };

        const handleContextMenu = (e) => {
            if (isInside(e.target)) return;
            setServerMenu(null);
        };

        const handleKey = (e) => {
            if (e.key === 'Escape') setServerMenu(null);
        };

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleDown, true);
            document.addEventListener('contextmenu', handleContextMenu, true);
            document.addEventListener('keydown', handleKey, true);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleDown, true);
            document.removeEventListener('contextmenu', handleContextMenu, true);
            document.removeEventListener('keydown', handleKey, true);
        };
    }, [serverMenu]);

    // 🔥 先阻止原生右键菜单（不管连没连），再判断是否弹出
    const handleServerContextMenu = (e) => {
        e.preventDefault();
        e.stopPropagation();

        // 只有已连接时才弹自定义菜单
        if (!isConnected) return;

        // 边界保护
        const menuWidth = 160;
        const menuHeight = 60;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 8) x = window.innerWidth - menuWidth - 8;
        if (y + menuHeight > window.innerHeight - 8) y = window.innerHeight - menuHeight - 8;

        setServerMenu({ x, y });
    };

    const handleDisconnectFromMenu = () => {
        setServerMenu(null);
        if (onDisconnect) onDisconnect();
    };

    const handleOpenServerManagerFromMenu = () => {
        setServerMenu(null);
        if (onOpenServerManager) onOpenServerManager();
    };

    // ============================================================
    // 传输队列角标
    // ============================================================
    const transferTasks = useTransferStore((s) => s.tasks);

    const runningTaskCount = transferTasks.filter(
        (t) =>
            t.status === 'running' ||
            t.status === 'pending' ||
            t.status === 'paused'
    ).length;

    const hasProblemTask = transferTasks.some(
        (t) =>
            t.status === 'failed' ||
            t.status === 'partial' ||
            t.status === 'paused'
    );

    const { getActiveCount, getRunningCount } = useTaskStore();

    useEffect(() => {
        const applyState = (state) => {
            if (state && typeof state.isMaximized === 'boolean') setIsMaximized(state.isMaximized);
        };
        const checkMaximized = async () => {
            try {
                if (window.electronAPI?.getWindowState) {
                    applyState(await window.electronAPI.getWindowState());
                    return;
                }
                if (window.electronAPI?.isMaximized) {
                    setIsMaximized(await window.electronAPI.isMaximized());
                }
            } catch { /* ignore */ }
        };
        checkMaximized();

        const unsubscribe = window.electronAPI?.onWindowStateChange?.(applyState);
        return () => { if (typeof unsubscribe === 'function') unsubscribe(); };
    }, []);

    const handleMinimize = () => window.electronAPI?.minimize();
    const handleMaximize = () => window.electronAPI?.maximize();
    const handleClose = () => window.electronAPI?.close();

    const handleToggleServerManager = () => {
        if (onToggleServerManager) onToggleServerManager();
    };

    const handleOpenSettings = () => {
        if (onOpenSettings) onOpenSettings();
    };

    const handleToggleTransfer = () => {
        if (onToggleTransfer) onToggleTransfer();
    };

    const handleToggleNavigate = () => {
        if (onToggleNavigate) onToggleNavigate();
    };

    // ============================================================
    // 按钮文字
    // ============================================================
    let buttonText = t('titleBar.selectServer');
    let buttonTitle = t('titleBar.selectServerHint');

    if (currentServer) {
        buttonText = currentServer.host;
        buttonTitle = isConnected
            ? t('titleBar.connectedTo', { host: currentServer.host, name: currentServer.name })
            : t('titleBar.currentServer', { host: currentServer.host, name: currentServer.name });
    }
    if (serverPageVisible && isConnecting && currentServer) {
        buttonText = t('titleBar.selectServer');
        buttonTitle = t('titleBar.connectingTo', { host: currentServer.host });
    }

    const formatCount = (num) => (num > 99 ? '99+' : num);

    // ============================================================
    // 激活态 / 未激活态样式
    // ============================================================
    const ACTIVE_CLS =
        'bg-[#5a5a60] text-white ' +
        'border border-[#5a5a60] ' +
        'shadow-[0_0_0_1px_rgba(255,255,255,0.10)_inset]';

    const INACTIVE_CLS =
        'bg-[#2d2d30] hover:bg-[#3d3d40] text-gray-300 border border-[#3d3d3d]';

    const INACTIVE_SERVER_DISCONNECTED_CLS =
        'bg-[#3d3d40] hover:bg-[#4d4d50] text-gray-300 border border-[#3d3d3d]';

    return (
        <div
            data-app-titlebar="true"
            className={`flex items-center justify-between h-10 px-4 bg-[#1e1e1e] border-b border-[#2d2d2d] select-none flex-shrink-0 ${isMac ? 'pl-[72px] relative' : ''}`}
            style={{
                WebkitAppRegion: 'drag',
                zIndex: 99999,
                position: 'relative',
            }}
        >
            <div className="flex items-center gap-2" style={{ WebkitAppRegion: 'drag' }}>
                <img src="./favicon.png" alt="BioSlurm" className="w-5 h-5" />
                <span className="font-semibold text-gray-300">BioSlurm</span>
            </div>

            <div className="flex items-center gap-3" style={{ WebkitAppRegion: 'no-drag' }}>
                {/* 导航按钮 */}
                <button
                    onClick={handleToggleNavigate}
                    title={t('titleBar.navigate')}
                    className={`px-3 py-1 text-sm rounded transition-all duration-200 focus:outline-none
                               flex items-center gap-1.5
                               ${navigateActive ? ACTIVE_CLS : INACTIVE_CLS}`}
                >
                    <svg
                        viewBox="0 0 24 24"
                        className="w-4 h-4 text-white"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <path d="M22 2L11 13" />
                        <path d="M22 2l-7 20-4-9-9-4 20-7z" />
                    </svg>
                    <span>{t('titleBar.navigate')}</span>
                </button>

                {/* 服务器按钮 */}
                <button
                    ref={serverBtnRef}
                    onClick={handleToggleServerManager}
                    onContextMenu={handleServerContextMenu}
                    onMouseEnter={() => setIsHovered(true)}
                    onMouseLeave={() => setIsHovered(false)}
                    title={isHovered && currentServer ? currentServer.name : buttonTitle}
                    className={`px-3 py-1 text-sm rounded focus:outline-none
                               flex items-center gap-1.5
                               ${
                                   serverManagerActive
                                       ? ACTIVE_CLS
                                       : isConnected
                                           ? INACTIVE_CLS
                                           : INACTIVE_SERVER_DISCONNECTED_CLS
                               }`}
                >
                    <span className="flex items-center justify-center flex-shrink-0 w-4 h-4">
                        {isConnecting ? (
                            <TitleBarSpinner size={14} />
                        ) : isConnected ? (
                            <RemoteHostConnectedIcon className="w-4 h-4" />
                        ) : (
                            <RemoteHostIcon className="w-4 h-4" />
                        )}
                    </span>

                    <span className="whitespace-nowrap">{buttonText}</span>
                    {isConnected && agentMode === 'exec' && (
                        <img
                            src={snailIcon}
                            alt=""
                            title={t('titleBar.execMode')}
                            className="w-4 h-4 flex-shrink-0"
                        />
                    )}
                </button>
            </div>

            <div className="flex items-center gap-1" style={{ WebkitAppRegion: 'no-drag' }}>
                <ClipboardStatus />

                {/* 文件传输按钮 */}
                <button
                    data-toggle-target="transfer"
                    onClick={handleToggleTransfer}
                    title={
                        runningTaskCount > 0 || hasProblemTask
                            ? `${t('titleBar.transferProgress', { count: runningTaskCount })}${hasProblemTask ? t('titleBar.transferIssues') : ''}`
                            : t('titleBar.fileTransfer')
                    }
                    className="relative w-7 h-7 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors focus:outline-none"
                >
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M7 4v16M7 4l-3 3M7 4l3 3" />
                        <path d="M17 20V4M17 20l-3-3M17 20l3-3" />
                    </svg>

                    {runningTaskCount > 0 && (
                        <span
                            className="absolute -top-0.5 -right-0.5 flex items-center justify-center min-w-[12px] h-[12px] px-[2px] rounded-full text-[8px] font-medium leading-none bg-blue-500/80 text-white"
                            style={{ lineHeight: '12px', letterSpacing: '0px' }}
                        >
                            {formatCount(runningTaskCount)}
                        </span>
                    )}

                    {hasProblemTask && (
                        <span
                            className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center w-[12px] h-[12px] rounded-full text-[9px] font-bold leading-none bg-orange-500/90 text-white"
                            style={{ lineHeight: '12px', letterSpacing: '0px' }}
                            title={t('appShell.failedTasksTitle')}
                        >
                            !
                        </span>
                    )}
                </button>

                <div className="relative">
                    <button
                        data-toggle-target="task"
                        onClick={() => setShowTaskDropdown(!showTaskDropdown)}
                        title={t('appShell.taskStatus')}
                        className="relative w-7 h-7 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors focus:outline-none"
                    >
                        <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M12 2v4M12 22v-4M4 12H2M6 12H4M20 12h-2M22 12h-2M19.07 4.93l-2.83 2.83M4.93 19.07l2.83-2.83M19.07 19.07l-2.83-2.83M4.93 4.93l2.83 2.83" />
                            <circle cx="12" cy="12" r="3" />
                        </svg>
                        {getActiveCount?.() > 0 && (
                            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 bg-red-500 rounded-full animate-pulse" />
                        )}
                        {getRunningCount?.() > 0 && (
                            <span className="absolute -bottom-0.5 -right-0.5 w-2 h-2 bg-blue-400 rounded-full animate-ping" />
                        )}
                    </button>

                    {showTaskDropdown && (
                        <TaskStatusDropdown onClose={() => setShowTaskDropdown(false)} />
                    )}
                </div>

                <button
                    onClick={handleOpenSettings}
                    title={t('settings.title')}
                    className="w-7 h-7 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors focus:outline-none"
                >
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                        <circle cx="12" cy="12" r="3" />
                    </svg>
                </button>

                {isMac ? (
                    <>
                        <button className="w-3 h-3 rounded-full bg-[#ff5f57] hover:brightness-80" onClick={handleClose} />
                        <button className="w-3 h-3 rounded-full bg-[#ffbd2e] hover:brightness-80" onClick={handleMinimize} />
                        <button className="w-3 h-3 rounded-full bg-[#28c840] hover:brightness-80" onClick={handleMaximize} />
                    </>
                ) : (
                    <>
                        <button
                            className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                            onClick={handleMinimize}
                        >
                            <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                                <rect width="10" height="1" y="4.5" />
                            </svg>
                        </button>
                        <button
                            className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                            onClick={handleMaximize}
                        >
                            {isMaximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="1" y="1" width="8" height="8" />
                                    <rect x="0.5" y="0.5" width="6" height="6" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="0.5" y="0.5" width="9" height="9" />
                                </svg>
                            )}
                        </button>
                        <button
                            className="w-8 h-8 flex items-center justify-center rounded hover:bg-red-600 text-gray-400 hover:text-white transition-colors"
                            onClick={handleClose}
                        >
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
                                <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                                <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                            </svg>
                        </button>
                    </>
                )}
            </div>

            {isMac && (
                <div className="absolute left-1/2 -translate-x-1/2">
                    <span className="font-semibold text-gray-300">BioSlurm</span>
                </div>
            )}

            {/* 🔥 菜单打开时：TitleBar 上的透明遮罩，点击/右键即关菜单 */}
            {serverMenu && (
                <div
                    className="absolute inset-0 z-[99998]"
                    style={{
                        WebkitAppRegion: 'no-drag',
                        background: 'transparent',
                    }}
                    onMouseDown={(e) => {
                        e.stopPropagation();
                        setServerMenu(null);
                    }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setServerMenu(null);
                    }}
                />
            )}

            {/* 🔥 服务器按钮右键菜单 */}
            {serverMenu && createPortal(
                <div
                    ref={serverMenuRef}
                    data-portal="true"
                    className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] shadow-2xl select-none overflow-hidden"
                    style={{
                        left: serverMenu.x,
                        top: serverMenu.y,
                        minWidth: '90px',
                        boxShadow: '0 10px 40px rgba(0,0,0,0.3)',
                        WebkitAppRegion: 'no-drag',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <button
                        type="button"
                        onClick={handleDisconnectFromMenu}
                        className="w-full block px-1 py-1 text-sm text-center
                                   text-[#333333] hover:bg-[#e0e0e0]
                                   transition-colors cursor-pointer"
                        style={{ WebkitAppRegion: 'no-drag' }}
                    >
                        {t('appShell.disconnect')}
                    </button>

                    {/* 🔥 选择其他服务器 */}
                    <button
                        type="button"
                        onClick={handleOpenServerManagerFromMenu}
                        className="w-full block px-1 py-1 text-sm text-center
                                   text-[#333333] hover:bg-[#e0e0e0]
                                   transition-colors cursor-pointer"
                        style={{ WebkitAppRegion: 'no-drag' }}
                    >
                        {t('appShell.info')}
                    </button>
                </div>,
                document.body
            )}
        </div>
    );
}

export default memo(TitleBar, (prev, next) => {
    return (
        prev.currentServer === next.currentServer &&
        prev.isConnected === next.isConnected &&
        prev.isConnecting === next.isConnecting &&
        prev.navigateActive === next.navigateActive &&
        prev.serverManagerActive === next.serverManagerActive &&
        prev.serverPageVisible === next.serverPageVisible &&
        prev.onToggleServerManager === next.onToggleServerManager &&
        prev.onOpenSettings === next.onOpenSettings &&
        prev.onToggleTransfer === next.onToggleTransfer &&
        prev.onToggleNavigate === next.onToggleNavigate &&
        prev.onDisconnect === next.onDisconnect &&
        prev.onOpenServerManager === next.onOpenServerManager
    );
});
