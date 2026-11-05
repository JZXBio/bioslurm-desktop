#!/usr/bin/env node
// ~/.bioslurm/instances/<instance>/agent.cjs
// BioSlurm 远端 agent v1.5.0
// - v1.3：无活跃连接时，空闲 N 分钟后自动退出
// - v1.4：端口改为由 OS 分配（listen 0），启动后把实际端口写入端口文件
// - v1.4.1：exec 支持 stdin（解决大文件保存时 spawn E2BIG）
//           maxFrameSize 从 64MB 提到 256MB
// - v1.4.2：ptyOpen / ptyResize 增加 cols/rows 详细日志，便于排查终端宽度不同步
// - v1.4.3：LANG/LC_ALL 兜底从 zh_CN.UTF-8 改为 C.UTF-8（避免 setlocale 报错干扰 OSC 解析）
// - v1.4.4：空闲自退从 30 分钟改为 5 分钟；新增 pty.closeAll 主动关闭所有 pty
// - v1.5.0：多客户端隔离
//           * --instance <clientId>：一个客户端一个 agent 进程，端口文件按实例分目录
//           * 启动即生成随机 token 写入端口文件（0600），客户端必须先 hello 认证
//           * 端口文件格式 pid:port:token:version
//           * 不再依赖固定路径 ~/.bioslurm/agent.port，多人共用同一账号互不影响

'use strict';

const net = require('net');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec, spawn } = require('child_process');

// ============================================================
// 配置
// ============================================================
const PORT = parseInt(process.env.BIOSLURM_AGENT_PORT || '0', 10);
const HOST = '127.0.0.1';
const VERSION = '1.5.0';

const AGENT_DIR = path.join(os.homedir(), '.bioslurm');

function getArg(name) {
    const flag = `--${name}`;
    const i = process.argv.indexOf(flag);
    if (i >= 0 && i + 1 < process.argv.length) return process.argv[i + 1];
    return null;
}

const INSTANCE = String(
    getArg('instance') || process.env.BIOSLURM_AGENT_INSTANCE || 'default'
).replace(/[^a-zA-Z0-9_-]/g, '') || 'default';

const INSTANCE_DIR = path.join(AGENT_DIR, 'instances', INSTANCE);
const PORT_FILE = path.join(INSTANCE_DIR, 'agent.port');

// 认证 token：由 agent 自己生成，写进 0600 的端口文件；客户端通过 SSH 读出后再 hello。
// 不经过 argv / env / 命令行，避免 ps 泄露。
const TOKEN = crypto.randomBytes(16).toString('hex');

// 🔥 改：空闲自退 30 分钟 → 5 分钟
const IDLE_TIMEOUT_MS = parseInt(
    process.env.BIOSLURM_AGENT_IDLE_TIMEOUT || String(5 * 60 * 1000),
    10
);

const BLOCKED_PATHS = [
    '/proc/sysrq-trigger',
    '/proc/kcore',
];

// ============================================================
// 加载 node-pty
// ============================================================
let pty = null;
let ptyLoadError = null;

(function loadPty() {
    const candidates = [
        process.env.BIOSLURM_NODE_PTY_PATH,
        path.join(os.homedir(), '.bioslurm/node_modules/node-pty'),
        ...listRuntimePtyPaths(),
    ].filter(Boolean);

    for (const p of candidates) {
        try {
            pty = require(p);
            log('✅ node-pty 已加载:', p);
            return;
        } catch (e) {
            logErr(`尝试加载 node-pty 失败 [${p}]: ${e.message}`);
            ptyLoadError = e.message;
        }
    }
    logErr('❌ node-pty 加载失败，pty.* 不可用:', ptyLoadError);
})();

// 兼容：没传 BIOSLURM_NODE_PTY_PATH 时，扫一下新的共享运行时目录
function listRuntimePtyPaths() {
    const out = [];
    try {
        const runtimeDir = path.join(os.homedir(), '.bioslurm', 'runtime');
        for (const name of fs.readdirSync(runtimeDir)) {
            if (!name.startsWith('node-pty-')) continue;
            out.push(path.join(runtimeDir, name, 'node_modules', 'node-pty'));
        }
    } catch (_) {}
    return out;
}

// ============================================================
// 日志
// ============================================================
function log(...args) {
    const ts = new Date().toISOString();
    console.log(`[${ts}]`, ...args);
}
function logErr(...args) {
    const ts = new Date().toISOString();
    console.error(`[${ts}]`, ...args);
}

