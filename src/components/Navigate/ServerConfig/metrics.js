// src/components/Navigate/ServerConfig/metrics.js

const PREAMBLE = `
export LC_ALL=C
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:$PATH
`;

export const NETWORK_INFO_COMMAND = `${PREAMBLE}
echo 'IP:'
hostname -I 2>/dev/null
echo
echo 'Interface:'
if command -v ip >/dev/null 2>&1; then
  ip -brief addr 2>/dev/null || ip addr 2>/dev/null || cat /proc/net/dev 2>/dev/null
elif [ -x /sbin/ip ]; then
  /sbin/ip -brief addr 2>/dev/null || /sbin/ip addr 2>/dev/null || cat /proc/net/dev 2>/dev/null
elif [ -x /usr/sbin/ip ]; then
  /usr/sbin/ip -brief addr 2>/dev/null || /usr/sbin/ip addr 2>/dev/null || cat /proc/net/dev 2>/dev/null
elif command -v ifconfig >/dev/null 2>&1; then
  ifconfig -a 2>/dev/null
elif [ -x /sbin/ifconfig ]; then
  /sbin/ifconfig -a 2>/dev/null
elif [ -x /usr/sbin/ifconfig ]; then
  /usr/sbin/ifconfig -a 2>/dev/null
else
  cat /proc/net/dev 2>/dev/null
fi
echo
echo 'Route:'
if command -v ip >/dev/null 2>&1; then
  (ip route 2>/dev/null || cat /proc/net/route 2>/dev/null) | head -20
elif [ -x /sbin/ip ]; then
  (/sbin/ip route 2>/dev/null || cat /proc/net/route 2>/dev/null) | head -20
elif [ -x /usr/sbin/ip ]; then
  (/usr/sbin/ip route 2>/dev/null || cat /proc/net/route 2>/dev/null) | head -20
elif command -v netstat >/dev/null 2>&1; then
  netstat -rn 2>/dev/null | head -20
elif [ -x /sbin/netstat ]; then
  /sbin/netstat -rn 2>/dev/null | head -20
else
  cat /proc/net/route 2>/dev/null
fi
echo
echo 'DNS:'
cat /etc/resolv.conf 2>/dev/null | head -20
`;

export const STORAGE_INFO_COMMAND = `${PREAMBLE}
df -hT 2>/dev/null
echo
echo 'Mounts:'
mount 2>/dev/null | head -30
`;

export const BASE_METRICS_COMMAND = `${PREAMBLE}
echo '@@CAP'
for c in iostat nvidia-smi smartctl sinfo squeue findmnt ethtool ps top firewall-cmd ufw nft iptables; do
  if command -v "$c" >/dev/null 2>&1; then echo "$c=1"; else echo "$c=0"; fi
done
echo '@@MEM'
cat /proc/meminfo 2>/dev/null
echo '@@LOAD'
cat /proc/loadavg 2>/dev/null
cat /proc/uptime 2>/dev/null
echo '@@CPU1'
cat /proc/stat 2>/dev/null
echo '@@DISK1'
cat /proc/diskstats 2>/dev/null
echo '@@NET1'
cat /proc/net/dev 2>/dev/null
echo '@@BLOCK'
for d in /sys/block/*; do
  [ -e "$d" ] && basename "$d"
done
echo '@@NETSYS'
for i in /sys/class/net/*; do
  [ -e "$i" ] || continue
  printf '%s|%s|%s|%s|%s\\n' "$(basename "$i")" "$(cat "$i/operstate" 2>/dev/null)" "$(cat "$i/mtu" 2>/dev/null)" "$(cat "$i/speed" 2>/dev/null)" "$(cat "$i/duplex" 2>/dev/null)"
done
echo '@@MOUNTS'
cat /proc/self/mountinfo 2>/dev/null
sleep 1
echo '@@CPU2'
cat /proc/stat 2>/dev/null
echo '@@DISK2'
cat /proc/diskstats 2>/dev/null
echo '@@NET2'
cat /proc/net/dev 2>/dev/null
`;

