// electron/services/ssh/connection/execTransfer.js
//
// SFTP 无关的文件传输辅助（纯 Node 模块，不依赖 Electron）。
//
// 设计目标：
// - 当远端没有 sftp-server / SFTP 建链失败 / SFTP 通道异常时，仍能通过
//   已有的 SSH exec 通道上传、下载文件（Agent 引导与文件传输回退共用）。
// - 上传默认走 `base64 -d > tmp`（ASCII 安全），若远端 base64 缺失/不支持
//   自动改用 `cat > tmp` 直写（exec 通道的 stdin/stdout 是 8-bit 安全的）。
// - 写入一律先落到目标同目录的随机临时文件，校验大小后再 `mv -f` 原子替换，
//   不会让调用方看到半个文件；失败/取消/超时都会尽力清理临时文件。
// - 内存有界：上传按固定大小分片写 stdin（受背压控制），下载按流写本地文件
//   （Buffer 模式有 maxBytes 上限）。
// - 通过 `sshClient`（实现 `exec(command, cb)`，即 ssh2 Client）或自定义
//   `exec` 函数注入通道，方便单元测试与真实 ssh2 Server 集成测试。
//
// 日志只输出字节数/路径/阶段，不打印文件内容或任何密钥。

import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export const DEFAULT_CHUNK_SIZE = 48 * 1024; // 48 KiB，3 的整数倍（base64 分片要求）
export const DEFAULT_IDLE_TIMEOUT_MS = 60 * 1000;
export const DEFAULT_OPEN_TIMEOUT_MS = 30 * 1000;
export const DEFAULT_CLOSE_GRACE_MS = 10 * 1000;
export const DEFAULT_CONTROL_TIMEOUT_MS = 60 * 1000;
export const DEFAULT_CLEANUP_TIMEOUT_MS = 10 * 1000;
export const DEFAULT_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

const STDERR_LIMIT = 16 * 1024;
const CONTROL_MAX_OUTPUT = 1024 * 1024;
const ABORT_MESSAGES = new Set(['CANCELLED', 'FILE_PAUSED', 'PAUSED']);

// ============================================================
// 错误类型
// ============================================================
export class ExecTransferError extends Error {
    constructor(message, {
        code = 'EXEC_TRANSFER_FAILED',
        stage = '',
        exitCode,
        signal,
        stderr,
        missingTool,
        cause,
    } = {}) {
        super(message);
        this.name = 'ExecTransferError';
        this.code = code;
        if (stage) this.stage = stage;
        if (exitCode !== undefined) this.exitCode = exitCode;
        if (signal !== undefined) this.signal = signal;
        if (stderr !== undefined) this.stderr = stderr;
        if (missingTool) this.missingTool = missingTool;
        if (cause) this.cause = cause;
    }
}

export function isAbortError(err) {
    if (!err) return false;
    const message = String(err.message || err);
    if (ABORT_MESSAGES.has(message)) return true;
    if (ABORT_MESSAGES.has(err.code)) return true;
    return false;
}

// 连接变化/断开类错误：不应再尝试回退或重试，直接向上传播。
export function isAbortLikeError(err) {
    if (!err) return false;
    if (isAbortError(err)) return true;
    const message = String(err.message || err);
    return /连接已变化|SSH 未连接|未连接到服务器|连接已断开|连接已关闭/.test(message);
}

function makeAbortError(message) {
    const err = new Error(message);
    err.code = message;
    return err;
}

function abortReasonToError(reason) {
    if (reason === undefined || reason === null || reason === false) return makeAbortError('CANCELLED');
    if (reason === true) return makeAbortError('CANCELLED');
    if (reason instanceof Error) {
        if (reason.name === 'AbortError' && !ABORT_MESSAGES.has(reason.message)) return makeAbortError('CANCELLED');
        if (ABORT_MESSAGES.has(reason.message)) return reason;
        if (!reason.code) {
            try { reason.code = reason.message || 'CANCELLED'; } catch (_) { /* ignore */ }
        }
        return reason;
    }
    const text = String(reason);
    return makeAbortError(text || 'CANCELLED');
}

function makeTimeoutError(message, timeoutMs, idle = false) {
    const err = new Error(message);
    err.code = 'EXEC_TRANSFER_TIMEOUT';
    err.timeoutMs = timeoutMs;
    err.idle = idle;
    return err;
}

function normalizeExitCode(code, signal) {
    if (code === undefined || code === null) return signal ? 1 : 0;
    return code;
}

function normalizeTimeout(value, fallback) {
    const n = Number(value);
    if (Number.isFinite(n) && n >= 0) return n;
    return fallback;
}

