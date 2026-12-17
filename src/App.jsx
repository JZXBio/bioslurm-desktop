// src/App.jsx
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import TitleBar from './components/TitleBar';
import ServerManager from './components/ServerSelect/ServerManager';
import Settings from './components/SystemSetting/Settings';
import MainPanels from './components/MainPanels';
import DesktopManager from './components/MiddlePanel/DesktopManager';
import HomePage from './components/HomePage';
import TransferPanel from './components/Transfer';
import { NavigatePanel } from './components/Navigate';
import useServerStore from './store/serverStore';
import useClipboardStore from './store/clipboardStore';
import useDesktopConfigStore from './store/desktopConfigStore';
import { setCurrentUser, initUserService, getCurrentUserUuid, onUserChange } from './services/userService';
import { initUsageTracking } from './services/usageTracker';
import { useShellIntegration } from './components/MiddlePanel/TerminalManager/hooks';
import ConnectionIcon from './components/icons/System/ConnectionIcon';
import ConnectionModal from './components/ConnectionModal';
import './index.css';

function App() {
    const { t } = useTranslation();
    const [connected, setConnected] = useState(false);
    const [currentServer, setCurrentServer] = useState(null);
    const [isConnecting, setIsConnecting] = useState(false);
    const [activeButton, setActiveButton] = useState('server');
    const [serverVisible, setServerVisible] = useState(false);
    const [navigateSignal, setNavigateSignal] = useState(0);
    const [navigateInnerActive, setNavigateInnerActive] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [showTransfer, setShowTransfer] = useState(false);
    const [transferOpenIntent, setTransferOpenIntent] = useState(null);
    const [isDragOver, setIsDragOver] = useState(false);
    const [userUuid, setUserUuid] = useState(null);
    const [disconnectBanner, setDisconnectBanner] = useState(null);
    const [quickStartRequest, setQuickStartRequest] = useState(null);
    const [quickConnection, setQuickConnection] = useState({ status: 'idle', error: '' });

    const isConnectingRef = useRef(false);
    const isConnectedRef = useRef(false);
    const quickStartSeqRef = useRef(0);
    const quickConnectionRef = useRef({ server: null, result: null, token: 0 });
    const quickConnectionTokenRef = useRef(0);
    const quickConnectionDoneRef = useRef(0);
    const initDesktopConfig = useDesktopConfigStore((s) => s.initConfig);
    const connectedRef = useRef(connected);

    useEffect(() => {
        connectedRef.current = connected;
    }, [connected]);

    const { loadServers, setLastConnected } = useServerStore();
    useShellIntegration();

    useEffect(() => {
        try {
            if (!localStorage.getItem('bioslurm_first_use_at')) {
                localStorage.setItem('bioslurm_first_use_at', new Date().toISOString());
            }
        } catch { /* ignore */ }
        loadServers();
        initUserService();
        initDesktopConfig();
        const stopUsageTracking = initUsageTracking();

        const cachedUuid = getCurrentUserUuid();
        if (cachedUuid) setUserUuid(cachedUuid);

        const unsubscribe = onUserChange((data) => {
            if (data.uuid) setUserUuid(data.uuid);
        });

        return () => {
            unsubscribe();
            stopUsageTracking();
        };
    }, [initDesktopConfig]);

    useEffect(() => {
        if (activeButton === 'server') {
            loadServers();
        }
    }, [activeButton]);

    useEffect(() => {
        const handleUserReady = (data) => {
            if (data.uuid) {
                setUserUuid(data.uuid);
                setCurrentUser(data.uuid, data.serverId, data.userInfo);
                try {
                    localStorage.setItem('bioslurm_user_uuid', data.uuid);
                    localStorage.setItem('bioslurm_connect_id', data.serverId);
                } catch {}
            }
        };

        window.electronAPI?.onUserReady?.(handleUserReady);
        window.electronAPI?.onUserDetected?.((data) => {
            if (data.uuid) {
                setUserUuid(data.uuid);
                setCurrentUser(data.uuid, data.userId || data.serverConnectId, data.userInfo);
            }
        });

        return () => {
            window.electronAPI?.offUserReady?.();
            window.electronAPI?.offUserDetected?.();
        };
    }, []);

    useEffect(() => {
        const handler = () => setShowTransfer((v) => !v);
        window.addEventListener('bioslurm-toggle-transfer', handler);
        return () => window.removeEventListener('bioslurm-toggle-transfer', handler);
    }, []);

    useEffect(() => {
        const handler = (e) => {
            const detail = e?.detail || null;
            if (!detail) return;
            setTransferOpenIntent(detail);
            setShowTransfer(true);
        };
        window.addEventListener('bioslurm-open-transfer', handler);
        return () => window.removeEventListener('bioslurm-open-transfer', handler);
    }, []);

    useEffect(() => {
        const getPath = (file) => {
            if (file.path) return file.path;
            try {
                if (window.electronAPI?.getPathForFile) {
                    return window.electronAPI.getPathForFile(file);
                }
            } catch {}
            return '';
        };

        const isFileDrag = (e) => {
            const dt = e?.dataTransfer;
            if (!dt) return false;
            return Array.from(dt.types || []).includes('Files');
        };

        let dragCounter = 0;

        const handleDragEnter = (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
            dragCounter++;
            if (dragCounter === 1) {
                setIsDragOver(true);
            }
        };

        const handleDragOver = (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.dataTransfer) {
                e.dataTransfer.dropEffect = connectedRef.current ? 'copy' : 'none';
            }
        };

        const handleDragLeave = (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();
            dragCounter = Math.max(0, dragCounter - 1);
            if (dragCounter === 0) {
                setIsDragOver(false);
            }
        };

        const handleDrop = (e) => {
            if (!isFileDrag(e)) return;
            e.preventDefault();
            e.stopPropagation();

            dragCounter = 0;
            setIsDragOver(false);

            if (!connectedRef.current) return;

            const dt = e.dataTransfer;
            if (!dt) return;

            const files = Array.from(dt.files || []);
            if (files.length === 0) return;

            const paths = files.map(getPath).filter(Boolean);
            if (paths.length === 0) return;

            const firstPath = paths[0];
            const sepIndex = Math.max(
                firstPath.lastIndexOf('/'),
                firstPath.lastIndexOf('\\')
            );
            const localDir = sepIndex > 0
                ? firstPath.substring(0, sepIndex)
                : '';

            const visibleManagers = Array.from(
                document.querySelectorAll('[data-filemanager-path]')
            )
                .filter((el) => el.getClientRects().length > 0)
                .map((el) => {
                    const windowEl = el.closest('[data-desktop-window="true"]');
                    return {
                        path: el.getAttribute('data-filemanager-path') || '',
                        active: el.getAttribute('data-filemanager-active') === 'true',
                        maximized: windowEl?.getAttribute('data-maximized') === 'true',
                        zIndex: windowEl
                            ? Number(window.getComputedStyle(windowEl).zIndex) || 0
                            : 0,
                    };
                })
                .filter((item) => item.path);
            const maximizedManager = visibleManagers
                .filter((item) => item.maximized)
                .sort((a, b) => b.zIndex - a.zIndex)[0];
            const activeManager = visibleManagers
                .slice()
                .sort((a, b) => b.zIndex - a.zIndex)[0];
            const focusedManager = visibleManagers.find((item) => item.active);
            // Prefer the file manager directly under the drop cursor. The z-index
            // heuristic can lag behind the window the user just focused, which made
            // the first drop go to the previously active directory.
            const pointedManager = (() => {
                try {
                    const el = document.elementFromPoint(e.clientX, e.clientY);
                    const manager = el?.closest?.('[data-filemanager-path]');
                    return manager?.getAttribute('data-filemanager-path') || '';
                } catch {
                    return '';
                }
            })();
            const remoteDir = pointedManager
                || focusedManager?.path
                || maximizedManager?.path
                || activeManager?.path
                || '';

            setTransferOpenIntent({
                mode: 'local-drop',
                localDir,
                localPaths: paths,
                remoteDir,
            });
            setShowTransfer(true);
        };

        window.addEventListener('dragenter', handleDragEnter);
        window.addEventListener('dragover', handleDragOver);
        window.addEventListener('dragleave', handleDragLeave);
        window.addEventListener('drop', handleDrop);

        return () => {
            window.removeEventListener('dragenter', handleDragEnter);
            window.removeEventListener('dragover', handleDragOver);
            window.removeEventListener('dragleave', handleDragLeave);
            window.removeEventListener('drop', handleDrop);
        };
    }, []);

    useEffect(() => {
        if (!showTransfer) return;
        const handler = (e) => {
            if (e.key === 'Escape') setShowTransfer(false);
        };
        document.addEventListener('keydown', handler);
        return () => document.removeEventListener('keydown', handler);
    }, [showTransfer]);

    const clearClipboard = useCallback(() => {
        try {
            useClipboardStore.getState().clear();
        } catch {}
    }, []);

    const handleConnectingChange = useCallback((connecting) => {
        setIsConnecting(!!connecting);
    }, []);

    const cleanupConnectionState = useCallback(() => {
        isConnectingRef.current = false;
        isConnectedRef.current = false;
        setConnected(false);
        setCurrentServer(null);
        setUserUuid(null);
        setShowTransfer(false);
        setTransferOpenIntent(null);
        setIsConnecting(false);
        setIsDragOver(false);
        clearClipboard();

        try {
            localStorage.removeItem('bioslurm_user_uuid');
            localStorage.removeItem('bioslurm_connect_id');
        } catch {}
    }, [clearClipboard]);

    const handleConnected = useCallback((server, result) => {
        if (isConnectingRef.current || isConnectedRef.current) return;
        isConnectingRef.current = true;

        clearClipboard();

        setConnected(true);
        isConnectedRef.current = true;
        setCurrentServer(server);
        setLastConnected(server.id);

        setDisconnectBanner(null);
        setServerVisible(false);
        setIsConnecting(false);

        if (result?.uuid) {
            setUserUuid(result.uuid);
            setCurrentUser(result.uuid, result.serverId || server.id, result.userInfo);
            try {
                localStorage.setItem('bioslurm_user_uuid', result.uuid);
                localStorage.setItem('bioslurm_connect_id', result.serverId || server.id);
            } catch {}
        } else {
            window.electronAPI?.sshGetUserContext?.().then((ctxResult) => {
                if (ctxResult?.success && ctxResult.context?.uuid) {
                    const ctx = ctxResult.context;
                    setUserUuid(ctx.uuid);
                    setCurrentUser(ctx.uuid, ctx.serverConnectId, ctx.userInfo);
                    try {
                        localStorage.setItem('bioslurm_user_uuid', ctx.uuid);
                        localStorage.setItem('bioslurm_connect_id', ctx.serverConnectId);
                    } catch {}
                }
            }).catch(() => {});
        }

        setTimeout(() => {
            isConnectingRef.current = false;
        }, 500);
    }, [clearClipboard, setLastConnected]);

    const handleDisconnect = useCallback(() => {
        window.electronAPI?.sshDisconnect();
        cleanupConnectionState();
        setDisconnectBanner(null);
    }, [cleanupConnectionState]);

    const handleQuickStart = useCallback(async (server) => {
        if (!server || quickConnection.status === 'connecting' || isConnecting) return;
        quickStartSeqRef.current += 1;
        setQuickStartRequest({ server, requestId: quickStartSeqRef.current });
        const token = quickConnectionTokenRef.current + 1;
        quickConnectionTokenRef.current = token;
        quickConnectionDoneRef.current = 0;
        quickConnectionRef.current = { server, result: null, token };
        setQuickConnection({ status: 'connecting', error: '' });
        setIsConnecting(true);
        try {
            const result = await window.electronAPI.sshConnect({
                id: server.id,
                host: server.host,
                port: server.port || 22,
                username: server.username,
            });
            if (token !== quickConnectionTokenRef.current) {
                if (result?.success) window.electronAPI?.sshDisconnect();
                return;
            }
            if (result?.success) {
                quickConnectionRef.current.result = result;
                setQuickConnection({ status: 'success', error: '' });
            } else {
                setIsConnecting(false);
                setQuickConnection({ status: 'error', error: result?.error || t('appShell.connectFailed') });
            }
        } catch (error) {
            if (token !== quickConnectionTokenRef.current) return;
            console.error('快速启动连接失败:', error);
            setIsConnecting(false);
            setQuickConnection({ status: 'error', error: error?.message || t('appShell.connectFailed') });
        }
    }, [quickConnection.status, isConnecting]);

    const handleQuickConnectionDone = useCallback(() => {
        const { server, result, token } = quickConnectionRef.current;
        if (token !== quickConnectionTokenRef.current) return;
        if (quickConnectionDoneRef.current === token) return;
        quickConnectionDoneRef.current = token;
        setQuickConnection({ status: 'idle', error: '' });
        setQuickStartRequest(null);
        setIsConnecting(false);
        if (server) handleConnected(server, result);
    }, [handleConnected]);

    useEffect(() => {
        if (quickConnection.status !== 'success') return undefined;
        const timer = window.setTimeout(handleQuickConnectionDone, 1600);
        return () => window.clearTimeout(timer);
    }, [quickConnection.status, handleQuickConnectionDone]);

    const handleQuickConnectionCancel = useCallback(() => {
        quickConnectionTokenRef.current += 1;
        quickConnectionRef.current = { server: null, result: null, token: quickConnectionTokenRef.current };
        setQuickConnection({ status: 'idle', error: '' });
        setQuickStartRequest(null);
        setIsConnecting(false);
        window.electronAPI?.sshDisconnect();
    }, []);

    useEffect(() => {
        const handleSshDisconnected = (data) => {
            if (data?.reason === 'user-disconnect') return;
            if (!connectedRef.current) return;

            if (data?.autoReconnect) {
                setDisconnectBanner({
                    message: t('appShell.reconnecting'),
                    at: Date.now(),
                });
                return;
            }

            cleanupConnectionState();

            const reasonText =
                data?.reason === 'ssh-close' ? t('appShell.disconnected') : t('appShell.connectionError');

            setDisconnectBanner({
                message: t('appShell.reconnectHint', { reason: reasonText }),
                at: Date.now(),
            });
        };

        const handleSshReconnected = () => {
            setDisconnectBanner(null);
        };

        window.electronAPI?.onSshDisconnected?.(handleSshDisconnected);
        window.electronAPI?.onSshReconnected?.(handleSshReconnected);

        return () => {
            window.electronAPI?.offSshDisconnected?.();
            window.electronAPI?.offSshReconnected?.();
        };
    }, [cleanupConnectionState]);

    const toggleServerManager = useCallback(() => {
        if (activeButton === 'server') {
            setServerVisible((v) => !v);
        } else {
            setActiveButton('server');
        }
    }, [activeButton]);

    const handleRemoteHostClickFromNav = useCallback(() => {
        if (connected) {
            setActiveButton('server');
            setServerVisible(false);
            return;
        }
        toggleServerManager();
    }, [connected, toggleServerManager]);

    const handleToggleNavigate = useCallback(() => {
        setActiveButton('navigate');
        setNavigateSignal((n) => n + 1);
    }, []);

    const handleOpenSettings = useCallback(() => setShowSettings(true), []);
    const handleCloseSettings = useCallback(() => setShowSettings(false), []);
    const handleToggleTransfer = useCallback(() => setShowTransfer((v) => !v), []);

    const handleCloseNavigate = useCallback(() => setActiveButton('none'), []);
    const handleCloseServerManager = useCallback(() => setServerVisible(false), []);

    const handleOpenServerManagerFromBase = useCallback(() => {
        setActiveButton('server');
        setServerVisible(true);
    }, []);

    const handleOpenServerManagerFromMenu = useCallback(() => {
        setActiveButton('server');
        setServerVisible(true);
    }, []);

    const handleOpenServerManagerFromBanner = useCallback(() => {
        setDisconnectBanner(null);
        setActiveButton('server');
        setServerVisible(true);
    }, []);

    const navigateVisible = activeButton === 'navigate';
    const serverPageVisible = activeButton === 'server' && serverVisible;

    useEffect(() => {
        window.electronAPI?.windowLogEvent?.('active-button', {
            activeButton,
            navigateVisible,
            serverPageVisible,
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            devicePixelRatio: window.devicePixelRatio,
        });
    }, [activeButton, navigateVisible, serverPageVisible]);

    useEffect(() => {
        const onNavigateWindows = (event) => {
            setNavigateInnerActive(!!event?.detail?.activeId);
        };
        window.addEventListener('bioslurm-navigate-windows', onNavigateWindows);
        return () => window.removeEventListener('bioslurm-navigate-windows', onNavigateWindows);
    }, []);

    useEffect(() => {
        const openWindow = (event) => {
            if (!event?.detail?.id) return;
            setActiveButton('navigate');
        };
        const openWindowByType = () => setActiveButton('navigate');
        window.addEventListener('bioslurm-navigate-open-window', openWindow);
        window.addEventListener('bioslurm-navigate-open-type', openWindowByType);
        return () => {
            window.removeEventListener('bioslurm-navigate-open-window', openWindow);
            window.removeEventListener('bioslurm-navigate-open-type', openWindowByType);
        };
    }, []);

    useEffect(() => {
        const openRemoteFileManager = (event) => {
            if (!connected) return;
            const cwd = String(event?.detail?.cwd || '');
            setActiveButton('server');
            setServerVisible(false);
            window.setTimeout(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
                    detail: { cwd },
                }));
            }, 0);
        };
        window.addEventListener('bioslurm-run-open-remote-filemanager', openRemoteFileManager);
        return () => window.removeEventListener('bioslurm-run-open-remote-filemanager', openRemoteFileManager);
    }, [connected]);

    const desktopNode = useMemo(() => {
        if (!connected) return null;
        return (
            <DesktopManager
                sshConnected={true}
                onDisconnect={handleDisconnect}
                server={currentServer}
                userUuid={userUuid}
            />
        );
    }, [connected, currentServer, userUuid, handleDisconnect]);

    const emptyDesktopNode = useMemo(() => (
        <HomePage
            onOpenServerManager={handleOpenServerManagerFromBase}
            onQuickStart={handleQuickStart}
            connecting={quickConnection.status === 'connecting'}
        />
    ), [handleOpenServerManagerFromBase, handleQuickStart, quickConnection.status]);

    return (
        <div
            className="flex flex-col h-screen bg-[#fafafa] relative"
            style={{ '--app-banner-offset': disconnectBanner ? '36px' : '0px' }}
        >
            {disconnectBanner && (
                <div className="flex-shrink-0 h-9 bg-[#3a1e1e] border-b border-[#9d4a4a]
                                text-[#e6a8a8] text-sm px-4
                                flex items-center justify-center gap-3 z-[99999]">
                    <span>⚠️</span>
                    <ConnectionIcon className="w-5 h-3 flex-shrink-0" />
                    <span>{disconnectBanner.message}</span>
                    <button
                        onClick={handleOpenServerManagerFromBanner}
                        className="px-2.5 py-0.5 rounded bg-[#9d4a4a] hover:bg-[#b85555]
                                   text-white text-xs transition-colors"
                    >
                        {t('appShell.chooseServer')}
                    </button>
                    <button
                        onClick={() => setDisconnectBanner(null)}
                        className="text-[#e6a8a8] hover:text-white transition-colors"
                        title={t('appShell.close')}
                    >
                        ✕
                    </button>
                </div>
            )}

            <TitleBar
                onToggleServerManager={toggleServerManager}
                currentServer={currentServer}
                isConnected={connected}
                isConnecting={isConnecting}
                onOpenSettings={handleOpenSettings}
                onToggleTransfer={handleToggleTransfer}
                onToggleNavigate={handleToggleNavigate}
                onDisconnect={handleDisconnect}
                onOpenServerManager={handleOpenServerManagerFromMenu}
                navigateActive={activeButton === 'navigate' && !navigateInnerActive}
                serverManagerActive={activeButton === 'server'}
                serverPageVisible={serverPageVisible}
            />

            <MainPanels
                onToggleServerManager={toggleServerManager}
                serverManagerActive={activeButton === 'server'}
                onToggleNavigate={handleToggleNavigate}
                navigateActive={activeButton === 'navigate' && !navigateInnerActive}
                connected={connected}
                onDisconnect={handleDisconnect}
                onOpenServerManager={handleOpenServerManagerFromMenu}
            >
                <div className="flex-1 flex flex-col min-h-0 bg-[#fafafa] overflow-hidden relative">
                    {connected ? desktopNode : emptyDesktopNode}

                    <ConnectionModal
                        contained
                        layerClassName="z-[10002]"
                        visible={!connected && activeButton === 'server'}
                        status={quickConnection.status}
                        error={quickConnection.error}
                        onCancel={handleQuickConnectionCancel}
                        onDone={handleQuickConnectionDone}
                    />
                    <div id="bioslurm-connection-overlay-root" className="absolute inset-0 z-[10002] pointer-events-none" />

                    <NavigatePanel
                        visible={navigateVisible}
                        toggleSignal={navigateSignal}
                        onClose={handleCloseNavigate}
                        onToggleServerManager={handleRemoteHostClickFromNav}
                        onDisconnect={handleDisconnect}
                        connected={connected}
                        isConnecting={isConnecting}
                        currentServer={currentServer}
                    />
                </div>
            </MainPanels>

            <TransferPanel
                visible={showTransfer}
                server={currentServer}
                sshConnected={connected}
                openIntent={transferOpenIntent}
                onIntentConsumed={() => setTransferOpenIntent(null)}
            />

            {showSettings && <Settings onClose={handleCloseSettings} />}

            <ServerManager
                visible={serverPageVisible}
                onConnected={handleConnected}
                onDisconnect={handleDisconnect}
                onConnectingChange={handleConnectingChange}
                connectedServer={currentServer}
                onClose={handleCloseServerManager}
                quickStartRequest={quickStartRequest}
                quickStartConnecting={quickConnection.status === 'connecting'}
                connectionOverlayVisible={!connected && activeButton === 'server'}
            />

            {isDragOver && (
                <div
                    className="fixed inset-0 z-[999999] pointer-events-none
                               flex items-center justify-center
                               bg-[#1e1e1e]/70 backdrop-blur-[2px]
                               transition-opacity duration-150"
                >
                    {connected ? (
                        <div className="flex flex-col items-center gap-4
                                        px-12 py-10 rounded-2xl
                                        border-2 border-dashed border-[#4a90d9]
                                        bg-[#252526]/90
                                        shadow-2xl">
                            <div className="text-6xl">📥</div>
                            <div className="text-xl font-semibold text-white">
                                {t('appShell.dropTransfer')}
                            </div>
                            <div className="text-sm text-gray-400">
                                {t('appShell.autoOpenTransfer')}
                            </div>
                        </div>
                    ) : (
                        <div className="flex flex-col items-center gap-4
                                        px-12 py-10 rounded-2xl
                                        border-2 border-dashed border-[#c47a2a]
                                        bg-[#2d2d30]/90
                                        shadow-2xl">
                            <ConnectionIcon className="w-14 h-8" />
                            <div className="text-xl font-semibold text-orange-200">
                                {t('appShell.needServer')}
                            </div>
                            <div className="text-sm text-gray-400">
                                {t('appShell.transferNeedsServer')}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}

export default App;
