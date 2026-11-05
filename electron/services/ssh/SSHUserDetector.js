// electron/services/ssh/SSHUserDetector.js
import { executeCommand } from './SSHCommandExecutor.js';

/**
 * 远端用户信息探测服务
 *
 * 功能：
 * - 连接成功后探测用户信息
 * - 获取 whoami, hostname, machine-id, home, uid, gid
 *
 * ⚠️ 重要改动：
 * - 原来并发 6 个 exec channel（Promise.all），在深信服 aTrust 环境下会被限流
 *   报 "(SSH) Channel open failure: open failed"
 * - 现在合并成【单条命令】，只开 1 个 exec channel
 * - 用 sentinel 分隔各字段，前端解析
 */
export async function detectUserInfo() {
    try {
        // 🔥 所有探测命令合并成一条，只开 1 个 channel
        const script = [
            'echo "===WHOAMI==="',
            'whoami 2>/dev/null || echo ""',
            'echo "===HOSTNAME==="',
            'hostname 2>/dev/null || echo ""',
            'echo "===MACHINEID==="',
            'cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null || echo ""',
            'echo "===HOME==="',
            'echo $HOME 2>/dev/null || echo ""',
            'echo "===UID==="',
            'id -u 2>/dev/null || echo 0',
            'echo "===GID==="',
            'id -g 2>/dev/null || echo 0',
            'echo "===END==="',
        ].join('\n');

        const result = await executeCommand(script, {
            background: false,
            timeout: 60000,   // 60 秒，给深信服审计留时间
        });

        if (!result.success) {
            console.error('❌ 探测用户信息失败:', result.error);
            return null;
        }

        const out = result.stdout || '';

        // sentinel 解析
        const section = (name) => {
            const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
            const m = out.match(re);
            return m ? m[1].trim() : '';
        };

        const info = {
            remoteUsername: section('WHOAMI'),
            hostname: section('HOSTNAME'),
            machineId: section('MACHINEID'),
            homeDir: section('HOME'),
            uid: parseInt(section('UID'), 10) || 0,
            gid: parseInt(section('GID'), 10) || 0,
        };

        console.log('👤 探测用户信息完成:', {
            username: info.remoteUsername,
            hostname: info.hostname,
            machineId: info.machineId ? info.machineId.slice(0, 8) + '...' : '',
            homeDir: info.homeDir,
            uid: info.uid,
            gid: info.gid,
        });

        return info;
    } catch (error) {
        console.error('❌ 探测用户信息异常:', error);
        return null;
    }
}

// ============================================================
// 以下独立函数保留，但不再被 detectUserInfo 调用
// 其他地方若有单独调用（不太可能），仍可用
// ============================================================

export async function getWhoami() {
    try {
        const result = await executeCommand('whoami 2>/dev/null || echo ""', {
            background: false,
            timeout: 60000,
        });
        return result.success ? result.stdout.trim() : '';
    } catch {
        return '';
    }
}

export async function getHostname() {
    try {
        const result = await executeCommand('hostname 2>/dev/null || echo ""', {
            background: false,
            timeout: 60000,
        });
        return result.success ? result.stdout.trim() : '';
    } catch {
        return '';
    }
}

export async function getMachineId() {
    try {
        const commands = [
            'cat /etc/machine-id 2>/dev/null || echo ""',
            'cat /var/lib/dbus/machine-id 2>/dev/null || echo ""',
            'dmidecode -s system-uuid 2>/dev/null || echo ""',
        ];

        for (const cmd of commands) {
            const result = await executeCommand(cmd, {
                background: false,
                timeout: 60000,
            });
            if (result.success && result.stdout.trim()) {
                return result.stdout.trim();
            }
        }
        return '';
    } catch {
        return '';
    }
}

export async function getHomeDir() {
    try {
        const result = await executeCommand('echo $HOME 2>/dev/null || echo ""', {
            background: false,
            timeout: 60000,
        });
        return result.success ? result.stdout.trim() : '';
    } catch {
        return '';
    }
}

export async function getUid() {
    try {
        const result = await executeCommand('id -u 2>/dev/null || echo 0', {
            background: false,
            timeout: 60000,
        });
        return result.success ? parseInt(result.stdout.trim(), 10) || 0 : 0;
    } catch {
        return 0;
    }
}

export async function getGid() {
    try {
        const result = await executeCommand('id -g 2>/dev/null || echo 0', {
            background: false,
            timeout: 60000,
        });
        return result.success ? parseInt(result.stdout.trim(), 10) || 0 : 0;
    } catch {
        return 0;
    }
}