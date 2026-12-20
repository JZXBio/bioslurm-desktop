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
    backfillServerUserUuid,
} from '../database/repositories/ServerUserSessionRepository.js';
import { getOrCreateServerUser } from '../database/repositories/ServerUserRepository.js';
import { getAgentClient, resetAgentClient } from './AgentClient.js';
import { getClientId } from '../config.js';
import { buildSshConnectConfig } from './connection/connectConfig.js';
import { createFrontTransport, hasFrontTransport } from './connection/frontTransport.js';
import {
    uploadLocalFileViaExec,
    quoteShellArg,
} from './connection/execTransfer.js';
import {
    tryUploadWithFallback,
    withTimeout,
    isAbortLikeError,
} from './connection/transferFallback.js';
import { attachX11Forwarder, describeX11Endpoint } from './connection/x11Forward.js';
import {
    buildAgentBootstrapProbe,
    parseAgentBootstrapProbe,
    buildAgentPortWaitScript,
    parseAgentPortWaitOutput,
} from './agentBootstrapScripts.js';
import {
    CHANNEL_FAILURE_WINDOW_MS,
    CHANNEL_RECONNECT_COOLDOWN_MS,
    isChannelFailureMessage,
    decideChannelReconnect,
} from './channelFailurePolicy.js';

let sshClient = null;
let jumpClients = [];
let frontTransportStream = null;
let x11Forwarder = null;
let isConnected = false;
let sftpClient = null;
let sftpPromise = null;

let currentSessionId = null;
let currentBootId = null;

let agentHeartbeatTimer = null;
let agentReadyUnsubscribe = null;
let agentStartPromise = null;
let agentStartGeneration = 0;
// User identity collected by the same merged probe that checks the Agent.
// connection.js awaits this instead of opening a second concurrent exec
// channel (aTrust can reject/delay concurrent channel opens).
let bootstrapUserInfo = null;
let bootstrapProbePromise = null;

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

// 自动重连后恢复用户上下文：断开时会 clearUserContext()，这里单独保留
// 最后一次有效登录上下文，重连成功后恢复并回填新 session。
let lastUserContextSnapshot = null;

// 通道级异常 → 受控重连（保守阈值，避免单次操作失败就踢掉连接）
let channelFailureEvents = [];
let lastChannelReconnectAt = 0;
let channelReconnectInProgress = false;

function resetChannelFailureState() {
    channelFailureEvents = [];
    channelReconnectInProgress = false;
    lastChannelReconnectAt = 0;
}

// ============================================================
// 1.2.0: interactive authentication (keyboard-interactive / OTP)
// ============================================================
const AUTH_TIMEOUT_MS = 180 * 1000;
const KEYBOARD_INTERACTIVE_TIMEOUT_MS = 150 * 1000;
let keyboardInteractiveSeq = 0;
const pendingKeyboardInteractive = new Map();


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
// Agent 引导传输：SFTP 优先，EXEC 回退
//   SFTP 建链/上传都有上限，超时后让等待方尽快回退 EXEC，避免无限等待
// ============================================================
const SFTP_CONNECT_TIMEOUT_MS = 10 * 1000;
// SFTP 建链失败后的冷却期：避免批量传输/文件管理器对每个文件都重新等一次
// 10s 超时（远端 sftp-server 缺失或卡死时尤其明显）。重连/断开时重置。
const SFTP_FAILURE_COOLDOWN_MS = 30 * 1000;
let sftpUnavailableUntil = 0;
let sftpLastFailure = null;
const SFTP_BOOTSTRAP_UPLOAD_TIMEOUTS = {
    node: 5 * 60 * 1000,
    pty: 2 * 60 * 1000,
    agent: 60 * 1000,
};
const EXEC_BOOTSTRAP_UPLOAD_TIMEOUTS = {
    node: 30 * 60 * 1000,
    pty: 10 * 60 * 1000,
    agent: 2 * 60 * 1000,
};
const EXEC_BOOTSTRAP_IDLE_TIMEOUT_MS = 60 * 1000;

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

function notifyUserReady(payload) {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send('ssh:user-ready', payload);
            }
        }
    } catch (e) {}
}

function buildUserReadyPayload(config, context) {
    const info = context.userInfo || {};
    return {
        serverId: config.id,
        userId: context.userId,
        uuid: context.uuid,
        isNew: false,
        sessionId: currentSessionId || null,
        userInfo: {
            remoteUsername: info.remoteUsername || '',
            hostname: info.hostname || '',
            machineId: info.machineId || '',
            homeDir: info.homeDir || '',
        },
    };
}

function restoreReconnectUserContext(snapshot, config) {
    if (!snapshot?.uuid || !snapshot?.userId) return false;
    const context = {
        userId: snapshot.userId,
        uuid: snapshot.uuid,
        serverConnectId: config.id,
        userInfo: snapshot.userInfo || null,
        isNew: false,
    };
    setCurrentUserContext(context);
    if (currentSessionId) {
        updateServerUserSession(currentSessionId, {
            remote_username: context.userInfo?.remoteUsername || config.username || '',
            host: context.userInfo?.hostname || config.host || '',
        }).catch(() => {});
        backfillServerUserUuid(currentSessionId, context.uuid).catch((e) => {
            console.warn('⚠️ 自动重连回填 session user_uuid 失败:', e.message);
        });
    }
    notifyUserReady(buildUserReadyPayload(config, context));
    console.log(`♻️ 自动重连后恢复用户上下文: UUID=${context.uuid}, session=${currentSessionId}`);
    return true;
}

async function restoreReconnectUserContextFromProbe(config, myGen) {
    try {
        const info = await waitForBootstrapUserInfo(60000);
        if (!info || !isConnected || myGen !== connectionGeneration) return false;
        const userResult = await getOrCreateServerUser(config.id, info);
        if (!userResult?.uuid || !userResult?.id) return false;
        if (!isConnected || myGen !== connectionGeneration) return false;
        return restoreReconnectUserContext({
            userId: userResult.id,
            uuid: userResult.uuid,
            userInfo: info,
        }, config);
    } catch (e) {
        console.warn('⚠️ 自动重连恢复用户上下文失败:', e.message);
        return false;
    }
}

function isSameRemoteIdentity(snapshotInfo, probeInfo) {
    if (!snapshotInfo || !probeInfo) return true;
    return snapshotInfo.remoteUsername === probeInfo.remoteUsername
        && snapshotInfo.machineId === probeInfo.machineId
        && snapshotInfo.homeDir === probeInfo.homeDir;
}

// 自动重连先乐观恢复快照；等合并探测拿到远端身份后校验是否仍是同一用户。
// 同配置的服务器如果重装/换了账号，不能把旧 UUID 继续挂到新机器上。
async function verifyReconnectUserContext(snapshot, config, myGen) {
    try {
        const info = await waitForBootstrapUserInfo(60000);
        if (!info || !isConnected || myGen !== connectionGeneration) return;
        if (isSameRemoteIdentity(snapshot?.userInfo, info)) return;
        console.warn('⚠️ 自动重连发现远端身份变化，重新绑定用户上下文');
        const userResult = await getOrCreateServerUser(config.id, info);
        if (!userResult?.uuid || !userResult?.id) return;
        if (!isConnected || myGen !== connectionGeneration) return;
        restoreReconnectUserContext({
            userId: userResult.id,
            uuid: userResult.uuid,
            userInfo: info,
        }, config);
    } catch (e) {
        console.warn('⚠️ 自动重连校验用户身份失败:', e.message);
    }
}

