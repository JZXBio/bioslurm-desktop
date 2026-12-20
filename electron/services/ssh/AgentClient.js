// electron/services/ssh/AgentClient.js
//
// BioSlurm 远端 agent 的本地客户端
// - 通过已建立的 ssh2 连接开一条 direct-tcpip 转发到 agent 端口
// - 用帧协议收发消息
// - 提供请求-响应 API 和事件订阅
// - v1.3：新增 onReadyChange 回调，隧道断开时通知外部
// - v1.4：exec 支持 stdin（解决 E2BIG）
// - v1.5：ptyOpen / ptyResize 支持 cols/rows，并打印日志

import net from 'net';

// ============================================================
// 帧协议
// ============================================================
function encodeFrame(obj) {
    const body = Buffer.from(JSON.stringify(obj), 'utf8');
    const header = Buffer.alloc(4);
    header.writeUInt32BE(body.length, 0);
    return Buffer.concat([header, body]);
}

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
            if (len > this.maxFrameSize) {
                throw new Error(`帧过大: ${len}`);
            }
            if (this.buffer.length < 4 + len) break;
            const body = this.buffer.slice(4, 4 + len);
            this.buffer = this.buffer.slice(4 + len);
            try {
                messages.push(JSON.parse(body.toString('utf8')));
            } catch (e) {
                console.error('[AgentClient] 解析 JSON 失败:', e.message);
            }
        }
        return messages;
    }
}

// ============================================================
// 客户端
// ============================================================
class AgentClient {
    constructor() {
        this.stream = null;
        this.parser = new FrameParser();
        this.pending = new Map();
        this.reqSeq = 0;
        this.listeners = new Map();
        this.ready = false;
        this.agentInfo = null;

        this._readyListeners = new Set();
    }

    onReadyChange(fn) {
        this._readyListeners.add(fn);
        return () => this._readyListeners.delete(fn);
    }

    _emitReady(isReady, reason) {
        for (const fn of this._readyListeners) {
            try { fn(isReady, reason); } catch (e) {
                console.error('[AgentClient] ready 监听器抛错:', e.message);
            }
        }
    }

    // attach(stream, { token, clientId, version })
    // - 带 token：先 hello 认证，成功后才 ready
    // - 不带 token：兼容旧 agent，attach 即 ready
    async attach(stream, opts = {}) {
        if (this.stream) {
            console.warn('[AgentClient] 已有 stream，先 detach');
            this.detach();
        }

        this.stream = stream;
        this.parser = new FrameParser();

        stream.on('data', (chunk) => {
            let messages;
            try {
                messages = this.parser.push(chunk);
            } catch (e) {
                console.error('[AgentClient] 帧解析失败:', e.message);
                return;
            }
            for (const msg of messages) {
                this._onMessage(msg);
            }
        });

        stream.on('error', (e) => {
            console.error('[AgentClient] stream 错误:', e.message);
            const wasReady = this.ready;
            this._failAllPending('stream error: ' + e.message);
            this.ready = false;
            if (wasReady) this._emitReady(false, 'stream error');
        });

        stream.on('close', () => {
            console.log('[AgentClient] stream 关闭');
            const wasReady = this.ready;
            this._failAllPending('stream closed');
            this.ready = false;
            if (wasReady) this._emitReady(false, 'stream closed');
        });

        if (!opts.token) {
            this.ready = true;
            console.log('[AgentClient] 已 attach 到 agent stream（未认证模式）');
            this._emitReady(true, 'attached');
            return null;
        }

        try {
            const info = await this._requestRaw('hello', {
                token: opts.token,
                clientId: opts.clientId || '',
                version: opts.version || '',
            }, opts.timeoutMs || 10000);

            this.ready = true;
            this.agentInfo = info || null;
            console.log(
                `[AgentClient] 认证成功: agent v${info?.version || '?'} ` +
                `instance=${info?.instance || '?'} ` +
                `pty=${info?.ptyAvailable ? 'ok' : 'no'}`
            );
            this._emitReady(true, 'authenticated');
            return info;
        } catch (e) {
            console.error('[AgentClient] 认证失败:', e.message);
            this.ready = false;
            this.detach();
            throw e;
        }
    }

    detach() {
        const wasReady = this.ready;
        if (this.stream) {
            try { this.stream.end(); } catch (_) {}
            this.stream = null;
        }
        this.ready = false;
        this.agentInfo = null;
        this._failAllPending('detached');
        if (wasReady) this._emitReady(false, 'detached');
    }

    isReady() {
        return this.ready && this.stream;
    }

    _onMessage(msg) {
        if (msg.id && this.pending.has(msg.id)) {
            const entry = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (entry.timer) clearTimeout(entry.timer);
            if (msg.ok) {
                entry.resolve(msg.data);
            } else {
                entry.reject(new Error(msg.error || '未知错误'));
            }
            return;
        }

        if (msg.type) {
            const set = this.listeners.get(msg.type);
            if (set) {
                for (const fn of set) {
                    try { fn(msg.params || {}); } catch (e) {
                        console.error(`[AgentClient] 监听器 ${msg.type} 抛错:`, e.message);
                    }
                }
            }
            return;
        }

        // 断开/重置后，已被清理的请求可能还会收到迟到的响应；忽略即可。
        if (msg.id && ('ok' in msg || 'error' in msg)) {
            return;
        }

        console.warn('[AgentClient] 收到未知消息:', msg);
    }

