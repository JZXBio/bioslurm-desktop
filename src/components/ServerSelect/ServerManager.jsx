// src/components/ServerSelect/ServerManager.jsx
import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useServerStore from '../../store/serverStore';
import ServerList from './ServerList';
import ServerEditor from './ServerEditor';
import ConnectionModal from '../ConnectionModal';
import ConfirmDialog from '../ConfirmDialog';
import KeyboardInteractiveModal from './KeyboardInteractiveModal';
import ConnectionIcon from '../icons/System/ConnectionIcon';

function ServerManager({
    visible,
    onConnected,
    onDisconnect,
    onConnectingChange,      // 🔥 新增
    connectedServer,
    onClose,
    quickStartRequest,
    quickStartConnecting = false,
    connectionOverlayVisible = true,
}) {
    const { t } = useTranslation();
    const { servers, selectedId, addServer, deleteServer, duplicateServer, selectServer } = useServerStore();
    const [leftWidth, setLeftWidth] = useState(240);
    const [isDragging, setIsDragging] = useState(false);
    const containerRef = useRef(null);

    const [connectionStatus, setConnectionStatus] = useState('idle');
    const [connectionError, setConnectionError] = useState('');
    const [pendingServer, setPendingServer] = useState(null);
    const [showConfirm, setShowConfirm] = useState(false);
    const [pendingConnect, setPendingConnect] = useState(null);
    const [keyboardPrompt, setKeyboardPrompt] = useState(null);

    const pendingConnectResultRef = useRef(null);

    useEffect(() => {
        const offPrompt = window.electronAPI?.onKeyboardInteractive?.((payload) => {
            if (payload?.requestId) setKeyboardPrompt(payload);
        });
        const offDone = window.electronAPI?.onKeyboardInteractiveDone?.((payload) => {
            setKeyboardPrompt((prev) => (
                prev && payload?.requestId && prev.requestId === payload.requestId ? null : prev
            ));
        });
        return () => {
            try { offPrompt?.(); } catch (_) {}
            try { offDone?.(); } catch (_) {}
        };
    }, []);

    const handleKeyboardSubmit = useCallback(async (requestId, answers) => {
        setKeyboardPrompt(null);
        try {
            await window.electronAPI?.sshKeyboardInteractiveRespond?.(requestId, answers);
        } catch (error) {
            console.error('提交交互式认证失败:', error);
        }
    }, []);

    const handleKeyboardCancel = useCallback(async (requestId) => {
        setKeyboardPrompt(null);
        try {
            await window.electronAPI?.sshKeyboardInteractiveCancel?.(requestId);
        } catch (error) {
            console.error('取消交互式认证失败:', error);
        }
    }, []);
    const pendingConnectServerRef = useRef(null);

    const abortControllerRef = useRef(null);
    const [connectionPortalTarget, setConnectionPortalTarget] = useState(null);

    useEffect(() => {
        setConnectionPortalTarget(document.getElementById('bioslurm-connection-overlay-root'));
    }, []);

    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [deleteTargetId, setDeleteTargetId] = useState(null);

    const savedScrollTopRef = useRef(0);
    const listContainerRef = useRef(null);
    const copyPendingRef = useRef(false);

    const saveScrollPosition = () => {
        if (listContainerRef.current) {
            savedScrollTopRef.current = listContainerRef.current.scrollTop;
        }
    };

    const restoreScrollPosition = () => {
        if (listContainerRef.current && savedScrollTopRef.current > 0) {
            listContainerRef.current.scrollTop = savedScrollTopRef.current;
        }
    };

    const handleAdd = () => {
        addServer({
            name: t('serverSelectExtra.newSiteName'),
            host: '',
            port: 22,
            username: '',
            password: '',
            authType: 'password',
            privateKeyPath: '',
            jumpServerId: '',
            connectionOptions: {},
            passphrase: '',
        });
    };

    const handleDeleteClick = () => {
        if (!selectedId) return;

        const targetServer = servers.find(s => s.id === selectedId);
        if (!targetServer) return;

        if (!targetServer.host || targetServer.host.trim() === '') {
            doDelete(selectedId);
            return;
        }

        setDeleteTargetId(selectedId);
        setShowDeleteConfirm(true);
    };

    const doDelete = (id) => {
        const currentIndex = servers.findIndex(s => s.id === id);
        deleteServer(id);

        setTimeout(() => {
            const remainingServers = servers.filter(s => s.id !== id);
            if (remainingServers.length === 0) {
                selectServer(null);
                return;
            }

            let nextServer = null;
            if (currentIndex < remainingServers.length) {
                nextServer = remainingServers[currentIndex];
            }
            if (!nextServer) {
                nextServer = remainingServers[remainingServers.length - 1];
            }

            if (nextServer) {
                selectServer(nextServer.id);
                console.log('🗑️ 删除后选中:', nextServer.name);
            }
        }, 50);
    };

    const handleDeleteConfirm = () => {
        if (deleteTargetId) {
            doDelete(deleteTargetId);
            setShowDeleteConfirm(false);
            setDeleteTargetId(null);
        }
    };

    const handleDeleteCancel = () => {
        setShowDeleteConfirm(false);
        setDeleteTargetId(null);
    };

    useEffect(() => {
        if (!showDeleteConfirm) return;

        const handleKeyDown = (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                handleDeleteConfirm();
            } else if (e.key === 'Escape') {
                e.preventDefault();
                handleDeleteCancel();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [showDeleteConfirm]);

    const doConnect = async (server) => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }

        const controller = new AbortController();
        abortControllerRef.current = controller;

        setConnectionStatus('connecting');
        setConnectionError('');
        const connectionServer = {
            ...server,
            password: undefined,
            passphrase: undefined,
        };
        setPendingServer(connectionServer);

        // 🔥 通知父组件：开始连接
        onConnectingChange?.(true);

        try {
            if (controller.signal.aborted) {
                console.log('⏹️ 连接已被取消');
                setConnectionStatus('idle');
                setPendingServer(null);
                onConnectingChange?.(false);
                return;
            }

            const result = await window.electronAPI.sshConnect({
                id: server.id,
                host: server.host,
                port: server.port || 22,
                username: server.username,
                authType: server.authType,
                privateKeyPath: server.privateKeyPath,
                jumpServerId: server.jumpServerId || '',
                connectionOptions: server.connectionOptions || {},
                password: server.password || undefined,
                passphrase: server.passphrase || undefined,
            });

            if (controller.signal.aborted) {
                console.log('⏹️ 连接已完成但已被取消');
                if (result && result.success) {
                    window.electronAPI.sshDisconnect();
                }
                setConnectionStatus('idle');
                setPendingServer(null);
                onConnectingChange?.(false);
                return;
            }

            if (!result || !result.success) {
                const errorMsg = result?.message || t('serverSelectExtra.connectionFailed');
                setConnectionError(errorMsg);
                setConnectionStatus('error');
                abortControllerRef.current = null;
                onConnectingChange?.(false);
                return;
            }

            if (!result.userReady) {
                const errorMsg = result?.error || t('serverSelectExtra.userInfoFailed');
                setConnectionError(errorMsg);
                setConnectionStatus('error');
                abortControllerRef.current = null;
                onConnectingChange?.(false);
                return;
            }

            pendingConnectResultRef.current = result;
            pendingConnectServerRef.current = connectionServer;
            setConnectionStatus('success');
            // 🔥 这里不主动 onConnectingChange(false)，
            //    等 handleConnectionDone → handleConnected 里统一清。

        } catch (error) {
            if (error.name === 'AbortError' || error.message === '连接已取消') {
                console.log('⏹️ 连接被用户取消');
                setConnectionStatus('idle');
                setPendingServer(null);
                abortControllerRef.current = null;
                onConnectingChange?.(false);
                return;
            }

            console.error('❌ 连接异常:', error);
            let errorMsg = error.message || t('serverSelectExtra.unknownError');
            const match = errorMsg.match(/Error invoking remote method 'ssh:connect': Error: (.+)$/);
            if (match) {
                errorMsg = match[1];
            }
            setConnectionError(errorMsg);
            setConnectionStatus('error');
            abortControllerRef.current = null;
            onConnectingChange?.(false);
        }
    };

    const handleConnectionDone = () => {
        const result = pendingConnectResultRef.current;
        const server = pendingConnectServerRef.current;

        pendingConnectResultRef.current = null;
        pendingConnectServerRef.current = null;

        setConnectionStatus('idle');
        setPendingServer(null);
        abortControllerRef.current = null;

        // 🔥 保底清一次
        onConnectingChange?.(false);

        if (result && server) {
            const serverWithSession = {
                ...server,
                connectedAt: Date.now(),
            };

            if (onConnected) {
                onConnected(serverWithSession, result);
            }
            if (onClose) onClose();
        }
    };

    // 快速启动由 App 层负责连接；这里只负责选中对应服务器并展示连接状态
    useEffect(() => {
        if (!visible || !quickStartRequest?.server?.id) return;
        selectServer(quickStartRequest.server.id);
    }, [visible, quickStartRequest, selectServer]);

    // 连接入口：防重入
    const handleConnect = async (server) => {
        // ① 已经在连接中 → 直接忽略
        if (connectionStatus === 'connecting') {
            console.log('⏳ [ServerManager] 正在连接中，忽略重复点击');
            return;
        }

        // ② 已经连接了 → 弹确认框，切服务器
        if (connectedServer) {
            setPendingConnect(server);
            setShowConfirm(true);
            return;
        }

        // ③ 正常连接
        await doConnect(server);
    };

    const handleConfirmConnect = async () => {
        setShowConfirm(false);
        if (onDisconnect) {
            await onDisconnect();
        }
        if (pendingConnect) {
            await doConnect(pendingConnect);
            setPendingConnect(null);
        }
    };

    const handleCancelConnect = () => {
        setPendingConnect(null);
        setShowConfirm(false);
    };

    const handleCancelConnection = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        window.electronAPI.sshDisconnect();
        setConnectionStatus('idle');
        setPendingServer(null);
        setConnectionError('');
        pendingConnectResultRef.current = null;
        pendingConnectServerRef.current = null;
        onConnectingChange?.(false);
        if (onClose) onClose();
    };

    const handleCloseModal = () => {
        if (abortControllerRef.current) {
            abortControllerRef.current.abort();
            abortControllerRef.current = null;
        }
        setConnectionStatus('idle');
        setPendingServer(null);
        setConnectionError('');
        pendingConnectResultRef.current = null;
        pendingConnectServerRef.current = null;
        onConnectingChange?.(false);
    };

    const connectedServerId = connectedServer?.id || null;

    const handleMouseDown = (e) => {
        e.preventDefault();
        setIsDragging(true);
    };

    useEffect(() => {
        const handleMouseMove = (e) => {
            if (!isDragging || !containerRef.current) return;
            const containerRect = containerRef.current.getBoundingClientRect();
            const newWidth = e.clientX - containerRect.left;
            const clampedWidth = Math.min(Math.max(newWidth, 140), 500);
            setLeftWidth(clampedWidth);
        };

        const handleMouseUp = () => {
            setIsDragging(false);
        };

        if (isDragging) {
            document.addEventListener('mousemove', handleMouseMove);
            document.addEventListener('mouseup', handleMouseUp);
            document.body.style.cursor = 'col-resize';
            document.body.style.userSelect = 'none';
        } else {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        }

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, [isDragging]);

    useEffect(() => {
        if (visible) {
            setTimeout(() => {
                restoreScrollPosition();
            }, 100);
        }
    }, [visible]);

    useEffect(() => {
        return () => {
            saveScrollPosition();
        };
    }, []);

    const deleteTarget = servers.find(s => s.id === deleteTargetId);

    return (
        <div
            style={{
                left: 'var(--bioslurm-rail-width, 0px)',
                top: 'calc(2.5rem + var(--app-banner-offset, 0px))',
            }}
            className={`fixed inset-x-0 bottom-0 z-[10001] flex flex-col overflow-hidden bg-[#1e1e1e] ${
                visible
                    ? 'opacity-100 pointer-events-auto visible'
                    : 'opacity-0 pointer-events-none invisible'
            }`}
            ref={containerRef}
        >
            <div className="px-6 py-3 bg-[#252526] border-b border-[#2d2d2d] flex-shrink-0 flex items-center justify-between">
                <div>
                    <h2 className="text-lg font-semibold text-gray-300 flex items-center gap-2">
                        <ConnectionIcon className="w-5 h-3" />
                        {t('editorCommon.chooseServer')}
                    </h2>
                    <p className="text-sm text-gray-500">{t('serverSelect.manager.desc')}</p>
                </div>
                <button
                    onClick={handleCancelConnection}
                    className="px-3 py-1 text-sm text-gray-400 hover:text-white hover:bg-[#3d3d3d] rounded transition-colors"
                >
                    {t('serverSelect.manager.hideView')}
                </button>
            </div>

            <div className="flex-1 flex overflow-hidden min-h-0">
                <div className="flex flex-col h-full" style={{ width: leftWidth, minWidth: 140, flexShrink: 0 }}>
                    <ServerList
                        ref={listContainerRef}
                        onAdd={handleAdd}
                        onDelete={handleDeleteClick}
                        onDuplicate={async () => {
                            if (!selectedId || copyPendingRef.current) return;
                            copyPendingRef.current = true;
                            try {
                                const result = await duplicateServer(selectedId);
                                if (!result?.success) {
                                    alert(t('serverSelect.list.copyFailed', {
                                        error: result?.error || t('serverEditor.saveFailed'),
                                    }));
                                }
                            } finally {
                                copyPendingRef.current = false;
                            }
                        }}
                        connectedServerId={connectedServerId}
                        connectingServerId={connectionStatus === 'connecting'
                            ? pendingServer?.id
                            : (quickStartConnecting ? quickStartRequest?.server?.id : null)}
                        onScrollSave={saveScrollPosition}
                        onScrollRestore={restoreScrollPosition}
                    />
                </div>

                <div
                    className={`w-1 cursor-col-resize hover:bg-blue-500 transition-colors flex-shrink-0 ${
                        isDragging ? 'bg-blue-500' : 'bg-[#2d2d2d]'
                    }`}
                    onMouseDown={handleMouseDown}
                />

                <div className="flex-1 overflow-hidden min-h-0">
                    <ServerEditor
                        onConnect={handleConnect}
                        onDisconnect={onDisconnect}
                        connectedServer={connectedServer}
                        isVisible={visible}
                        isConnecting={connectionStatus === 'connecting' || quickStartConnecting}   // 🔥 新增
                    />
                </div>
            </div>

            {connectionPortalTarget && createPortal(
                <ConnectionModal
                    contained
                    layerClassName="z-[10002]"
                    visible={connectionOverlayVisible}
                    status={connectionStatus}
                    error={connectionError}
                    onCancel={handleCloseModal}
                    onDone={handleConnectionDone}
                />,
                connectionPortalTarget
            )}

            {showConfirm && (
                <ConfirmDialog
                    title={t('serverSelect.manager.switchTitle')}
                    message={t('serverSelect.manager.switchMessage', { name: connectedServer?.name, host: connectedServer?.host })}
                    onConfirm={handleConfirmConnect}
                    onCancel={handleCancelConnect}
                />
            )}

            {showDeleteConfirm && deleteTarget && (
                <ConfirmDialog
                    title={t('serverSelect.manager.deleteTitle')}
                    message={t('serverSelect.manager.deleteMessage', { name: deleteTarget.name, host: deleteTarget.host })}
                    onConfirm={handleDeleteConfirm}
                    onCancel={handleDeleteCancel}
                />
            )}

            <KeyboardInteractiveModal
                prompt={keyboardPrompt}
                onSubmit={handleKeyboardSubmit}
                onCancel={handleKeyboardCancel}
            />
        </div>
    );
}

export default ServerManager;
