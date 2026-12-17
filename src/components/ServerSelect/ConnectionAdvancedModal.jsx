import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

const INPUT_CLASS = 'w-full px-2.5 py-1.5 text-[13px] bg-[#252526] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500';
const LABEL_CLASS = 'block text-[11px] text-gray-400 mb-1';

function newForwardId() {
    return `pf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeForwardRule(rule) {
    const source = rule && typeof rule === 'object' ? rule : {};
    const type = ['local', 'remote', 'dynamic'].includes(source.type) ? source.type : 'local';
    return {
        id: typeof source.id === 'string' && source.id ? source.id : newForwardId(),
        type,
        localHost: typeof source.localHost === 'string' && source.localHost ? source.localHost : '127.0.0.1',
        localPort: source.localPort || '',
        remoteHost: type === 'dynamic' ? '' : (typeof source.remoteHost === 'string' && source.remoteHost ? source.remoteHost : '127.0.0.1'),
        remotePort: type === 'dynamic' ? '' : (source.remotePort || ''),
        autoStart: Boolean(source.autoStart),
    };
}

function newLoginStep() {
    return {
        name: '',
        expect: '',
        send: '',
        isRegex: false,
        caseSensitive: false,
        appendEnter: true,
        timeoutMs: 15000,
    };
}

function normalizeLoginStep(step) {
    const source = step && typeof step === 'object' ? step : {};
    return {
        name: typeof source.name === 'string' ? source.name : '',
        expect: typeof source.expect === 'string' ? source.expect : '',
        send: typeof source.send === 'string' ? source.send : '',
        isRegex: Boolean(source.isRegex),
        caseSensitive: Boolean(source.caseSensitive),
        appendEnter: source.appendEnter !== false,
        timeoutMs: source.timeoutMs ?? 15000,
    };
}

function buildDraft(options) {
    const source = options && typeof options === 'object' ? options : {};
    return {
        ...source,
        agent: { type: source.agent?.type || 'openSSH' },
        proxy: {
            type: source.proxy?.type || 'none',
            host: source.proxy?.host || '',
            port: source.proxy?.port || '',
            username: source.proxy?.username || '',
            command: source.proxy?.command || '',
        },
        knownHosts: {
            policy: source.knownHosts?.policy || 'off',
            file: source.knownHosts?.file || '',
        },
        forwarding: {
            agent: Boolean(source.forwarding?.agent),
            x11: Boolean(source.forwarding?.x11),
            x11Display: source.forwarding?.x11Display || 'localhost:0',
            zmodem: Boolean(source.forwarding?.zmodem),
        },
        portForwards: Array.isArray(source.portForwards)
            ? source.portForwards.map(normalizeForwardRule)
            : [],
        loginScript: {
            enabled: Boolean(source.loginScript?.enabled),
            steps: Array.isArray(source.loginScript?.steps)
                ? source.loginScript.steps.map(normalizeLoginStep)
                : [],
        },
    };
}

function ConnectionAdvancedModal({
    open,
    options,
    hasProxyPassword = false,
    proxyPasswordPendingClear = false,
    serverName = '',
    authType = 'password',
    connected = false,
    servers = [],
    serverId = null,
    jumpServerId: initialJumpServerId = '',
    onClose,
    onSave,
}) {
    const { t } = useTranslation();
    const [draft, setDraft] = useState(() => buildDraft(options));
    const [jumpServerId, setJumpServerId] = useState(initialJumpServerId || '');
    const [proxyPassword, setProxyPassword] = useState('');
    const [clearProxyPassword, setClearProxyPassword] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [activeForwards, setActiveForwards] = useState([]);
    const [forwardBusyId, setForwardBusyId] = useState('');
    const [forwardError, setForwardError] = useState('');

    useEffect(() => {
        if (!open) return;
        setDraft(buildDraft(options));
        setJumpServerId(initialJumpServerId || '');
        setProxyPassword('');
        setClearProxyPassword(Boolean(proxyPasswordPendingClear));
        setSaving(false);
        setError('');
        setForwardError('');
        setForwardBusyId('');
        setActiveForwards([]);
    }, [open, options, proxyPasswordPendingClear, initialJumpServerId]);

    const refreshActiveForwards = async () => {
        try {
            const result = await window.electronAPI?.sshForwardList?.();
            if (result?.success && Array.isArray(result.forwards)) setActiveForwards(result.forwards);
        } catch (_) {}
    };

    useEffect(() => {
        if (!open) return undefined;
        refreshActiveForwards();
        return undefined;
    }, [open, connected]);

    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (!saving) onClose?.();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [open, saving, onClose]);

    const proxyType = draft.proxy?.type || 'none';
    const policy = draft.knownHosts?.policy || 'off';
    const agentType = draft.agent?.type || 'openSSH';
    const showAgentType = authType === 'agent' || draft.forwarding?.agent;
    const selectedJumpServer = jumpServerId
        ? (servers.find((item) => item.id === jumpServerId) || null)
        : null;
    const jumpChainPreview = useMemo(() => {
        if (!jumpServerId) return [];
        const chain = [];
        const visited = new Set([serverId].filter(Boolean));
        let nextId = jumpServerId;
        let guard = 0;
        while (nextId && guard < 9) {
            guard += 1;
            if (visited.has(nextId)) {
                chain.push({ name: t('serverEditor.jumpChainCycle') });
                break;
            }
            visited.add(nextId);
            const item = servers.find((srv) => srv.id === nextId);
            if (!item) {
                chain.push({ name: t('serverEditor.jumpChainMissing') });
                break;
            }
            chain.push(item);
            nextId = item.jumpServerId || '';
        }
        return chain;
    }, [jumpServerId, servers, serverId, t]);
    const jumpChainOrder = jumpChainPreview.length
        ? [
            ...[...jumpChainPreview].reverse().map((item) => item.name || item.host || '?'),
            serverName || t('serverEditor.jumpChainTarget'),
        ].join(' → ')
        : '';
    const proxyDisabled = Boolean(jumpServerId);
    const outermostJump = jumpChainPreview.length > 0 && jumpChainPreview.every((item) => item.id)
        ? jumpChainPreview[jumpChainPreview.length - 1]
        : null;
    const proxyViaJumpText = proxyDisabled
        ? (outermostJump
            ? t('connection.proxyViaJumpHint', { name: outermostJump.name || outermostJump.host || '' })
            : t('connection.proxyViaJumpHintGeneric'))
        : '';
    const summary = useMemo(() => {
        const parts = [];
        if (selectedJumpServer) {
            parts.push(t('connection.summaryJumpHost', { name: selectedJumpServer.name || selectedJumpServer.host || '' }));
        }
        if (!proxyDisabled && proxyType !== 'none') parts.push(t('connection.summaryProxy', { type: proxyType }));
        if (policy !== 'off') parts.push(t('connection.summaryKnownHosts', { policy }));
        if (draft.forwarding?.agent) parts.push(t('connection.summaryAgentForward'));
        if (draft.forwarding?.x11) parts.push(t('connection.summaryX11'));
        if (draft.forwarding?.zmodem) parts.push(t('connection.summaryZmodem'));
        if (Array.isArray(draft.portForwards) && draft.portForwards.length > 0) {
            parts.push(t('connection.summaryPortForwards', { count: draft.portForwards.length }));
        }
        if (draft.loginScript?.enabled && Array.isArray(draft.loginScript.steps) && draft.loginScript.steps.length > 0) {
            parts.push(t('connection.summaryLoginScript', { count: draft.loginScript.steps.length }));
        }
        return parts.join(' · ');
    }, [proxyType, policy, draft.forwarding?.agent, draft.forwarding?.x11, draft.forwarding?.zmodem, draft.portForwards?.length, draft.loginScript?.enabled, draft.loginScript?.steps?.length, jumpServerId, proxyDisabled, selectedJumpServer?.name, selectedJumpServer?.host, t]);

    if (!open) return null;

    const patchProxy = (patch) => setDraft((prev) => ({ ...prev, proxy: { ...prev.proxy, ...patch } }));
    const patchKnownHosts = (patch) => setDraft((prev) => ({ ...prev, knownHosts: { ...prev.knownHosts, ...patch } }));
    const patchForwarding = (patch) => setDraft((prev) => ({ ...prev, forwarding: { ...prev.forwarding, ...patch } }));
    const patchPortForward = (id, patch) => setDraft((prev) => ({
        ...prev,
        portForwards: (prev.portForwards || []).map((rule) => (
            rule.id === id ? { ...rule, ...patch } : rule
        )),
    }));
    const addPortForward = () => {
        setForwardError('');
        setDraft((prev) => ({
            ...prev,
            portForwards: [...(prev.portForwards || []), normalizeForwardRule({})],
        }));
    };
    const isForwardActive = (id) => activeForwards.some((item) => item.id === id);

    const startPortForward = async (rule) => {
        if (!connected) {
            setForwardError(t('connection.portForwardNotConnected'));
            return;
        }
        const localPort = Number(rule.localPort);
        const remotePort = Number(rule.remotePort);
        if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535
            || (rule.type !== 'dynamic' && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535))) {
            setForwardError(t('connection.portForwardInvalid'));
            return;
        }
        setForwardBusyId(rule.id);
        setForwardError('');
        try {
            const result = await window.electronAPI?.sshForwardStart?.({
                id: rule.id,
                type: rule.type,
                localHost: rule.localHost || '127.0.0.1',
                localPort,
                remoteHost: rule.type === 'dynamic' ? '' : (rule.remoteHost || '127.0.0.1'),
                remotePort: rule.type === 'dynamic' ? 0 : remotePort,
                autoStart: Boolean(rule.autoStart),
            });
            if (!result?.success) {
                setForwardError(result?.error || t('connection.portForwardStartFailed'));
                return;
            }
            await refreshActiveForwards();
        } catch (err) {
            setForwardError(err?.message || t('connection.portForwardStartFailed'));
        } finally {
            setForwardBusyId('');
        }
    };

    const stopPortForward = async (id) => {
        setForwardBusyId(id);
        setForwardError('');
        try {
            const result = await window.electronAPI?.sshForwardStop?.(id);
            if (!result?.success) {
                setForwardError(result?.error || t('connection.portForwardStopFailed'));
                return;
            }
            await refreshActiveForwards();
        } catch (err) {
            setForwardError(err?.message || t('connection.portForwardStopFailed'));
        } finally {
            setForwardBusyId('');
        }
    };

    const removePortForward = async (id) => {
        setDraft((prev) => ({
            ...prev,
            portForwards: (prev.portForwards || []).filter((rule) => rule.id !== id),
        }));
        if (isForwardActive(id)) {
            try { await window.electronAPI?.sshForwardStop?.(id); } catch (_) {}
            await refreshActiveForwards();
        }
    };

    const patchLoginScript = (patch) => setDraft((prev) => ({
        ...prev,
        loginScript: {
            ...(prev.loginScript || { enabled: false, steps: [] }),
            ...patch,
        },
    }));
    const patchLoginStep = (index, patch) => setDraft((prev) => ({
        ...prev,
        loginScript: {
            ...(prev.loginScript || { enabled: false, steps: [] }),
            steps: (prev.loginScript?.steps || []).map((step, i) => (
                i === index ? { ...step, ...patch } : step
            )),
        },
    }));
    const addLoginStep = () => setDraft((prev) => ({
        ...prev,
        loginScript: {
            ...(prev.loginScript || { enabled: false, steps: [] }),
            enabled: true,
            steps: [...(prev.loginScript?.steps || []), newLoginStep()],
        },
    }));
    const removeLoginStep = (index) => setDraft((prev) => ({
        ...prev,
        loginScript: {
            ...(prev.loginScript || { enabled: false, steps: [] }),
            steps: (prev.loginScript?.steps || []).filter((_, i) => i !== index),
        },
    }));

    const handleSave = async () => {
        if (saving) return;
        setSaving(true);
        setError('');
        try {
            const cleanedForwards = (draft.portForwards || []).filter((rule) => {
                const localPort = Number(rule.localPort);
                const remotePort = Number(rule.remotePort);
                if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) return false;
                if (rule.type !== 'dynamic' && (!Number.isInteger(remotePort) || remotePort < 1 || remotePort > 65535)) return false;
                return true;
            });
            const cleanedLoginSteps = (draft.loginScript?.steps || [])
                .map((step) => {
                    const expect = String(step.expect ?? '');
                    const send = String(step.send ?? '');
                    if (!expect.trim() && !send) return null;
                    const rawTimeout = step.timeoutMs;
                    const timeout = (rawTimeout === '' || rawTimeout === null || rawTimeout === undefined)
                        ? 15000
                        : Number(rawTimeout);
                    return {
                        name: String(step.name ?? '').slice(0, 128),
                        expect,
                        send,
                        isRegex: Boolean(step.isRegex),
                        caseSensitive: Boolean(step.caseSensitive),
                        appendEnter: step.appendEnter !== false,
                        timeoutMs: Number.isFinite(timeout)
                            ? Math.max(1000, Math.min(300000, Math.round(timeout)))
                            : 15000,
                    };
                })
                .filter(Boolean);
            const result = await onSave?.({
                connectionOptions: {
                    ...buildDraft(draft),
                    portForwards: cleanedForwards,
                    loginScript: {
                        enabled: Boolean(draft.loginScript?.enabled),
                        steps: cleanedLoginSteps,
                    },
                },
                jumpServerId: jumpServerId || '',
                proxyPassword: proxyDisabled ? '' : proxyPassword,
                clearProxyPassword: proxyDisabled ? false : (clearProxyPassword && !proxyPassword),
            });
            if (result && result.success === false) {
                setError(result.error || t('connection.saveFailed'));
                setSaving(false);
                return;
            }
            onClose?.();
        } catch (err) {
            setError(err?.message || t('connection.saveFailed'));
            setSaving(false);
        }
    };

    return createPortal(
        <div
            className="fixed inset-0 z-[100001] bg-black/60 flex items-center justify-center p-4"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget && !saving) onClose?.();
            }}
            onContextMenu={(e) => e.preventDefault()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('connection.advancedTitle')}
                className="w-[620px] max-w-full max-h-[88vh] flex flex-col rounded-lg border border-[#3d3d3d] bg-[#252526] shadow-2xl overflow-hidden"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-5 py-3 border-b border-[#3d3d3d] flex items-center gap-3 flex-shrink-0">
                    <div className="min-w-0 flex-1">
                        <h3 className="text-[15px] font-semibold text-gray-200">{t('connection.advancedTitle')}</h3>
                        {serverName && <div className="text-[11px] text-gray-500 truncate">{serverName}</div>}
                    </div>
                    <span className="text-[11px] text-gray-500 truncate max-w-[240px]">{summary || t('connection.summaryNone')}</span>
                </div>

                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 dark-scrollbar">
                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <h4 className="text-[13px] font-medium text-gray-300 mb-2">{t('connection.jumpHostSection')}</h4>
                        <select
                            aria-label={t('serverEditor.jumpHost')}
                            value={jumpServerId || ''}
                            onChange={(e) => setJumpServerId(e.target.value)}
                            className={INPUT_CLASS}
                        >
                            <option value="">{t('serverEditor.jumpHostNone')}</option>
                            {servers
                                .filter((item) => item.id !== serverId)
                                .map((item) => (
                                    <option key={item.id} value={item.id}>
                                        {item.name} ({item.username}@{item.host})
                                    </option>
                                ))}
                        </select>
                        <p className="mt-1.5 text-[11px] text-gray-500">{t('serverEditor.jumpHostHint')}</p>
                        {jumpChainPreview.length > 0 && (
                            <p className="mt-1 text-[11px] text-blue-400/80 break-all">
                                {t('serverEditor.jumpChainOrder', { chain: jumpChainOrder })}
                            </p>
                        )}
                    </section>
                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <h4 className="text-[13px] font-medium text-gray-300 mb-2">{t('connection.proxySection')}</h4>
                        {proxyDisabled && (
                            <p className="mb-2 text-[11px] leading-4 text-amber-400/90">{proxyViaJumpText}</p>
                        )}
                        <fieldset
                            disabled={proxyDisabled}
                            className={`border-0 p-0 m-0 min-w-0 ${proxyDisabled ? 'opacity-50' : ''}`}
                        >
                        <div className="grid grid-cols-3 gap-3">
                            <div>
                                <label className={LABEL_CLASS}>{t('connection.proxyType')}</label>
                                <select
                                    value={proxyType}
                                    onChange={(e) => patchProxy({ type: e.target.value })}
                                    className={INPUT_CLASS}
                                >
                                    <option value="none">{t('connection.proxyNone')}</option>
                                    <option value="http">{t('connection.proxyHttp')}</option>
                                    <option value="socks4">{t('connection.proxySocks4')}</option>
                                    <option value="socks5">{t('connection.proxySocks5')}</option>
                                    <option value="command">{t('connection.proxyCommand')}</option>
                                </select>
                            </div>
                            {(proxyType === 'http' || proxyType === 'socks4' || proxyType === 'socks5') && (
                                <>
                                    <div className="col-span-1">
                                        <label className={LABEL_CLASS}>{t('connection.proxyHost')}</label>
                                        <input
                                            type="text"
                                            value={draft.proxy?.host || ''}
                                            onChange={(e) => patchProxy({ host: e.target.value })}
                                            className={INPUT_CLASS}
                                            placeholder="127.0.0.1"
                                            spellCheck={false}
                                        />
                                    </div>
                                    <div>
                                        <label className={LABEL_CLASS}>{t('connection.proxyPort')}</label>
                                        <input
                                            type="number"
                                            value={draft.proxy?.port || ''}
                                            onChange={(e) => patchProxy({ port: e.target.value })}
                                            className={INPUT_CLASS}
                                            placeholder="8080"
                                        />
                                    </div>
                                    <div>
                                        <label className={LABEL_CLASS}>{t('connection.proxyUsername')}</label>
                                        <input
                                            type="text"
                                            value={draft.proxy?.username || ''}
                                            onChange={(e) => patchProxy({ username: e.target.value })}
                                            className={INPUT_CLASS}
                                            autoComplete="off"
                                            spellCheck={false}
                                        />
                                    </div>
                                    <div>
                                        <label className={LABEL_CLASS}>{t('connection.proxyPassword')}</label>
                                        <input
                                            type="password"
                                            value={proxyPassword}
                                            onChange={(e) => {
                                                setProxyPassword(e.target.value);
                                                if (e.target.value) setClearProxyPassword(false);
                                            }}
                                            className={INPUT_CLASS}
                                            placeholder={hasProxyPassword && !clearProxyPassword ? t('connection.proxySavedHint') : t('connection.proxyPasswordPlaceholder')}
                                            autoComplete="new-password"
                                        />
                                    </div>
                                    <div className="flex items-end">
                                        {hasProxyPassword && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setClearProxyPassword((v) => !v);
                                                    if (!clearProxyPassword) setProxyPassword('');
                                                }}
                                                className={`px-2.5 py-2 text-xs rounded border transition-colors ${
                                                    clearProxyPassword
                                                        ? 'bg-red-500/15 border-red-500/40 text-red-300'
                                                        : 'bg-[#3d3d3d] border-[#4a4a4a] text-gray-300 hover:bg-[#4a4a4a]'
                                                }`}
                                                aria-pressed={clearProxyPassword}
                                            >
                                                {t('connection.clearProxyPassword')}
                                            </button>
                                        )}
                                    </div>
                                </>
                            )}
                            {proxyType === 'command' && (
                                <div className="col-span-2">
                                    <label className={LABEL_CLASS}>{t('connection.proxyCommand')}</label>
                                    <input
                                        type="text"
                                        value={draft.proxy?.command || ''}
                                        onChange={(e) => patchProxy({ command: e.target.value })}
                                        className={INPUT_CLASS}
                                        placeholder={t('connection.proxyCommandPlaceholder')}
                                        spellCheck={false}
                                    />
                                </div>
                            )}
                        </div>
                        <p className="mt-2 text-[11px] text-gray-500">{t('connection.proxyHint')}</p>
                        </fieldset>
                    </section>

                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <h4 className="text-[13px] font-medium text-gray-300 mb-2">{t('connection.knownHostsSection')}</h4>
                        <div className="grid grid-cols-3 gap-3">
                            <div>
                                <label className={LABEL_CLASS}>{t('connection.knownHostsPolicy')}</label>
                                <select
                                    value={policy}
                                    onChange={(e) => patchKnownHosts({ policy: e.target.value })}
                                    className={INPUT_CLASS}
                                >
                                    <option value="off">{t('connection.knownHostsOff')}</option>
                                    <option value="accept-new">{t('connection.knownHostsAcceptNew')}</option>
                                    <option value="strict">{t('connection.knownHostsStrict')}</option>
                                </select>
                            </div>
                            <div className="col-span-2">
                                <label className={LABEL_CLASS}>{t('connection.knownHostsFile')}</label>
                                <input
                                    type="text"
                                    value={draft.knownHosts?.file || ''}
                                    onChange={(e) => patchKnownHosts({ file: e.target.value })}
                                    className={INPUT_CLASS}
                                    placeholder={t('connection.knownHostsFilePlaceholder')}
                                    spellCheck={false}
                                />
                            </div>
                        </div>
                        <p className="mt-2 text-[11px] text-gray-500">{t('connection.knownHostsHint')}</p>
                    </section>

                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <h4 className="text-[13px] font-medium text-gray-300 mb-2">{t('connection.forwardingSection')}</h4>
                        <div className="grid grid-cols-2 gap-3 items-end">
                            {showAgentType && (
                                <div>
                                    <label className={LABEL_CLASS}>{t('serverEditor.agentType')}</label>
                                    <select
                                        value={agentType}
                                        onChange={(e) => setDraft((prev) => ({ ...prev, agent: { ...prev.agent, type: e.target.value } }))}
                                        className={INPUT_CLASS}
                                    >
                                        <option value="openSSH">{t('serverEditor.agentOpenSSH')}</option>
                                        <option value="pageant">{t('serverEditor.agentPageant')}</option>
                                    </select>
                                </div>
                            )}
                            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={Boolean(draft.forwarding?.agent)}
                                    onChange={(e) => patchForwarding({ agent: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                {t('connection.agentForwarding')}
                            </label>
                            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={Boolean(draft.forwarding?.x11)}
                                    onChange={(e) => patchForwarding({ x11: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                {t('connection.x11Forwarding')}
                            </label>
                            <label className="flex items-center gap-2 text-xs text-gray-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={Boolean(draft.forwarding?.zmodem)}
                                    onChange={(e) => patchForwarding({ zmodem: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                {t('connection.zmodemForwarding')}
                            </label>
                        </div>
                        {draft.forwarding?.x11 && (
                            <div className="mt-3 grid grid-cols-2 gap-3 items-start">
                                <div>
                                    <label className={LABEL_CLASS}>{t('connection.x11Display')}</label>
                                    <input
                                        type="text"
                                        value={draft.forwarding?.x11Display || 'localhost:0'}
                                        onChange={(e) => patchForwarding({ x11Display: e.target.value })}
                                        className={INPUT_CLASS}
                                        placeholder="localhost:0"
                                        spellCheck={false}
                                    />
                                </div>
                                <p className="text-[11px] text-gray-500 leading-4">{t('connection.x11Hint')}</p>
                            </div>
                        )}
                        {draft.forwarding?.zmodem && (
                            <p className="mt-2 text-[11px] text-gray-500 leading-4">{t('connection.zmodemHint')}</p>
                        )}
                        <p className="mt-2 text-[11px] text-gray-500">{t('connection.forwardingHint')}</p>
                    </section>

                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <h4 className="text-[13px] font-medium text-gray-300">{t('connection.portForwardSection')}</h4>
                            <button
                                type="button"
                                onClick={addPortForward}
                                className="px-2.5 py-1 text-xs bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 rounded transition-colors"
                            >
                                {t('connection.portForwardAdd')}
                            </button>
                        </div>
                        {(!Array.isArray(draft.portForwards) || draft.portForwards.length === 0) ? (
                            <p className="text-xs text-gray-500">{t('connection.portForwardEmpty')}</p>
                        ) : (
                            <div className="space-y-2">
                                {draft.portForwards.map((rule) => {
                                    const active = isForwardActive(rule.id);
                                    const busy = forwardBusyId === rule.id;
                                    const localLabel = rule.type === 'remote'
                                        ? t('connection.portForwardLocalTarget')
                                        : t('connection.portForwardLocalListen');
                                    const remoteLabel = rule.type === 'remote'
                                        ? t('connection.portForwardRemoteListen')
                                        : t('connection.portForwardRemoteTarget');
                                    return (
                                        <div key={rule.id} className="rounded border border-[#3a3a3a] bg-[#252526] p-2.5 space-y-2">
                                            <div className="flex items-center gap-2 flex-wrap">
                                                <div className="w-40 flex-shrink-0">
                                                    <select
                                                        value={rule.type}
                                                        onChange={(e) => {
                                                            const type = e.target.value;
                                                            patchPortForward(rule.id, {
                                                                type,
                                                                remoteHost: type === 'dynamic' ? '' : (rule.remoteHost || '127.0.0.1'),
                                                                remotePort: type === 'dynamic' ? '' : (rule.remotePort || ''),
                                                            });
                                                        }}
                                                        className={INPUT_CLASS}
                                                    >
                                                        <option value="local">{t('connection.portForwardTypeLocal')}</option>
                                                        <option value="remote">{t('connection.portForwardTypeRemote')}</option>
                                                        <option value="dynamic">{t('connection.portForwardTypeDynamic')}</option>
                                                    </select>
                                                </div>
                                                <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={Boolean(rule.autoStart)}
                                                        onChange={(e) => patchPortForward(rule.id, { autoStart: e.target.checked })}
                                                        className="accent-blue-500"
                                                    />
                                                    {t('connection.portForwardAutoStart')}
                                                </label>
                                                {active && (
                                                    <span className="text-[10px] text-green-400 bg-green-500/10 border border-green-500/30 rounded px-1.5 py-0.5">
                                                        {t('connection.portForwardActive')}
                                                    </span>
                                                )}
                                                <div className="ml-auto flex items-center gap-1.5">
                                                    {active ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => stopPortForward(rule.id)}
                                                            disabled={busy}
                                                            className="px-2 py-1 text-[11px] rounded bg-amber-500/15 border border-amber-500/40 text-amber-300 hover:bg-amber-500/25 disabled:opacity-50 transition-colors"
                                                        >
                                                            {t('connection.portForwardStop')}
                                                        </button>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            onClick={() => startPortForward(rule)}
                                                            disabled={busy || !connected}
                                                            title={!connected ? t('connection.portForwardNotConnected') : ''}
                                                            className="px-2 py-1 text-[11px] rounded bg-blue-500/15 border border-blue-500/40 text-blue-300 hover:bg-blue-500/25 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                                                        >
                                                            {t('connection.portForwardStart')}
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => removePortForward(rule.id)}
                                                        disabled={busy}
                                                        className="px-2 py-1 text-[11px] rounded bg-[#3d3d3d] border border-[#4a4a4a] text-gray-400 hover:text-red-300 hover:border-red-500/40 disabled:opacity-50 transition-colors"
                                                    >
                                                        {t('connection.portForwardRemove')}
                                                    </button>
                                                </div>
                                            </div>
                                            <div className="grid grid-cols-4 gap-3">
                                                <div className="col-span-2">
                                                    <label className={LABEL_CLASS}>{localLabel}</label>
                                                    <div className="flex gap-1.5">
                                                        <input
                                                            type="text"
                                                            value={rule.localHost || ''}
                                                            onChange={(e) => patchPortForward(rule.id, { localHost: e.target.value })}
                                                            className={INPUT_CLASS}
                                                            placeholder="127.0.0.1"
                                                            spellCheck={false}
                                                        />
                                                        <div className="w-24 flex-shrink-0">
                                                            <input
                                                                type="number"
                                                                value={rule.localPort ?? ''}
                                                                onChange={(e) => patchPortForward(rule.id, { localPort: e.target.value })}
                                                                className={INPUT_CLASS}
                                                                placeholder="8080"
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                                {rule.type !== 'dynamic' ? (
                                                    <div className="col-span-2">
                                                        <label className={LABEL_CLASS}>{remoteLabel}</label>
                                                        <div className="flex gap-1.5">
                                                            <input
                                                                type="text"
                                                                value={rule.remoteHost || ''}
                                                                onChange={(e) => patchPortForward(rule.id, { remoteHost: e.target.value })}
                                                                className={INPUT_CLASS}
                                                                placeholder="127.0.0.1"
                                                                spellCheck={false}
                                                            />
                                                            <div className="w-24 flex-shrink-0">
                                                                <input
                                                                    type="number"
                                                                    value={rule.remotePort ?? ''}
                                                                    onChange={(e) => patchPortForward(rule.id, { remotePort: e.target.value })}
                                                                    className={INPUT_CLASS}
                                                                    placeholder="80"
                                                                />
                                                            </div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <div className="col-span-2 flex items-end">
                                                        <p className="text-[11px] text-gray-500">{t('connection.portForwardDynamicHint')}</p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                        <p className="mt-2 text-[11px] text-gray-500">{t('connection.portForwardHint')}</p>
                        {!connected && (
                            <p className="mt-1 text-[11px] text-amber-400/80">{t('connection.portForwardNotConnected')}</p>
                        )}
                        {forwardError && (
                            <div className="mt-2 text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2">
                                {forwardError}
                            </div>
                        )}
                    </section>

                    <section className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <h4 className="text-[13px] font-medium text-gray-300">{t('connection.loginScriptSection')}</h4>
                            <label className="flex items-center gap-1.5 text-xs text-gray-300 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={Boolean(draft.loginScript?.enabled)}
                                    onChange={(e) => patchLoginScript({ enabled: e.target.checked })}
                                    className="accent-blue-500"
                                />
                                {t('connection.loginScriptEnable')}
                            </label>
                        </div>
                        <p className="text-[11px] text-gray-500">{t('connection.loginScriptHint')}</p>
                        <p className="mt-1 text-[11px] text-amber-400/80">{t('connection.loginScriptWarning')}</p>
                        {(!Array.isArray(draft.loginScript?.steps) || draft.loginScript.steps.length === 0) ? (
                            <p className="mt-2 text-xs text-gray-500">{t('connection.loginScriptEmpty')}</p>
                        ) : (
                            <div className="mt-2 space-y-2">
                                {(draft.loginScript?.steps || []).map((step, index) => (
                                    <div key={index} className="rounded border border-[#3a3a3a] bg-[#252526] p-2.5 space-y-2">
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <div className="w-36 flex-shrink-0">
                                                <input
                                                    type="text"
                                                    value={step.name || ''}
                                                    onChange={(e) => patchLoginStep(index, { name: e.target.value })}
                                                    className={INPUT_CLASS}
                                                    placeholder={t('connection.loginScriptNamePlaceholder')}
                                                    spellCheck={false}
                                                />
                                            </div>
                                            <label className="flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(step.isRegex)}
                                                    onChange={(e) => patchLoginStep(index, { isRegex: e.target.checked })}
                                                    className="accent-blue-500"
                                                />
                                                {t('connection.loginScriptRegex')}
                                            </label>
                                            <label className="flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(step.caseSensitive)}
                                                    onChange={(e) => patchLoginStep(index, { caseSensitive: e.target.checked })}
                                                    className="accent-blue-500"
                                                />
                                                {t('connection.loginScriptCaseSensitive')}
                                            </label>
                                            <label className="flex items-center gap-1.5 text-[11px] text-gray-300 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={step.appendEnter !== false}
                                                    onChange={(e) => patchLoginStep(index, { appendEnter: e.target.checked })}
                                                    className="accent-blue-500"
                                                />
                                                {t('connection.loginScriptAppendEnter')}
                                            </label>
                                            <div className="ml-auto flex items-center gap-1.5">
                                                <span className="text-[11px] text-gray-500">{t('connection.loginScriptTimeout')}</span>
                                                <div className="w-20">
                                                    <input
                                                        type="number"
                                                        min="1000"
                                                        max="300000"
                                                        step="1000"
                                                        value={step.timeoutMs ?? 15000}
                                                        onChange={(e) => patchLoginStep(index, { timeoutMs: e.target.value })}
                                                        className={INPUT_CLASS}
                                                    />
                                                </div>
                                                <span className="text-[11px] text-gray-500">ms</span>
                                                <button
                                                    type="button"
                                                    onClick={() => removeLoginStep(index)}
                                                    className="px-2 py-1 text-[11px] rounded bg-[#3d3d3d] border border-[#4a4a4a] text-gray-400 hover:text-red-300 hover:border-red-500/40 transition-colors"
                                                >
                                                    {t('connection.loginScriptRemove')}
                                                </button>
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-2 gap-2">
                                            <div>
                                                <label className={LABEL_CLASS}>{t('connection.loginScriptExpect')}</label>
                                                <input
                                                    type="text"
                                                    value={step.expect || ''}
                                                    onChange={(e) => patchLoginStep(index, { expect: e.target.value })}
                                                    className={INPUT_CLASS}
                                                    placeholder={t('connection.loginScriptExpectPlaceholder')}
                                                    spellCheck={false}
                                                />
                                            </div>
                                            <div>
                                                <label className={LABEL_CLASS}>{t('connection.loginScriptSend')}</label>
                                                <input
                                                    type="text"
                                                    value={step.send || ''}
                                                    onChange={(e) => patchLoginStep(index, { send: e.target.value })}
                                                    className={INPUT_CLASS}
                                                    placeholder={t('connection.loginScriptSendPlaceholder')}
                                                    spellCheck={false}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="mt-2 flex justify-end">
                            <button
                                type="button"
                                onClick={addLoginStep}
                                className="px-2.5 py-1 text-xs bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 rounded transition-colors"
                            >
                                {t('connection.loginScriptAdd')}
                            </button>
                        </div>
                    </section>

                    {error && (
                        <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2">
                            {error}
                        </div>
                    )}
                </div>

                <div className="px-5 py-3 bg-[#2a2a2c] border-t border-[#3d3d3d] flex items-center justify-end gap-2 flex-shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={saving}
                        className="px-4 h-8 rounded text-[13px] bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 disabled:opacity-50 transition-colors"
                    >
                        {t('connection.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={handleSave}
                        disabled={saving}
                        className="px-4 h-8 rounded text-[13px] bg-[#4a90d9] hover:bg-[#3a7bc8] text-white disabled:opacity-50 transition-colors"
                    >
                        {saving ? t('connection.saving') : t('connection.apply')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}

export default ConnectionAdvancedModal;