// 通道级异常上报：单次操作失败不重连；只有出现明确的传输/通道错误，
// 并在窗口内满足保守条件时，才主动关闭当前 SSH 走现有自动重连流程。
// - 1 次 exec + 1 次 Agent 失败：说明 EXEC 和 Agent 两个通道同时异常
// - 或 3 次 exec / Agent 传输失败
// - SFTP 单独失败（例如服务器禁用 SFTP）绝不触发，避免误踢可用连接
export function reportChannelFailure(kind, errorOrMessage, meta = {}) {
    if (!sshClient || !isConnected || sshUserDisconnect) return false;
    if (!isUserReady()) return false; // 初始连接/重连恢复阶段由原有流程处理
    if (channelReconnectInProgress || sshReconnectTimer) return false;

    const message = typeof errorOrMessage === 'string'
        ? errorOrMessage
        : (errorOrMessage?.message || String(errorOrMessage || ''));
    if (!isChannelFailureMessage(message)) return false;

    const now = Date.now();
    if (now - lastChannelReconnectAt < CHANNEL_RECONNECT_COOLDOWN_MS) return false;

    channelFailureEvents = channelFailureEvents.filter((e) => now - e.at <= CHANNEL_FAILURE_WINDOW_MS);
    channelFailureEvents.push({ at: now, kind, message });
    const recent = channelFailureEvents;
    const decision = decideChannelReconnect(recent);
    const { kinds, execCount, agentCount, shouldReconnect } = decision;

    console.warn(
        `⚠️ [SSH] 通道异常上报: kind=${kind}, window=${recent.length}, kinds=${kinds.join('/')}, `
        + `exec=${execCount}, agent=${agentCount} - ${message}`
    );

    if (!shouldReconnect) return false;

    // 命中阈值：只触发一次受控重连，进入冷却
    channelFailureEvents = [];
    lastChannelReconnectAt = now;
    channelReconnectInProgress = true;
    console.warn(`♻️ [SSH] 通道级异常触发受控重连（${kinds.join('/')}）${meta?.context ? `: ${meta.context}` : ''}`);

    const client = sshClient;
    try {
        client?.end?.();
    } catch (e) {
        console.warn('⚠️ 受控重连关闭连接失败:', e.message);
    }

    // end() 正常会触发 close → scheduleSshReconnect；极端情况下兜底。
    const forceCloseTimer = setTimeout(() => {
        if (sshClient === client && isConnected) {
            console.warn('⚠️ [SSH] 受控重连：连接未及时关闭，强制 destroy');
            try { client?.destroy?.(); } catch (_) {}
        }
    }, 1500);
    forceCloseTimer.unref?.();

    const fallbackTimer = setTimeout(() => {
        if (sshClient === client && isConnected) {
            console.warn('⚠️ [SSH] 受控重连：close 未触发，兜底调度自动重连');
            isConnected = false;
            try { client?.destroy?.(); } catch (_) {}
            notifyDisconnected('ssh-close', '通道异常，正在重连', { autoReconnect: true });
            scheduleSshReconnect();
        }
    }, 4000);
    fallbackTimer.unref?.();

    return true;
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

// Send a plain shell script through SSH exec. Avoid base64 / `bash -s`
// wrappers here: opaque encoded commands can trigger aTrust DLP deep audits
// and stall the channel for tens of seconds. Non-interactive shells do not
// load the interactive rc files, and probe markers tolerate any extra text.
function runPlainShellScript(script, timeoutMs = 10000) {
    return execScript(String(script), timeoutMs);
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
function sftpFastPutWithProgress(sftp, localPath, remotePath, label, remoteDir, options = {}) {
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
                    // 已回退 EXEC 后忽略迟到的 SFTP 进度，避免界面进度来回跳
                    if (typeof options?.shouldIgnoreProgress === 'function' && options.shouldIgnoreProgress()) return;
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
                    if (typeof options?.shouldIgnoreProgress === 'function' && options.shouldIgnoreProgress()) {
                        resolve();
                        return;
                    }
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

// ============================================================
// Agent 引导传输：SFTP 优先 / EXEC 回退
//
// - 先试 SFTP（快）；SFTP 不可用/失败/超时 → 用 exec 通道写 stdin 上传
// - SFTP 与 EXEC 都失败时抛 TransferFallbackError，错误信息同时包含两端原因
// - 取消/暂停/连接变化错误不触发回退，原样向上抛
// - EXEC 上传自身是“临时文件 + 校验 + mv”的原子写入，不会留下半个目标文件
// ============================================================
function shouldAbortAgentBootstrap() {
    if (!isConnected || agentStartGeneration !== connectionGeneration) {
        return '连接已变化，取消 agent 启动';
    }
    return null;
}

function bootstrapLogger() {
    return {
        log: (...args) => console.log(...args),
        warn: (...args) => console.warn(...args),
        debug: (...args) => console.log(...args),
    };
}

// 上传运行时/agent 文件：SFTP 临时文件 + mv；失败则 EXEC 原子写入目标
async function uploadRuntimeFileWithFallback({
    localPath,
    remotePath,
    stageDir,
    uiLabel,
    logLabel,
    remoteDir,
    mode = null,
    sftpTimeoutMs,
    execTimeoutMs,
}) {
    const sftpTmp = `${stageDir}/.sftp-upload-${crypto.randomBytes(6).toString('hex')}.tmp`;
    // SFTP 超时/失败后后台 fastPut 可能仍在跑：一旦开始 EXEC 回退就忽略它的进度回调
    const attemptState = { fallbackStarted: false };
    try {
        return await tryUploadWithFallback({
            label: logLabel,
            getSftp: () => ensureSftp(),
            uploadViaSftp: async (sftp) => {
                await withTimeout(
                    sftpFastPutWithProgress(sftp, localPath, sftpTmp, uiLabel, remoteDir, {
                        shouldIgnoreProgress: () => attemptState.fallbackStarted,
                    }),
                    sftpTimeoutMs,
                    `SFTP 上传超时 (${sftpTimeoutMs}ms): ${uiLabel}`
                );
                // SFTP 先写自己的临时文件，成功后再原子替换目标，避免超时后后台 fastPut 覆盖 EXEC 的结果
                const moved = await execScript(
                    `mv -f ${quoteShellArg(sftpTmp)} ${quoteShellArg(remotePath)} && echo MOVED || echo FAIL`,
                    30000
                );
                if (!moved.includes('MOVED')) {
                    throw new Error(`${uiLabel} 重命名失败`);
                }
                return { bytes: fs.statSync(localPath).size };
            },
            uploadViaExec: async () => {
                attemptState.fallbackStarted = true;
                let lastPct = -1;
                const onProgress = (transferred, total) => {
                    const pct = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : 0;
                    if (pct === lastPct) return;
                    lastPct = pct;
                    notifyNodePrep('uploading', pct, `${uiLabel} ${pct}%`, remoteDir);
                };
                return uploadLocalFileViaExec(localPath, remotePath, {
                    sshClient,
                    mode,
                    mkdir: false, // stage 目录已由调用方 mkdir -p 建好
                    shouldAbort: shouldAbortAgentBootstrap,
                    timeoutMs: execTimeoutMs,
                    idleTimeoutMs: EXEC_BOOTSTRAP_IDLE_TIMEOUT_MS,
                    onProgress,
                    logger: bootstrapLogger(),
                });
            },
            log: bootstrapLogger(),
        });
    } catch (err) {
        if (err?.code === 'TRANSFER_FALLBACK_FAILED') {
            notifyNodePrep('failed', -1, `${uiLabel}失败（SFTP 与 EXEC 均失败）`, remoteDir);
        }
        throw err;
    } finally {
        // 清理 SFTP 临时文件（成功时已被 mv；失败/超时后可能残留）
        execScript(`rm -f ${quoteShellArg(sftpTmp)} 2>/dev/null || true`, 10000).catch(() => {});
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
                        `🐢 [Runtime] 远端下载太慢 (${result.speedKB ?? '?'} KB/s)，改用上传（SFTP 优先，失败回退 EXEC）`
                    );
                    notifyNodePrep(
                        'uploading', 0,
                        `远端下载太慢 (${result.speedKB ?? '?'} KB/s)，切换到上传...`,
                        bioslurmDir
                    );
                } else if (result.reason === 'timeout') {
                    console.log('⏱️ [Runtime] 远端下载超时，改用上传（SFTP 优先，失败回退 EXEC）');
                    notifyNodePrep('uploading', 0, '远端下载超时，切换到上传...', bioslurmDir);
                } else {
                    console.log('❌ [Runtime] 远端下载失败，改用上传（SFTP 优先，失败回退 EXEC）');
                }
            }
        } else {
            console.log('🤖 [Runtime] 远端无 curl/wget，直接走上传（SFTP 优先，失败回退 EXEC）');
        }

        if (!dlOk) {
            const localArchive = getLocalResourcePath(NODE_ARCHIVE);
            if (!fs.existsSync(localArchive)) {
                notifyNodePrep('failed', -1, '本地 node 包不存在', bioslurmDir);
                throw new Error(`本地 node 包不存在: ${localArchive}`);
            }

            notifyNodePrep('uploading', 0, '正在上传 node 包...', bioslurmDir);
            await uploadRuntimeFileWithFallback({
                localPath: localArchive,
                remotePath: `${stage}/${NODE_ARCHIVE}`,
                stageDir: stage,
                uiLabel: '正在上传 node 包...',
                logLabel: '上传 node 运行时包',
                remoteDir: bioslurmDir,
                mode: null,
                sftpTimeoutMs: SFTP_BOOTSTRAP_UPLOAD_TIMEOUTS.node,
                execTimeoutMs: EXEC_BOOTSTRAP_UPLOAD_TIMEOUTS.node,
            });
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
            if (/tar:.*(?:command )?not found|tar: not installed/i.test(unpack)) {
                throw new Error('远端缺少 tar 命令，无法解压 node 运行时: ' + unpack.trim());
            }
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

        notifyNodePrep('uploading', 0, '正在上传 node-pty...', bioslurmDir);
        try {
            await uploadRuntimeFileWithFallback({
                localPath: localPtyTar,
                remotePath: `${stage}/node-pty-built.tar.gz`,
                stageDir: stage,
                uiLabel: '正在上传 node-pty...',
                logLabel: '上传 node-pty 运行时包',
                remoteDir: bioslurmDir,
                mode: null,
                sftpTimeoutMs: SFTP_BOOTSTRAP_UPLOAD_TIMEOUTS.pty,
                execTimeoutMs: EXEC_BOOTSTRAP_UPLOAD_TIMEOUTS.pty,
            });
        } catch (err) {
            // 连接变化/取消：向上抛，终止本次 agent 启动
            if (isAbortLikeError(err)) throw err;
            // node-pty 不是 agent 启动的硬依赖（agent 延迟加载 pty），传输失败时降级继续
            console.warn('⚠️ [Runtime] node-pty 上传失败（SFTP 与 EXEC 均不可用），跳过终端运行时:', err.message);
            notifyNodePrep('failed', -1, 'node-pty 上传失败（终端功能将不可用）', bioslurmDir);
            return;
        }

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
            if (/tar:.*(?:command )?not found|tar: not installed/i.test(unpack)) {
                console.warn('⚠️ [Runtime] 远端缺少 tar 命令，node-pty 无法解压（EXEC 回退也依赖远端 tar）');
            }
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
    let ptyAvailable = false;
    if (await hasValidPty(ptyDir)) {
        console.log('🤖 [Runtime] node-pty 已就绪（共享）:', ptyDir);
        ptyAvailable = true;
    } else {
        await installPtyRuntime(homeDir, runtimeDir, ptyDir);
        ptyAvailable = await hasValidPty(ptyDir);
        if (!ptyAvailable) {
            console.warn('⚠️ [Runtime] node-pty 不可用，agent 仍会启动，但终端功能降级');
        }
    }

    notifyNodePrep('done', 100, ptyAvailable ? '运行时已就绪' : 'node 已就绪（终端运行时不可用）', bioslurmDir);
    return { nodeBin, ptyDir, ptyAvailable };
}

// ============================================================
// 端口转发（用 currentAgentPort）
// ============================================================
function openAgentForward() {
    if (!currentAgentPort) {
        return Promise.reject(new Error('终端服务端口未知，请先启动终端服务'));
    }
    console.log(`🔌 [Agent] openAgentForward 转发到端口 ${currentAgentPort}`);
    return new Promise((resolve, reject) => {
        sshClient.forwardOut(
            '127.0.0.1', 0,
            '127.0.0.1', currentAgentPort,
            (err, stream) => {
                if (err) {
                    console.error('❌ [Agent] forwardOut 失败:', err.message);
                    reportChannelFailure('agent', err, { context: 'forwardOut' });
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
        throw new Error(`本地终端服务程序不存在: ${localAgent}`);
    }

    const tmp = `${instDir}/.agent.js.${crypto.randomBytes(4).toString('hex')}.tmp`;
    let tempCreated = false;
    let moved = false;
    try {
        const result = await tryUploadWithFallback({
            label: '上传 agent.js',
            getSftp: () => ensureSftp(),
            uploadViaSftp: async (sftp) => {
                tempCreated = true;
                try {
                    await withTimeout(
                        new Promise((resolve, reject) => {
                            sftp.fastPut(localAgent, tmp, {}, (err) =>
                                err ? reject(new Error('上传终端服务程序失败: ' + err.message)) : resolve()
                            );
                        }),
                        SFTP_BOOTSTRAP_UPLOAD_TIMEOUTS.agent,
                        `SFTP 上传超时 (${SFTP_BOOTSTRAP_UPLOAD_TIMEOUTS.agent}ms): agent.js`
                    );
                } catch (e) {
                    // fastPut 失败/超时后可能留下半个临时文件，先清掉
                    await execScript(`rm -f ${quoteShellArg(tmp)} 2>/dev/null || true`, 5000).catch(() => {});
                    throw e;
                }

                // 先传临时文件再 rename，旧进程/其他客户端永远读不到半个文件
                const out = await execScript(`
mv -f ${quoteShellArg(tmp)} ${quoteShellArg(agentScriptAbs)} && chmod 600 ${quoteShellArg(agentScriptAbs)} && echo MOVED || echo FAIL
`, 10000);
                if (!out.includes('MOVED')) {
                    await execScript(`rm -f ${quoteShellArg(tmp)} 2>/dev/null || true`, 5000).catch(() => {});
                    throw new Error('安装终端服务程序失败');
                }
                moved = true;
                return { bytes: fs.statSync(localAgent).size };
            },
            uploadViaExec: async () => uploadLocalFileViaExec(localAgent, agentScriptAbs, {
                sshClient,
                mode: 0o600,
                mkdir: false, // instDir 已由调用方 mkdir -p 建好
                shouldAbort: shouldAbortAgentBootstrap,
                timeoutMs: EXEC_BOOTSTRAP_UPLOAD_TIMEOUTS.agent,
                idleTimeoutMs: EXEC_BOOTSTRAP_IDLE_TIMEOUT_MS,
                logger: bootstrapLogger(),
            }),
            log: bootstrapLogger(),
        });

        console.log(
            `📦 [Agent] agent.js 已就位 (${result.via === 'exec' ? 'EXEC 回退' : 'SFTP'}):`,
            agentScriptAbs
        );
    } finally {
        // 成功时临时文件已被 mv，无需再额外开一条 exec channel 清理。
        if (tempCreated && !moved) {
            execScript(`rm -f ${quoteShellArg(tmp)} 2>/dev/null || true`, 5000).catch(() => {});
        }
    }
}

function assertAgentStartCurrent() {
    if (!isConnected || agentStartGeneration !== connectionGeneration) {
        throw new Error('连接已变化，取消终端服务启动');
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
            if (isConnected && isUserReady() && currentAgentMode === 'agent') {
                reportChannelFailure('agent', 'Agent stream closed unexpectedly', {
                    context: 'agentReadyChange',
                });
            }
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
    notifyNodePrep('running', -1, '正在探测远端环境...', '');

    const clientId = getClientId();
    const agentVersion = getLocalAgentVersion();
    const ptyRuntimeVersion = getPtyRuntimeVersion();

    // 一条 exec channel 取代原先串行的 HOME/mkdir/端口/存活/运行时检查。
    // 在 aTrust 等每条 channel 都有固定审计开销的环境中，这是冷启动的主要优化。
    const probeGeneration = connectionGeneration;
    bootstrapUserInfo = null;
    const probeStartedAt = Date.now();
    const probePromise = runPlainShellScript(
        buildAgentBootstrapProbe({
            clientId,
            nodeVersion: NODE_VERSION,
            ptyRuntimeVersion,
        }),
        60000
    ).then((out) => {
        const parsed = parseAgentBootstrapProbe(out);
        if (probeGeneration === connectionGeneration) {
            bootstrapUserInfo = parsed.userInfo;
        }
        return { out, parsed };
    });
    bootstrapProbePromise = probePromise;
    const { out: probeOut, parsed: probe } = await probePromise;
    console.log(`⏱️ [timing] 终端服务合并探测完成: ${Date.now() - probeStartedAt}ms`);
    const homeDir = probe.homeDir;
    if (!homeDir || !homeDir.startsWith('/')) {
        console.warn('⚠️ [Agent] bootstrap probe 输出异常:', String(probeOut).slice(0, 500));
        throw new Error('无法获取远端家目录: ' + JSON.stringify(homeDir));
    }
    console.log('🤖 [Agent] 远端家目录:', homeDir);

    const instDir = `${homeDir}/${INSTANCES_DIR_REL}/${clientId}`;
    // 用 .cjs：远端用户家目录若有 package.json{"type":"module"}，.js 会被当成 ESM，
    // agent 里的 require 直接报错
    const agentScriptAbs = `${instDir}/agent.cjs`;
    const portFileAbs = `${instDir}/agent.port`;
    const logFileAbs = `${instDir}/agent.log`;

    let nodeBin = `${homeDir}/${RUNTIME_DIR_REL}/node-${NODE_VERSION}/node`;
    let ptyDir = `${homeDir}/${RUNTIME_DIR_REL}/node-pty-${ptyRuntimeVersion}`;
    const nodeValid = probe.nodeVersion.split('\n').pop().trim() === NODE_VERSION;
    const ptyValid = probe.ptyValid;
    const existing = parseAgentPortFile(probe.portRaw);
    console.log(
        `🤖 [Agent] 实例: ${clientId} (agent v${agentVersion}) ` +
        `existing=${existing ? 'yes' : 'no'} alive=${probe.alive} ` +
        `runtime=${nodeValid && ptyValid ? 'ready' : 'needs-check'}`
    );

    // ---------- 1. 复用本实例已存活的 agent（重连快） ----------
    if (
        existing &&
        existing.token &&
        existing.version === agentVersion &&
        probe.alive
    ) {
        console.log(`♻️ [Agent] 复用已存活的 agent pid=${existing.pid} port=${existing.port}`);
        notifyNodePrep('running', -1, '正在复用已有终端服务...', `${homeDir}/${REMOTE_DIR}`);
        try {
            assertAgentStartCurrent();
            await connectToAgent(existing.port, existing.token, clientId, timeouts.attach);
            wireAgentClient();

            // 上次客户端大概率是异常退出，清掉遗留 pty，保持“每次连接都是干净终端”
            getAgentClient().request('pty.closeAll', {}, 5000).catch(() => {});

            const pong = await getAgentClient().request('ping', {}, timeouts.ping);
            console.log('🤖 [Agent] 复用成功:', pong);
            notifyNodePrep('done', 100, '终端服务已就绪', `${homeDir}/${REMOTE_DIR}`);
            return pong;
        } catch (e) {
            console.warn('⚠️ [Agent] 复用失败，重启本实例 agent:', e.message);
            try { resetAgentClient(); } catch (_) {}
        }
    }

    // ---------- 2. 只停自己的、仍然存活的旧实例 ----------
    // 没有存活 Agent 时（首次登录 / 旧端口文件）跳过原来的读端口→校验→删除
    // 串行流程；启动脚本会先删除旧端口文件。
    if (existing && probe.alive) {
        assertAgentStartCurrent();
        await stopOwnAgent(portFileAbs, clientId, timeouts.checkAgent);
        assertAgentStartCurrent();
    }

    // ---------- 3. 准备共享运行时（node / node-pty） ----------
    // probe 已经验证过；只有缺失或版本不符时才走耗时的安装流程。
    if (!nodeValid || !ptyValid) {
        const runtime = await ensureRemoteRuntime(homeDir);
        nodeBin = runtime.nodeBin;
        ptyDir = runtime.ptyDir;
        assertAgentStartCurrent();
    }

    // ---------- 4. 上传 agent.cjs ----------
    notifyNodePrep('running', -1, '正在上传终端服务...', `${homeDir}/${REMOTE_DIR}`);
    await uploadAgentScript(instDir, agentScriptAbs);
    assertAgentStartCurrent();

    // ---------- 5. 启动新 agent（端口由 OS 分配） ----------
    console.log('🤖 [Agent] 启动新 agent（端口由 OS 分配）...');
    notifyNodePrep('running', -1, '正在启动终端服务...', `${homeDir}/${REMOTE_DIR}`);
    const startScript = `
rm -f ${quoteShellArg(portFileAbs)} 2>/dev/null || true
export BIOSLURM_NODE_PTY_PATH=${quoteShellArg(`${ptyDir}/node_modules/node-pty`)}
nohup ${quoteShellArg(nodeBin)} ${quoteShellArg(agentScriptAbs)} --instance ${quoteShellArg(clientId)} >> ${quoteShellArg(logFileAbs)} 2>&1 &
echo "STARTED:$!"
`;
    const out = await execScript(startScript, timeouts.start);
    console.log('🤖 [Agent] 启动脚本输出:', out.trim());
    assertAgentStartCurrent();

    if (!out.includes('STARTED')) {
        const log = await execScript(
            `tail -n 40 "${logFileAbs}" 2>/dev/null || echo "(无日志)"`
        );
        throw new Error('终端服务启动失败，日志:\n' + log);
    }

    // ---------- 6. 轮询端口文件（含 token / version） ----------
    console.log('🤖 [Agent] 等待端口文件生成...');
    notifyNodePrep('running', -1, '等待终端服务就绪...', `${homeDir}/${REMOTE_DIR}`);
    // 读端口、校验进程归属、再次读取合并成一条带等待的 exec channel。
    const waitTimeoutMs = Math.max(20000, timeouts.waitPort + 10000);
    const maxTries = Math.max(16, Math.floor((waitTimeoutMs - 2500) / 250));
    const waitOut = await runPlainShellScript(
        buildAgentPortWaitScript({
            portFileAbs,
            clientId,
            agentVersion,
            maxTries,
        }),
        waitTimeoutMs
    );
    const portRaw = parseAgentPortWaitOutput(waitOut);
    const info = portRaw ? parseAgentPortFile(portRaw) : null;
    if (!info || !info.token) {
        assertAgentStartCurrent();
        const log = await execScript(
            `tail -n 60 "${logFileAbs}" 2>/dev/null || echo "(无日志)"`
        );
        throw new Error(`等待终端服务端口超时，日志:\n${log}`);
    }
    assertAgentStartCurrent();
    console.log(`✅ [Agent] 拿到端口: ${info.port} (pid=${info.pid})`);

    // ---------- 7. 隧道 + hello 认证 ----------
    console.log('🤖 [Agent] 建立隧道...');
    notifyNodePrep('running', -1, '正在建立终端服务通信通道...', `${homeDir}/${REMOTE_DIR}`);
    assertAgentStartCurrent();
    await connectToAgent(info.port, info.token, clientId, timeouts.attach);
    assertAgentStartCurrent();
    wireAgentClient();

    const pong = await getAgentClient().request('ping', {}, timeouts.ping);
    console.log('🤖 [Agent] ping 成功:', pong);
    notifyNodePrep('done', 100, '终端服务已就绪', `${homeDir}/${REMOTE_DIR}`);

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

// Terminals / login-script terminals need Agent PTY. With background Agent
// startup, they wait here instead of immediately falling back to native SSH.
export async function waitForAgentReady(timeoutMs = 45000) {
    if (getAgentClient().isReady()) return true;
    if (currentAgentMode === 'exec' && !agentStartPromise) return false;

    const waitMs = Number.isFinite(Number(timeoutMs)) ? Math.max(1000, Number(timeoutMs)) : 45000;
    let timer = null;
    try {
        const startPromise = agentStartPromise || startAgent();
        const ready = await Promise.race([
            startPromise.then(() => true).catch((e) => {
                console.warn('⚠️ [Agent] 等待启动失败:', e.message);
                return false;
            }),
            new Promise((resolve) => {
                timer = setTimeout(() => resolve(false), waitMs);
            }),
        ]);
        if (!ready) console.warn(`⚠️ [Agent] 等待就绪超时（${waitMs}ms）`);
    } catch (e) {
        console.warn('⚠️ [Agent] 等待就绪异常:', e.message);
    } finally {
        if (timer) clearTimeout(timer);
    }
    return !!getAgentClient().isReady();
}

// Wait for the merged bootstrap probe so connection.js can reuse the user
// identity it collected. This keeps user-info detection on the same single
// exec channel instead of racing the Agent probe with a second channel.
export async function waitForBootstrapUserInfo(timeoutMs = 60000) {
    if (bootstrapUserInfo) return { ...bootstrapUserInfo };
    const probePromise = bootstrapProbePromise;
    if (!probePromise) return null;

    const waitMs = Number.isFinite(Number(timeoutMs)) ? Math.max(1000, Number(timeoutMs)) : 60000;
    let timer = null;
    try {
        await Promise.race([
            probePromise.catch(() => null),
            new Promise((resolve) => {
                timer = setTimeout(resolve, waitMs);
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
    return bootstrapUserInfo ? { ...bootstrapUserInfo } : null;
}

// 在进入桌面之前确认 SSH 通道本身可用（由 SSH EXEC 通道执行一条极简命令）。
// 用于 Agent 启动失败/超时后的 EXEC 降级判断，避免进入一个什么都刷不出来的桌面。
export async function checkSshChannelHealth(timeoutMs = 8000) {
    try {
        const result = await executeCommandInternal('echo BIOSLURM_CHANNEL_OK', {
            background: false,
            timeout: timeoutMs,
        });
        return !!(result && result.success && String(result.stdout || '').includes('BIOSLURM_CHANNEL_OK'));
    } catch (e) {
        console.warn('⚠️ SSH 通道健康检查失败:', e.message);
        return false;
    }
}

// 切换 Agent：自动尝试和手动按钮共用，状态由主进程维护
async function switchToAgent({ automatic = false } = {}) {
    if (!sshClient || !isConnected) {
        notifyAgentSwitchState('failed', 'SSH 未连接');
        return { success: false, error: 'SSH 未连接' };
    }
    if (agentSwitchState.status === 'switching') {
        return { success: false, error: '终端服务正在切换中' };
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
    if (currentUserContext.uuid && currentUserContext.userId) {
        lastUserContextSnapshot = {
            ...currentUserContext,
            userInfo: currentUserContext.userInfo ? { ...currentUserContext.userInfo } : null,
        };
    }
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

        // Use SSHCommandExecutor so this waits for a starting Agent instead of
        // opening a second SSH exec channel concurrently with Agent bootstrap.
        const { executeCommand } = await import('./SSHCommandExecutor.js');
        const result = await executeCommand(script, { background: false, timeout: 90000 });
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
            if (err) {
                reportChannelFailure('exec', err, { context: 'executeCommandInternal' });
                return reject(err);
            }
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
                reportChannelFailure('exec', error, { context: 'executeCommandInternal stream' });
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

// SFTP 失败冷却：冷却期内直接快速失败，调用方会走 Agent/EXEC 回退或重连后重试
function markSftpUnavailable(err) {
    sftpLastFailure = err || new Error('SFTP 不可用');
    sftpUnavailableUntil = Date.now() + SFTP_FAILURE_COOLDOWN_MS;
}

function clearSftpUnavailable() {
    sftpUnavailableUntil = 0;
    sftpLastFailure = null;
}

function getSftpCooldownError() {
    if (Date.now() >= sftpUnavailableUntil) return null;
    const remainSec = Math.max(1, Math.ceil((sftpUnavailableUntil - Date.now()) / 1000));
    const reason = sftpLastFailure?.message || '连接失败';
    const err = new Error(`SFTP 暂不可用（${reason}），${remainSec}s 内跳过重试`);
    err.code = 'SFTP_COOLDOWN';
    return err;
}

// 手动重试/测试用：清除 SFTP 失败冷却
export function resetSftpBackoff() {
    clearSftpUnavailable();
}

// 为单个文件传输打开独立 SFTP 通道，避免并行流之间互相影响窗口
export function openSftpChannel(options = {}) {
    const cooldownErr = getSftpCooldownError();
    if (cooldownErr) return Promise.reject(cooldownErr);
    const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : SFTP_CONNECT_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
        if (!sshClient || !isConnected) {
            reject(new Error('未连接到服务器'));
            return;
        }
        const client = sshClient;
        let settled = false;
        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            const err = new Error(`SFTP 连接超时 (${timeoutMs}ms)`);
            markSftpUnavailable(err);
            reject(err);
        }, timeoutMs);
        try {
            client.sftp((err, sftp) => {
                if (settled) {
                    // 超时后迟到的通道：直接关闭，避免泄漏
                    try { sftp?.end?.(); } catch (_) {}
                    return;
                }
                settled = true;
                clearTimeout(timer);
                if (err) {
                    const wrapped = new Error('SFTP 连接失败: ' + err.message);
                    markSftpUnavailable(wrapped);
                    reject(wrapped);
                } else {
                    clearSftpUnavailable();
                    resolve(sftp);
                }
            });
        } catch (e) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const wrapped = new Error('SFTP 连接失败: ' + (e?.message || e));
            markSftpUnavailable(wrapped);
            reject(wrapped);
        }
    });
}

// 建链有超时上限：远端 sftp-server 缺失/无响应时尽快 reject，让调用方走 EXEC 回退
export function ensureSftp(options = {}) {
    if (sftpClient) return Promise.resolve(sftpClient);
    if (sftpPromise) return sftpPromise;

    const client = sshClient;
    if (!client || !isConnected) {
        return Promise.reject(new Error('未连接到服务器'));
    }
    const cooldownErr = getSftpCooldownError();
    if (cooldownErr) return Promise.reject(cooldownErr);
    const timeoutMs = Number(options?.timeoutMs) > 0 ? Number(options.timeoutMs) : SFTP_CONNECT_TIMEOUT_MS;

    let resolvePromise;
    let rejectPromise;
    const promise = new Promise((resolve, reject) => {
        resolvePromise = resolve;
        rejectPromise = reject;
    });
    sftpPromise = promise;

    let settled = false;
    let timer = null;
    const finish = (err, sftp) => {
        if (settled) {
            try { sftp?.end?.(); } catch (_) {}
            return;
        }
        settled = true;
        if (timer) { clearTimeout(timer); timer = null; }
        if (sftpPromise === promise) sftpPromise = null;
        if (err) {
            markSftpUnavailable(err);
            reportChannelFailure('sftp', err, { context: 'ensureSftp' });
            rejectPromise(err);
        } else {
            clearSftpUnavailable();
            resolvePromise(sftp);
        }
    };

    timer = setTimeout(() => {
        finish(new Error(`SFTP 连接超时 (${timeoutMs}ms)`));
    }, timeoutMs);

    try {
        client.sftp((err, sftp) => {
            if (settled) {
                try { sftp?.end?.(); } catch (_) {}
                return;
            }
            if (err) {
                finish(new Error('SFTP 连接失败: ' + err.message));
                return;
            }
            if (!isConnected || sshClient !== client) {
                try { sftp?.end?.(); } catch (_) {}
                finish(new Error('连接已变化，SFTP 不可用'));
                return;
            }
            sftpClient = sftp;
            try {
                // 通道异常关闭后清掉缓存，后续 ensureSftp 会重新建链（或回退 EXEC）
                sftp.on?.('error', (e) => {
                    console.warn('⚠️ SFTP 通道错误:', e?.message || e);
                    if (sftpClient === sftp) sftpClient = null;
                });
                sftp.on?.('close', () => {
                    if (sftpClient === sftp) sftpClient = null;
                });
            } catch (_) {}
            console.log('✅ SFTP 连接成功');
            finish(null, sftp);
        });
    } catch (e) {
        finish(new Error('SFTP 连接失败: ' + (e?.message || e)));
    }
    return promise;
}

export function getConnectedStatus() { return isConnected; }

// Main-process only: current runtime connection config (contains resolved
// secrets in memory). Used by port-forwarding auto-start; never send to renderer.
export function getCurrentConnectionConfig() {
    return lastConnectionConfig ? { ...lastConnectionConfig } : null;
}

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
// ============================================================
// 1.2.0: jump host + interactive authentication helpers
// ============================================================
function closeJumpClient() {
    const clients = jumpClients;
    jumpClients = [];
    if (frontTransportStream) {
        const stream = frontTransportStream;
        frontTransportStream = null;
        try { stream.destroy?.(); } catch (_) {}
    }
    for (const client of clients.reverse()) {
        try { client.end(); } catch (_) {}
    }
}

function trackFrontTransport(stream) {
    frontTransportStream = stream || null;
    // HTTP/SOCKS proxy sockets can emit an error before ssh2 attaches its own
    // listener (during async key/known_hosts/config work). Keep the handoff
    // window from crashing; the stream's destroyed state is checked before use.
    if (stream && typeof stream.setNoDelay === 'function' && typeof stream.on === 'function') {
        stream.on('error', () => {});
    }
    return stream;
}

function notifyKeyboardInteractiveDone(requestId) {
    if (!requestId) return;
    for (const win of BrowserWindow.getAllWindows()) {
        if (win.isDestroyed()) continue;
        try { win.webContents.send('ssh:keyboard-interactive-done', { requestId }); } catch (_) {}
    }
}

function requestKeyboardInteractive({ label, name, instructions, prompts }) {
    const requestId = `ki_${Date.now()}_${++keyboardInteractiveSeq}`;
    return new Promise((resolve, reject) => {
        const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed());
        if (windows.length === 0) {
            reject(new Error('没有窗口可接收交互式认证输入'));
            return;
        }

        const timer = setTimeout(() => {
            pendingKeyboardInteractive.delete(requestId);
            notifyKeyboardInteractiveDone(requestId);
            reject(new Error('交互式认证输入超时'));
        }, KEYBOARD_INTERACTIVE_TIMEOUT_MS);

        pendingKeyboardInteractive.set(requestId, { resolve, reject, timer });
        const payload = { requestId, label, name, instructions, prompts };
        for (const win of windows) {
            try { win.webContents.send('ssh:keyboard-interactive', payload); } catch (_) {}
        }
    });
}

export function respondKeyboardInteractive(requestId, answers) {
    const entry = pendingKeyboardInteractive.get(requestId);
    if (!entry) return { success: false, error: '没有等待中的认证请求' };
    clearTimeout(entry.timer);
    pendingKeyboardInteractive.delete(requestId);
    notifyKeyboardInteractiveDone(requestId);
    entry.resolve(Array.isArray(answers) ? answers.map((value) => String(value ?? '')) : []);
    return { success: true };
}

export function cancelKeyboardInteractive(requestId) {
    const entry = pendingKeyboardInteractive.get(requestId);
    if (!entry) return { success: false, error: '没有等待中的认证请求' };
    clearTimeout(entry.timer);
    pendingKeyboardInteractive.delete(requestId);
    notifyKeyboardInteractiveDone(requestId);
    entry.reject(new Error('用户取消了交互式认证'));
    return { success: true };
}

function cancelAllKeyboardInteractive(reason = '连接已关闭') {
    for (const [requestId, entry] of pendingKeyboardInteractive) {
        clearTimeout(entry.timer);
        pendingKeyboardInteractive.delete(requestId);
        notifyKeyboardInteractiveDone(requestId);
        try { entry.reject(new Error(reason)); } catch (_) {}
    }
}

async function handleKeyboardInteractivePrompts({ config, label, name, instructions, prompts }) {
    const list = Array.isArray(prompts) ? prompts : [];
    const answers = new Array(list.length).fill('');
    const pending = [];

    list.forEach((prompt, index) => {
        const promptText = String(prompt?.prompt || '');
        const isOtp = /(otp|one[-\s]?time|verification|verify|code|token|验证码|動態|动态|短信|手机)/i.test(promptText);
        const isPassword = /(password|passwd|passphrase|密码|密碼|口令)/i.test(promptText);
        if (isPassword && !isOtp && config.password) {
            answers[index] = config.password;
        } else {
            pending.push({
                index,
                prompt: promptText || `输入 ${index + 1}`,
                echo: Boolean(prompt?.echo),
            });
        }
    });

    if (pending.length === 0) return answers;

    const userAnswers = await requestKeyboardInteractive({
        label,
        name: name || '',
        instructions: instructions || '',
        prompts: pending,
    });
    pending.forEach((item, index) => {
        answers[item.index] = String(userAnswers?.[index] ?? '');
    });
    return answers;
}

function attachKeyboardInteractiveHandler(client, config, label) {
    client.on('keyboard-interactive', (name, instructions, _lang, prompts, finish) => {
        console.log(`[SSH] 需要交互式认证: ${label}`);
        handleKeyboardInteractivePrompts({ config, label, name, instructions, prompts })
            .then((answers) => {
                try { finish(answers); } catch (_) {}
            })
            .catch((error) => {
                console.warn(`[SSH] 交互式认证失败/取消 (${label}):`, error.message);
                try { finish([]); } catch (_) {}
            });
    });
}

export function disconnectSsh() {
    sshUserDisconnect = true;
    lastConnectionConfig = null;
    lastUserContextSnapshot = null;
    resetChannelFailureState();
    clearSshReconnectTimer();
    // 让还在进行中的连接回调失效，并立刻把标题切回“未连接”
    connectionGeneration++;
    resetAgentSwitchState();
    closeJumpClient();
    cancelAllKeyboardInteractive('连接已断开');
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
    bootstrapUserInfo = null;
    bootstrapProbePromise = null;

    if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
    sftpPromise = null;
    clearSftpUnavailable();
    if (x11Forwarder) { try { x11Forwarder.dispose?.(); } catch (_) {} x11Forwarder = null; }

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
    const connectStartedAt = Date.now();
    lastConnectionConfig = { ...config };
    sshUserDisconnect = false;
    if (!options.auto) {
        sshReconnectAttempt = 0;
        lastUserContextSnapshot = null;
        resetChannelFailureState();
    } else {
        // 自动重连期间重置计数，但保留已触发的冷却时间，避免重连风暴
        channelFailureEvents = [];
        channelReconnectInProgress = false;
    }
    clearSshReconnectTimer();
    resetAgentSwitchState();
    closeJumpClient();
    if (x11Forwarder) { try { x11Forwarder.dispose?.(); } catch (_) {} x11Forwarder = null; }
    cancelAllKeyboardInteractive('重新连接');
    currentServerName = config.name || config.host || '';
    currentServerHost = config.host || '';
    emitConnectionState('connecting', currentServerName, myGen, currentServerHost);

    return new Promise((resolve, reject) => {
        if (agentHeartbeatTimer) { clearInterval(agentHeartbeatTimer); agentHeartbeatTimer = null; }
        if (agentReadyUnsubscribe) { try { agentReadyUnsubscribe(); } catch (_) {} agentReadyUnsubscribe = null; }

        closeJumpClient();
        if (sshClient) { try { sshClient.end(); } catch (e) {} sshClient = null; isConnected = false; }
        if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
        sftpPromise = null;
        clearSftpUnavailable();
        try { resetAgentClient(); } catch (e) {}

        currentAgentPort = null;
        bootstrapUserInfo = null;
        bootstrapProbePromise = null;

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

        function failBeforeReady(message) {
            if (resolved) return;
            resolved = true;
            isConnected = false;
            if (currentSessionId) {
                updateServerUserSession(currentSessionId, {
                    status: 'aborted', error: message,
                    disconnected_at: new Date().toISOString(),
                }).catch(() => {});
            }
            emitConnectionState('disconnected', null, myGen);
            if (myGen === connectionGeneration) currentServerName = null;
            closeJumpClient();
            cancelAllKeyboardInteractive(message);
            reject(new Error(message));
        }

        async function startSSHConnection(sock = null) {
            if (!config.password && !config.privateKeyPath && (config.authType || 'password') !== 'agent') {
                try { sock?.destroy?.(); } catch (_) {}
                failBeforeReady('请提供密码或私钥');
                return;
            }

            let targetHostKeyError = null;
            let connectConfig;
            try {
                connectConfig = await buildSshConnectConfig(config, {
                    onHostKeyError: (message) => { targetHostKeyError = message; },
                });
            } catch (err) {
                try { sock?.destroy?.(); } catch (_) {}
                failBeforeReady(err.message);
                return;
            }
            if (resolved || myGen !== connectionGeneration || sshUserDisconnect) {
                try { sock?.destroy?.(); } catch (_) {}
                return;
            }
            if (sock?.destroyed) {
                failBeforeReady('代理连接已中断');
                return;
            }
            if (sock) connectConfig.sock = sock;

            sshClient = new Client();
            attachKeyboardInteractiveHandler(sshClient, config, config.name || config.host || '服务器');
            sendConnectStep('ssh', config.host);
            // ssh2 emits "handshake" once key exchange is done and user
            // authentication is about to start.
            sshClient.once('handshake', () => {
                if (!resolved) sendConnectStep('auth', config.host);
            });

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
                // X11 forwarding: attach before terminals are created. The
                // terminal layer forces the SSH fallback shell when X11 is on
                // (Agent PTY channels cannot request X11).
                if (x11Forwarder) { try { x11Forwarder.dispose?.(); } catch (_) {} x11Forwarder = null; }
                if (config?.options?.forwarding?.x11) {
                    x11Forwarder = attachX11Forwarder(sshClient, {
                        display: config.options.forwarding.x11Display || 'localhost:0',
                    });
                    if (x11Forwarder?.error) {
                        console.warn(`[x11] X11 转发不可用：${x11Forwarder.error}`);
                    } else {
                        console.log(`[x11] X11 转发就绪 → 本机 X Server ${describeX11Endpoint(x11Forwarder.endpoint)}（终端使用 SSH 通道）`);
                    }
                }
                console.log(`⏱️ [timing] ${config.host} SSH ready: ${Date.now() - connectStartedAt}ms`);
                sshReconnectAttempt = 0;
                channelFailureEvents = [];
                channelReconnectInProgress = false;
                sendConnectStep('auth', config.host);
                // Authentication is done at this point. The slow part that
                // follows is SFTP / remote Agent / user-info bootstrap.
                sendConnectStep('bootstrap', config.host);

                if (currentSessionId) {
                    updateServerUserSession(currentSessionId, { status: 'connected' }).catch(() => {});
                }

                // 自动重连：先恢复上次登录的用户上下文并回填新 session，
                // 否则主进程 getUserUuid() 会变 null，Run/Transfer/History
                // 等依赖用户 UUID 的功能会丢失归属。
                let reconnectUserRestored = false;
                if (options.auto) {
                    reconnectUserRestored = restoreReconnectUserContext(lastUserContextSnapshot, config);
                    if (reconnectUserRestored) notifyReconnected();
                }
                if (!reconnectUserRestored) {
                    setCurrentUserContext({
                        userId: null, uuid: null,
                        serverConnectId: config.id,
                        userInfo: null, isNew: false,
                    });
                }

                console.log('✅ SSH 连接成功');

                // Login is not blocked on cold Agent bootstrap or SFTP. Agent
                // runs in the background; terminal creation waits for it via
                // waitForAgentReady(). SFTP is lazy (file manager / transfer /
                // Agent upload call ensureSftp() on demand).
                const agentStartTask = startAgent()
                    .then(() => {
                        if (myGen !== connectionGeneration || !isConnected) return;
                        console.log('✅ [Agent] 远端 agent 就绪');
                        sendConnectStep('agent', config.host);
                    })
                    .catch((err) => {
                        if (myGen !== connectionGeneration || !isConnected) {
                            console.warn('⚠️ [Agent] 连接已变化，忽略后台启动失败:', err.message);
                            return;
                        }
                        console.error('❌ [Agent] 启动失败:', err.message);
                        notifyNodePrep('failed', -1, '终端服务初始化失败，已切换 SSH 模式', '');
                        notifyAgentMode('exec');
                        scheduleAutoAgentSwitch(myGen);
                    });

                if (options.auto) {
                    if (reconnectUserRestored) {
                        // 已有快照：后台用探测结果校验远端身份，身份变化则重新绑定。
                        verifyReconnectUserContext(lastUserContextSnapshot, config, myGen);
                    } else {
                        // 极少数没有用户快照的自动重连（例如首次登录尚未完成 user-ready
                        // 就断线）：等合并探测拿到远端身份后补建用户上下文，再通知已重连。
                        restoreReconnectUserContextFromProbe(config, myGen)
                            .catch((e) => console.warn('⚠️ 自动重连恢复用户上下文异常:', e.message))
                            .finally(() => {
                                if (myGen === connectionGeneration && isConnected) notifyReconnected();
                            });
                    }
                }

                // Non-essential info: run only after the background Agent
                // bootstrap settles, and one at a time, so they never open
                // extra exec channels concurrently with Agent setup.
                agentStartTask.finally(() => {
                    if (!isConnected || myGen !== connectionGeneration) return;
                    setTimeout(async () => {
                        if (!isConnected || myGen !== connectionGeneration) return;
                        try {
                            const bootId = await detectBootId();
                            if (bootId && currentSessionId) {
                                currentBootId = bootId;
                                backfillBootId(currentSessionId, bootId).catch(() => {});
                                console.log(`🕒 [session] boot_id = ${bootId}`);
                            }
                        } catch (_) {}

                        if (!isConnected || myGen !== connectionGeneration) return;
                        try {
                            const info = await getSysInfo();
                            if (info) console.log('📊 [后端] 系统信息已缓存', info.hostname);
                        } catch (_) {}
                    }, 500);
                });

                resolve({ success: true, message: '连接成功' });
            });

            sshClient.on('error', (err) => {
                console.error('❌ SSH 错误:', err.message, 'level:', err.level);
                if (!resolved) {
                    failBeforeReady(targetHostKeyError || err.message);
                }
            });

            sshClient.on('close', (hadError) => {
                const wasConnected = isConnected;
                isConnected = false;
                emitConnectionState('disconnected', null, myGen);
                if (x11Forwarder) { try { x11Forwarder.dispose?.(); } catch (_) {} x11Forwarder = null; }
                if (myGen === connectionGeneration) currentServerName = null;

                if (agentHeartbeatTimer) { clearInterval(agentHeartbeatTimer); agentHeartbeatTimer = null; }
                if (agentReadyUnsubscribe) { try { agentReadyUnsubscribe(); } catch (_) {} agentReadyUnsubscribe = null; }
                if (sftpClient) { try { sftpClient.end(); } catch (e) {} sftpClient = null; }
                sftpPromise = null;
                clearSftpUnavailable();
                currentAgentPort = null;
                bootstrapUserInfo = null;
                bootstrapProbePromise = null;
                userCache.clear();
                groupCache.clear();
                clearUserContext();
                channelReconnectInProgress = false;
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
                closeJumpClient();
                cancelAllKeyboardInteractive('连接已关闭');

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
                    failBeforeReady(targetHostKeyError || '连接异常关闭');
                }
            });

            const timeout = setTimeout(() => {
                if (!resolved) {
                    try { sshClient?.end(); } catch (_) {}
                    sshClient = null;
                    isConnected = false;
                    failBeforeReady(targetHostKeyError || 'HANDSHAKE_TIMEOUT');
                }
            }, AUTH_TIMEOUT_MS);

            sshClient.once('ready', () => clearTimeout(timeout));
            sshClient.once('error', () => clearTimeout(timeout));

            try {
                sshClient.connect(connectConfig);
            } catch (err) {
                clearTimeout(timeout);
                failBeforeReady(err.message);
            }
        }

        function startWithJumpChain(chain) {
            const total = chain.length;
            if (!total) {
                failBeforeReady('跳板机配置不完整');
                return;
            }
            jumpClients = [];
            let targetStarted = false;
            let hopTimer = null;

            const clearHopTimer = () => {
                if (hopTimer) {
                    clearTimeout(hopTimer);
                    hopTimer = null;
                }
            };

            const connectHop = async (hop, index, sock = null) => {
                if (resolved) return;
                const hopNo = total - index;
                const label = `跳板机 ${hopNo}/${total} ${hop.name || hop.host}`;
                let hopHostKeyError = null;
                let hopConfig;
                try {
                    hopConfig = await buildSshConnectConfig(hop, {
                        isJump: true,
                        onHostKeyError: (message) => { hopHostKeyError = message; },
                    });
                } catch (err) {
                    try { sock?.destroy?.(); } catch (_) {}
                    failBeforeReady(`${label} 连接配置失败: ${err.message}`);
                    return;
                }
                if (resolved || myGen !== connectionGeneration || sshUserDisconnect) {
                    try { sock?.destroy?.(); } catch (_) {}
                    return;
                }
                if (sock?.destroyed) {
                    failBeforeReady(`${label} 代理连接已中断`);
                    return;
                }
                if (sock) hopConfig.sock = sock;

                const jc = new Client();
                jumpClients.push(jc);
                attachKeyboardInteractiveHandler(jc, hop, label);
                sendConnectStep('ssh', hop.host);

                const onHopFail = (message) => {
                    if (targetStarted) {
                        console.warn(`⚠️ ${label} 连接异常: ${message}`);
                        try { sshClient?.end(); } catch (_) {}
                    } else {
                        failBeforeReady(message);
                    }
                };

                clearHopTimer();
                hopTimer = setTimeout(() => {
                    if (!targetStarted) failBeforeReady(hopHostKeyError || `${label} 握手超时`);
                }, AUTH_TIMEOUT_MS);

                jc.on('ready', () => {
                    clearHopTimer();
                    if (resolved) return;
                    console.log(`✅ ${label} 已连接: ${hop.username}@${hop.host}`);
                    if (index === 0) {
                        jc.forwardOut('127.0.0.1', 0, config.host, config.port || 22, (err, stream) => {
                            if (resolved) {
                                try { stream?.destroy?.(); } catch (_) {}
                                return;
                            }
                            if (err) {
                                failBeforeReady(`${label} 转发到目标失败: ${err.message}`);
                                return;
                            }
                            targetStarted = true;
                            sendConnectStep('tcp', config.host);
                            startSSHConnection(stream).catch((err) => failBeforeReady(err.message));
                        });
                    } else {
                        const nextHop = chain[index - 1];
                        jc.forwardOut('127.0.0.1', 0, nextHop.host, nextHop.port || 22, (err, stream) => {
                            if (resolved) {
                                try { stream?.destroy?.(); } catch (_) {}
                                return;
                            }
                            if (err) {
                                failBeforeReady(`${label} 转发到下一跳失败: ${err.message}`);
                                return;
                            }
                            sendConnectStep('tcp', nextHop.host);
                            connectHop(nextHop, index - 1, stream).catch((err) => failBeforeReady(err.message));
                        });
                    }
                });

                jc.on('error', (err) => {
                    clearHopTimer();
                    onHopFail(hopHostKeyError || `${label} 连接失败: ${err.message}`);
                });

                jc.on('close', () => {
                    clearHopTimer();
                    if (targetStarted) {
                        if (!sshUserDisconnect) {
                            try { sshClient?.end(); } catch (_) {}
                        }
                    } else if (!resolved) {
                        failBeforeReady(hopHostKeyError || `${label} 连接已关闭`);
                    }
                });

                try {
                    jc.connect(hopConfig);
                } catch (err) {
                    clearHopTimer();
                    onHopFail(`${label} 连接失败: ${err.message}`);
                }
            };

            // chain is [immediateJump, itsJump, ...]; connect outermost first.
            // Proxy/ProxyCommand options belong to the first SSH endpoint
            // (outermost jump); inner hops are reached via forwardOut.
            const outermost = chain[total - 1];
            if (hasFrontTransport(outermost)) {
                createFrontTransport(outermost)
                    .then((stream) => {
                        if (resolved) {
                            try { stream?.destroy?.(); } catch (_) {}
                            return undefined;
                        }
                        if (!stream) return connectHop(outermost, total - 1);
                        trackFrontTransport(stream);
                        sendConnectStep('tcp', outermost.host);
                        return connectHop(outermost, total - 1, stream);
                    })
                    .catch((err) => failBeforeReady(`代理连接失败: ${err.message}`));
            } else {
                connectHop(outermost, total - 1).catch((err) => failBeforeReady(err.message));
            }
        }

        const jumpChain = Array.isArray(config.jumps)
            ? config.jumps.filter((item) => item && item.host)
            : (config.jump && config.jump.host ? [config.jump] : []);
        if (jumpChain.length) {
            startWithJumpChain(jumpChain);
            return;
        }
        if (hasFrontTransport(config)) {
            createFrontTransport(config)
                .then(async (stream) => {
                    if (resolved) {
                        try { stream?.destroy?.(); } catch (_) {}
                        return;
                    }
                    trackFrontTransport(stream);
                    sendConnectStep('tcp', config.host);
                    await startSSHConnection(stream).catch((err) => failBeforeReady(err.message));
                })
                .catch((err) => failBeforeReady(`代理连接失败: ${err.message}`));
            return;
        }

        const socket = net.createConnection({
            host: config.host,
            port: config.port || 22,
            timeout: 3000
        });

        socket.on('connect', () => {
            sendConnectStep('tcp', config.host);
            socket.destroy();
            startSSHConnection().catch((err) => failBeforeReady(err.message));
        });

        socket.on('error', (err) => {
            socket.destroy();
            if (resolved) return;
            let msg = err.message;
            if (err.code === 'ENOTFOUND') msg = `主机 ${config.host} 不存在或无法解析`;
            else if (err.code === 'ECONNREFUSED') msg = `端口 ${config.port || 22} 连接被拒绝`;
            else if (err.code === 'ETIMEDOUT') msg = 'CONNECT_TIMEOUT';
            failBeforeReady(msg);
        });

        socket.on('timeout', () => {
            socket.destroy();
            failBeforeReady('CONNECT_TIMEOUT');
        });
    });
}

export { sendConnectStep };