export const PROCESS_METRICS_COMMAND = `${PREAMBLE}
echo '@@CAP'
for c in ps top; do
  if command -v "$c" >/dev/null 2>&1; then echo "$c=1"; else echo "$c=0"; fi
done
echo '@@PROCESSES'
if command -v ps >/dev/null 2>&1; then
  PSBIN=$(command -v ps)
elif [ -x /bin/ps ]; then
  PSBIN=/bin/ps
elif [ -x /usr/bin/ps ]; then
  PSBIN=/usr/bin/ps
else
  PSBIN=''
fi
if [ -n "$PSBIN" ]; then
  psout=$("$PSBIN" -eo pid=,user=,pcpu=,pmem=,rss=,etime=,args= 2>/dev/null | head -80)
  if [ -z "$psout" ]; then
    psout=$("$PSBIN" aux 2>/dev/null | head -80)
  fi
  printf '%s\\n' "$psout"
fi
echo '@@PROCESSES_TOP'
if command -v top >/dev/null 2>&1; then
  TOPBIN=$(command -v top)
elif [ -x /bin/top ]; then
  TOPBIN=/bin/top
elif [ -x /usr/bin/top ]; then
  TOPBIN=/usr/bin/top
else
  TOPBIN=''
fi
if [ -n "$TOPBIN" ]; then
  topout=$("$TOPBIN" -b -n1 -w 512 2>/dev/null | head -120)
  if [ -z "$topout" ]; then
    topout=$("$TOPBIN" -b -n1 2>/dev/null | head -120)
  fi
  printf '%s\\n' "$topout"
fi
`;

export const FIREWALL_METRICS_COMMAND = `${PREAMBLE}
echo '@@FIREWALL'
if command -v firewall-cmd >/dev/null 2>&1; then
  echo 'manager=firewalld'
  firewall-cmd --state 2>&1
  firewall-cmd --list-all 2>&1 | head -80
elif command -v ufw >/dev/null 2>&1; then
  echo 'manager=ufw'
  ufw status verbose 2>&1 | head -80
elif command -v nft >/dev/null 2>&1; then
  echo 'manager=nftables'
  nft list ruleset 2>&1 | head -80
elif command -v iptables >/dev/null 2>&1; then
  echo 'manager=iptables'
  iptables -L -n -v 2>&1 | head -80
else
  echo 'manager=none'
fi
`;

export const SLURM_METRICS_COMMAND = `${PREAMBLE}
echo '@@SLURMVERSION'
sinfo -V 2>/dev/null || scontrol -V 2>/dev/null
echo '@@NODESTATE'
sinfo -h -o '%T' 2>/dev/null
echo '@@QUEUE'
squeue -h -t RUNNING,PENDING -o '%T|%r' 2>/dev/null
echo '@@PARTITIONS'
sinfo -h -o '%P|%D|%t|%C|%a' 2>/dev/null
echo '@@PARTITIONNODES'
sinfo -h -N -o '%P|%N|%T|%c|%m|%G' 2>/dev/null | head -1000
echo '@@DRAIN'
sinfo -h -R -o '%N|%E|%t|%D|%C' 2>/dev/null
echo '@@NODETRES'
scontrol show node -o 2>/dev/null | head -1000
`;

export const SLURM_STATS_COMMAND = `${PREAMBLE}
echo '@@SLURMVERSION'
sinfo -V 2>/dev/null || scontrol -V 2>/dev/null
echo '@@NODESTATE'
sinfo -h -o '%T' 2>/dev/null
echo '@@QUEUE'
squeue -h -t RUNNING,PENDING -o '%T|%r' 2>/dev/null
echo '@@PARTITIONS'
sinfo -h -o '%P|%D|%t|%C|%a' 2>/dev/null
`;

export const SQUEUE_COMMAND = `${PREAMBLE}
squeue -h -o '%i|%j|%u|%T|%C|%D|%N|%P|%m|%M|%l|%r|%Q|%q' 2>/dev/null
`;


function splitSections(text) {
    const sections = {};
    let current = '';
    for (const rawLine of String(text || '').split(/\r?\n/)) {
        const line = rawLine.trimEnd();
        if (line.startsWith('@@')) {
            current = line.slice(2).trim();
            sections[current] = [];
            continue;
        }
        if (current) sections[current].push(line);
    }
    return sections;
}

