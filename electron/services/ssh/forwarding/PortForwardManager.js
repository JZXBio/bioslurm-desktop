// electron/services/ssh/forwarding/PortForwardManager.js
//
// 不依赖 OpenSSH、不依赖 Electron 的 SSH 端口转发核心（local / remote / dynamic）。
//
// 设计目标：结构清晰、可注入依赖、可纯 Node 测试。
//   - 本文件只 import node:net 与本地 socks5.js，不 import Electron / SSHConnectionPool；
//   - SSH 客户端能力全部通过 createPortForwardManager({...}) 注入；
//   - 所有 start / stop / 断线清理 / 自动启动都进入同一条串行队列（enqueue），
//     因此并发调用不会产生半成品监听器、重复 unforwardIn 或竞态清理。
//
// 三种转发语义（规则来自 connectionOptions.portForwards，见 connectionOptions.js）：
//   local   : 本机 localHost:localPort 监听 -> ssh.forwardOut(remoteHost:remotePort)
//   remote  : 远端 remoteHost:remotePort 监听（ssh.forwardIn）-> 本机 localHost:localPort
//   dynamic : 本机 localHost:localPort 作为 SOCKS5 代理 -> 每个 CONNECT 走 ssh.forwardOut
//
// 端口约定：
//   - 监听端口（local/dynamic 的 localPort、remote 的 remotePort）允许为 0，由系统分配，
//     启动成功后返回信息里的 localPort / remotePort 为实际值；
//   - 目标端口（local 的 remotePort、remote 的 localPort）必须为 1-65535；
//   - 主机缺省为 127.0.0.1。
//
// 连接关闭清理：
//   - 传入 onConnectionStateChange 时：disconnected -> stopAllForwards()；
//     connected -> 读取 getCurrentConnectionConfig().options.portForwards 中
//     autoStart === true 的规则并启动（失败只 log，不抛；同 id 已在运行则跳过）。
//   - 另外对每个使用过的 ssh client 挂一次 'close' 监听（WeakSet 标记），只清理绑定在
//     该 client 上的转发；这样旧连接迟到的 close 不会误杀重连后新 client 上的转发。
//
// 公开 API：
//   createPortForwardManager(deps) ->
//     { startForward, stopForward, stopAllForwards, listForwards, dispose }
//   startForward(rule)      -> Promise<公开的 forward 快照>
//   stopForward(id)         -> Promise<boolean>（仅真正停止到活动转发时返回 true）
//   stopAllForwards()       -> Promise<void>
//   listForwards()          -> 公开的 forward 快照数组（同步）
//   dispose()               -> Promise<void>（取消订阅、停止所有转发、拒绝后续启动）

import net from 'node:net';
import { handleSocks5Connect } from './socks5.js';

export const DEFAULT_PORT_FORWARD_HOST = '127.0.0.1';

export const DEFAULT_PORT_FORWARD_TIMEOUTS = Object.freeze({
    /** SOCKS5 握手（方法协商 + 认证 + CONNECT 请求解析）超时 */
    socksHandshake: 30000,
    /** ssh.forwardOut 建立通道超时 */
    forwardOut: 10000,
    /** ssh.forwardIn 远端监听确认超时 */
    forwardIn: 10000,
    /** ssh.unforwardIn 确认超时（超时/失败均忽略） */
    unforwardIn: 2000,
    /** remote 转发入站后连接本机目标超时 */
    localConnect: 10000,
    /** 一端关闭后，等待另一端把待发数据刷出的宽限期 */
    closeGrace: 1000,
    /** 停止时等待 net.Server close 回调的上限 */
    serverClose: 2000,
});

const FORWARD_TYPES = new Set(['local', 'remote', 'dynamic']);
const WILDCARD_HOSTS = new Set(['', '*', '0.0.0.0', '::']);
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0:0:0:0:0:0:0:1']);
const FORWARD_ID_MAX_LENGTH = 128;

// ============================================================
// 小工具
// ============================================================

function formatEndpoint(host, port) {
    const text = String(host === undefined || host === null || host === '' ? '*' : host);
    const bracketed = text.includes(':') && !text.startsWith('[') ? `[${text}]` : text;
    return `${bracketed}:${port}`;
}

function formatValue(value) {
    try {
        const text = typeof value === 'string' ? JSON.stringify(value) : String(value);
        return text.length > 48 ? `${text.slice(0, 48)}…` : text;
    } catch (_) {
        return '?';
    }
}

function safeDestroy(stream) {
    if (!stream) return;
    try {
        if (typeof stream.destroy === 'function') stream.destroy();
        else if (typeof stream.end === 'function') stream.end();
    } catch (_) {}
}

function isWildcardHost(host) {
    return WILDCARD_HOSTS.has(String(host ?? '').trim().toLowerCase());
}

function isLoopbackHost(host) {
    const value = canonicalHost(host);
    if (LOOPBACK_HOSTS.has(value)) return true;
    return /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(value);
}

function canonicalHost(host) {
    let value = String(host ?? '').trim().toLowerCase();
    if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
    if (value.startsWith('::ffff:')) {
        const rest = value.slice('::ffff:'.length);
        if (/^\d{1,3}(\.\d{1,3}){3}$/.test(rest)) value = rest;
    }
    return value;
}

/**
 * 远端监听地址是否可能冲突：完全相同、任一为通配、或两者都是 loopback 别名。
 * （127.0.0.1 与 192.168.1.5 这类具体不同地址允许同端口并存，按 destIP 精确路由。）
 */
function hostsOverlap(a, b) {
    const x = canonicalHost(a);
    const y = canonicalHost(b);
    if (x === y) return true;
    if (isWildcardHost(x) || isWildcardHost(y)) return true;
    if (isLoopbackHost(x) && isLoopbackHost(y)) return true;
    return false;
}

/**
 * 远端入站连接（info.destIP）与规则远端监听地址的匹配等级：
 *   0 精确相等；1 loopback 等价；2 规则监听通配；3 服务器回报通配/未知（需唯一规则）；
 *   -1 不匹配。
 */
