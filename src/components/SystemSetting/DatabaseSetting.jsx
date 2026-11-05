// src/components/SystemSetting/DatabaseSetting.jsx
import { useState, useEffect, useCallback, useMemo } from 'react';

function formatBytes(bytes) {
    if (bytes == null) return '—';
    if (bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatRows(n) {
    if (n == null) return '—';
    return n.toLocaleString('zh-CN');
}

function DatabaseSetting() {
    // ---------- 路径 ----------
    const [dbPath, setDbPath] = useState('');
    const [inputPath, setInputPath] = useState('');
    const [message, setMessage] = useState('');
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
                setOverviewError(res.error || '加载失败');
            }
        } catch (e) {
            setOverviewError(e.message || '加载异常');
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
            setMessage('打开文件夹失败: ' + result.error);
        } else {
            setMessage('');
        }
    };

    const handleSavePath = async () => {
        if (!inputPath || !inputPath.trim()) {
            setMessage('请输入有效路径');
            return;
        }
        setLoading(true);
        setMessage('');
        const result = await window.electronAPI.dbSetPath(inputPath.trim());
        if (result.success) {
            setMessage('数据库路径已更新');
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

    const isSuccessMessage = message && message.includes('已更新');

    // ============================================================
    // 清空表
    // ============================================================
    const handleClearTable = useCallback(async (table) => {
        setBusyTable(table);
        setPendingClear(null);
        try {
            const res = await window.electronAPI.dbManagerClearTable(table);
            if (res.success) {
                showToast(`已清空（${res.deleted} 行）`, 'success');
                await loadOverview();
            } else {
                showToast(res.error || '清空失败', 'error');
            }
        } catch (e) {
            showToast(e.message || '清空异常', 'error');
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
            showToast(`已清空 ${okCount}/${clearables.length} 张表`, 'success');
            await loadOverview();
        } catch (e) {
            showToast(e.message || '清空异常', 'error');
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
            <h3 className="text-base font-medium text-gray-300">数据库设置</h3>
            <p className="text-sm text-gray-500">配置 BioSlurm 数据库文件的位置</p>

            <div className="bg-[#252526] rounded-lg p-3">
                <div className="flex items-center justify-between">
                    <span className="text-sm text-gray-400">当前数据库</span>
                    <span className="select-text text-sm text-green-400 font-mono">
                        {getDbName(dbPath) || 'bioslurm.db'}
                    </span>
                </div>
            </div>

            <div>
                <label className="block text-sm text-gray-400 mb-1">数据库路径</label>
                <div className="flex items-center gap-2">
                    <input
                        type="text"
                        value={inputPath}
                        onChange={(e) => setInputPath(e.target.value)}
                        className="flex-1 px-3 py-2 bg-[#1e1e1e] text-gray-300 border border-[#3d3d3d] rounded text-sm focus:outline-none focus:border-blue-500 font-mono text-xs"
                        placeholder="输入完整的 .db 文件路径"
                        disabled={loading}
                    />
                    <button
                        onClick={openFolder}
                        className="px-3 py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded text-sm transition-colors flex-shrink-0"
                        title="打开文件夹"
                    >
                        打开文件夹
                    </button>
                </div>
                <div className="text-xs text-gray-500 mt-1">
                    输入完整的 .db 文件路径后点击「保存」
                </div>
            </div>

            <div className="flex items-center gap-3">
                <button
                    onClick={handleSavePath}
                    disabled={loading}
                    className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:bg-gray-600 text-white rounded text-sm transition-colors"
                >
                    {loading ? '保存中...' : '保存'}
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
                        <h3 className="text-base font-medium text-gray-300">数据表管理</h3>
                        <p className="text-xs text-gray-500 mt-0.5">
                            查看各表占用空间，并清理不需要的数据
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
                            title="刷新"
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
                                title="清空所有有数据的可清空表"
                            >
                                ⚠️ 清空所有可清空表
                            </button>
                        )}
                    </div>
                </div>

                {/* 汇总 */}
                <div className="bg-[#252526] rounded-lg p-3 mb-3 grid grid-cols-2 gap-y-1.5 gap-x-6 text-xs">
                    <div className="flex justify-between">
                        <span className="text-gray-500">文件总大小</span>
                        <span className="text-gray-300 font-mono">{formatBytes(overview?.fileSize)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">表数据合计</span>
                        <span className="text-gray-300 font-mono">{formatBytes(totalBytes)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">总行数</span>
                        <span className="text-gray-300 font-mono">{formatRows(totalRows)}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">可清空表</span>
                        <span className="text-gray-300 font-mono">{clearableCount}</span>
                    </div>
                </div>

                {!overview?.dbstatOk && overview && (
                    <div className="mb-3 px-3 py-2 bg-orange-500/10 border border-orange-500/30 rounded text-xs text-orange-300">
                        ⚠️ 当前 SQLite 未启用 dbstat，无法测量单表占用大小（行数仍可见）
                    </div>
                )}

                {/* 表列表 —— 无内部滚动，跟随设置面板一起滚 */}
                <div className="rounded-lg border border-[#3d3d3d] overflow-hidden">
                    {overviewLoading && !overview ? (
                        <div className="flex items-center justify-center py-8 text-sm text-gray-500">
                            加载中...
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
                                    <th className="px-3 py-2 text-left">名称</th>
                                    <th className="px-3 py-2 text-right">行数</th>
                                    <th className="px-3 py-2 text-right">占用</th>
                                    <th className="px-3 py-2 text-left">占比</th>
                                    <th className="px-3 py-2 text-center">操作</th>
                                </tr>
                            </thead>

                            <tbody>
                                {tables.map((t, idx) => {
                                    const pct = totalBytes > 0 && t.bytes != null
                                        ? (t.bytes / totalBytes) * 100
                                        : 0;
                                    const isBusy =
                                        busyTable === t.name || busyTable === '__all__';
                                    const bg = idx % 2 === 0 ? 'bg-[#1e1e1e]' : 'bg-[#232326]';

                                    return (
                                        <tr
                                            key={t.name}
                                            className={`${bg} border-t border-[#2d2d2d] hover:bg-[#2d3d4d] transition-colors`}
                                        >
                                            {/* 🔥 名称列：只显示中文名，原始表名 + 说明在 title 里换行 */}
                                            <td className="px-3 py-2 align-middle">
                                                <span
                                                    className="text-gray-200 truncate block"
                                                    title={
                                                        t.desc
                                                            ? `${t.label}\n${t.name}\n${t.desc}`
                                                            : `${t.label}\n${t.name}`
                                                    }
                                                >
                                                    {t.label}
                                                </span>
                                            </td>

                                            <td className="px-3 py-2 align-middle text-right text-gray-400 font-mono">
                                                {formatRows(t.rows)}
                                            </td>

                                            <td className="px-3 py-2 align-middle text-right text-gray-400 font-mono">
                                                {formatBytes(t.bytes)}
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
                                                {t.clearable ? (
                                                    <button
                                                        onClick={() => setPendingClear({ table: t.name, label: t.label })}
                                                        disabled={isBusy || t.rows === 0}
                                                        className={`px-2 py-0.5 text-[11px] rounded transition-colors ${
                                                            isBusy
                                                                ? 'bg-[#3d3d3d] text-gray-600 cursor-not-allowed'
                                                                : t.rows === 0
                                                                    ? 'text-gray-600 cursor-not-allowed'
                                                                    : 'text-red-400 bg-[#4a2d2d] hover:bg-red-600 hover:text-white'
                                                        }`}
                                                        title={t.rows === 0 ? '表已为空' : `清空「${t.label}」`}
                                                    >
                                                        清空
                                                    </button>
                                                ) : (
                                                    <span className="text-[10px] text-gray-600" title="此表不允许清空">
                                                        保护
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
                            ⚠️ 确认清空
                        </div>
                        <div className="text-xs text-gray-400 leading-relaxed mb-5 whitespace-pre-wrap">
                            {pendingClear.all
                                ? `将清空所有「可清空」且有数据的表，此操作不可恢复。\n\n服务器配置、用户身份、收藏夹等关键表不受影响。`
                                : `将清空「${pendingClear.label || pendingClear.table}」的全部数据，此操作不可恢复。`}
                        </div>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => setPendingClear(null)}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                           text-gray-300 transition-colors"
                            >
                                取消
                            </button>
                            <button
                                onClick={() => {
                                    if (pendingClear.all) handleClearAllClearable();
                                    else handleClearTable(pendingClear.table);
                                }}
                                className="px-3 py-1.5 text-xs rounded bg-red-600 hover:bg-red-700
                                           text-white transition-colors"
                            >
                                确认清空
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