function parseKeyValue(lines) {
    const map = new Map();
    for (const line of lines || []) {
        const index = line.indexOf('=');
        if (index < 0) continue;
        map.set(line.slice(0, index).trim(), line.slice(index + 1).trim());
    }
    return map;
}

function parseMemory(lines) {
    const values = {};
    for (const line of lines || []) {
        const match = line.match(/^([^:]+):\s+(\d+)/);
        if (match) values[match[1]] = Number(match[2]) * 1024;
    }
    const total = values.MemTotal || 0;
    const available = values.MemAvailable || ((values.MemFree || 0) + (values.Buffers || 0) + (values.Cached || 0));
    const swapTotal = values.SwapTotal || 0;
    const swapFree = values.SwapFree || 0;
    return {
        total,
        available,
        used: Math.max(0, total - available),
        usedPercent: total > 0 ? Math.round(((total - available) / total) * 100) : 0,
        availablePercent: total > 0 ? Math.round((available / total) * 100) : 0,
        free: values.MemFree || 0,
        buffers: values.Buffers || 0,
        cached: values.Cached || 0,
        swapTotal,
        swapUsed: Math.max(0, swapTotal - swapFree),
        swapPercent: swapTotal > 0 ? Math.round(((swapTotal - swapFree) / swapTotal) * 100) : 0,
    };
}

function parseCpuLine(line) {
    const parts = line.trim().split(/\s+/);
    const values = parts.slice(1, 9).map(Number);
    if (values.length < 8 || values.some((value) => !Number.isFinite(value))) return null;
    const [user, nice, system, idle, iowait, irq, softirq, steal] = values;
    const total = values.reduce((sum, value) => sum + value, 0);
    return { name: parts[0], user, nice, system, idle, iowait, irq, softirq, steal, total };
}

function parseCpu(lines) {
    const result = { total: null, cores: [] };
    for (const line of lines || []) {
        const parsed = parseCpuLine(line);
        if (!parsed) continue;
        if (parsed.name === 'cpu') result.total = parsed;
        else if (/^cpu\d+$/.test(parsed.name)) result.cores.push(parsed);
    }
    return result;
}

function cpuUsage(before, after) {
    if (!before || !after) return null;
    const total = Math.max(1, after.total - before.total);
    const idle = Math.max(0, after.idle - before.idle);
    const iowait = Math.max(0, after.iowait - before.iowait);
    return {
        usage: Math.max(0, Math.min(100, Math.round((1 - idle / total) * 100))),
        iowait: Math.max(0, Math.min(100, Math.round((iowait / total) * 100))),
    };
}

function parseDiskStats(lines) {
    const devices = new Map();
    for (const line of lines || []) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 14) continue;
        const name = parts[2];
        devices.set(name, {
            reads: Number(parts[3]) || 0,
            sectorsRead: Number(parts[5]) || 0,
            readMs: Number(parts[6]) || 0,
            writes: Number(parts[7]) || 0,
            sectorsWritten: Number(parts[9]) || 0,
            writeMs: Number(parts[10]) || 0,
            ioMs: Number(parts[12]) || 0,
            queueMs: Number(parts[13]) || 0,
        });
    }
    return devices;
}

function parseNetDev(lines) {
    const interfaces = new Map();
    for (const line of lines || []) {
        if (!line.includes(':')) continue;
        const [namePart, dataPart] = line.split(':');
        if (!dataPart) continue;
        const name = namePart.trim();
        if (name === 'Inter-|' || name === 'face') continue;
        const fields = dataPart.trim().split(/\s+/).map(Number);
        if (fields.length < 16) continue;
        interfaces.set(name, {
            rxBytes: fields[0] || 0,
            rxPackets: fields[1] || 0,
            rxErrors: fields[2] || 0,
            rxDrops: fields[3] || 0,
            txBytes: fields[8] || 0,
            txPackets: fields[9] || 0,
            txErrors: fields[10] || 0,
            txDrops: fields[11] || 0,
        });
    }
    return interfaces;
}

