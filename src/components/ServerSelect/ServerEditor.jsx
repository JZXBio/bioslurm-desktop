// src/components/ServerSelect/ServerEditor.jsx
import { useState, useEffect, useRef } from 'react';
import useServerStore from '../../store/serverStore';
import ServerStats from './ServerStats';

function ServerEditor({
    onConnect,
    onDisconnect,
    connectedServer,
    isVisible,
    isConnecting = false,   // 🔥 新增
}) {
    const { servers, selectedId, updateServer } = useServerStore();
    const server = servers.find((s) => s.id === selectedId);
    const isConnected = connectedServer?.id === selectedId;

    const [form, setForm] = useState({
        name: '',
        host: '',
        port: 22,
        username: '',
        password: '',
        authType: 'password',
        privateKeyPath: '',
        passphrase: '',
    });

    const statsRef = useRef(null);
    const isVisibleRef = useRef(isVisible);

    // 🔥 记录上一次的 connectedServer.id，用于区分「切换服务器」和「同一会话内 resume」
    const prevServerIdRef = useRef(null);

    // 🔥 监听可见性变化 - 使用 useEffect 并确保 ref 存在
    useEffect(() => {
        // 更新 ref
        isVisibleRef.current = isVisible;

        // 延迟执行，确保 ref 已经挂载
        const timer = setTimeout(() => {
            if (isVisible) {
                console.log('▶️ ServerEditor: 页面显示，恢复轮询');
                statsRef.current?.resumePolling();
            } else {
                console.log('⏸️ ServerEditor: 页面隐藏，暂停轮询');
                statsRef.current?.pausePolling();
            }
        }, 50);

        return () => clearTimeout(timer);
    }, [isVisible]);

    // 🔥 组件卸载时停止轮询
    useEffect(() => {
        return () => {
            console.log('🗑️ ServerEditor: 组件卸载，停止轮询');
            statsRef.current?.pausePolling();
        };
    }, []);

    // 🔥 当 connectedServer 变化时：
    //   - 同一个 server（同一会话）→ 只是 resume
    //   - 不同 server 或 connectedAt 变了 → 交给 key 强制重挂载 ServerStats，
    //     这里不主动 resume，避免重复请求
    useEffect(() => {
        const currentId = connectedServer?.id || null;
        const isSameServer = prevServerIdRef.current === currentId;
        prevServerIdRef.current = currentId;

        if (isSameServer && connectedServer && isVisibleRef.current) {
            console.log('▶️ ServerEditor: 同一服务器，连接状态变化，恢复轮询');
            statsRef.current?.resumePolling();
        }
    }, [connectedServer]);

    useEffect(() => {
        if (server) {
            setForm({
                name: server.name || '',
                host: server.host || '',
                port: server.port || 22,
                username: server.username || '',
                password: server.password || '',
                authType: server.authType || 'password',
                privateKeyPath: server.privateKeyPath || '',
                passphrase: server.passphrase || '',
            });
        }
    }, [server]);

    const handleChange = (field, value) => {
        setForm((prev) => ({ ...prev, [field]: value }));
        if (server) {
            updateServer(server.id, { [field]: value });
        }
    };

    const handleBrowsePrivateKey = async () => {
        try {
            const result = await window.electronAPI.selectPrivateKey();
            if (result.success && result.path) {
                handleChange('privateKeyPath', result.path);
            }
        } catch (error) {
            console.error('选择私钥文件失败:', error);
        }
    };

    const requiresPassword = () => {
        return form.authType === 'password' || form.authType === 'key+password';
    };

    const requiresPrivateKey = () => {
        return form.authType === 'key' || form.authType === 'key+password';
    };

    if (!server) {
        return (
            <div className="h-full flex items-center justify-center text-gray-500">
                <div className="text-center">
                    <div className="text-4xl mb-3">📂</div>
                    <p className="text-sm">选择或创建一个站点</p>
                    <p className="text-xs text-gray-600 mt-1">左侧点击「新站点」添加</p>
                </div>
            </div>
        );
    }

    // 🔥 连接按钮禁用条件（把 isConnecting 也算进去）
    const connectDisabled =
        !form.host ||
        !form.username ||
        (requiresPassword() && !form.password) ||
        (requiresPrivateKey() && !form.privateKeyPath) ||
        isConnected ||
        isConnecting;

    return (
        <div className="h-full flex flex-col bg-[#1e1e1e] overflow-hidden">
            <div className="flex items-center gap-3 px-6 pt-4 pb-2 flex-shrink-0">
                <h3 className="text-lg font-semibold text-gray-300">编辑站点</h3>
                {isConnected && (
                    <span className="text-sm text-green-400 bg-green-500/10 px-3 py-1 rounded-full border border-green-500/30">
                        ● 已连接
                    </span>
                )}
                {isConnecting && (
                    <span className="text-sm text-blue-400 bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/30">
                        ● 连接中...
                    </span>
                )}
            </div>

            <div className="flex-1 overflow-y-auto px-6 pb-6 scrollbar-thin scrollbar-thumb-[#4a4a4a] scrollbar-track-transparent hover:scrollbar-thumb-[#5a5a5a]">
                <div className="flex flex-wrap gap-6">
                    <div className="space-y-4 flex-1 min-w-[340px] max-w-[420px]">
                        <div>
                            <label className="block text-sm text-gray-400 mb-1">站点名称</label>
                            <input
                                type="text"
                                value={form.name}
                                onChange={(e) => handleChange('name', e.target.value)}
                                className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                placeholder="如：集群A"
                                spellCheck={false}
                            />
                        </div>

                        <div>
                            <div className="flex gap-2">
                                <div className="flex-1">
                                    <label className="block text-sm text-gray-400 mb-1">主机</label>
                                    <input
                                        type="text"
                                        value={form.host}
                                        onChange={(e) => handleChange('host', e.target.value)}
                                        className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                        placeholder="192.168.1.100 或 example.com"
                                        spellCheck={false}
                                    />
                                </div>
                                <div className="flex-shrink-0 w-28">
                                    <label className="block text-sm text-gray-400 mb-1">端口</label>
                                    <input
                                        type="number"
                                        value={form.port}
                                        onChange={(e) => handleChange('port', parseInt(e.target.value) || 22)}
                                        className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                        placeholder="22"
                                    />
                                </div>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm text-gray-400 mb-1">认证方式</label>
                            <div className="flex flex-col gap-2">
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'password'}
                                        onChange={() => handleChange('authType', 'password')}
                                        className="accent-blue-500"
                                    />
                                    <span>密码</span>
                                    <span className="text-xs text-gray-500">用户名 + 密码</span>
                                </label>
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key'}
                                        onChange={() => handleChange('authType', 'key')}
                                        className="accent-blue-500"
                                    />
                                    <span>密钥</span>
                                    <span className="text-xs text-gray-500">用户名 + 私钥文件</span>
                                </label>
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key+password'}
                                        onChange={() => handleChange('authType', 'key+password')}
                                        className="accent-blue-500"
                                    />
                                    <span>密钥 + 密码</span>
                                    <span className="text-xs text-gray-500">用户名 + 私钥 + 密码</span>
                                </label>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm text-gray-400 mb-1">用户名</label>
                            <input
                                type="text"
                                value={form.username}
                                onChange={(e) => handleChange('username', e.target.value)}
                                className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                placeholder="username"
                                spellCheck={false}
                            />
                        </div>

                        {requiresPassword() && (
                            <div>
                                <label className="block text-sm text-gray-400 mb-1">
                                    {form.authType === 'key+password' ? '密码（Passphrase）' : '密码'}
                                </label>
                                <input
                                    type="password"
                                    value={form.password}
                                    onChange={(e) => handleChange('password', e.target.value)}
                                    className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                    placeholder={form.authType === 'key+password' ? '私钥密码（Passphrase）' : '••••••••'}
                                />
                            </div>
                        )}

                        {requiresPrivateKey() && (
                            <div>
                                <label className="block text-sm text-gray-400 mb-1">私钥路径</label>
                                <div className="flex gap-2">
                                    <input
                                        type="text"
                                        value={form.privateKeyPath}
                                        onChange={(e) => handleChange('privateKeyPath', e.target.value)}
                                        className="flex-1 px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                        placeholder="~/.ssh/id_rsa"
                                        spellCheck={false}
                                    />
                                    <button
                                        onClick={handleBrowsePrivateKey}
                                        className="px-4 py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded transition-colors"
                                    >
                                        📂 浏览
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="flex gap-3 pt-4 border-t border-[#2d2d2d]">
                            <button
                                onClick={() => onConnect(server)}
                                disabled={connectDisabled}
                                className={`px-6 py-2 rounded transition-colors ${
                                    connectDisabled
                                        ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                                }`}
                            >
                                {isConnecting ? '⏳ 连接中...' : '🔌 连接'}
                            </button>
                            {isConnected && onDisconnect && (
                                <button
                                    onClick={onDisconnect}
                                    className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                                >
                                    🔌 断开连接
                                </button>
                            )}
                        </div>
                    </div>

                    {isConnected && connectedServer && (
                        <div className="flex-1 min-w-[260px] max-w-[420px]">
                            <ServerStats
                                ref={statsRef}
                                key={`${connectedServer.id}_${connectedServer.connectedAt || 'no-session'}`}
                                connectedServer={connectedServer}
                            />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}

export default ServerEditor;