// ============================================================
// 端口文件管理
// ============================================================
function writePortFile(port) {
    try {
        fs.mkdirSync(INSTANCE_DIR, { recursive: true, mode: 0o700 });
        try { fs.chmodSync(INSTANCE_DIR, 0o700); } catch (_) {}

        // 格式：pid:port:token:version
        fs.writeFileSync(PORT_FILE, `${process.pid}:${port}:${TOKEN}:${VERSION}`, {
            encoding: 'utf8',
            mode: 0o600,
        });
        try { fs.chmodSync(PORT_FILE, 0o600); } catch (_) {}

        log(`📝 端口文件已写入: ${PORT_FILE} → ${process.pid}:${port} (token 已隐藏)`);
    } catch (e) {
        logErr('❌ 写端口文件失败:', e.message);
    }
}

function removePortFile() {
    try {
        if (fs.existsSync(PORT_FILE)) {
            const content = fs.readFileSync(PORT_FILE, 'utf8').trim();
            const [pidStr] = content.split(':');
            if (parseInt(pidStr, 10) === process.pid) {
                fs.unlinkSync(PORT_FILE);
                log(`📝 端口文件已删除: ${PORT_FILE}`);
            }
        }
    } catch (e) {
        // 忽略
    }
}

// ============================================================
// 帧协议
// ============================================================
class FrameParser {
    constructor() {
        this.buffer = Buffer.alloc(0);
        this.maxFrameSize = 256 * 1024 * 1024;
    }
    push(chunk) {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        const messages = [];
        while (this.buffer.length >= 4) {
            const len = this.buffer.readUInt32BE(0);
            if (len > this.maxFrameSize) throw new Error(`帧过大: ${len}`);
            if (this.buffer.length < 4 + len) break;
            const body = this.buffer.slice(4, 4 + len);
            this.buffer = this.buffer.slice(4 + len);
            try {
                messages.push(JSON.parse(body.toString('utf8')));
            } catch (e) {
                logErr('解析 JSON 失败:', e.message);
            }
        }
        return messages;
    }
}

function encodeFrame(obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32BE(body.length, 0);
    return Buffer.concat([header, body]);
}

// ============================================================
// 路径安全检查
// ============================================================
function checkPath(p) {
    if (typeof p !== 'string' || !p) throw new Error('路径不能为空');
    const normalized = path.resolve(p);
    for (const blocked of BLOCKED_PATHS) {
        if (normalized === blocked || normalized.startsWith(blocked + '/')) {
            throw new Error(`路径被禁止访问: ${p}`);
        }
    }
    return normalized;
}

// ============================================================
// PTY 会话管理
// ============================================================
const ptySessions = new Map();

function broadcastPtyOutput(ptyId, data) {
    const session = ptySessions.get(ptyId);
    if (!session) return;
    const frame = encodeFrame({
        type: 'pty.output',
        params: { ptyId, data },
    });
    for (const socket of session.sockets) {
        try { socket.write(frame); } catch (_) {}
    }
}

function broadcastPtyExit(ptyId, exitCode, signal) {
    const session = ptySessions.get(ptyId);
    if (!session) return;
    const frame = encodeFrame({
        type: 'pty.exit',
        params: { ptyId, exitCode: exitCode ?? 0, signal: signal ?? 0 },
    });
    for (const socket of session.sockets) {
        try { socket.write(frame); } catch (_) {}
    }
}