function unescapeMount(value) {
    return String(value || '')
        .replace(/\\040/g, ' ')
        .replace(/\\011/g, '\t')
        .replace(/\\012/g, '\n')
        .replace(/\\134/g, '\\');
}

function parseMounts(lines) {
    const mounts = [];
    for (const line of lines || []) {
        const fields = line.trim().split(' ');
        if (fields.length < 10) continue;
        const separator = fields.indexOf('-');
        if (separator < 0) continue;
        const type = fields[separator + 1];
        if (!['nfs', 'nfs4', 'lustre', 'ceph', 'cifs', 'smb3', 'glusterfs'].includes(type)) continue;
        mounts.push({
            mount: unescapeMount(fields[4]),
            type,
            device: unescapeMount(fields[separator + 2]),
        });
    }
    return mounts;
}

function parseProcesses(lines) {
    const processes = [];
    for (const line of lines || []) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 5) continue;
        if (/^USER$/i.test(parts[0]) || /^PID$/i.test(parts[0])) continue;
        // 优先解析 ps -eo pid=,user=,...；失败时兼容 ps aux。
        if (/^\d+$/.test(parts[0])) {
            if (parts.length < 7) continue;
            processes.push({
                pid: Number(parts[0]),
                user: parts[1] || '',
                cpu: Number(parts[2]) || 0,
                mem: Number(parts[3]) || 0,
                rssKb: Number(parts[4]) || 0,
                etime: parts[5] || '',
                command: parts.slice(6).join(' '),
            });
            continue;
        }
        if (/^\d+$/.test(parts[1])) {
            processes.push({
                pid: Number(parts[1]),
                user: parts[0] || '',
                cpu: Number(parts[2]) || 0,
                mem: Number(parts[3]) || 0,
                rssKb: Number(parts[5]) || 0,
                etime: `${parts[8] || ''} ${parts[9] || ''}`.trim(),
                command: parts.slice(10).join(' '),
            });
        }
    }
    return processes.sort((a, b) => b.cpu - a.cpu).slice(0, 40);
}

function parseTopSize(value) {
    const text = String(value || '').trim().toLowerCase();
    const match = text.match(/^([\d.]+)\s*([kmgt]?)i?b?$/);
    if (!match) return 0;
    const amount = Number(match[1]) || 0;
    const unit = match[2];
    const factor = unit === 't' ? 1024 ** 3 : unit === 'g' ? 1024 ** 2 : unit === 'm' ? 1024 : 1;
    return amount * factor;
}

function parseTopProcesses(lines) {
    const processes = [];
    for (const line of lines || []) {
        const parts = line.trim().split(/\s+/);
        if (parts.length < 11 || !/^\d+$/.test(parts[0])) continue;
        processes.push({
            pid: Number(parts[0]),
            user: parts[1] || '',
            cpu: Number(parts[8]) || 0,
            mem: Number(parts[9]) || 0,
            rssKb: parseTopSize(parts[5]),
            etime: parts[10] || '',
            command: parts.slice(11).join(' '),
        });
    }
    return processes;
}

function parseFirewall(lines) {
    const source = lines || [];
    const managerLine = source.find((line) => line.startsWith('manager='));
    const manager = managerLine ? managerLine.slice('manager='.length).trim() : 'none';
    const content = source.filter((line) => line && !line.startsWith('manager='));
    const text = content.join('\n');
    let status = 'unknown';
    if (/not running|inactive|disabled/i.test(text)) status = 'inactive';
    else if (/running|active|enabled|Chain |table inet/i.test(text)) status = 'active';
    return { manager, status, text };
}

function parseDrainNodes(lines) {
    return (lines || []).map((line) => {
        const [nodes, reason, state, count, cpu] = line.split('|');
        return {
            nodes: String(nodes || '').trim(),
            reason: String(reason || '').trim(),
            state: String(state || '').trim(),
            count: Number(count) || 0,
            cpu: cpu || '',
        };
    }).filter((item) => item.nodes);
}

