// electron/services/ssh/SSHConnectionPool.js
import { Client } from 'ssh2';
import fs from 'fs';
import net from 'net';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { BrowserWindow, app } from 'electron';
import {
    generateSessionId,
    createServerUserSession,
    updateServerUserSession,
    backfillBootId,
} from '../database/repositories/ServerUserSessionRepository.js';
import { getAgentClient, resetAgentClient } from './AgentClient.js';
import { getClientId } from '../config.js';

let sshClient = null;
let isConnected = false;
let sftpClient = null;
let sftpPromise = null;

let currentSessionId = null;
let currentBootId = null;

let agentHeartbeatTimer = null;
let agentReadyUnsubscribe = null;
let agentStartPromise = null;
let agentStartGeneration = 0;

// 当前 agent 的实际端口（由 startAgent 从端口文件读取后设置）
let currentAgentPort = null;

// 当前 agent 模式：'agent' | 'exec' | 'disconnected' | 'unknown'
let currentAgentMode = 'unknown';
let agentSwitchState = { status: 'idle', error: '' };
let autoAgentSwitchTimer = null;
let autoAgentSwitchAttempted = false;
let agentSwitchCancelled = false;

// ============================================================
// 连接状态推送（窗口标题用）
//   state: 'connecting' | 'connected' | 'disconnected'
// 用 generation 防止旧连接的 close 回调覆盖新连接的状态
// ============================================================
let currentServerName = null;
let currentServerHost = null;
let connectionGeneration = 0;
const connectionStateListeners = new Set();
let lastConnectionConfig = null;
let sshReconnectTimer = null;
let sshReconnectAttempt = 0;
let sshUserDisconnect = false;


function clearSshReconnectTimer() {
    if (sshReconnectTimer) {
        clearTimeout(sshReconnectTimer);
        sshReconnectTimer = null;
    }
}

function scheduleSshReconnect() {
    if (sshUserDisconnect || !lastConnectionConfig || sshReconnectTimer) return;
    if (sshReconnectAttempt >= 10) {
        console.warn('🔌 [SSH] 自动重连次数已达上限');
        notifyDisconnected('ssh-close', '自动重连失败', { autoReconnect: false });
        return;
    }
    sshReconnectAttempt += 1;
    const delay = Math.min(30000, 1000 * Math.pow(2, sshReconnectAttempt - 1));
    console.warn(`🔁 [SSH] ${delay}ms 后尝试第 ${sshReconnectAttempt} 次自动重连`);
    sshReconnectTimer = setTimeout(async () => {
        sshReconnectTimer = null;
        if (sshUserDisconnect || !lastConnectionConfig) return;
        const config = { ...lastConnectionConfig };
        try {
            await connectSsh(config, { auto: true });
            sshReconnectAttempt = 0;
            console.log('✅ [SSH] 自动重连成功');
        } catch (error) {
            console.warn('❌ [SSH] 自动重连失败:', error.message);
            scheduleSshReconnect();
        }
    }, delay);
    sshReconnectTimer.unref?.();
}


export function onConnectionStateChange(fn) {
    connectionStateListeners.add(fn);
    return () => connectionStateListeners.delete(fn);
}

export function getCurrentServerName() {
    return currentServerName;
}

function emitConnectionState(state, serverName, gen, serverHost) {
    if (gen !== undefined && gen !== connectionGeneration) return;
    for (const fn of connectionStateListeners) {
        try {
            fn({ state, serverName, serverHost });
        } catch (e) {
            console.warn('⚠️ 连接状态监听器执行失败:', e.message);
        }
    }
}

const userCache = new Map();
const groupCache = new Map();
const runningProcesses = new Map();

// ============================================================
// 远端下载慢速检测
// ============================================================
const DL_WARMUP_MS      = 8 * 1000;
const DL_SLOW_WINDOW_MS = 15 * 1000;
const DL_SLOW_MIN_BYTES = 512 * 1024;
const DL_TIMEOUT_MS     = 5 * 60 * 1000;

// ============================================================
// 连接步骤广播
// ============================================================
function sendConnectStep(step, host) {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('ssh:connect-step', { step, host });
            }
        }
    } catch (e) {}
}

// ============================================================
// Agent 模式推送
// ============================================================
function notifyAgentMode(mode) {
    try {
        console.log(`📡 [Agent] 模式变化 → ${mode}`);
        currentAgentMode = mode;
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('agent:mode-changed', { mode });
            }
        }
    } catch (e) {}
}

function notifyAgentSwitchState(status, error = '') {
    agentSwitchState = { status, error };
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('agent:switch-state-changed', agentSwitchState);
            }
        }
    } catch (e) {}
}

export function getAgentSwitchState() {
    return { ...agentSwitchState };
}

function resetAgentSwitchState() {
    if (autoAgentSwitchTimer) {
        clearTimeout(autoAgentSwitchTimer);
        autoAgentSwitchTimer = null;
    }
    autoAgentSwitchAttempted = false;
    agentSwitchCancelled = false;
    agentSwitchState = { status: 'idle', error: '' };
}

// ============================================================
// 断开推送
//
//   reason: 'ssh-close'        → SSH 连接关闭（keepalive 超时 / 对端主动关）
//           'user-disconnect'  → 用户主动断开
// ============================================================
function notifyDisconnected(reason, detail = '', options = {}) {
    console.warn(`🔌 [SSH] 推送断开: reason=${reason}, detail=${detail}`);
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('ssh:disconnected', {
                    reason,
                    detail,
                    autoReconnect: options.autoReconnect === true,
                    at: Date.now(),
                });
            }
        }
    } catch (e) {}
}

// ============================================================
// node 准备进度推送
// ============================================================
function notifyReconnected() {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('ssh:reconnected', { at: Date.now() });
            }
        }
    } catch (e) {}
}

function notifyNodePrep(stage, percent, message, remoteDir = '') {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('agent:node-prep-progress', {
                    stage,
                    percent,
                    message,
                    remoteDir,
                });
            }
        }
    } catch (e) {}
}

export function getSessionId() {
    return currentSessionId;
}

export function getBootId() {
    return currentBootId;
}

export function getCurrentAgentMode() {
    return currentAgentMode;
}

// ============================================================
// 探测 boot_id
// ============================================================
async function detectBootId() {
    try {
        const { executeCommand } = await import('./SSHCommandExecutor.js');

        const r1 = await executeCommand(
            'cat /proc/sys/kernel/random/boot_id 2>/dev/null || echo ""',
            { background: false, timeout: 30000 }
        );
        if (r1.success && r1.stdout.trim()) return r1.stdout.trim();

        const r2 = await executeCommand(
            "grep '^btime' /proc/stat 2>/dev/null | awk '{print $2}'",
            { background: false, timeout: 30000 }
        );
        if (r2.success && r2.stdout.trim()) return `btime-${r2.stdout.trim()}`;

        return null;
    } catch (e) {
        console.warn('⚠️ 探测 boot_id 失败:', e.message);
        return null;
    }
}

// ============================================================
// 远端 agent 常量
//
// 布局（多人共用同一远端账号时按客户端隔离）：
//   ~/.bioslurm/runtime/node-<ver>/node                 共享，只读
//   ~/.bioslurm/runtime/node-pty-<hash>/node_modules/... 共享，只读
//   ~/.bioslurm/instances/<clientId>/agent.cjs          每客户端一份
//   ~/.bioslurm/instances/<clientId>/agent.port         pid:port:token:version
//   ~/.bioslurm/instances/<clientId>/agent.log
// ============================================================
const REMOTE_DIR = '.bioslurm';
const RUNTIME_DIR_REL = `${REMOTE_DIR}/runtime`;
const INSTANCES_DIR_REL = `${REMOTE_DIR}/instances`;

const NODE_VERSION = 'v20.18.0';
const NODE_DIRNAME = `node-${NODE_VERSION}-linux-x64-glibc-217`;
const NODE_ARCHIVE = `${NODE_DIRNAME}.tar.gz`;
const NODE_DOWNLOAD = `https://unofficial-builds.nodejs.org/download/release/${NODE_VERSION}/${NODE_ARCHIVE}`;

