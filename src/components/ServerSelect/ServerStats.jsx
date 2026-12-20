// src/components/ServerSelect/ServerStats.jsx
import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import { useTranslation } from 'react-i18next';
import { useTimezone } from '../../hooks/useTimezone';
import { formatTimeWithTimezoneSync } from '../../services/timezoneService';
import snailIcon from '../icons/System/snail.svg';
import GradientArrowIcon from '../icons/System/GradientArrowIcon';
import lightningIcon from '../icons/System/lightning.svg';
import SoftwarePanelIcon from '../icons/System/software_scanner/SoftwarePanelIcon';

// ============ 全局缓存 ============
const globalCache = {
    sysInfo: {
        hostname: '',
        os: { name: '', version: '', kernel: '', arch: '' },
        shell: '',
        lang: '',
        timezone: '',
        cpuModel: '',
        cores: 0,
    },
    sysInfoLoaded: false,
    stats: {
        cpu: { usage: 0, cores: 0 },
        memory: { total: 0, used: 0, free: 0 },
        disk: [{ mount: '/', total: 0, used: 0, free: 0, usePercent: 0 }],
        uptime: 0,
        loadAvg: [0, 0, 0],
    },
    lastUpdate: null,
    // 🔥 组合 key：serverId + connectedAt
    cacheKey: null,
};