// ============================================================
// Shell 转义 / 路径 / 传输参数
// ============================================================
export function quoteShellArg(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

export function remoteDirname(remotePath) {
    const p = String(remotePath || '').replace(/\/+$/, '');
    const idx = p.lastIndexOf('/');
    if (idx < 0) return null;
    if (idx === 0) return '/';
    return p.slice(0, idx);
}

function validateRemotePath(remotePath) {
    if (typeof remotePath !== 'string' || !remotePath.trim()) {
        throw new ExecTransferError('远端路径不能为空', { code: 'INVALID_ARGUMENT', stage: 'init' });
    }
    if (remotePath.endsWith('/')) {
        throw new ExecTransferError(`远端文件路径不能以 / 结尾: ${remotePath}`, { code: 'INVALID_ARGUMENT', stage: 'init' });
    }
    return remotePath;
}

function buildRemoteTmpPath(remotePath) {
    const dir = remoteDirname(remotePath);
    const name = `.bioslurm-${crypto.randomBytes(6).toString('hex')}.tmp`;
    if (dir === null) return name;
    if (dir === '/') return `/${name}`;
    return `${dir}/${name}`;
}

function buildLocalTmpPath(localPath) {
    return path.join(path.dirname(localPath), `.bioslurm-${crypto.randomBytes(6).toString('hex')}.tmp`);
}

export function normalizeChunkSize(chunkSize) {
    const n = Number(chunkSize);
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_CHUNK_SIZE;
    // base64 分片要求每片（除最后一片）是 3 的整数倍，避免在流中间出现 '=' 填充
    return Math.max(3, Math.floor(n / 3) * 3);
}

function normalizeTransport(value, fallback, optionName) {
    if (value === undefined || value === null || value === '' || value === 'auto') return fallback;
    const t = String(value).toLowerCase();
    if (t === 'raw' || t === 'cat') return 'raw';
    if (t === 'base64') return 'base64';
    throw new ExecTransferError(`不支持的 ${optionName}: ${value}`, { code: 'INVALID_ARGUMENT', stage: 'init' });
}

function normalizeMode(mode) {
    if (mode === undefined || mode === null || mode === '') return null;
    if (typeof mode === 'number') {
        if (!Number.isInteger(mode) || mode < 0 || mode > 0o7777) {
            throw new ExecTransferError(`无效的文件权限: ${mode}`, { code: 'INVALID_ARGUMENT', stage: 'init' });
        }
        return mode.toString(8);
    }
    const text = String(mode).trim();
    if (!/^[0-7]{3,4}$/.test(text)) {
        throw new ExecTransferError(`无效的文件权限: ${mode}`, { code: 'INVALID_ARGUMENT', stage: 'init' });
    }
    return text;
}

// ============================================================
// 上下文 / 取消 / 超时 / 日志 / 进度
// ============================================================
function resolveExec(options = {}) {
    if (typeof options.exec === 'function') return options.exec;
    if (options.sshClient && typeof options.sshClient.exec === 'function') {
        return (command, callback) => options.sshClient.exec(command, callback);
    }
    throw new ExecTransferError('EXEC 传输需要提供 sshClient 或 exec 函数', {
        code: 'EXEC_UNAVAILABLE',
        stage: 'init',
    });
}

function createContext(options, stage) {
    return {
        execFn: resolveExec(options),
        stage,
        startedAt: Date.now(),
        lastActivityAt: Date.now(),
        timeoutMs: normalizeTimeout(options.timeoutMs, 0),
        idleTimeoutMs: normalizeTimeout(options.idleTimeoutMs, DEFAULT_IDLE_TIMEOUT_MS),
        signal: options.signal,
        shouldAbort: options.shouldAbort,
        logger: options.logger || null,
        onProgress: typeof options.onProgress === 'function' ? options.onProgress : null,
        progressIntervalMs: normalizeTimeout(options.progressIntervalMs, 100),
        lastProgressAt: 0,
        lastProgressBytes: -1,
        abortError: null,
    };
}

function evaluateAbort(ctx) {
    if (ctx.abortError) return ctx.abortError;
    if (ctx.signal && ctx.signal.aborted) {
        ctx.abortError = abortReasonToError(ctx.signal.reason);
        return ctx.abortError;
    }
    if (typeof ctx.shouldAbort === 'function') {
        let reason;
        try {
            reason = ctx.shouldAbort();
        } catch (e) {
            reason = e;
        }
        if (reason) {
            ctx.abortError = abortReasonToError(reason);
            return ctx.abortError;
        }
    }
    return null;
}

function checkTransferAbort(ctx) {
    const abortErr = evaluateAbort(ctx);
    if (abortErr) return abortErr;
    const now = Date.now();
    if (ctx.timeoutMs > 0 && now - ctx.startedAt > ctx.timeoutMs) {
        return makeTimeoutError(`EXEC 传输超时 (${ctx.timeoutMs}ms)`, ctx.timeoutMs, false);
    }
    if (ctx.idleTimeoutMs > 0 && now - ctx.lastActivityAt > ctx.idleTimeoutMs) {
        return makeTimeoutError(`EXEC 传输无进展超时 (${ctx.idleTimeoutMs}ms)`, ctx.idleTimeoutMs, true);
    }
    return null;
}

function logWith(logger, level, message) {
    if (!logger) return;
    try {
        const fn = logger[level]
            || (level === 'warn' ? logger.log : null);
        if (typeof fn === 'function') fn.call(logger, `[exec-transfer] ${message}`);
    } catch (_) { /* 日志失败不影响传输 */ }
}

function logDebug(ctx, message) {
    logWith(ctx.logger, 'debug', message);
}

function emitProgress(ctx, transferred, total, force = false) {
    const cb = ctx.onProgress;
    if (!cb) return;
    const now = Date.now();
    const atEnd = total > 0 ? transferred >= total : transferred === 0;
    if (!force && !atEnd) {
        if (now - ctx.lastProgressAt < ctx.progressIntervalMs) return;
        if (transferred === ctx.lastProgressBytes) return;
    }
    if (force && transferred === ctx.lastProgressBytes && ctx.lastProgressAt > 0) return;
    ctx.lastProgressAt = now;
    ctx.lastProgressBytes = transferred;
    try {
        cb(transferred, total);
    } catch (e) {
        logDebug(ctx, `进度回调异常: ${e?.message || e}`);
    }
}

// ============================================================
// 低层 exec 原语
// ============================================================
function commandSummary(command) {
    return String(command || '').replace(/\s+/g, ' ').slice(0, 120);
}

function killStream(stream) {
    if (!stream) return;
    try {
        if (typeof stream.signal === 'function') stream.signal('TERM');
    } catch (_) { /* 部分服务器不支持 signal 请求 */ }
    try { stream.destroy?.(); } catch (_) { /* ignore */ }
}

function createStderrCollector() {
    const chunks = [];
    let total = 0;
    let truncated = false;
    return {
        push(chunk) {
            if (truncated) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            const remain = STDERR_LIMIT - total;
            if (remain <= 0) {
                truncated = true;
                return;
            }
            if (buf.length > remain) {
                chunks.push(buf.subarray(0, remain));
                total += remain;
                truncated = true;
                return;
            }
            chunks.push(buf);
            total += buf.length;
        },
        text() {
            return Buffer.concat(chunks).toString('utf8');
        },
        get truncated() {
            return truncated;
        },
    };
}

function detectMissingTool(result, tool) {
    const stderr = String(result?.stderr || '');
    const code = result?.code;
    const missing = code === 127 || /command not found|: not found\b/i.test(stderr);
    return missing ? tool : null;
}

function wrapChannelError(err, stage) {
    if (err instanceof ExecTransferError) return err;
    return new ExecTransferError(`EXEC 通道错误: ${err?.message || err}`, {
        code: 'EXEC_CHANNEL_ERROR',
        stage,
        cause: err,
    });
}

function openExecChannel(execFn, command, ctx, openTimeoutMs) {
    const waitMs = openTimeoutMs > 0 ? openTimeoutMs : DEFAULT_OPEN_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        let poll = null;
        const finish = (err, stream) => {
            if (settled) {
                if (stream) {
                    // 迟到的通道：先挂 error 监听，避免 destroy 时未处理的 error 事件
                    try { stream.on?.('error', () => {}); } catch (_) { /* ignore */ }
                    try { stream.destroy?.(); } catch (_) { /* ignore */ }
                }
                return;
            }
            settled = true;
            if (timer) { clearTimeout(timer); timer = null; }
            if (poll) { clearInterval(poll); poll = null; }
            if (err) reject(err);
            else resolve(stream);
        };
        const early = checkTransferAbort(ctx);
        if (early) {
            finish(early);
            return;
        }
        timer = setTimeout(() => {
            const abortErr = checkTransferAbort(ctx);
            finish(abortErr || makeTimeoutError(`打开 EXEC 通道超时 (${waitMs}ms)`, waitMs, true));
        }, waitMs);
        poll = setInterval(() => {
            const abortErr = checkTransferAbort(ctx);
            if (abortErr) finish(abortErr);
        }, 50);
        try {
            execFn(command, (err, stream) => {
                if (settled) {
                    try { stream?.destroy?.(); } catch (_) { /* ignore */ }
                    return;
                }
                if (err) {
                    finish(new ExecTransferError(`打开 EXEC 通道失败: ${err.message}`, {
                        code: 'EXEC_CHANNEL_OPEN_FAILED',
                        stage: 'exec',
                        cause: err,
                    }));
                    return;
                }
                if (!stream) {
                    finish(new ExecTransferError('打开 EXEC 通道失败: 未返回数据流', {
                        code: 'EXEC_CHANNEL_OPEN_FAILED',
                        stage: 'exec',
                    }));
                    return;
                }
                finish(null, stream);
            });
        } catch (e) {
            finish(new ExecTransferError(`打开 EXEC 通道异常: ${e?.message || e}`, {
                code: 'EXEC_CHANNEL_OPEN_FAILED',
                stage: 'exec',
                cause: e,
            }));
        }
    });
}