    _failAllPending(reason) {
        for (const [id, entry] of this.pending) {
            if (entry.timer) clearTimeout(entry.timer);
            entry.reject(new Error(reason));
        }
        this.pending.clear();
    }

    request(type, params = {}, timeoutMs = 60000) {
        if (!this.ready || !this.stream) {
            return Promise.reject(new Error('终端服务未就绪'));
        }
        return this._requestRaw(type, params, timeoutMs);
    }

    // 不做 ready 检查，只要求 stream 存在（hello 握手用）
    _requestRaw(type, params = {}, timeoutMs = 60000) {
        if (!this.stream) {
            return Promise.reject(new Error('终端服务无连接'));
        }

        return new Promise((resolve, reject) => {
            const id = `req-${++this.reqSeq}-${Date.now()}`;
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`请求超时: ${type}`));
            }, timeoutMs);

            this.pending.set(id, { resolve, reject, timer });

            try {
                this.stream.write(encodeFrame({ id, type, params }));
            } catch (e) {
                this.pending.delete(id);
                clearTimeout(timer);
                reject(e);
            }
        });
    }

    on(type, fn) {
        if (!this.listeners.has(type)) {
            this.listeners.set(type, new Set());
        }
        this.listeners.get(type).add(fn);
        return () => this.off(type, fn);
    }

    off(type, fn) {
        const set = this.listeners.get(type);
        if (set) set.delete(fn);
    }

    // ---------------- 常用快捷方法 ----------------
    ping() {
        return this.request('ping', {}, 5000);
    }

    userinfo() {
        return this.request('userinfo', {}, 30000);
    }

    sysinfo() {
        return this.request('sysinfo', {}, 30000);
    }

    exec(command, opts = {}) {
        return this.request('exec', {
            command,
            timeout: opts.timeout || 30000,
            cwd: opts.cwd,
            stdin: opts.stdin || undefined,
        }, (opts.timeout || 30000) + 5000);
    }

    // 文件 RPC：timeoutMs 可选，便于大文件 / 大目录降级读取时放宽超时
    fsStat(path, timeoutMs = 60000) { return this.request('fs.stat', { path }, timeoutMs); }
    fsLstat(path, timeoutMs = 60000) { return this.request('fs.lstat', { path }, timeoutMs); }
    fsReadFile(path, encoding = 'utf8') { return this.request('fs.readFile', { path, encoding }); }
    fsReadFileBase64(path, timeoutMs = 60000) { return this.request('fs.readFileBase64', { path }, timeoutMs); }
    fsWriteFile(path, content, encoding = 'utf8') { return this.request('fs.writeFile', { path, content, encoding }); }
    fsWriteFileBase64(path, base64) { return this.request('fs.writeFileBase64', { path, base64 }); }
    fsReaddir(path, timeoutMs = 60000, options = {}) {
        const params = { path };
        if (options?.basic) params.basic = true;
        return this.request('fs.readdir', params, timeoutMs);
    }
    fsMkdir(path, recursive = false) { return this.request('fs.mkdir', { path, recursive }); }
    fsRm(path, recursive = false, force = false) { return this.request('fs.rm', { path, recursive, force }); }
    fsRename(oldPath, newPath) { return this.request('fs.rename', { oldPath, newPath }); }
    fsCopyFile(src, dest) { return this.request('fs.copyFile', { src, dest }); }
    fsChmod(path, mode) { return this.request('fs.chmod', { path, mode }); }
    fsReadlink(path) { return this.request('fs.readlink', { path }); }
    fsRealpath(path) { return this.request('fs.realpath', { path }); }
    fsExists(path) { return this.request('fs.exists', { path }); }

    // ---------------- PTY ----------------
    // 🔥 v1.5：打印 cols/rows，方便排查
    ptyOpen(opts = {}) {
        const cols = opts.cols || 120;
        const rows = opts.rows || 30;

        console.log(
            `📟 [AgentClient.ptyOpen] 请求: cols=${cols} rows=${rows} ` +
            `cwd=${opts.cwd || '(默认)'} shell=${opts.shell || '(默认)'}`
        );

        return this.request('pty.open', {
            cols,
            rows,
            cwd: opts.cwd,
            shell: opts.shell,
            args: opts.args,
            env: opts.env,
        }, 10000);
    }

    ptyWrite(ptyId, data) {
        return this.request('pty.write', { ptyId, data }, 5000);
    }

    // 🔥 v1.5：打印 cols/rows
    ptyResize(ptyId, cols, rows) {
        const safeCols = (typeof cols === 'number' && cols > 0) ? cols : 120;
        const safeRows = (typeof rows === 'number' && rows > 0) ? rows : 30;

        console.log(
            `📐 [AgentClient.ptyResize] 请求: ptyId=${ptyId} cols=${safeCols} rows=${safeRows}`
        );

        return this.request('pty.resize', {
            ptyId,
            cols: safeCols,
            rows: safeRows,
        }, 5000);
    }

    ptyClose(ptyId) {
        return this.request('pty.close', { ptyId }, 5000).catch(() => {});
    }

    onPtyOutput(fn) {
        return this.on('pty.output', fn);
    }

    onPtyExit(fn) {
        return this.on('pty.exit', fn);
    }

    shutdown() {
        return this.request('shutdown', {}, 5000).catch(() => {});
    }
}

// 单例
let instance = null;

export function getAgentClient() {
    if (!instance) {
        instance = new AgentClient();
    }
    return instance;
}

export function resetAgentClient() {
    if (instance) {
        instance.detach();
        instance = null;
    }
}

export { AgentClient };
export default getAgentClient;