// agent 版本：直接读本地 resources/node/agent.js，避免两处手改不同步
let cachedAgentVersion = null;
function getLocalAgentVersion() {
    if (cachedAgentVersion) return cachedAgentVersion;
    try {
        const src = fs.readFileSync(getLocalResourcePath('agent.js'), 'utf8');
        const m = src.match(/const VERSION = '([^']+)'/);
        cachedAgentVersion = m ? m[1] : 'unknown';
    } catch (e) {
        console.warn('⚠️ 读取本地 agent 版本失败:', e.message);
        cachedAgentVersion = 'unknown';
    }
    return cachedAgentVersion;
}

// node-pty 运行时版本：用包内容哈希，换包自动换目录，不用手改版本号
let cachedPtyRuntimeVersion = null;
function getPtyRuntimeVersion() {
    if (cachedPtyRuntimeVersion) return cachedPtyRuntimeVersion;
    try {
        const buf = fs.readFileSync(getLocalResourcePath('node-pty-built.tar.gz'));
        cachedPtyRuntimeVersion = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
    } catch (e) {
        console.warn('⚠️ 读取本地 node-pty 包失败:', e.message);
        cachedPtyRuntimeVersion = 'missing';
    }
    return cachedPtyRuntimeVersion;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

// ============================================================
// execScript
// ============================================================
function execScript(script, timeoutMs = 0) {
    return new Promise((resolve, reject) => {
        if (!sshClient || !isConnected) {
            return reject(new Error('SSH 未连接'));
        }

        sshClient.exec(script, (err, stream) => {
            if (err) return reject(err);

            let buf = '';
            let settled = false;

            const onData = (d) => { buf += d.toString(); };
            stream.on('data', onData);
            stream.stderr.on('data', onData);

            let timer = null;
            if (timeoutMs > 0) {
                timer = setTimeout(() => {
                    if (settled) return;
                    settled = true;
                    try { stream.destroy(); } catch (_) {}
                    reject(new Error(`execScript 超时 (${timeoutMs}ms): ${script.slice(0, 60)}...`));
                }, timeoutMs);
            }

            stream.on('close', () => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                resolve(buf);
            });

            stream.on('error', (e) => {
                if (settled) return;
                settled = true;
                if (timer) clearTimeout(timer);
                reject(e);
            });
        });
    });
}

// ============================================================
// 本地资源路径
// ============================================================
function getLocalResourcePath(fileName) {
    if (app.isPackaged) {
        return path.join(process.resourcesPath, 'node', fileName);
    }
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = path.dirname(__filename);
    const projectRoot = path.resolve(__dirname, '..', '..', '..');
    return path.join(projectRoot, 'resources', 'node', fileName);
}

// ============================================================
// SFTP 上传（带进度 + 节流）
// ============================================================
function sftpFastPutWithProgress(sftp, localPath, remotePath, label, remoteDir) {
    return new Promise((resolve, reject) => {
        let totalSize = 0;
        try {
            totalSize = fs.statSync(localPath).size;
        } catch (e) {
            return reject(new Error('读取本地文件失败: ' + e.message));
        }

        let lastPct = -1;
        let lastAt = 0;

        sftp.fastPut(
            localPath,
            remotePath,
            {
                concurrency: 16,
                chunkSize: 32768,
                step: (transferred) => {
                    const now = Date.now();
                    const pct = totalSize > 0
                        ? Math.min(100, Math.round((transferred / totalSize) * 100))
                        : 0;

                    if (pct !== lastPct && now - lastAt >= 100) {
                        lastPct = pct;
                        lastAt = now;
                        notifyNodePrep('uploading', pct, `${label} ${pct}%`, remoteDir);
                    }
                },
            },
            (err) => {
                if (err) {
                    reject(new Error(`${label}失败: ${err.message}`));
                } else {
                    notifyNodePrep('uploading', 100, `${label} 100%`, remoteDir);
                    resolve();
                }
            }
        );
    });
}

// ============================================================
// 探测远端有什么下载工具
// ============================================================
async function detectRemoteDownloadTool() {
    const out = await execScript(`
if command -v curl >/dev/null 2>&1; then
    echo "curl"
elif command -v wget >/dev/null 2>&1; then
    echo "wget"
else
    echo "none"
fi
`);
    const tool = out.trim().split('\n').pop().trim();
    if (tool === 'curl' || tool === 'wget') return tool;
    return null;
}

// ============================================================
// 拿远端文件的预期大小（Content-Length）
// ============================================================
async function getRemoteExpectedSize(tool, url) {
    try {
        let cmd;
        if (tool === 'curl') {
            cmd = `curl -fsSLI "${url}" 2>/dev/null | grep -i '^content-length:' | tail -1 | awk '{print $2}' | tr -d '\\r'`;
        } else {
            cmd = `wget --spider -S "${url}" 2>&1 | grep -i 'Length:' | tail -1 | awk '{print $2}' | tr -d '\\r'`;
        }
        const out = await execScript(cmd, 30000);
        const size = parseInt(out.trim().split('\n').pop().trim(), 10);
        return isNaN(size) ? 0 : size;
    } catch (e) {
        console.warn('⚠️ 获取 Content-Length 失败:', e.message);
        return 0;
    }
}

// ============================================================
// 远端下载（后台跑 + 轮询大小拿进度 + 慢速检测）
// ============================================================
async function remoteDownloadWithPolling(workDir, tool, displayDir = workDir) {
    const remoteFile = `${workDir}/${NODE_ARCHIVE}`;

    const expected = await getRemoteExpectedSize(tool, NODE_DOWNLOAD);
    console.log(`🤖 [Agent] 远端下载预期大小: ${expected || '未知'}`);

    const dlLog = `${workDir}/.download.log`;
    const dlCmd = tool === 'curl'
        ? `nohup curl -fsSL --connect-timeout 20 --max-time 600 -o "${remoteFile}" "${NODE_DOWNLOAD}" > "${dlLog}" 2>&1 & echo $!`
        : `nohup wget -q --timeout=20 --tries=1 -O "${remoteFile}" "${NODE_DOWNLOAD}" > "${dlLog}" 2>&1 & echo $!`;

    const startOut = await execScript(`
cd "${workDir}"
rm -f "${NODE_ARCHIVE}"
${dlCmd}
`, 15000);

    const pidStr = startOut.trim().split('\n').pop().trim();
    const pid = parseInt(pidStr, 10);
    if (!pid) {
        console.warn('⚠️ [Agent] 启动下载失败:', startOut);
        return { ok: false, reason: 'failed', size: 0, expected };
    }
    console.log(`🤖 [Agent] 远端下载 PID: ${pid}, 预期 ${expected} 字节`);

    notifyNodePrep('downloading', 0, '正在远端下载 node... 0%', displayDir);

    const startTime = Date.now();

    let lastPct = -1;
    let finalSize = 0;
    let processRunning = true;

    let slowBaselineSize = -1;
    let slowBaselineAt = 0;

    while (processRunning && Date.now() - startTime < DL_TIMEOUT_MS) {
        await new Promise(r => setTimeout(r, 500));

        const probe = await execScript(`
kill -0 ${pid} 2>/dev/null && echo RUNNING || echo STOPPED
stat -c %s "${remoteFile}" 2>/dev/null || echo 0
`);
        const lines = probe.trim().split('\n');
        processRunning = lines[0] === 'RUNNING';
        finalSize = parseInt(lines[1], 10) || 0;

        if (expected > 0 && finalSize > 0) {
            const pct = Math.min(99, Math.round((finalSize / expected) * 100));
            if (pct !== lastPct) {
                lastPct = pct;
                notifyNodePrep('downloading', pct, `正在远端下载 node... ${pct}%`, displayDir);
            }
        }

        const elapsed = Date.now() - startTime;
        if (elapsed > DL_WARMUP_MS && finalSize > 0) {
            if (slowBaselineSize < 0) {
                slowBaselineSize = finalSize;
                slowBaselineAt = Date.now();
            } else {
                const dt = Date.now() - slowBaselineAt;
                if (dt >= DL_SLOW_WINDOW_MS) {
                    const dBytes = finalSize - slowBaselineSize;
                    if (dBytes < DL_SLOW_MIN_BYTES) {
                        const speedKB = (dBytes / 1024 / (dt / 1000)).toFixed(1);
                        console.warn(
                            `🐢 [Agent] 远端下载太慢: ${(dt/1000).toFixed(1)}s 内仅涨 ` +
                            `${dBytes} 字节 (${speedKB} KB/s)，杀进程切 SFTP`
                        );

                        await execScript(`
kill -9 ${pid} 2>/dev/null
sleep 0.3
rm -f "${remoteFile}"
`, 5000);

                        return {
                            ok: false,
                            reason: 'too-slow',
                            size: finalSize,
                            expected,
                            speedKB: parseFloat(speedKB),
                        };
                    }
                    slowBaselineSize = finalSize;
                    slowBaselineAt = Date.now();
                }
            }
        }
    }

    const finalProbe = await execScript(`stat -c %s "${remoteFile}" 2>/dev/null || echo 0`);
    finalSize = parseInt(finalProbe.trim().split('\n').pop().trim(), 10) || 0;

    if (processRunning) {
        console.warn(`⏱️ [Agent] 远端下载超时 (${DL_TIMEOUT_MS / 1000}s)，杀进程`);
        await execScript(`
kill -9 ${pid} 2>/dev/null
sleep 0.3
rm -f "${remoteFile}"
`, 5000);
        return { ok: false, reason: 'timeout', size: finalSize, expected };
    }

    const ok = finalSize > 0 && (expected === 0 || finalSize >= expected * 0.99);

    if (ok) {
        notifyNodePrep('downloading', 100, '正在远端下载 node... 100%', displayDir);
        console.log(`✅ [Agent] 远端下载完成: ${finalSize} 字节`);
        return { ok: true, size: finalSize, expected };
    }

    console.warn(`❌ [Agent] 远端下载失败或大小不符: ${finalSize} / ${expected}`);
    return { ok: false, reason: 'failed', size: finalSize, expected };
}