function extractGpuCount(value) {
    const text = String(value || '');
    const tres = text.match(/gres\/gpu=(\d+)/i);
    if (tres) return Number(tres[1]) || 0;
    const gres = text.match(/gpu(?::[^:,()]+)?:(\d+)/i);
    return gres ? Number(gres[1]) || 0 : 0;
}

function parseGpuNodesFromScontrol(lines) {
    const nodes = [];
    for (const line of lines || []) {
        const field = (name) => {
            const match = line.match(new RegExp(`(?:^|\\s)${name}=([^\\s]+)`));
            return match ? match[1] : '';
        };
        const name = field('NodeName');
        if (!name) continue;
        const cfg = field('CfgTRES');
        const alloc = field('AllocTRES');
        const gres = field('Gres');
        const total = extractGpuCount(cfg) || extractGpuCount(gres);
        if (total <= 0) continue;
        const used = Math.min(total, extractGpuCount(alloc));
        const typeMatch = String(gres).match(/gpu:([^:,()]+):/i);
        nodes.push({
            name,
            state: field('State') || '',
            gpuTotal: total,
            gpuUsed: used,
            gpuFree: Math.max(0, total - used),
            gpuType: typeMatch ? typeMatch[1] : '',
        });
    }
    nodes.sort((a, b) => a.name.localeCompare(b.name));
    return {
        nodes,
        summary: {
            nodes: nodes.length,
            total: nodes.reduce((sum, node) => sum + node.gpuTotal, 0),
            used: nodes.reduce((sum, node) => sum + node.gpuUsed, 0),
            free: nodes.reduce((sum, node) => sum + node.gpuFree, 0),
        },
    };
}

function parseSlurmStates(lines) {    const counts = {};
    for (const line of lines || []) {
        const state = line.trim().toLowerCase();
        if (!state) continue;
        counts[state] = (counts[state] || 0) + 1;
    }
    return counts;
}

function parseQueue(lines) {
    const counts = { running: 0, pending: 0 };
    const reasons = {};
    for (const line of lines || []) {
        if (!line.includes('|')) continue;
        const [state, reason] = line.split('|');
        if (state === 'RUNNING') counts.running += 1;
        else if (state === 'PENDING') {
            counts.pending += 1;
            const key = (reason || 'Unknown').trim();
            reasons[key] = (reasons[key] || 0) + 1;
        }
    }
    return { ...counts, reasons };
}

