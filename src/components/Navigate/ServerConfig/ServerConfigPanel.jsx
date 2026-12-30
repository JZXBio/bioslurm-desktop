import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../i18n';
import { useVirtualizer } from '@tanstack/react-virtual';
import { getCurrentUserUuid } from '../../../services/userService';
import { detectSlurmAvailability } from '../../../services/slurmAvailability';
import {
    NETWORK_INFO_COMMAND,
    STORAGE_INFO_COMMAND,
    BASE_METRICS_COMMAND,
    PROCESS_METRICS_COMMAND,
    FIREWALL_METRICS_COMMAND,
    SLURM_METRICS_COMMAND,
    SLURM_STATS_COMMAND,
    SQUEUE_COMMAND,
    parseBaseMetrics,
    parseProcessMetrics,
    parseFirewallMetrics,
    parseSlurmMetrics,
    parseSlurmStats,
    mergeMetrics,
} from './metrics';
import { SystemMetricsContent, NetworkMetricsContent, DiskMetricsContent, ProcessMetricsContent, FirewallMetricsContent, PartitionMetricsContent, GpuAllocationContent } from './ServerMetrics';
import VirtualLogViewer from './VirtualLogViewer';

const TABS = [
    { key: 'system', labelKey: 'serverConfig.tabs.system' },
    { key: 'network', labelKey: 'serverConfig.tabs.network' },
    { key: 'storage', labelKey: 'serverConfig.tabs.storage' },
    { key: 'diskio', labelKey: 'serverConfig.tabs.diskio' },
    { key: 'processes', labelKey: 'serverConfig.tabs.processes' },
    { key: 'firewall', labelKey: 'serverConfig.tabs.firewall' },
    { key: 'slurm', labelKey: 'serverConfig.tabs.slurm' },
    { key: 'queue', labelKey: 'serverConfig.tabs.queue' },
    { key: 'slurm-config', labelKey: 'serverConfig.tabs.slurmConfig' },
];

const GROUP_TTL = {
    sysinfo: 60000,
    base: 1500,
    network: 3000,
    storage: 5000,
    process: 2000,
    firewall: 10000,
    slurm: 3000,
    slurmStats: 3000,
    queue: 2000,
    resources: 5000,
};

const POLL_INTERVAL_MS = 5000;
const REALTIME_TABS = new Set(['system', 'network', 'diskio', 'processes', 'slurm', 'queue']);

function groupsForTab(tab) {
    switch (tab) {
        case 'system': return ['sysinfo', 'base'];
        case 'network': return ['base', 'network'];
        case 'storage': return ['storage'];
        case 'diskio': return ['base'];
        case 'processes': return ['process'];
        case 'firewall': return ['firewall'];
        case 'slurm': return ['slurm'];
        case 'queue': return ['queue', 'slurmStats'];
        case 'slurm-config': return ['resources'];
        default: return ['base'];
    }
}

const NETWORK_TITLES = {
    IP: i18n.t('serverConfigPanel.ipSection'),
    Interface: i18n.t('serverConfigPanel.interfaceSection'),
    Route: i18n.t('serverConfigPanel.routeSection'),
    DNS: i18n.t('serverConfigPanel.dnsSection'),
};