const ServerStats = forwardRef(function ServerStats({ connectedServer }, ref) {
    const { t } = useTranslation();
    const tz = useTimezone();

    const [stats, setStats] = useState(globalCache.stats);
    const [sysInfo, setSysInfo] = useState(globalCache.sysInfo);
    const [sysInfoLoaded, setSysInfoLoaded] = useState(globalCache.sysInfoLoaded);
    const [lastUpdate, setLastUpdate] = useState(globalCache.lastUpdate);

    // 🔥 Agent 模式
    const [agentMode, setAgentMode] = useState('unknown');
    const [agentRetrying, setAgentRetrying] = useState(false);
    const [agentSwitchState, setAgentSwitchState] = useState({ status: 'idle', error: '' });
    const [switchingExec, setSwitchingExec] = useState(false);

    const isUpdating = useRef(false);
    const intervalRef = useRef(null);
    const isPausedRef = useRef(false);
    const hasInitialDataRef = useRef(false);

    // ============================================================
    // 🔥 监听 agent 模式变化（订阅 + 主动查询）
    // ============================================================
    useEffect(() => {
        let cancelled = false;

        // 1. 订阅事件（后续变化）
        const handler = (data) => {
            if (!data || !data.mode) return;
            console.log('📡 [ServerStats] 收到 agent 模式事件:', data.mode);
            setAgentMode(data.mode);
        };
        window.electronAPI?.onAgentModeChanged?.(handler);

        // 2. 挂载时主动查一次（补上挂载前错过的广播）
        window.electronAPI?.sshGetAgentMode?.().then((res) => {
            if (cancelled) return;
            if (res?.success && res.mode) {
                console.log('📡 [ServerStats] 主动查询 agent 模式:', res.mode);
                setAgentMode(res.mode);
            }
        }).catch((err) => {
            console.warn('⚠️ [ServerStats] 查询 agent 模式失败:', err?.message);
        });

        return () => {
            cancelled = true;
            window.electronAPI?.offAgentModeChanged?.();
        };
        // 🔥 依赖 connectedServer 变化：重连时重新查询一次
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connectedServer?.id, connectedServer?.connectedAt]);

    useEffect(() => {
        let cancelled = false;
        const handler = (data) => {
            if (!data?.status) return;
            setAgentSwitchState({
                status: data.status,
                error: data.error || '',
            });
            if (data.status === 'switching') setAgentRetrying(true);
            else setAgentRetrying(false);
        };
        window.electronAPI?.onAgentSwitchStateChanged?.(handler);
        window.electronAPI?.sshGetAgentSwitchState?.().then((res) => {
            if (cancelled) return;
            if (res?.success && res.state?.status) {
                setAgentSwitchState(res.state);
                setAgentRetrying(res.state.status === 'switching');
            }
        }).catch(() => {});
        return () => {
            cancelled = true;
            window.electronAPI?.offAgentSwitchStateChanged?.();
        };
    }, [connectedServer?.id, connectedServer?.connectedAt]);

    useImperativeHandle(ref, () => ({
        pausePolling: () => {
            console.log('⏸️ ServerStats: 暂停轮询');
            isPausedRef.current = true;
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        },
        resumePolling: () => {
            console.log('▶️ ServerStats: 恢复轮询');
            isPausedRef.current = false;
            if (connectedServer) {
                fetchStats();
                startPolling();
            }
        },
    }));

    const startPolling = () => {
        if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
        }

        if (isPausedRef.current || !connectedServer) {
            return;
        }

        console.log('▶️ ServerStats: 启动轮询 (5秒间隔)');
        intervalRef.current = setInterval(() => {
            if (isPausedRef.current || !connectedServer) {
                return;
            }
            if (!isUpdating.current) {
                fetchStats();
            }
        }, 5000);
    };

    // ============================================================
    // 🔥 主 effect：用组合 key 判断缓存是否命中
    // ============================================================
    useEffect(() => {
        // ---------- 无连接 ----------
        if (!connectedServer) {
            console.log('📊 ServerStats: 无连接，重置状态');
            setSysInfoLoaded(false);
            setSysInfo({
                hostname: '',
                os: { name: '', version: '', kernel: '', arch: '' },
                shell: '',
                lang: '',
                timezone: '',
                cpuModel: '',
                cores: 0,
            });
            setStats({
                cpu: { usage: 0, cores: 0 },
                memory: { total: 0, used: 0, free: 0 },
                disk: [{ mount: '/', total: 0, used: 0, free: 0, usePercent: 0 }],
                uptime: 0,
                loadAvg: [0, 0, 0],
            });
            setLastUpdate(null);
            setAgentMode('unknown');
            hasInitialDataRef.current = false;

            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }

            globalCache.cacheKey = null;
            globalCache.sysInfoLoaded = false;
            globalCache.lastUpdate = null;
            return;
        }

        const currentServerId = connectedServer.id;
        const connectedAt = connectedServer.connectedAt || 'no-session';
        const cacheKey = `${currentServerId}_${connectedAt}`;

        // ---------- 命中缓存：同一会话 ----------
        if (globalCache.cacheKey === cacheKey && globalCache.sysInfoLoaded) {
            console.log('📦 ServerStats: 使用全局缓存（同一会话）');
            setSysInfo(globalCache.sysInfo);
            setSysInfoLoaded(true);
            setStats(globalCache.stats);
            setLastUpdate(globalCache.lastUpdate);
            hasInitialDataRef.current = true;

            if (!isPausedRef.current) {
                startPolling();
            }
            return;
        }

        // ---------- 未命中：重置 + 重拉 ----------
        console.log('🔄 ServerStats: 检测到新会话, cacheKey=', cacheKey);

        globalCache.cacheKey = cacheKey;
        globalCache.sysInfoLoaded = false;
        globalCache.lastUpdate = null;

        setSysInfoLoaded(false);
        setSysInfo({
            hostname: t('serverStats.loading'),
            os: { name: t('serverStats.loading'), version: '', kernel: '', arch: '' },
            shell: t('serverStats.loading'),
            lang: t('serverStats.loading'),
            timezone: t('serverStats.loading'),
            cpuModel: t('serverStats.loading'),
            cores: 0,
        });
        setStats({
            cpu: { usage: 0, cores: 0 },
            memory: { total: 0, used: 0, free: 0 },
            disk: [{ mount: '/', total: 0, used: 0, free: 0, usePercent: 0 }],
            uptime: 0,
            loadAvg: [0, 0, 0],
        });
        setLastUpdate(null);
        hasInitialDataRef.current = false;
        isPausedRef.current = false;

        if (intervalRef.current) {
            clearInterval(intervalRef.current);
            intervalRef.current = null;
        }

        loadSysInfoFromBackend();
        fetchStats();
        startPolling();

        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [connectedServer?.id, connectedServer?.connectedAt]);

    // 卸载时清理轮询
    useEffect(() => {
        return () => {
            console.log('🗑️ ServerStats: 组件卸载，清理轮询');
            if (intervalRef.current) {
                clearInterval(intervalRef.current);
                intervalRef.current = null;
            }
        };
    }, []);

    const loadSysInfoFromBackend = async () => {
        try {
            const cachedResult = await window.electronAPI.sshGetSysInfoCached?.();
            if (cachedResult && cachedResult.success && cachedResult.sysInfo) {
                console.log('📦 使用后端缓存的系统信息:', cachedResult.sysInfo);
                const newSysInfo = {
                    hostname: cachedResult.sysInfo.hostname || 'Unknown',
                    os: cachedResult.sysInfo.os || { name: 'Unknown', version: '', kernel: 'Unknown', arch: 'Unknown' },
                    shell: cachedResult.sysInfo.shell || 'Unknown',
                    lang: cachedResult.sysInfo.lang || 'Unknown',
                    timezone: cachedResult.sysInfo.timezone || 'Unknown',
                    cpuModel: cachedResult.sysInfo.cpuModel || 'Unknown',
                    cores: cachedResult.sysInfo.cores || 1,
                };
                globalCache.sysInfo = newSysInfo;
                globalCache.sysInfoLoaded = true;
                setSysInfo(newSysInfo);
                setSysInfoLoaded(true);
                hasInitialDataRef.current = true;
                return;
            }

            console.log('⏳ 系统信息还在获取中，等待...');
            const fullResult = await window.electronAPI.sshGetSysInfo?.();
            if (fullResult && fullResult.success && fullResult.sysInfo) {
                console.log('✅ 系统信息获取完成:', fullResult.sysInfo);
                const newSysInfo = {
                    hostname: fullResult.sysInfo.hostname || 'Unknown',
                    os: fullResult.sysInfo.os || { name: 'Unknown', version: '', kernel: 'Unknown', arch: 'Unknown' },
                    shell: fullResult.sysInfo.shell || 'Unknown',
                    lang: fullResult.sysInfo.lang || 'Unknown',
                    timezone: fullResult.sysInfo.timezone || 'Unknown',
                    cpuModel: fullResult.sysInfo.cpuModel || 'Unknown',
                    cores: fullResult.sysInfo.cores || 1,
                };
                globalCache.sysInfo = newSysInfo;
                globalCache.sysInfoLoaded = true;
                setSysInfo(newSysInfo);
                setSysInfoLoaded(true);
                hasInitialDataRef.current = true;
            }
        } catch (error) {
            console.error('❌ 获取系统信息失败:', error);
        }
    };

    const fetchStats = async () => {
        if (!connectedServer) return;
        if (isUpdating.current) return;

        isUpdating.current = true;

        try {
            const cmd = `
                grep '^cpu ' /proc/stat | head -1
                echo "---STAT2---"
                sleep 1
                grep '^cpu ' /proc/stat | head -1
                echo "---MEM---"
                free -m
                echo "---DISK---"
                df -lh
                echo "---LOAD---"
                uptime
                echo "---UPTIME---"
                cat /proc/uptime
            `;
            const result = await window.electronAPI.sshExec(cmd);
            const output = result.stdout;

            const sections = output.split(/---STAT2---|---MEM---|---DISK---|---LOAD---|---UPTIME---/);
            const parseCpuStat = (line) => {
                const parts = String(line || '').trim().split(/\s+/);
                const values = parts.slice(1).map((v) => parseInt(v, 10) || 0);
                const idle = (values[3] || 0) + (values[4] || 0);
                const total = values.reduce((sum, value) => sum + value, 0);
                return { idle, total };
            };
            const stat1 = parseCpuStat(sections[0]);
            const stat2 = parseCpuStat(sections[1]);
            const totalDelta = stat2.total - stat1.total;
            const idleDelta = stat2.idle - stat1.idle;
            const usage = totalDelta > 0
                ? Math.round(((totalDelta - idleDelta) / totalDelta) * 100)
                : (stat1.total > 0 ? Math.round(((stat1.total - stat1.idle) / stat1.total) * 100) : 0);
            const memSection = sections[2] || '';
            const diskSection = sections[3] || '';
            const loadSection = sections[4] || '';
            const uptimeSection = sections[5] || '';

            const memLines = memSection.split('\n');
            const memParts = memLines.find(l => l.trim().startsWith('Mem:'))?.split(/\s+/) || [];
            const totalMem = parseInt(memParts[1]) || 0;
            const usedMem = parseInt(memParts[2]) || 0;
            const freeMem = parseInt(memParts[3]) || 0;

            const diskLines = diskSection.split('\n').filter(l => l.trim().startsWith('/'));
            const disks = diskLines.map(line => {
                const p = line.split(/\s+/);
                return {
                    mount: p[5] || '/',
                    total: p[1] || '0',
                    used: p[2] || '0',
                    free: p[3] || '0',
                    usePercent: parseInt(p[4]) || 0,
                };
            });

            const loadMatch = loadSection.match(/load average: ([\d.]+), ([\d.]+), ([\d.]+)/);
            const loadAvg = loadMatch ? [parseFloat(loadMatch[1]), parseFloat(loadMatch[2]), parseFloat(loadMatch[3])] : [0, 0, 0];

            const uptime = parseFloat(uptimeSection.split(' ')[0]) || 0;

            const currentCores = sysInfo.cores || globalCache.sysInfo.cores || 1;

            const newStats = {
                cpu: { usage, cores: currentCores },
                memory: { total: totalMem, used: usedMem, free: freeMem },
                disk: disks.length > 0 ? disks : globalCache.stats.disk,
                uptime,
                loadAvg,
            };

            globalCache.stats = { ...newStats };
            globalCache.lastUpdate = new Date();

            setStats(newStats);
            setLastUpdate(globalCache.lastUpdate);
            hasInitialDataRef.current = true;

        } catch (error) {
            console.error('❌ 获取服务器状态失败:', error);
        }
        isUpdating.current = false;
    };

    const formatUptime = (seconds) => {
        const days = Math.floor(seconds / 86400);
        const hours = Math.floor((seconds % 86400) / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        if (days > 0) return t('serverStats.uptime.daysHours', { days, hours });
        if (hours > 0) return t('serverStats.uptime.hoursMins', { hours, mins });
        return t('serverStats.uptime.mins', { mins });
    };

    const formatBytes = (mb) => {
        if (mb < 1024) return `${mb} MB`;
        return `${(mb / 1024).toFixed(1)} GB`;
    };

    // 🔥 连接模式显示文本
    const getAgentModeText = () => {
        switch (agentMode) {
            case 'agent': return t('serverStats.agentShort');
            case 'exec': return 'Exec';
            case 'disconnected': return t('serverStats.disconnected');
            default: return '—';
        }
    };

    const handleRetryAgent = async () => {
        if (agentRetrying || agentSwitchState.status === 'switching' || !connectedServer) return;
        setAgentRetrying(true);
        setAgentSwitchState({ status: 'switching', error: '' });
        try {
            const res = await window.electronAPI?.sshRetryAgent?.();
            if (res?.success) {
                setAgentMode('agent');
                setAgentSwitchState({ status: 'idle', error: '' });
            } else {
                const message = res?.error || t('serverStats.switchFailed');
                setAgentSwitchState({ status: 'failed', error: message });
            }
        } catch (e) {
            const message = e.message || t('serverStats.switchFailed');
            setAgentSwitchState({ status: 'failed', error: message });
        } finally {
            setAgentRetrying(false);
        }
    };

    const isAgentSwitching = agentRetrying || agentSwitchState.status === 'switching';
    const agentSwitchFailed = agentSwitchState.status === 'failed';

    const handleSwitchToExec = async () => {
        if (switchingExec || !connectedServer) return;
        setSwitchingExec(true);
        try {
            const res = await window.electronAPI?.sshSwitchToExec?.();
            if (res?.success) {
                setAgentMode('exec');
                setAgentSwitchState({ status: 'idle', error: '' });
            }
        } finally {
            setSwitchingExec(false);
        }
    };

    const handleCancelAgentSwitch = async () => {
        try {
            await window.electronAPI?.sshCancelAgentSwitch?.();
        } finally {
            setAgentSwitchState({ status: 'idle', error: '' });
            setAgentRetrying(false);
        }
    };

    if (!sysInfoLoaded && !globalCache.sysInfoLoaded) {
        return (
            <div className="w-full">
                <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-gray-400 flex items-center gap-1.5">
                        <SoftwarePanelIcon className="w-4 h-4" />
                        {t('serverStats.resourceTitle')}
                    </h4>
                </div>
                <div className="bg-[#252526] rounded-lg p-4 text-center text-gray-500 text-sm">
                    <div className="flex items-center justify-center gap-2">
                        <svg className="animate-spin h-4 w-4 text-blue-400" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        {t('serverStats.fetchingInfo')}
                    </div>
                </div>
            </div>
        );
    }

    const displaySysInfo = sysInfoLoaded ? sysInfo : globalCache.sysInfo;
    const displayStats = stats;

    return (
        <div className="w-full">
            <div className="flex items-center justify-between mb-0.5">
                <h4 className="text-sm font-semibold text-gray-400">{t('serverStats.infoTitle')}</h4>

            </div>
            <div className="space-y-3 bg-[#252526] rounded-lg p-4">
                <div className="text-xs text-gray-400 space-y-0.5 pb-2 border-b border-[#3d3d3d]">
                    <div className="flex justify-between">
                        <span>{t('serverStats.hostname')}</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.hostname || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.system')}</span>
                        <span className="select-text text-gray-300">{displaySysInfo.os.name ? `${displaySysInfo.os.name} ${displaySysInfo.os.version}` : t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.kernel')}</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.os.kernel || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.arch')}</span>
                        <span className="select-text text-gray-300">{displaySysInfo.os.arch || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Shell</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.shell || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.language')}</span>
                        <span className="select-text text-gray-300">{displaySysInfo.lang || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.timezone')}</span>
                        <span className="select-text text-gray-300">{displaySysInfo.timezone || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>CPU</span>
                        <span className="select-text text-gray-300 text-xs">{displaySysInfo.cpuModel || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.cores')}</span>
                        <span className="select-text text-gray-300">{displaySysInfo.cores || t('serverStats.loading')}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>{t('serverStats.lastLogin')}</span>
                        <span className="select-text text-gray-300">
                            {formatTimeWithTimezoneSync(connectedServer?.lastConnectTime, tz)}
                        </span>
                    </div>
                </div>

                <>
                    {lastUpdate && (
                        <div className="text-xs text-gray-500 text-right">
                            {t('serverStats.updated', { time: formatTimeWithTimezoneSync(lastUpdate.toISOString(), tz) })}
                        </div>
                    )}

                    <div>
                        <div className="flex justify-between text-sm">
                            <span className="text-gray-400">
                                {t('serverStats.cpuUsage')}
                                <span className="text-xs text-gray-500 ml-2">
                                    {t('serverStats.load', { value: displayStats.loadAvg.join(' ') })}
                                </span>
                            </span>
                            <span className="text-gray-300">{displayStats.cpu.usage}%</span>
                        </div>
                        <div className="w-full h-1.5 bg-[#3d3d3d] rounded-full overflow-hidden mt-1">
                            <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                    displayStats.cpu.usage > 80 ? 'bg-red-500' :
                                    displayStats.cpu.usage > 60 ? 'bg-yellow-500' : 'bg-green-500'
                                }`}
                                style={{ width: `${Math.min(displayStats.cpu.usage, 100)}%` }}
                            />
                        </div>
                    </div>

                    <div>
                        <div className="flex justify-between text-sm">
                            <span className="text-gray-400">{t('serverStats.memory')}</span>
                            <span className="text-gray-300">
                                {formatBytes(displayStats.memory.used)} / {formatBytes(displayStats.memory.total)}
                            </span>
                        </div>
                        <div className="w-full h-1.5 bg-[#3d3d3d] rounded-full overflow-hidden mt-1">
                            <div
                                className={`h-full rounded-full transition-all duration-500 ${
                                    (displayStats.memory.used / displayStats.memory.total) > 0.8 ? 'bg-red-500' :
                                    (displayStats.memory.used / displayStats.memory.total) > 0.6 ? 'bg-yellow-500' : 'bg-green-500'
                                }`}
                                style={{ width: `${Math.min((displayStats.memory.used / displayStats.memory.total) * 100, 100)}%` }}
                            />
                        </div>
                    </div>

                    <div>
                        <div className="flex justify-between text-sm">
                            <span className="text-gray-400">{t('serverStats.disk')}</span>
                        </div>
                        {displayStats.disk.slice(0, 2).map((disk, idx) => (
                            <div key={idx} className="mt-1">
                                <div className="flex justify-between text-xs">
                                    <span className="text-gray-500">{disk.mount}</span>
                                    <span className="text-gray-400">{disk.used}/{disk.total}</span>
                                </div>
                                <div className="w-full h-1 bg-[#3d3d3d] rounded-full overflow-hidden">
                                    <div
                                        className={`h-full rounded-full transition-all duration-500 ${
                                            disk.usePercent > 80 ? 'bg-red-500' :
                                            disk.usePercent > 60 ? 'bg-yellow-500' : 'bg-blue-500'
                                        }`}
                                        style={{ width: `${Math.min(disk.usePercent, 100)}%` }}
                                    />
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="flex justify-between text-xs text-gray-500 pt-1 border-t border-[#3d3d3d] gap-2">
                        <span className="flex items-center gap-1.5 min-w-0">
                            <span>{t('serverStats.connectionMode')}</span>

                            {agentMode === 'agent' ? (
                                <span className="group relative inline-flex items-center gap-1 text-yellow-300">
                                    <span className="flex items-center gap-1">
                                        <img src={lightningIcon} alt="" className="w-3.5 h-3.5 flex-shrink-0" />
                                        <span className="flex items-center gap-0.5">
                                            {switchingExec ? (
                                                <>
                                                    <GradientArrowIcon />
                                                    <span>EXEC</span>
                                                </>
                                            ) : (
                                                <span>{t('serverStats.agentShort')}</span>
                                            )}
                                        </span>
                                    </span>

                                    <div className="absolute left-0 top-full z-[100] pt-2
                                                    invisible opacity-0 pointer-events-none
                                                    group-hover:visible group-hover:opacity-100
                                                    group-hover:pointer-events-auto transition-opacity">
                                        <div className="w-[280px] rounded-md border border-[#4a4a4a]
                                                        bg-[#252526] p-2.5 shadow-xl text-gray-300">
                                            <div className="mb-1 text-[11px] font-medium text-yellow-300">
                                                {t('serverStats.agentMode')}
                                            </div>
                                            <div className="text-[10px] leading-4 text-gray-400">
                                                {t('serverStats.agentDesc')}
                                            </div>
                                            <div className="my-2 border-t border-[#3d3d3d]" />
                                            <div className="mb-1.5 text-[10px] leading-4 text-gray-400">
                                                {t('serverStats.execCompatible')}
                                            </div>
                                            {switchingExec ? (
                                                <div className="flex items-center gap-1 text-[11px] whitespace-nowrap">
                                                    <span>{t('serverStats.switchingFrom')}</span>
                                                    <img src={lightningIcon} alt="" className="w-3 h-3" />
                                                    <span>{t('serverStats.switchToAgent')}</span>
                                                    <img src={snailIcon} alt="" className="w-3.5 h-3.5" />
                                                    <span>{t('serverStats.execMode')}</span>
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={handleSwitchToExec}
                                                    className="w-full text-left px-2 py-1 rounded text-[11px]
                                                               text-[#e6a8a8] hover:text-white
                                                               hover:bg-[#9d4a4a]/30 transition-colors"
                                                >
                                                    {t('serverStats.fallbackExec')}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </span>
                            ) : agentMode === 'exec' ? (
                                <span className="group relative inline-flex items-center gap-1 text-gray-300">
                                    <span className="flex items-center gap-1">
                                        <img src={snailIcon} alt="" className="w-4 h-4 flex-shrink-0" />
                                        <span className="flex items-center gap-0.5">
                                            {isAgentSwitching ? (
                                                <>
                                                    <GradientArrowIcon />
                                                    <span>{t('serverStats.agentShort')}</span>
                                                </>
                                            ) : (
                                                <span>EXEC</span>
                                            )}
                                        </span>
                                    </span>

                                    <div className="absolute left-0 top-full z-[100] pt-2
                                                    invisible opacity-0 pointer-events-none
                                                    group-hover:visible group-hover:opacity-100
                                                    group-hover:pointer-events-auto transition-opacity">
                                        <div className="w-[290px] rounded-md border border-[#4a4a4a]
                                                        bg-[#252526] p-2.5 shadow-xl text-gray-300">
                                            <div className="mb-1 text-[11px] font-medium text-gray-200">
                                                {t('serverStats.execMode')}
                                            </div>
                                            <div className="text-[10px] leading-4 text-gray-400">
                                                {t('serverStats.execDesc')}
                                            </div>
                                            <div className="my-2 border-t border-[#3d3d3d]" />
                                            <div className="mb-1.5 text-[10px] leading-4 text-gray-400">
                                                {t('serverStats.agentDescShort')}
                                            </div>
                                            {isAgentSwitching ? (
                                                <div className="space-y-1.5">
                                                    <div className="flex items-center gap-1 text-[11px] whitespace-nowrap">
                                                        <span>{t('serverStats.switchingFrom')}</span>
                                                        <img src={snailIcon} alt="" className="w-3.5 h-3.5" />
                                                        <span>{t('serverStats.switchToExec')}</span>
                                                        <img src={lightningIcon} alt="" className="w-3 h-3" />
                                                        <span>{t('serverStats.agentMode')}</span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={handleCancelAgentSwitch}
                                                        className="w-full text-left px-2 py-1 rounded text-[11px]
                                                                   text-[#e6a8a8] hover:text-white
                                                                   hover:bg-[#9d4a4a]/30 transition-colors"
                                                    >
                                                        {t('serverStats.cancelSwitch')}
                                                    </button>
                                                </div>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={handleRetryAgent}
                                                    className="w-full text-left px-2 py-1 rounded text-[11px]
                                                               text-[#7db8ef] hover:text-white
                                                               hover:bg-[#4a90d9]/20 transition-colors"
                                                >
                                                    {agentSwitchFailed ? t('serverStats.retryAgent') : t('serverStats.switchAgent')}
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </span>
                            ) : (
                                <span>{getAgentModeText()}</span>
                            )}
                        </span>
                        <span className="flex-shrink-0">{t('serverStats.running', { time: formatUptime(displayStats.uptime) })}</span>
                    </div>
                </>
            </div>
            <div className="h-18 flex-shrink-0" />
        </div>
    );
});

ServerStats.displayName = 'ServerStats';

export default ServerStats;