// ============================================================
// 确保远端运行时（共享 node / node-pty，按版本目录 + 原子替换）
//
// 关键点：
// - 每个客户端先在自己的 .stage-xxx 暂存目录里下载/解压，互不干扰
// - 安装阶段只做 mkdir + mv（原子 rename），并用 .lock 串行
// - 运行时目录带版本号，装坏/装一半不会被别的客户端当成可用
// ============================================================
async function hasValidNode(bin) {
    const out = await execScript(
        `test -x "${bin}" && "${bin}" --version 2>/dev/null || echo MISSING`,
        30000
    );
    return out.trim().split('\n').pop().trim() === NODE_VERSION;
}

async function hasValidPty(ptyDir) {
    const out = await execScript(
        `test -f "${ptyDir}/node_modules/node-pty/package.json" ` +
        `&& test -f "${ptyDir}/node_modules/node-pty/build/Release/pty.node" ` +
        `&& echo OK || echo NO`,
        10000
    );
    return out.includes('OK');
}

// 短临界区锁：只保护“把暂存目录 rename 到最终目录”这一步
async function withRuntimeLock(runtimeDir, fn) {
    const lockDir = `${runtimeDir}/.lock`;
    const nonce = crypto.randomBytes(8).toString('hex');
    const deadline = Date.now() + 120000;

    console.log('🔒 [Runtime] 等待远端安装锁...');

    for (;;) {
        const out = await execScript(
            `mkdir "${lockDir}" 2>/dev/null && printf '%s' '${nonce}' > "${lockDir}/owner" && echo GOT || echo BUSY`,
            5000
        );
        if (out.includes('GOT')) break;

        // 临界区只有几秒；锁超过 2 分钟说明持有者异常退出
        const stale = await execScript(
            `find "${lockDir}" -maxdepth 0 -mmin +2 2>/dev/null | wc -l`,
            5000
        );
        if (parseInt(stale.trim(), 10) > 0) {
            console.warn('⚠️ [Runtime] 清理过期的远端安装锁');
            await execScript(`rm -rf "${lockDir}" 2>/dev/null || true`, 5000);
            continue;
        }

        if (Date.now() > deadline) {
            throw new Error('等待远端运行时安装锁超时');
        }
        await sleep(400);
    }

    try {
        return await fn();
    } finally {
        // 只删自己持有的锁，避免误删别人的
        await execScript(
            `[ "$(cat "${lockDir}/owner" 2>/dev/null)" = '${nonce}' ] && rm -rf "${lockDir}" 2>/dev/null; true`,
            5000
        ).catch(() => {});
    }
}

async function installNodeRuntime(homeDir, runtimeDir, nodeDir, nodeBin) {
    const bioslurmDir = `${homeDir}/${REMOTE_DIR}`;
    const stage = `${runtimeDir}/.stage-node-${getClientId()}-${Date.now()}`;

    try {
        await execScript(`mkdir -p "${stage}" && chmod 700 "${stage}"`, 10000);
        console.log('🤖 [Runtime] 下载 node 到暂存目录:', stage);

        const tool = await detectRemoteDownloadTool();
        console.log(`🤖 [Runtime] 远端下载工具: ${tool || '无'}`);

        let dlOk = false;

        if (tool) {
            const result = await remoteDownloadWithPolling(stage, tool, bioslurmDir);
            dlOk = result.ok;

            if (!dlOk) {
                if (result.reason === 'too-slow') {
                    console.log(
                        `🐢 [Runtime] 远端下载太慢 (${result.speedKB ?? '?'} KB/s)，改用 SFTP 上传`
                    );
                    notifyNodePrep(
                        'uploading', 0,
                        `远端下载太慢 (${result.speedKB ?? '?'} KB/s)，切换到上传...`,
                        bioslurmDir
                    );
                } else if (result.reason === 'timeout') {
                    console.log('⏱️ [Runtime] 远端下载超时，改用 SFTP 上传');
                    notifyNodePrep('uploading', 0, '远端下载超时，切换到上传...', bioslurmDir);
                } else {
                    console.log('❌ [Runtime] 远端下载失败，改用 SFTP 上传');
                }
            }
        } else {
            console.log('🤖 [Runtime] 远端无 curl/wget，直接走 SFTP 上传');
        }

        if (!dlOk) {
            const localArchive = getLocalResourcePath(NODE_ARCHIVE);
            if (!fs.existsSync(localArchive)) {
                notifyNodePrep('failed', -1, '本地 node 包不存在', bioslurmDir);
                throw new Error(`本地 node 包不存在: ${localArchive}`);
            }

            const sftp = await ensureSftp();
            notifyNodePrep('uploading', 0, '正在上传 node 包...', bioslurmDir);
            await sftpFastPutWithProgress(
                sftp,
                localArchive,
                `${stage}/${NODE_ARCHIVE}`,
                '正在上传 node 包...',
                bioslurmDir
            );
        }

        const nodeStat = await execScript(
            `stat -c 'size=%s mtime=%y' "${stage}/${NODE_ARCHIVE}" 2>/dev/null || echo "MISSING"`,
            10000
        );
        console.log('📦 [Runtime] node 包:', nodeStat.trim());

        notifyNodePrep('unpacking', -1, '正在解压 node...', bioslurmDir);
        const unpack = await execScript(`
set -e
cd "${stage}"
tar -xzf "${NODE_ARCHIVE}"
mv "${NODE_DIRNAME}/bin/node" ./node
chmod +x ./node
rm -rf "${NODE_DIRNAME}" "${NODE_ARCHIVE}"
test -x ./node && echo UNPACK_OK || echo UNPACK_FAIL
`, 180000);
        if (!unpack.includes('UNPACK_OK')) {
            notifyNodePrep('failed', -1, '解压 node 失败', bioslurmDir);
            throw new Error('解压 node 失败: ' + unpack.trim());
        }

        await withRuntimeLock(runtimeDir, async () => {
            if (await hasValidNode(nodeBin)) {
                console.log('🤖 [Runtime] 其他客户端已装好 node，跳过');
                return;
            }
            const moved = await execScript(`
mkdir -p "${nodeDir}"
mv -f "${stage}/node" "${nodeBin}"
chmod +x "${nodeBin}"
test -x "${nodeBin}" && echo NODE_OK || echo NODE_FAIL
`, 60000);
            if (!moved.includes('NODE_OK')) {
                throw new Error('安装 node 失败: ' + moved.trim());
            }
        });

        console.log('🤖 [Runtime] node 运行时安装完成:', nodeBin);
    } finally {
        await execScript(`rm -rf "${stage}" 2>/dev/null || true`, 60000).catch(() => {});
    }
}