// 执行一条短命令并收集 stdout/stderr/exit code（控制类命令：mkdir/mv/chmod/wc）。
async function execCollect(execFn, command, ctx, options = {}) {
    const timeoutMs = normalizeTimeout(options.timeoutMs, DEFAULT_CONTROL_TIMEOUT_MS);
    const openTimeoutMs = normalizeTimeout(
        options.openTimeoutMs,
        Math.min(DEFAULT_OPEN_TIMEOUT_MS, timeoutMs > 0 ? timeoutMs : DEFAULT_OPEN_TIMEOUT_MS)
    );
    const maxOutputBytes = normalizeTimeout(options.maxOutputBytes, CONTROL_MAX_OUTPUT);
    const stream = await openExecChannel(execFn, command, ctx, openTimeoutMs);
    const stderr = createStderrCollector();
    const stdoutChunks = [];
    let stdoutBytes = 0;

    return new Promise((resolve, reject) => {
        let settled = false;
        let poll = null;
        const startedAt = Date.now();

        const cleanup = () => {
            if (poll) { clearInterval(poll); poll = null; }
            try { stream.removeListener?.('data', onData); } catch (_) { /* ignore */ }
            try { stream.removeListener?.('close', onClose); } catch (_) { /* ignore */ }
            try { stream.stderr?.removeListener?.('data', onStderr); } catch (_) { /* ignore */ }
            // 保留 error 监听：finish(killStream) 之后通道仍可能异步 emit error
        };

        const finish = (err, result) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) {
                try { killStream(stream); } catch (_) { /* ignore */ }
                reject(err);
                return;
            }
            resolve(result);
        };

        const onData = (chunk) => {
            ctx.lastActivityAt = Date.now();
            if (stdoutBytes >= maxOutputBytes) return;
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            const remain = maxOutputBytes - stdoutBytes;
            if (buf.length > remain) {
                stdoutChunks.push(buf.subarray(0, remain));
                stdoutBytes += remain;
                finish(new ExecTransferError(`远端命令输出过大（超过 ${maxOutputBytes} 字节）: ${commandSummary(command)}`, {
                    code: 'EXEC_OUTPUT_TOO_LARGE',
                    stage: 'control',
                }));
                return;
            }
            stdoutChunks.push(buf);
            stdoutBytes += buf.length;
        };

        const onStderr = (chunk) => {
            ctx.lastActivityAt = Date.now();
            stderr.push(chunk);
        };

        const onError = (err) => finish(wrapChannelError(err, 'control'));

        const onClose = (code, signal) => {
            const abortErr = checkTransferAbort(ctx);
            if (abortErr) {
                finish(abortErr);
                return;
            }
            finish(null, {
                code: code === undefined || code === null ? 0 : code,
                rawCode: code,
                signal: signal || null,
                stdout: Buffer.concat(stdoutChunks).toString('utf8'),
                stderr: stderr.text(),
                stderrTruncated: stderr.truncated,
            });
        };

        stream.on('data', onData);
        if (stream.stderr && typeof stream.stderr.on === 'function') {
            stream.stderr.on('data', onStderr);
        }
        stream.once('error', onError);
        stream.once('close', onClose);

        poll = setInterval(() => {
            const abortErr = checkTransferAbort(ctx);
            if (abortErr) {
                finish(abortErr);
                return;
            }
            if (timeoutMs > 0 && Date.now() - startedAt > timeoutMs) {
                finish(makeTimeoutError(`EXEC 命令超时 (${timeoutMs}ms): ${commandSummary(command)}`, timeoutMs, false));
            }
        }, 50);
    });
}

function buildRemoteFailure(result, { stage, tool, action }) {
    const stderr = String(result.stderr || '').trim();
    const missingTool = detectMissingTool(result, tool);
    if (missingTool) {
        return new ExecTransferError(
            `远端缺少 ${missingTool} 命令（退出码 ${result.code}），无法通过 EXEC 通道${action}${stderr ? `: ${stderr}` : ''}`,
            {
                code: 'REMOTE_TOOL_MISSING',
                stage,
                exitCode: result.code,
                signal: result.signal,
                stderr,
                missingTool,
            }
        );
    }
    return new ExecTransferError(
        `${action}失败（退出码 ${result.code}）${stderr ? `: ${stderr}` : ''}`,
        {
            code: 'REMOTE_COMMAND_FAILED',
            stage,
            exitCode: result.code,
            signal: result.signal,
            stderr,
        }
    );
}

// ============================================================
// 远端控制类命令：mkdir / wc / chmod / mv / rm
// ============================================================
async function ensureRemoteDir(execFn, dir, ctx, options = {}) {
    if (!dir) return;
    const mode = normalizeMode(options.mkdirMode);
    const target = quoteShellArg(dir);
    const command = mode
        ? `mkdir -p -- ${target} && chmod ${mode} -- ${target}`
        : `mkdir -p -- ${target}`;
    const res = await execCollect(execFn, command, ctx, {
        timeoutMs: normalizeTimeout(options.controlTimeoutMs, DEFAULT_CONTROL_TIMEOUT_MS),
    });
    if (res.code !== 0) {
        throw buildRemoteFailure(res, { stage: 'mkdir', tool: 'mkdir', action: '创建远端目录' });
    }
}

async function probeRemoteFileSizeInternal(execFn, remotePath, ctx, options = {}) {
    const command = `wc -c < ${quoteShellArg(remotePath)}`;
    let res;
    try {
        res = await execCollect(execFn, command, ctx, {
            timeoutMs: normalizeTimeout(options.controlTimeoutMs, 30 * 1000),
        });
    } catch (e) {
        if (isAbortError(e) || isAbortLikeError(e) || e?.code === 'EXEC_TRANSFER_TIMEOUT') throw e;
        return { exists: false, size: -1, stderr: e?.message || String(e), exitCode: null, missingTool: null };
    }
    const stderr = String(res.stderr || '').trim();
    const missingTool = detectMissingTool(res, 'wc');
    if (res.code !== 0) {
        return { exists: false, size: -1, stderr, exitCode: res.code, missingTool };
    }
    const size = parseInt(String(res.stdout || '').trim(), 10);
    if (!Number.isFinite(size) || size < 0) {
        return {
            exists: false,
            size: -1,
            stderr: stderr || '无法解析远端文件大小',
            exitCode: res.code,
            missingTool,
        };
    }
    return { exists: true, size, stderr, exitCode: 0, missingTool: null };
}