// ============================================================
// pty.open
// ============================================================
function ptyOpen(params = {}) {
    if (!pty) {
        throw new Error('node-pty 未加载: ' + (ptyLoadError || '未知错误'));
    }

    const {
        cols,
        rows,
        cwd,
        shell = '/bin/bash',
        args,
    } = params;

    log(
        `[PTY] pty.open 收到: cols=${cols} (type=${typeof cols}) ` +
        `rows=${rows} (type=${typeof rows}) cwd=${cwd || '(默认)'} ` +
        `shell=${shell} args=${JSON.stringify(args || null)}`
    );

    const finalCols = (typeof cols === 'number' && cols > 0) ? cols
        : (typeof cols === 'string' && parseInt(cols, 10) > 0) ? parseInt(cols, 10)
        : 80;
    const finalRows = (typeof rows === 'number' && rows > 0) ? rows
        : (typeof rows === 'string' && parseInt(rows, 10) > 0) ? parseInt(rows, 10)
        : 30;

    log(`[PTY] pty.open 使用: cols=${finalCols} rows=${finalRows}`);

    const ptyId = `pty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const env = {
        ...process.env,
        TERM: 'xterm-256color',
        LANG: process.env.LANG || 'C.UTF-8',
        LC_ALL: process.env.LC_ALL || process.env.LANG || 'C.UTF-8',
    };

    const shellArgs = Array.isArray(args) && args.length > 0
        ? args
        : ['-i'];

    log(`[PTY] spawn ${shell} ${shellArgs.join(' ')} cols=${finalCols} rows=${finalRows} cwd=${cwd || os.homedir()}`);

    let ptyProcess;
    try {
        ptyProcess = pty.spawn(shell, shellArgs, {
            name: 'xterm-256color',
            cols: finalCols,
            rows: finalRows,
            cwd: cwd || os.homedir(),
            env,
        });
    } catch (e) {
        logErr(`[PTY] spawn 失败: ${e.message}`);
        throw new Error(`pty.spawn 失败: ${e.message}`);
    }

    log(`[PTY] ${ptyId} 已创建，pid=${ptyProcess.pid} cols=${ptyProcess.cols} rows=${ptyProcess.rows}`);

    const session = {
        ptyProcess,
        sockets: new Set(),
        cols: finalCols,
        rows: finalRows,
    };
    ptySessions.set(ptyId, session);

    ptyProcess.onData((data) => {
        broadcastPtyOutput(ptyId, data);
    });

    ptyProcess.onExit(({ exitCode, signal }) => {
        log(`[PTY] ${ptyId} 退出，code=${exitCode}, signal=${signal}`);
        broadcastPtyExit(ptyId, exitCode, signal);
        ptySessions.delete(ptyId);
    });

    return { ptyId, cols: finalCols, rows: finalRows };
}

function ptyWrite(params = {}) {
    const { ptyId, data } = params;
    if (!ptyId || data === undefined) throw new Error('缺少 ptyId 或 data');
    const session = ptySessions.get(ptyId);
    if (!session) throw new Error('pty 不存在');
    try {
        session.ptyProcess.write(data);
    } catch (e) {
        throw new Error('写入失败: ' + e.message);
    }
    return { ok: true };
}

function ptyResize(params = {}) {
    const { ptyId, cols, rows } = params;

    log(
        `[PTY] pty.resize 收到: ptyId=${ptyId} ` +
        `cols=${cols} (type=${typeof cols}) rows=${rows} (type=${typeof rows})`
    );

    if (!ptyId) {
        logErr('[PTY] pty.resize 缺少 ptyId');
        throw new Error('缺少 ptyId');
    }

    const c = (typeof cols === 'number') ? cols
        : (typeof cols === 'string' ? parseInt(cols, 10) : NaN);
    const r = (typeof rows === 'number') ? rows
        : (typeof rows === 'string' ? parseInt(rows, 10) : NaN);

    if (!c || !r || c <= 0 || r <= 0 || isNaN(c) || isNaN(r)) {
        logErr(`[PTY] pty.resize 非法尺寸: cols=${cols} rows=${rows}`);
        throw new Error(`非法尺寸 cols=${cols} rows=${rows}`);
    }

    const session = ptySessions.get(ptyId);
    if (!session) {
        logErr(`[PTY] pty.resize 找不到 ptyId=${ptyId}，当前 ptySessions=[${Array.from(ptySessions.keys()).join(', ')}]`);
        throw new Error('pty 不存在');
    }

    try {
        session.ptyProcess.resize(c, r);
        session.cols = c;
        session.rows = r;
        log(`[PTY] ${ptyId} resize 成功 → ${c}x${r}`);
    } catch (e) {
        logErr(`[PTY] ${ptyId} resize 失败:`, e.message);
        throw new Error('resize 失败: ' + e.message);
    }

    return { ok: true, cols: c, rows: r };
}

function ptyClose(params = {}) {
    const { ptyId } = params;
    if (!ptyId) throw new Error('缺少 ptyId');
    const session = ptySessions.get(ptyId);
    if (!session) return { ok: true };

    try {
        session.ptyProcess.kill();
    } catch (_) {}

    setTimeout(() => {
        try {
            if (session.ptyProcess && session.ptyProcess.pid) {
                process.kill(session.ptyProcess.pid, 'SIGKILL');
            }
        } catch (_) {}
    }, 1000);

    ptySessions.delete(ptyId);
    log(`[PTY] ${ptyId} 已关闭`);
    return { ok: true };
}

// 🔥 新增：关闭所有 pty
function ptyCloseAll() {
    let count = 0;
    for (const [ptyId, session] of ptySessions) {
        try {
            session.ptyProcess.kill();
        } catch (_) {}
        setTimeout(() => {
            try {
                if (session.ptyProcess && session.ptyProcess.pid) {
                    process.kill(session.ptyProcess.pid, 'SIGKILL');
                }
            } catch (_) {}
        }, 1000);
        ptySessions.delete(ptyId);
        count++;
    }
    log(`[PTY] pty.closeAll 关闭 ${count} 个 pty`);
    return { ok: true, count };
}

function ptyAttach(socket, ptyId) {
    const session = ptySessions.get(ptyId);
    if (session) session.sockets.add(socket);
}

function ptyDetachAll(socket) {
    for (const session of ptySessions.values()) {
        session.sockets.delete(socket);
    }
}

// ============================================================
// 空闲自退管理
// ============================================================
let activeSockets = 0;
let idleTimer = null;

function scheduleIdleShutdown() {
    if (idleTimer) return;
    const minutes = Math.round(IDLE_TIMEOUT_MS / 60000);
    log(`⏱️ 无活跃连接，将在 ${minutes} 分钟后自动退出`);
    idleTimer = setTimeout(() => {
        log(`⏱️ 空闲超时（${minutes} 分钟无连接），agent 退出`);
        for (const [ptyId, session] of ptySessions) {
            try { session.ptyProcess.kill(); } catch (_) {}
            ptySessions.delete(ptyId);
        }
        removePortFile();
        process.exit(0);
    }, IDLE_TIMEOUT_MS);
}

function cancelIdleShutdown() {
    if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
        log('⏱️ 有新连接，取消空闲退出倒计时');
    }
}

// ============================================================
// 请求处理
// ============================================================
const handlers = {
    async ping() {
        return {
            pong: true,
            version: VERSION,
            pid: process.pid,
            port: server.address()?.port || 0,
            ptyAvailable: !!pty,
            activeSockets,
        };
    },

    async userinfo() {
        const [username, hostname, machineId, homeDir, uid, gid] = await Promise.all([
            runOnce('whoami'),
            runOnce('hostname'),
            runOnce('cat /etc/machine-id 2>/dev/null || cat /var/lib/dbus/machine-id 2>/dev/null'),
            runOnce('echo $HOME'),
            runOnce('id -u'),
            runOnce('id -g'),
        ]);
        return {
            remoteUsername: username.trim(),
            hostname: hostname.trim(),
            machineId: machineId.trim(),
            homeDir: homeDir.trim(),
            uid: parseInt(uid, 10) || 0,
            gid: parseInt(gid, 10) || 0,
        };
    },

    async sysinfo() {
        const script = [
            'echo "===HOSTNAME==="; hostname',
            'echo "===OS==="; cat /etc/os-release 2>/dev/null | grep -E "^(NAME|VERSION)=" | head -2',
            'echo "===KERNEL==="; uname -r',
            'echo "===ARCH==="; uname -m',
            'echo "===SHELL==="; echo $SHELL',
            'echo "===LANG==="; echo $LANG',
            'echo "===TZ==="; timedatectl 2>/dev/null | grep "Time zone" | awk "{print \\$3}" || echo ""',
            'echo "===CPU==="; cat /proc/cpuinfo 2>/dev/null | grep "model name" | head -1',
            'echo "===CORES==="; nproc',
        ].join('; ');

        const out = await runOnce(script);
        const section = (name) => {
            const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
            const m = out.match(re);
            return m ? m[1].trim() : '';
        };

        let osName = 'Unknown', osVersion = '';
        for (const line of section('OS').split('\n')) {
            if (line.startsWith('NAME=')) osName = line.replace('NAME=', '').replace(/"/g, '').trim();
            if (line.startsWith('VERSION=')) osVersion = line.replace('VERSION=', '').replace(/"/g, '').trim();
        }

        let cpuModel = 'Unknown';
        const cpuMatch = section('CPU').match(/model name\s*:\s*(.+)/);
        if (cpuMatch) cpuModel = cpuMatch[1].trim();

        return {
            hostname: section('HOSTNAME') || 'Unknown',
            os: {
                name: osName,
                version: osVersion,
                kernel: section('KERNEL') || 'Unknown',
                arch: section('ARCH') || 'Unknown',
            },
            shell: section('SHELL') || 'Unknown',
            lang: section('LANG') || 'Unknown',
            timezone: section('TZ') || 'Unknown',
            cpuModel,
            cores: parseInt(section('CORES'), 10) || 1,
        };
    },

    async 'fs.stat'(params) {
        const p = checkPath(params.path);
        const stat = await fsp.stat(p);
        return {
            size: stat.size, mode: stat.mode, mtime: stat.mtime.toISOString(),
            isDirectory: stat.isDirectory(), isFile: stat.isFile(), isSymbolicLink: stat.isSymbolicLink(),
        };
    },

    async 'fs.lstat'(params) {
        const p = checkPath(params.path);
        const stat = await fsp.lstat(p);
        return {
            size: stat.size, mode: stat.mode, mtime: stat.mtime.toISOString(),
            isDirectory: stat.isDirectory(), isFile: stat.isFile(), isSymbolicLink: stat.isSymbolicLink(),
        };
    },

    async 'fs.readFile'(params) {
        const p = checkPath(params.path);
        const content = await fsp.readFile(p, params.encoding || 'utf8');
        return { content };
    },

    async 'fs.readFileBase64'(params) {
        const p = checkPath(params.path);
        const buf = await fsp.readFile(p);
        return { base64: buf.toString('base64'), size: buf.length };
    },

    async 'fs.writeFile'(params) {
        const p = checkPath(params.path);
        await fsp.writeFile(p, params.content, params.encoding || 'utf8');
        return { ok: true };
    },

    async 'fs.writeFileBase64'(params) {
        const p = checkPath(params.path);
        await fsp.writeFile(p, Buffer.from(params.base64, 'base64'));
        return { ok: true };
    },

    async 'fs.readdir'(params) {
        const p = checkPath(params.path);
        const entries = await fsp.readdir(p, { withFileTypes: true });
        const result = [];
        for (const e of entries) {
            const fullPath = path.join(p, e.name);
            let stat = null;
            try { stat = await fsp.lstat(fullPath); } catch (_) {}
            result.push({
                name: e.name, path: fullPath,
                isDirectory: e.isDirectory(), isFile: e.isFile(), isSymbolicLink: e.isSymbolicLink(),
                size: stat ? stat.size : 0,
                mtime: stat ? stat.mtime.toISOString() : '',
                mode: stat ? stat.mode : 0,
            });
        }
        return { entries: result };
    },

    async 'fs.mkdir'(params) {
        const p = checkPath(params.path);
        await fsp.mkdir(p, { recursive: !!params.recursive });
        return { ok: true };
    },

    async 'fs.rm'(params) {
        const p = checkPath(params.path);
        await fsp.rm(p, { recursive: !!params.recursive, force: !!params.force });
        return { ok: true };
    },

    async 'fs.rename'(params) {
        await fsp.rename(checkPath(params.oldPath), checkPath(params.newPath));
        return { ok: true };
    },

    async 'fs.copyFile'(params) {
        await fsp.copyFile(checkPath(params.src), checkPath(params.dest));
        return { ok: true };
    },

    async 'fs.chmod'(params) {
        await fsp.chmod(checkPath(params.path), params.mode);
        return { ok: true };
    },

    async 'fs.readlink'(params) {
        const p = checkPath(params.path);
        const target = await fsp.readlink(p);
        return { target };
    },

    async 'fs.realpath'(params) {
        const p = checkPath(params.path);
        return { realPath: await fsp.realpath(p) };
    },

    async 'fs.exists'(params) {
        const p = checkPath(params.path);
        try { await fsp.access(p); return { exists: true }; }
        catch (_) { return { exists: false }; }
    },

    async exec(params) {
        const { command, timeout = 30000, cwd, stdin } = params;
        if (!command) throw new Error('命令不能为空');
        return await runCommandWithStdin(command, { timeout, cwd, stdin });
    },

    async 'pty.open'(params) { return ptyOpen(params); },
    async 'pty.write'(params) { return ptyWrite(params); },
    async 'pty.resize'(params) { return ptyResize(params); },
    async 'pty.close'(params) { return ptyClose(params); },

    // 🔥 新增：关闭所有 pty
    async 'pty.closeAll'() { return ptyCloseAll(); },

    async shutdown() {
        log('收到 shutdown 请求，3 秒后退出');
        // 先关所有 pty
        for (const [ptyId, session] of ptySessions) {
            try { session.ptyProcess.kill(); } catch (_) {}
            ptySessions.delete(ptyId);
        }
        removePortFile();
        setTimeout(() => process.exit(0), 3000);
        return { ok: true };
    },
};

// ============================================================
// 命令执行辅助
// ============================================================
function runOnce(command) {
    return new Promise((resolve, reject) => {
        const child = exec(command, { timeout: 30000, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
            if (err) reject(err);
            else resolve(stdout);
        });

        try { child.stdin.end(); } catch (_) {}

        child.on('error', reject);
    });
}

function runCommandWithStdin(command, { timeout = 30000, cwd, stdin } = {}) {
    return new Promise((resolve) => {
        let child;
        try {
            child = spawn('/bin/bash', ['--norc', '-c', command], {
                cwd: cwd || undefined,
                env: process.env,
            });
        } catch (e) {
            logErr('[exec] spawn 失败:', e.message);
            return resolve({
                stdout: '',
                stderr: `spawn failed: ${e.message}`,
                code: -1,
            });
        }

        let stdout = '';
        let stderr = '';
        let settled = false;

        const settle = (result) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            resolve(result);
        };

        const MAX_BUFFER = 100 * 1024 * 1024;

        child.stdout.on('data', (d) => {
            if (stdout.length + d.length > MAX_BUFFER) {
                try { child.kill('SIGKILL'); } catch (_) {}
                return;
            }
            stdout += d.toString();
        });

        child.stderr.on('data', (d) => {
            if (stderr.length + d.length > MAX_BUFFER) return;
            stderr += d.toString();
        });

        child.on('error', (e) => {
            settle({
                stdout,
                stderr: stderr + (stderr ? '\n' : '') + `spawn error: ${e.message}`,
                code: -1,
            });
        });

        child.on('close', (code) => {
            settle({
                stdout,
                stderr,
                code: code === null ? -1 : code,
            });
        });

        if (stdin !== undefined && stdin !== null) {
            try {
                child.stdin.write(stdin);
                child.stdin.end();
            } catch (e) {
                logErr('[exec] 写入 stdin 失败:', e.message);
                try { child.stdin.end(); } catch (_) {}
            }
        } else {
            try { child.stdin.end(); } catch (_) {}
        }

        let timer = null;
        if (timeout > 0) {
            timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                try { child.kill('SIGKILL'); } catch (_) {}
                resolve({
                    stdout,
                    stderr: stderr + (stderr ? '\n' : '') + `[agent] 命令超时 (${timeout}ms)`,
                    code: -1,
                });
            }, timeout);
        }
    });
}

// ============================================================
// 连接处理
// ============================================================
function verifyToken(t) {
    if (typeof t !== 'string' || t.length !== TOKEN.length) return false;
    try {
        return crypto.timingSafeEqual(Buffer.from(t, 'utf8'), Buffer.from(TOKEN, 'utf8'));
    } catch (_) {
        return false;
    }
}

function handleConnection(socket) {
    activeSockets++;
    cancelIdleShutdown();

    socket.authed = false;
    socket.clientId = null;

    log(`新连接: ${socket.remoteAddress}:${socket.remotePort} (活跃连接 ${activeSockets})`);

    // 10 秒内不认证就断开，避免匿名连接长期占用
    socket.authTimer = setTimeout(() => {
        if (!socket.authed) {
            logErr('连接 10s 内未认证，断开');
            socket.destroy();
        }
    }, 10000);

    const parser = new FrameParser();

    socket.on('data', async (chunk) => {
        let messages;
        try {
            messages = parser.push(chunk);
        } catch (e) {
            logErr('帧解析失败:', e.message);
            socket.destroy();
            return;
        }

        for (const msg of messages) {
            await dispatch(socket, msg);
        }
    });

    socket.on('error', (e) => {
        logErr('连接错误:', e.message);
    });

    socket.on('close', () => {
        if (socket.authTimer) {
            clearTimeout(socket.authTimer);
            socket.authTimer = null;
        }
        activeSockets = Math.max(0, activeSockets - 1);
        log(`连接关闭: ${socket.remoteAddress}:${socket.remotePort} (活跃连接 ${activeSockets})`);
        ptyDetachAll(socket);

        if (activeSockets === 0) {
            scheduleIdleShutdown();
        }
    });
}

async function dispatch(socket, msg) {
    const { id, type } = msg;
    const params = msg.params || {};

    if (!type) {
        sendError(socket, id, '缺少 type');
        return;
    }

    // ---------- 认证 ----------
    if (type === 'hello') {
        if (socket.authed) {
            sendOk(socket, id, {
                version: VERSION,
                instance: INSTANCE,
                ptyAvailable: !!pty,
                already: true,
            });
            return;
        }

        if (!verifyToken(params.token)) {
            logErr(
                `认证失败: clientId=${params.clientId || '?'} ` +
                `remote=${socket.remoteAddress}:${socket.remotePort}`
            );
            sendError(socket, id, '认证失败');
            socket.end();
            return;
        }

        socket.authed = true;
        socket.clientId = String(params.clientId || 'unknown');
        if (socket.authTimer) {
            clearTimeout(socket.authTimer);
            socket.authTimer = null;
        }

        log(
            `✅ 客户端已认证: ${socket.clientId} ` +
            `(client v${params.version || '?'}, agent v${VERSION}, instance=${INSTANCE})`
        );
        sendOk(socket, id, {
            version: VERSION,
            instance: INSTANCE,
            ptyAvailable: !!pty,
        });
        return;
    }

    if (!socket.authed) {
        logErr(`未认证请求被拒绝: type=${type}`);
        sendError(socket, id, '未认证');
        socket.end();
        return;
    }

    if (type === 'pty.open' || type === 'pty.resize') {
        log(`[dispatch] ${type} params=${JSON.stringify(params)}`);
    }

    const handler = handlers[type];
    if (!handler) {
        sendError(socket, id, `未知请求类型: ${type}`);
        return;
    }

    try {
        const data = await handler(params);

        if (type === 'pty.open' && data && data.ptyId) {
            ptyAttach(socket, data.ptyId);
        }

        sendOk(socket, id, data);
    } catch (e) {
        sendError(socket, id, e.message || String(e));
    }
}

function sendOk(socket, id, data) {
    try {
        socket.write(encodeFrame({ id, ok: true, data }));
    } catch (e) {
        logErr('发送响应失败:', e.message);
    }
}

function sendError(socket, id, error) {
    try {
        socket.write(encodeFrame({ id, ok: false, error }));
    } catch (e) {
        logErr('发送错误失败:', e.message);
    }
}

// ============================================================
// 启动
// ============================================================
const server = net.createServer(handleConnection);

server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
        logErr(`端口 ${PORT} 已被占用`);
        process.exit(2);
    } else {
        logErr('server 错误:', e);
        process.exit(3);
    }
});

server.listen(PORT, HOST, () => {
    const actualPort = server.address().port;

    log(`✅ BioSlurm agent v${VERSION} 启动`);
    log(`   监听 ${HOST}:${actualPort}`);
    log(`   实例 ${INSTANCE}`);
    log(`   PID ${process.pid}`);
    log(`   Node ${process.version}`);
    log(`   家目录 ${os.homedir()}`);
    log(`   node-pty: ${pty ? '✅ 可用' : '❌ 不可用'}`);
    log(`   空闲自退: ${Math.round(IDLE_TIMEOUT_MS / 60000)} 分钟`);

    writePortFile(actualPort);
    scheduleIdleShutdown();
});

process.on('SIGINT', () => {
    log('收到 SIGINT，清理 pty 并退出');
    for (const [ptyId, session] of ptySessions) {
        try { session.ptyProcess.kill(); } catch (_) {}
    }
    removePortFile();
    setTimeout(() => process.exit(0), 500);
});

process.on('SIGTERM', () => {
    log('收到 SIGTERM，清理 pty 并退出');
    for (const [ptyId, session] of ptySessions) {
        try { session.ptyProcess.kill(); } catch (_) {}
        ptySessions.delete(ptyId);
    }
    removePortFile();
    process.exit(0);
});

process.on('uncaughtException', (e) => {
    logErr('未捕获异常:', e);
});

process.on('unhandledRejection', (e) => {
    logErr('未处理的 Promise rejection:', e);
});