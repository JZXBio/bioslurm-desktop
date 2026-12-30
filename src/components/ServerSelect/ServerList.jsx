// src/components/ServerSelect/ServerList.jsx
import { useEffect, useRef, useMemo, forwardRef, useImperativeHandle } from 'react';
import { useTranslation } from 'react-i18next';
import useServerStore from '../../store/serverStore';

const ServerList = forwardRef(function ServerList({ 
    onAdd, 
    onDelete, 
    onDuplicate, 
    connectedServerId,
    connectingServerId,
    onScrollSave,
    onScrollRestore,
}, ref) {
    const { t } = useTranslation();
    const { servers, selectedId, selectServer, lastConnectedId: storedLastConnectedId, drafts } = useServerStore();
    const listRef = useRef(null);
    const targetItemRef = useRef(null);
    const hasSelectedRef = useRef(false);
    const isMountedRef = useRef(false);
    const prevConnectedIdRef = useRef(null);
    const hasScrolledRef = useRef(false);

    useImperativeHandle(ref, () => listRef.current);

    const lastConnectedId = useMemo(() => {
        if (!servers || servers.length === 0) return null;

        if (storedLastConnectedId) {
            const matched = servers.find(
                (server) => String(server.id) === String(storedLastConnectedId)
            );
            if (matched) return matched.id;
        }

        const sorted = [...servers].sort((a, b) => {
            if (!a.lastConnectTime) return 1;
            if (!b.lastConnectTime) return -1;
            return new Date(b.lastConnectTime) - new Date(a.lastConnectTime);
        });

        return sorted.length > 0 ? sorted[0].id : null;
    }, [servers, storedLastConnectedId]);

    const targetId = useMemo(() => {
        if (connectedServerId) return connectedServerId;
        return lastConnectedId;
    }, [connectedServerId, lastConnectedId]);

    // 🔥 监听滚动事件，保存滚动位置
    useEffect(() => {
        const container = listRef.current;
        if (!container) return;

        const handleScroll = () => {
            if (onScrollSave) {
                onScrollSave();
            }
        };

        container.addEventListener('scroll', handleScroll);
        return () => {
            container.removeEventListener('scroll', handleScroll);
        };
    }, [onScrollSave]);

    // 🔥 核心：自动选中目标
    useEffect(() => {
        if (servers.length === 0) return;
        if (!targetId) return;
        
        const exists = servers.some(s => s.id === targetId);
        if (!exists) return;

        if (selectedId === targetId) {
            hasSelectedRef.current = true;
            return;
        }

        // 已有有效选中项（用户点击、新增或复制产生的新站点）时不覆盖，
        // 除非连接状态发生变化。避免复制/新增后被自动选中逻辑抢回旧站点。
        const selectedExists = selectedId !== null && servers.some((s) => s.id === selectedId);
        if (selectedExists) {
            const isConnectedChanged = prevConnectedIdRef.current !== connectedServerId;
            if (!isConnectedChanged) {
                return;
            }
        }

        console.log('🎯 选中目标:', targetId, '名称:', servers.find(s => s.id === targetId)?.name);
        selectServer(targetId);
        hasSelectedRef.current = true;

    }, [targetId, servers, selectedId, selectServer, connectedServerId]);

    // 🔥 连接状态变化时强制切换
    useEffect(() => {
        if (!isMountedRef.current) return;
        if (servers.length === 0) return;
        if (!targetId) return;
        
        const exists = servers.some(s => s.id === targetId);
        if (!exists) return;

        const isConnectedChanged = prevConnectedIdRef.current !== connectedServerId;
        if (isConnectedChanged && selectedId !== targetId) {
            console.log('🔄 连接状态变化，切换到:', targetId);
            selectServer(targetId);
            hasSelectedRef.current = true;
        }
        
        prevConnectedIdRef.current = connectedServerId;
    }, [connectedServerId, targetId, servers, selectedId, selectServer]);

    // 🔥 首次挂载时选中目标
    useEffect(() => {
        isMountedRef.current = true;
        
        if (targetId && servers.length > 0) {
            const exists = servers.some(s => s.id === targetId);
            if (exists && selectedId !== targetId) {
                setTimeout(() => {
                    console.log('🎯 首次挂载，选中目标:', targetId);
                    selectServer(targetId);
                    hasSelectedRef.current = true;
                }, 100);
            }
        }
    }, []);

    // 🔥 滚动到目标 - 只在首次挂载和连接状态变化时滚动，用户滚动后不再干扰
    useEffect(() => {
        // 如果没有目标或没有列表，不滚动
        if (!targetId || !listRef.current) return;
        if (servers.length === 0) return;
        
        // 检查目标是否存在
        const targetElement = listRef.current?.querySelector(`[data-server-id="${targetId}"]`);
        if (!targetElement) return;

        // 🔥 判断是否需要滚动：首次挂载 或 连接状态变化
        const isFirstLoad = !hasScrolledRef.current;
        const isConnectedChanged = prevConnectedIdRef.current !== connectedServerId;
        
        if (!isFirstLoad && !isConnectedChanged) {
            // 用户已经滚动过了，且不是连接状态变化，不滚动
            return;
        }

        // 恢复保存的滚动位置
        if (onScrollRestore) {
            onScrollRestore();
        }
        
        // 延迟检查目标是否在视线中
        setTimeout(() => {
            const targetEl = listRef.current?.querySelector(`[data-server-id="${targetId}"]`);
            if (!targetEl) return;
            
            const container = listRef.current;
            const containerRect = container.getBoundingClientRect();
            const elementRect = targetEl.getBoundingClientRect();
            
            const padding = 20;
            const isInView = (
                elementRect.top >= containerRect.top + padding &&
                elementRect.bottom <= containerRect.bottom - padding
            );
            
            if (!isInView) {
                targetEl.scrollIntoView({
                    behavior: 'smooth',
                    block: 'center',
                });
            }
            hasScrolledRef.current = true;
        }, 350);
        
        prevConnectedIdRef.current = connectedServerId;
    }, [targetId, connectedServerId, servers.length, onScrollRestore]);

    const formatLastConnect = (timeStr) => {
        if (!timeStr) return '';
        try {
            const date = new Date(timeStr);
            const now = new Date();
            const diff = Math.floor((now - date) / 1000);
            
            if (diff < 60) return t('serverSelect.ago.justNow');
            if (diff < 3600) return t('serverSelect.ago.minutes', { count: Math.floor(diff / 60) });
            if (diff < 86400) return t('serverSelect.ago.hours', { count: Math.floor(diff / 3600) });
            if (diff < 604800) return t('serverSelect.ago.days', { count: Math.floor(diff / 86400) });
            return date.toLocaleDateString('zh-CN');
        } catch {
            return '';
        }
    };

    const isTarget = (serverId) => {
        return targetId === serverId && serverId !== connectedServerId;
    };

    return (
        <div className="h-full bg-[#252526] border-r border-[#2d2d2d] flex flex-col overflow-hidden">
            <div className="px-3 py-2 text-xs font-semibold text-gray-500 uppercase tracking-wider border-b border-[#2d2d2d] flex-shrink-0">
                {t('serverSelect.list.title')}
            </div>

            <div ref={listRef} className="flex-1 overflow-y-auto py-1 scrollbar-thin scrollbar-thumb-[#4a4a4a] scrollbar-track-transparent hover:scrollbar-thumb-[#5a5a5a]">
                {servers.length === 0 ? (
                    <div className="px-3 py-4 text-sm text-gray-500 text-center">
                        {t('serverSelect.list.empty')}
                        <br />
                        <span className="text-xs">{t('serverSelect.list.emptyHint')}</span>
                    </div>
                ) : (
                    servers.map((server) => {
                        const isConnected = connectedServerId === server.id;
                        const isConnecting = String(connectingServerId) === String(server.id);
                        const isTargetServer = isTarget(server.id);
                        const hasDraft = Boolean(drafts?.[server.id]?.form);
                        const lastTime = formatLastConnect(server.lastConnectTime);
                        
                        return (
                            <div
                                key={server.id}
                                data-server-id={server.id}
                                className={`px-3 py-2 text-sm cursor-pointer hover:bg-[#274058] transition-colors ${
                                    selectedId === server.id
                                        ? 'bg-[#37597b] text-white'
                                        : 'text-gray-300'
                                } ${isConnecting ? 'border-l-2 border-orange-400' : ''} ${isConnected ? 'border-l-2 border-green-500' : ''} ${
                                    isTargetServer ? 'border-l-2 border-blue-500' : ''
                                } ${(isConnecting || isConnected || isTargetServer) ? 'ml-px' : ''}`}
                                onClick={() => {
                                    selectServer(server.id);
                                    hasSelectedRef.current = true;
                                    // 🔥 用户点击时标记已滚动过，后续不再自动滚动
                                    hasScrolledRef.current = true;
                                    console.log('👆 用户手动选择:', server.name);
                                }}
                            >
                                <div className="flex items-center justify-between">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className="text-base">📁</span>
                                        <span className="truncate">{server.name}</span>
                                        {hasDraft && (
                                            <span
                                                className="text-[10px] leading-none text-amber-300 bg-amber-500/15 border border-amber-500/30 px-1.5 py-0.5 rounded flex-shrink-0"
                                                title={t('serverEditor.unsaved')}
                                            >
                                                {t('serverEditor.editing')}
                                            </span>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                                        {isConnecting && (
                                            <span className="text-xs text-orange-300">
                                                {t('serverSelect.list.connecting')}
                                            </span>
                                        )}
                                        {isConnected && (
                                            <span className="text-xs text-green-400">
                                                {t('serverSelect.list.connected')}
                                            </span>
                                        )}
                                        {isTargetServer && (
                                            <span className="text-xs text-blue-400 bg-blue-500/20 px-1.5 py-0.5 rounded">
                                                {t('serverSelect.list.lastUsed')}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div className="text-xs truncate pl-6 flex items-center gap-2">
                                    <span className="text-gray-400">{server.host || t('serverSelect.list.noHost')}</span>
                                    {lastTime && isTargetServer && (
                                        <span className="text-blue-300/60 text-[10px]">
                                            · {lastTime}
                                        </span>
                                    )}
                                </div>
                            </div>
                        );
                    })
                )}
            </div>

            <div className="border-t border-[#2d2d2d] p-2 space-y-1 flex-shrink-0 bg-[#252526]">
                <button
                    onClick={onAdd}
                    className="w-full text-left px-3 py-1.5 text-sm text-blue-400 hover:bg-[#2d2d2d] rounded transition-colors"
                >
                    {t('serverSelect.list.newSite')}
                </button>
                <button
                    onClick={onDuplicate}
                    disabled={!selectedId}
                    className={`w-full text-left px-3 py-1.5 text-sm rounded transition-colors ${
                        selectedId
                            ? 'text-gray-300 hover:bg-[#2d2d2d]'
                            : 'text-gray-600 cursor-not-allowed'
                    }`}
                >
                    {t('serverSelect.list.copy')}
                </button>
                <button
                    onClick={onDelete}
                    disabled={!selectedId}
                    className={`w-full text-left px-3 py-1.5 text-sm rounded transition-colors ${
                        selectedId
                            ? 'text-red-400 hover:bg-[#2d2d2d]'
                            : 'text-gray-600 cursor-not-allowed'
                    }`}
                >
                    {t('serverSelect.list.delete')}
                </button>
                <div className="h-18 flex-shrink-0" />               
            </div>
        </div>
    );
});

export default ServerList;