function hostMatchRank(ruleHost, destHost) {
    const rule = canonicalHost(ruleHost);
    const dest = canonicalHost(destHost);
    if (!dest) return isWildcardHost(rule) ? 2 : 3;
    if (rule === dest) return 0;
    if (isLoopbackHost(rule) && isLoopbackHost(dest)) return 1;
    if (isWildcardHost(rule)) return 2;
    if (isWildcardHost(dest)) return 3;
    return -1;
}

/** remote 规则实际传给 ssh.forwardIn / ssh.unforwardIn 的绑定地址（两者必须一致）。 */
function remoteHostToBind(remoteHost) {
    return remoteHost === '*' ? '' : remoteHost;
}

function sanitizeTimeouts(input) {
    const result = {};
    if (!input || typeof input !== 'object') return result;
    for (const key of Object.keys(DEFAULT_PORT_FORWARD_TIMEOUTS)) {
        const value = Number(input[key]);
        if (Number.isFinite(value) && value >= 0) result[key] = Math.trunc(value);
    }
    return result;
}

function createDefaultLog() {
    return (...args) => {
        try {
            console.warn(...args);
        } catch (_) {}
    };
}

function normalizeErrorMessage(err, fallback = '端口转发操作失败') {
    if (err instanceof Error && err.message) return err.message;
    const text = err === undefined || err === null ? '' : String(err);
    return text || fallback;
}

// ============================================================
// 工厂
// ============================================================

/**
 * 创建端口转发管理器。
 *
 * @param {object} deps
 * @param {() => any} deps.getSshClient 返回当前 ssh2 Client（或 null）
 * @param {() => boolean} [deps.getConnectedStatus] 当前是否已连接
 * @param {() => any} [deps.getCurrentConnectionConfig] 返回当前连接配置（含 options.portForwards）
 * @param {(listener: (event: {state: string}) => void) => (() => void) | void} [deps.onConnectionStateChange]
 *        订阅连接状态；返回取消订阅函数
 * @param {(...args: any[]) => void} [deps.log] 日志函数，默认 console.warn；不会打印规则里的认证信息
 * @param {Partial<typeof DEFAULT_PORT_FORWARD_TIMEOUTS>} [deps.timeouts] 可选超时覆盖（测试用）
 */
