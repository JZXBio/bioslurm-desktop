// src/components/ServerSelect/ServerEditor.jsx
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useServerStore from '../../store/serverStore';
import ServerStats from './ServerStats';

function ServerEditor({
    onConnect,
    onDisconnect,
    connectedServer,
    isVisible,
    isConnecting = false,   // 🔥 新增
}) {
    const { t } = useTranslation();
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
    const [credentialError, setCredentialError] = useState('');
    const [passwordFocused, setPasswordFocused] = useState(false);
    const [inputContextMenu, setInputContextMenu] = useState(null);

    const statsRef = useRef(null);
    const inputContextMenuRef = useRef(null);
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
                port: (server.port === '' || server.port === null || server.port === undefined)
                    ? ''
                    : String(server.port),
                username: server.username || '',
                // Secrets are never returned by the main process. The inputs
                // intentionally start blank; a blank value keeps the saved one.
                password: '',
                authType: server.authType || 'password',
                privateKeyPath: server.privateKeyPath || '',
                passphrase: '',
            });
            setCredentialError('');
            setPasswordFocused(false);
        }
        // Only reset when switching servers, not on every auto-save update.
    }, [server?.id]);

    const handleChange = (field, value) => {
        setForm((prev) => ({ ...prev, [field]: value }));
        if (!server) return;

        if (field === 'port') {
            const trimmed = String(value ?? '').trim();
            if (trimmed === '') {
                // Persist an intentionally empty port; connect will fall back to
                // 22, but the input must not jump back to 22 while editing.
                updateServer(server.id, { port: '' });
                return;
            }
            const numeric = Number(trimmed);
            if (Number.isInteger(numeric) && numeric > 0 && numeric <= 65535) {
                updateServer(server.id, { port: numeric });
            }
            return;
        }

        if (field === 'password' || field === 'passphrase') {
            // Empty means "keep the existing saved secret". Only explicit
            // clear buttons remove it. Persist non-empty drafts immediately
            // because the form auto-saves other fields as well.
            if (value) {
                setCredentialError('');
                updateServer(server.id, { [field]: value }).then((ok) => {
                    if (!ok) setCredentialError(t('serverCredentials.passwordSaveFailed'));
                });
            }
            return;
        }

        updateServer(server.id, { [field]: value });
    };

    const handleClearPassword = async () => {
        if (!server) return;
        setForm((prev) => ({ ...prev, password: '' }));
        const ok = await updateServer(server.id, { clearPassword: true });
        setCredentialError(ok ? '' : t('serverCredentials.passwordSaveFailed'));
    };


    const handleBrowsePrivateKey = async () => {
        try {
            const result = await window.electronAPI.selectPrivateKey();
            if (result.success && result.path) {
                handleChange('privateKeyPath', result.path);
            }
        } catch (error) {
            console.error(t('serverEditor.selectKeyFailed', { error }));
        }
    };

    const requiresPassword = () => {
        return form.authType === 'password' || form.authType === 'key+password';
    };

    const requiresPrivateKey = () => {
        return form.authType === 'key' || form.authType === 'key+password';
    };

    // ============================================================
    // 输入框右键粘贴菜单
    // ============================================================
    const handleInputContextMenu = useCallback(async (e) => {
        const target = e.target?.closest?.('input, textarea');
        if (!target) return;
        e.preventDefault();
        e.stopPropagation();

        let hasText = false;
        try {
            const res = await window.electronAPI.clipboardHasText();
            hasText = Boolean(res?.success && res?.hasText);
        } catch (_) {
            hasText = false;
        }
        if (!hasText) return;

        let start = null;
        let end = null;
        try {
            start = target.selectionStart;
            end = target.selectionEnd;
        } catch (_) { /* number inputs do not support selection */ }

        const menuWidth = 120;
        const menuHeight = 40;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 8) x = window.innerWidth - menuWidth - 8;
        if (y + menuHeight > window.innerHeight - 8) y = window.innerHeight - menuHeight - 8;
        if (x < 8) x = 8;
        if (y < 8) y = 8;

        setInputContextMenu({ x, y, target, start, end });
    }, []);

    useEffect(() => {
        if (!inputContextMenu) return undefined;

        const handleMouseDown = (e) => {
            if (inputContextMenuRef.current?.contains(e.target)) return;
            setInputContextMenu(null);
        };
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') setInputContextMenu(null);
        };
        const handleDismiss = () => setInputContextMenu(null);

        document.addEventListener('mousedown', handleMouseDown, true);
        document.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('blur', handleDismiss);
        window.addEventListener('resize', handleDismiss);
        window.addEventListener('scroll', handleDismiss, true);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown, true);
            document.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('blur', handleDismiss);
            window.removeEventListener('resize', handleDismiss);
            window.removeEventListener('scroll', handleDismiss, true);
        };
    }, [inputContextMenu]);

    const handlePasteFromClipboard = useCallback(async () => {
        const menu = inputContextMenu;
        setInputContextMenu(null);
        const target = menu?.target;
        if (!target || !document.contains(target)) return;

        try {
            const res = await window.electronAPI.clipboardReadText();
            const clipText = res?.success ? String(res.text || '') : '';
            if (!clipText) return;

            target.focus();
            if (menu.start !== null && menu.end !== null && menu.start !== undefined && menu.end !== undefined) {
                try { target.setSelectionRange(menu.start, menu.end); } catch (_) {}
            }

            let inserted = false;
            try {
                inserted = document.execCommand('insertText', false, clipText);
            } catch (_) {
                inserted = false;
            }

            if (!inserted) {
                const start = typeof target.selectionStart === 'number' ? target.selectionStart : target.value.length;
                const end = typeof target.selectionEnd === 'number' ? target.selectionEnd : start;
                const nextValue = target.value.slice(0, start) + clipText + target.value.slice(end);
                const proto = target instanceof HTMLTextAreaElement
                    ? HTMLTextAreaElement.prototype
                    : HTMLInputElement.prototype;
                const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
                if (descriptor?.set) descriptor.set.call(target, nextValue);
                else target.value = nextValue;
                target.dispatchEvent(new Event('input', { bubbles: true }));
                try {
                    target.setSelectionRange(start + clipText.length, start + clipText.length);
                } catch (_) {}
            }
        } catch (error) {
            console.error('粘贴失败:', error);
        }
    }, [inputContextMenu]);

    if (!server) {
        return (
            <div className="h-full flex items-center justify-center text-gray-500">
                <div className="text-center">
                    <div className="text-4xl mb-3">📂</div>
                    <p className="text-sm">{t('serverEditor.empty')}</p>
                    <p className="text-xs text-gray-600 mt-1">{t('serverEditor.emptyHint')}</p>
                </div>
            </div>
        );
    }

    // 🔥 连接按钮禁用条件（把 isConnecting 也算进去）
    const connectDisabled =
        !form.host ||
        !form.username ||
        (requiresPassword() && !form.password && !server.hasPassword) ||
        (requiresPrivateKey() && !form.privateKeyPath) ||
        isConnected ||
        isConnecting;

    return (
        <div
            className="h-full flex flex-col bg-[#1e1e1e] overflow-hidden"
            onContextMenu={handleInputContextMenu}
        >
            <div className="flex items-center gap-3 px-6 pt-4 pb-2 flex-shrink-0">
                <h3 className="text-lg font-semibold text-gray-300">{t('serverEditor.editTitle')}</h3>
                {isConnected && (
                    <span className="text-sm text-green-400 bg-green-500/10 px-3 py-1 rounded-full border border-green-500/30">
                        {t('serverEditor.connected')}
                    </span>
                )}
                {isConnecting && (
                    <span className="text-sm text-blue-400 bg-blue-500/10 px-3 py-1 rounded-full border border-blue-500/30">
                        {t('serverEditor.connecting')}
                    </span>
                )}
            </div>

            <div className="flex-1 overflow-y-auto px-6 pb-6 scrollbar-thin scrollbar-thumb-[#4a4a4a] scrollbar-track-transparent hover:scrollbar-thumb-[#5a5a5a]">
                <div className="flex flex-wrap gap-6">
                    <div className="space-y-4 flex-1 min-w-[340px] max-w-[420px]">
                        <div>
                            <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.name')}</label>
                            <input
                                type="text"
                                value={form.name}
                                onChange={(e) => handleChange('name', e.target.value)}
                                className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                placeholder={t('serverEditor.namePlaceholder')}
                                spellCheck={false}
                            />
                        </div>

                        <div>
                            <div className="flex gap-2">
                                <div className="flex-1">
                                    <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.host')}</label>
                                    <input
                                        type="text"
                                        value={form.host}
                                        onChange={(e) => handleChange('host', e.target.value)}
                                        className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                        placeholder={t('serverEditor.hostPlaceholder')}
                                        spellCheck={false}
                                    />
                                </div>
                                <div className="flex-shrink-0 w-28">
                                    <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.port')}</label>
                                    <input
                                        type="number"
                                        value={form.port}
                                        onChange={(e) => handleChange('port', e.target.value)}
                                        className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                                        placeholder="22"
                                    />
                                </div>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.authType')}</label>
                            <div className="flex flex-col gap-2">
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'password'}
                                        onChange={() => handleChange('authType', 'password')}
                                        className="accent-blue-500"
                                    />
                                    <span>{t('serverEditor.password')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.passwordDesc')}</span>
                                </label>
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key'}
                                        onChange={() => handleChange('authType', 'key')}
                                        className="accent-blue-500"
                                    />
                                    <span>{t('serverEditor.key')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.keyDesc')}</span>
                                </label>
                                <label className="flex items-center gap-3 text-gray-300 cursor-pointer hover:bg-[#252526] px-2 py-1 rounded">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key+password'}
                                        onChange={() => handleChange('authType', 'key+password')}
                                        className="accent-blue-500"
                                    />
                                    <span>{t('serverEditor.keyPassword')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.keyPasswordDesc')}</span>
                                </label>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.username')}</label>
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
                            <div className="group">
                                <label className="block text-sm text-gray-400 mb-1">
                                    {form.authType === 'key+password' ? t('serverEditor.passwordField') : t('serverEditor.password')}
                                </label>
                                <input
                                    type="password"
                                    value={form.password}
                                    onChange={(e) => handleChange('password', e.target.value)}
                                    onFocus={() => setPasswordFocused(true)}
                                    onBlur={() => setPasswordFocused(false)}
                                    className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                    placeholder={server.hasPassword && !passwordFocused ? '••••••••' : ''}
                                />
                                {(server.hasPassword || credentialError) && (
                                    <div className="mt-1.5 flex items-center justify-end gap-2">
                                        {server.hasPassword && (
                                            <button
                                                type="button"
                                                onClick={handleClearPassword}
                                                className="text-[11px] text-gray-300 hover:text-red-400 hover:bg-red-500/10 group-focus-within:text-red-300 group-focus-within:bg-red-500/10 rounded px-1.5 py-0.5 -mr-1.5 transition-colors flex-shrink-0"
                                            >
                                                {t('serverCredentials.clearPassword')}
                                            </button>
                                        )}
                                    </div>
                                )}
                                {credentialError && (
                                    <p className="mt-1 text-[11px] text-red-400">{credentialError}</p>
                                )}
                            </div>
                        )}

                        {requiresPrivateKey() && (
                            <div>
                                <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.keyPath')}</label>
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
                                        {t('serverEditor.browse')}
                                    </button>
                                </div>
                            </div>
                        )}

                        <div className="flex gap-3 pt-4 border-t border-[#2d2d2d]">
                            <button
                                onClick={() => onConnect({
                                    ...server,
                                    password: form.password || undefined,
                                    passphrase: form.passphrase || undefined,
                                })}
                                disabled={connectDisabled}
                                className={`px-6 py-2 rounded transition-colors ${
                                    connectDisabled
                                        ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                                }`}
                            >
                                {isConnecting ? t('serverEditor.connecting') : t('serverEditor.connect')}
                            </button>
                            {isConnected && onDisconnect && (
                                <button
                                    onClick={onDisconnect}
                                    className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                                >
                                    {t('serverEditor.disconnect')}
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

            {inputContextMenu && createPortal(
                <div
                    ref={inputContextMenuRef}
                    className="fixed z-[999999] min-w-[110px] rounded-md border border-[#4a4a4a] bg-[#252526] py-1 shadow-2xl"
                    style={{ left: inputContextMenu.x, top: inputContextMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={handlePasteFromClipboard}
                        className="w-full flex items-center gap-2 px-3 py-1.5 text-[13px] text-gray-200 hover:bg-blue-600 hover:text-white transition-colors"
                    >
                        <svg viewBox="0 0 16 16" className="w-3.5 h-3.5 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                            <rect x="4.5" y="2.5" width="7" height="2" rx="0.7" />
                            <path d="M5.5 3.5H3.8c-.7 0-1.3.6-1.3 1.3v8.1c0 .7.6 1.3 1.3 1.3h8.4c.7 0 1.3-.6 1.3-1.3V4.8c0-.7-.6-1.3-1.3-1.3h-1.7" />
                        </svg>
                        <span>{t('serverEditor.paste')}</span>
                    </button>
                </div>,
                document.body
            )}
        </div>
    );
}

export default ServerEditor;
