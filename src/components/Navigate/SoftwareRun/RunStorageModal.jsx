import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatSize } from '../../MiddlePanel/FileManager/utils/fileHelpers';
import ConfirmDialog from '../SoftwareBase/shared/ConfirmDialog';
import RunFileOrganizer from './RunFileOrganizer';

const COLORS = ['#4a90d9', '#03a9b5', '#7b61ff', '#e6a23c', '#d9534f', '#2f9e5b', '#8a6d1d', '#6b7280'];

function Donut({ items, total, totalLabel = 'total' }) {
    const radius = 52;
    const circumference = 2 * Math.PI * radius;
    let offset = 0;
    const segments = items.map((item, index) => {
        const length = total > 0 ? (item.bytes / total) * circumference : 0;
        const segment = { ...item, length, offset, color: COLORS[index % COLORS.length] };
        offset += length;
        return segment;
    });
    return (
        <svg viewBox="0 0 140 140" className="w-[140px] h-[140px] shrink-0">
            <circle cx="70" cy="70" r={radius} fill="none" stroke="#ececec" strokeWidth="20" />
            {segments.map((segment) => (
                <circle
                    key={segment.key}
                    cx="70"
                    cy="70"
                    r={radius}
                    fill="none"
                    stroke={segment.color}
                    strokeWidth="20"
                    strokeDasharray={`${segment.length} ${circumference - segment.length}`}
                    strokeDashoffset={-segment.offset}
                    transform="rotate(-90 70 70)"
                />
            ))}
            <text x="70" y="66" textAnchor="middle" fontSize="12" fill="#555">{total > 0 ? formatSize(total) : '-'}</text>
            <text x="70" y="82" textAnchor="middle" fontSize="9" fill="#999">{totalLabel}</text>
        </svg>
    );
}

function BarRow({ label, bytes, maxBytes, color = '#4a90d9', active = false, onClick, trailing }) {
    const pct = maxBytes > 0 ? Math.max(bytes > 0 ? 2 : 0, (bytes / maxBytes) * 100) : 0;
    return (
        <button
            type="button"
            onClick={onClick}
            className={`w-full flex items-center gap-2 px-2 py-1.5 rounded text-left ${active ? 'bg-[#eef5ff]' : 'hover:bg-[#f7f7f7]'}`}
        >
            <span className="w-[120px] shrink-0 truncate text-[11px] text-[#555]" title={label}>{label}</span>
            <span className="min-w-0 flex-1 h-[10px] rounded-full bg-[#ededed] overflow-hidden">
                <span className="block h-full rounded-full" style={{ width: `${Math.min(100, pct)}%`, background: color }} />
            </span>
            <span className="w-[72px] shrink-0 text-right font-mono text-[10px] text-[#777]">{formatSize(bytes)}</span>
            {trailing}
        </button>
    );
}