export function createPortForwardManager(deps = {}) {
    const input = deps && typeof deps === 'object' ? deps : {};
    const getSshClient = typeof input.getSshClient === 'function' ? input.getSshClient : () => null;
    const getConnectedStatus = typeof input.getConnectedStatus === 'function' ? input.getConnectedStatus : null;
    const getCurrentConnectionConfig = typeof input.getCurrentConnectionConfig === 'function'
        ? input.getCurrentConnectionConfig
        : null;
    const onConnectionStateChange = typeof input.onConnectionStateChange === 'function'
        ? input.onConnectionStateChange
        : null;
    const log = typeof input.log === 'function' ? input.log : createDefaultLog();
    const timeouts = { ...DEFAULT_PORT_FORWARD_TIMEOUTS, ...sanitizeTimeouts(input.timeouts) };

    /** @type {Map<string, any>} id -> record（active 或正在 binding 的当前记录） */
    const forwards = new Map();
    /** 已挂过 'tcp connection' 监听的 client，避免重复挂载 */
    const remoteListenerClients = new WeakSet();
    /** 已挂过 'close' 清理钩子的 client */
    const clientCloseHooked = new WeakSet();

    let disposed = false;
    let disposePromise = null;
    let unsubscribeState = null;
    let generatedIdSeq = 0;
    let recordSeq = 0;
    let queue = Promise.resolve();

    // ------------------------------------------------------------
    // 串行队列
    // ------------------------------------------------------------
    function enqueue(task) {
        const run = queue.then(task);
        queue = run.then(() => undefined, () => undefined);
        return run;
    }

    // ------------------------------------------------------------
    // 连接状态辅助
    // ------------------------------------------------------------
    function isConnectedNow() {
        if (!getConnectedStatus) return true;
        try {
            return Boolean(getConnectedStatus());
        } catch (_) {
            return false;
        }
    }

    function acquireClient() {
        if (!isConnectedNow()) {
            return { ok: false, reason: '未连接到服务器，无法启动端口转发' };
        }
        let client = null;
        try {
            client = getSshClient();
        } catch (err) {
            return { ok: false, reason: `获取 SSH 连接失败：${normalizeErrorMessage(err)}` };
        }
        if (!client) {
            return { ok: false, reason: 'SSH 连接尚未就绪，无法启动端口转发' };
        }
        return { ok: true, client };
    }

    // ------------------------------------------------------------
    // 规则校验 / 归一化
    // ------------------------------------------------------------
    function normalizeRule(rawRule, { requireId = false } = {}) {
        if (!rawRule || typeof rawRule !== 'object' || Array.isArray(rawRule)) {
            throw new Error('端口转发规则无效：应为对象');
        }

        let id = rawRule.id === undefined || rawRule.id === null ? '' : String(rawRule.id).trim();
        if (!id) {
            if (requireId) throw new Error('自动启动的端口转发规则缺少 id');
            do {
                generatedIdSeq += 1;
                id = `pf_${Date.now().toString(36)}_${generatedIdSeq}`;
            } while (forwards.has(id));
        }
        if (id.length > FORWARD_ID_MAX_LENGTH) {
            throw new Error(`端口转发规则 id 过长（最多 ${FORWARD_ID_MAX_LENGTH} 个字符）`);
        }

        const rawType = rawRule.type === undefined || rawRule.type === null || rawRule.type === ''
            ? 'local'
            : String(rawRule.type).trim().toLowerCase();
        if (!FORWARD_TYPES.has(rawType)) {
            throw new Error(`端口转发「${id}」的类型无效：${formatValue(rawRule.type)}（仅支持 local / remote / dynamic）`);
        }
        const type = rawType;

        const readHost = (value, field, fallback) => {
            if (value === undefined || value === null) return fallback;
            if (typeof value !== 'string') {
                throw new Error(`端口转发「${id}」的 ${field} 无效：应为字符串`);
            }
            let host = value.trim();
            if (!host) return fallback;
            if (/[\s\u0000-\u001f\u007f]/.test(host)) {
                throw new Error(`端口转发「${id}」的 ${field} 无效：不能包含空白或控制字符`);
            }
            if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
            if (!host) throw new Error(`端口转发「${id}」的 ${field} 无效`);
            return host;
        };

        const readPort = (value, field, { allowZero = false, fallback } = {}) => {
            const rangeText = allowZero ? '0-65535' : '1-65535';
            const hint = allowZero ? '，0 表示由系统分配' : '';
            if (value === undefined || value === null || value === '') {
                if (fallback !== undefined) return fallback;
                throw new Error(`端口转发「${id}」缺少 ${field}（应为 ${rangeText} 的整数）`);
            }
            let port;
            if (typeof value === 'number') {
                port = value;
            } else if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
                port = Number(value.trim());
            } else {
                throw new Error(`端口转发「${id}」的 ${field} 无效：${formatValue(value)}（应为 ${rangeText} 的整数${hint}）`);
            }
            const min = allowZero ? 0 : 1;
            if (!Number.isInteger(port) || port < min || port > 65535) {
                throw new Error(`端口转发「${id}」的 ${field} 无效：${formatValue(value)}（应为 ${rangeText} 的整数${hint}）`);
            }
            return port;
        };

        const localHost = readHost(rawRule.localHost, 'localHost', DEFAULT_PORT_FORWARD_HOST);

        let remoteHost = '';
        if (type !== 'dynamic') {
            remoteHost = readHost(rawRule.remoteHost, 'remoteHost', DEFAULT_PORT_FORWARD_HOST);
            // ssh2 客户端只按“实际回传的 destIP”精确匹配 _forwarding 表；OpenSSH 对
            // localhost 可能回报 127.0.0.1 / ::1。这里统一收敛为 IPv4 loopback，保证可用。
            if (type === 'remote' && remoteHost.toLowerCase() === 'localhost') remoteHost = '127.0.0.1';
        }

        let localPort;
        let remotePort = 0;
        if (type === 'remote') {
            localPort = readPort(rawRule.localPort, 'localPort（本地目标端口）', { allowZero: false });
            remotePort = readPort(rawRule.remotePort, 'remotePort（远端监听端口）', { allowZero: true, fallback: 0 });
        } else if (type === 'local') {
            localPort = readPort(rawRule.localPort, 'localPort（本地监听端口）', { allowZero: true, fallback: 0 });
            remotePort = readPort(rawRule.remotePort, 'remotePort（远端目标端口）', { allowZero: false });
        } else {
            localPort = readPort(rawRule.localPort, 'localPort（本地监听端口）', { allowZero: true, fallback: 0 });
            remotePort = 0;
        }

        // 可选：SOCKS5 用户名/密码认证（仅 dynamic 使用；不出现在公开 forward 中）
        let auth = null;
        if (type === 'dynamic') {
            const username = typeof rawRule.username === 'string' ? rawRule.username : '';
            const password = typeof rawRule.password === 'string' ? rawRule.password : '';
            if (username || password) {
                if (!username) {
                    throw new Error(`端口转发「${id}」启用了 SOCKS5 用户名密码认证，但缺少 username`);
                }
                if (Buffer.byteLength(username, 'utf8') > 255) {
                    throw new Error(`端口转发「${id}」的 SOCKS5 username 超过 255 字节`);
                }
                if (Buffer.byteLength(password, 'utf8') > 255) {
                    throw new Error(`端口转发「${id}」的 SOCKS5 password 超过 255 字节`);
                }
                auth = { username, password };
            }
        }

        return {
            id,
            type,
            localHost,
            localPort,
            remoteHost,
            remotePort,
            autoStart: rawRule.autoStart === true,
            auth,
        };
    }

    // ------------------------------------------------------------
    // 公开快照
    // ------------------------------------------------------------
    function toPublicForward(record) {
        return {
            id: record.id,
            type: record.type,
            localHost: record.localHost,
            localPort: record.localPort,
            remoteHost: record.remoteHost,
            remotePort: record.remotePort,
            autoStart: record.autoStart,
            active: record.active === true && !record.stopping,
            connections: record.connections,
            startedAt: record.startedAt,
        };
    }

    // ------------------------------------------------------------
    // 连接计数与 socket 跟踪
    // ------------------------------------------------------------
    function createConnectionContext(record) {
        record.connections += 1;
        const owned = new Set();
        let finished = false;
        return {
            track(stream) {
                if (!stream || finished || owned.has(stream)) return stream;
                owned.add(stream);
                record.sockets.add(stream);
                if (typeof stream.once === 'function') {
                    stream.once('close', () => {
                        owned.delete(stream);
                        record.sockets.delete(stream);
                    });
                }
                return stream;
            },
            finish() {
                if (finished) return;
                finished = true;
                for (const stream of owned) record.sockets.delete(stream);
                owned.clear();
                record.connections = Math.max(0, record.connections - 1);
            },
            get finished() {
                return finished;
            },
        };
    }

    // ------------------------------------------------------------
    // 双向桥接：优雅结束 + 强制清理 + 计数回收
    // ------------------------------------------------------------
    function bridgeDuplex(record, ctx, a, b, label) {
        let finished = false;
        let graceTimer = null;
        const sideA = { stream: a, peer: b, closed: false };
        const sideB = { stream: b, peer: a, closed: false };

        const cleanup = () => {
            if (finished) return;
            finished = true;
            if (graceTimer) {
                clearTimeout(graceTimer);
                graceTimer = null;
            }
            // 注意：error 监听器保留在两端 stream 上，避免销毁后迟到的 error 变成未处理异常；
            // close 监听器保留也无害（finished 后直接返回），随 stream 一起回收。
            safeDestroy(a);
            safeDestroy(b);
            ctx.finish();
        };

        const onError = (err) => {
            if (finished) return;
            const code = err && err.code;
            if (!record.stopping && code !== 'ECONNRESET' && code !== 'EPIPE') {
                log(`[port-forward] ${label} 连接异常：${normalizeErrorMessage(err)}`);
            }
            cleanup();
        };
        const onAClose = () => handleClose(sideA);
        const onBClose = () => handleClose(sideB);

        // 一端已完全关闭：把另一端待发送的数据刷出（end），随后销毁另一端。
        const handleClose = (side) => {
            side.closed = true;
            if (finished) return;
            const other = side === sideA ? sideB : sideA;
            const peer = side.peer;
            if (other.closed || peer.destroyed || peer.closed) {
                cleanup();
                return;
            }
            if (peer.writableFinished) {
                cleanup();
                return;
            }
            const finishPeer = () => {
                peer.removeListener('finish', finishPeer);
                peer.removeListener('close', finishPeer);
                cleanup();
            };
            peer.once('close', finishPeer);
            peer.once('finish', finishPeer);
            try {
                if (typeof peer.end === 'function') peer.end();
            } catch (_) {
                cleanup();
                return;
            }
            if (!graceTimer) {
                graceTimer = setTimeout(() => {
                    graceTimer = null;
                    cleanup();
                }, timeouts.closeGrace);
                graceTimer.unref?.();
            }
        };

        a.on('error', onError);
        b.on('error', onError);
        a.once('close', onAClose);
        b.once('close', onBClose);
        try {
            a.pipe(b);
            b.pipe(a);
        } catch (err) {
            if (!record.stopping) log(`[port-forward] ${label} 建立数据通道失败：${normalizeErrorMessage(err)}`);
            cleanup();
        }
    }

    // ------------------------------------------------------------
    // 通用异步辅助：带超时，超时后迟到的结果会被销毁/撤销
    // ------------------------------------------------------------
    function openForwardOut(client, srcHost, srcPort, dstHost, dstPort, timeoutMs) {
        return new Promise((resolve, reject) => {
            let settled = false;
            let timer = null;
            const finish = (err, stream) => {
                if (settled) {
                    if (!err && stream) safeDestroy(stream);
                    return;
                }
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                if (err) {
                    reject(err);
                    return;
                }
                if (!stream || typeof stream.on !== 'function' || typeof stream.pipe !== 'function') {
                    safeDestroy(stream);
                    reject(new Error('SSH 未返回可用的转发通道'));
                    return;
                }
                resolve(stream);
            };
            timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                timer = null;
                reject(new Error(`连接 ${formatEndpoint(dstHost, dstPort)} 超时（${timeoutMs}ms 未建立通道）`));
            }, Math.max(1, timeoutMs));
            timer.unref?.();
            try {
                client.forwardOut(srcHost, srcPort, dstHost, dstPort, finish);
            } catch (err) {
                finish(err);
            }
        });
    }

    function requestForwardIn(client, bindHost, bindPort, timeoutMs) {
        return new Promise((resolve, reject) => {
            let settled = false;
            let timer = null;
            const onReply = (err, assignedPort) => {
                if (settled) {
                    // 超时后才收到成功确认：立刻撤销，避免远端残留监听。
                    if (!err) {
                        const realPort = Number(assignedPort);
                        const effectivePort = Number.isInteger(realPort) && realPort > 0 && realPort <= 65535
                            ? realPort
                            : bindPort;
                        cancelRemoteBinding(client, bindHost, effectivePort);
                    }
                    return;
                }
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                if (err) {
                    const text = normalizeErrorMessage(err);
                    const hint = /in use|already|bind|address/i.test(text) ? '（端口可能已被占用，或服务器禁止端口转发）' : '';
                    reject(new Error(`远端监听 ${formatEndpoint(bindHost, bindPort)} 失败：${text}${hint}`));
                    return;
                }
                resolve(assignedPort);
            };
            timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                timer = null;
                reject(new Error(`远端监听 ${formatEndpoint(bindHost, bindPort)} 超时（${timeoutMs}ms 未收到服务器确认）`));
            }, Math.max(1, timeoutMs));
            timer.unref?.();
            try {
                client.forwardIn(bindHost, bindPort, onReply);
            } catch (err) {
                onReply(err);
            }
        });
    }

    function cancelRemoteBinding(client, bindHost, bindPort) {
        if (!client || typeof client.unforwardIn !== 'function') return;
        try {
            client.unforwardIn(bindHost, bindPort, () => {});
        } catch (_) {}
    }

    /** 撤销远端监听：超时/失败一律忽略（不抛出、不阻塞停止流程）。 */
    function unforwardRemote(record) {
        const client = record.client;
        if (!client || typeof client.unforwardIn !== 'function') return Promise.resolve();
        const bindHost = record.remoteBindHost === null || record.remoteBindHost === undefined
            ? remoteHostToBind(record.remoteHost)
            : record.remoteBindHost;
        const bindPort = record.remotePort;
        return new Promise((resolve) => {
            let settled = false;
            let timer = null;
            const done = (err) => {
                if (settled) return;
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                if (err && isConnectedNow()) {
                    log(`[port-forward] 撤销远端监听 ${formatEndpoint(bindHost, bindPort)} 失败（已忽略）：${normalizeErrorMessage(err)}`);
                }
                resolve();
            };
            timer = setTimeout(() => done(null), Math.max(1, timeouts.unforwardIn));
            timer.unref?.();
            try {
                client.unforwardIn(bindHost, bindPort, done);
            } catch (err) {
                done(err);
            }
        });
    }

    function closeServer(server) {
        return new Promise((resolve) => {
            if (!server) {
                resolve();
                return;
            }
            let settled = false;
            let timer = null;
            const done = () => {
                if (settled) return;
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                resolve();
            };
            timer = setTimeout(done, Math.max(1, timeouts.serverClose));
            timer.unref?.();
            try {
                server.close(() => done());
                if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
            } catch (_) {
                done();
            }
        });
    }

    function connectLocal(record) {
        return new Promise((resolve, reject) => {
            let settled = false;
            let timer = null;
            let socket;
            const onConnect = () => {
                if (settled) return;
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                resolve(socket);
            };
            // 保持 error 监听器常驻：超时后连接才失败时不会变成未处理 error。
            const onError = (err) => {
                if (settled) return;
                settled = true;
                if (timer) {
                    clearTimeout(timer);
                    timer = null;
                }
                safeDestroy(socket);
                reject(err);
            };
            timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                timer = null;
                safeDestroy(socket);
                reject(new Error(`连接本地目标 ${formatEndpoint(record.localHost, record.localPort)} 超时（${timeouts.localConnect}ms）`));
            }, Math.max(1, timeouts.localConnect));
            timer.unref?.();
            try {
                // allowHalfOpen: 保留半关闭语义（先 FIN 的一方仍可接收对端剩余数据），
                // 由 bridgeDuplex 统一决定何时 end/销毁两端。
                socket = net.connect({ host: record.localHost, port: record.localPort, allowHalfOpen: true });
            } catch (err) {
                onError(err);
                return;
            }
            socket.once('connect', onConnect);
            socket.on('error', onError);
        });
    }

    function getSourceEndpoint(socket) {
        let host = '127.0.0.1';
        let port = 0;
        try {
            const remoteAddress = socket && socket.remoteAddress;
            if (typeof remoteAddress === 'string' && remoteAddress) {
                host = remoteAddress.startsWith('::ffff:') ? remoteAddress.slice('::ffff:'.length) : remoteAddress;
            }
            if (Number.isInteger(socket && socket.remotePort) && socket.remotePort > 0) port = socket.remotePort;
        } catch (_) {}
        return { host, port };
    }

    // ------------------------------------------------------------
    // 本地监听（local / dynamic 共用）
    // ------------------------------------------------------------
    function listenServer(server, host, port) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const onError = (err) => {
                if (settled) return;
                settled = true;
                server.removeListener('listening', onListening);
                reject(formatListenError(host, port, err));
            };
            const onListening = () => {
                if (settled) return;
                settled = true;
                server.removeListener('error', onError);
                try {
                    resolve(server.address());
                } catch (err) {
                    reject(err);
                }
            };
            server.once('error', onError);
            server.once('listening', onListening);
            try {
                server.listen({ host, port });
            } catch (err) {
                onError(err);
            }
        });
    }

    function formatListenError(host, port, err) {
        const code = err && err.code;
        let reason = normalizeErrorMessage(err);
        if (code === 'EADDRINUSE') reason = '地址已被占用（EADDRINUSE）';
        else if (code === 'EACCES') reason = '没有权限监听该端口（EACCES）';
        else if (code === 'EADDRNOTAVAIL') reason = '监听地址不可用（EADDRNOTAVAIL）';
        else if (code === 'EINVAL') reason = '监听地址无效（EINVAL）';
        return new Error(`无法监听本地地址 ${formatEndpoint(host, port)}：${reason}`);
    }

    function createLocalServer(record, onConnection) {
        // allowHalfOpen: 客户端先发 FIN 时仍可把目标响应写回；关闭时机由 bridgeDuplex 控制。
        const server = net.createServer({ allowHalfOpen: true }, (socket) => {
            if (!record.active || record.stopping || disposed) {
                safeDestroy(socket);
                return;
            }
            try {
                onConnection(socket);
            } catch (err) {
                if (!record.stopping) log(`[port-forward] ${record.id} 处理本地连接异常：${normalizeErrorMessage(err)}`);
                safeDestroy(socket);
            }
        });
        record.server = server;
        return server;
    }

    async function bindLocalListener(record, onConnection) {
        const server = createLocalServer(record, onConnection);
        const address = await listenServer(server, record.localHost, record.localPort);
        if (address && typeof address === 'object') {
            if (address.address) record.localHost = address.address;
            if (Number.isInteger(address.port)) record.localPort = address.port;
        }
        // 启动后的监听异常只记录，不崩溃；进程退出/停用时由 cleanup 关闭。
        server.on('error', (err) => {
            if (!record.stopping) log(`[port-forward] ${record.id} 本地监听异常：${normalizeErrorMessage(err)}`);
        });
        return server;
    }

    // ------------------------------------------------------------
    // local：本机监听 -> ssh.forwardOut(remoteHost, remotePort)
    // ------------------------------------------------------------
    async function bindLocal(record) {
        const client = record.client;
        await bindLocalListener(record, (socket) => handleLocalConnection(record, client, socket));
    }

    function handleLocalConnection(record, client, socket) {
        const ctx = createConnectionContext(record);
        ctx.track(socket);
        let handedOff = false;
        let aborted = false;

        // forwardOut 完成前先兜住 error，避免客户端重置时出现未处理 error。
        socket.on('error', () => {});
        socket.once('close', () => {
            if (!handedOff) {
                aborted = true;
                ctx.finish();
            }
        });

        const source = getSourceEndpoint(socket);
        void openForwardOut(client, source.host, source.port, record.remoteHost, record.remotePort, timeouts.forwardOut)
            .then((stream) => {
                if (aborted || ctx.finished || record.stopping || !record.active || socket.destroyed) {
                    safeDestroy(stream);
                    ctx.finish();
                    return;
                }
                handedOff = true;
                ctx.track(stream);
                bridgeDuplex(record, ctx, socket, stream, `local:${record.id}`);
            })
            .catch((err) => {
                if (!record.stopping && !aborted) {
                    log(`[port-forward] ${record.id} 转发到 ${formatEndpoint(record.remoteHost, record.remotePort)} 失败：${normalizeErrorMessage(err)}`);
                }
                safeDestroy(socket);
                ctx.finish();
            });
    }

    // ------------------------------------------------------------
    // remote：ssh.forwardIn + 'tcp connection' 路由 -> 本机目标
    // ------------------------------------------------------------
    function ensureClientCloseHook(client) {
        if (!client || typeof client.on !== 'function') return;
        if (clientCloseHooked.has(client)) return;
        clientCloseHooked.add(client);
        if (typeof client.once !== 'function') return;
        client.once('close', () => {
            if (disposed) return;
            enqueue(() => stopAllForClientUnlocked(client)).catch((err) => {
                log(`[port-forward] SSH 连接关闭后清理转发失败：${normalizeErrorMessage(err)}`);
            });
        });
    }

    function ensureRemoteListener(client) {
        if (!client || typeof client.on !== 'function') {
            throw new Error('当前 SSH 客户端不支持远端端口转发（缺少事件接口）');
        }
        if (!remoteListenerClients.has(client)) {
            remoteListenerClients.add(client);
            client.on('tcp connection', (info, accept, reject) => {
                try {
                    handleRemoteConnection(client, info, accept, reject);
                } catch (err) {
                    log(`[port-forward] 处理远端转发连接异常：${normalizeErrorMessage(err)}`);
                    if (typeof reject === 'function') {
                        try { reject(); } catch (_) {}
                    }
                }
            });
        }
        ensureClientCloseHook(client);
    }

    function checkRemotePortConflict(rule) {
        if (rule.remotePort === 0) return;
        for (const existing of forwards.values()) {
            if (existing === rule || existing.type !== 'remote') continue;
            if (existing.remotePort !== rule.remotePort) continue;
            if (!hostsOverlap(existing.remoteHost, rule.remoteHost)) continue;
            throw new Error(
                `远端监听 ${formatEndpoint(rule.remoteHost, rule.remotePort)} 已被转发规则「${existing.id}」占用`
                + `（${formatEndpoint(existing.remoteHost, existing.remotePort)}），请更换端口/地址或先停止该规则`,
            );
        }
    }

    async function bindRemote(record) {
        const client = record.client;
        ensureRemoteListener(client);
        const bindHost = remoteHostToBind(record.remoteHost);
        record.remoteBindHost = bindHost;

        const assigned = await requestForwardIn(client, bindHost, record.remotePort, timeouts.forwardIn);
        record.remoteBound = true;

        const assignedPort = Number(assigned);
        if (Number.isInteger(assignedPort) && assignedPort >= 1 && assignedPort <= 65535) {
            record.remotePort = assignedPort;
        } else if (record.remotePort === 0) {
            throw new Error(`远端监听 ${formatEndpoint(bindHost, 0)} 已建立，但服务器未返回有效的分配端口`);
        }
        if (record.remoteHost === '*') record.remoteBindHost = '';
    }

    function findRemoteRecord(client, destPort, destIP) {
        if (!Number.isInteger(destPort) || destPort < 1 || destPort > 65535) {
            return { record: null, candidates: 0 };
        }
        const candidates = [];
        for (const record of forwards.values()) {
            if (record.type !== 'remote') continue;
            if (record.client !== client) continue;
            if (record.stopping) continue;
            if (!record.active && !record.binding) continue;
            candidates.push(record);
        }
        if (!candidates.length) return { record: null, candidates: 0 };

        // 正常按 destPort 匹配。特殊兜底：remotePort=0 的规则在 forwardIn 回调返回后、
        // 本模块微任务更新 record.remotePort 之前，服务器可能已经把同一批次的
        // forwarded-tcpip 事件送进 ssh2（ssh2 在回调里已登记真实端口）。此时
        // 串行队列保证至多只有一条 binding 且 remotePort 仍为 0 的规则，按它路由即可。
        const portCandidates = candidates.filter((record) => record.remotePort === destPort);
        let pool = portCandidates;
        if (!pool.length) {
            pool = candidates.filter((record) => record.binding && record.remotePort === 0);
        }
        // 端口完全没有对应规则（且没有待分配的 binding 规则）时静默拒绝，避免日志刷屏。
        if (!pool.length) return { record: null, candidates: portCandidates.length };

        const scored = [];
        for (const record of pool) {
            const rank = hostMatchRank(record.remoteHost, destIP);
            if (rank >= 0) scored.push({ record, rank });
        }
        if (!scored.length) return { record: null, candidates: pool.length };
        scored.sort((a, b) => (a.rank - b.rank) || (a.record.seq - b.record.seq));
        const best = scored[0];
        // 服务器回报通配地址，而同一端口存在多条具体监听地址的规则：无法可靠判定。
        if (best.rank === 3 && scored.filter((item) => item.rank === 3).length > 1) {
            return { record: null, candidates: pool.length, ambiguous: true };
        }
        return { record: best.record, candidates: pool.length };
    }

    function handleRemoteConnection(client, info, accept, reject) {
        const safeReject = () => {
            if (typeof reject !== 'function') return;
            try { reject(); } catch (_) {}
        };
        if (disposed) {
            safeReject();
            return;
        }
        const destPort = Number(info && info.destPort);
        const destIP = typeof (info && info.destIP) === 'string' ? info.destIP.trim() : '';
        const destLabel = formatEndpoint(destIP || '?', Number.isFinite(destPort) ? destPort : '?');

        const match = findRemoteRecord(client, destPort, destIP);
        if (!match.record) {
            if (match.ambiguous) {
                log(`[port-forward] 远端入站连接 ${destLabel} 无法确定匹配规则（同端口存在多个监听地址），已拒绝`);
            } else if (match.candidates > 0) {
                log(`[port-forward] 拒绝未匹配的远端入站连接：${destLabel}`);
            }
            safeReject();
            return;
        }
        const record = match.record;
        if (record.stopping || record.client !== client || (!record.active && !record.binding)) {
            safeReject();
            return;
        }
        if (typeof accept !== 'function') {
            log(`[port-forward] 远端入站连接 ${destLabel} 缺少 accept 回调，无法处理`);
            safeReject();
            return;
        }
        let channel;
        try {
            channel = accept();
        } catch (err) {
            log(`[port-forward] 接受远端入站连接 ${destLabel} 失败：${normalizeErrorMessage(err)}`);
            return;
        }
        if (!channel || typeof channel.on !== 'function') {
            log(`[port-forward] 远端入站连接 ${destLabel} 未返回可用通道`);
            return;
        }
        handleRemoteChannel(record, channel, destLabel);
    }

    function handleRemoteChannel(record, channel, remoteLabel) {
        const ctx = createConnectionContext(record);
        ctx.track(channel);
        let handedOff = false;
        let aborted = false;
        channel.on('error', () => {});
        channel.once('close', () => {
            if (!handedOff) {
                aborted = true;
                ctx.finish();
            }
        });

        void (async () => {
            let socket;
            try {
                socket = await connectLocal(record);
            } catch (err) {
                if (!record.stopping && !aborted) {
                    log(`[port-forward] ${record.id} 无法连接本地目标 ${formatEndpoint(record.localHost, record.localPort)}：${normalizeErrorMessage(err)}`);
                }
                safeDestroy(channel);
                ctx.finish();
                return;
            }
            if (aborted || ctx.finished || channel.destroyed || record.stopping || !record.active) {
                safeDestroy(socket);
                safeDestroy(channel);
                ctx.finish();
                return;
            }
            handedOff = true;
            ctx.track(socket);
            bridgeDuplex(record, ctx, channel, socket, `remote:${record.id}(${remoteLabel})`);
        })().catch((err) => {
            if (!record.stopping) log(`[port-forward] ${record.id} 处理远端连接异常：${normalizeErrorMessage(err)}`);
            safeDestroy(channel);
            ctx.finish();
        });
    }

    // ------------------------------------------------------------
    // dynamic：本地 SOCKS5 代理 -> ssh.forwardOut
    // ------------------------------------------------------------
    async function bindDynamic(record) {
        const client = record.client;
        await bindLocalListener(record, (socket) => handleDynamicConnection(record, client, socket));
    }

    function handleDynamicConnection(record, client, socket) {
        const ctx = createConnectionContext(record);
        ctx.track(socket);
        let handedOff = false;
        let aborted = false;

        // SOCKS5 协商期间兜住 error；握手辅助会自行挂 error 监听读取错误。
        socket.on('error', () => {});
        socket.once('close', () => {
            if (!handedOff) {
                aborted = true;
                ctx.finish();
            }
        });

        const source = getSourceEndpoint(socket);
        void (async () => {
            let stream;
            try {
                const result = await handleSocks5Connect(socket, {
                    auth: record.auth,
                    timeoutMs: timeouts.socksHandshake,
                    connect: ({ host, port }) => openForwardOut(
                        client,
                        source.host,
                        source.port,
                        host,
                        port,
                        timeouts.forwardOut,
                    ),
                });
                stream = result.stream;
            } catch (err) {
                if (!record.stopping && !aborted && !socket.destroyed) {
                    log(`[port-forward] ${record.id} SOCKS5 连接失败：${normalizeErrorMessage(err)}`);
                }
                safeDestroy(socket);
                ctx.finish();
                return;
            }
            if (aborted || ctx.finished || record.stopping || !record.active || socket.destroyed) {
                safeDestroy(stream);
                safeDestroy(socket);
                ctx.finish();
                return;
            }
            handedOff = true;
            ctx.track(stream);
            bridgeDuplex(record, ctx, socket, stream, `dynamic:${record.id}`);
        })().catch((err) => {
            if (!record.stopping) log(`[port-forward] ${record.id} 处理 SOCKS5 连接异常：${normalizeErrorMessage(err)}`);
            safeDestroy(socket);
            ctx.finish();
        });
    }

    // ------------------------------------------------------------
    // 启动 / 停止
    // ------------------------------------------------------------
    async function startForwardUnlocked(rawRule, { auto = false } = {}) {
        if (disposed) {
            if (auto) return null;
            throw new Error('端口转发管理器已释放，无法启动新的转发');
        }

        let rule;
        try {
            rule = normalizeRule(rawRule, { requireId: auto });
        } catch (err) {
            if (auto) {
                log(`[port-forward] 自动启动跳过无效规则：${normalizeErrorMessage(err)}`);
                return null;
            }
            throw err;
        }

        if (forwards.has(rule.id)) {
            const message = `端口转发「${rule.id}」已在运行中，请先停止后再启动`;
            if (auto) {
                log(`[port-forward] 跳过自动启动：${message}`);
                return null;
            }
            throw new Error(message);
        }

        const acquired = acquireClient();
        if (!acquired.ok) {
            if (auto) {
                log(`[port-forward] 自动启动转发「${rule.id}」失败：${acquired.reason}`);
                return null;
            }
            throw new Error(acquired.reason);
        }
        const client = acquired.client;

        if (rule.type === 'local' || rule.type === 'dynamic') {
            if (typeof client.forwardOut !== 'function') {
                const message = `当前 SSH 客户端不支持 ${rule.type} 端口转发（缺少 forwardOut）`;
                if (auto) {
                    log(`[port-forward] 自动启动转发「${rule.id}」失败：${message}`);
                    return null;
                }
                throw new Error(message);
            }
        } else if (typeof client.forwardIn !== 'function' || typeof client.unforwardIn !== 'function') {
            const message = '当前 SSH 客户端不支持远端端口转发（缺少 forwardIn / unforwardIn）';
            if (auto) {
                log(`[port-forward] 自动启动转发「${rule.id}」失败：${message}`);
                return null;
            }
            throw new Error(message);
        }

        try {
            if (rule.type === 'remote') checkRemotePortConflict(rule);
        } catch (err) {
            if (auto) {
                log(`[port-forward] 自动启动转发「${rule.id}」失败：${normalizeErrorMessage(err)}`);
                return null;
            }
            throw err;
        }

        ensureClientCloseHook(client);

        recordSeq += 1;
        const record = {
            id: rule.id,
            type: rule.type,
            localHost: rule.localHost,
            localPort: rule.localPort,
            remoteHost: rule.remoteHost,
            remotePort: rule.remotePort,
            autoStart: rule.autoStart,
            auth: rule.auth,
            client,
            seq: recordSeq,
            active: false,
            binding: true,
            stopping: false,
            connections: 0,
            startedAt: 0,
            sockets: new Set(),
            server: null,
            remoteBindHost: null,
            remoteBound: false,
            stopPromise: null,
        };
        // 先入表：远端入站连接可能在 forwardIn 确认回调后的微任务执行前到达，
        // 路由时需要能看到 binding 状态的记录；listForwards 只暴露 active。
        forwards.set(record.id, record);

        try {
            if (record.type === 'local') await bindLocal(record);
            else if (record.type === 'dynamic') await bindDynamic(record);
            else await bindRemote(record);

            if (disposed) throw new Error('端口转发管理器已释放，转发已取消');
            if (record.stopping) throw new Error('端口转发在启动过程中被取消');

            record.binding = false;
            record.active = true;
            record.startedAt = Date.now();
            return toPublicForward(record);
        } catch (err) {
            if (forwards.get(record.id) === record) forwards.delete(record.id);
            await cleanupRecord(record).catch(() => {});
            if (auto) {
                log(`[port-forward] 自动启动转发「${record.id}」失败：${normalizeErrorMessage(err)}`);
                return null;
            }
            throw err instanceof Error ? err : new Error(normalizeErrorMessage(err));
        }
    }

    async function cleanupRecord(record) {
        record.stopping = true;
        record.binding = false;
        record.active = false;
        const tasks = [];

        const sockets = [...record.sockets];
        record.sockets.clear();
        for (const stream of sockets) safeDestroy(stream);

        if (record.server) {
            const server = record.server;
            record.server = null;
            tasks.push(closeServer(server));
        }
        if (record.type === 'remote' && record.remoteBound) {
            record.remoteBound = false;
            tasks.push(unforwardRemote(record));
        }
        if (tasks.length) {
            try {
                await Promise.allSettled(tasks);
            } catch (_) {}
        }
        record.connections = 0;
    }

    /**
     * 把记录从活动表移除并开始清理；返回幂等的清理 Promise。
     * 必须在串行队列内调用（除非是从 cleanupRecord/rollback 内部）。
     */
    function detachAndCleanup(record) {
        if (forwards.get(record.id) === record) forwards.delete(record.id);
        if (!record.stopPromise) {
            record.stopPromise = cleanupRecord(record).catch((err) => {
                log(`[port-forward] 清理转发「${record.id}」异常：${normalizeErrorMessage(err)}`);
            });
        }
        return record.stopPromise;
    }

    async function stopForwardUnlocked(id) {
        const key = id === undefined || id === null ? '' : String(id).trim();
        if (!key) return false;
        const record = forwards.get(key);
        if (!record) return false;
        const task = detachAndCleanup(record);
        await task;
        return true;
    }

    async function stopAllForClientUnlocked(client) {
        const records = [];
        for (const record of forwards.values()) {
            if (record.client === client) records.push(record);
        }
        if (!records.length) return;
        await Promise.all(records.map((record) => detachAndCleanup(record)));
    }

    async function stopAllUnlocked() {
        const records = [...forwards.values()];
        if (!records.length) return;
        await Promise.all(records.map((record) => detachAndCleanup(record)));
    }

    async function autoStartUnlocked() {
        if (disposed) return;
        if (!isConnectedNow()) return;
        if (!getCurrentConnectionConfig) return;

        let config;
        try {
            config = getCurrentConnectionConfig();
        } catch (err) {
            log(`[port-forward] 读取当前连接配置失败，跳过自动启动：${normalizeErrorMessage(err)}`);
            return;
        }
        const rules = config && config.options && Array.isArray(config.options.portForwards)
            ? config.options.portForwards
            : [];
        for (const rawRule of rules) {
            if (!rawRule || typeof rawRule !== 'object') continue;
            if (rawRule.autoStart !== true) continue;
            try {
                // 串行启动：某一规则失败只记录日志，不影响其余规则。
                await startForwardUnlocked(rawRule, { auto: true });
            } catch (err) {
                const ruleId = rawRule.id === undefined || rawRule.id === null ? '?' : String(rawRule.id);
                log(`[port-forward] 自动启动转发「${ruleId}」失败：${normalizeErrorMessage(err)}`);
            }
        }
    }

    // ------------------------------------------------------------
    // 公开方法
    // ------------------------------------------------------------
    function startForward(rule) {
        return enqueue(() => startForwardUnlocked(rule, { auto: false }));
    }

    function stopForward(id) {
        return enqueue(() => stopForwardUnlocked(id));
    }

    function stopAllForwards() {
        return enqueue(() => stopAllUnlocked());
    }

    function listForwards() {
        const result = [];
        for (const record of forwards.values()) {
            if (record.active && !record.stopping) result.push(toPublicForward(record));
        }
        return result;
    }

    function dispose() {
        if (disposePromise) return disposePromise;
        disposed = true;
        if (unsubscribeState) {
            const unsubscribe = unsubscribeState;
            unsubscribeState = null;
            try {
                unsubscribe();
            } catch (_) {}
        }
        disposePromise = enqueue(() => stopAllUnlocked());
        return disposePromise;
    }

    // ------------------------------------------------------------
    // 订阅连接状态（disconnected -> 清理；connected -> 自动启动）
    // ------------------------------------------------------------
    if (onConnectionStateChange) {
        try {
            const maybeUnsubscribe = onConnectionStateChange((event) => {
                try {
                    if (disposed) return;
                    const state = typeof event === 'string' ? event : (event && event.state);
                    if (state === 'disconnected') {
                        enqueue(() => stopAllUnlocked()).catch((err) => {
                            log(`[port-forward] 连接断开后清理转发失败：${normalizeErrorMessage(err)}`);
                        });
                    } else if (state === 'connected') {
                        enqueue(() => autoStartUnlocked()).catch((err) => {
                            log(`[port-forward] 自动启动转发失败：${normalizeErrorMessage(err)}`);
                        });
                    }
                } catch (err) {
                    log(`[port-forward] 处理连接状态事件异常：${normalizeErrorMessage(err)}`);
                }
            });
            if (typeof maybeUnsubscribe === 'function') {
                unsubscribeState = maybeUnsubscribe;
            } else if (maybeUnsubscribe && typeof maybeUnsubscribe.unsubscribe === 'function') {
                unsubscribeState = () => maybeUnsubscribe.unsubscribe();
            }
        } catch (err) {
            log(`[port-forward] 订阅连接状态失败，自动启动/清理不可用：${normalizeErrorMessage(err)}`);
        }
    }

    return {
        startForward,
        stopForward,
        stopAllForwards,
        listForwards,
        dispose,
    };
}

export default createPortForwardManager;
