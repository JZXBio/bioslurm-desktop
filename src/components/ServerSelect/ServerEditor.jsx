// src/components/ServerSelect/ServerEditor.jsx
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useServerStore from '../../store/serverStore';
import ServerStats from './ServerStats';
import ConnectionAdvancedModal from './ConnectionAdvancedModal';
import SshConfigImportModal from './SshConfigImportModal';
import XshellImportModal from './XshellImportModal';

function ServerEditor({
    onConnect,
    onDisconnect,
    connectedServer,
    isVisible,
    isConnecting = false,   // 🔥 新增
}) {
    const { t } = useTranslation();
    const { servers, selectedId, updateServer, setServerDraft, clearServerDraft } = useServerStore();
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
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [showImport, setShowImport] = useState(false);
    const [showXshellImport, setShowXshellImport] = useState(false);
    const [dirty, setDirty] = useState(false);
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');
    const [clearPasswordStaged, setClearPasswordStaged] = useState(false);
    const [clearPassphraseStaged, setClearPassphraseStaged] = useState(false);
    const [proxyPasswordDraft, setProxyPasswordDraft] = useState('');
    const [clearProxyPasswordStaged, setClearProxyPasswordStaged] = useState(false);

    const statsRef = useRef(null);
    const inputContextMenuRef = useRef(null);
    const isVisibleRef = useRef(isVisible);
    const activeDraftIdRef = useRef(null);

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

    const resetFormFromServer = (srv) => {
        if (!srv) return;
        setForm({
            name: srv.name || '',
            host: srv.host || '',
            port: (srv.port === '' || srv.port === null || srv.port === undefined)
                ? ''
                : String(srv.port),
            username: srv.username || '',
            // Secrets are never returned by the main process. The inputs
            // intentionally start blank; a blank value keeps the saved one.
            password: '',
            authType: srv.authType || 'password',
            privateKeyPath: srv.privateKeyPath || '',
            jumpServerId: srv.jumpServerId || '',
            connectionOptions: srv.connectionOptions || {},
            passphrase: '',
        });
        setCredentialError('');
        setPasswordFocused(false);
        setClearPasswordStaged(false);
        setClearPassphraseStaged(false);
        setProxyPasswordDraft('');
        setClearProxyPasswordStaged(false);
        setDirty(false);
        setSaveError('');
    };

    const restoreFormFromDraft = (draft) => {
        const f = draft.form || {};
        setForm({
            name: f.name || '',
            host: f.host || '',
            port: (f.port === '' || f.port === null || f.port === undefined) ? '' : String(f.port),
            username: f.username || '',
            password: f.password || '',
            authType: f.authType || 'password',
            privateKeyPath: f.privateKeyPath || '',
            jumpServerId: f.jumpServerId || '',
            connectionOptions: f.connectionOptions || {},
            passphrase: f.passphrase || '',
        });
        setCredentialError('');
        setPasswordFocused(false);
        setClearPasswordStaged(Boolean(draft.clearPasswordStaged));
        setClearPassphraseStaged(Boolean(draft.clearPassphraseStaged));
        setProxyPasswordDraft(draft.proxyPasswordDraft || '');
        setClearProxyPasswordStaged(Boolean(draft.clearProxyPasswordStaged));
        setSaveError('');
        setDirty(true);
    };

    const buildDraftSnapshot = () => ({
        form: { ...form, connectionOptions: form.connectionOptions || {} },
        clearPasswordStaged,
        clearPassphraseStaged,
        proxyPasswordDraft,
        clearProxyPasswordStaged,
    });

    useEffect(() => {
        const id = activeDraftIdRef.current;
        if (!id) return;
        const stillExists = useServerStore.getState().servers.some((s) => s.id === id);
        if (!stillExists) return;
        if (dirty) {
            setServerDraft(id, buildDraftSnapshot());
        } else {
            clearServerDraft(id);
        }
    }, [server?.id, form, dirty, clearPasswordStaged, clearPassphraseStaged, proxyPasswordDraft, clearProxyPasswordStaged, setServerDraft, clearServerDraft]);

    useEffect(() => {
        if (!server) {
            activeDraftIdRef.current = null;
            return;
        }
        const previousId = activeDraftIdRef.current;
        const previousStillExists = previousId && useServerStore.getState().servers.some((s) => s.id === previousId);
        if (previousId && previousId !== server.id && dirty && previousStillExists) {
            // 兜底保存上一站点草稿（正常已由上方 effect 实时写入）。
            setServerDraft(previousId, buildDraftSnapshot());
        }
        activeDraftIdRef.current = server.id;
        const storedDraft = useServerStore.getState().drafts?.[server.id];
        if (storedDraft?.form) {
            restoreFormFromDraft(storedDraft);
        } else {
            resetFormFromServer(server);
        }
        // Only restore/reset when switching servers. Saved updates are applied
        // explicitly by handleSave/resetFormFromServer, so edits stay a draft.
    }, [server?.id]);

    const markDirty = () => {
        setDirty(true);
        setSaveError('');
        setCredentialError('');
    };

    const handleChange = (field, value) => {
        setForm((prev) => ({ ...prev, [field]: value }));
        if (!server) return;
        if (field === 'password') {
            if (value) setClearPasswordStaged(false);
        } else if (field === 'passphrase') {
            if (value) setClearPassphraseStaged(false);
        }
        markDirty();
    };

    const handleClearPassword = () => {
        if (!server) return;
        if (clearPasswordStaged) {
            setClearPasswordStaged(false);
        } else {
            setClearPasswordStaged(true);
            setForm((prev) => ({ ...prev, password: '' }));
        }
        markDirty();
    };

    const handleClearPassphrase = () => {
        if (!server) return;
        if (clearPassphraseStaged) {
            setClearPassphraseStaged(false);
        } else {
            setClearPassphraseStaged(true);
            setForm((prev) => ({ ...prev, passphrase: '' }));
        }
        markDirty();
    };

    const updateConnectionOptions = (updater) => {
        if (!server) return;
        const current = form.connectionOptions || {};
        const next = typeof updater === 'function' ? updater(current) : updater;
        setForm((prev) => ({ ...prev, connectionOptions: next }));
        markDirty();
    };

    const handleSaveAdvanced = async ({ connectionOptions, proxyPassword, clearProxyPassword, jumpServerId: nextJumpServerId }) => {
        if (!server) return { success: false, error: '' };
        const proxy = connectionOptions?.proxy || {};
        const nextPassword = proxyPassword || '';
        const nextClear = Boolean(clearProxyPassword && !nextPassword);
        setForm((prev) => ({
            ...prev,
            jumpServerId: typeof nextJumpServerId === 'string' ? nextJumpServerId : prev.jumpServerId,
            connectionOptions: { ...connectionOptions, proxy: { ...proxy, password: '' } },
        }));
        if (nextPassword) {
            setProxyPasswordDraft(nextPassword);
            setClearProxyPasswordStaged(false);
        } else if (nextClear) {
            setProxyPasswordDraft('');
            setClearProxyPasswordStaged(true);
        } else if (clearProxyPasswordStaged) {
            // The modal was opened with a pending clear and the user toggled it
            // off again; keep the saved password instead of clearing it.
            setClearProxyPasswordStaged(false);
        }
        markDirty();
        return { success: true };
    };

    const handleSave = async () => {
        if (!server || saving) return false;
        if (form.port !== '' && form.port !== null && form.port !== undefined) {
            const parsedPort = Number(form.port);
            if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
                setSaveError(t('serverEditor.invalidPort'));
                return false;
            }
        }
        setSaving(true);
        setSaveError('');
        try {
            const options = form.connectionOptions || {};
            const proxy = options.proxy || {};
            const optionsForSave = {
                ...options,
                proxy: { ...proxy, password: proxyPasswordDraft || '' },
            };
            const updates = {
                name: form.name,
                host: form.host,
                port: form.port === '' ? '' : Number(form.port),
                username: form.username,
                authType: form.authType,
                privateKeyPath: form.privateKeyPath,
                jumpServerId: form.jumpServerId || '',
                connectionOptions: optionsForSave,
            };
            if (form.password) updates.password = form.password;
            else if (clearPasswordStaged) updates.clearPassword = true;
            if (form.passphrase) updates.passphrase = form.passphrase;
            else if (clearPassphraseStaged) updates.clearPassphrase = true;
            if (clearProxyPasswordStaged && !proxyPasswordDraft) updates.clearProxyPassword = true;

            const ok = await updateServer(server.id, updates);
            if (!ok) {
                setSaveError(t('serverEditor.saveFailed'));
                return false;
            }
            const publicOptions = {
                ...options,
                proxy: { ...proxy, password: '' },
            };
            setForm((prev) => ({
                ...prev,
                password: '',
                passphrase: '',
                connectionOptions: publicOptions,
            }));
            setClearPasswordStaged(false);
            setClearPassphraseStaged(false);
            setProxyPasswordDraft('');
            setClearProxyPasswordStaged(false);
            setCredentialError('');
            setDirty(false);
            setSaveError('');
            clearServerDraft(server.id);
            return true;
        } catch (err) {
            setSaveError(err?.message || t('serverEditor.saveFailed'));
            return false;
        } finally {
            setSaving(false);
        }
    };

    const handleDiscard = () => {
        if (!server || saving) return;
        clearServerDraft(server.id);
        resetFormFromServer(server);
    };

    const handleConnectClick = async () => {
        if (isConnecting || saving || !server) return;
        if (dirty) {
            const saved = await handleSave();
            if (!saved) return;
        }
        onConnect({
            ...server,
            host: form.host,
            port: form.port === ''
                ? ''
                : (Number(form.port) || server.port || 22),
            username: form.username,
            authType: form.authType,
            privateKeyPath: form.privateKeyPath,
            jumpServerId: form.jumpServerId || '',
            connectionOptions: form.connectionOptions || {},
            password: form.password || undefined,
            passphrase: form.passphrase || undefined,
        });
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
        return form.authType === 'password';
    };

    const requiresPrivateKey = () => {
        return form.authType === 'key' || form.authType === 'key+password';
    };

    const requiresPassphrase = () => {
        return form.authType === 'key+password';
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
    const advancedSummary = (() => {
        const opts = form.connectionOptions || {};
        const parts = [];
        if (form.jumpServerId) {
            const jump = servers.find((item) => item.id === form.jumpServerId);
            parts.push(t('connection.summaryJumpHost', { name: jump?.name || jump?.host || t('serverEditor.jumpChainMissing') }));
        }
        if (!form.jumpServerId && opts.proxy?.type && opts.proxy.type !== 'none') {
            parts.push(t('connection.summaryProxy', { type: opts.proxy.type }));
        }
        if (opts.knownHosts?.policy && opts.knownHosts.policy !== 'off') {
            parts.push(t('connection.summaryKnownHosts', { policy: opts.knownHosts.policy }));
        }
        if (opts.forwarding?.agent) parts.push(t('connection.summaryAgentForward'));
        if (opts.forwarding?.x11) parts.push(t('connection.summaryX11'));
        if (opts.forwarding?.zmodem) parts.push(t('connection.summaryZmodem'));
        if (Array.isArray(opts.portForwards) && opts.portForwards.length > 0) {
            parts.push(t('connection.summaryPortForwards', { count: opts.portForwards.length }));
        }
        if (opts.loginScript?.enabled && opts.loginScript.steps?.length > 0) {
            parts.push(t('connection.summaryLoginScript', { count: opts.loginScript.steps.length }));
        }
        return parts.join(' · ');
    })();

    const connectDisabled =
        !form.host ||
        !form.username ||
        (requiresPassword() && !form.password && (!server.hasPassword || clearPasswordStaged)) ||
        (requiresPrivateKey() && !form.privateKeyPath) ||
        (requiresPassphrase() && !form.passphrase
            && (!server.hasPassphrase || clearPassphraseStaged)
            && (!server.hasPassword || clearPasswordStaged)) ||
        saving ||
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
                {dirty && (
                    <span className="text-xs text-amber-300 bg-amber-500/10 px-2.5 py-1 rounded-full border border-amber-500/30">
                        {t('serverEditor.unsaved')}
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
                                        placeholder={t('serverEditor.portPlaceholder')}
                                    />
                                </div>
                            </div>
                        </div>

                        <div>
                            <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.authType')}</label>
                            <div className="flex flex-col gap-1">
                                <label className="flex items-center gap-2.5 text-sm text-gray-300 cursor-pointer hover:bg-[#252526] px-1.5 py-0.5 rounded leading-5">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'password'}
                                        onChange={() => handleChange('authType', 'password')}
                                        className="accent-blue-500"
                                    />
                                    <span className="whitespace-nowrap">{t('serverEditor.password')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.passwordDesc')}</span>
                                </label>
                                <label className="flex items-center gap-2.5 text-sm text-gray-300 cursor-pointer hover:bg-[#252526] px-1.5 py-0.5 rounded leading-5">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key'}
                                        onChange={() => handleChange('authType', 'key')}
                                        className="accent-blue-500"
                                    />
                                    <span className="whitespace-nowrap">{t('serverEditor.key')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.keyDesc')}</span>
                                </label>
                                <label className="flex items-center gap-2.5 text-sm text-gray-300 cursor-pointer hover:bg-[#252526] px-1.5 py-0.5 rounded leading-5">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'key+password'}
                                        onChange={() => handleChange('authType', 'key+password')}
                                        className="accent-blue-500"
                                    />
                                    <span className="whitespace-nowrap">{t('serverEditor.keyPassword')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.keyPasswordDesc')}</span>
                                </label>
                                <label className="flex items-center gap-2.5 text-sm text-gray-300 cursor-pointer hover:bg-[#252526] px-1.5 py-0.5 rounded leading-5">
                                    <input
                                        type="radio"
                                        checked={form.authType === 'agent'}
                                        onChange={() => handleChange('authType', 'agent')}
                                        className="accent-blue-500"
                                    />
                                    <span className="whitespace-nowrap">{t('serverEditor.agent')}</span>
                                    <span className="text-xs text-gray-500">{t('serverEditor.agentDesc')}</span>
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

                        {form.authType === 'password' && (
                            <div className="group">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <label className="block text-sm text-gray-400">
                                        {t('serverEditor.password')}
                                    </label>
                                    {(server.hasPassword || clearPasswordStaged) && (
                                        <button
                                            type="button"
                                            onClick={handleClearPassword}
                                            className="text-[11px] text-gray-300 hover:text-red-400 hover:bg-red-500/10 group-focus-within:text-red-300 group-focus-within:bg-red-500/10 rounded px-1.5 py-0.5 -mr-1 transition-colors flex-shrink-0"
                                        >
                                            {clearPasswordStaged ? t('serverEditor.pendingClear') : t('serverCredentials.clearPassword')}
                                        </button>
                                    )}
                                </div>
                                <input
                                    type="password"
                                    value={form.password}
                                    onChange={(e) => handleChange('password', e.target.value)}
                                    onFocus={() => setPasswordFocused(true)}
                                    onBlur={() => setPasswordFocused(false)}
                                    className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                    placeholder={server.hasPassword && !clearPasswordStaged && !passwordFocused ? '••••••••' : ''}
                                />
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
                                <p className="mt-1 text-[11px] text-gray-500">{t('serverEditor.keyFormatHint')}</p>
                            </div>
                        )}

                        {requiresPrivateKey() && (
                            <div className="group">
                                <div className="flex items-center justify-between gap-2 mb-1">
                                    <label className="block text-sm text-gray-400">
                                        {form.authType === 'key+password' ? t('serverEditor.passwordField') : t('serverEditor.passphraseOptional')}
                                    </label>
                                    <div className="flex items-center justify-end gap-2 flex-wrap">
                                        {(server.hasPassphrase || clearPassphraseStaged) && (
                                            <button
                                                type="button"
                                                onClick={handleClearPassphrase}
                                                className="text-[11px] text-gray-300 hover:text-red-400 hover:bg-red-500/10 group-focus-within:text-red-300 group-focus-within:bg-red-500/10 rounded px-1.5 py-0.5 -mr-1 transition-colors flex-shrink-0"
                                            >
                                                {clearPassphraseStaged ? t('serverEditor.pendingClear') : t('serverEditor.clearPassphrase')}
                                            </button>
                                        )}
                                        {form.authType === 'key+password' && (server.hasPassword || clearPasswordStaged) && (
                                            <button
                                                type="button"
                                                onClick={handleClearPassword}
                                                className="text-[11px] text-gray-300 hover:text-red-400 hover:bg-red-500/10 group-focus-within:text-red-300 group-focus-within:bg-red-500/10 rounded px-1.5 py-0.5 -mr-1 transition-colors flex-shrink-0"
                                            >
                                                {clearPasswordStaged ? t('serverEditor.pendingClear') : t('serverCredentials.clearPassword')}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <input
                                    type="password"
                                    value={form.passphrase}
                                    onChange={(e) => handleChange('passphrase', e.target.value)}
                                    className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                    placeholder={form.authType === 'key+password'
                                        ? t('serverEditor.passphrasePlaceholder')
                                        : t('serverEditor.passphraseOptionalPlaceholder')}
                                    autoComplete="new-password"
                                />
                                {credentialError && (
                                    <p className="mt-1 text-[11px] text-red-400">{credentialError}</p>
                                )}
                            </div>
                        )}

                        {form.authType === 'agent' && (
                            <div>
                                <label className="block text-sm text-gray-400 mb-1">{t('serverEditor.agentType')}</label>
                                <select
                                    value={form.connectionOptions?.agent?.type || 'openSSH'}
                                    onChange={(e) => updateConnectionOptions((prev) => ({
                                        ...prev,
                                        agent: { ...(prev.agent || {}), type: e.target.value },
                                    }))}
                                    className="w-full px-3 py-2 bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                                >
                                    <option value="openSSH">{t('serverEditor.agentOpenSSH')}</option>
                                    <option value="pageant">{t('serverEditor.agentPageant')}</option>
                                </select>
                                <p className="mt-1 text-[11px] text-gray-500">{t('serverEditor.agentTypeHint')}</p>
                            </div>
                        )}

                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setShowAdvanced(true)}
                                className="px-3 py-1.5 text-xs bg-[#2d2d30] hover:bg-[#3d3d40] text-gray-300 border border-[#3d3d3d] rounded transition-colors flex-shrink-0"
                            >
                                {t('connection.advancedButton')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowImport(true)}
                                className="px-3 py-1.5 text-xs bg-[#2d2d30] hover:bg-[#3d3d40] text-gray-300 border border-[#3d3d3d] rounded transition-colors flex-shrink-0"
                            >
                                {t('connection.importButton')}
                            </button>
                            <button
                                type="button"
                                onClick={() => setShowXshellImport(true)}
                                className="px-3 py-1.5 text-xs bg-[#2d2d30] hover:bg-[#3d3d40] text-gray-300 border border-[#3d3d3d] rounded transition-colors flex-shrink-0"
                            >
                                {t('connection.xshImportButton')}
                            </button>
                            <span className="text-[11px] text-gray-500 truncate basis-full">
                                {advancedSummary || t('connection.summaryNone')}
                            </span>
                        </div>

                        <div className="flex flex-wrap gap-2 pt-4 border-t border-[#2d2d2d]">
                            <button
                                onClick={handleConnectClick}
                                disabled={connectDisabled}
                                className={`px-6 py-2 rounded transition-colors ${
                                    connectDisabled
                                        ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                                        : 'bg-blue-600 hover:bg-blue-700 text-white'
                                }`}
                            >
                                {isConnecting
                                    ? t('serverEditor.connecting')
                                    : (dirty ? t('serverEditor.saveAndConnect') : t('serverEditor.connect'))}
                            </button>
                            <button
                                type="button"
                                onClick={handleSave}
                                disabled={!dirty || saving}
                                className="px-4 py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                                {saving ? t('serverEditor.saving') : t('serverEditor.save')}
                            </button>
                            {dirty && (
                                <button
                                    type="button"
                                    onClick={handleDiscard}
                                    disabled={saving}
                                    className="px-4 py-2 bg-transparent border border-[#3d3d3d] hover:bg-[#2d2d30] text-gray-400 hover:text-gray-200 rounded transition-colors disabled:opacity-40"
                                >
                                    {t('serverEditor.discard')}
                                </button>
                            )}
                            {isConnected && onDisconnect && (
                                <button
                                    onClick={onDisconnect}
                                    className="px-6 py-2 bg-red-600 hover:bg-red-700 text-white rounded transition-colors"
                                >
                                    {t('serverEditor.disconnect')}
                                </button>
                            )}
                        </div>
                        {saveError && (
                            <p className="text-[11px] text-red-400">{saveError}</p>
                        )}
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

            <ConnectionAdvancedModal
                open={showAdvanced}
                options={form.connectionOptions || {}}
                hasProxyPassword={Boolean(server.hasProxyPassword) || Boolean(proxyPasswordDraft)}
                proxyPasswordPendingClear={clearProxyPasswordStaged}
                serverName={form.name || server.name || `${form.username || ''}@${form.host || ''}`}
                authType={form.authType}
                connected={isConnected}
                servers={servers}
                serverId={server.id}
                jumpServerId={form.jumpServerId || ''}
                onClose={() => setShowAdvanced(false)}
                onSave={handleSaveAdvanced}
            />

            <SshConfigImportModal
                open={showImport}
                onClose={() => setShowImport(false)}
            />

            <XshellImportModal
                open={showXshellImport}
                onClose={() => setShowXshellImport(false)}
            />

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
