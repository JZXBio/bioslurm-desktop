import { useCallback, useEffect, useMemo, useState } from 'react';

const TABS = [
    { key: 'system', label: '系统' },
    { key: 'network', label: '网络' },
    { key: 'storage', label: '存储' },
    { key: 'slurm', label: 'Slurm' },
    { key: 'runtime', label: '运行环境' },
    { key: 'usage', label: '使用统计' },
];

function LightText({ text, empty = '暂无输出' }) {
    if (!text) return <div className="text-[10px] text-[#999]">{empty}</div>;
    return (
        <pre className="max-h-[260px] overflow-auto thin-scrollbar rounded border border-[#ececec] bg-[#fafafa] text-[#555] text-[10px] leading-4 p-2 whitespace-pre-wrap font-mono">
            {text}
        </pre>
    );
}

function parseSystemText(text) {
    const lines = String(text || '').split(/\r?\n/).filter(Boolean);
    const result = { hostname: lines[0] || '', kernel: lines[1] || '', cores: lines[2] || '', memory: null, load: '', uptime: '' };
    const memLine = lines.find((line) => line.startsWith('Mem:'));
    if (memLine) {
        const [total, used, free, shared, buffCache, available] = memLine.replace(/^Mem:\s*/, '').trim().split(/\s+/);
        result.memory = { total, used, free, shared, buffCache, available };
    }
    const uptimeLine = lines.find((line) => line.includes('load average'));
    if (uptimeLine) {
        result.uptime = uptimeLine.replace(/\s*load average:.*$/, '').trim();
        result.load = (uptimeLine.match(/load average:\s*(.+)$/) || [])[1] || '';
    }
    return result;
}

function parseNetworkText(text) {
    const sections = {};
    let current = '';
    String(text || '').split(/\r?\n/).forEach((line) => {
        const label = line.trim();
        if (/^(IP|接口|路由|DNS):$/.test(label)) {
            current = label.slice(0, -1);
            sections[current] = [];
            return;
        }
        if (current && line.trim()) sections[current].push(line.trim());
    });
    return sections;
}

function parseStorageText(text) {
    const lines = String(text || '').split(/\r?\n/);
    const disks = [];
    const mounts = [];
    let inMounts = false;
    lines.forEach((line) => {
        if (/^挂载点:?$/.test(line.trim())) { inMounts = true; return; }
        if (inMounts) {
            if (line.trim()) mounts.push(line.trim());
            return;
        }
        const parts = line.trim().split(/\s+/);
        if (parts.length >= 7 && parts[0] !== 'Filesystem' && !parts[0].startsWith('文件系统')) {
            disks.push({
                filesystem: parts[0],
                type: parts[1],
                size: parts[2],
                used: parts[3],
                available: parts[4],
                usePercent: parts[5],
                mount: parts.slice(6).join(' '),
            });
        }
    });
    return { disks, mounts };
}

function parseRuntimeText(text) {
    const sections = {};
    let current = '';
    String(text || '').split(/\r?\n/).forEach((line) => {
        const label = line.trim();
        if (/^(Conda|Module|Apptainer|Docker|Python|PATH):$/.test(label)) {
            current = label.slice(0, -1);
            sections[current] = [];
            return;
        }
        if (current && line.trim()) sections[current].push(line.trim());
    });
    return sections;
}

