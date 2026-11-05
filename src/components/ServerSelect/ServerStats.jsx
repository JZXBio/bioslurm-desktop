// src/components/ServerSelect/ServerStats.jsx
import { useState, useEffect, useRef, forwardRef, useImperativeHandle } from 'react';
import { useTimezone } from '../../hooks/useTimezone';
import { formatTimeWithTimezoneSync } from '../../services/timezoneService';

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
    const tz = useTimezone();

    const [stats, setStats] = useState(globalCache.stats);
    const [sysInfo, setSysInfo] = useState(globalCache.sysInfo);
    const [sysInfoLoaded, setSysInfoLoaded] = useState(globalCache.sysInfoLoaded);
    const [lastUpdate, setLastUpdate] = useState(globalCache.lastUpdate);

    // 🔥 Agent 模式
    const [agentMode, setAgentMode] = useState('unknown');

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
            hostname: '加载中...',
            os: { name: '加载中...', version: '', kernel: '', arch: '' },
            shell: '加载中...',
            lang: '加载中...',
            timezone: '加载中...',
            cpuModel: '加载中...',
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
                cat /proc/stat | head -1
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

            const sections = output.split(/---MEM---|---DISK---|---LOAD---|---UPTIME---/);
            const statLine = sections[0]?.split('\n').find(l => l.trim().startsWith('cpu')) || '';
            const memSection = sections[1] || '';
            const diskSection = sections[2] || '';
            const loadSection = sections[3] || '';
            const uptimeSection = sections[4] || '';

            const parts = statLine.split(/\s+/);
            const user = parseInt(parts[1]) || 0;
            const nice = parseInt(parts[2]) || 0;
            const system = parseInt(parts[3]) || 0;
            const idle = parseInt(parts[4]) || 0;
            const iowait = parseInt(parts[5]) || 0;
            const total = user + nice + system + idle + iowait;
            const usage = total > 0 ? Math.round(((total - idle) / total) * 100) : 0;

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
        if (days > 0) return `${days}天 ${hours}小时`;
        if (hours > 0) return `${hours}小时 ${mins}分钟`;
        return `${mins}分钟`;
    };

    const formatBytes = (mb) => {
        if (mb < 1024) return `${mb} MB`;
        return `${(mb / 1024).toFixed(1)} GB`;
    };

    // 🔥 连接模式显示文本
    const getAgentModeText = () => {
        switch (agentMode) {
            case 'agent': return '⚡ Agent';
            case 'exec': return '🐢 Exec';
            case 'disconnected': return '🔴 已断开';
            default: return '—';
        }
    };

    if (!sysInfoLoaded && !globalCache.sysInfoLoaded) {
        return (
            <div className="w-full">
                <div className="flex items-center justify-between mb-3">
                    <h4 className="text-sm font-semibold text-gray-400">📊 服务器资源</h4>
                </div>
                <div className="bg-[#252526] rounded-lg p-4 text-center text-gray-500 text-sm">
                    <div className="flex items-center justify-center gap-2">
                        <svg className="animate-spin h-4 w-4 text-blue-400" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        正在获取系统信息...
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
                <h4 className="text-sm font-semibold text-gray-400">服务器信息</h4>

            </div>
            <div className="space-y-3 bg-[#252526] rounded-lg p-4">
                <div className="text-xs text-gray-400 space-y-0.5 pb-2 border-b border-[#3d3d3d]">
                    <div className="flex justify-between">
                        <span>主机名</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.hostname || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>系统</span>
                        <span className="select-text text-gray-300">{displaySysInfo.os.name ? `${displaySysInfo.os.name} ${displaySysInfo.os.version}` : '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>内核</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.os.kernel || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>架构</span>
                        <span className="select-text text-gray-300">{displaySysInfo.os.arch || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>Shell</span>
                        <span className="select-text text-gray-300 font-mono">{displaySysInfo.shell || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>语言</span>
                        <span className="select-text text-gray-300">{displaySysInfo.lang || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>时区</span>
                        <span className="select-text text-gray-300">{displaySysInfo.timezone || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>CPU</span>
                        <span className="select-text text-gray-300 text-xs">{displaySysInfo.cpuModel || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>核心数</span>
                        <span className="select-text text-gray-300">{displaySysInfo.cores || '加载中...'}</span>
                    </div>
                    <div className="flex justify-between">
                        <span>上次登录</span>
                        <span className="select-text text-gray-300">
                            {formatTimeWithTimezoneSync(connectedServer?.lastConnectTime, tz)}
                        </span>
                    </div>
                </div>

                <>
                    {lastUpdate && (
                        <div className="text-xs text-gray-500 text-right">
                            更新: {formatTimeWithTimezoneSync(lastUpdate.toISOString(), tz)}
                        </div>
                    )}

                    <div>
                        <div className="flex justify-between text-sm">
                            <span className="text-gray-400">
                                CPU 使用率
                                <span className="text-xs text-gray-500 ml-2">
                                    负载: {displayStats.loadAvg.join(' ')}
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
                            <span className="text-gray-400">内存</span>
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
                            <span className="text-gray-400">磁盘</span>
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

                    <div className="flex justify-between text-xs text-gray-500 pt-1 border-t border-[#3d3d3d]">
                        <span>连接模式: {getAgentModeText()}</span>
                        <span>运行: {formatUptime(displayStats.uptime)}</span>
                    </div>
                </>
            </div>
            <div className="h-18 flex-shrink-0" />
        </div>
    );
});

ServerStats.displayName = 'ServerStats';

export default ServerStats;