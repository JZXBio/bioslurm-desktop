// src/components/SystemSetting/DatabaseSetting.jsx
import { useState, useEffect, useCallback, useMemo } from 'react';
import i18n from '../../i18n';
import { useTranslation } from 'react-i18next';

function formatBytes(bytes) {
    if (bytes == null) return '—';
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function DatabaseSetting() {
    const { t, i18n } = useTranslation();
    const isChineseLocale = String(i18n.language || '').toLowerCase().startsWith('zh');
    const tableLabel = (table) => (
        isChineseLocale ? (table.label || table.name) : (table.labelEn || table.name)
    );
    const tableDesc = (table) => (
        isChineseLocale ? (table.desc || '') : (table.descEn || '')
    );
    const formatRows = (n) => (n == null ? '—' : n.toLocaleString(i18n.language));
    // ---------- 路径 ----------
    const [dbPath, setDbPath] = useState('');
    const [inputPath, setInputPath] = useState('');
    const [message, setMessage] = useState('');
    const [messageKind, setMessageKind] = useState('error');
    const [loading, setLoading] = useState(false);

    // ---------- 表占用 ----------
    const [overview, setOverview] = useState(null);
    const [overviewLoading, setOverviewLoading] = useState(false);
    const [overviewError, setOverviewError] = useState('');
    const [busyTable, setBusyTable] = useState(null);
    const [pendingClear, setPendingClear] = useState(null);
    const [toast, setToast] = useState(null);

    const showToast = useCallback((msg, type = 'success') => {
        setToast({ message: msg, type });
        setTimeout(() => setToast(null), 1800);
    }, []);

    const loadDbPath = async () => {
        const result = await window.electronAPI.dbGetPath();
        if (result.success) {
            setDbPath(result.path);
            setInputPath(result.path);
        }
    };

    const loadOverview = useCallback(async () => {
        setOverviewLoading(true);
        setOverviewError('');
        try {
            const res = await window.electronAPI.dbManagerOverview();
            if (res.success) {
                setOverview(res);
            } else {
                setOverviewError(res.error || t('databaseSetting.loadFailed'));
            }
        } catch (e) {
            setOverviewError(e.message || t('databaseSetting.loadError'));
        } finally {
            setOverviewLoading(false);
        }
    }, []);

    useEffect(() => {
        loadDbPath();
        loadOverview();
    }, [loadOverview]);

    const openFolder = async () => {
        const result = await window.electronAPI.dbOpenFolder();
        if (!result.success) {
            setMessage(t('databaseSetting.openFailed', { error: result.error })); setMessageKind('error');
        } else {
            setMessage('');
        }
    };

    const handleSavePath = async () => {
        if (!inputPath || !inputPath.trim()) {
            setMessage(t('databaseSetting.invalidPath')); setMessageKind('error');
            return;
        }
        setLoading(true);
        setMessage('');
        const result = await window.electronAPI.dbSetPath(inputPath.trim());
        if (result.success) {
            setMessage(t('databaseSetting.updated')); setMessageKind('success');
            setDbPath(result.path);
            setInputPath(result.path);
            await loadOverview();
        } else {
            setMessage(result.error);
        }
        setLoading(false);
    };

    const getDbName = (path) => {
        if (!path) return '';
        const parts = path.split(/[\\/]/);
        return parts[parts.length - 1];
    };

    const isSuccessMessage = messageKind === 'success';

    // ============================================================
    // 清空表
    // ============================================================
    const handleClearTable = useCallback(async (table) => {
        setBusyTable(table);
        setPendingClear(null);
        try {
            const res = await window.electronAPI.dbManagerClearTable(table);
            if (res.success) {
                showToast(t('databaseSetting.clearedRows', { count: res.deleted }), 'success');
                await loadOverview();
            } else {
                showToast(res.error || t('databaseSetting.clearFailed'), 'error');
            }
        } catch (e) {
            showToast(e.message || t('databaseSetting.clearError'), 'error');
        } finally {
            setBusyTable(null);
        }
    }, [loadOverview, showToast]);

    const handleClearAllClearable = useCallback(async () => {
        setPendingClear(null);
        const clearables = (overview?.tables || [])
            .filter((t) => t.clearable && t.rows > 0)
            .map((t) => t.name);
        if (clearables.length === 0) return;

        setBusyTable('__all__');
        try {
            const res = await window.electronAPI.dbManagerClearTables(clearables);
            const okCount = (res.results || []).filter((r) => r.success).length;
            showToast(t('databaseSetting.clearedTables', { ok: okCount, total: clearables.length }), 'success');
            await loadOverview();
        } catch (e) {
            showToast(e.message || t('databaseSetting.clearError'), 'error');
        } finally {
            setBusyTable(null);
        }
    }, [overview, loadOverview, showToast]);

    // ============================================================
    // 从大到小排列（前端兜底一次）
    // ============================================================
    const tables = useMemo(() => {
        const list = [...(overview?.tables || [])];
        list.sort((a, b) => {
            const ba = a.bytes ?? -1;
            const bb = b.bytes ?? -1;
            if (ba !== bb) return bb - ba;
            return (b.rows || 0) - (a.rows || 0);
        });
        return list;
    }, [overview]);

    const totalRows = tables.reduce((s, t) => s + (t.rows || 0), 0);
    const totalBytes = tables.reduce((s, t) => s + (t.bytes || 0), 0);
    const clearableCount = tables.filter((t) => t.clearable).length;
    const clearableWithData = tables.filter((t) => t.clearable && t.rows > 0).length;

    return (
        <div className="space-y-5">
            {/* ============================================================ */}
            {/* 路径设置 */}
            {/* ============================================================ */}
            <h3 className="text-base font-medium text-gray-300">{t('databaseSetting.title')}</h3>
            <p className="text-sm text-gray-500">{t('databaseSetting.desc')}</p>

            <div className="bg-[#252526] rounded-lg p-3">
                <div className="flex items-center justify-between">
                    <span className="text-sm text-gray-400">{t('databaseSetting.currentDb')}</span>
                    <span className="select-text text-sm text-green-400 font-mono">
                        {getDbName(dbPath) || 'bioslurm.db'}
                    </span>
                </div>
            </div>

            <div>
                <label className="block text-sm text-gray-400 mb-1">{t('databaseSetting.pathLabel')}</label>
                <div className="flex items-center gap-2">
                    <input
                        type="text"
                        value={inputPath}
                        onChange={(e) => setInputPath(e.target.value)}
                        className="flex-1 px-3 py-2 bg-[#1e1e1e] text-gray-300 border border-[#3d3d3d] rounded text-sm focus:outline-none focus:border-blue-500 font-mono text-xs"
                        placeholder={t('databaseSetting.placeholder')}
                        disabled={loading}
                    />
                    <button
                        onClick={openFolder}
                        className="px-3 py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded text-sm transition-colors flex-shrink-0"
                        title={t('databaseSetting.openFolder')}
                    >
                        {t('databaseSetting.openFolder')}
                    </button>
                </div>
                <div className="text-xs text-gray-500 mt-1">
                    {t('databaseSetting.pathHint')}
                </div>
            </div>

            <div className="flex items-center gap-3">
                <button
                    onClick={handleSavePath}
                    disabled={loading}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 text-white rounded text-sm transition-colors"
                >
                    {loading ? t('databaseSetting.saving') : t('databaseSetting.save')}
                </button>
                {message && (
                    <span className={`text-sm ${isSuccessMessage ? 'text-green-400' : 'text-red-400'}`}>
                        {message}
                    </span>
                )}
            </div>

            {/* ============================================================ */}
            {/* 数据表管理 */}
            {/* ============================================================ */}
            <div className="border-t border-[#3d3d3d] pt-5">
                <div className="flex items-center justify-between mb-3">
                    <div>
                        <h3 className="text-base font-medium text-gray-300">{t('databaseSetting.tablesTitle')}</h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            {t('databaseSetting.tablesDesc')}
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        <button
                            onClick={loadOverview}
                            disabled={overviewLoading}
                            className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${
                                overviewLoading
                                    ? 'text-gray-600 cursor-not-allowed'
                                    : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                            }`}
                            title={t('databaseSetting.refresh')}
                        >
                            <svg viewBox="0 0 16 16"
                                 className={`w-3.5 h-3.5 ${overviewLoading ? 'animate-spin' : ''}`}
                                 fill="none" stroke="currentColor" strokeWidth="1.5">
                                <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                                <path d="M13.5 2.5V5.5H10.5" />
                            </svg>
                        </button>

                        {clearableWithData > 0 && (
                            <button
                                onClick={() => setPendingClear({ all: true })}
                                disabled={busyTable !== null}
                                className={`px-3 py-1.5 rounded text-xs transition-colors ${
                                    busyTable !== null
                                        ? 'bg-[#3d3d3d] text-gray-500 cursor-not-allowed'
                                        : 'bg-red-600 hover:bg-red-700 text-white'
                                }`}
                                title={t('databaseSetting.clearAllTitle')}
                            >
                                {t('databaseSetting.clearAll')}
                            </button>
                        )}
                    </div>
                </div>

                {/* 汇总 */}
                <div className="bg-[#252526] rounded-lg p-3 mb-3 grid grid-cols-2 gap-y-1.5 gap-x-6 text-xs">
                    <div className="flex justify-between">
                        <span className="text-gray-500">{t('databaseSetting.totalFileSize')}</span>
                        <span className="text-gray-300 font-mono">{formatBytes(overview?.fileSize)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">{t('databaseSetting.totalTableData')}</span>
                        <span className="text-gray-300 font-mono">{formatBytes(totalBytes)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">{t('databaseSetting.totalRows')}</span>
                        <span className="text-gray-300 font-mono">{formatRows(totalRows)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">{t('databaseSetting.clearableTables')}</span>
                        <span className="text-gray-300 font-mono">{clearableCount}</span>
                    </div>
                </div>

                {!overview?.dbstatOk && overview && (
                    <div className="mb-3 px-3 py-2 bg-orange-500/10 border border-orange-500/30 rounded text-xs text-orange-300">
                        {t('databaseSetting.dbstatWarning')}
                    </div>
                )}

                {/* 表列表 —— 无内部滚动，跟随设置面板一起滚 */}
                <div className="rounded-lg border border-[#3d3d3d] overflow-hidden">
                    {overviewLoading && !overview ? (
                        <div className="flex items-center justify-center py-8 text-sm text-gray-500">
                            {t('databaseSetting.loading')}
                        </div>
                    ) : overviewError ? (
                        <div className="flex items-center justify-center py-8 text-sm text-red-400">
                            {overviewError}
                        </div>
                    ) : (
                        <table className="w-full text-[12px] border-collapse">
                            <colgroup>
                                <col style={{ width: '200px' }} />
                                <col style={{ width: '90px' }} />
                                <col style={{ width: '100px' }} />
                                <col />
                                <col style={{ width: '80px' }} />
                            </colgroup>

                            <thead className="whitespace-nowrap">
                                <tr className="bg-[#2d2d30] border-b border-[#3d3d3d] text-gray-400 font-medium">
                                    <th className="px-3 py-2 text-left">{t('databaseSetting.name')}</th>
                                    <th className="px-3 py-2 text-right">{t('databaseSetting.rows')}</th>
                                    <th className="px-3 py-2 text-right">{t('databaseSetting.size')}</th>
                                    <th className="px-3 py-2 text-left">{t('databaseSetting.share')}</th>
                                    <th className="px-3 py-2 text-center">{t('databaseSetting.actions')}</th>
                                </tr>
                            </thead>

                            <tbody>
                                {tables.map((tbl, idx) => {
                                    const pct = totalBytes > 0 && tbl.bytes != null
                                        ? (tbl.bytes / totalBytes) * 100
                                        : 0;
                                    const isBusy =
                                        busyTable === tbl.name || busyTable === '__all__';
                                    const bg = idx % 2 === 0 ? 'bg-[#1e1e1e]' : 'bg-[#232326]';

                                    return (
                                        <tr
                                            key={tbl.name}
                                            className={`${bg} border-t border-[#2d2d2d] hover:bg-[#2d3d4d] transition-colors`}
                                        >
                                            {/* 🔥 名称列：只显示中文名，原始表名 + 说明在 title 里换行 */}
                                            <td className="px-3 py-2 align-middle">
                                                <span
                                                    className="text-gray-200 truncate block"
                                                    title={
                                                        tableDesc(tbl)
                                                            ? `${tableLabel(tbl)}\n${tbl.name}\n${tableDesc(tbl)}`
                                                            : `${tableLabel(tbl)}\n${tbl.name}`
                                                    }
                                                >
                                                    {tableLabel(tbl)}
                                                </span>
                                            </td>

                                            <td className="px-3 py-2 align-middle text-right text-gray-400 font-mono">
                                                {formatRows(tbl.rows)}
                                            </td>

                                            <td className="px-3 py-2 align-middle text-right text-gray-400 font-mono">
                                                {formatBytes(tbl.bytes)}
                                            </td>

                                            <td className="px-3 py-2 align-middle">
                                                <div className="flex items-center gap-2">
                                                    <div className="flex-1 h-1.5 bg-[#3d3d3d] rounded-full overflow-hidden">
                                                        <div
                                                            className="h-full bg-[#4a90d9] rounded-full transition-all"
                                                            style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-[10px] text-gray-500 font-mono w-10 text-right">
                                                        {pct.toFixed(1)}%
                                                    </span>
                                                </div>
                                            </td>

                                            <td className="px-3 py-2 align-middle text-center">
                                                {tbl.clearable ? (
                                                    <button
                                                        onClick={() => setPendingClear({ table: tbl.name, label: tableLabel(tbl) })}
                                                        disabled={isBusy || t.rows === 0}
                                                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                                                            isBusy
                                                                ? 'bg-[#3d3d3d] text-gray-600 cursor-not-allowed'
                                                                : t.rows === 0
                                                                    ? 'text-gray-600 cursor-not-allowed'
                                                                    : 'text-red-400 bg-[#4a2d2d] hover:bg-red-600 hover:text-white'
                                                        }`}
                                                        title={t.rows === 0 ? i18n.t('databaseSetting.emptyTable') : i18n.t('databaseSetting.clearTableTitle', { label: t.label })}
                                                    >
                                                        {i18n.t('databaseSetting.clear')}
                                                    </button>
                                                ) : (
                                                    <span className="text-[10px] text-gray-600" title={i18n.t('databaseSetting.notClearable')}>
                                                        {i18n.t('databaseSetting.protected')}
                                                    </span>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>

            {/* 确认弹窗 */}
            {pendingClear && (
                <div
                    className="fixed inset-0 bg-black/60 flex items-center justify-center z-[100000]"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget && busyTable === null) {
                            setPendingClear(null);
                        }
                    }}
                >
                    <div
                        className="bg-[#2d2d30] border border-[#3d3d3d] rounded-lg shadow-2xl w-[400px] p-5"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="text-sm font-semibold text-gray-200 mb-2">
                            {t('databaseSetting.confirmTitle')}
                        </div>
                        <div className="text-xs text-gray-400 leading-relaxed mb-5 whitespace-pre-wrap">
                            {pendingClear.all
                                ? t('databaseSetting.confirmAll')
                                : t('databaseSetting.confirmOne', { label: pendingClear.label || pendingClear.table })}
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => setPendingClear(null)}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                           text-gray-300 transition-colors"
                            >
                                {t('databaseSetting.cancel')}
                            </button>
                            <button
                                onClick={() => {
                                    if (pendingClear.all) handleClearAllClearable();
                                    else handleClearTable(pendingClear.table);
                                }}
                                className="px-3 py-1.5 text-xs rounded bg-red-600 hover:bg-red-700
                                           text-white transition-colors"
                            >
                                {t('databaseSetting.confirmClear')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Toast */}
            {toast && (
                <div className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-[100001] pointer-events-none">
                    <div className={`px-4 py-2 rounded-lg text-sm shadow-2xl ${
                        toast.type === 'error'
                            ? 'bg-[#3a1e1e] border border-[#9d4a4a] text-[#e6a8a8]'
                            : 'bg-[#1e3a1e] border border-[#4a9d4a] text-[#a8e6a8]'
                    }`}>
                        {toast.message}
                    </div>
                </div>
            )}
        </div>
    );
}

export default DatabaseSetting;