function InfoRow({ label, value }) {
    return (
        <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2 text-[11px] py-1 border-b border-[#f3f3f3] last:border-b-0">
            <span className="text-[#999]">{label}</span>
            <span className="text-[#555] break-all font-mono">{value || '-'}</span>
        </div>
    );
}

function Section({ title, extra, children }) {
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

function parseSlurmPartitions(text) {
    return String(text || '').split(/\r?\n/).filter(Boolean).map((line) => {
        const [name, avail, nodes, cpus, memory] = line.split('|');
        return { name, avail, nodes, cpus, memory };
    });
}

function parseJobs(text) {
    return String(text || '').split(/\r?\n/).filter(Boolean).map((line) => {
        const [name, state, cpus, partition, user] = line.split('|');
        return { name, state, cpus, partition, user };
    });
}

export default function ServerConfigPanel({ server }) {
    const [tab, setTab] = useState('system');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [sysInfo, setSysInfo] = useState(null);
    const [systemText, setSystemText] = useState('');
    const [networkText, setNetworkText] = useState('');
    const [storageText, setStorageText] = useState('');
    const [slurmVersion, setSlurmVersion] = useState('');
    const [partitions, setPartitions] = useState([]);
    const [jobs, setJobs] = useState([]);
    const [runtimeText, setRuntimeText] = useState('');
    const [runs, setRuns] = useState([]);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const exec = (command) => window.electronAPI.sshExec?.(command).catch(() => null);
            const [cached, system, network, storage, slurmVer, partitionInfo, queueInfo, runtime, runList] = await Promise.all([
                window.electronAPI.sshGetSysInfoCached?.().catch(() => null),
                exec("hostname; uname -sr; nproc; free -h | head -2; uptime"),
                exec("echo 'IP:'; hostname -I 2>/dev/null; echo; echo '接口:'; ip -brief addr 2>/dev/null || ifconfig 2>/dev/null; echo; echo '路由:'; ip route 2>/dev/null | head -20; echo; echo 'DNS:'; cat /etc/resolv.conf 2>/dev/null | head -20"),
                exec("df -hT 2>/dev/null; echo; echo '挂载点:'; mount 2>/dev/null | head -30"),
                exec("sinfo -V 2>/dev/null || scontrol -V 2>/dev/null"),
                exec("sinfo -h -o '%P|%a|%D|%c|%m' 2>/dev/null"),
                exec("squeue -h -o '%j|%T|%C|%P|%u' 2>/dev/null"),
                exec("echo 'Conda:'; command -v conda && conda --version 2>/dev/null; echo; echo 'Module:'; command -v module && module --version 2>&1 | head -2; echo; echo 'Apptainer:'; command -v apptainer && apptainer --version 2>/dev/null; echo; echo 'Docker:'; command -v docker && docker --version 2>/dev/null; echo; echo 'Python:'; command -v python3 && python3 --version 2>/dev/null; echo; echo 'PATH:'; echo \"$PATH\""),
                window.electronAPI.runList?.(server?.user_uuid || '').catch(() => null),
            ]);
            const info = cached?.success ? cached.sysInfo : (await window.electronAPI.sshGetSysInfo?.().catch(() => null))?.sysInfo;
            setSysInfo(info || null);
            setSystemText(String(system?.stdout || system?.stderr || '').trim());
            setNetworkText(String(network?.stdout || network?.stderr || '').trim());
            setStorageText(String(storage?.stdout || storage?.stderr || '').trim());
            setSlurmVersion(String(slurmVer?.stdout || slurmVer?.stderr || '').trim());
            setPartitions(parseSlurmPartitions(partitionInfo?.stdout || ''));
            setJobs(parseJobs(queueInfo?.stdout || ''));
            setRuntimeText(String(runtime?.stdout || runtime?.stderr || '').trim());
            setRuns(Array.isArray(runList?.runs) ? runList.runs : []);
            if (!info && !system?.stdout) setError('无法读取服务器信息');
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
        const completed = runs.filter((run) => run.status === 'completed').length;
        return { total: runs.length, active, failed, completed };
    }, [runs]);

    const systemDetails = useMemo(() => parseSystemText(systemText), [systemText]);
    const networkSections = useMemo(() => parseNetworkText(networkText), [networkText]);
    const storageDetails = useMemo(() => parseStorageText(storageText), [storageText]);
    const runtimeSections = useMemo(() => parseRuntimeText(runtimeText), [runtimeText]);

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

            <div className="flex flex-wrap items-center gap-1 pb-2">
                {TABS.map((item) => (
                    <button
                        key={item.key}
                        type="button"
                        onClick={() => setTab(item.key)}
                        className={`px-2.5 h-[26px] text-[11px] rounded transition-colors ${tab === item.key ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#666] border border-[#e0e0e0] hover:bg-[#f0f5fb]'}`}
                    >
                        {item.label}
                    </button>
                ))}
            </div>

            {tab === 'system' && (
                <div className="flex flex-col gap-3">
                    <Section title="系统信息">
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
                    </Section>
                    <Section title="资源概况">
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            <div className="rounded-lg bg-[#f7f9fc] border border-[#e8edf5] p-2.5">
                                <div className="text-[10px] text-[#999]">CPU 核心</div>
                                <div className="text-[18px] font-mono text-[#333]">{systemDetails.cores || sysInfo?.cores || '-'}</div>
                            </div>
                            <div className="rounded-lg bg-[#f7f9fc] border border-[#e8edf5] p-2.5">
                                <div className="text-[10px] text-[#999]">内存</div>
                                <div className="text-[18px] font-mono text-[#333]">{systemDetails.memory?.total || '-'}</div>
                                <div className="text-[10px] text-[#999]">已用 {systemDetails.memory?.used || '-'} / 可用 {systemDetails.memory?.available || '-'}</div>
                            </div>
                            <div className="rounded-lg bg-[#f7f9fc] border border-[#e8edf5] p-2.5">
                                <div className="text-[10px] text-[#999]">负载</div>
                                <div className="text-[18px] font-mono text-[#333]">{systemDetails.load || '-'}</div>
                                <div className="text-[10px] text-[#999]">1 / 5 / 15 分钟</div>
                            </div>
                            <div className="rounded-lg bg-[#f7f9fc] border border-[#e8edf5] p-2.5">
                                <div className="text-[10px] text-[#999]">运行时间</div>
                                <div className="text-[12px] font-mono text-[#333] leading-5">{systemDetails.uptime || '-'}</div>
                            </div>
                        </div>
                        <div className="mt-3 grid grid-cols-2 gap-x-6">
                            <InfoRow label="内核" value={systemDetails.kernel || sysInfo?.os?.kernel} />
                            <InfoRow label="主机名" value={systemDetails.hostname || sysInfo?.hostname} />
                        </div>
                    </Section>
                </div>
            )}

            {tab === 'network' && (
                Object.keys(networkSections).length === 0 ? (
                    <Section title="网络"><LightText text={networkText} empty="未读取到网络信息；请确认远端存在 ip/ifconfig 命令" /></Section>
                ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        {Object.entries(networkSections).map(([title, values]) => (
                            <Section key={title} title={title} extra={<span className="text-[10px] text-[#999]">{values.length}</span>}>
                                {values.length === 0 ? <div className="text-[10px] text-[#999]">无</div> : (
                                    <div className="flex flex-col gap-1">
                                        {values.map((value, index) => (
                                            <div key={`${title}-${index}`} className="text-[10px] font-mono text-[#555] bg-[#fafafa] rounded px-2 py-1 break-all">{value}</div>
                                        ))}
                                    </div>
                                )}
                            </Section>
                        ))}
                    </div>
                )
            )}

            {tab === 'storage' && (
                storageDetails.disks.length === 0 ? (
                    <Section title="磁盘与挂载"><LightText text={storageText} empty="未读取到存储信息" /></Section>
                ) : (
                    <div className="flex flex-col gap-3">
                        <Section title="磁盘" extra={<span className="text-[10px] text-[#999]">{storageDetails.disks.length} 个</span>}>
                            <div className="overflow-x-auto">
                                <div className="grid grid-cols-[minmax(0,1.5fr)_70px_70px_70px_70px_55px_minmax(0,1fr)] gap-2 px-2 py-1 bg-[#fafafa] text-[10px] text-[#888]">
                                    <span>文件系统</span><span>类型</span><span>容量</span><span>已用</span><span>可用</span><span>使用率</span><span>挂载点</span>
                                </div>
                                {storageDetails.disks.map((disk, index) => (
                                    <div key={`${disk.filesystem}-${index}`} className="grid grid-cols-[minmax(0,1.5fr)_70px_70px_70px_70px_55px_minmax(0,1fr)] gap-2 px-2 py-1 text-[10px] text-[#555] border-t border-[#f0f0f0]">
                                        <span className="truncate font-mono">{disk.filesystem}</span>
                                        <span>{disk.type}</span>
                                        <span>{disk.size}</span>
                                        <span>{disk.used}</span>
                                        <span>{disk.available}</span>
                                        <span className={parseInt(disk.usePercent, 10) >= 90 ? 'text-[#b03030]' : ''}>{disk.usePercent}</span>
                                        <span className="truncate">{disk.mount}</span>
                                    </div>
                                ))}
                            </div>
                        </Section>
                        {storageDetails.mounts.length > 0 && (
                            <Section title="挂载点" extra={<span className="text-[10px] text-[#999]">{storageDetails.mounts.length} 项</span>}>
                                <div className="max-h-[220px] overflow-y-auto thin-scrollbar flex flex-col gap-1">
                                    {storageDetails.mounts.map((mount, index) => (
                                        <div key={`${mount}-${index}`} className="text-[10px] font-mono text-[#555] bg-[#fafafa] rounded px-2 py-1 break-all">{mount}</div>
                                    ))}
                                </div>
                            </Section>
                        )}
                    </div>
                )
            )}

            {tab === 'slurm' && (
                <div className="flex flex-col gap-3">
                    <Section title="Slurm 版本">
                        <div className="text-[11px] text-[#555] font-mono">{slurmVersion || '未检测到 Slurm'}</div>
                    </Section>
                    <Section title="分区" extra={<span className="text-[10px] text-[#999]">{partitions.length} 个</span>}>
                        {partitions.length === 0 ? <div className="text-[10px] text-[#999]">未检测到分区信息</div> : (
                            <div className="overflow-x-auto">
                                <div className="grid grid-cols-[1fr_60px_60px_60px_80px] gap-2 px-2 py-1 bg-[#fafafa] text-[10px] text-[#888]">
                                    <span>分区</span><span>可用</span><span>节点</span><span>CPU</span><span>内存</span>
                                </div>
                                {partitions.map((part) => (
                                    <div key={part.name} className="grid grid-cols-[1fr_60px_60px_60px_80px] gap-2 px-2 py-1 text-[10px] text-[#555] border-t border-[#f0f0f0]">
                                        <span className="font-mono">{part.name}</span><span>{part.avail}</span><span>{part.nodes}</span><span>{part.cpus}</span><span>{part.memory}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Section>
                    <Section title="当前队列" extra={<span className="text-[10px] text-[#999]">{jobs.length} 项</span>}>
                        {jobs.length === 0 ? <div className="text-[10px] text-[#999]">暂无作业</div> : (
                            <div className="max-h-[220px] overflow-y-auto thin-scrollbar">
                                {jobs.map((job, index) => (
                                    <div key={`${job.name}-${index}`} className="grid grid-cols-[minmax(0,1fr)_70px_50px_80px] gap-2 px-1 py-1 text-[10px] border-b border-[#f3f3f3] last:border-b-0">
                                        <span className="truncate font-mono text-[#555]">{job.name}</span>
                                        <span className="text-[#888]">{job.state}</span>
                                        <span className="text-[#888]">{job.cpus} CPU</span>
                                        <span className="truncate text-[#888]">{job.partition}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Section>
                </div>
            )}

            {tab === 'runtime' && (
                Object.keys(runtimeSections).length === 0 ? (
                    <Section title="软件运行环境"><LightText text={runtimeText} empty="未检测到 Conda / Module / Apptainer / Docker / Python" /></Section>
                ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                        {Object.entries(runtimeSections).map(([title, values]) => (
                            <Section key={title} title={title}>
                                {values.length === 0 ? (
                                    <span className="text-[10px] text-[#b03030]">未安装或未加入 PATH</span>
                                ) : (
                                    <div className="flex flex-col gap-1">
                                        {values.map((value, index) => (
                                            <div key={`${title}-${index}`} className="text-[10px] font-mono text-[#555] bg-[#fafafa] rounded px-2 py-1 break-all">{value}</div>
                                        ))}
                                    </div>
                                )}
                            </Section>
                        ))}
                    </div>
                )
            )}

            {tab === 'usage' && (
                <div className="flex flex-col gap-3">
                    <Section title="运行统计">
                        <div className="grid grid-cols-4 gap-2">
                            <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">运行记录</div><div className="text-[16px] font-mono text-[#333]">{runStats.total}</div></div>
                            <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">进行中</div><div className="text-[16px] font-mono text-[#2f6fd0]">{runStats.active}</div></div>
                            <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">已完成</div><div className="text-[16px] font-mono text-[#2f7d4a]">{runStats.completed}</div></div>
                            <div className="rounded bg-[#f7f7f7] p-2"><div className="text-[10px] text-[#999]">失败</div><div className="text-[16px] font-mono text-[#b03030]">{runStats.failed}</div></div>
                        </div>
                        <div className="mt-2 text-[10px] text-[#999]">运行统计来自本地运行数据库；Slurm 队列和分区来自当前连接节点。</div>
                    </Section>
                    <Section title="最近运行" extra={<span className="text-[10px] text-[#999]">{Math.min(runs.length, 20)} 条</span>}>
                        {runs.length === 0 ? <div className="text-[10px] text-[#999]">暂无运行记录</div> : (
                            <div className="max-h-[280px] overflow-y-auto thin-scrollbar">
                                {runs.slice(0, 20).map((run) => (
                                    <div key={run.id} className="grid grid-cols-[minmax(0,1fr)_80px_130px] gap-2 px-1 py-1 text-[10px] border-b border-[#f3f3f3] last:border-b-0">
                                        <span className="truncate text-[#555]">{run.name || run.id}</span>
                                        <span className="text-[#888]">{run.status}</span>
                                        <span className="text-[#999] font-mono">{run.created_at ? new Date(run.created_at).toLocaleString() : '-'}</span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </Section>
                </div>
            )}
        </div>
    );
}