export default function RunStorageModal({ open, mode = 'run', runId = '', onClose, embedded = false }) {
    const { t } = useTranslation();
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [runData, setRunData] = useState(null);
    const [orphanData, setOrphanData] = useState(null);
    const [selectedSample, setSelectedSample] = useState('');
    const [selectedOrphans, setSelectedOrphans] = useState([]);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [fileRefreshToken, setFileRefreshToken] = useState(0);

    const load = async () => {
        setLoading(true);
        setError('');
        try {
            if (mode === 'orphans') {
                const res = await window.electronAPI?.softwareRunOrphanFolders?.();
                if (!res?.success) throw new Error(res?.error || t('softwareRunMain.storageLoadFailed'));
                setOrphanData(res);
                setSelectedOrphans([]);
            } else {
                const res = await window.electronAPI?.softwareRunStorageInfo?.(runId);
                if (!res?.success) throw new Error(res?.error || t('softwareRunMain.storageLoadFailed'));
                setRunData(res);
                setSelectedSample((res.samples || [])[0]?.sampleKey || '');
            }
        } catch (e) {
            setError(e.message || t('softwareRunMain.storageLoadFailed'));
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (!open) return;
        setRunData(null);
        setOrphanData(null);
        setSelectedOrphans([]);
        setConfirmDelete(false);
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, mode, runId]);

    const samples = runData?.samples || [];
    const totalBytes = Math.max(0, Number(runData?.totalBytes) || 0);
    const maxSampleBytes = samples.reduce((max, item) => Math.max(max, item.bytes || 0), 0);
    const activeSample = samples.find((item) => item.sampleKey === selectedSample) || samples[0] || null;
    const tasks = useMemo(() => (activeSample?.tasks || []).slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0)), [activeSample]);
    const maxTaskBytes = tasks.reduce((max, item) => Math.max(max, item.bytes || 0), 0);

    const orphanFolders = useMemo(
        () => (orphanData?.orphans || []).slice().sort((a, b) => (b.bytes || 0) - (a.bytes || 0)),
        [orphanData]
    );
    const maxOrphanBytes = orphanFolders.reduce((max, item) => Math.max(max, item.bytes || 0), 0);
    const orphanTotal = Math.max(0, Number(orphanData?.orphanBytes) || 0);
    const defaultOrphanFolders = orphanFolders.filter((item) => item.category !== 'other');
    const otherOrphanFolders = orphanFolders.filter((item) => item.category === 'other');
    const selectableOrphans = defaultOrphanFolders.filter((item) => item.deletable !== false);

    const donutItems = useMemo(() => {
        const items = samples.map((sample) => ({ key: sample.sampleKey, label: sample.sampleKey, bytes: sample.bytes || 0 }));
        if (items.length <= 8) return items;
        const sorted = items.slice().sort((a, b) => b.bytes - a.bytes);
        return [...sorted.slice(0, 7), { key: '__other__', label: t('softwareRunMain.storageOther'), bytes: sorted.slice(7).reduce((sum, item) => sum + item.bytes, 0) }];
    }, [samples, t]);

    const toggleOrphan = (item) => {
        if (item.deletable === false) return;
        setSelectedOrphans((prev) => (prev.includes(item.path) ? prev.filter((path) => path !== item.path) : [...prev, item.path]));
    };

    const renderOrphanRow = (item) => (
        <div key={item.path} className="flex items-center gap-2 px-2 py-1.5 bg-white">
            <input
                type="checkbox"
                checked={selectedOrphans.includes(item.path)}
                disabled={item.deletable === false}
                onChange={() => toggleOrphan(item)}
                className="w-3.5 h-3.5 accent-[#d9534f] disabled:opacity-30"
            />
            <BarRow
                label={item.jobName ? `${item.jobName} · ${item.name}` : item.name}
                bytes={item.bytes || 0}
                maxBytes={maxOrphanBytes}
                color={item.category === 'other' ? '#8a6d1d' : '#d99a1a'}
            />
        </div>
    );

    const handleDeleteOrphans = async () => {
        setConfirmDelete(false);
        setLoading(true);
        setError('');
        try {
            const res = await window.electronAPI?.softwareRunDeleteOrphanFolders?.(selectedOrphans);
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.orphanDeleteFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('softwareRunMain.orphanDeleteFailed'));
        } finally {
            setLoading(false);
        }
    };

    if (!open) return null;

    return (
        <div
            className={embedded
                ? 'absolute top-8 left-0 right-0 bottom-0 z-[30] bg-white flex flex-col'
                : 'absolute inset-0 z-[60] bg-black/35 flex items-center justify-center p-5'}
            onMouseDown={(event) => { if (!embedded && event.target === event.currentTarget) onClose?.(); }}
        >
            <div
                className={embedded
                    ? 'w-full h-full bg-white flex flex-col overflow-hidden'
                    : 'w-[min(880px,92vw)] h-[min(680px,88vh)] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] overflow-hidden flex flex-col'}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div className="h-11 shrink-0 px-4 bg-[#f4f4f4] border-b border-[#d8d8d8] flex items-center gap-2">
                    {embedded && (
                        <button type="button" onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded text-[#666] hover:bg-[#e0e0e0]" title={t('common.close')}>
                            <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.6"><path d="M10 3L5 8l5 5" /></svg>
                        </button>
                    )}
                    <span className="text-[13px] font-semibold text-[#333]">
                        {mode === 'orphans' ? t('softwareRunMain.orphanStorageTitle') : t('softwareRunMain.storageTitle')}
                    </span>
                    {mode === 'run' && runData?.jobName && (
                        <span className="shrink-0 max-w-[240px] truncate text-[12px] text-[#2f6fd0]" title={runData.jobName}>[{runData.jobName}]</span>
                    )}
                    {mode === 'orphans' && orphanData?.jobNames?.length > 0 && (
                        <span className="shrink-0 max-w-[220px] truncate text-[11px] text-[#2f6fd0]" title={orphanData.jobNames.join(', ')}>
                            {orphanData.jobNames.join(', ')}
                        </span>
                    )}
                    <span className="min-w-0 flex-1 truncate text-[10px] font-mono text-[#999]">{mode === 'orphans' ? orphanData?.base || '' : runData?.root || ''}</span>
                    <button type="button" onClick={() => { void load(); if (mode === 'run') setFileRefreshToken((value) => value + 1); }} disabled={loading} className="px-2 h-6 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#666] hover:bg-[#f5f5f5] disabled:opacity-50">{t('softwareRunMain.storageRefresh')}</button>
                    <button type="button" onClick={onClose} className="w-6 h-6 rounded text-[#666] hover:bg-red-500 hover:text-white">×</button>
                </div>

                <div className={`flex-1 min-h-0 p-4 ${mode === 'run' ? 'overflow-hidden flex' : 'overflow-y-auto thin-scrollbar'}`}>
                    {error && <div className="mb-3 rounded border border-[#f0c8c8] bg-[#fdecec] px-3 py-2 text-[11px] text-[#b03030]">{error}</div>}
                    {loading && !runData && !orphanData ? (
                        <div className="h-full flex items-center justify-center text-[12px] text-[#999]">{t('softwareRunMain.storageLoading')}</div>
                    ) : mode === 'orphans' ? (
                        <>
                            <div className="grid grid-cols-2 gap-3">
                                <div className="rounded border border-[#e5e5e5] bg-[#fafafa] p-3">
                                    <div className="text-[11px] text-[#888]">{t('softwareRunMain.orphanTotalSize')}</div>
                                    <div className="mt-1 text-xl font-semibold text-[#8a6d1d]">{formatSize(orphanTotal)}</div>
                                </div>
                                <div className="rounded border border-[#e5e5e5] bg-[#fafafa] p-3">
                                    <div className="text-[11px] text-[#888]">{t('softwareRunMain.orphanFolderCount')}</div>
                                    <div className="mt-1 text-xl font-semibold text-[#333]">{orphanFolders.length}</div>
                                </div>
                            </div>
                            <div className="mt-4 flex items-center justify-between gap-2">
                                <div className="text-[12px] font-medium text-[#444]">{t('softwareRunMain.orphanFolderList')}</div>
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => setSelectedOrphans(selectableOrphans.map((item) => item.path))} className="text-[11px] text-[#4a90d9] hover:underline">{t('softwareRunMain.storageSelectAll')}</button>
                                    <button type="button" onClick={() => setSelectedOrphans([])} className="text-[11px] text-[#999] hover:underline">{t('softwareRunMain.storageClear')}</button>
                                    <button type="button" disabled={selectedOrphans.length === 0 || loading} onClick={() => setConfirmDelete(true)} className="px-2.5 h-7 rounded bg-[#d9534f] text-white text-[11px] disabled:opacity-40">{t('softwareRunMain.orphanDeleteSelected', { count: selectedOrphans.length })}</button>
                                </div>
                            </div>
                            <div className="mt-2 rounded border border-[#e5e5e5] overflow-hidden">
                                {orphanFolders.length === 0 ? (
                                    <div className="px-3 py-6 text-center text-[11px] text-[#999]">{t('softwareRunMain.orphanRunsNone')}</div>
                                ) : (
                                    <>
                                        <div className="px-2 py-1.5 bg-[#fafafa] border-b border-[#eee] text-[11px] font-medium text-[#777]">
                                            {t('softwareRunMain.orphanCategoryDefault')}
                                        </div>
                                        {defaultOrphanFolders.length === 0
                                            ? <div className="px-3 py-2 text-[11px] text-[#aaa]">{t('softwareRunMain.orphanCategoryEmpty')}</div>
                                            : defaultOrphanFolders.map(renderOrphanRow)}
                                        {otherOrphanFolders.length > 0 && (
                                            <>
                                                <div className="px-2 py-1.5 bg-[#fafafa] border-y border-[#eee] text-[11px] font-medium text-[#777]">
                                                    {t('softwareRunMain.orphanCategoryOther')}
                                                </div>
                                                {otherOrphanFolders.map(renderOrphanRow)}
                                            </>
                                        )}
                                    </>
                                )}
                            </div>
                        </>
                    ) : (
                        <RunFileOrganizer runId={runId} storage={runData} refreshToken={fileRefreshToken} onChanged={() => { void load(); }} />
                    )}
                </div>

                <div className="h-11 shrink-0 px-4 border-t border-[#e5e5e5] bg-[#fafafa] flex items-center justify-end">
                    <button type="button" onClick={onClose} className="px-3 h-7 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#666] hover:bg-[#f2f2f2]">{t('common.close')}</button>
                </div>
            </div>

            {confirmDelete && (
                <ConfirmDialog
                    title={t('softwareRunMain.orphanDeleteTitle')}
                    message={t('softwareRunMain.orphanDeleteConfirm', { count: selectedOrphans.length })}
                    confirmText={t('softwareRunMain.orphanDeleteAction')}
                    danger
                    onCancel={() => setConfirmDelete(false)}
                    onConfirm={() => { void handleDeleteOrphans(); }}
                />
            )}
        </div>
    );
}
