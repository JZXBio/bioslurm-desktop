import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useServerStore from '../../store/serverStore';

function formatHostLine(item) {
    const user = item.user ? `${item.user}@` : '';
    return `${user}${item.host || item.alias}:${item.port || 22}`;
}

export default function SshConfigImportModal({ open, onClose, onImported }) {
    const { t } = useTranslation();
    const { addServer, selectServer } = useServerStore();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [configPath, setConfigPath] = useState('');
    const [pathInput, setPathInput] = useState('');
    const [hosts, setHosts] = useState([]);
    const [selectedAlias, setSelectedAlias] = useState('');
    const [resolving, setResolving] = useState(false);
    const [preview, setPreview] = useState(null);
    const [warnings, setWarnings] = useState([]);
    const [importing, setImporting] = useState(false);
    const [importError, setImportError] = useState('');
    const loadSeqRef = useRef(0);

    const loadConfig = async (requestedPath = '') => {
        const seq = ++loadSeqRef.current;
        setLoading(true);
        setError('');
        setHosts([]);
        setSelectedAlias('');
        setPreview(null);
        setWarnings([]);
        setImportError('');
        try {
            const result = await window.electronAPI?.sshConfigList?.(requestedPath || undefined);
            if (seq !== loadSeqRef.current) return;
            const resolvedPath = result?.file || requestedPath || '';
            setConfigPath(resolvedPath);
            setPathInput(resolvedPath);
            if (!result?.success) {
                setError(result?.error || t('connection.importFailed'));
                return;
            }
            setHosts(Array.isArray(result.hosts) ? result.hosts : []);
        } catch (err) {
            if (seq === loadSeqRef.current) setError(err?.message || t('connection.importFailed'));
        } finally {
            if (seq === loadSeqRef.current) setLoading(false);
        }
    };

    useEffect(() => {
        if (!open) return undefined;
        setConfigPath('');
        setPathInput('');
        loadConfig('');
        return () => { loadSeqRef.current += 1; };
    }, [open]);

    const handleBrowseConfig = async () => {
        try {
            const result = await window.electronAPI?.selectSshConfigFile?.();
            if (result?.success && result.path) {
                setPathInput(result.path);
                await loadConfig(result.path);
            }
        } catch (err) {
            setError(err?.message || t('connection.importFailed'));
        }
    };

    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                if (!importing) onClose?.();
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [open, importing, onClose]);

    if (!open) return null;

    const handleSelect = async (item) => {
        if (resolving || importing) return;
        setSelectedAlias(item.alias);
        setPreview(null);
        setWarnings([]);
        setImportError('');
        setResolving(true);
        try {
            const result = await window.electronAPI?.sshConfigResolve?.(item.alias, configPath || undefined);
            if (!result?.success) {
                setImportError(result?.error || t('connection.importFailed'));
                return;
            }
            setPreview(result.site || null);
            setWarnings(Array.isArray(result.warnings) ? result.warnings : []);
        } catch (err) {
            setImportError(err?.message || t('connection.importFailed'));
        } finally {
            setResolving(false);
        }
    };

    const handleImport = async () => {
        if (!preview || importing) return;
        setImporting(true);
        setImportError('');
        try {
            const saved = await addServer({
                ...preview,
                connectionOptions: preview.connectionOptions || {},
            });
            if (!saved?.id) {
                setImportError(t('connection.importFailed'));
                setImporting(false);
                return;
            }
            selectServer?.(saved.id);
            onImported?.(saved);
            onClose?.();
        } catch (err) {
            setImportError(err?.message || t('connection.importFailed'));
            setImporting(false);
        }
    };

    const selectedItem = hosts.find((item) => item.alias === selectedAlias) || null;

    return createPortal(
        <div
            className="fixed inset-0 z-[100001] bg-black/60 flex items-center justify-center p-4"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget && !importing) onClose?.();
            }}
            onContextMenu={(e) => e.preventDefault()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('connection.importTitle')}
                className="w-[720px] max-w-full max-h-[88vh] flex flex-col rounded-lg border border-[#3d3d3d] bg-[#252526] shadow-2xl overflow-hidden"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-5 py-3 border-b border-[#3d3d3d] flex-shrink-0">
                    <h3 className="text-[15px] font-semibold text-gray-200">{t('connection.importTitle')}</h3>
                    <p className="mt-1 text-[11px] text-gray-400">{t('connection.importHint')}</p>
                    <div className="mt-2 flex items-center gap-1.5">
                        <label className="text-[11px] text-gray-400 flex-shrink-0">{t('connection.configFile')}</label>
                        <input
                            type="text"
                            value={pathInput}
                            onChange={(e) => setPathInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    loadConfig(pathInput);
                                }
                            }}
                            className="flex-1 min-w-0 h-8 px-2 text-[12px] bg-[#2a2a2c] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                            placeholder={t('connection.configFilePlaceholder')}
                            spellCheck={false}
                        />
                        <button
                            type="button"
                            onClick={handleBrowseConfig}
                            className="px-2.5 h-8 text-[12px] bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 rounded transition-colors flex-shrink-0"
                        >
                            {t('connection.browse')}
                        </button>
                        <button
                            type="button"
                            onClick={() => loadConfig(pathInput)}
                            disabled={loading}
                            className="px-2.5 h-8 text-[12px] bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 rounded transition-colors flex-shrink-0 disabled:opacity-50"
                        >
                            {t('connection.load')}
                        </button>
                    </div>
                </div>

                <div className="flex-1 flex min-h-0">
                    <div className="w-[240px] flex-shrink-0 border-r border-[#3d3d3d] overflow-y-auto p-2 dark-scrollbar">
                        {loading ? (
                            <div className="px-2 py-4 text-xs text-gray-400">{t('connection.importLoading')}</div>
                        ) : error ? (
                            <div className="px-2 py-4 text-xs text-red-400 break-words">{error}</div>
                        ) : hosts.length === 0 ? (
                            <div className="px-2 py-4 text-xs text-gray-400">{t('connection.importEmpty')}</div>
                        ) : (
                            hosts.map((item) => (
                                <button
                                    key={item.alias}
                                    type="button"
                                    onClick={() => handleSelect(item)}
                                    className={`w-full text-left px-2.5 py-2 rounded mb-1 transition-colors ${
                                        selectedAlias === item.alias
                                            ? 'bg-blue-600/30 border border-blue-500/40'
                                            : 'hover:bg-[#2f2f33] border border-transparent'
                                    }`}
                                >
                                    <div className="text-[13px] text-gray-200 truncate">{item.alias}</div>
                                    <div className="text-[11px] text-gray-400 truncate">
                                        {item.error ? item.error : formatHostLine(item)}
                                    </div>
                                    {(item.hasProxyCommand || item.hasProxyJump) && (
                                        <div className="mt-0.5 text-[10px] text-amber-300">
                                            {item.hasProxyCommand ? 'ProxyCommand' : 'ProxyJump'}
                                        </div>
                                    )}
                                </button>
                            ))
                        )}
                    </div>

                    <div className="flex-1 min-w-0 overflow-y-auto p-4 dark-scrollbar">
                        {!selectedAlias ? (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">
                                {t('connection.importSelectHint')}
                            </div>
                        ) : resolving ? (
                            <div className="text-xs text-gray-400">{t('connection.importResolving')}</div>
                        ) : (
                            <div className="space-y-3">
                                {selectedItem && (
                                    <div className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                                        <div className="text-[13px] font-medium text-gray-200">{selectedItem.alias}</div>
                                        <div className="mt-1 text-xs text-gray-400 break-all">{formatHostLine(selectedItem)}</div>
                                    </div>
                                )}
                                {preview && (
                                    <div className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3 space-y-1.5 text-xs">
                                        <div className="flex gap-2">
                                            <span className="text-gray-400 w-20 flex-shrink-0">Host</span>
                                            <span className="text-gray-300 break-all">{preview.host}:{preview.port}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="text-gray-400 w-20 flex-shrink-0">User</span>
                                            <span className="text-gray-300 break-all">{preview.username || '—'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="text-gray-400 w-20 flex-shrink-0">Auth</span>
                                            <span className="text-gray-300 break-all">
                                                {preview.authType === 'key' ? `key: ${preview.privateKeyPath || '—'}` : 'password'}
                                            </span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="text-gray-400 w-20 flex-shrink-0">Proxy</span>
                                            <span className="text-gray-300 break-all">
                                                {preview.connectionOptions?.proxy?.type === 'command'
                                                    ? preview.connectionOptions.proxy.command
                                                    : preview.connectionOptions?.proxy?.type || 'none'}
                                            </span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="text-gray-400 w-20 flex-shrink-0">Host key</span>
                                            <span className="text-gray-300 break-all">
                                                {preview.connectionOptions?.knownHosts?.policy || 'off'}
                                                {preview.connectionOptions?.knownHosts?.file ? ` · ${preview.connectionOptions.knownHosts.file}` : ''}
                                            </span>
                                        </div>
                                        {preview.connectionOptions?.forwarding?.agent && (
                                            <div className="flex gap-2">
                                                <span className="text-gray-400 w-20 flex-shrink-0">Forwarding</span>
                                                <span className="text-gray-300">Agent forwarding</span>
                                            </div>
                                        )}
                                    </div>
                                )}
                                {warnings.length > 0 && (
                                    <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3">
                                        <div className="text-xs font-medium text-amber-300 mb-1">{t('connection.importWarnings')}</div>
                                        <ul className="space-y-1">
                                            {warnings.map((item, index) => (
                                                <li key={index} className="text-[11px] text-amber-100 break-words">• {item}</li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                                {importError && (
                                    <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded px-3 py-2 break-words">
                                        {importError}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <div className="px-5 py-3 bg-[#2a2a2c] border-t border-[#3d3d3d] flex items-center justify-end gap-2 flex-shrink-0">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={importing}
                        className="px-4 h-8 rounded text-[13px] bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 disabled:opacity-50 transition-colors"
                    >
                        {t('connection.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={handleImport}
                        disabled={!preview || importing || resolving}
                        className="px-4 h-8 rounded text-[13px] bg-[#4a90d9] hover:bg-[#3a7bc8] text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                        {importing ? t('connection.importResolving') : t('connection.importAction')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