function classifyIp(value) {
    const ip = String(value || '').trim();
    if (!ip) return { label: '', cls: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]' };
    if (ip.startsWith('127.')) return { label: i18n.t('serverConfigPanel.loopback'), cls: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]' };
    if (ip.startsWith('169.254.')) return { label: i18n.t('serverConfigPanel.linkLocal'), cls: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]' };
    const first = Number(ip.split('.')[0]);
    const second = Number(ip.split('.')[1]);
    if (first === 10 || first === 192 && second === 168 || first === 172 && second >= 16 && second <= 31) {
        return { label: i18n.t('serverConfigPanel.privateNet'), cls: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]' };
    }
    return { label: i18n.t('serverConfigPanel.publicNet'), cls: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' };
}

function LightText({ text, empty = i18n.t('serverConfigPanel.noOutput') }) {
    if (!text) return <div className="text-[11px] text-[#999]">{empty}</div>;
    return (
        <pre className="max-h-[260px] overflow-auto thin-scrollbar rounded border border-[#ececec] bg-[#fafafa] text-[#555] text-[11px] leading-4 p-2 whitespace-pre-wrap font-mono">
            {text}
        </pre>
    );
}

function parseNetworkText(text) {
    const sections = {};
    let current = '';
    String(text || '').split(/\r?\n/).forEach((line) => {
        const label = line.trim();
        if (/^(IP|Interface|Route|DNS):$/.test(label)) {
            current = label.slice(0, -1);
            sections[current] = [];
            return;
        }
        if (current && line.trim()) {
            const value = line.trim();
            if (current === 'IP') {
                value.split(/\s+/).filter(Boolean).forEach((ip) => sections[current].push(ip));
            } else {
                sections[current].push(value);
            }
        }
    });
    return sections;
}

function parseStorageText(text) {
    const lines = String(text || '').split(/\r?\n/);
    const disks = [];
    const mounts = [];
    let inMounts = false;
    lines.forEach((line) => {
        if (/^Mounts:?$/.test(line.trim())) { inMounts = true; return; }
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

function InfoRow({ label, value }) {
    return (
        <div className="grid grid-cols-[100px_minmax(0,1fr)] gap-2 text-[11px] py-1 border-b border-[#f3f3f3] last:border-b-0">
            <span className="text-[#999]">{label}</span>
            <span className="text-[#555] break-all font-mono">{value || '-'}</span>
        </div>
    );
}

function Section({ title, extra, children, className = '', bodyClassName = '' }) {
    return (
        <div className={`rounded-lg border border-[#e0e0e0] bg-white overflow-hidden ${className}`}>
            <div className="flex items-center justify-between px-3 py-2 bg-[#f7f7f7] border-b border-[#e8e8e8]">
                <span className="text-[12px] font-semibold text-[#555]">{title}</span>
                {extra}
            </div>
            <div className={`p-3 ${bodyClassName}`}>{children}</div>
        </div>
    );
}

function parseJobs(text) {
    return String(text || '').split(/\r?\n/).filter(Boolean).map((line) => {
        const [
            id,
            name,
            user,
            state,
            cpus,
            nodes,
            nodelist,
            partition,
            memory,
            timeUsed,
            timeLimit,
            reason,
            priority,
            qos,
        ] = line.split('|');
        return {
            id: id || '',
            name: name || '',
            user: user || '',
            state: state || '',
            cpus: cpus || '',
            nodes: nodes || '',
            nodelist: nodelist || '',
            partition: partition || '',
            memory: memory || '',
            timeUsed: timeUsed || '',
            timeLimit: timeLimit || '',
            reason: reason || '',
            priority: priority || '',
            qos: qos || '',
        };
    });
}

function quoteShell(value) {
    return `'${String(value || '').replace(/'/g, `'\\''`)}'`;
}

function parseJobLogPaths(text) {
    const paths = new Map();
    for (const line of String(text || '').split(/\r?\n/)) {
        const match = line.trim().match(/^(StdOut|StdErr|Command)=(.+)$/);
        if (!match) continue;
        let path = match[2].trim();
        if (match[1] === 'Command') {
            path = path.split(/\s+/)[0].replace(/^["']|["']$/g, '');
        }
        if (!path || path === '/dev/null') continue;
        paths.set(path, { label: match[1], path });
    }
    return [...paths.values()];
}

export default function ServerConfigPanel({ server }) {
    const { t } = useTranslation();
    const [tab, setTab] = useState('system');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [sysInfo, setSysInfo] = useState(null);
    const [networkText, setNetworkText] = useState('');
    const [storageText, setStorageText] = useState('');
    const [slurmVersion, setSlurmVersion] = useState('');
    const [slurmAvailable, setSlurmAvailable] = useState(null);
    const [jobs, setJobs] = useState([]);
    const [slurmResources, setSlurmResources] = useState([]);
    const [resourceForm, setResourceForm] = useState({ resourceType: 'cpu', partition: '', nodes: '' });
    const [resourceSaving, setResourceSaving] = useState('');
    const [resourceMessage, setResourceMessage] = useState('');
    const [resourceMessageOk, setResourceMessageOk] = useState(false);
    const [metrics, setMetrics] = useState(null);
    const [cancelTarget, setCancelTarget] = useState(null);
    const [cancelingJobId, setCancelingJobId] = useState('');
    const [actionMessage, setActionMessage] = useState('');
    const [queueOnlyMine, setQueueOnlyMine] = useState(false);
    const [selectedQueueJobId, setSelectedQueueJobId] = useState('');
    const [selectedProcessPid, setSelectedProcessPid] = useState('');
    const [jobDetailTarget, setJobDetailTarget] = useState(null);
    const [jobDetailText, setJobDetailText] = useState('');
    const [jobDetailLoading, setJobDetailLoading] = useState(false);
    const [jobDetailError, setJobDetailError] = useState('');
    const [jobLogFiles, setJobLogFiles] = useState([]);
    const [selectedJobLog, setSelectedJobLog] = useState(null);
    const [jobLogText, setJobLogText] = useState('');
    const [jobLogLoading, setJobLogLoading] = useState(false);
    const [jobLogError, setJobLogError] = useState('');
    const [jobLogTruncated, setJobLogTruncated] = useState(false);
    const [jobLogAnchor, setJobLogAnchor] = useState(null);
    const slurmDetected = !!slurmVersion
        || slurmAvailable === true
        || !!(metrics?.capabilities?.sinfo || metrics?.capabilities?.squeue);

    useEffect(() => {
        if (!selectedJobLog) return undefined;
        const handleMouseDown = (event) => {
            if (event.target.closest?.('[data-job-log-tooltip]')) return;
            setSelectedJobLog(null);
        };
        const handleKeyDown = (event) => {
            if (event.key === 'Escape') setSelectedJobLog(null);
        };
        document.addEventListener('mousedown', handleMouseDown);
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleMouseDown);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [selectedJobLog]);

    useEffect(() => {
        if (!slurmDetected && (tab === 'queue' || tab === 'slurm-config')) setTab('slurm');
    }, [slurmDetected, tab]);

    // 打开服务器参数时自动检测 Slurm 是否可用，不再依赖先点一次 Slurm Tab。
    useEffect(() => {
        let cancelled = false;
        setSlurmAvailable(null);
        detectSlurmAvailability()
            .then((available) => {
                if (!cancelled) setSlurmAvailable(!!available);
            })
            .catch(() => {
                if (!cancelled) setSlurmAvailable(false);
            });
        return () => { cancelled = true; };
    }, [server?.id, server?.host, server?.username]);

    const queueTabRef = useRef(null);
    const queueTableRef = useRef(null);
    const [queueTableMaxHeight, setQueueTableMaxHeight] = useState(0);
    const loadInFlightRef = useRef(false);
    const pendingGroupsRef = useRef([]);
    const pendingForceRef = useRef(false);
    const lastTabRef = useRef('system');
    const autoRefreshTimerRef = useRef(null);
    const lastSnapshotRef = useRef({});
    const lastGroupLoadedRef = useRef({});
    const loadGroupsRef = useRef(null);
    const serverKeyRef = useRef('');
    const rootRef = useRef(null);
    const panelVisibleRef = useRef(true);
    const pollTimerRef = useRef(null);
    const startPollingRef = useRef(null);
    const stopPollingRef = useRef(null);

    const loadGroups = useCallback(async (groups, force = false) => {
        const requested = [...new Set((groups || []).filter((group) => GROUP_TTL[group]))];
        if (requested.length === 0) return;

        if (loadInFlightRef.current) {
            pendingGroupsRef.current = [...new Set([...pendingGroupsRef.current, ...requested])];
            if (force) pendingForceRef.current = true;
            return;
        }

        const serverKey = String(server?.id || server?.uuid || `${server?.host || ''}:${server?.username || ''}`);
        if (serverKeyRef.current !== serverKey) {
            serverKeyRef.current = serverKey;
            lastSnapshotRef.current = {};
            lastGroupLoadedRef.current = {};
        }

        const activeGroups = force
            ? requested
            : requested.filter((group) => {
                const ttl = GROUP_TTL[group] || 0;
                return Date.now() - (lastGroupLoadedRef.current[group] || 0) >= ttl;
            });
        if (activeGroups.length === 0) return;

        loadInFlightRef.current = true;
        setLoading(true);
        setError('');
        const snapshot = lastSnapshotRef.current;
        const exec = (command) => window.electronAPI.sshExec?.(command).catch(() => null);
        const run = async (command) => {
            const result = await exec(command);
            if (!result || result.success === false) return null;
            return String(result.stdout || '');
        };
        const tasks = {
            sysinfo: async () => {
                const cached = await window.electronAPI.sshGetSysInfoCached?.().catch(() => null);
                if (cached?.success) return cached.sysInfo;
                const fresh = await window.electronAPI.sshGetSysInfo?.().catch(() => null);
                return fresh?.sysInfo || null;
            },
            base: () => run(BASE_METRICS_COMMAND),
            network: () => run(NETWORK_INFO_COMMAND),
            storage: () => run(STORAGE_INFO_COMMAND),
            process: () => run(PROCESS_METRICS_COMMAND),
            firewall: () => run(FIREWALL_METRICS_COMMAND),
            slurm: () => run(SLURM_METRICS_COMMAND),
            slurmStats: () => run(SLURM_STATS_COMMAND),
            queue: () => run(SQUEUE_COMMAND),
            resources: async () => {
                const userUuid = getCurrentUserUuid() || '';
                if (!userUuid || !window.electronAPI?.slurmResourceList) return null;
                const result = await window.electronAPI.slurmResourceList(userUuid).catch(() => null);
                if (!result?.success) return null;
                return (result.resources || []).map((item) => ({
                    ...item,
                    resource_type: item.resource_type === 'gpu' ? 'gpu' : 'cpu',
                    partition: item.partition || '',
                    nodes: item.nodes || '',
                    gpus_per_node: Number(item.gpus_per_node) || 0,
                    sort_order: Number(item.sort_order) || 0,
                }));
            },
        };

        const results = {};
        try {
            await Promise.all(activeGroups.map(async (group) => {
                const task = tasks[group];
                if (!task) return;
                results[group] = await task();
            }));

            if (results.sysinfo !== undefined && results.sysinfo !== null) {
                const infoJson = JSON.stringify(results.sysinfo);
                if (infoJson !== snapshot.sysinfo) {
                    snapshot.sysinfo = infoJson;
                    setSysInfo(results.sysinfo);
                }
            }

            if (typeof results.network === 'string') {
                const networkNext = results.network.trim();
                if (networkNext !== snapshot.network) {
                    snapshot.network = networkNext;
                    setNetworkText(networkNext);
                }
            }

            if (typeof results.storage === 'string') {
                const storageNext = results.storage.trim();
                if (storageNext !== snapshot.storage) {
                    snapshot.storage = storageNext;
                    setStorageText(storageNext);
                }
            }

            if (typeof results.base === 'string' && results.base !== snapshot.base) {
                snapshot.base = results.base;
                setMetrics((prev) => mergeMetrics(prev, parseBaseMetrics(results.base)));
            }

            if (typeof results.process === 'string' && results.process !== snapshot.process) {
                snapshot.process = results.process;
                setMetrics((prev) => mergeMetrics(prev, parseProcessMetrics(results.process)));
            }

            if (typeof results.firewall === 'string' && results.firewall !== snapshot.firewall) {
                snapshot.firewall = results.firewall;
                setMetrics((prev) => mergeMetrics(prev, parseFirewallMetrics(results.firewall)));
            }

            if (typeof results.slurm === 'string' && results.slurm !== snapshot.slurm) {
                snapshot.slurm = results.slurm;
                const parsed = parseSlurmMetrics(results.slurm);
                setSlurmVersion(parsed.slurmVersion || '');
                setMetrics((prev) => mergeMetrics(prev, {
                    slurm: parsed.slurm,
                    totalSlurmNodes: parsed.totalSlurmNodes,
                }));
            }

            if (typeof results.slurmStats === 'string' && results.slurmStats !== snapshot.slurmStats) {
                snapshot.slurmStats = results.slurmStats;
                const parsed = parseSlurmStats(results.slurmStats);
                setSlurmVersion(parsed.slurmVersion || '');
                setMetrics((prev) => {
                    const oldPartitions = prev?.slurm?.partitions || [];
                    const partitions = parsed.slurm.partitions.map((part) => {
                        const old = oldPartitions.find((item) => item.partition === part.partition);
                        return old?.nodeList?.length
                            ? { ...part, nodeList: old.nodeList, nodeStates: old.nodeStates, nodes: old.nodes }
                            : part;
                    });
                    return mergeMetrics(prev, {
                        slurm: { ...parsed.slurm, partitions },
                        totalSlurmNodes: prev?.totalSlurmNodes || parsed.totalSlurmNodes,
                    });
                });
            }

            if (typeof results.queue === 'string' && results.queue !== snapshot.queue) {
                snapshot.queue = results.queue;
                setJobs(parseJobs(results.queue));
            }

            if (Array.isArray(results.resources)) {
                const resourcesJson = JSON.stringify(results.resources);
                if (resourcesJson !== snapshot.resources) {
                    snapshot.resources = resourcesJson;
                    setSlurmResources(results.resources);
                }
                setResourceMessage('');
            }

            const failed = activeGroups.filter((group) => results[group] === null);
            if (failed.length > 0) setError(t('serverConfigPanel.partialFailed'));

            activeGroups.forEach((group) => {
                if (results[group] !== null && results[group] !== undefined) {
                    lastGroupLoadedRef.current[group] = Date.now();
                }
            });
        } catch (error) {
            setError(error.message || t('serverConfigPanel.readServerFailed'));
        } finally {
            loadInFlightRef.current = false;
            setLoading(false);
            const pending = [...new Set(pendingGroupsRef.current)];
            const pendingForce = pendingForceRef.current;
            pendingGroupsRef.current = [];
            pendingForceRef.current = false;
            const stillStale = pending.filter((group) => {
                const ttl = GROUP_TTL[group] || 0;
                return pendingForce || Date.now() - (lastGroupLoadedRef.current[group] || 0) >= ttl;
            });
            if (stillStale.length > 0) {
                setTimeout(() => loadGroupsRef.current?.(stillStale, pendingForce), 50);
            }
        }
    }, [server]);

    loadGroupsRef.current = loadGroups;

    useEffect(() => { loadGroups(['sysinfo', 'base']); }, [loadGroups]);

    // 切换页面时按需刷新：只请求当前 Tab 需要的分组，并按 TTL 避免快速切换重复采集
    useEffect(() => {
        const previous = lastTabRef.current;
        lastTabRef.current = tab;
        if (previous === tab) return;
        const groups = groupsForTab(tab);
        const isStale = () => groups.some((group) => {
            const ttl = GROUP_TTL[group] || 0;
            return Date.now() - (lastGroupLoadedRef.current[group] || 0) >= ttl;
        });
        if (!isStale()) return;
        if (autoRefreshTimerRef.current) clearTimeout(autoRefreshTimerRef.current);
        autoRefreshTimerRef.current = setTimeout(() => {
            if (isStale()) loadGroupsRef.current?.(groups, false);
        }, 250);
        return () => {
            if (autoRefreshTimerRef.current) {
                clearTimeout(autoRefreshTimerRef.current);
                autoRefreshTimerRef.current = null;
            }
        };
    }, [tab]);

    // 实时页面每 5 秒轮询当前 Tab；页面不可见或窗口隐藏时停止
    useEffect(() => {
        let disposed = false;
        const stopPolling = () => {
            if (pollTimerRef.current) {
                clearInterval(pollTimerRef.current);
                pollTimerRef.current = null;
            }
        };
        const startPolling = () => {
            stopPolling();
            if (disposed) return;
            if (!REALTIME_TABS.has(tab)) return;
            if (document.visibilityState !== 'visible' || !panelVisibleRef.current) return;
            pollTimerRef.current = setInterval(() => {
                if (disposed) return;
                if (document.visibilityState !== 'visible' || !panelVisibleRef.current) return;
                if (loadInFlightRef.current) return;
                loadGroupsRef.current?.(groupsForTab(tab), true);
            }, POLL_INTERVAL_MS);
        };
        startPollingRef.current = startPolling;
        stopPollingRef.current = stopPolling;
        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') startPolling();
            else stopPolling();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        startPolling();
        return () => {
            disposed = true;
            stopPolling();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            if (startPollingRef.current === startPolling) startPollingRef.current = null;
            if (stopPollingRef.current === stopPolling) stopPollingRef.current = null;
        };
    }, [tab]);

    useEffect(() => {
        const element = rootRef.current;
        if (!element || typeof IntersectionObserver === 'undefined') return;
        const observer = new IntersectionObserver((entries) => {
            const visible = !!entries[0]?.isIntersecting;
            panelVisibleRef.current = visible;
            if (visible) startPollingRef.current?.();
            else stopPollingRef.current?.();
        }, { threshold: 0.01 });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    const networkSections = useMemo(() => parseNetworkText(networkText), [networkText]);
    const networkEntries = useMemo(
        () => Object.entries(networkSections).filter(([title]) => title !== i18n.t('serverConfigPanel.interfaceSection')),
        [networkSections]
    );
    const storageDetails = useMemo(() => parseStorageText(storageText), [storageText]);
    const currentUsername = String(server?.username || '').trim();
    const displayJobs = queueOnlyMine && currentUsername
        ? jobs.filter((job) => String(job.user || '') === currentUsername)
        : jobs;
    const displayRunning = displayJobs.filter((job) => String(job.state || '').toUpperCase() === 'RUNNING').length;
    const displayPending = displayJobs.filter((job) => String(job.state || '').toUpperCase() === 'PENDING').length;
    const queueRowVirtualizer = useVirtualizer({
        count: displayJobs.length,
        getScrollElement: () => queueTableRef.current,
        estimateSize: () => 25,
        overscan: 12,
    });
    const virtualQueueRows = queueRowVirtualizer.getVirtualItems();

    const reloadSlurmResources = async () => {
        const userUuid = getCurrentUserUuid() || '';
        if (!userUuid || !window.electronAPI?.slurmResourceList) return;
        const res = await window.electronAPI.slurmResourceList(userUuid).catch(() => null);
        if (res?.success) {
            setSlurmResources(res.resources || []);
            lastGroupLoadedRef.current.resources = Date.now();
        }
    };

    const addSlurmResource = async () => {
        const userUuid = getCurrentUserUuid() || '';
        if (!userUuid) {
            setResourceMessage(t('slurmConfig.noUser')); setResourceMessageOk(false);
            return;
        }
        if (!resourceForm.partition.trim() || !resourceForm.nodes.trim()) {
            setResourceMessage(t('slurmConfig.fillRequired')); setResourceMessageOk(false);
            return;
        }
        setResourceSaving('add');
        setResourceMessage('');
        try {
            const res = await window.electronAPI.slurmResourceAdd(userUuid, resourceForm);
            if (!res?.success) throw new Error(res?.error || t('serverConfigPanel.addFailed'));
            setResourceForm((prev) => ({ ...prev, partition: '', nodes: '' }));
            await reloadSlurmResources();
            setResourceMessage(t('slurmConfig.added')); setResourceMessageOk(true);
        } catch (error) {
            setResourceMessage(error.message || t('slurmConfig.addFailed')); setResourceMessageOk(false);
        } finally {
            setResourceSaving('');
        }
    };

    const removeSlurmResource = async (id) => {
        const userUuid = getCurrentUserUuid() || '';
        if (!userUuid) return;
        setResourceSaving(id);
        try {
            const res = await window.electronAPI.slurmResourceRemove(userUuid, id);
            if (!res?.success) throw new Error(res?.error || t('serverConfigPanel.deleteFailed'));
            await reloadSlurmResources();
            setResourceMessage('');
        } catch (error) {
            setResourceMessage(error.message || t('slurmConfig.deleteFailed')); setResourceMessageOk(false);
        } finally {
            setResourceSaving('');
        }
    };

    const moveSlurmResource = async (resourceType, index, direction) => {
        const userUuid = getCurrentUserUuid() || '';
        if (!userUuid) return;
        const group = slurmResources.filter((item) => item.resource_type === resourceType);
        const target = index + direction;
        if (target < 0 || target >= group.length) return;
        const reordered = [...group];
        [reordered[index], reordered[target]] = [reordered[target], reordered[index]];
        setResourceSaving(`move-${resourceType}`);
        try {
            const res = await window.electronAPI.slurmResourceReorder(
                userUuid,
                resourceType,
                reordered.map((item) => item.id)
            );
            if (!res?.success) throw new Error(res?.error || t('serverConfigPanel.sortFailed'));
            setSlurmResources((prev) => {
                const others = prev.filter((item) => item.resource_type !== resourceType);
                return [...others, ...reordered].sort((a, b) => {
                    if (a.resource_type !== b.resource_type) return a.resource_type === 'cpu' ? -1 : 1;
                    return Number(a.sort_order) - Number(b.sort_order);
                });
            });
            await reloadSlurmResources();
        } catch (error) {
            setResourceMessage(error.message || t('slurmConfig.reorderFailed')); setResourceMessageOk(false);
        } finally {
            setResourceSaving('');
        }
    };


    const openJobDetail = async (job) => {
        if (!job?.id) return;
        setJobDetailTarget(job);
        setJobDetailText('');
        setJobDetailError('');
        setJobDetailLoading(true);
        setJobLogFiles([]);
        setSelectedJobLog(null);
        setJobLogText('');
        setJobLogError('');
        setJobLogTruncated(false);
        try {
            const safeId = String(job.id).replace(/'/g, `'\\''`);
            const res = await window.electronAPI.sshExec?.(`scontrol show job '${safeId}' 2>&1`);
            const text = String(res?.stdout || res?.stderr || '').trim();
            if (!text) throw new Error(res?.error || t('serverConfigPanel.noJobDetail'));
            setJobDetailText(text);

            const logPaths = parseJobLogPaths(text);
            if (logPaths.length > 0) {
                const detected = await Promise.all(logPaths.map(async (entry) => {
                    const stat = await window.electronAPI.sshExec?.(`stat -c '%s' ${quoteShell(entry.path)} 2>/dev/null`).catch(() => null);
                    const size = Number(String(stat?.stdout || '').trim());
                    if (!stat || stat.success === false || !Number.isFinite(size)) return null;
                    return { ...entry, size };
                }));
                setJobLogFiles(detected.filter(Boolean));
            }
        } catch (error) {
            setJobDetailError(error.message || t('serverConfigPanel.readJobFailed'));
        } finally {
            setJobDetailLoading(false);
        }
    };

    const openWorkDir = (path) => {
        if (!path) return;
        window.dispatchEvent(new CustomEvent('bioslurm-run-open-remote-filemanager', {
            detail: { cwd: path },
        }));
    };

    const openJobLog = async (entry, event) => {
        if (!entry?.path) return;
        const rect = event?.currentTarget?.getBoundingClientRect?.();
        if (rect) {
            setJobLogAnchor({
                left: Math.min(rect.left, Math.max(16, window.innerWidth - 636)),
                top: Math.min(rect.bottom + 6, Math.max(16, window.innerHeight - 340)),
            });
        } else {
            setJobLogAnchor({ left: 60, top: 100 });
        }
        setSelectedJobLog(entry);
        setJobLogText('');
        setJobLogError('');
        setJobLogTruncated(false);
        setJobLogLoading(true);
        try {
            const MAX_LOG_BYTES = 2 * 1024 * 1024;
            const truncated = Number(entry.size) > MAX_LOG_BYTES;
            const command = truncated
                ? `tail -c ${MAX_LOG_BYTES} ${quoteShell(entry.path)}`
                : `cat ${quoteShell(entry.path)}`;
            const res = await window.electronAPI.sshExec?.(command);
            if (!res || res.success === false) {
                throw new Error(res?.stderr || res?.error || t('serverConfigPanel.readLogFailed'));
            }
            setJobLogText(String(res.stdout || ''));
            setJobLogTruncated(truncated);
        } catch (error) {
            setJobLogError(error.message || t('serverConfigPanel.readLogFailed'));
        } finally {
            setJobLogLoading(false);
        }
    };

    const confirmCancelJob = async () => {
        const job = cancelTarget;
        if (!job?.id) return;
        setCancelingJobId(String(job.id));
        setActionMessage('');
        try {
            const safeId = String(job.id).replace(/'/g, `'\\''`);
            const res = await window.electronAPI.sshExec?.(`scancel '${safeId}'`);
            if (!res || (res.code !== 0 && !res.success)) {
                throw new Error(res?.stderr || res?.error || t('serverConfigPanel.scancelFailed'));
            }
            setActionMessage(t('serverConfigPanel.jobTerminated', { id: job.id }));
            setCancelTarget(null);
            setTimeout(() => { loadGroups(['queue', 'slurm'], true); }, 1000);
        } catch (error) {
            setActionMessage(error.message || t('serverConfigPanel.terminateFailed'));
        } finally {
            setCancelingJobId('');
        }
    };

    useEffect(() => {
        if (tab !== 'queue') return;
        const updateHeight = () => {
            const tabEl = queueTabRef.current;
            const tableEl = queueTableRef.current;
            if (!tabEl || !tableEl) return;
            const rootEl = tabEl.parentElement;
            const bottom = rootEl ? rootEl.getBoundingClientRect().bottom : window.innerHeight;
            const top = tableEl.getBoundingClientRect().top;
            setQueueTableMaxHeight(Math.max(140, Math.floor(bottom - top - 12)));
        };
        const frame = requestAnimationFrame(updateHeight);
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateHeight) : null;
        if (observer) {
            if (queueTabRef.current) observer.observe(queueTabRef.current);
            if (queueTabRef.current?.parentElement) observer.observe(queueTabRef.current.parentElement);
            if (queueTableRef.current) observer.observe(queueTableRef.current);
        }
        window.addEventListener('resize', updateHeight);
        return () => {
            cancelAnimationFrame(frame);
            observer?.disconnect();
            window.removeEventListener('resize', updateHeight);
        };
    }, [tab, jobs.length, metrics, actionMessage]);

    const resourceGroups = useMemo(() => ({
        cpu: slurmResources.filter((item) => item.resource_type === 'cpu').sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
        gpu: slurmResources.filter((item) => item.resource_type === 'gpu').sort((a, b) => Number(a.sort_order) - Number(b.sort_order)),
    }), [slurmResources]);

    return (
        <div
            ref={rootRef}
            className="h-full min-h-0 overflow-y-auto thin-scrollbar bg-[#f5f5f5] p-3 flex flex-col gap-3"
            onClick={(event) => {
                if (!event.target.closest?.('[data-queue-row]')) setSelectedQueueJobId('');
                if (!event.target.closest?.('[data-process-row]')) setSelectedProcessPid('');
            }}
        >
            <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-[#555]">{t('serverConfig.title')}</span>
                <span className="text-[11px] text-[#999]">{server ? `${server.username || ''}@${server.host || ''}` : t('serverConfigSections.currentServer')}</span>
                <button type="button" disabled={loading} onClick={() => loadGroups(groupsForTab(tab), true)} className="ml-auto px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-50">
                    {loading ? `${t('common.refresh')}…` : t('common.refresh')}
                </button>
            </div>
            {error && <div className="rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}

            <div className="flex flex-wrap items-center gap-1 pb-2">
                {TABS.map((item) => {
                    const active = tab === item.key;
                    const configTab = item.key === 'slurm-config';
                    const needsSlurm = item.key === 'queue' || item.key === 'slurm-config';
                    const disabled = needsSlurm && !slurmDetected;
                    const className = active
                        ? (configTab
                            ? 'bg-[#dcecff] text-[#2f6fd0] border border-[#a9cdf5]'
                            : 'bg-[#4a90d9] text-white')
                        : (configTab
                            ? 'bg-[#eef5ff] text-[#2f6fd0] border border-[#cfe3fb] hover:bg-[#e2efff]'
                            : 'bg-white text-[#666] border border-[#e0e0e0] hover:bg-[#f0f5fb]');
                    return (
                        <button
                            key={item.key}
                            type="button"
                            disabled={disabled}
                            onClick={() => { if (!disabled) setTab(item.key); }}
                            title={disabled ? t('serverQueue.notDetected') : undefined}
                            className={`px-2.5 h-[26px] text-[11px] rounded transition-colors ${configTab ? 'ml-2' : ''} ${className} ${disabled ? 'opacity-40 cursor-not-allowed hover:bg-transparent' : ''}`}
                        >
                            {t(item.labelKey)}
                        </button>
                    );
                })}
            </div>

            {tab === 'system' && (
                <div className="flex flex-col gap-3">
                    <Section title={t('serverConfigSections.systemInfo')}>
                        <div className="grid grid-cols-2 gap-x-6">
                            <InfoRow label={t('serverConfigSections.hostname')} value={sysInfo?.hostname || server?.host} />
                            <InfoRow label={t('serverConfigSections.user')} value={server?.username} />
                            <InfoRow label={t('serverConfigSections.os')} value={sysInfo?.os ? `${sysInfo.os.name || ''} ${sysInfo.os.version || ''}`.trim() : ''} />
                            <InfoRow label={t('serverConfigSections.kernel')} value={sysInfo?.os?.kernel} />
                            <InfoRow label="CPU" value={sysInfo?.cpuModel} />
                            <InfoRow label={t('serverConfigSections.cores')} value={sysInfo?.cores} />
                            <InfoRow label="Shell" value={sysInfo?.shell} />
                            <InfoRow label={t('serverConfigSections.timezone')} value={sysInfo?.timezone} />
                        </div>
                    </Section>
                    <Section title={t('serverConfigSections.realtime')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.procSampling')}</span>}>
                        <SystemMetricsContent metrics={metrics} />
                    </Section>
                </div>
            )}

            {tab === 'network' && (
                <div className="flex flex-col gap-3">
                    <Section title={t('serverConfigSections.nicStatus')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.nicExtra')}</span>}>
                        <NetworkMetricsContent metrics={metrics} />
                    </Section>
                    {networkEntries.length === 0 ? (
                        <Section title={t('serverConfigSections.network')}><LightText text={networkText} empty={t('serverConfigSections.noNetwork')} /></Section>
                    ) : (
                        <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                            {networkEntries.map(([title, values]) => {
                                const visibleValues = title === 'DNS'
                                    ? values.filter((value) => {
                                        const line = String(value).trim();
                                        return line && !line.startsWith('#') && !line.startsWith(';');
                                    })
                                    : values;
                                return (
                                <Section key={title} title={NETWORK_TITLES[title] || title} extra={<span className="text-[11px] text-[#999]">{visibleValues.length}</span>}>
                                    {visibleValues.length === 0 ? <div className="text-[11px] text-[#999]">{t('serverConfigSections.none')}</div> : title === 'IP' ? (
                                        <div className="flex flex-col gap-1">
                                            {visibleValues.map((ip, index) => {
                                                const meta = classifyIp(ip);
                                                return (
                                                    <div key={`${title}-${index}`} className="flex items-center justify-between gap-2 bg-[#fafafa] rounded px-2 py-1">
                                                        <span className="text-[11px] font-mono text-[#555] break-all">{ip}</span>
                                                        {meta.label && (
                                                            <span className={`shrink-0 inline-flex px-1.5 py-[1px] rounded-full border text-[10px] leading-4 ${meta.cls}`}>{meta.label}</span>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="flex flex-col gap-1">
                                            {visibleValues.map((value, index) => (
                                                <div key={`${title}-${index}`} className="text-[11px] font-mono text-[#555] bg-[#fafafa] rounded px-2 py-1 break-all">{value}</div>
                                            ))}
                                        </div>
                                    )}
                                </Section>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {tab === 'storage' && (
                storageDetails.disks.length === 0 ? (
                    <Section title={t('serverConfigSections.diskMount')}><LightText text={storageText} empty={t('serverConfigSections.noStorage')} /></Section>
                ) : (
                    <div className="flex flex-col gap-3">
                        <Section title={t('serverConfigSections.disks')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.diskCount', { count: storageDetails.disks.length })}</span>}>
                            <div className="overflow-x-auto">
                                <div className="grid grid-cols-[minmax(0,1.5fr)_70px_70px_70px_70px_110px_55px_minmax(0,1fr)] gap-2 px-2 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                                    <span>{t('serverConfigSections.fs')}</span><span>{t('serverConfigSections.type')}</span><span>{t('serverConfigSections.capacity')}</span><span>{t('serverConfigSections.used')}</span><span>{t('serverConfigSections.available')}</span><span>{t('serverConfigSections.usage')}</span><span>{t('serverConfigSections.percent')}</span><span>{t('serverConfigSections.mountPoint')}</span>
                                </div>
                                {storageDetails.disks.map((disk, index) => {
                                    const percent = Math.max(0, Math.min(100, parseInt(disk.usePercent, 10) || 0));
                                    const danger = percent > 80;
                                    return (
                                        <div key={`${disk.filesystem}-${index}`} className="grid grid-cols-[minmax(0,1.5fr)_70px_70px_70px_70px_110px_55px_minmax(0,1fr)] gap-2 px-2 py-1 text-[11px] text-[#555] border-t border-[#f0f0f0] items-center">
                                            <span className="truncate font-mono">{disk.filesystem}</span>
                                            <span>{disk.type}</span>
                                            <span>{disk.size}</span>
                                            <span>{disk.used}</span>
                                            <span>{disk.available}</span>
                                            <div
                                                className="h-1.5 rounded-full bg-[#ececec] overflow-hidden"
                                                title={disk.usePercent}
                                            >
                                                <div
                                                    className={`h-full rounded-full ${danger ? 'bg-[#d9534f]' : 'bg-[#4a90d9]'}`}
                                                    style={{ width: `${percent}%` }}
                                                />
                                            </div>
                                            <span className={danger ? 'text-[#b03030] font-medium' : ''}>{disk.usePercent}</span>
                                            <span className="truncate">{disk.mount}</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </Section>
                        {storageDetails.mounts.length > 0 && (
                            <Section title={t('serverConfigSections.mounts')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.mountCount', { count: storageDetails.mounts.length })}</span>}>
                                <div className="max-h-[220px] overflow-y-auto thin-scrollbar flex flex-col gap-1">
                                    {storageDetails.mounts.map((mount, index) => (
                                        <div key={`${mount}-${index}`} className="text-[11px] font-mono text-[#555] bg-[#fafafa] rounded px-2 py-1 break-all">{mount}</div>
                                    ))}
                                </div>
                            </Section>
                        )}
                    </div>
                )
            )}
            {tab === 'diskio' && (
                <Section title={t('serverConfigSections.diskIo')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.diskIoExtra')}</span>}>
                    <DiskMetricsContent metrics={metrics} />
                </Section>
            )}

            {tab === 'processes' && (
                <Section title={t('serverConfigSections.processList')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.processExtra')}</span>}>
                    <ProcessMetricsContent
                        metrics={metrics}
                        containerRef={rootRef}
                        selectedPid={selectedProcessPid}
                        onSelectPid={setSelectedProcessPid}
                    />
                </Section>
            )}

            {tab === 'firewall' && (
                <Section title={t('serverConfigSections.firewall')} extra={<span className="text-[11px] text-[#999]">{t('serverConfigSections.firewallExtra')}</span>}>
                    <FirewallMetricsContent metrics={metrics} />
                </Section>
            )}

            {tab === 'slurm' && (
                <div className="flex flex-col gap-3">
                    <Section title={t('serverConfig.sections.partitionNodes')}>
                        <div className="text-[11px] text-[#999] font-mono mb-2">
                            {t('serverQueue.slurmVersion', { version: slurmVersion || t('serverQueue.notDetected') })}
                        </div>
                        <PartitionMetricsContent metrics={metrics} />
                    </Section>
                    <Section title={t('serverConfig.sections.gpuAllocation')} extra={<span className="text-[11px] text-[#999]">{t('serverQueue.gpuCards', { count: metrics?.slurm?.gpuSummary?.total || 0 })}</span>}>
                        <GpuAllocationContent metrics={metrics} />
                    </Section>
                </div>
            )}
            {tab === 'queue' && (
                <div
                    ref={queueTabRef}
                    className="flex flex-col gap-3"
                    onClick={(event) => { if (!event.target.closest('[data-queue-row]')) setSelectedQueueJobId(''); }}
                >
                    <Section title={t('serverConfig.sections.currentQueue')} extra={(
                        <div className="flex items-center gap-1">
                            <span className="text-[11px] text-[#999] mr-1">{t('serverQueue.jobsCount', { count: displayJobs.length })}</span>
                            <button
                                type="button"
                                onClick={() => setQueueOnlyMine(false)}
                                className={`px-1.5 py-[1px] text-[11px] rounded border ${queueOnlyMine ? 'bg-white text-[#777] border-[#d8d8d8]' : 'bg-[#4a90d9] text-white border-[#4a90d9]'}`}
                            >{t('serverConfig.queue.allUsers')}</button>
                            <button
                                type="button"
                                onClick={() => setQueueOnlyMine(true)}
                                className={`px-1.5 py-[1px] text-[11px] rounded border ${queueOnlyMine ? 'bg-[#4a90d9] text-white border-[#4a90d9]' : 'bg-white text-[#777] border-[#d8d8d8]'}`}
                            >{t('serverConfig.queue.onlyMe')}</button>
                        </div>
                    )}>
                        <div className="flex flex-nowrap items-center gap-3 text-[11px] text-[#888] mb-2 pb-2 border-b border-[#f0f0f0] overflow-x-auto thin-scrollbar whitespace-nowrap">
                            <span>Running <b className="font-mono text-[#2f7d4a]">{displayRunning}</b></span>
                            <span>Pending <b className="font-mono text-[#a66a12]">{displayPending}</b></span>
                        </div>
                        {actionMessage && <div className="mb-2 text-[11px] text-[#2f7d4a]">{actionMessage}</div>}
                        {displayJobs.length === 0 ? <div className="text-[11px] text-[#999]">{jobs.length > 0 && queueOnlyMine ? t('serverConfig.queue.noMine') : t('serverConfig.queue.noJobs')}</div> : (
                            <div className="overflow-x-auto thin-scrollbar">
                                <div className="min-w-0">
                                    <div className="grid grid-cols-[54px_minmax(55px,1.3fr)_50px_88px_40px_34px_34px_minmax(70px,1fr)_46px_44px_56px_42px_38px_minmax(70px,1.1fr)_84px] gap-1 px-1 py-1 bg-[#fafafa] text-[11px] text-[#888]">
                                        <span>{t('serverQueue.columns.jobId')}</span><span>{t('serverQueue.columns.name')}</span><span>{t('serverQueue.columns.user')}</span><span>{t('serverQueue.columns.state')}</span><span>{t('serverQueue.columns.partition')}</span><span>{t('serverQueue.columns.cpu')}</span><span>{t('serverQueue.columns.nodes')}</span><span>{t('serverQueue.columns.nodeName')}</span><span>{t('serverQueue.columns.memory')}</span><span>{t('serverQueue.columns.used')}</span><span>{t('serverQueue.columns.limit')}</span><span>{t('serverQueue.columns.priority')}</span><span>{t('serverQueue.columns.qos')}</span><span>{t('serverQueue.columns.reason')}</span><span>{t('serverQueue.columns.actions')}</span>
                                    </div>
                                    <div
                                        ref={queueTableRef}
                                        className="overflow-y-auto overflow-x-hidden thin-scrollbar"
                                        style={queueTableMaxHeight ? { maxHeight: `${queueTableMaxHeight}px` } : undefined}
                                    >
                                        <div style={{ height: `${queueRowVirtualizer.getTotalSize()}px`, position: 'relative' }}>
                                            {virtualQueueRows.map((virtualItem) => {
                                                const job = displayJobs[virtualItem.index];
                                                if (!job) return null;
                                                const state = String(job.state || '').toUpperCase();
                                                const stateClass = state === 'RUNNING'
                                                    ? 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]'
                                                    : state === 'PENDING'
                                                        ? 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]'
                                                        : /FAIL|ERROR|NODE_FAIL|TIMEOUT/.test(state)
                                                            ? 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]'
                                                            : /COMPLET/.test(state)
                                                                ? 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]'
                                                                : 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]';
                                                const isBioslurm = /^bioslurm[-_]/i.test(String(job.name || ''));
                                                const isMine = !!currentUsername && String(job.user || '') === currentUsername;
                                                const reason = String(job.reason || '').trim();
                                                const showReason = reason && reason !== 'None';
                                                const cancellable = isMine && !/^(COMPLETED|FAILED|CANCELLED|TIMEOUT|NODE_FAIL|BOOT_FAIL|OUT_OF_MEMORY|PREEMPTED)$/.test(state);
                                                const selected = String(selectedQueueJobId) === String(job.id);
                                                return (
                                                    <div
                                                        key={`${job.id}-${virtualItem.index}`}
                                                        data-queue-row="true"
                                                        onClick={() => setSelectedQueueJobId(String(job.id))}
                                                        className={`group absolute left-0 right-0 grid grid-cols-[54px_minmax(55px,1.3fr)_50px_88px_40px_34px_34px_minmax(70px,1fr)_46px_44px_56px_42px_38px_minmax(70px,1.1fr)_84px] gap-1 px-1 text-[11px] border-b border-[#f3f3f3] items-center cursor-pointer ${selected ? 'bg-[#cfe3fb]' : 'hover:bg-[#f5f8fc]'}`}
                                                        style={{
                                                            height: `${virtualItem.size}px`,
                                                            transform: `translateY(${virtualItem.start}px)`,
                                                        }}
                                                    >
                                                        <span className="truncate font-mono text-[#888]" title={job.id}>{job.id || '-'}</span>
                                                        <span className="flex items-center gap-1 min-w-0">
                                                            <span className="truncate font-mono text-[#555]" title={job.name}>{job.name || '-'}</span>
                                                            {isBioslurm && (
                                                                <span className="shrink-0 inline-flex px-1 py-[1px] rounded border text-[10px] leading-3 bg-[#eef5ff] text-[#2f6fd0] border-[#cfe3fb]">bioslurm</span>
                                                            )}
                                                        </span>
                                                        <span className="truncate text-[#888]" title={job.user || ''}>{job.user || '-'}</span>
                                                        <span>
                                                            <span title={state} className={`inline-flex max-w-full px-1.5 py-[1px] rounded-full border text-[11px] leading-4 truncate ${stateClass}`}>{state || '-'}</span>
                                                        </span>
                                                        <span className="truncate text-[#888]" title={job.partition}>{job.partition || '-'}</span>
                                                        <span className="text-[#888]">{job.cpus || '-'}</span>
                                                        <span className="text-[#888]">{job.nodes || '-'}</span>
                                                        <span className="truncate font-mono text-[#888]" title={job.nodelist}>{job.nodelist || '-'}</span>
                                                        <span className="truncate text-[#888]" title={job.memory}>{job.memory || '-'}</span>
                                                        <span className="truncate text-[#888]" title={job.timeUsed}>{job.timeUsed || '-'}</span>
                                                        <span className="truncate text-[#888]" title={job.timeLimit}>{job.timeLimit || '-'}</span>
                                                        <span className="truncate text-[#888]" title={job.priority}>{job.priority || '-'}</span>
                                                        <span className="truncate text-[#888]" title={job.qos}>{job.qos || '-'}</span>
                                                        <span className={`truncate ${showReason ? 'text-[#a66a12]' : 'text-[#aaa]'}`} title={reason || ''}>{showReason ? reason : '-'}</span>
                                                        <span className="flex items-center justify-end gap-0.5">
                                                            <button
                                                                type="button"
                                                                onClick={(event) => { event.stopPropagation(); openJobDetail(job); }}
                                                                className="px-1.5 py-[1px] rounded border border-[#cfe3fb] text-[#2f6fd0] hover:bg-[#eef5ff]"
                                                            >{t('serverQueue.detail')}</button>
                                                            {cancellable ? (
                                                                <button
                                                                    type="button"
                                                                    disabled={cancelingJobId === String(job.id)}
                                                                    onClick={(event) => { event.stopPropagation(); setCancelTarget(job); }}
                                                                    className="px-1.5 py-[1px] rounded border border-[#f0c8c8] text-[#b03030] hover:bg-[#fdf0ee] disabled:opacity-40"
                                                                >{t('serverQueue.terminate')}</button>
                                                            ) : null}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </Section>
                </div>
            )}
            {tab === 'slurm-config' && (
                <div className="flex flex-col gap-3">
                    <div className="rounded-lg border border-[#dce8f7] bg-[#f5f9ff] px-3 py-2 text-[11px] leading-5 text-[#5b6f8a]">
                        <div>{t('slurmConfig.intro')}</div>
                        <div>{t('slurmConfig.order')}</div>
                        <div className="mt-1 text-[#7b8ba3]">{t('slurmConfig.noCpuTitle')}</div>
                        <div className="text-[#7b8ba3]">{t('slurmConfig.noCpu1')}</div>
                        <div className="text-[#7b8ba3]">{t('slurmConfig.noCpu2')}</div>
                        <div className="text-[#7b8ba3]">{t('slurmConfig.noCpu3')}</div>
                        <div className="mt-1 text-[#7b8ba3]">{t('slurmConfig.noGpuTitle')}</div>
                        <div className="text-[#7b8ba3]">{t('slurmConfig.noGpu1')}</div>
                        <div className="text-[#7b8ba3]">{t('slurmConfig.noGpu2')}</div>
                    </div>
                        <div className="flex flex-col gap-3">
                            {['cpu', 'gpu'].map((resourceType) => {
                                const group = resourceGroups[resourceType];
                                const label = resourceType === 'cpu' ? t('slurmConfig.cpuResources') : t('slurmConfig.gpuResources');
                                return (
                                    <div key={resourceType} className="rounded border border-[#e8e8e8] overflow-hidden">
                                        <div className="flex items-center justify-between px-2 py-1 bg-[#fafafa] text-[11px] text-[#777]">
                                            <span>{label}</span>
                                            <span className={group.length > 0 ? 'text-[#2f7d4a]' : 'text-[#aaa]'}>
                                                {group.length > 0 ? t('slurmConfig.usesFirst') : t('slurmConfig.notConfigured')}
                                            </span>
                                        </div>
                                        {group.length === 0 ? (
                                            <div className="px-2 py-2 text-[11px] text-[#999]">{t('slurmConfig.notConfigured')}</div>
                                        ) : group.map((item, index) => (
                                            <div key={item.id} className="grid grid-cols-[38px_minmax(0,1fr)_minmax(0,1.3fr)_54px_76px] gap-2 items-center px-2 py-1 border-t border-[#f2f2f2] text-[11px]">
                                                <span className={`${index === 0 ? 'text-[#2f7d4a] font-medium' : 'text-[#999]'}`}>{index === 0 ? t('slurmConfig.use') : `#${index + 1}`}</span>
                                                <span className="truncate font-mono text-[#555]" title={item.partition}>{item.partition}</span>
                                                <span className="truncate font-mono text-[#888]" title={item.nodes}>{item.nodes}</span>
                                                <span className="text-[#999]">{resourceType === 'gpu' ? t('slurmConfig.gpuPerNode', { count: item.gpus_per_node || '?' }) : ''}</span>
                                                <span className="flex items-center justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        disabled={index === 0 || !!resourceSaving}
                                                        onClick={() => moveSlurmResource(resourceType, index, -1)}
                                                        className="w-5 h-5 rounded border border-[#d8d8d8] text-[#777] hover:bg-[#f0f0f0] disabled:opacity-30"
                                                        title={t('slurmConfig.moveUp')}
                                                    >↑</button>
                                                    <button
                                                        type="button"
                                                        disabled={index === group.length - 1 || !!resourceSaving}
                                                        onClick={() => moveSlurmResource(resourceType, index, 1)}
                                                        className="w-5 h-5 rounded border border-[#d8d8d8] text-[#777] hover:bg-[#f0f0f0] disabled:opacity-30"
                                                        title={t('slurmConfig.moveDown')}
                                                    >↓</button>
                                                    <button
                                                        type="button"
                                                        disabled={!!resourceSaving}
                                                        onClick={() => removeSlurmResource(item.id)}
                                                        className="w-5 h-5 rounded border border-[#f0c8c8] text-[#b03030] hover:bg-[#fdf0ee] disabled:opacity-30"
                                                        title={t('slurmConfig.delete')}
                                                    >×</button>
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                );
                            })}
                            <div className="grid grid-cols-[86px_minmax(0,1fr)_minmax(0,1.3fr)_62px] gap-2 items-center">
                                <select
                                    value={resourceForm.resourceType}
                                    onChange={(event) => setResourceForm((prev) => ({ ...prev, resourceType: event.target.value }))}
                                    className="h-[26px] px-1 text-[11px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9] bg-white"
                                >
                                    <option value="cpu">CPU</option>
                                    <option value="gpu">GPU</option>
                                </select>
                                <input
                                    value={resourceForm.partition}
                                    onChange={(event) => setResourceForm((prev) => ({ ...prev, partition: event.target.value }))}
                                    placeholder={t('slurmConfig.partitionPlaceholder')}
                                    className="h-[26px] px-2 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                                <input
                                    value={resourceForm.nodes}
                                    onChange={(event) => setResourceForm((prev) => ({ ...prev, nodes: event.target.value }))}
                                    placeholder={t('slurmConfig.nodesPlaceholder')}
                                    className="h-[26px] px-2 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                                <button
                                    type="button"
                                    disabled={!!resourceSaving || !getCurrentUserUuid()}
                                    onClick={addSlurmResource}
                                    className="h-[26px] text-[11px] rounded border border-[#4a90d9] bg-white text-[#2f6fd0] hover:bg-[#eef5ff] disabled:opacity-40 disabled:cursor-not-allowed"
                                >{resourceSaving === 'add' ? t('slurmConfig.validating') : t('slurmConfig.validateAdd')}</button>
                            </div>
                            <div className="text-[11px] text-[#999] leading-4">
                                {t('slurmConfig.hintPrefix')}<span className="font-mono">--partition</span>{t('slurmConfig.hintAnd')}<span className="font-mono">--nodelist</span>{t('slurmConfig.hintSuffix')}
                            </div>
                            {resourceMessage && (
                                <div className={`text-[11px] ${resourceMessageOk ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>{resourceMessage}</div>
                            )}
                        </div>
                </div>
            )}
            {cancelTarget && (
                <div className="fixed inset-0 z-[100000] bg-black/30 flex items-center justify-center" onMouseDown={(event) => { if (event.target === event.currentTarget && !cancelingJobId) setCancelTarget(null); }}>
                    <div className="w-[390px] rounded-lg bg-white border border-[#e0e0e0] shadow-2xl p-4" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="text-[13px] font-semibold text-[#333]">{t('slurmConfig.cancelTitle')}</div>
                        <div className="mt-2 text-[11px] text-[#666] leading-5">
                            {t('slurmConfig.job', { id: cancelTarget.id })}
                            <br />
                            {cancelTarget.name || '-'} · {cancelTarget.state}
                            <br />
                            {t('slurmConfig.cancelQuestion')}
                        </div>
                        {/^bioslurm[-_]/i.test(String(cancelTarget.name || '')) && (
                            <div className="mt-2 rounded bg-[#fff7e8] border border-[#f1d7ab] px-2 py-1.5 text-[11px] text-[#a66a12] leading-4">
                                {t('slurmConfig.cancelNote')}
                            </div>
                        )}
                        <div className="mt-4 flex justify-end gap-2">
                            <button
                                type="button"
                                disabled={!!cancelingJobId}
                                onClick={() => setCancelTarget(null)}
                                className="px-3 h-[26px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f5f5f5] disabled:opacity-40"
                            >{t('slurmConfig.cancel')}</button>
                            <button
                                type="button"
                                disabled={!!cancelingJobId}
                                onClick={confirmCancelJob}
                                className="px-3 h-[26px] text-[11px] rounded border border-[#d9534f] bg-[#d9534f] text-white hover:bg-[#c9302c] disabled:opacity-40"
                            >{cancelingJobId ? t('slurmConfig.terminating') : t('slurmConfig.confirmTerminate')}</button>
                        </div>
                    </div>
                </div>
            )}
            {jobDetailTarget && (
                <div
                    className="fixed z-[100000] bg-black/30 flex items-center justify-center"
                    style={{
                        left: 'var(--bioslurm-rail-width, 0px)',
                        top: 'calc(2.5rem + var(--app-banner-offset, 0px))',
                        right: 0,
                        bottom: 0,
                    }}
                    onMouseDown={(event) => { if (event.target === event.currentTarget) setJobDetailTarget(null); }}
                >
                    <div
                        className="w-[960px] h-[80vh] rounded-lg bg-white border border-[#e0e0e0] shadow-2xl flex flex-col overflow-hidden"
                        style={{ maxWidth: 'calc(100vw - var(--bioslurm-rail-width, 0px) - 32px)' }}
                        onMouseDown={(event) => {
                            event.stopPropagation();
                            if (!event.target.closest?.('[data-job-log-tooltip]')) setSelectedJobLog(null);
                        }}
                    >
                        <div className="h-9 px-3 flex items-center justify-between border-b border-[#eee] flex-shrink-0">
                            <div className="min-w-0 flex items-center gap-2 text-[12px]">
                                <span className="font-semibold text-[#333]">{t('serverQueue.jobDetails')}</span>
                                <span className="truncate font-mono text-[#2f6fd0]">{jobDetailTarget.id}</span>
                                <span className="truncate text-[#888]">{jobDetailTarget.name}</span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setJobDetailTarget(null)}
                                className="w-6 h-6 rounded text-[#666] hover:bg-[#f0f0f0]"
                                title={t('serverQueue.close')}
                            >×</button>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-3 select-text cursor-text" style={{ userSelect: 'text' }}>
                            {jobDetailLoading ? (
                                <div className="text-[11px] text-[#999]">{t('serverQueue.loading')}</div>
                            ) : jobDetailError ? (
                                <div className="text-[11px] text-[#b03030]">{jobDetailError}</div>
                            ) : (
                                <div className="text-[12px] leading-5 font-mono text-[#444]">
                                    {jobDetailText.split(/\r?\n/).map((line, index) => {
                                        const workDirMatch = line.match(/^(\s*)WorkDir=(.+)$/);
                                        if (workDirMatch) {
                                            const workDir = workDirMatch[2].trim();
                                            return (
                                                <div key={index} className="whitespace-pre-wrap break-words flex items-center gap-1.5">
                                                    <span>{workDirMatch[1]}WorkDir=<span className="select-text">{workDir}</span></span>
                                                    <button
                                                        type="button"
                                                        onClick={() => openWorkDir(workDir)}
                                                        className="inline-flex items-center justify-center w-5 h-5 rounded border border-[#cfe3fb] text-[#2f6fd0] hover:bg-[#eef5ff]"
                                                        title={t('serverQueue.openWorkdir')}
                                                    >
                                                        <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.4">
                                                            <path d="M1.5 4.5h4l1.2 1.5h7.8v6.5h-13z" />
                                                        </svg>
                                                    </button>
                                                </div>
                                            );
                                        }
                                        const match = line.match(/^(\s*)(StdOut|StdErr|Command)=(.+)$/);
                                        if (match) {
                                            const raw = match[3].trim();
                                            const path = match[2] === 'Command' ? raw.split(/\s+/)[0] : raw;
                                            const suffix = match[2] === 'Command' ? raw.slice(path.length) : '';
                                            const log = jobLogFiles.find((item) => item.path === path);
                                            return (
                                                <div key={index} className="whitespace-pre-wrap break-words">
                                                    {match[1]}{match[2]}=
                                                    {log ? (
                                                        <button
                                                            type="button"
                                                            onClick={(event) => openJobLog(log, event)}
                                                            className="text-[#1d4ed8] underline underline-offset-2 hover:text-[#1e40af]"
                                                            title={t('serverQueue.viewContent')}
                                                        >{path}</button>
                                                    ) : path}
                                                    {suffix}
                                                </div>
                                            );
                                        }
                                        return <div key={index} className="whitespace-pre-wrap break-words">{line || '\u00a0'}</div>;
                                    })}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
            {jobDetailTarget && selectedJobLog && jobLogAnchor && (
                <div
                    data-job-log-tooltip="true"
                    className="fixed z-[100010] w-[620px] max-w-[calc(100vw-32px)] rounded-lg border border-[#d8d8d8] bg-white shadow-2xl overflow-hidden"
                    style={{ left: jobLogAnchor.left, top: jobLogAnchor.top }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <div className="h-8 px-2 flex items-center justify-between border-b border-[#e5e5e5] bg-[#fafafa] text-[11px]">
                        <div className="min-w-0 flex items-center gap-2">
                            <span className="font-semibold text-[#555]">{selectedJobLog.label}</span>
                            <span className="truncate font-mono text-[#888]" title={selectedJobLog.path}>{selectedJobLog.path}</span>
                            {jobLogTruncated && <span className="shrink-0 text-[#a66a12]">{t('serverQueue.truncated')}</span>}
                        </div>
                        <button
                            type="button"
                            onClick={() => setSelectedJobLog(null)}
                            className="w-6 h-6 rounded text-[#666] hover:bg-[#f0f0f0]"
                            title={t('serverQueue.closeLog')}
                        >×</button>
                    </div>
                    <div className="h-[300px]">
                        {jobLogLoading ? (
                            <div className="p-3 text-[11px] text-[#999]">{t('serverQueue.loadingLog')}</div>
                        ) : jobLogError ? (
                            <div className="p-3 text-[11px] text-[#b03030]">{jobLogError}</div>
                        ) : (
                            <VirtualLogViewer text={jobLogText} />
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