export async function probeRemoteFileSizeViaExec(remotePath, options = {}) {
    validateRemotePath(remotePath);
    const ctx = createContext(options, 'stat');
    return probeRemoteFileSizeInternal(ctx.execFn, remotePath, ctx, options);
}

export async function getRemoteFileSizeViaExec(remotePath, options = {}) {
    validateRemotePath(remotePath);
    const ctx = createContext(options, 'stat');
    const probe = await probeRemoteFileSizeInternal(ctx.execFn, remotePath, ctx, options);
    return probe.exists ? probe.size : -1;
}

async function verifyRemoteSize(execFn, remotePath, expected, ctx, options = {}) {
    const probe = await probeRemoteFileSizeInternal(execFn, remotePath, ctx, options);
    if (probe.missingTool) {
        throw new ExecTransferError(
            `远端缺少 ${probe.missingTool} 命令（退出码 ${probe.exitCode}），无法校验远端文件大小`,
            {
                code: 'REMOTE_TOOL_MISSING',
                stage: 'verify',
                exitCode: probe.exitCode,
                stderr: probe.stderr,
                missingTool: probe.missingTool,
            }
        );
    }
    if (!probe.exists) {
        throw new ExecTransferError(
            `远端文件校验失败（无法读取大小）: ${remotePath}${probe.stderr ? ` (${probe.stderr})` : ''}`,
            { code: 'REMOTE_VERIFY_FAILED', stage: 'verify', stderr: probe.stderr }
        );
    }
    if (probe.size !== expected) {
        throw new ExecTransferError(
            `远端文件大小不符: 期望 ${expected} 字节，实际 ${probe.size} 字节`,
            { code: 'REMOTE_SIZE_MISMATCH', stage: 'verify', stderr: probe.stderr }
        );
    }
}

async function chmodRemote(execFn, remotePath, mode, ctx) {
    const octal = normalizeMode(mode);
    if (!octal) return;
    const res = await execCollect(execFn, `chmod ${octal} -- ${quoteShellArg(remotePath)}`, ctx, {
        timeoutMs: DEFAULT_CONTROL_TIMEOUT_MS,
    });
    if (res.code !== 0) {
        throw buildRemoteFailure(res, { stage: 'chmod', tool: 'chmod', action: '设置远端文件权限' });
    }
}

async function moveRemote(execFn, src, dst, ctx) {
    const res = await execCollect(execFn, `mv -f -- ${quoteShellArg(src)} ${quoteShellArg(dst)}`, ctx, {
        timeoutMs: DEFAULT_CONTROL_TIMEOUT_MS,
    });
    if (res.code !== 0) {
        throw buildRemoteFailure(res, { stage: 'move', tool: 'mv', action: '移动远端文件到目标路径' });
    }
}

async function cleanupRemoteTmp(execFn, tmpPath) {
    if (!tmpPath) return;
    // 用独立上下文清理：即使原传输已取消/超时，也要尽力删掉临时文件
    let ctx;
    try {
        ctx = createContext({
            exec: execFn,
            timeoutMs: DEFAULT_CLEANUP_TIMEOUT_MS,
            idleTimeoutMs: DEFAULT_CLEANUP_TIMEOUT_MS,
        }, 'cleanup');
    } catch (_) {
        return;
    }
    try {
        await execCollect(execFn, `rm -f -- ${quoteShellArg(tmpPath)}`, ctx, {
            timeoutMs: DEFAULT_CLEANUP_TIMEOUT_MS,
            openTimeoutMs: 5000,
        });
    } catch (_) { /* best effort */ }
}

// ============================================================
// 流式 exec 会话（上传写 stdin / 下载读 stdout）
// ============================================================
async function openChannelSession(execFn, command, ctx, options = {}) {
    const openTimeoutMs = normalizeTimeout(
        options.openTimeoutMs,
        Math.min(DEFAULT_OPEN_TIMEOUT_MS, ctx.idleTimeoutMs > 0 ? ctx.idleTimeoutMs : DEFAULT_OPEN_TIMEOUT_MS)
    );
    const stream = await openExecChannel(execFn, command, ctx, openTimeoutMs);
    const state = {
        stream,
        closed: false,
        error: null,
        code: undefined,
        signal: null,
        abortError: null,
        stderr: createStderrCollector(),
    };

    let resolveDone;
    const donePromise = new Promise((resolve) => { resolveDone = resolve; });
    let finalized = false;
    let monitor = null;

    const finalize = () => {
        if (finalized) return;
        finalized = true;
        if (monitor) { clearInterval(monitor); monitor = null; }
        resolveDone();
    };

    const onData = (chunk) => {
        ctx.lastActivityAt = Date.now();
        if (typeof options.onStdout === 'function') options.onStdout(chunk);
    };
    const onStderr = (chunk) => {
        state.stderr.push(chunk);
    };
    const onError = (err) => {
        state.error = err;
        state.closed = true;
        finalize();
    };
    const onClose = (code, signal) => {
        state.closed = true;
        state.code = code;
        state.signal = signal || null;
        finalize();
    };

    // 上传时需要排空 stdout；下载时由 async iterator 消费，不能挂 data 监听
    if (options.onStdout) stream.on('data', onData);
    if (stream.stderr && typeof stream.stderr.on === 'function') {
        stream.stderr.on('data', onStderr);
    }
    stream.once('error', onError);
    stream.once('close', onClose);

    monitor = setInterval(() => {
        const abortErr = checkTransferAbort(ctx);
        if (abortErr && !state.abortError) {
            state.abortError = abortErr;
            killStream(stream);
        }
    }, 50);

    return {
        stream,
        state,
        donePromise,
        stderrText: () => state.stderr.text(),
        end: () => {
            try {
                stream.end();
            } catch (e) {
                state.error = state.error || e;
                finalize();
            }
        },
        kill: () => killStream(stream),
        cleanup: () => {
            try { stream.removeListener?.('data', onData); } catch (_) { /* ignore */ }
            try { stream.removeListener?.('close', onClose); } catch (_) { /* ignore */ }
            try { stream.stderr?.removeListener?.('data', onStderr); } catch (_) { /* ignore */ }
            // 保留 error 监听：后续 kill/destroy 或迟到的通道错误不能变成未捕获异常
            if (monitor) { clearInterval(monitor); monitor = null; }
        },
    };
}

