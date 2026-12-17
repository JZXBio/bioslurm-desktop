import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import useServerStore from '../../store/serverStore';

function authLabel(session) {
    if (session.authType === 'key') {
        return session.privateKeyPath ? `key: ${session.privateKeyPath}` : 'key (file not imported)';
    }
    if (session.authType === 'agent') return 'agent (OpenSSH Agent / Pageant)';
    return 'password';
}

function endpointLabel(session) {
    const user = session.username ? `${session.username}@` : '';
    return `${user}${session.host}:${session.port || 22}`;
}

export default function XshellImportModal({ open, onClose, onImported }) {
    const { t } = useTranslation();
    const { addServer } = useServerStore();
    const [pathInput, setPathInput] = useState('');
    const [file, setFile] = useState('');
    const [sessions, setSessions] = useState([]);
    const [selectedId, setSelectedId] = useState('');
    const [fileWarnings, setFileWarnings] = useState([]);
    const [truncated, setTruncated] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [importing, setImporting] = useState(false);
    const [importError, setImportError] = useState('');
    const seqRef = useRef(0);

    const loadSessions = async (requestedPath = '') => {
        const seq = ++seqRef.current;
        setLoading(true);
        setError('');
        setImportError('');
        setSessions([]);
        setSelectedId('');
        setFileWarnings([]);
        setTruncated(false);
        try {
            const result = await window.electronAPI?.sshXshList?.(requestedPath || undefined);
            if (seq !== seqRef.current) return;
            const resolvedPath = result?.file || requestedPath || '';
            setFile(resolvedPath);
            setPathInput(resolvedPath);
            if (!result?.success) {
                setError(result?.error || t('connection.xshLoadFailed'));
                return;
            }
            const list = Array.isArray(result.sessions) ? result.sessions : [];
            setSessions(list);
            setFileWarnings(Array.isArray(result.warnings) ? result.warnings : []);
            setTruncated(Boolean(result.truncated));
            if (list.length > 0) setSelectedId(list[0].id);
        } catch (err) {
            if (seq === seqRef.current) setError(err?.message || t('connection.xshLoadFailed'));
        } finally {
            if (seq === seqRef.current) setLoading(false);
        }
    };

    useEffect(() => {
        if (!open) return undefined;
        setFile('');
        setPathInput('');
        loadSessions('');
        return () => { seqRef.current += 1; };
    }, [open]);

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

    const handleBrowse = async () => {
        try {
            const result = await window.electronAPI?.selectXshellFile?.();
            if (result?.success && result.path) {
                setPathInput(result.path);
                await loadSessions(result.path);
            }
        } catch (err) {
            setError(err?.message || t('connection.xshLoadFailed'));
        }
    };

    const selectedSession = sessions.find((item) => item.id === selectedId) || null;

    const handleImport = async () => {
        if (!selectedSession || importing) return;
        setImporting(true);
        setImportError('');
        try {
            const saved = await addServer({
                name: selectedSession.name,
                host: selectedSession.host,
                port: selectedSession.port || 22,
                username: selectedSession.username || '',
                authType: selectedSession.authType || 'password',
                privateKeyPath: selectedSession.privateKeyPath || '',
                connectionOptions: selectedSession.connectionOptions || {},
            });
            if (!saved?.id) {
                setImportError(t('connection.importFailed'));
                setImporting(false);
                return;
            }
            onImported?.(saved);
            onClose?.();
        } catch (err) {
            setImportError(err?.message || t('connection.importFailed'));
        } finally {
            setImporting(false);
        }
    };

    const loginSteps = selectedSession?.connectionOptions?.loginScript?.steps || [];
    const loginEnabled = Boolean(selectedSession?.connectionOptions?.loginScript?.enabled);
    const forwarding = selectedSession?.connectionOptions?.forwarding || {};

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
                aria-label={t('connection.xshTitle')}
                className="w-[720px] max-w-full max-h-[88vh] flex flex-col rounded-lg border border-[#3d3d3d] bg-[#252526] shadow-2xl overflow-hidden"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-5 py-3 border-b border-[#3d3d3d] flex-shrink-0">
                    <h3 className="text-[15px] font-semibold text-gray-200">{t('connection.xshTitle')}</h3>
                    <p className="mt-1 text-[11px] text-gray-400">{t('connection.xshHint')}</p>
                    <div className="mt-2 flex items-center gap-1.5">
                        <label className="text-[11px] text-gray-400 flex-shrink-0">{t('connection.xshFileLabel')}</label>
                        <input
                            type="text"
                            value={pathInput}
                            onChange={(e) => setPathInput(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    loadSessions(pathInput);
                                }
                            }}
                            className="flex-1 min-w-0 h-8 px-2 text-[12px] bg-[#2a2a2c] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                            placeholder={t('connection.xshFilePlaceholder')}
                            spellCheck={false}
                        />
                        <button
                            type="button"
                            onClick={handleBrowse}
                            className="px-2.5 h-8 text-[12px] bg-[#3d3d3d] hover:bg-[#4a4a4a] text-gray-300 rounded transition-colors flex-shrink-0"
                        >
                            {t('connection.browse')}
                        </button>
                        <button
                            type="button"
                            onClick={() => loadSessions(pathInput)}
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
                        ) : sessions.length === 0 ? (
                            <div className="px-2 py-4 text-xs text-gray-400">{t('connection.xshEmpty')}</div>
                        ) : (
                            <>
                                {sessions.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        onClick={() => setSelectedId(item.id)}
                                        className={`w-full text-left px-2.5 py-2 rounded mb-1 transition-colors ${
                                            selectedId === item.id
                                                ? 'bg-blue-600/30 border border-blue-500/40'
                                                : 'hover:bg-[#2f2f33] border border-transparent'
                                        }`}
                                    >
                                        <div className="flex items-center gap-1.5">
                                            <span className="text-[13px] text-gray-200 truncate flex-1">{item.name}</span>
                                            {item.warnings?.length > 0 && (
                                                <span className="text-[10px] text-amber-400 flex-shrink-0">⚠ {item.warnings.length}</span>
                                            )}
                                        </div>
                                        <div className="text-[11px] text-gray-400 truncate">{endpointLabel(item)}</div>
                                        {file && sessions.length > 1 && item.file && item.file !== file && (
                                            <div className="text-[10px] text-gray-400 truncate">
                                                {String(item.file).split(/[\\/]/).pop()}
                                            </div>
                                        )}
                                    </button>
                                ))}
                                {truncated && (
                                    <div className="px-2 pt-2 text-[11px] text-amber-300">
                                        {t('connection.xshTruncated', { count: sessions.length })}
                                    </div>
                                )}
                                {fileWarnings.length > 0 && (
                                    <div className="mt-2 rounded border border-amber-500/30 bg-amber-500/10 p-2">
                                        <div className="text-[11px] text-amber-300 mb-1">{t('connection.xshFileWarnings')}</div>
                                        {fileWarnings.map((item, index) => (
                                            <div key={index} className="text-[10px] text-amber-100 break-words">
                                                • {item}
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    <div className="flex-1 min-w-0 overflow-y-auto p-4 dark-scrollbar">
                        {!selectedSession ? (
                            <div className="h-full flex items-center justify-center text-xs text-gray-400">
                                {t('connection.xshSelectHint')}
                            </div>
                        ) : (
                            <div className="space-y-3">
                                <div className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3">
                                    <div className="text-[13px] font-medium text-gray-200 truncate">{selectedSession.name}</div>
                                    <div className="mt-1 text-xs text-gray-400 break-all">{endpointLabel(selectedSession)}</div>
                                    <div className="mt-1 text-[10px] text-gray-400 break-all">{selectedSession.file}</div>
                                </div>
                                <div className="rounded border border-[#3a3a3a] bg-[#2a2a2c] p-3 space-y-1.5 text-xs">
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">Host</span>
                                        <span className="text-gray-300 break-all">{selectedSession.host}:{selectedSession.port}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">User</span>
                                        <span className="text-gray-300 break-all">{selectedSession.username || '—'}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">Auth</span>
                                        <span className="text-gray-300 break-all">{authLabel(selectedSession)}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">Agent forwarding</span>
                                        <span className="text-gray-300">{forwarding.agent ? 'on' : 'off'}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">X11</span>
                                        <span className="text-gray-300">{forwarding.x11 ? 'on (not active yet)' : 'off'}</span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">Login script</span>
                                        <span className="text-gray-300">
                                            {loginEnabled ? `${loginSteps.length} step${loginSteps.length === 1 ? '' : 's'}` : 'off'}
                                        </span>
                                    </div>
                                    <div className="flex gap-2">
                                        <span className="text-gray-400 w-24 flex-shrink-0">Host key</span>
                                        <span className="text-gray-300">off (legacy default)</span>
                                    </div>
                                </div>
                                {selectedSession.warnings?.length > 0 && (
                                    <div className="rounded border border-amber-500/30 bg-amber-500/10 p-3">
                                        <div className="text-xs font-medium text-amber-300 mb-1">{t('connection.importWarnings')}</div>
                                        <ul className="space-y-1">
                                            {selectedSession.warnings.map((item, index) => (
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
                        disabled={!selectedSession || importing || loading}
                        className="px-4 h-8 rounded text-[13px] bg-[#4a90d9] hover:bg-[#3a7bc8] text-white disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                        {importing ? t('connection.xshImporting') : t('connection.importAction')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
