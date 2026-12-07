// src/components/Navigate/ServerConfig/ServerMetrics.jsx
import { useLayoutEffect, useRef, useState } from 'react';
import i18n from '../../../i18n';
import { useTranslation } from 'react-i18next';
import { useVirtualizer } from '@tanstack/react-virtual';
import { formatMetricBytes, formatRate } from './metrics';

function UsageBar({ percent, danger = 80 }) {
    const value = Math.max(0, Math.min(100, Number(percent) || 0));
    return (
        <div className="h-1.5 rounded-full bg-[#ececec] overflow-hidden">
            <div
                className={`h-full rounded-full ${value > danger ? 'bg-[#d9534f]' : 'bg-[#4a90d9]'}`}
                style={{ width: `${value}%` }}
            />
        </div>
    );
}

function MetricCard({ label, value, hint, children }) {
    return (
        <div className="rounded-lg bg-[#f7f9fc] border border-[#e8edf5] p-2.5">
            <div className="text-[11px] text-[#999]">{label}</div>
            <div className="text-[16px] font-mono text-[#333]">{value}</div>
            {children}
            {hint && <div className="text-[11px] text-[#999] mt-0.5">{hint}</div>}
        </div>
    );
}

export function SystemMetricsContent({ metrics }) {
    const { t } = useTranslation();
    if (!metrics) return <div className="text-[11px] text-[#999]">{t('serverMetrics.noMetrics')}</div>;
    const { memory, load, cpu } = metrics;
    const uptimeHours = Math.floor((Number(metrics.uptimeSeconds) || 0) / 3600);
    const uptimeDays = Math.floor(uptimeHours / 24);
    const maxCore = cpu?.cores?.reduce((max, core) => Math.max(max, core.usage), 0) || 0;
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <MetricCard
                    label={t('serverMetrics.memory')}
                    value={`${memory?.usedPercent ?? 0}%`}
                    hint={t('serverMetrics.memoryHint', { available: formatMetricBytes(memory?.available), total: formatMetricBytes(memory?.total), cached: formatMetricBytes(memory?.cached), swap: memory?.swapTotal ? t('serverMetrics.swap', { percent: memory.swapPercent }) : '' })}
                >
                    <div className="mt-1"><UsageBar percent={memory?.usedPercent} /></div>
                </MetricCard>
                <MetricCard
                    label={t('serverMetrics.cpuUsage')}
                    value={`${cpu?.usage ?? 0}%`}
                    hint={t('serverMetrics.cpuHint', { iowait: cpu?.iowait ?? 0, cores: cpu?.cores?.length || 0 })}
                >
                    <div className="mt-1"><UsageBar percent={cpu?.usage} /></div>
                </MetricCard>
                <MetricCard
                    label={t('serverMetrics.load')}
                    value={`${load?.one ?? 0} / ${load?.five ?? 0} / ${load?.fifteen ?? 0}`}
                    hint={t('serverMetrics.loadHint', { running: load?.running || 0, processes: load?.processes || 0 })}
                />
                <MetricCard
                    label={t('serverMetrics.uptime')}
                    value={uptimeDays > 0 ? t('serverMetrics.uptimeDays', { days: uptimeDays }) : t('serverMetrics.uptimeHours', { hours: uptimeHours })}
                    hint={uptimeDays > 0 ? t('serverMetrics.uptimeHours', { hours: uptimeHours % 24 }) : ''}
                />
            </div>
            {cpu?.cores?.length > 0 && (
                <div>
                    <div className="flex items-center gap-2 mb-1 text-[11px] text-[#666]">
                        <span>{t('serverMetrics.perCore')}</span>
                        <span className="text-[#999]">{t('serverMetrics.perCoreHint', { max: maxCore, cores: cpu.cores.length })}</span>
                    </div>
                    <div className="flex flex-wrap gap-1 max-h-[200px] overflow-y-auto thin-scrollbar pr-1">
                        {cpu.cores.map((core) => {
                            const percent = Math.max(0, Math.min(100, Number(core.usage) || 0));
                            const waterClass = percent >= 80
                                ? 'bg-[#e05a4f]'
                                : percent >= 60
                                    ? 'bg-[#e6a23c]'
                                    : 'bg-[#4a90d9]';
                            return (
                                <div
                                    key={core.name}
                                    className="group relative w-8 h-8 shrink-0 rounded-[3px] border border-[#dbe3ec] bg-[#eef2f7] overflow-hidden"
                                    title={`${core.name} ${percent}%${core.iowait > 0 ? ` · iowait ${core.iowait}%` : ''}`}
                                >
                                    <div
                                        className={`absolute left-0 right-0 bottom-0 transition-[height] duration-500 ${waterClass}`}
                                        style={{ height: `${percent}%` }}
                                    />
                                    <span
                                        className="absolute inset-0 flex items-center justify-center text-[10px] font-mono font-medium text-white"
                                        style={{ textShadow: '0 1px 2px rgba(0,0,0,0.55)' }}
                                    >
                                        {percent}
                                    </span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}
        </div>
    );
}

export function NetworkMetricsContent({ metrics }) {
    const { t } = useTranslation();
    const interfaces = metrics?.interfaces || [];
    if (interfaces.length === 0) return <div className="text-[11px] text-[#999]">{t('serverMetrics.noNetDev')}</div>;
    return (
        <div className="overflow-x-auto">
            <div className="grid grid-cols-[minmax(0,1fr)_90px_90px_100px_100px] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                <span>{t('serverMetrics.nic')}</span><span>{t('serverMetrics.receive')}</span><span>{t('serverMetrics.send')}</span><span>{t('serverMetrics.errorsDrops')}</span><span>{t('serverMetrics.link')}</span>
            </div>
            {interfaces.map((item) => {
                const errors = item.rxErrors + item.txErrors;
                const drops = item.rxDrops + item.txDrops;
                return (
                    <div key={item.name} className="grid grid-cols-[minmax(0,1fr)_90px_90px_100px_100px] gap-2 px-2 py-1 text-[11px] border-t border-[#f0f0f0] items-center">
                        <span className="truncate font-mono text-[#555]">{item.name}</span>
                        <span className="text-[#2f7d4a]">{formatRate(item.rxBytesPerSec)}</span>
                        <span className="text-[#2f6fd0]">{formatRate(item.txBytesPerSec)}</span>
                        <span className={errors + drops > 0 ? 'text-[#b03030]' : 'text-[#888]'}>{errors} / {drops}</span>
                        <span className="truncate text-[#888]">
                            {item.state || '-'}{item.speed ? ` · ${item.speed}Mb/s` : ''}{item.mtu ? ` · MTU ${item.mtu}` : ''}
                        </span>
                    </div>
                );
            })}
        </div>
    );
}

export function DiskMetricsContent({ metrics }) {
    const { t } = useTranslation();
    const disks = metrics?.disks || [];
    const mounts = metrics?.sharedMounts || [];
    return (
        <div className="flex flex-col gap-3">
            {disks.length === 0 ? (
                <div className="text-[11px] text-[#999]">{t('serverMetrics.noDiskstats')}</div>
            ) : (
                <div className="overflow-x-auto">
                    <div className="grid grid-cols-[minmax(0,1fr)_82px_82px_60px_64px_64px_100px] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                        <span>{t('serverMetrics.device')}</span><span>{t('serverMetrics.read')}</span><span>{t('serverMetrics.write')}</span><span>IOPS</span><span>await</span><span>aqu-sz</span><span>{t('serverMetrics.busy')}</span>
                    </div>
                    {disks.map((disk) => (
                        <div key={disk.name} className="grid grid-cols-[minmax(0,1fr)_82px_82px_60px_64px_64px_100px] gap-2 px-2 py-1 text-[11px] border-t border-[#f0f0f0] items-center">
                            <span className="truncate font-mono text-[#555]">{disk.name}</span>
                            <span className="text-[#2f7d4a]">{formatRate(disk.readBytesPerSec)}</span>
                            <span className="text-[#2f6fd0]">{formatRate(disk.writeBytesPerSec)}</span>
                            <span className="text-[#888]">{disk.iops}</span>
                            <span className="text-[#888]">{Number(disk.awaitMs).toFixed(1)} ms</span>
                            <span className="text-[#888]">{Number(disk.queue).toFixed(2)}</span>
                            <div>
                                <div className="flex items-center gap-1">
                                    <UsageBar percent={disk.util} />
                                    <span className={`w-8 text-right ${disk.util > 80 ? 'text-[#b03030]' : 'text-[#888]'}`}>{Math.round(disk.util)}%</span>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}
            <div>
                <div className="text-[11px] text-[#888] mb-1">{t('serverMetrics.sharedMounts')}</div>
                {mounts.length === 0 ? (
                    <div className="text-[11px] text-[#999]">{t('serverMetrics.noShared')}</div>
                ) : mounts.map((mount) => (
                    <div key={`${mount.mount}-${mount.type}`} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#fafafa] text-[11px] mb-1">
                        <span className="truncate font-mono text-[#555]">{mount.mount}</span>
                        <span className="shrink-0 text-[#4a90d9]">{mount.type}</span>
                    </div>
                ))}
            </div>
        </div>
    );
}

export function SlurmMetricsContent({ metrics }) {
    const { t } = useTranslation();
    const slurm = metrics?.slurm;
    if (!slurm || (Object.keys(slurm.nodeStates || {}).length === 0 && !slurm.queue)) {
        return <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noSlurmMetrics')}</div>;
    }
    const nodeStates = slurm.nodeStates || {};
    const queue = slurm.queue || { running: 0, pending: 0, reasons: {} };
    const partitions = slurm.partitions || [];
    const reasons = Object.entries(queue.reasons || {}).sort((a, b) => b[1] - a[1]);
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <MetricCard label={t('serverMetricsMore.totalNodes')} value={metrics?.totalSlurmNodes ?? 0} />
                <MetricCard label={t('serverMetricsMore.partitions')} value={partitions.length} />
                <MetricCard label={t('serverMetricsMore.runningJobs')} value={queue.running ?? 0} />
                <MetricCard label={t('serverMetricsMore.pendingJobs')} value={queue.pending ?? 0} />
            </div>
            <div>
                <div className="text-[11px] text-[#888] mb-1">{t('serverMetricsMore.nodeStatus')}</div>
                <div className="flex flex-wrap gap-1.5">
                    {Object.entries(nodeStates).length === 0 ? (
                        <span className="text-[11px] text-[#999]">{t('serverMetricsMore.noData')}</span>
                    ) : Object.entries(nodeStates).map(([state, count]) => (
                        <span key={state} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#fafafa] border border-[#eee] text-[11px]">
                            <span className="text-[#888]">{state}</span>
                            <span className="font-mono text-[#333]">{count}</span>
                        </span>
                    ))}
                </div>
            </div>
            {reasons.length > 0 && (
                <div>
                    <div className="text-[11px] text-[#888] mb-1">{t('serverMetricsMore.pendingReasons')}</div>
                    <div className="flex flex-wrap gap-1.5">
                        {reasons.map(([reason, count]) => (
                            <span key={reason} className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#fff7e8] border border-[#f1d7ab] text-[11px]">
                                <span className="text-[#a66a12]">{reason === 'Unknown' ? i18n.t('miscUi.unknown') : reason}</span>
                                <span className="font-mono text-[#333]">{count}</span>
                            </span>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

export function ProcessMetricsContent({ metrics, containerRef, selectedPid, onSelectPid }) {
    const { t } = useTranslation();
    const processes = metrics?.processes || [];
    const [tableMaxHeight, setTableMaxHeight] = useState(0);
    const wrapperRef = useRef(null);
    const parentRef = useRef(null);
    const rowVirtualizer = useVirtualizer({
        count: processes.length,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 25,
        overscan: 12,
    });
    const virtualRows = rowVirtualizer.getVirtualItems();

    useLayoutEffect(() => {
        const updateHeight = () => {
            const container = containerRef?.current || wrapperRef.current?.closest('.overflow-y-auto');
            const body = parentRef.current;
            if (!container || !body) return;
            const bottom = container.getBoundingClientRect().bottom;
            const top = body.getBoundingClientRect().top;
            setTableMaxHeight(Math.max(160, Math.floor(bottom - top - 12)));
        };
        const frame = requestAnimationFrame(updateHeight);
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null;
        if (observer) {
            if (containerRef?.current) observer.observe(containerRef.current);
            if (wrapperRef.current) observer.observe(wrapperRef.current);
            if (parentRef.current) observer.observe(parentRef.current);
        }
        window.addEventListener('resize', updateHeight);
        return () => {
            cancelAnimationFrame(frame);
            observer?.disconnect();
            window.removeEventListener('resize', updateHeight);
        };
    }, [containerRef, processes.length]);

    if (processes.length === 0) return <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noProcesses')}</div>;

    return (
        <div
            ref={wrapperRef}
            className="overflow-x-auto thin-scrollbar"
            onClick={(event) => { if (!event.target.closest('[data-process-row]')) onSelectPid?.(''); }}
        >
            <div className="min-w-[720px]">
                <div className="grid grid-cols-[58px_minmax(90px,0.7fr)_56px_56px_80px_70px_minmax(0,2fr)] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                    <span>{t('serverMetricsMore.pid')}</span><span>{t('serverMetricsMore.user')}</span><span>CPU</span><span>{t('serverMetricsMore.memory')}</span><span>RSS</span><span>{t('serverMetricsMore.runtime')}</span><span>{t('serverMetricsMore.command')}</span>
                </div>
                <div ref={parentRef} className="overflow-y-auto overflow-x-hidden thin-scrollbar" style={{ maxHeight: tableMaxHeight ? `${tableMaxHeight}px` : '420px' }}>
                    <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, position: 'relative' }}>
                        {virtualRows.map((virtualItem) => {
                            const item = processes[virtualItem.index];
                            if (!item) return null;
                            const selected = String(selectedPid) === String(item.pid);
                            return (
                                <div
                                    key={`${item.pid}-${virtualItem.index}`}
                                    data-process-row="true"
                                    onClick={() => onSelectPid?.(String(item.pid))}
                                    className={`absolute left-0 right-0 grid grid-cols-[58px_minmax(90px,0.7fr)_56px_56px_80px_70px_minmax(0,2fr)] gap-2 px-2 text-[11px] border-b border-[#f0f0f0] items-center cursor-pointer ${selected ? 'bg-[#cfe3fb]' : 'hover:bg-[#f5f8fc]'}`}
                                    style={{
                                        height: `${virtualItem.size}px`,
                                        transform: `translateY(${virtualItem.start}px)`,
                                    }}
                                >
                                    <span className="font-mono text-[#555]">{item.pid}</span>
                                    <span className="truncate text-[#888]">{item.user}</span>
                                    <span className={item.cpu > 50 ? 'text-[#b03030]' : 'text-[#888]'}>{item.cpu.toFixed(1)}%</span>
                                    <span className="text-[#888]">{item.mem.toFixed(1)}%</span>
                                    <span className="text-[#888]">{formatMetricBytes(item.rssKb * 1024)}</span>
                                    <span className="text-[#888]">{item.etime}</span>
                                    <span className="truncate font-mono text-[#555]" title={item.command}>{item.command}</span>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
}

export function FirewallMetricsContent({ metrics }) {
    const { t } = useTranslation();
    const firewall = metrics?.firewall;
    if (!firewall || firewall.manager === 'none') {
        return <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noFirewall')}</div>;
    }
    const statusText = firewall.status === 'active' ? t('serverMetricsMore.running') : firewall.status === 'inactive' ? t('serverMetricsMore.inactive') : t('serverMetricsMore.unknown');
    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-[11px]">
                <span className="text-[#888]">{t('serverMetricsMore.tool')}</span>
                <span className="font-mono text-[#555]">{firewall.manager}</span>
                <span className={`inline-flex px-1.5 py-[1px] rounded-full border text-[11px] ${firewall.status === 'active' ? 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' : 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]'}`}>{statusText}</span>
            </div>
            <pre className="max-h-[420px] overflow-auto thin-scrollbar rounded border border-[#ececec] bg-[#fafafa] text-[#555] text-[11px] leading-4 p-2 whitespace-pre-wrap font-mono">{firewall.text || t('serverMetricsMore.noOutput')}</pre>
            <div className="text-[11px] text-[#999]">{t('serverMetricsMore.rootNote')}</div>
        </div>
    );
}

export function PartitionMetricsContent({ metrics }) {
    const { t } = useTranslation();
    const partitions = metrics?.slurm?.partitions || [];
    if (partitions.length === 0) return <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noPartitions')}</div>;
    const drainReasons = new Map();
    for (const entry of metrics?.slurm?.drainNodes || []) {
        for (const name of String(entry.nodes || '').split(/[,\s]+/).filter(Boolean)) {
            drainReasons.set(name, entry.reason || '');
        }
    }
    const stateClass = (state) => {
        if (state === 'idle') return 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]';
        if (state === 'alloc' || state === 'mix') return 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]';
        if (/down|drain|fail/i.test(state)) return 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]';
        return 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]';
    };
    const stateSurfaceClass = (state) => {
        if (state === 'idle') return 'bg-[#e8f7ee] border-[#c8e6d3]';
        if (state === 'alloc' || state === 'mix') return 'bg-[#e8f3ff] border-[#cfe3fb]';
        if (/down|drain|fail/i.test(state)) return 'bg-[#fdecec] border-[#f0c8c8]';
        return 'bg-[#f2f2f2] border-[#e0e0e0]';
    };
    const stateTextClass = (state) => {
        if (state === 'idle') return 'text-[#2f7d4a]';
        if (state === 'alloc' || state === 'mix') return 'text-[#2f6fd0]';
        if (/down|drain|fail/i.test(state)) return 'text-[#b03030]';
        return 'text-[#777]';
    };
    return (
        <div className="flex flex-col gap-1.5">
            {partitions.map((part, partitionIndex) => (
                <details key={part.partition} open className="rounded border border-[#e8e8e8] bg-white">
                    <summary className="grid grid-cols-[minmax(0,1.2fr)_86px_116px_74px_minmax(0,1fr)] gap-2 px-2 py-1.5 text-[11px] cursor-pointer select-none items-center">
                        <span className="font-mono text-[#333] truncate" title={part.partition}>{t('serverMetricsMore.partitionLabel', { index: partitionIndex + 1 })}{part.partition}</span>
                        <span className="text-[#888]">{t('serverMetricsMore.nodeCount')}{part.nodes}</span>
                        <span className="text-[#888]">CPU：{part.cpu || '-'}</span>
                        <span className="text-[#888]">{t('serverMetricsMore.status')}{part.avail || '-'}</span>
                        <span className="flex flex-wrap gap-1 items-center">
                            <span className="text-[#999]">{t('serverMetricsMore.nodeStatusLabel')}</span>
                            {Object.entries(part.nodeStates || {}).map(([state, count]) => (
                                <span key={state} className={`inline-flex px-1 py-[1px] rounded border text-[10px] ${stateClass(state)}`}>{state} {count}</span>
                            ))}
                        </span>
                    </summary>
                    <div className="px-2 pb-2 pt-1 border-t border-[#f2f2f2]">
                        {part.nodeList?.length > 0 ? (
                            <div className="flex flex-wrap gap-1 max-h-[220px] overflow-y-auto thin-scrollbar">
                                {part.nodeList.map((node, nodeIndex) => (
                                    <span key={node.name} className={`inline-flex flex-wrap items-center gap-x-1 gap-y-0.5 px-1.5 py-1 rounded border text-[11px] text-[#333] ${stateSurfaceClass(node.state)}`}>
                                        <span className="font-mono">{t('serverMetricsMore.nodeLabel', { index: nodeIndex + 1 })}<span className="font-bold text-[#111]">{node.name}</span></span>
                                        {node.cpus > 0 && <span>CPU {node.cpus}</span>}
                                        {node.memoryMb > 0 && <span>{t('serverMetricsMore.memoryLabel', { value: formatMetricBytes(Number(node.memoryMb) * 1024 * 1024) })}</span>}
                                        {node.gres && node.gres !== '(null)' && (
                                            <span>GPU {String(node.gres).replace(/^gpu:/i, '')}</span>
                                        )}
                                        <span className={stateTextClass(node.state)}>{node.state}</span>
                                        {drainReasons.get(node.name) && (
                                            <span className="text-[#a66a12]">{drainReasons.get(node.name)}</span>
                                        )}
                                    </span>
                                ))}
                            </div>
                        ) : <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noNodeDetails')}</div>}
                    </div>
                </details>
            ))}
        </div>
    );
}

export function GpuAllocationContent({ metrics }) {
    const { t } = useTranslation();
    const summary = metrics?.slurm?.gpuSummary || { nodes: 0, total: 0, used: 0, free: 0 };
    const nodes = metrics?.slurm?.gpuNodes || [];
    if (nodes.length === 0) return <div className="text-[11px] text-[#999]">{t('serverMetricsMore.noGpuNodes')}</div>;
    const stateClass = (state) => {
        const text = String(state || '').toUpperCase();
        if (/DOWN|DRAIN|FAIL|NOT_RESPONDING/.test(text)) return 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]';
        if (/MIXED|ALLOC/.test(text)) return 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]';
        return 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]';
    };
    return (
        <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                <MetricCard label={t('serverMetricsMore.gpuNodes')} value={summary.nodes} />
                <MetricCard label={t('serverMetricsMore.gpuTotal')} value={summary.total} />
                <MetricCard label={t('serverMetricsMore.allocated')} value={summary.used} hint={t('serverMetricsMore.freeHint', { count: summary.free })} />
                <MetricCard label={t('serverMetricsMore.idleGpu')} value={summary.free} hint={summary.total > 0 ? t('serverMetricsMore.usageHint', { percent: Math.round((summary.used / summary.total) * 100) }) : ''} />
            </div>
            <div className="overflow-x-auto">
                <div className="grid grid-cols-[minmax(150px,1fr)_90px_100px_64px_64px_64px_110px] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                    <span>{t('serverMetricsMore.node')}</span><span>{t('serverMetricsMore.nodeStatus')}</span><span>{t('serverMetricsMore.gpuType')}</span><span>{t('serverMetricsMore.total')}</span><span>{t('serverMetricsMore.allocated')}</span><span>{t('serverMetricsMore.free')}</span><span>{t('serverMetricsMore.occupancy')}</span>
                </div>
                {nodes.map((node) => {
                    const percent = node.gpuTotal > 0 ? Math.round((node.gpuUsed / node.gpuTotal) * 100) : 0;
                    return (
                        <div key={node.name} className="grid grid-cols-[minmax(150px,1fr)_90px_100px_64px_64px_64px_110px] gap-2 px-2 py-1 text-[11px] border-t border-[#f0f0f0] items-center">
                            <span className="truncate font-mono text-[#555]" title={node.name}>{node.name}</span>
                            <span>
                                <span className={`inline-flex px-1.5 py-[1px] rounded-full border text-[10px] ${stateClass(node.state)}`}>{node.state || '-'}</span>
                            </span>
                            <span className="truncate text-[#888]">{node.gpuType || '-'}</span>
                            <span className="text-[#888]">{node.gpuTotal}</span>
                            <span className="text-[#888]">{node.gpuUsed}</span>
                            <span className="text-[#888]">{node.gpuFree}</span>
                            <div className="flex items-center gap-1">
                                <UsageBar percent={percent} />
                                <span className={`w-8 text-right ${percent > 80 ? 'text-[#b03030]' : 'text-[#888]'}`}>{percent}%</span>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}

export function SlurmDrainContent({ metrics }) {
    const drains = metrics?.slurm?.drainNodes || [];
    if (drains.length === 0) return <div className="text-[11px] text-[#2f7d4a]">{i18n.t('miscUi.noDrainNodes')}</div>;
    return (
        <div className="overflow-x-auto">
            <div className="grid grid-cols-[minmax(120px,1fr)_90px_110px_minmax(0,2fr)] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                <span>{i18n.t('miscUi.node')}</span><span>{i18n.t('miscUi.status')}</span><span>{i18n.t('miscUi.cpu')}</span><span>{i18n.t('miscUi.reason')}</span>
            </div>
            {drains.map((item, index) => (
                <div key={`${item.nodes}-${index}`} className="grid grid-cols-[minmax(120px,1fr)_90px_110px_minmax(0,2fr)] gap-2 px-2 py-1 text-[11px] border-t border-[#f0f0f0] items-center">
                    <span className="truncate font-mono text-[#555]" title={item.nodes}>{item.nodes}</span>
                    <span className="text-[#b03030]">{item.state || 'drain'}</span>
                    <span className="truncate text-[#888]" title={item.cpu}>{item.cpu || '-'}</span>
                    <span className="truncate text-[#a66a12]" title={item.reason}>{item.reason || '-'}</span>
                </div>
            ))}
        </div>
    );
}