function waitForDrain(session, ctx) {
    const { stream, state } = session;
    return new Promise((resolve, reject) => {
        let settled = false;
        let poll = null;
        const cleanup = () => {
            if (poll) { clearInterval(poll); poll = null; }
            try { stream.removeListener?.('drain', onDrain); } catch (_) { /* ignore */ }
            try { stream.removeListener?.('close', onClose); } catch (_) { /* ignore */ }
            try { stream.removeListener?.('error', onError); } catch (_) { /* ignore */ }
        };
        const finish = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            if (err) reject(err);
            else resolve();
        };
        const onDrain = () => finish(null);
        const onClose = () => finish(null);
        const onError = (e) => finish(state.abortError || checkTransferAbort(ctx) || wrapChannelError(e, 'upload'));
        poll = setInterval(() => {
            const abortErr = state.abortError || checkTransferAbort(ctx);
            if (abortErr) {
                if (!state.abortError) state.abortError = abortErr;
                killStream(stream);
                finish(abortErr);
                return;
            }
            if (state.closed || state.error) finish(null);
        }, 50);
        stream.once('drain', onDrain);
        stream.once('close', onClose);
        stream.once('error', onError);
        if (state.closed || state.error) finish(null);
    });
}

function createWriteFunction(session, ctx) {
    const { stream, state } = session;
    return async function writeFrame(frame) {
        if (state.abortError) throw state.abortError;
        const preAbort = checkTransferAbort(ctx);
        if (preAbort) {
            state.abortError = preAbort;
            killStream(stream);
            throw preAbort;
        }
        if (state.closed || state.error) return false;
        let ok;
        try {
            ok = stream.write(frame);
        } catch (e) {
            const stderr = state.stderr.text().trim();
            throw new ExecTransferError(
                `写入 EXEC 通道失败: ${e?.message || e}${stderr ? `; 远端 stderr: ${stderr}` : ''}`,
                { code: 'EXEC_CHANNEL_WRITE_FAILED', stage: 'upload', cause: e }
            );
        }
        ctx.lastActivityAt = Date.now();
        if (ok !== false) return true;
        await waitForDrain(session, ctx);
        if (state.abortError) throw state.abortError;
        const abortAfter = checkTransferAbort(ctx);
        if (abortAfter) {
            state.abortError = abortAfter;
            killStream(stream);
            throw abortAfter;
        }
        if (state.error) throw wrapChannelError(state.error, 'upload');
        return !state.closed;
    };
}

async function waitSessionDone(session, ctx, graceMs = DEFAULT_CLOSE_GRACE_MS) {
    const { state, donePromise } = session;
    if (state.closed || state.error) return state;
    const abortErr = state.abortError || checkTransferAbort(ctx);
    const waitMs = abortErr ? Math.min(graceMs, 1500) : graceMs;
    let timer = null;
    const raced = await Promise.race([
        donePromise.then(() => 'done'),
        new Promise((resolve) => {
            timer = setTimeout(() => resolve('timeout'), waitMs);
        }),
    ]);
    if (timer) clearTimeout(timer);
    if (raced === 'done' || state.closed || state.error) return state;
    const finalAbort = state.abortError || checkTransferAbort(ctx);
    if (finalAbort) throw finalAbort;
    if (state.error) throw wrapChannelError(state.error, 'close');
    throw new ExecTransferError(`等待远端命令结束超时 (${waitMs}ms)`, {
        code: 'EXEC_TRANSFER_TIMEOUT',
        stage: 'close',
    });
}

function remoteExitError(state, { stage, tool, action }) {
    const code = normalizeExitCode(state.code, state.signal);
    const stderr = state.stderr.text().trim();
    const missingTool = detectMissingTool({ code, stderr }, tool);
    if (missingTool) {
        return new ExecTransferError(
            `远端缺少 ${missingTool} 命令（退出码 ${code}），无法通过 EXEC 通道${action}${stderr ? `: ${stderr}` : ''}`,
            {
                code: 'REMOTE_TOOL_MISSING',
                stage,
                exitCode: code,
                signal: state.signal,
                stderr,
                missingTool,
            }
        );
    }
    return new ExecTransferError(
        `${action}失败（退出码 ${code}）${stderr ? `: ${stderr}` : ''}`,
        {
            code: 'REMOTE_COMMAND_FAILED',
            stage,
            exitCode: code,
            signal: state.signal,
            stderr,
        }
    );
}

// ============================================================
// 上传
// ============================================================
async function* iterateBufferChunks(buffer, chunkSize) {
    for (let offset = 0; offset < buffer.length; offset += chunkSize) {
        yield buffer.subarray(offset, Math.min(offset + chunkSize, buffer.length));
    }
}

async function* iterateFileChunks(filePath, size, chunkSize) {
    let fh;
    try {
        fh = await fsp.open(filePath, 'r');
    } catch (e) {
        throw new ExecTransferError(`读取本地文件失败: ${e.message}`, {
            code: 'LOCAL_READ_FAILED',
            stage: 'local',
            cause: e,
        });
    }
    try {
        let offset = 0;
        while (offset < size) {
            const want = Math.min(chunkSize, size - offset);
            const buf = Buffer.allocUnsafe(want);
            let filled = 0;
            while (filled < want) {
                let bytesRead;
                try {
                    bytesRead = (await fh.read(buf, filled, want - filled, offset + filled)).bytesRead;
                } catch (e) {
                    throw new ExecTransferError(`读取本地文件失败: ${e.message}`, {
                        code: 'LOCAL_READ_FAILED',
                        stage: 'local',
                        cause: e,
                    });
                }
                if (!bytesRead) break;
                filled += bytesRead;
            }
            if (filled === 0) break;
            offset += filled;
            yield filled === want ? buf : buf.subarray(0, filled);
        }
    } finally {
        await fh.close().catch(() => {});
    }
}

function buildUploadCommand(transport, tmpPath) {
    const target = quoteShellArg(tmpPath);
    if (transport === 'raw') {
        return `umask 077; cat > ${target}`;
    }
    return `umask 077; base64 -d > ${target}`;
}

