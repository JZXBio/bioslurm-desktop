import { useCallback, useEffect, useMemo, useState } from 'react';

function Section({ title, children, extra }) {
    return (
        <div className="rounded-lg border border-[#e0e0e0] bg-white overflow-hidden">
            <div className="flex items-center justify-between px-3 py-2 bg-[#f7f7f7] border-b border-[#e8e8e8]">
                <span className="text-[12px] font-semibold text-[#555]">{title}</span>
                {extra}
            </div>
            <div className="p-3">{children}</div>
        </div>
    );
}

function InfoRow({ label, value }) {
    return (
        <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2 text-[11px] py-1 border-b border-[#f3f3f3] last:border-b-0">
            <span className="text-[#999]">{label}</span>
            <span className="text-[#555] break-all font-mono">{value || '-'}</span>
        </div>
    );
}

function parseSlurmPartitions(text) {
    return String(text || '').split(/\r?\n/).filter(Boolean).map((line) => {
        const [name, avail, nodes, cpus, memory] = line.split('|');
        return { name, avail, nodes, cpus, memory };
    });
}

export default function ServerConfigPanel({ server }) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [sysInfo, setSysInfo] = useState(null);
    const [serverText, setServerText] = useState('');
    const [slurmText, setSlurmText] = useState('');
    const [partitions, setPartitions] = useState([]);
    const [jobs, setJobs] = useState([]);
    const [runs, setRuns] = useState([]);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const [cached, serverInfo, slurmVersion, partitionInfo, queueInfo, runList] = await Promise.all([
                window.electronAPI.sshGetSysInfoCached?.().catch(() => null),
                window.electronAPI.sshExec?.("hostname; uname -sr; nproc; free -h | head -2; df -h / | tail -1; uptime").catch(() => null),
                window.electronAPI.sshExec?.("sinfo -V 2>/dev/null || scontrol -V 2>/dev/null").catch(() => null),
                window.electronAPI.sshExec?.("sinfo -h -o '%P|%a|%D|%c|%m' 2>/dev/null").catch(() => null),
                window.electronAPI.sshExec?.("squeue -h -o '%j|%T|%C|%P|%u' 2>/dev/null").catch(() => null),
                window.electronAPI.runList?.(server?.user_uuid || '').catch(() => null),
            ]);
            const info = cached?.success ? cached.sysInfo : (await window.electronAPI.sshGetSysInfo?.().catch(() => null))?.sysInfo;
            setSysInfo(info || null);
            setServerText(String(serverInfo?.stdout || serverInfo?.stderr || '').trim());
            setSlurmText(String(slurmVersion?.stdout || slurmVersion?.stderr || '').trim());
            setPartitions(parseSlurmPartitions(partitionInfo?.stdout || ''));
            setJobs((queueInfo?.stdout || '').split(/\r?\n/).filter(Boolean).map((line) => {
                const [name, state, cpus, partition, user] = line.split('|');
                return { name, state, cpus, partition, user };
            }));
            setRuns(Array.isArray(runList?.runs) ? runList.runs : []);
            if (!info && !serverInfo?.stdout) setError('无法读取服务器信息');
        } catch (e) {
            setError(e.message || '读取服务器信息失败');
        } finally {
            setLoading(false);
        }
    }, [server]);

    useEffect(() => { load(); }, [load]);

    const runStats = useMemo(() => {
        const active = runs.filter((run) => ['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(run.status)).length;
        const failed = runs.filter((run) => run.status === 'failed').length;
        return { total: runs.length, active, failed };
    }, [runs]);

    return (
        <div className="h-full min-h-0 overflow-y-auto thin-scrollbar bg-[#f5f5f5] p-3 flex flex-col gap-3">
            <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-[#555]">服务器配置</span>
                <span className="text-[10px] text-[#999]">{server ? `${server.username || ''}@${server.host || ''}` : '当前服务器'}</span>
                <button type="button" disabled={loading} onClick={load} className="ml-auto px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-50">
                    {loading ? '刷新中...' : '刷新'}
                </button>
            </div>
            {error && <div className="rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}

            <Section title="服务器信息">
                <div className="grid grid-cols-2 gap-x-6">
                    <InfoRow label="主机名" value={sysInfo?.hostname || server?.host} />
                    <InfoRow label="用户" value={server?.username} />
                    <InfoRow label="操作系统" value={sysInfo?.os ? `${sysInfo.os.name || ''} ${sysInfo.os.version || ''}`.trim() : ''} />
                    <InfoRow label="内核" value={sysInfo?.os?.kernel} />
                    <InfoRow label="CPU" value={sysInfo?.cpuModel} />
                    <InfoRow label="核心数" value={sysInfo?.cores} />
                    <InfoRow label="Shell" value={sysInfo?.shell} />
                    <InfoRow label="时区" value={sysInfo?.timezone} />
                </div>
                {serverText && <pre className="mt-2 max-h-[130px] overflow-auto thin-scrollbar rounded bg-[#1f2937] text-[#d1d5db] text-[10px] leading-4 p-2 whitespace-pre-wrap">{serverText}</pre>}
            </Section>

            <Section title="Slurm 信息">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#555]">
                    <span>版本：<span className="font-mono text-[#333]">{slurmText || '-'}</span></span>
                </div>
                {partitions.length > 0 ? (
                    <div className="mt-2 overflow-x-auto">
                        <div className="grid grid-cols-[1fr_60px_60px_60px_80px] gap-2 px-2 py-1 bg-[#fafafa] text-[10px] text-[#888]">
                            <span>分区</span><span>可用</span><span>节点</span><span>CPU</span><span>内存</span>
                        </div>
                        {partitions.map((part) => (
                            <div key={part.name} className="grid grid-cols-[1fr_60px_60px_60px_80px] gap-2 px-2 py-1 text-[10px] text-[#555] border-t border-[#f0f0f0]">
                                <span className="font-mono">{part.name}</span><span>{part.avail}</span><span>{part.nodes}</span><span>{part.cpus}</span><span>{part.memory}</span>
                            </div>
                        ))}
                    </div>
                ) : <div className="mt-2 text-[10px] text-[#999]">未检测到 Slurm 分区信息（可能未安装 Slurm 或当前节点不是提交节点）</div>}
            </Section>

            <Section title="当前 Slurm 队列" extra={<span className="text-[10px] text-[#999]">{jobs.length} 项</span>}>
                {jobs.length === 0 ? <div className="text-[10px] text-[#999]">暂无作业</div> : (
                    <div className="max-h-[180px] overflow-y-auto thin-scrollbar">
                        {jobs.map((job, index) => (
                            <div key={`${job.name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_70px_50px_70px] gap-2 px-1 py-1 text-[10px] border-b border-[#f3f3f3] last:border-b-0">
                                <span className="truncate font-mono text-[#555]">{job.name}</span>
                                <span className="text-[#888]">{job.state}</span>
                                <span className="text-[#888]">{job.cpus} CPU</span>
                                <span className="truncate text-[#888]">{job.partition}</span>
                            </div>
                        ))}
                    </div>
                )}
            </Section>

            <Section title="配置使用信息">
                <div className="grid grid-cols-3 gap-2">
                    <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">运行记录</div><div className="text-[16px] font-mono text-[#333]">{runStats.total}</div></div>
                    <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">进行中</div><div className="text-[16px] font-mono text-[#2f6fd0]">{runStats.active}</div></div>
                    <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">失败</div><div className="text-[16px] font-mono text-[#b03030]">{runStats.failed}</div></div>
                </div>
                <div className="mt-2 text-[10px] text-[#999]">Slurm 使用信息来自当前连接节点的 sinfo / squeue；运行统计来自本地运行数据库。</div>
            </Section>
        </div>
    );
}