function parsePartitions(lines, nodeLines) {
    const items = new Map();
    for (const line of lines || []) {
        const [partition, nodes, state, cpu, avail] = line.split('|');
        const name = String(partition || '').replace(/\*$/, '');
        if (!name) continue;
        items.set(name, {
            partition: name,
            nodes: Number(nodes) || 0,
            state: state || '',
            cpu: cpu || '',
            avail: avail || '',
            nodeList: [],
        });
    }
    for (const line of nodeLines || []) {
        const [partition, node, state, cpus, memory, gres] = line.split('|');
        const name = String(partition || '').replace(/\*$/, '');
        if (!name || !node) continue;
        if (!items.has(name)) {
            items.set(name, {
                partition: name,
                nodes: 0,
                state: '',
                cpu: '',
                avail: '',
                nodeList: [],
            });
        }
        const item = items.get(name);
        const cleanState = String(state || '').replace(/[*~#!@$%^&]+/g, '');
        item.nodeList.push({
            name: node,
            state: cleanState,
            cpus: Number(cpus) || 0,
            memoryMb: Number(memory) || 0,
            gres: gres || '',
        });
    }
    for (const item of items.values()) {
        if (item.nodeList.length > 0) item.nodes = item.nodeList.length;
        item.nodeStates = item.nodeList.reduce((acc, node) => {
            acc[node.state] = (acc[node.state] || 0) + 1;
            return acc;
        }, {});
        item.nodeList.sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...items.values()].sort((a, b) => a.partition.localeCompare(b.partition));
}

function formatRate(bytes) {
    if (!Number.isFinite(bytes)) return '0 B/s';
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB/s`;
    if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB/s`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB/s`;
    return `${Math.round(bytes)} B/s`;
}

export function formatMetricBytes(bytes) {
    const value = Number(bytes) || 0;
    if (value >= 1024 ** 4) return `${(value / (1024 ** 4)).toFixed(2)} TB`;
    if (value >= 1024 ** 3) return `${(value / (1024 ** 3)).toFixed(1)} GB`;
    if (value >= 1024 ** 2) return `${(value / (1024 ** 2)).toFixed(1)} MB`;
    if (value >= 1024) return `${(value / 1024).toFixed(1)} KB`;
    return `${Math.round(value)} B`;
}

export { formatRate };

export function parseMetrics(stdout) {
    const sections = splitSections(stdout);
    const capabilities = parseKeyValue(sections.CAP);
    const memory = parseMemory(sections.MEM);
    const loadParts = String((sections.LOAD || [])[0] || '').trim().split(/\s+/);
    const uptimeSeconds = Number(String((sections.LOAD || [])[1] || '').trim().split(/\s+/)[0]) || 0;
    const cpuBefore = parseCpu(sections.CPU1);
    const cpuAfter = parseCpu(sections.CPU2);
    const totalCpu = cpuUsage(cpuBefore.total, cpuAfter.total);
    const coreUsage = cpuBefore.cores.map((core, index) => ({
        name: core.name,
        ...(cpuUsage(core, cpuAfter.cores[index]) || { usage: 0, iowait: 0 }),
    }));

    const blockNames = new Set((sections.BLOCK || []).map((name) => name.trim()).filter(Boolean));
    const disksBefore = parseDiskStats(sections.DISK1);
    const disksAfter = parseDiskStats(sections.DISK2);
    const disks = [];
    for (const [name, after] of disksAfter.entries()) {
        if (blockNames.size > 0 && !blockNames.has(name)) continue;
        if (/^(loop|ram|sr|fd)/.test(name)) continue;
        const before = disksBefore.get(name);
        if (!before) continue;
        const readSectors = Math.max(0, after.sectorsRead - before.sectorsRead);
        const writeSectors = Math.max(0, after.sectorsWritten - before.sectorsWritten);
        const readCount = Math.max(0, after.reads - before.reads);
        const writeCount = Math.max(0, after.writes - before.writes);
        const ioMs = Math.max(0, after.ioMs - before.ioMs);
        const queueMs = Math.max(0, after.queueMs - before.queueMs);
        const ioCount = readCount + writeCount;
        const latencyMs = Math.max(0, (after.readMs - before.readMs) + (after.writeMs - before.writeMs));
        disks.push({
            name,
            readBytesPerSec: (readSectors * 512) / 1,
            writeBytesPerSec: (writeSectors * 512) / 1,
            readIops: readCount,
            writeIops: writeCount,
            iops: ioCount,
            awaitMs: ioCount > 0 ? latencyMs / ioCount : 0,
            queue: queueMs / 1000,
            util: Math.max(0, Math.min(100, (ioMs / 1000) * 100)),
        });
    }

    const netBefore = parseNetDev(sections.NET1);
    const netAfter = parseNetDev(sections.NET2);
    const netSys = new Map();
    for (const line of sections.NETSYS || []) {
        const [name, state, mtu, speed, duplex] = line.split('|');
        if (name) netSys.set(name, { state, mtu, speed, duplex });
    }
    const interfaces = [];
    for (const [name, after] of netAfter.entries()) {
        const before = netBefore.get(name);
        if (!before) continue;
        const sys = netSys.get(name) || {};
        interfaces.push({
            name,
            rxBytesPerSec: Math.max(0, after.rxBytes - before.rxBytes),
            txBytesPerSec: Math.max(0, after.txBytes - before.txBytes),
            rxErrors: Math.max(0, after.rxErrors - before.rxErrors),
            txErrors: Math.max(0, after.txErrors - before.txErrors),
            rxDrops: Math.max(0, after.rxDrops - before.rxDrops),
            txDrops: Math.max(0, after.txDrops - before.txDrops),
            state: sys.state || '',
            mtu: sys.mtu || '',
            speed: sys.speed || '',
            duplex: sys.duplex || '',
        });
    }

    return {
        capabilities: Object.fromEntries([...capabilities.entries()].map(([key, value]) => [key, value === '1'])),
        memory,
        load: {
            one: Number(loadParts[0]) || 0,
            five: Number(loadParts[1]) || 0,
            fifteen: Number(loadParts[2]) || 0,
            running: String(loadParts[3] || '').split('/')[0] || '',
            processes: String(loadParts[3] || '').split('/')[1] || '',
        },
        uptimeSeconds,
        cpu: { ...(totalCpu || { usage: 0, iowait: 0 }), cores: coreUsage },
        disks: disks.sort((a, b) => a.name.localeCompare(b.name)),
        interfaces: interfaces.sort((a, b) => a.name.localeCompare(b.name)),
        sharedMounts: parseMounts(sections.MOUNTS),
        processes: (() => {
            const fromPs = parseProcesses(sections.PROCESSES);
            return fromPs.length > 0 ? fromPs : parseTopProcesses(sections.PROCESSES_TOP);
        })(),
        firewall: parseFirewall(sections.FIREWALL),
        slurm: {
            nodeStates: parseSlurmStates(sections.NODESTATE),
            queue: parseQueue(sections.QUEUE),
            partitions: parsePartitions(sections.PARTITIONS, sections.PARTITIONNODES),
        },
        totalSlurmNodes: new Set(
            (parsePartitions(sections.PARTITIONS, sections.PARTITIONNODES))
                .flatMap((item) => item.nodeList.map((node) => node.name))
        ).size,
    };
}

export function parseBaseMetrics(stdout) {
    const parsed = parseMetrics(stdout);
    return {
        capabilities: parsed.capabilities,
        memory: parsed.memory,
        load: parsed.load,
        uptimeSeconds: parsed.uptimeSeconds,
        cpu: parsed.cpu,
        disks: parsed.disks,
        interfaces: parsed.interfaces,
        sharedMounts: parsed.sharedMounts,
    };
}

export function parseProcessMetrics(stdout) {
    const sections = splitSections(stdout);
    const fromPs = parseProcesses(sections.PROCESSES);
    return {
        processes: fromPs.length > 0 ? fromPs : parseTopProcesses(sections.PROCESSES_TOP),
    };
}

export function parseFirewallMetrics(stdout) {
    const sections = splitSections(stdout);
    return { firewall: parseFirewall(sections.FIREWALL) };
}

export function parseSlurmMetrics(stdout) {
    const sections = splitSections(stdout);
    const partitions = parsePartitions(sections.PARTITIONS, sections.PARTITIONNODES);
    const gpuAlloc = parseGpuNodesFromScontrol(sections.NODETRES);
    return {
        slurmVersion: String((sections.SLURMVERSION || [])[0] || '').trim().replace(/^slurm\s+/i, ''),
        slurm: {
            nodeStates: parseSlurmStates(sections.NODESTATE),
            queue: parseQueue(sections.QUEUE),
            partitions,
            drainNodes: parseDrainNodes(sections.DRAIN),
            gpuNodes: gpuAlloc.nodes,
            gpuSummary: gpuAlloc.summary,
        },
        totalSlurmNodes: new Set(
            partitions.flatMap((item) => item.nodeList.map((node) => node.name))
        ).size,
    };
}

export function parseSlurmStats(stdout) {
    const sections = splitSections(stdout);
    const partitions = parsePartitions(sections.PARTITIONS, []);
    return {
        slurmVersion: String((sections.SLURMVERSION || [])[0] || '').trim().replace(/^slurm\s+/i, ''),
        slurm: {
            nodeStates: parseSlurmStates(sections.NODESTATE),
            queue: parseQueue(sections.QUEUE),
            partitions,
        },
        totalSlurmNodes: partitions.reduce((sum, item) => sum + (Number(item.nodes) || 0), 0),
    };
}

export function mergeMetrics(previous, patch) {
    const base = previous || {};
    const next = {
        ...base,
        ...patch,
        capabilities: {
            ...(base.capabilities || {}),
            ...(patch?.capabilities || {}),
        },
        slurm: {
            ...(base.slurm || {}),
            ...(patch?.slurm || {}),
        },
    };
    return next;
}