async function doUploadAttempt({ transport, ctx, sourceFactory, totalBytes, remotePath, options }) {
    const chunkSize = normalizeChunkSize(options.chunkSize);
    const tool = transport === 'raw' ? 'cat' : 'base64';
    const tmpPath = options.tmpPath || buildRemoteTmpPath(remotePath);
    const remoteDir = remoteDirname(remotePath);
    let session = null;
    let completed = false;

    try {
        if (options.mkdir !== false && remoteDir) {
            await ensureRemoteDir(ctx.execFn, remoteDir, ctx, options);
        }
        const command = buildUploadCommand(transport, tmpPath);
        logDebug(ctx, `上传开始: ${remotePath} (${totalBytes} 字节, transport=${transport}, tmp=${tmpPath})`);
        session = await openChannelSession(ctx.execFn, command, ctx, { onStdout: () => {} });
        const writeFrame = createWriteFunction(session, ctx);
        let transferred = 0;

        emitProgress(ctx, 0, totalBytes, true);
        if (totalBytes > 0) {
            for await (const raw of sourceFactory(chunkSize)) {
                const abortErr = session.state.abortError || checkTransferAbort(ctx);
                if (abortErr) {
                    if (!session.state.abortError) session.state.abortError = abortErr;
                    killStream(session.stream);
                    throw abortErr;
                }
                if (session.state.closed || session.state.error) break;
                const frame = transport === 'raw'
                    ? raw
                    : Buffer.from(`${raw.toString('base64')}\n`, 'ascii');
                const accepted = await writeFrame(frame);
                if (!accepted) break;
                transferred += raw.length;
                emitProgress(ctx, transferred, totalBytes);
            }
        }

        if (session.state.abortError) throw session.state.abortError;
        const preEndAbort = checkTransferAbort(ctx);
        if (preEndAbort) {
            session.state.abortError = preEndAbort;
            killStream(session.stream);
            throw preEndAbort;
        }
        if (!session.state.closed && !session.state.error) session.end();
        const doneState = await waitSessionDone(session, ctx, options.closeGraceMs);
        if (doneState.abortError) throw doneState.abortError;
        const abortAfterEnd = checkTransferAbort(ctx);
        if (abortAfterEnd) throw abortAfterEnd;
        if (doneState.error) throw wrapChannelError(doneState.error, 'upload');
        const code = normalizeExitCode(doneState.code, doneState.signal);
        if (code !== 0) {
            throw remoteExitError(doneState, {
                stage: 'upload',
                tool,
                action: `写入远端临时文件（${transport === 'raw' ? 'cat' : 'base64'}）`,
            });
        }
        if (transferred !== totalBytes) {
            const stderr = doneState.stderr.text().trim();
            throw new ExecTransferError(
                `上传字节数不完整: 已发送 ${transferred} / ${totalBytes} 字节${stderr ? `; 远端 stderr: ${stderr}` : ''}`,
                { code: 'EXEC_TRANSFER_INCOMPLETE', stage: 'upload', stderr }
            );
        }
        if (options.verify !== false) {
            await verifyRemoteSize(ctx.execFn, tmpPath, totalBytes, ctx, options);
        }
        if (options.mode !== undefined && options.mode !== null && options.mode !== '') {
            await chmodRemote(ctx.execFn, tmpPath, options.mode, ctx);
        }
        await moveRemote(ctx.execFn, tmpPath, remotePath, ctx);
        completed = true;
        emitProgress(ctx, totalBytes, totalBytes, true);
        logDebug(ctx, `上传完成: ${remotePath} (${totalBytes} 字节, transport=${transport})`);
        return { bytes: totalBytes, transport, remotePath, tmpPath };
    } finally {
        try { session?.cleanup?.(); } catch (_) { /* ignore */ }
        if (!completed) {
            try { session?.kill?.(); } catch (_) { /* ignore */ }
            await cleanupRemoteTmp(ctx.execFn, tmpPath);
        }
    }
}

async function uploadWithTransportRetry({ sourceFactory, totalBytes, remotePath, options }) {
    const transport = normalizeTransport(options.transport, 'base64', 'transport');
    const logger = options.logger || null;
    try {
        const ctx = createContext(options, 'upload');
        return await doUploadAttempt({ transport, ctx, sourceFactory, totalBytes, remotePath, options });
    } catch (err) {
        const retryable = transport === 'base64'
            && options.rawFallback !== false
            && err instanceof ExecTransferError
            && err.stage === 'upload'
            && !isAbortLikeError(err)
            && err.code !== 'EXEC_TRANSFER_TIMEOUT';
        if (!retryable) throw err;

        logWith(logger, 'warn', `base64 上传失败（${err.message}），改用 cat 直写重试一次`);
        try {
            const retryCtx = createContext(options, 'upload');
            const result = await doUploadAttempt({
                transport: 'raw',
                ctx: retryCtx,
                sourceFactory,
                totalBytes,
                remotePath,
                options,
            });
            return { ...result, retriedFrom: 'base64' };
        } catch (rawErr) {
            if (isAbortLikeError(rawErr)) throw rawErr;
            throw new ExecTransferError(
                `EXEC 上传失败（base64 尝试: ${err.message}；cat 尝试: ${rawErr.message}）`,
                {
                    code: rawErr.code || 'EXEC_TRANSFER_FAILED',
                    stage: rawErr.stage || 'upload',
                    exitCode: rawErr.exitCode,
                    signal: rawErr.signal,
                    stderr: rawErr.stderr,
                    missingTool: rawErr.missingTool,
                    cause: rawErr,
                }
            );
        }
    }
}

/**
 * 通过 SSH exec 通道把 Buffer/Uint8Array/string 上传到远端文件。
 *
 * 远端写入路径：`<目标同目录>/.bioslurm-<rand>.tmp` → 校验大小 → chmod（可选）→ `mv -f`。
 *
 * @param {Buffer|Uint8Array|string} buffer
 * @param {string} remotePath 远端目标文件路径（POSIX）
 * @param {object} [options]
 * @param {{exec: Function}} [options.sshClient] ssh2 Client（或直接用 options.exec）
 * @param {(command: string, cb: Function) => void} [options.exec] 自定义 exec 实现
 * @param {'base64'|'raw'|'cat'} [options.transport='base64']
 * @param {boolean} [options.rawFallback=true] base64 传输阶段失败时自动改用 cat 重试
 * @param {number} [options.chunkSize] 分片大小（自动向下取 3 的倍数）
 * @param {number|string} [options.mode] chmod 权限，如 0o600 / '600'
 * @param {boolean} [options.mkdir=true] 自动 mkdir -p 远端父目录
 * @param {number|string} [options.mkdirMode] 仅当显式指定时对目录 chmod
 * @param {boolean} [options.verify=true] 写入后校验远端文件大小
 * @param {string} [options.tmpPath] 自定义远端临时文件路径（默认同目录随机名）
 * @param {number} [options.timeoutMs=0] 整体超时（0=关闭）
 * @param {number} [options.idleTimeoutMs=60000] 无进展超时
 * @param {AbortSignal} [options.signal]
 * @param {() => (string|Error|null|false)} [options.shouldAbort] 轮询取消条件
 * @param {(transferred: number, total: number) => void} [options.onProgress]
 * @param {object} [options.logger] { log, warn, debug }
 * @returns {Promise<{bytes:number, transport:'base64'|'raw', remotePath:string, tmpPath:string}>}
 */
export async function uploadBufferViaExec(buffer, remotePath, options = {}) {
    validateRemotePath(remotePath);
    let snapshot;
    if (Buffer.isBuffer(buffer)) snapshot = buffer;
    else if (buffer instanceof Uint8Array) snapshot = Buffer.from(buffer);
    else if (typeof buffer === 'string') snapshot = Buffer.from(buffer, options.encoding || 'utf8');
    else throw new ExecTransferError('uploadBufferViaExec 需要 Buffer/Uint8Array/string', { code: 'INVALID_ARGUMENT', stage: 'init' });
    const totalBytes = snapshot.length;
    return uploadWithTransportRetry({
        sourceFactory: (chunkSize) => iterateBufferChunks(snapshot, chunkSize),
        totalBytes,
        remotePath,
        options,
    });
}

/**
 * 通过 SSH exec 通道上传本地文件（原子写入：临时文件 + mv）。
 *
 * @param {string} localPath 本地文件路径
 * @param {string} remotePath 远端目标文件路径
 * @param {object} [options] 同 uploadBufferViaExec
 * @returns {Promise<{bytes:number, transport:'base64'|'raw', remotePath:string, tmpPath:string}>}
 */