async function installPtyRuntime(homeDir, runtimeDir, ptyDir) {
    const bioslurmDir = `${homeDir}/${REMOTE_DIR}`;
    const localPtyTar = getLocalResourcePath('node-pty-built.tar.gz');

    if (!fs.existsSync(localPtyTar)) {
        console.warn('⚠️ [Runtime] 本地 node-pty 包不存在，跳过（终端功能将不可用）');
        console.warn('   期望路径:', localPtyTar);
        return;
    }

    const stage = `${runtimeDir}/.stage-pty-${getClientId()}-${Date.now()}`;

    try {
        await execScript(`mkdir -p "${stage}" && chmod 700 "${stage}"`, 10000);

        const sftp = await ensureSftp();
        notifyNodePrep('uploading', 0, '正在上传 node-pty...', bioslurmDir);
        await sftpFastPutWithProgress(
            sftp,
            localPtyTar,
            `${stage}/node-pty-built.tar.gz`,
            '正在上传 node-pty...',
            bioslurmDir
        );

        const ptyTarStat = await execScript(
            `stat -c 'size=%s mtime=%y' "${stage}/node-pty-built.tar.gz" 2>/dev/null || echo "MISSING"`,
            10000
        );
        console.log('📦 [Runtime] node-pty 包:', ptyTarStat.trim());

        notifyNodePrep('unpacking', -1, '正在解压 node-pty...', bioslurmDir);
        const unpack = await execScript(`
set -e
cd "${stage}"
mkdir -p node_modules
tar -xzf node-pty-built.tar.gz -C node_modules 2>/dev/null || true

if [ -d node_modules/node_modules/node-pty ] && [ ! -d node_modules/node-pty ]; then
    mv node_modules/node_modules/node-pty node_modules/node-pty
    rm -rf node_modules/node_modules
fi

if [ ! -d node_modules/node-pty ] && [ -d node_modules/build ] && [ -f node_modules/package.json ]; then
    mkdir -p node_modules/node-pty
    for item in build lib node-addon-api package.json scripts typings deps third_party LICENSE README.md binding.gyp; do
        [ -e "node_modules/$item" ] && mv "node_modules/$item" "node_modules/node-pty/"
    done
fi

test -f node_modules/node-pty/package.json && echo PTY_OK || echo PTY_FAIL
`, 120000);

        if (!unpack.includes('PTY_OK')) {
            const ptyLs = await execScript(
                `ls -la "${stage}/node_modules/node-pty/" 2>/dev/null || echo "PTY_DIR_MISSING"`,
                10000
            );
            console.warn('⚠️ [Runtime] node-pty 解压失败，目录内容:\n' + ptyLs);
            notifyNodePrep('failed', -1, 'node-pty 解压失败', bioslurmDir);
            return;
        }

        await withRuntimeLock(runtimeDir, async () => {
            if (await hasValidPty(ptyDir)) {
                console.log('🤖 [Runtime] 其他客户端已装好 node-pty，跳过');
                return;
            }
            const moved = await execScript(`
mkdir -p "${ptyDir}/node_modules"
rm -rf "${ptyDir}/node_modules/node-pty"
mv -f "${stage}/node_modules/node-pty" "${ptyDir}/node_modules/node-pty"
test -f "${ptyDir}/node_modules/node-pty/package.json" && test -f "${ptyDir}/node_modules/node-pty/build/Release/pty.node" && echo PTY_INSTALLED || echo PTY_FAIL
`, 60000);
            if (!moved.includes('PTY_INSTALLED')) {
                throw new Error('安装 node-pty 失败: ' + moved.trim());
            }
        });

        console.log('🤖 [Runtime] node-pty 安装完成:', ptyDir);
    } finally {
        await execScript(`rm -rf "${stage}" 2>/dev/null || true`, 60000).catch(() => {});
    }
}

async function ensureRemoteRuntime(homeDir) {
    const bioslurmDir = `${homeDir}/${REMOTE_DIR}`;
    const runtimeDir = `${homeDir}/${RUNTIME_DIR_REL}`;
    const nodeDir = `${runtimeDir}/node-${NODE_VERSION}`;
    const nodeBin = `${nodeDir}/node`;
    const ptyDir = `${runtimeDir}/node-pty-${getPtyRuntimeVersion()}`;

    await execScript(`mkdir -p "${runtimeDir}" && chmod 755 "${runtimeDir}"`, 10000);

    // ---------- 1. node ----------
    console.log('🤖 [Runtime] 检查 node 运行时...');
    if (await hasValidNode(nodeBin)) {
        console.log('🤖 [Runtime] node 已就绪（共享）:', nodeBin);
    } else {
        // 旧版本把 node 装在 ~/.bioslurm/node：硬链接过来，避免重新上传 47MB
        const legacyNode = `${bioslurmDir}/node`;
        if (await hasValidNode(legacyNode)) {
            console.log('♻️ [Runtime] 复用旧目录 node（硬链接）');
            notifyNodePrep('unpacking', -1, '复用已有 node 运行时...', bioslurmDir);
            await withRuntimeLock(runtimeDir, async () => {
                if (await hasValidNode(nodeBin)) return;
                const out = await execScript(`
mkdir -p "${nodeDir}"
ln -f "${legacyNode}" "${nodeBin}" 2>/dev/null || cp -f "${legacyNode}" "${nodeBin}"
chmod +x "${nodeBin}"
test -x "${nodeBin}" && echo NODE_OK || echo NODE_FAIL
`, 60000);
                if (!out.includes('NODE_OK')) {
                    console.warn('⚠️ [Runtime] 复用旧 node 失败，将重新安装');
                }
            });
        }

        if (!(await hasValidNode(nodeBin))) {
            await installNodeRuntime(homeDir, runtimeDir, nodeDir, nodeBin);
        }

        if (!(await hasValidNode(nodeBin))) {
            throw new Error('远端 node 运行时准备失败');
        }
    }

    // ---------- 2. node-pty ----------
    console.log('🤖 [Runtime] 检查 node-pty 运行时...');
    if (await hasValidPty(ptyDir)) {
        console.log('🤖 [Runtime] node-pty 已就绪（共享）:', ptyDir);
    } else {
        await installPtyRuntime(homeDir, runtimeDir, ptyDir);
    }

    notifyNodePrep('done', 100, '运行时已就绪', bioslurmDir);
    return { nodeBin, ptyDir };
}

// ============================================================
// 端口转发（用 currentAgentPort）
// ============================================================
function openAgentForward() {
    if (!currentAgentPort) {
        return Promise.reject(new Error('agent 端口未知，请先启动 agent'));
    }
    console.log(`🔌 [Agent] openAgentForward 转发到端口 ${currentAgentPort}`);
    return new Promise((resolve, reject) => {
        sshClient.forwardOut(
            '127.0.0.1', 0,
            '127.0.0.1', currentAgentPort,
            (err, stream) => {
                if (err) {
                    console.error('❌ [Agent] forwardOut 失败:', err.message);
                    reject(err);
                } else {
                    console.log('✅ [Agent] forwardOut 隧道已建立');
                    resolve(stream);
                }
            }
        );
    });
}

// ============================================================
// 启动 agent：按客户端实例隔离
//
// 每个客户端一个 agent 进程：
// - 只在 ~/.bioslurm/instances/<clientId>/ 下操作，绝不碰别人的实例
// - 启动前只清理“自己的”旧进程（pid + --instance 校验）
// - 端口文件 pid:port:token:version，token 用于 hello 认证
// - 一个客户端出错不会波及同账号的其他客户端
// ============================================================
function parseAgentPortFile(content) {
    const parts = String(content || '').trim().split(':');
    if (parts.length < 2) return null;

    const pid = parseInt(parts[0], 10);
    const port = parseInt(parts[1], 10);
    if (!pid || !port) return null;

    return {
        pid,
        port,
        token: parts[2] || null,
        version: parts[3] || null,
    };
}

async function readAgentPortFile(portFileAbs, timeoutMs = 5000) {
    const out = await execScript(`cat "${portFileAbs}" 2>/dev/null || echo ""`, timeoutMs);
    return parseAgentPortFile(out);
}

// pid 必须活着，且 cmdline 里确实是本实例的 agent —— 防 pid 复用误杀
async function isOurAgent(pid, clientId, timeoutMs = 5000) {
    if (!pid) return false;

    const out = await execScript(`
kill -0 ${pid} 2>/dev/null || { echo DEAD; exit 0; }
if tr '\\0' ' ' < /proc/${pid}/cmdline 2>/dev/null | grep -F -- '--instance' | grep -Fq -- '${clientId}'; then
    echo ALIVE
else
    echo OTHER
fi
`, timeoutMs);

    return out.includes('ALIVE');
}