export async function uploadLocalFileViaExec(localPath, remotePath, options = {}) {
    if (typeof localPath !== 'string' || !localPath) {
        throw new ExecTransferError('本地文件路径不能为空', { code: 'INVALID_ARGUMENT', stage: 'init' });
    }
    validateRemotePath(remotePath);
    let stat;
    try {
        stat = await fsp.stat(localPath);
    } catch (e) {
        throw new ExecTransferError(`读取本地文件失败: ${e.message}`, {
            code: 'LOCAL_READ_FAILED',
            stage: 'local',
            cause: e,
        });
    }
    if (!stat.isFile()) {
        throw new ExecTransferError(`本地路径不是普通文件: ${localPath}`, {
            code: 'LOCAL_READ_FAILED',
            stage: 'local',
        });
    }
    const totalBytes = stat.size;
    return uploadWithTransportRetry({
        sourceFactory: (chunkSize) => iterateFileChunks(localPath, totalBytes, chunkSize),
        totalBytes,
        remotePath,
        options,
    });
}

// ============================================================
// 下载
// ============================================================

// 增量 base64 解码器：远端 `base64 < file` 的 stdout 可能按任意字节边界分片，
// 这里按 4 字符量子解码，跨分片保留余数，并校验填充位置。
export function createBase64StreamDecoder() {
    let pending = '';
    let paddingSeen = false;
    let finished = false;

    const decodeSegment = (segment) => {
        if (!segment) return Buffer.alloc(0);
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(segment)) {
            throw new ExecTransferError('base64 下载数据包含非法字符', {
                code: 'REMOTE_DECODE_FAILED',
                stage: 'decode',
            });
        }
        const padIdx = segment.indexOf('=');
        if (padIdx >= 0) {
            if (padIdx < segment.length - 2 || segment.length % 4 !== 0) {
                throw new ExecTransferError('base64 下载数据填充位置无效', {
                    code: 'REMOTE_DECODE_FAILED',
                    stage: 'decode',
                });
            }
        } else if (segment.length % 4 === 1) {
            throw new ExecTransferError('base64 下载数据长度无效', {
                code: 'REMOTE_DECODE_FAILED',
                stage: 'decode',
            });
        }
        return Buffer.from(segment, 'base64');
    };

    return {
        write(chunk) {
            if (finished) {
                throw new ExecTransferError('base64 解码器已结束', { code: 'REMOTE_DECODE_FAILED', stage: 'decode' });
            }
            let text = Buffer.isBuffer(chunk) ? chunk.toString('latin1') : String(chunk);
            text = text.replace(/[\r\n\t ]+/g, '');
            if (!text) return Buffer.alloc(0);

            if (paddingSeen) {
                // 填充之后只允许剩余填充字符
                if (!/^=*$/.test(text)) {
                    throw new ExecTransferError('base64 下载数据在填充之后仍有内容', {
                        code: 'REMOTE_DECODE_FAILED',
                        stage: 'decode',
                    });
                }
                pending += text;
                if (pending.length % 4 !== 0) return Buffer.alloc(0);
                const out = decodeSegment(pending);
                pending = '';
                return out;
            }

            pending += text;
            if (pending.includes('=')) {
                paddingSeen = true;
                if (pending.length % 4 !== 0) return Buffer.alloc(0);
                const out = decodeSegment(pending);
                pending = '';
                return out;
            }

            const usable = pending.length - (pending.length % 4);
            if (usable <= 0) return Buffer.alloc(0);
            const segment = pending.slice(0, usable);
            pending = pending.slice(usable);
            return decodeSegment(segment);
        },
        end() {
            if (finished) return Buffer.alloc(0);
            finished = true;
            if (!pending) return Buffer.alloc(0);
            const segment = pending;
            pending = '';
            return decodeSegment(segment);
        },
        get pendingLength() {
            return pending.length;
        },
        get paddingSeen() {
            return paddingSeen;
        },
    };
}