async function stopOwnAgent(portFileAbs, clientId, timeoutMs = 5000) {
    const info = await readAgentPortFile(portFileAbs, timeoutMs);

    if (info) {
        if (await isOurAgent(info.pid, clientId, timeoutMs)) {
            console.log(`🧹 [Agent] 停止本实例旧 agent pid=${info.pid}`);
            await execScript(`
pkill -TERM -P ${info.pid} 2>/dev/null || true
kill -TERM ${info.pid} 2>/dev/null || true
sleep 0.3
kill -KILL ${info.pid} 2>/dev/null || true
pkill -KILL -P ${info.pid} 2>/dev/null || true
`, 10000);
        } else {
            console.warn(`⚠️ [Agent] 端口文件里的 pid=${info.pid} 不是本实例 agent，忽略`);
        }
    }

    await execScript(`rm -f "${portFileAbs}" 2>/dev/null || true`, Math.max(5000, timeoutMs));
}

async function uploadAgentScript(instDir, agentScriptAbs) {
    const localAgent = getLocalResourcePath('agent.js');
    if (!fs.existsSync(localAgent)) {
        throw new Error(`本地 agent.js 不存在: ${localAgent}`);
    }

    const tmp = `${instDir}/.agent.js.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const sftp = await ensureSftp();

    await new Promise((resolve, reject) => {
        sftp.fastPut(localAgent, tmp, {}, (err) =>
            err ? reject(new Error('上传 agent.js 失败: ' + err.message)) : resolve()
        );
    });

    // 先传临时文件再 rename，旧进程/其他客户端永远读不到半个文件
    const out = await execScript(`
mv -f "${tmp}" "${agentScriptAbs}" && chmod 600 "${agentScriptAbs}" && echo MOVED || echo FAIL
`, 10000);
    if (!out.includes('MOVED')) {
        throw new Error('安装 agent.js 失败');
    }

    console.log('📦 [Agent] agent.js 已就位:', agentScriptAbs);
}

function assertAgentStartCurrent() {
    if (!isConnected || agentStartGeneration !== connectionGeneration) {
        throw new Error('连接已变化，取消 agent 启动');
    }
}

function wireAgentClient() {
    const client = getAgentClient();

    if (agentReadyUnsubscribe) {
        try { agentReadyUnsubscribe(); } catch (_) {}
        agentReadyUnsubscribe = null;
    }

    agentReadyUnsubscribe = client.onReadyChange((isReady) => {
        if (isReady) {
            notifyAgentMode('agent');
        } else {
            notifyAgentMode(isConnected ? 'exec' : 'disconnected');
        }
    });

    notifyAgentMode('agent');

    if (agentHeartbeatTimer) {
        clearInterval(agentHeartbeatTimer);
        agentHeartbeatTimer = null;
    }
    agentHeartbeatTimer = setInterval(() => {
        const c = getAgentClient();
        if (!c.isReady()) {
            console.warn('💓 [Agent] 心跳跳过（client 未就绪）');
            return;
        }
        c.ping().catch(() => {});
    }, 30000);
    console.log('💓 [Agent] 心跳已启动（30s）');
}

async function connectToAgent(port, token, clientId, timeoutMs = 10000) {
    currentAgentPort = port;

    const stream = await openAgentForward();
    const client = getAgentClient();

    try {
        const info = await client.attach(stream, {
            token,
            clientId,
            version: getLocalAgentVersion(),
            timeoutMs,
        });
        console.log(
            `🤖 [Agent] 握手成功: agent v${info?.version || '?'} instance=${info?.instance || '?'}`
        );
    } catch (e) {
        currentAgentPort = null;
        throw e;
    }
}

async function startAgentInternal({ relaxed = false } = {}) {
    if (!sshClient || !isConnected) {
        throw new Error('SSH 未连接');
    }

    const timeouts = relaxed
        ? { readPort: 30000, checkAgent: 30000, start: 120000, waitPort: 80000, attach: 60000, ping: 30000 }
        : { readPort: 5000, checkAgent: 5000, start: 30000, waitPort: 10000, attach: 10000, ping: 5000 };

    console.log('🤖 [Agent] 开始远端 agent 准备...');

    const homeRaw = await execScript('echo $HOME');
    const homeDir = homeRaw.trim().split('\n').pop().trim();
    if (!homeDir || !homeDir.startsWith('/')) {
        throw new Error('无法获取远端家目录: ' + JSON.stringify(homeRaw));
    }
    console.log('🤖 [Agent] 远端家目录:', homeDir);

    const clientId = getClientId();
    const agentVersion = getLocalAgentVersion();
    const instDir = `${homeDir}/${INSTANCES_DIR_REL}/${clientId}`;
    // 用 .cjs：远端用户家目录若有 package.json{"type":"module"}，.js 会被当成 ESM，
    // agent 里的 require 直接报错
    const agentScriptAbs = `${instDir}/agent.cjs`;
    const portFileAbs = `${instDir}/agent.port`;
    const logFileAbs = `${instDir}/agent.log`;

    await execScript(`mkdir -p "${instDir}" && chmod 700 "${instDir}"`, 10000);
    console.log(`🤖 [Agent] 实例: ${clientId} (agent v${agentVersion})`);

    // ---------- 1. 复用本实例已存活的 agent（重连快） ----------
    const existing = await readAgentPortFile(portFileAbs, timeouts.readPort);
    if (
        existing &&
        existing.token &&
        existing.version === agentVersion &&
        await isOurAgent(existing.pid, clientId, timeouts.checkAgent)
    ) {
        console.log(`♻️ [Agent] 复用已存活的 agent pid=${existing.pid} port=${existing.port}`);
        try {
            assertAgentStartCurrent();
            await connectToAgent(existing.port, existing.token, clientId, timeouts.attach);
            wireAgentClient();

            // 上次客户端大概率是异常退出，清掉遗留 pty，保持“每次连接都是干净终端”
            getAgentClient().request('pty.closeAll', {}, 5000).catch(() => {});

            const pong = await getAgentClient().request('ping', {}, timeouts.ping);
            console.log('🤖 [Agent] 复用成功:', pong);
            return pong;
        } catch (e) {
            console.warn('⚠️ [Agent] 复用失败，重启本实例 agent:', e.message);
            try { resetAgentClient(); } catch (_) {}
        }
    }

    // ---------- 2. 只停自己的旧实例 ----------
    assertAgentStartCurrent();
    await stopOwnAgent(portFileAbs, clientId, timeouts.checkAgent);

    // ---------- 3. 准备共享运行时（node / node-pty） ----------
    const { nodeBin, ptyDir } = await ensureRemoteRuntime(homeDir);
    assertAgentStartCurrent();

    // ---------- 4. 上传 agent.cjs ----------
    await uploadAgentScript(instDir, agentScriptAbs);
    assertAgentStartCurrent();

    // ---------- 5. 启动新 agent（端口由 OS 分配） ----------
    console.log('🤖 [Agent] 启动新 agent（端口由 OS 分配）...');
    const startScript = `
export BIOSLURM_NODE_PTY_PATH='${ptyDir}/node_modules/node-pty'
nohup '${nodeBin}' '${agentScriptAbs}' --instance '${clientId}' >> '${logFileAbs}' 2>&1 &
echo "STARTED:$!"
`;
    const out = await execScript(startScript, timeouts.start);
    console.log('🤖 [Agent] 启动脚本输出:', out.trim());
    assertAgentStartCurrent();

    if (!out.includes('STARTED')) {
        const log = await execScript(
            `tail -n 40 "${logFileAbs}" 2>/dev/null || echo "(无日志)"`
        );
        throw new Error('agent 启动失败，日志:\n' + log);
    }

    // ---------- 6. 轮询端口文件（含 token / version） ----------
    console.log('🤖 [Agent] 等待端口文件生成...');
    let info = null;
    let waited = 0;
    const POLL_INTERVAL = 300;
    const MAX_WAIT = timeouts.waitPort;

    while (waited < MAX_WAIT) {
        assertAgentStartCurrent();
        await sleep(POLL_INTERVAL);
        waited += POLL_INTERVAL;

        const cur = await readAgentPortFile(portFileAbs, timeouts.readPort);
        if (!cur) continue;
        if (!cur.token || cur.version !== agentVersion) continue;
        if (!(await isOurAgent(cur.pid, clientId, timeouts.checkAgent))) continue;

        info = cur;
        console.log(`✅ [Agent] 拿到端口: ${info.port} (pid=${info.pid})`);
        break;
    }

    if (!info) {
        const log = await execScript(
            `tail -n 60 "${logFileAbs}" 2>/dev/null || echo "(无日志)"`
        );
        throw new Error(`等待 agent 端口文件超时，日志:\n${log}`);
    }

    // ---------- 7. 隧道 + hello 认证 ----------
    console.log('🤖 [Agent] 建立隧道...');
    assertAgentStartCurrent();
    await connectToAgent(info.port, info.token, clientId, timeouts.attach);
    assertAgentStartCurrent();
    wireAgentClient();

    const pong = await getAgentClient().request('ping', {}, timeouts.ping);
    console.log('🤖 [Agent] ping 成功:', pong);

    return pong;
}

// 单飞：同一时刻只允许一个 agent 启动流程，避免多个窗口/重试互相 kill
async function startAgent({ relaxed = false, force = false } = {}) {
    if (agentStartPromise) {
        if (!force) return agentStartPromise;
        // 手动切换必须等正在进行的普通启动结束，再按放宽超时重新启动
        try { await agentStartPromise; } catch (_) {}
        if (getAgentClient().isReady()) return { alreadyReady: true };
    }
    if (getAgentClient().isReady()) return { alreadyReady: true };

    agentStartGeneration = connectionGeneration;
    agentStartPromise = startAgentInternal({ relaxed })
        .finally(() => { agentStartPromise = null; });
    return agentStartPromise;
}

// 切换 Agent：自动尝试和手动按钮共用，状态由主进程维护
async function switchToAgent({ automatic = false } = {}) {
    if (!sshClient || !isConnected) {
        notifyAgentSwitchState('failed', 'SSH 未连接');
        return { success: false, error: 'SSH 未连接' };
    }
    if (agentSwitchState.status === 'switching') {
        return { success: false, error: 'Agent 正在切换中' };
    }
    if (getAgentClient().isReady()) {
        notifyAgentMode('agent');
        notifyAgentSwitchState('idle');
        return { success: true };
    }

    agentSwitchCancelled = false;
    notifyAgentSwitchState('switching');
    try {
        await startAgent({ relaxed: true, force: true });
        if (agentSwitchCancelled) {
            notifyAgentMode(isConnected ? 'exec' : 'disconnected');
            notifyAgentSwitchState('idle');
            return { success: false, cancelled: true };
        }
        if (!isConnected) throw new Error('切换过程中连接已断开');
        notifyAgentMode('agent');
        notifyAgentSwitchState('idle');
        console.log(`✅ [Agent] ${automatic ? '自动' : '手动'}切换成功`);
        return { success: true };
    } catch (e) {
        if (agentSwitchCancelled) {
            notifyAgentMode(isConnected ? 'exec' : 'disconnected');
            notifyAgentSwitchState('idle');
            return { success: false, cancelled: true };
        }
        console.error(`❌ [Agent] ${automatic ? '自动' : '手动'}切换失败:`, e.message);
        notifyAgentSwitchState('failed', e.message);
        return { success: false, error: e.message };
    }
}

export function cancelAgentSwitch() {
    if (agentSwitchState.status !== 'switching') {
        return { success: false, error: '当前没有进行中的切换' };
    }
    agentSwitchCancelled = true;
    agentStartGeneration = -1;
    if (autoAgentSwitchTimer) {
        clearTimeout(autoAgentSwitchTimer);
        autoAgentSwitchTimer = null;
    }
    try { resetAgentClient(); } catch (_) {}
    notifyAgentMode(isConnected ? 'exec' : 'disconnected');
    notifyAgentSwitchState('idle');
    console.log('⏹️ [Agent] 已终止切换');
    return { success: true };
}

export async function retryAgentConnection() {
    return switchToAgent({ automatic: false });
}

// 主动全局退回 exec：关闭本地 agent 客户端，后续命令走 sshClient.exec
export function switchToExecMode() {
    if (!isConnected) {
        return { success: false, error: 'SSH 未连接' };
    }
    try {
        if (agentHeartbeatTimer) {
            clearInterval(agentHeartbeatTimer);
            agentHeartbeatTimer = null;
        }
        if (agentReadyUnsubscribe) {
            try { agentReadyUnsubscribe(); } catch (_) {}
            agentReadyUnsubscribe = null;
        }
        if (autoAgentSwitchTimer) {
            clearTimeout(autoAgentSwitchTimer);
            autoAgentSwitchTimer = null;
        }
        autoAgentSwitchAttempted = true;
        resetAgentClient();
        notifyAgentMode('exec');
        notifyAgentSwitchState('idle');
        console.log('🔌 [Agent] 已主动退回 EXEC 模式');
        return { success: true };
    } catch (e) {
        return { success: false, error: e.message };
    }
}

function scheduleAutoAgentSwitch(gen) {
    if (autoAgentSwitchAttempted) return;
    autoAgentSwitchAttempted = true;
    if (autoAgentSwitchTimer) clearTimeout(autoAgentSwitchTimer);
    autoAgentSwitchTimer = setTimeout(() => {
        autoAgentSwitchTimer = null;
        if (gen !== connectionGeneration || !isConnected) return;
        if (currentAgentMode === 'agent') return;
        switchToAgent({ automatic: true });
    }, 1500);
}

// ============================================================
// 用户上下文
// ============================================================
let currentUserContext = {
    userId: null,
    uuid: null,
    serverConnectId: null,
    userInfo: null,
    isNew: false,
};

export function setCurrentUserContext(context) {
    currentUserContext = {
        userId: context.userId || null,
        uuid: context.uuid || null,
        serverConnectId: context.serverConnectId || null,
        userInfo: context.userInfo || null,
        isNew: context.isNew || false,
    };
    console.log(`👤 用户上下文已设置: UUID=${currentUserContext.uuid}`);
}

export function getCurrentUserContext() { return { ...currentUserContext }; }
export function getUserUuid() { return currentUserContext.uuid; }
export function getUserId() { return currentUserContext.userId; }
export function getServerConnectId() { return currentUserContext.serverConnectId; }
export function getUserInfo() {
    return currentUserContext.userInfo ? { ...currentUserContext.userInfo } : null;
}
export function isUserReady() {
    return !!(currentUserContext.uuid && currentUserContext.serverConnectId);
}

export function clearUserContext() {
    currentUserContext = {
        userId: null, uuid: null,
        serverConnectId: null, userInfo: null, isNew: false,
    };
    console.log('👤 用户上下文已清除');
}

// ============================================================
// 系统信息
// ============================================================
let cachedSysInfo = null;
let sysInfoStatus = 'idle';
let sysInfoCallbacks = [];
let sysInfoFetchPromise = null;

async function fetchSysInfoInternal() {
    if (sysInfoStatus === 'done' && cachedSysInfo) return cachedSysInfo;
    if (sysInfoStatus === 'fetching') {
        return new Promise((resolve) => { sysInfoCallbacks.push(resolve); });
    }

    sysInfoStatus = 'fetching';
    console.log('📊 [后端] 开始获取系统信息...');

    try {
        const script = [
            'echo "===HOSTNAME==="', 'hostname 2>/dev/null || echo ""',
            'echo "===OS==="', 'cat /etc/os-release 2>/dev/null | grep -E "^(NAME|VERSION)=" | head -2',
            'echo "===KERNEL==="', 'uname -r 2>/dev/null || echo ""',
            'echo "===ARCH==="', 'uname -m 2>/dev/null || echo ""',
            'echo "===SHELL==="', 'echo $SHELL 2>/dev/null || echo ""',
            'echo "===LANG==="', 'echo $LANG 2>/dev/null || echo ""',
            'echo "===TZ==="', "timedatectl 2>/dev/null | grep 'Time zone' | awk '{print $3}' || echo ''",
            'echo "===CPU==="', 'cat /proc/cpuinfo 2>/dev/null | grep "model name" | head -1 || echo ""',
            'echo "===CORES==="', 'nproc 2>/dev/null || echo 1',
            'echo "===END==="',
        ].join('\n');

        const result = await executeCommandInternal(script, { background: false, timeout: 90000 });
        if (!result.success) throw new Error(result.error || '系统信息命令失败');

        const out = result.stdout || '';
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

        cachedSysInfo = {
            hostname: section('HOSTNAME') || 'Unknown',
            os: { name: osName, version: osVersion, kernel: section('KERNEL') || 'Unknown', arch: section('ARCH') || 'Unknown' },
            shell: section('SHELL') || 'Unknown',
            lang: section('LANG') || 'Unknown',
            timezone: section('TZ') || 'Unknown',
            cpuModel, cores: parseInt(section('CORES'), 10) || 1,
        };
        sysInfoStatus = 'done';
        console.log('✅ [后端] 系统信息获取完成:', cachedSysInfo.hostname);

        const callbacks = sysInfoCallbacks;
        sysInfoCallbacks = [];
        callbacks.forEach(cb => cb(cachedSysInfo));
        return cachedSysInfo;
    } catch (error) {
        console.error('❌ [后端] 系统信息获取失败:', error.message);
        sysInfoStatus = 'failed';
        const callbacks = sysInfoCallbacks;
        sysInfoCallbacks = [];
        callbacks.forEach(cb => cb(null));
        throw error;
    }
}

function executeCommandInternal(command, options = {}) {
    return new Promise((resolve, reject) => {
        if (!sshClient || !isConnected) {
            reject(new Error('未连接到服务器'));
            return;
        }
        const { background = false, timeout = 30000 } = options;

        let execCommand;
        if (background) {
            const escapedCommand = command.replace(/'/g, "'\\''");
            execCommand = `nohup bash -c '${escapedCommand}' > /dev/null 2>&1 & echo $!`;
        } else {
            const escapedCommand = String(command).replace(/'/g, "'\\''");
            execCommand = `bash --norc -c '${escapedCommand}'`;
        }

        sshClient.exec(execCommand, (err, stream) => {
            if (err) return reject(err);
            let stdout = '', stderr = '', resolved = false;

            const onData = (data) => { stdout += data.toString(); };
            const onStderr = (data) => { stderr += data.toString(); };
            const onClose = (code) => {
                if (resolved) return;
                resolved = true;
                resolve({ success: true, stdout, stderr, code });
            };
            const onError = (error) => {
                if (resolved) return;
                resolved = true;
                reject(error);
            };

            stream.on('data', onData);
            stream.stderr.on('data', onStderr);
            stream.on('close', onClose);
            stream.on('error', onError);

            const timer = setTimeout(() => {
                if (resolved) return;
                resolved = true;
                try { stream.destroy(); } catch (_) {}
                reject(new Error(`命令执行超时 (${timeout}ms)`));
            }, timeout);

            const cleanup = () => {
                clearTimeout(timer);
                stream.removeListener('data', onData);
                stream.removeListener('close', onClose);
                stream.removeListener('error', onError);
            };

            const originalResolve = resolve;
            resolve = (value) => { cleanup(); originalResolve(value); };
            const originalReject = reject;
            reject = (value) => { cleanup(); originalReject(value); };
        });
    });
}

// ============================================================
// 公开 API
// ============================================================
export function getSshClient() { return sshClient; }
export function getSftpClient() { return sftpClient; }

// 为单个文件传输打开独立 SFTP 通道，避免并行流之间互相影响窗口
export function openSftpChannel() {
    return new Promise((resolve, reject) => {
        if (!sshClient || !isConnected) {
            reject(new Error('未连接到服务器'));
            return;
        }
        sshClient.sftp((err, sftp) => {
            if (err) reject(new Error('SFTP 连接失败: ' + err.message));
            else resolve(sftp);
        });
    });
}

export function ensureSftp() {
    if (sftpClient) return Promise.resolve(sftpClient);
    if (sftpPromise) return sftpPromise;

    sftpPromise = new Promise((resolve, reject) => {
        if (!sshClient || !isConnected) {
            sftpPromise = null;
            return reject(new Error('未连接到服务器'));
        }
        sshClient.sftp((err, sftp) => {
            sftpPromise = null;
            if (err) {
                reject(new Error('SFTP 连接失败: ' + err.message));
            } else {
                sftpClient = sftp;
                console.log('✅ SFTP 连接成功');
                resolve(sftp);
            }
        });
    });
    return sftpPromise;
}

export function getConnectedStatus() { return isConnected; }

export function getCachedSysInfo() {
    if (sysInfoStatus === 'done') return cachedSysInfo;
    return null;
}

export function getSysInfo() {
    if (sysInfoStatus === 'done' && cachedSysInfo) return Promise.resolve(cachedSysInfo);
    if (sysInfoStatus === 'fetching') {
        return new Promise((resolve) => { sysInfoCallbacks.push(resolve); });
    }
    return fetchSysInfoInternal();
}

export function getSysInfoStatus() { return sysInfoStatus; }

// ============================================================
// 断开连接（用户主动）
// ============================================================
export function disconnectSsh() {
    sshUserDisconnect = true;
    lastConnectionConfig = null;
    clearSshReconnectTimer();
    // 让还在进行中的连接回调失效，并立刻把标题切回“未连接”
    connectionGeneration++;
    resetAgentSwitchState();
    currentServerName = null;
    currentServerHost = null;
    emitConnectionState('disconnected', null);

    if (agentHeartbeatTimer) {
        clearInterval(agentHeartbeatTimer);
        agentHeartbeatTimer = null;
    }
    if (agentReadyUnsubscribe) {
        try { agentReadyUnsubscribe(); } catch (_) {}
        agentReadyUnsubscribe = null;
    }

    // ============================================================
    // 🔥 新增：通知 agent 关闭所有 pty + 退出
    //   先同步发请求（不 await），再继续清理本地
    //   避免 sshClient.end() 后请求发不出去
    // ============================================================
    try {
        const agent = getAgentClient();
        if (agent.isReady()) {
            // 并行发，不等结果（不阻塞 disconnectSsh）
            agent.request('pty.closeAll', {}, 3000).catch(() => {});
            agent.request('shutdown', {}, 3000).catch(() => {});
            console.log('🔌 已通知 agent 关闭所有 pty 并退出');
        }
    } catch (e) {
        console.warn('⚠️ 通知 agent 退出失败:', e.message);
    }

    try { resetAgentClient(); } catch (e) {}

    currentAgentPort = null;

    if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
    sftpPromise = null;

    if (sshClient) { try { sshClient.end(); } catch (e) {} sshClient = null; isConnected = false; }

    userCache.clear();
    groupCache.clear();
    runningProcesses.clear();
    clearUserContext();

    if (currentSessionId) {
        updateServerUserSession(currentSessionId, {
            status: 'disconnected',
            disconnected_at: new Date().toISOString(),
        }).catch(() => {});
    }
    currentSessionId = null;
    currentBootId = null;
    cachedSysInfo = null;
    sysInfoStatus = 'idle';
    sysInfoCallbacks = [];
    sysInfoFetchPromise = null;

    notifyAgentMode('disconnected');
    notifyDisconnected('user-disconnect', '用户主动断开');
    console.log('🔌 SSH 已断开（用户主动）');
}

// ============================================================
// 连接
// ============================================================
export function connectSsh(config, options = {}) {
    const myGen = ++connectionGeneration;
    lastConnectionConfig = { ...config };
    sshUserDisconnect = false;
    if (!options.auto) sshReconnectAttempt = 0;
    clearSshReconnectTimer();
    resetAgentSwitchState();
    currentServerName = config.name || config.host || '';
    currentServerHost = config.host || '';
    emitConnectionState('connecting', currentServerName, myGen, currentServerHost);

    return new Promise((resolve, reject) => {
        if (agentHeartbeatTimer) { clearInterval(agentHeartbeatTimer); agentHeartbeatTimer = null; }
        if (agentReadyUnsubscribe) { try { agentReadyUnsubscribe(); } catch (_) {} agentReadyUnsubscribe = null; }

        if (sshClient) { try { sshClient.end(); } catch (e) {} sshClient = null; isConnected = false; }
        if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
        sftpPromise = null;
        try { resetAgentClient(); } catch (e) {}

        currentAgentPort = null;

        userCache.clear();
        groupCache.clear();
        cachedSysInfo = null;
        sysInfoStatus = 'idle';
        sysInfoCallbacks = [];
        sysInfoFetchPromise = null;

        let resolved = false;

        currentSessionId = generateSessionId();
        currentBootId = null;

        console.log(`🔑 [session] 新会话: ${currentSessionId}`);

        createServerUserSession({
            id: currentSessionId,
            serverConnectId: config.id,
            host: config.host,
            remoteUsername: config.username,
        }).catch((e) => {
            console.warn('⚠️ 创建 server_user_session 失败:', e.message);
        });

        sendConnectStep('dns', config.host);

        const socket = net.createConnection({
            host: config.host,
            port: config.port || 22,
            timeout: 3000
        });

        socket.on('connect', () => {
            sendConnectStep('tcp', config.host);
            socket.destroy();
            startSSHConnection();
        });

        socket.on('error', (err) => {
            socket.destroy();
            if (!resolved) {
                resolved = true;
                let msg = err.message;
                if (err.code === 'ENOTFOUND') msg = `主机 ${config.host} 不存在或无法解析`;
                else if (err.code === 'ECONNREFUSED') msg = `端口 ${config.port || 22} 连接被拒绝`;
                else if (err.code === 'ETIMEDOUT') msg = 'CONNECT_TIMEOUT';
                if (currentSessionId) {
                    updateServerUserSession(currentSessionId, {
                        status: 'aborted', error: msg,
                        disconnected_at: new Date().toISOString(),
                    }).catch(() => {});
                }
                emitConnectionState('disconnected', null, myGen);
                if (myGen === connectionGeneration) currentServerName = null;
                reject(new Error(msg));
            }
        });

        socket.on('timeout', () => {
            socket.destroy();
            if (!resolved) {
                resolved = true;
                emitConnectionState('disconnected', null, myGen);
                if (myGen === connectionGeneration) currentServerName = null;
                reject(new Error('CONNECT_TIMEOUT'));
            }
        });

        function startSSHConnection() {
            sshClient = new Client();
            sendConnectStep('ssh', config.host);

            sshClient.on('ready', async () => {
                if (resolved) return;
                resolved = true;
                isConnected = true;
                // 禁用 Nagle，避免粘贴较大文本时被 TCP 合并延迟
                try {
                    sshClient._sock?.setNoDelay?.(true);
                    sshClient._sock?.setKeepAlive?.(true, 10000);
                } catch (_) {}
                emitConnectionState('connected', currentServerName, myGen, currentServerHost);
                sshReconnectAttempt = 0;
                sendConnectStep('auth', config.host);
                if (options.auto) notifyReconnected();

                if (currentSessionId) {
                    updateServerUserSession(currentSessionId, { status: 'connected' }).catch(() => {});
                }

                setCurrentUserContext({
                    userId: null, uuid: null,
                    serverConnectId: config.id,
                    userInfo: null, isNew: false,
                });

                console.log('✅ SSH 连接成功');

                const sftpP = ensureSftp()
                    .then(() => { console.log('✅ SFTP 就绪'); sendConnectStep('sftp', config.host); })
                    .catch((err) => { console.warn('⚠️ SFTP 连接失败:', err.message); });

                const agentP = startAgent()
                    .then(() => { console.log('✅ [Agent] 远端 agent 就绪'); sendConnectStep('agent', config.host); })
                    .catch((err) => {
                        console.error('❌ [Agent] 启动失败:', err.message);
                        notifyAgentMode('exec');
                        scheduleAutoAgentSwitch(myGen);
                    });

                await Promise.allSettled([sftpP, agentP]);

                detectBootId().then((bootId) => {
                    if (bootId && currentSessionId) {
                        currentBootId = bootId;
                        backfillBootId(currentSessionId, bootId).catch(() => {});
                        console.log(`🔑 [session] boot_id = ${bootId}`);
                    }
                }).catch(() => {});

                getSysInfo().then((info) => {
                    if (info) console.log('📊 [后端] 系统信息已缓存:', info.hostname);
                }).catch(() => {});

                resolve({ success: true, message: '连接成功' });
            });

            sshClient.on('error', (err) => {
                console.error('❌ SSH 错误:', err.message, 'level:', err.level);
                if (!resolved) {
                    resolved = true;
                    isConnected = false;
                    if (currentSessionId) {
                        updateServerUserSession(currentSessionId, {
                            status: 'aborted', error: err.message,
                            disconnected_at: new Date().toISOString(),
                        }).catch(() => {});
                    }
                    emitConnectionState('disconnected', null, myGen);
                    if (myGen === connectionGeneration) currentServerName = null;
                    reject(new Error(err.message));
                }
            });

            sshClient.on('close', (hadError) => {
                const wasConnected = isConnected;
                isConnected = false;
                emitConnectionState('disconnected', null, myGen);
                if (myGen === connectionGeneration) currentServerName = null;

                if (agentHeartbeatTimer) { clearInterval(agentHeartbeatTimer); agentHeartbeatTimer = null; }
                if (agentReadyUnsubscribe) { try { agentReadyUnsubscribe(); } catch (_) {} agentReadyUnsubscribe = null; }
                if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
                sftpPromise = null;
                currentAgentPort = null;
                userCache.clear();
                groupCache.clear();
                clearUserContext();
                cachedSysInfo = null;
                sysInfoStatus = 'idle';
                sysInfoCallbacks = [];

                if (currentSessionId) {
                    updateServerUserSession(currentSessionId, {
                        status: hadError ? 'aborted' : 'disconnected',
                        disconnected_at: new Date().toISOString(),
                    }).catch(() => {});
                }

                notifyAgentMode('disconnected');

                // 只在之前确实连接着的时候推一次（避免握手失败/主动 end 时误推）
                const willReconnect = wasConnected && !sshUserDisconnect && myGen === connectionGeneration;
                if (wasConnected) {
                    notifyDisconnected(
                        'ssh-close',
                        hadError ? '网络异常' : '连接关闭',
                        { autoReconnect: willReconnect }
                    );
                }
                if (willReconnect) {
                    scheduleSshReconnect();
                }

                console.log('SSH 连接关闭, hadError:', hadError);
                if (!resolved && hadError) {
                    resolved = true;
                    reject(new Error('连接异常关闭'));
                }
            });

            const connectConfig = {
                host: config.host,
                port: config.port || 22,
                username: config.username,
                readyTimeout: 10000,

                // SSH keepalive：15 秒发一次，3 次无响应视为断开（45s）
                keepaliveInterval: 15000,
                keepaliveCountMax: 3,
            };

            if (config.password) connectConfig.password = config.password;
            if (config.passphrase) connectConfig.passphrase = config.passphrase;

            if (config.privateKeyPath) {
                try {
                    const keyPath = config.privateKeyPath.replace(/^~/, process.env.HOME || process.env.USERPROFILE);
                    let keyContent = fs.readFileSync(keyPath, 'utf8');
                    if (keyContent.charCodeAt(0) === 0xFEFF) keyContent = keyContent.slice(1);
                    if (keyContent.includes('\r\n')) keyContent = keyContent.replace(/\r\n/g, '\n');
                    keyContent = keyContent.trim();
                    connectConfig.privateKey = keyContent;
                } catch (err) {
                    if (!resolved) {
                        resolved = true;
                        emitConnectionState('disconnected', null, myGen);
                        if (myGen === connectionGeneration) currentServerName = null;
                        reject(new Error('读取私钥失败: ' + err.message));
                    }
                    return;
                }
            }

            if (!config.password && !config.privateKeyPath) {
                if (!resolved) {
                    resolved = true;
                    emitConnectionState('disconnected', null, myGen);
                    if (myGen === connectionGeneration) currentServerName = null;
                    reject(new Error('请提供密码或私钥'));
                }
                return;
            }

            const timeout = setTimeout(() => {
                if (!resolved) {
                    resolved = true;
                    sshClient.end();
                    sshClient = null;
                    isConnected = false;
                    emitConnectionState('disconnected', null, myGen);
                    if (myGen === connectionGeneration) currentServerName = null;
                    reject(new Error('HANDSHAKE_TIMEOUT'));
                }
            }, 10000);

            sshClient.once('ready', () => clearTimeout(timeout));
            sshClient.once('error', () => clearTimeout(timeout));

            try {
                sshClient.connect(connectConfig);
            } catch (err) {
                if (!resolved) {
                    resolved = true;
                    emitConnectionState('disconnected', null, myGen);
                    if (myGen === connectionGeneration) currentServerName = null;
                    reject(new Error(err.message));
                }
            }
        }
    });
}

export { sendConnectStep };