async function downloadCore(remotePath, options, sink) {
    validateRemotePath(remotePath);
    const transport = normalizeTransport(options.transport, 'raw', 'transport');
    const ctx = createContext(options, 'download');
    const execFn = ctx.execFn;
    const tool = transport === 'raw' ? 'cat' : 'base64';

    const expectedSizeOpt = Number(options.expectedSize);
    const hasExpectedSize = Number.isFinite(expectedSizeOpt) && expectedSizeOpt >= 0 && options.expectedSize !== undefined && options.expectedSize !== null && options.expectedSize !== '';
    let total = hasExpectedSize ? expectedSizeOpt : -1;

    if (!hasExpectedSize) {
        const probe = await probeRemoteFileSizeInternal(execFn, remotePath, ctx, options);
        if (!probe.exists) {
            if (probe.missingTool) {
                throw new ExecTransferError(
                    `远端缺少 ${probe.missingTool} 命令（退出码 ${probe.exitCode}），无法通过 EXEC 通道读取远端文件`,
                    {
                        code: 'REMOTE_TOOL_MISSING',
                        stage: 'stat',
                        exitCode: probe.exitCode,
                        stderr: probe.stderr,
                        missingTool: probe.missingTool,
                    }
                );
            }
            throw new ExecTransferError(
                `无法读取远端文件（不存在或无权限）: ${remotePath}${probe.stderr ? `: ${probe.stderr}` : ''}`,
                {
                    code: 'REMOTE_READ_FAILED',
                    stage: 'stat',
                    exitCode: probe.exitCode,
                    stderr: probe.stderr,
                }
            );
        }
        total = probe.size;
    }

    if (sink.type === 'buffer' && total > sink.maxBytes) {
        throw new ExecTransferError(
            `远端文件过大（${total} 字节），超过内存下载上限 ${sink.maxBytes} 字节`,
            { code: 'EXEC_TRANSFER_TOO_LARGE', stage: 'download' }
        );
    }

    emitProgress(ctx, 0, total >= 0 ? total : 0, true);

    const command = transport === 'raw'
        ? `cat < ${quoteShellArg(remotePath)}`
        : `base64 < ${quoteShellArg(remotePath)}`;
    logDebug(ctx, `下载开始: ${remotePath} (期望 ${total >= 0 ? total : '未知'} 字节, transport=${transport})`);

    const session = await openChannelSession(execFn, command, ctx, { onStdout: null });
    const decoder = transport === 'base64' ? createBase64StreamDecoder() : null;
    const bufferChunks = [];
    let fileHandle = null;
    let tmpPath = null;
    let written = 0;
    let completed = false;

    const writeOut = async (data) => {
        if (!data || !data.length) return;
        if (sink.type === 'buffer') {
            if (written + data.length > sink.maxBytes) {
                throw new ExecTransferError(
                    `下载数据超过内存上限 ${sink.maxBytes} 字节`,
                    { code: 'EXEC_TRANSFER_TOO_LARGE', stage: 'download' }
                );
            }
            bufferChunks.push(data);
        } else {
            try {
                let offset = 0;
                while (offset < data.length) {
                    const { bytesWritten } = await fileHandle.write(data, offset, data.length - offset);
                    if (!bytesWritten) throw new Error('本地文件写入返回 0 字节');
                    offset += bytesWritten;
                }
            } catch (e) {
                throw new ExecTransferError(`写入本地文件失败: ${e.message}`, {
                    code: 'LOCAL_WRITE_FAILED',
                    stage: 'local',
                    cause: e,
                });
            }
        }
        written += data.length;
        ctx.lastActivityAt = Date.now();
        emitProgress(ctx, written, total >= 0 ? total : 0);
    };

    try {
        if (sink.type === 'file') {
            const dir = path.dirname(sink.localPath);
            if (options.mkdir !== false) {
                try {
                    await fsp.mkdir(dir, { recursive: true });
                } catch (e) {
                    throw new ExecTransferError(`创建本地目录失败: ${e.message}`, {
                        code: 'LOCAL_WRITE_FAILED',
                        stage: 'local',
                        cause: e,
                    });
                }
            }
            tmpPath = options.tmpPath || buildLocalTmpPath(sink.localPath);
            try {
                fileHandle = await fsp.open(tmpPath, 'w');
            } catch (e) {
                throw new ExecTransferError(`打开本地临时文件失败: ${e.message}`, {
                    code: 'LOCAL_WRITE_FAILED',
                    stage: 'local',
                    cause: e,
                });
            }
        }

        try {
            for await (const rawChunk of session.stream) {
                const abortErr = session.state.abortError || checkTransferAbort(ctx);
                if (abortErr) {
                    if (!session.state.abortError) session.state.abortError = abortErr;
                    killStream(session.stream);
                    throw abortErr;
                }
                const out = decoder
                    ? decoder.write(rawChunk)
                    : (Buffer.isBuffer(rawChunk) ? rawChunk : Buffer.from(String(rawChunk)));
                await writeOut(out);
            }
            if (decoder) {
                const tail = decoder.end();
                await writeOut(tail);
            }
        } catch (e) {
            const preferred = session.state.abortError || checkTransferAbort(ctx);
            if (preferred) throw preferred;
            if (e instanceof ExecTransferError) throw e;
            if (session.state.error) throw wrapChannelError(session.state.error, 'download');
            throw new ExecTransferError(`读取 EXEC 数据流失败: ${e?.message || e}`, {
                code: 'EXEC_CHANNEL_ERROR',
                stage: 'download',
                cause: e,
            });
        }

        const doneState = await waitSessionDone(session, ctx, options.closeGraceMs);
        if (doneState.abortError) throw doneState.abortError;
        const abortAfter = checkTransferAbort(ctx);
        if (abortAfter) throw abortAfter;
        if (doneState.error) throw wrapChannelError(doneState.error, 'download');
        const code = normalizeExitCode(doneState.code, doneState.signal);
        if (code !== 0) {
            throw remoteExitError(doneState, {
                stage: 'download',
                tool,
                action: `读取远端文件（${transport === 'raw' ? 'cat' : 'base64'}）`,
            });
        }
        if (total >= 0 && options.verify !== false && written !== total) {
            const stderr = doneState.stderr.text().trim();
            throw new ExecTransferError(
                `下载字节数不符: 期望 ${total} 字节，实际收到 ${written} 字节${stderr ? `; 远端 stderr: ${stderr}` : ''}`,
                { code: 'EXEC_TRANSFER_INCOMPLETE', stage: 'verify', stderr }
            );
        }

        if (sink.type === 'buffer') {
            completed = true;
            const size = total >= 0 ? total : written;
            emitProgress(ctx, written, size, true);
            logDebug(ctx, `下载完成(Buffer): ${remotePath} (${written} 字节, transport=${transport})`);
            const buffer = bufferChunks.length === 1 ? bufferChunks[0] : Buffer.concat(bufferChunks);
            return { buffer, bytes: written, size, transport, remotePath };
        }

        if (fileHandle) {
            try { await fileHandle.sync?.(); } catch (_) { /* ignore */ }
            await fileHandle.close();
            fileHandle = null;
        }
        try {
            await fsp.rename(tmpPath, sink.localPath);
        } catch (e) {
            // Windows 下 rename 不覆盖已存在目标：先删再 rename（绝大多数情况 POSIX rename 已原子替换）
            try {
                await fsp.unlink(sink.localPath);
                await fsp.rename(tmpPath, sink.localPath);
            } catch (e2) {
                throw new ExecTransferError(`保存本地文件失败: ${e2.message}`, {
                    code: 'LOCAL_WRITE_FAILED',
                    stage: 'local',
                    cause: e2,
                });
            }
        }
        completed = true;
        const size = total >= 0 ? total : written;
        emitProgress(ctx, written, size, true);
        logDebug(ctx, `下载完成: ${remotePath} -> ${sink.localPath} (${written} 字节, transport=${transport})`);
        return { bytes: written, size, transport, remotePath, localPath: sink.localPath };
    } finally {
        try { session.cleanup(); } catch (_) { /* ignore */ }
        if (!completed) {
            try { session.kill(); } catch (_) { /* ignore */ }
            if (fileHandle) {
                try { await fileHandle.close(); } catch (_) { /* ignore */ }
            }
            if (tmpPath) {
                try { await fsp.unlink(tmpPath); } catch (_) { /* ignore */ }
            }
        }
    }
}

/**
 * 通过 SSH exec 通道把远端文件下载到本地文件（先写本地临时文件再 rename）。
 *
 * 默认 `transport: 'raw'`：远端 `cat < file`，stdout 是 8-bit 安全的，不额外占 CPU/带宽；
 * 也可传 `transport: 'base64'` 走 `base64 < file` + 客户端增量解码（兼容受限通道）。
 *
 * @param {string} remotePath 远端文件路径
 * @param {string} localPath 本地目标文件路径
 * @param {object} [options] 同上传；额外支持 expectedSize（跳过远端大小探测）、verify
 * @returns {Promise<{bytes:number, size:number, transport:'base64'|'raw', remotePath:string, localPath:string}>}
 */
export async function downloadFileViaExec(remotePath, localPath, options = {}) {
    if (typeof localPath !== 'string' || !localPath) {
        throw new ExecTransferError('本地文件路径不能为空', { code: 'INVALID_ARGUMENT', stage: 'init' });
    }
    return downloadCore(remotePath, options, { type: 'file', localPath });
}

/**
 * 通过 SSH exec 通道把远端文件下载到内存 Buffer（默认上限 64MiB，可用 maxBytes 调整）。
 *
 * @param {string} remotePath
 * @param {object} [options]
 * @returns {Promise<{buffer: Buffer, bytes:number, size:number, transport:'base64'|'raw', remotePath:string}>}
 */
export async function downloadBufferViaExec(remotePath, options = {}) {
    const requested = Number(options.maxBytes);
    const maxBytes = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_MAX_BUFFER_BYTES;
    return downloadCore(remotePath, options, { type: 'buffer', maxBytes });
}
