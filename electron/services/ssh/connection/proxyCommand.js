// electron/services/ssh/connection/proxyCommand.js
//
// OpenSSH-style `ProxyCommand` support without OpenSSH:
// the user supplies any command that tunnels stdin/stdout to the target (for
// example `connect -W %h:%p`, `plink -W %h:%p`, or a small Node forwarder).
// This module runs that command through the platform shell and returns a
// Duplex stream wrapping the child process's stdin/stdout, ready to be passed
// to ssh2 as `sock`.
//
// Usage:
//   const sock = createProxyCommandStream({
//       command: 'connect -W %h:%p',
//       targetHost: '10.0.0.5',
//       targetPort: 22,
//       username: 'alice',       // optional, for %r
//       hostAlias: 'prod-db',    // optional, for %n (defaults to targetHost)
//       timeoutMs: 30000,        // 0 disables the "first data" deadline
//       shell,                   // optional: string executable or { executable, args }
//       env,                     // optional extra env vars (merged over process.env)
//       cwd,                     // optional working directory
//   });
//   // sock is a Duplex: write() feeds the child's stdin, 'data' carries the
//   // child's stdout. It can be passed to ssh2's Client.connect({ sock }).
//
// Tokens expanded in `command`: %h targetHost, %p targetPort, %r username,
// %n hostAlias (falls back to targetHost when empty), %% literal '%'. Unknown
// escapes such as %k or %Y are left untouched, so commands like `date +%Y` are
// not broken. Token values are substituted literally (never re-expanded).
//
// Behaviour / limitations:
//   * "Established" means the child wrote at least one byte to stdout (for a
//     real proxy command that is the target's SSH banner). If the child exits
//     before that, or exits non-zero at any time, the stream emits an error
//     containing the exit code/signal and a bounded stderr summary.
//   * timeoutMs bounds how long the stream waits for the first stdout byte;
//     on expiry the child process tree is terminated and an error is emitted.
//   * destroy()/end() terminate the whole child process tree (taskkill /T /F on
//     Windows, process-group SIGTERM then SIGKILL on Unix).
//   * stderr is captured (first 8 KiB) for error reporting and never forwarded
//     to the stream payload. On Windows, cmd.exe's own messages (OEM code page)
//     are decoded via the system locale's OEM decoder when the bytes are not
//     valid UTF-8; regular UTF-8 tool output is left as-is.
//   * Early errors are held until a consumer attaches an 'error' listener, so
//     a caller can await connection-config building (key/known_hosts I/O)
//     between creating the stream and handing it to ssh2 without an
//     unhandled 'error' crash. Once a listener is attached the held error is
//     re-emitted on the next tick.
//   * On Windows the default shell is `%ComSpec%` (cmd.exe) invoked as
//     `cmd.exe /d /s /c "<command>"`; the command is treated as a raw cmd.exe
//     command line, so cmd metacharacters, `%VAR%` expansion and quoting rules
//     apply exactly as in `cmd /c`. Tokens are inserted literally, so commands
//     using %h/%r should quote them if they can contain spaces/special chars.
//     A custom `shell` can be a path (cmd.exe, powershell/pwsh, or any POSIX
//     style shell) or `{ executable, args }`; the expanded command is appended
//     as the final argument (for cmd.exe it is wrapped in quotes and passed
//     verbatim).
//   * On Unix the default shell is `/bin/sh -c`.
import { Duplex } from 'node:stream';
import { spawn } from 'node:child_process';
import { Buffer } from 'node:buffer';
import process from 'node:process';
import net from 'node:net';

export const DEFAULT_PROXY_COMMAND_TIMEOUT_MS = 30000;
export const MAX_PROXY_COMMAND_STDERR_BYTES = 8 * 1024;
export const MAX_PROXY_COMMAND_STDERR_SUMMARY_CHARS = 1200;

const STDIN_ERROR_GRACE_MS = 250;
const DESTROY_WAIT_MS = 1500;
const POSIX_KILL_GRACE_MS = 500;
const MAX_HOST_LENGTH = 255;
const MAX_HOST_ALIAS_LENGTH = 1024;
const MAX_USERNAME_LENGTH = 1024;

const noop = () => {};

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

function createCommandError(message, code, cause) {
    const error = new Error(message);
    error.name = 'ProxyCommandError';
    error.code = code || 'PROXY_COMMAND_ERROR';
    if (cause !== undefined) error.cause = cause;
    return error;
}

function invalidArgument(message) {
    return createCommandError(message, 'PROXY_COMMAND_INVALID_ARGUMENT');
}

function wrapStdinError(error) {
    if (error && error.code === 'PROXY_COMMAND_STDIN') return error;
    const detail = error && error.message ? error.message : String(error || '未知错误');
    return createCommandError(`ProxyCommand stdin 写入失败: ${detail}`, 'PROXY_COMMAND_STDIN', error);
}

function describeExit(code, signal) {
    if (signal) return `signal ${signal}`;
    if (typeof code === 'number') return `exit code ${code}`;
    return '未知退出原因';
}

function hasControlChars(text) {
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        if (code <= 0x1f || code === 0x7f) return true;
    }
    return false;
}

function sanitizeForMessage(value, maxLength = 80) {
    const text = String(value === undefined || value === null ? '' : value);
    let cleaned = '';
    for (let i = 0; i < text.length; i += 1) {
        const code = text.charCodeAt(i);
        cleaned += code <= 0x1f || code === 0x7f ? ' ' : text[i];
    }
    cleaned = cleaned.trim();
    if (cleaned.length <= maxLength) return cleaned;
    return `${cleaned.slice(0, maxLength)}…`;
}

// cmd.exe prints its own errors in the console OEM code page. On non-English
// Windows installs the raw bytes are not UTF-8, so a UTF-8 decode produces
// replacement characters. If the damage is not just an incomplete character at
// the very end (the byte cap can cut a multi-byte sequence), retry with the
// OEM code page for the system locale. Regular UTF-8 tool output is untouched.
const WINDOWS_OEM_DECODERS = [
    { prefix: 'zh-tw', label: 'big5' },
    { prefix: 'zh-hk', label: 'big5' },
    { prefix: 'zh', label: 'gbk' },
    { prefix: 'ja', label: 'shift_jis' },
    { prefix: 'ko', label: 'euc-kr' },
];

function decodeStderrBytes(bytes) {
    if (!bytes.length) return '';
    const utf8 = bytes.toString('utf8');
    if (process.platform !== 'win32') return utf8;
    const firstReplacement = utf8.indexOf('\uFFFD');
    if (firstReplacement === -1 || firstReplacement >= utf8.length - 4) return utf8;
    const locale = String(Intl.DateTimeFormat().resolvedOptions().locale || '').toLowerCase();
    const match = WINDOWS_OEM_DECODERS.find((item) => locale.startsWith(item.prefix));
    try {
        return new TextDecoder(match ? match.label : 'windows-1252', { fatal: false }).decode(bytes);
    } catch {
        return utf8;
    }
}

// ---------------------------------------------------------------------------
// Token expansion
// ---------------------------------------------------------------------------

/**
 * Expand OpenSSH ProxyCommand tokens: %h, %p, %r, %n and %%. Unknown escapes
 * are preserved; values are inserted literally through a function replacer so
 * `$` sequences in hostnames/usernames are not interpreted.
 */
export function expandProxyCommand(command, {
    targetHost = '',
    targetPort = '',
    username = '',
    hostAlias = '',
} = {}) {
    const values = {
        h: String(targetHost ?? ''),
        p: String(targetPort ?? ''),
        r: String(username ?? ''),
        n: String(hostAlias || targetHost || ''),
    };
    return String(command).replace(/%%|%([hprn])/g, (match, token) => {
        if (match === '%%') return '%';
        return values[token] !== undefined ? values[token] : match;
    });
}

// ---------------------------------------------------------------------------
// Shell invocation resolution
// ---------------------------------------------------------------------------

function basenameLower(file) {
    const parts = String(file).split(/[\\/]/);
    return (parts[parts.length - 1] || '').toLowerCase();
}

function isCmdShell(file) {
    const base = basenameLower(file);
    return base === 'cmd' || base === 'cmd.exe';
}

function isPowerShell(file) {
    const base = basenameLower(file);
    return base === 'powershell' || base === 'powershell.exe' || base === 'pwsh' || base === 'pwsh.exe';
}

function normalizeShellOption(shell) {
    if (shell === undefined || shell === null) return null;
    if (typeof shell === 'string') {
        const executable = shell.trim();
        if (!executable) throw invalidArgument('shell 不能为空字符串');
        if (executable.includes('\0')) throw invalidArgument('shell 不能包含 NUL 字符');
        return { executable, args: null };
    }
    if (typeof shell === 'object' && !Array.isArray(shell)) {
        const executable = shell.executable ?? shell.command ?? shell.path ?? shell.file;
        if (typeof executable !== 'string' || !executable.trim()) {
            throw invalidArgument('shell.executable 必须是非空字符串');
        }
        if (executable.includes('\0')) throw invalidArgument('shell.executable 不能包含 NUL 字符');
        let args = null;
        if (shell.args !== undefined && shell.args !== null) {
            if (!Array.isArray(shell.args) || shell.args.some((item) => typeof item !== 'string')) {
                throw invalidArgument('shell.args 必须是字符串数组');
            }
            if (shell.args.some((item) => item.includes('\0'))) {
                throw invalidArgument('shell.args 不能包含 NUL 字符');
            }
            args = [...shell.args];
        }
        return { executable: executable.trim(), args };
    }
    throw invalidArgument('shell 必须是字符串或 { executable, args } 对象');
}

/**
 * Resolve the platform shell invocation for an already-expanded ProxyCommand.
 *
 * Defaults:
 *   win32  -> %ComSpec% (cmd.exe) with ['/d', '/s', '/c', '"<command>"']
 *             (windowsVerbatimArguments: true, matching what Node does for
 *             `spawn(cmd, { shell: true })`, so quotes inside the command work)
 *   other  -> /bin/sh with ['-c', command]
 *
 * Custom shells:
 *   cmd.exe / cmd      -> ['/d', '/s', '/c'] (or shell.args) + quoted command
 *   powershell / pwsh  -> ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command]
 *   anything else      -> ['-c', command], or shell.args + [command] when args
 *                         were provided explicitly as { executable, args }.
 *
 * Exported for tests / integration diagnostics; not required by ssh2.
 */
export function buildProxyCommandInvocation(command, {
    shell = null,
    platform = process.platform,
    env = process.env,
} = {}) {
    if (typeof command !== 'string' || !command.trim()) {
        throw invalidArgument('ProxyCommand 命令不能为空');
    }
    const normalizedShell = normalizeShellOption(shell);
    const isWindows = platform === 'win32';
    let executable;
    if (normalizedShell) {
        executable = normalizedShell.executable;
    } else if (isWindows) {
        executable = (env && (env.ComSpec || env.COMSPEC || env.comspec)) || 'cmd.exe';
    } else {
        executable = '/bin/sh';
    }

    if (isCmdShell(executable)) {
        const baseArgs = normalizedShell && normalizedShell.args && normalizedShell.args.length > 0
            ? normalizedShell.args
            : ['/d', '/s', '/c'];
        return {
            file: executable,
            args: [...baseArgs, `"${command}"`],
            windowsVerbatimArguments: isWindows,
            shellKind: 'cmd',
        };
    }
    if (normalizedShell && normalizedShell.args !== null) {
        return {
            file: executable,
            args: [...normalizedShell.args, command],
            windowsVerbatimArguments: false,
            shellKind: isPowerShell(executable) ? 'powershell' : 'custom',
        };
    }
    if (isPowerShell(executable)) {
        return {
            file: executable,
            args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
            windowsVerbatimArguments: false,
            shellKind: 'powershell',
        };
    }
    return {
        file: executable,
        args: ['-c', command],
        windowsVerbatimArguments: false,
        shellKind: 'sh',
    };
}

// ---------------------------------------------------------------------------
// Option normalization
// ---------------------------------------------------------------------------

function normalizeTargetHost(value) {
    if (typeof value !== 'string') throw invalidArgument('targetHost 必须是字符串');
    let host = value.trim();
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (!host) throw invalidArgument('targetHost 不能为空');
    if (host.length > MAX_HOST_LENGTH) {
        throw invalidArgument(`targetHost 过长（最多 ${MAX_HOST_LENGTH} 个字符）`);
    }
    if (net.isIP(host) !== 0) return host;
    const labels = (host.endsWith('.') ? host.slice(0, -1) : host).split('.');
    const validLabel = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u;
    if (!labels.length || labels.some((part) => !part || part.length > 63 || !validLabel.test(part))) {
        throw invalidArgument(`targetHost 格式不正确: ${sanitizeForMessage(value, 80)}`);
    }
    return host;
}

function normalizeTargetPort(value) {
    let port = value;
    if (typeof port === 'string') {
        const trimmed = port.trim();
        port = trimmed === '' ? Number.NaN : Number(trimmed);
    }
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw invalidArgument('targetPort 必须是 1-65535 之间的整数');
    }
    return port;
}

function normalizeTimeoutMs(value, fallback) {
    if (value === undefined || value === null) return fallback;
    let timeout = value;
    if (typeof timeout === 'string') {
        const trimmed = timeout.trim();
        timeout = trimmed === '' ? Number.NaN : Number(trimmed);
    }
    if (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout < 0) {
        throw invalidArgument('timeoutMs 必须是非负数字（0 表示不设置超时）');
    }
    return Math.floor(timeout);
}

function normalizeText(value, label, maxLength) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw invalidArgument(`${label} 必须是字符串`);
    if (hasControlChars(value)) throw invalidArgument(`${label} 不能包含控制字符`);
    if (value.length > maxLength) throw invalidArgument(`${label} 过长（最多 ${maxLength} 个字符）`);
    return value;
}

function normalizeOptions(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw invalidArgument('createProxyCommandStream 参数必须是对象');
    }
    if (typeof raw.command !== 'string') throw invalidArgument('ProxyCommand 命令 command 必须是字符串');
    const command = raw.command.trim();
    if (!command) throw invalidArgument('ProxyCommand 命令 command 不能为空');
    if (command.includes('\0')) throw invalidArgument('ProxyCommand 命令不能包含 NUL 字符');

    const targetHost = normalizeTargetHost(raw.targetHost);
    const targetPort = normalizeTargetPort(raw.targetPort);
    const username = normalizeText(raw.username, 'username', MAX_USERNAME_LENGTH);
    const hostAlias = normalizeText(raw.hostAlias, 'hostAlias', MAX_HOST_ALIAS_LENGTH);
    const timeoutMs = normalizeTimeoutMs(raw.timeoutMs, DEFAULT_PROXY_COMMAND_TIMEOUT_MS);
    const shell = normalizeShellOption(raw.shell);

    if (raw.env !== undefined && raw.env !== null) {
        if (typeof raw.env !== 'object' || Array.isArray(raw.env)) {
            throw invalidArgument('env 必须是对象');
        }
    }
    const env = { ...process.env };
    if (raw.env) {
        for (const [key, value] of Object.entries(raw.env)) {
            if (value === undefined || value === null) continue;
            env[key] = String(value);
        }
    }

    let cwd;
    if (raw.cwd !== undefined && raw.cwd !== null) {
        if (typeof raw.cwd !== 'string' || !raw.cwd.trim()) {
            throw invalidArgument('cwd 必须是非空字符串');
        }
        if (raw.cwd.includes('\0')) throw invalidArgument('cwd 不能包含 NUL 字符');
        cwd = raw.cwd;
    }

    const expandedCommand = expandProxyCommand(command, { targetHost, targetPort, username, hostAlias });
    return {
        command,
        expandedCommand,
        targetHost,
        targetPort,
        username,
        hostAlias,
        timeoutMs,
        shell,
        env,
        cwd,
    };
}

// ---------------------------------------------------------------------------
// Stream implementation
// ---------------------------------------------------------------------------

class ProxyCommandStream extends Duplex {
    constructor(config) {
        // allowHalfOpen: false so that when the child's stdout ends the writable
        // side closes too, letting the stream auto-destroy and emit 'close'.
        super({ allowHalfOpen: false });
        this._config = config;
        this._invocation = buildProxyCommandInvocation(config.expandedCommand, {
            shell: config.shell,
            platform: process.platform,
            env: config.env,
        });
        this._child = null;
        this._childHandlers = null;
        this._listenersCleaned = false;
        this._spawned = false;
        this._spawnError = null;
        this._childExited = false;
        this._childClosed = false;
        this._exitCode = null;
        this._exitSignal = null;
        this._established = false;
        this._closing = false;
        this._failed = false;
        this._destroying = false;
        this._destroyStarted = false;
        this._destroyFinish = null;
        this._stdoutPaused = false;
        this._pendingWriteFinish = null;
        this._finalFinish = null;
        this._deferredStdinError = null;
        this._stdinFallbackTimer = null;
        this._establishTimer = null;
        this._destroyWaitTimer = null;
        this._killTimer = null;
        this._stderrChunks = [];
        this._stderrBytes = 0;
        this._stderrTruncated = false;
        this._stderrTextCache = null;
        this._pendingError = null;
        this._errorReemitScheduled = false;
        this._reemittingError = false;

        this._onStdoutData = this._onStdoutData.bind(this);
        this._onStdoutError = this._onStdoutError.bind(this);
        this._onStderrData = this._onStderrData.bind(this);
        this._onStderrError = this._onStderrError.bind(this);
        this._onStdinError = this._onStdinError.bind(this);

        // Keep an internal error listener so an error emitted before the
        // consumer attaches its own listener is held instead of crashing.
        // It is never removed; _schedulePendingError() re-emits the held error
        // once a real listener is attached.
        this._internalErrorHandler = (error) => {
            if (this._reemittingError) return;
            if (this.listenerCount('error') > 1) return;
            this._pendingError = error;
        };
        super.on('error', this._internalErrorHandler);

        this._start();
    }

    /** Child process id (null when spawn failed or no pid is available). */
    get pid() {
        return this._child && typeof this._child.pid === 'number' ? this._child.pid : null;
    }

    /** Captured stderr as text; the raw bytes are capped at MAX_PROXY_COMMAND_STDERR_BYTES. */
    getStderr() {
        if (this._stderrTextCache === null) {
            this._stderrTextCache = decodeStderrBytes(Buffer.concat(this._stderrChunks, this._stderrBytes));
        }
        return this._stderrTextCache;
    }

    // ----- error hand-off safety ------------------------------------------
    //
    // The stream is usually created before ssh2 is attached (the connection
    // pool may await key/known_hosts loading first). Node treats an 'error'
    // event with no listener as an uncaught exception, so hold early errors
    // until a consumer listener exists.

    on(event, listener) {
        const result = super.on(event, listener);
        if (event === 'error') this._schedulePendingError();
        return result;
    }

    addListener(event, listener) {
        return this.on(event, listener);
    }

    once(event, listener) {
        const result = super.once(event, listener);
        if (event === 'error') this._schedulePendingError();
        return result;
    }

    prependListener(event, listener) {
        const result = super.prependListener(event, listener);
        if (event === 'error') this._schedulePendingError();
        return result;
    }

    prependOnceListener(event, listener) {
        const result = super.prependOnceListener(event, listener);
        if (event === 'error') this._schedulePendingError();
        return result;
    }

    _schedulePendingError() {
        if (this._pendingError === null || this._pendingError === undefined || this._errorReemitScheduled) return;
        if (this.listenerCount('error') <= 1) return;
        this._errorReemitScheduled = true;
        process.nextTick(() => {
            this._errorReemitScheduled = false;
            if (this._pendingError === null || this._pendingError === undefined || this.listenerCount('error') <= 1) return;
            const error = this._pendingError;
            this._pendingError = null;
            this._reemittingError = true;
            try {
                this.emit('error', error);
            } finally {
                this._reemittingError = false;
            }
        });
    }

    _start() {
        this._startEstablishTimer();
        const invocation = this._invocation;
        const config = this._config;
        let child;
        try {
            child = spawn(invocation.file, invocation.args, {
                env: config.env,
                cwd: config.cwd,
                stdio: ['pipe', 'pipe', 'pipe'],
                windowsHide: true,
                windowsVerbatimArguments: invocation.windowsVerbatimArguments,
                // On POSIX this puts the shell and its children in a new
                // process group so destroy() can signal the whole tree.
                detached: process.platform !== 'win32',
            });
        } catch (error) {
            const wrapped = createCommandError(
                `ProxyCommand 启动失败: ${error && error.message ? error.message : String(error)}`,
                'PROXY_COMMAND_SPAWN_FAILED',
                error,
            );
            this._spawnError = wrapped;
            // Emit asynchronously so callers can attach an 'error' listener
            // after createProxyCommandStream() returns.
            process.nextTick(() => this._fail(wrapped));
            return;
        }

        this._child = child;
        const handlers = {
            error: (error) => this._handleChildError(error),
            spawn: () => this._handleSpawn(),
            exit: (code, signal) => {
                this._childExited = true;
                this._exitCode = code;
                this._exitSignal = signal;
            },
            close: (code, signal) => this._handleChildClose(code, signal),
        };
        this._childHandlers = handlers;
        child.on('error', handlers.error);
        child.on('spawn', handlers.spawn);
        child.on('exit', handlers.exit);
        child.on('close', handlers.close);

        if (child.stdout) {
            child.stdout.on('data', this._onStdoutData);
            child.stdout.on('error', this._onStdoutError);
        }
        if (child.stderr) {
            child.stderr.on('data', this._onStderrData);
            child.stderr.on('error', this._onStderrError);
        }
        if (child.stdin) {
            child.stdin.on('error', this._onStdinError);
        }
    }

    // ----- Duplex plumbing -------------------------------------------------

    _read() {
        if (this._stdoutPaused && this._child && this._child.stdout) {
            this._stdoutPaused = false;
            this._child.stdout.resume();
        }
    }

    _write(chunk, encoding, callback) {
        if (this._destroying || this.destroyed || this._failed) {
            callback(createCommandError('ProxyCommand 已关闭，无法写入', 'PROXY_COMMAND_CLOSED'));
            return;
        }
        const stdin = this._child && this._child.stdin;
        if (!stdin || stdin.destroyed || stdin.writableEnded || !stdin.writable) {
            callback(createCommandError('ProxyCommand 进程已退出，无法写入', 'PROXY_COMMAND_CLOSED'));
            return;
        }

        let done = false;
        const finish = (error) => {
            if (done) return;
            done = true;
            if (this._pendingWriteFinish === finish) this._pendingWriteFinish = null;
            callback(error || undefined);
        };
        this._pendingWriteFinish = finish;

        const onWritten = (error) => {
            if (!error) {
                finish();
                return;
            }
            const wrapped = wrapStdinError(error);
            if (!this._deferredStdinError) this._deferredStdinError = wrapped;
            if (this._closing || this._destroying || this._failed || this._pendingWriteFinish === null) {
                finish(wrapped);
                return;
            }
            // The child is probably exiting; give its close event a moment so
            // the error can carry the exit code and stderr summary instead of
            // a bare EPIPE. `finish` stays pending until _fail()/close; the
            // short fallback timer covers a child that stays alive with its
            // stdin closed.
            this._armStdinFallback();
        };

        try {
            if (Buffer.isBuffer(chunk)) stdin.write(chunk, onWritten);
            else stdin.write(chunk, encoding || 'utf8', onWritten);
        } catch (error) {
            finish(wrapStdinError(error));
        }
    }

    _final(callback) {
        this._closing = true;
        this._clearStdinFallback();
        const stdin = this._child && this._child.stdin;
        if (!stdin || stdin.destroyed || stdin.writableEnded || this._childClosed || this._childExited) {
            callback();
            return;
        }
        let called = false;
        const finish = () => {
            if (called) return;
            called = true;
            this._finalFinish = null;
            callback();
        };
        this._finalFinish = finish;
        try {
            stdin.end(() => finish());
        } catch {
            finish();
        }
    }

    _destroy(error, callback) {
        if (this._destroyStarted) {
            callback(error);
            return;
        }
        this._destroyStarted = true;
        this._destroying = true;
        this._clearEstablishTimer();
        this._clearStdinFallback();
        this._pendingWriteFinish = null;
        this._finalFinish = null;

        const child = this._child;
        if (!child || this._childClosed) {
            this._cleanupChildListeners();
            callback(error);
            return;
        }

        let finished = false;
        const finish = () => {
            if (finished) return;
            finished = true;
            this._destroyFinish = null;
            this._cleanupChildListeners();
            callback(error);
        };
        this._destroyFinish = finish;
        this._destroyWaitTimer = setTimeout(() => {
            this._destroyWaitTimer = null;
            if (process.platform !== 'win32' && child.pid) {
                try {
                    process.kill(-child.pid, 'SIGKILL');
                } catch { /* ignore cleanup errors */ }
            }
            try {
                child.kill('SIGKILL');
            } catch { /* ignore cleanup errors */ }
            this._confirmDestroy();
        }, DESTROY_WAIT_MS);
        // Do not unref the destroy deadline: it bounds how long 'close' waits.
        if (child.pid) this._terminateChild(child);
        // If the child was never spawned (no pid), its 'error'/'close' event
        // will call _confirmDestroy() shortly; the deadline above bounds it.
    }

    // ----- Stream events ---------------------------------------------------

    _onStdoutData(chunk) {
        if (this._destroying || this.destroyed) return;
        if (!this._established) {
            this._established = true;
            this._clearEstablishTimer();
        }
        if (!this.push(chunk)) {
            this._stdoutPaused = true;
            if (this._child && this._child.stdout) this._child.stdout.pause();
        }
    }

    _onStdoutError(error) {
        if (this._destroying || this.destroyed || this._closing || this._failed) return;
        const detail = error && error.message ? error.message : String(error);
        this._fail(createCommandError(`ProxyCommand stdout 读取失败: ${detail}`, 'PROXY_COMMAND_STDIO', error));
    }

    _onStderrData(chunk) {
        if (this._stderrBytes >= MAX_PROXY_COMMAND_STDERR_BYTES) {
            this._stderrTruncated = true;
            return;
        }
        const room = MAX_PROXY_COMMAND_STDERR_BYTES - this._stderrBytes;
        const slice = chunk.length > room ? chunk.subarray(0, room) : chunk;
        this._stderrChunks.push(slice);
        this._stderrBytes += slice.length;
        this._stderrTextCache = null;
        if (chunk.length > room) this._stderrTruncated = true;
    }

    _onStderrError() {
        // stderr is auxiliary; never let a stderr pipe error crash the process
        // or fail an otherwise healthy tunnel.
    }

    _onStdinError(error) {
        if (this._destroying || this.destroyed) return;
        const wrapped = wrapStdinError(error);
        if (!this._deferredStdinError) this._deferredStdinError = wrapped;
        if (this._closing) {
            // Graceful shutdown: stdin may fail under us; finish _final quietly.
            const finalFinish = this._finalFinish;
            this._finalFinish = null;
            if (finalFinish) finalFinish();
            return;
        }
        if (this._childClosed) {
            // The exit/close event already decided the stream outcome; a late
            // stdin error must not overwrite a clean end or the exit-code error.
            if (this._pendingWriteFinish) this._fail(this._deferredStdinError);
            return;
        }
        this._armStdinFallback();
    }

    _handleSpawn() {
        this._spawned = true;
        if (this._destroying || this.destroyed) return;
        // net.Socket-like signal for direct users; ssh2's own onConnect is
        // idempotent, so this does not double-fire anything there.
        this.emit('connect');
    }

    _handleChildError(error) {
        if (this._destroying || this.destroyed) {
            this._confirmDestroy();
            return;
        }
        if (this._spawnError || this._failed) return;
        const detail = error && error.message ? error.message : String(error);
        const stderrSummary = this._stderrSummary();
        const wasSpawned = this._spawned;
        const message = `${wasSpawned ? 'ProxyCommand 进程错误' : 'ProxyCommand 启动失败'}: ${detail}${stderrSummary ? `：${stderrSummary}` : ''}`;
        this._spawnError = createCommandError(
            message,
            wasSpawned ? 'PROXY_COMMAND_PROCESS_ERROR' : 'PROXY_COMMAND_SPAWN_FAILED',
            error,
        );
        this._fail(this._spawnError);
    }

    _handleChildClose(code, signal) {
        this._childClosed = true;
        this._childExited = true;
        this._exitCode = code;
        this._exitSignal = signal;
        this._clearEstablishTimer();
        this._clearStdinFallback();

        if (this._destroying || this.destroyed) {
            this._confirmDestroy();
            return;
        }
        if (this._closing) {
            if (this._pendingWriteFinish) {
                this._fail(this._deferredStdinError || createCommandError(
                    'ProxyCommand 已退出，写入未完成',
                    'PROXY_COMMAND_CLOSED',
                ));
                return;
            }
            this.push(null);
            return;
        }

        const stderrSummary = this._stderrSummary();
        const reason = describeExit(code, signal);
        let failure = null;
        if (!this._established) {
            failure = createCommandError(
                `ProxyCommand 在建立连接前退出（${reason}）${stderrSummary ? `：${stderrSummary}` : ''}`,
                'PROXY_COMMAND_EXITED',
            );
        } else if (code !== 0 || signal) {
            failure = createCommandError(
                `ProxyCommand 异常退出（${reason}）${stderrSummary ? `：${stderrSummary}` : ''}`,
                'PROXY_COMMAND_EXITED',
            );
        }
        if (failure) {
            this._fail(failure);
            return;
        }
        if (this._pendingWriteFinish) {
            this._fail(this._deferredStdinError || createCommandError(
                'ProxyCommand 进程已退出，写入未完成',
                'PROXY_COMMAND_CLOSED',
            ));
            return;
        }
        this.push(null);
    }

    // ----- Failure / cleanup ----------------------------------------------

    _fail(error) {
        if (this._failed || this._destroying || this.destroyed) return;
        this._failed = true;
        this._clearEstablishTimer();
        this._clearStdinFallback();
        const pending = this._pendingWriteFinish;
        this._pendingWriteFinish = null;
        if (pending) {
            // Reject the in-flight write with the same error; Node then
            // destroys the stream (and _destroy kills the child).
            pending(error);
            if (!this.destroyed) this.destroy(error);
            return;
        }
        this.destroy(error);
    }

    _confirmDestroy() {
        const finish = this._destroyFinish;
        this._destroyFinish = null;
        if (finish) finish();
    }

    _terminateChild(child) {
        const pid = child.pid;
        if (!pid) return;
        if (process.platform === 'win32') {
            // Windows: cmd.exe only waits for its command, so killing cmd.exe
            // alone would orphan the real proxy process. taskkill /T /F kills
            // the whole tree rooted at the shell.
            let killer = null;
            try {
                killer = spawn('taskkill', ['/pid', String(pid), '/T', '/F'], {
                    stdio: 'ignore',
                    windowsHide: true,
                });
            } catch { /* ignore cleanup errors */ }
            if (killer) {
                killer.on('error', () => {
                    try {
                        child.kill();
                    } catch { /* ignore cleanup errors */ }
                });
                killer.on('close', (exitCode) => {
                    if (exitCode !== 0 && !this._childClosed) {
                        try {
                            child.kill();
                        } catch { /* ignore cleanup errors */ }
                    }
                });
                return;
            }
            try {
                child.kill();
            } catch { /* ignore cleanup errors */ }
            return;
        }
        // POSIX: the child was spawned detached, so -pid targets its group.
        const signalGroup = (signal) => {
            try {
                process.kill(-pid, signal);
                return;
            } catch { /* ignore cleanup errors */ }
            try {
                child.kill(signal);
            } catch { /* ignore cleanup errors */ }
        };
        signalGroup('SIGTERM');
        this._killTimer = setTimeout(() => {
            this._killTimer = null;
            if (this._childClosed) return;
            signalGroup('SIGKILL');
        }, POSIX_KILL_GRACE_MS);
        if (typeof this._killTimer.unref === 'function') this._killTimer.unref();
    }

    _cleanupChildListeners() {
        if (this._listenersCleaned) return;
        this._listenersCleaned = true;
        this._clearEstablishTimer();
        this._clearStdinFallback();
        if (this._killTimer) {
            clearTimeout(this._killTimer);
            this._killTimer = null;
        }
        if (this._destroyWaitTimer) {
            clearTimeout(this._destroyWaitTimer);
            this._destroyWaitTimer = null;
        }
        const child = this._child;
        if (!child) return;
        const handlers = this._childHandlers;
        if (handlers) {
            for (const [event, handler] of Object.entries(handlers)) {
                child.removeListener(event, handler);
            }
        }
        // Keep an error listener so a late child/pipe error can never become an
        // uncaught exception; the child is already gone or being terminated.
        child.on('error', noop);
        for (const stream of [child.stdin, child.stdout, child.stderr]) {
            if (!stream) continue;
            stream.removeAllListeners();
            stream.on('error', noop);
            try {
                stream.destroy();
            } catch { /* ignore cleanup errors */ }
        }
    }

    // ----- Timers ----------------------------------------------------------

    _startEstablishTimer() {
        const timeoutMs = this._config.timeoutMs;
        if (!(timeoutMs > 0)) return;
        this._establishTimer = setTimeout(() => {
            this._establishTimer = null;
            if (this._established || this._destroying || this.destroyed || this._childClosed) return;
            const stderrSummary = this._stderrSummary();
            this._fail(createCommandError(
                `ProxyCommand 启动超时（${timeoutMs}ms 内未收到目标服务器数据）${stderrSummary ? `：${stderrSummary}` : ''}`,
                'PROXY_COMMAND_TIMEOUT',
            ));
        }, timeoutMs);
        if (typeof this._establishTimer.unref === 'function') this._establishTimer.unref();
    }

    _clearEstablishTimer() {
        if (this._establishTimer) {
            clearTimeout(this._establishTimer);
            this._establishTimer = null;
        }
    }

    _armStdinFallback() {
        if (this._stdinFallbackTimer || this._closing || this._destroying || this.destroyed) return;
        this._stdinFallbackTimer = setTimeout(() => {
            this._stdinFallbackTimer = null;
            if (this._closing || this._destroying || this.destroyed) return;
            this._fail(this._deferredStdinError || createCommandError(
                'ProxyCommand stdin 写入失败',
                'PROXY_COMMAND_STDIN',
            ));
        }, STDIN_ERROR_GRACE_MS);
        if (typeof this._stdinFallbackTimer.unref === 'function') this._stdinFallbackTimer.unref();
    }

    _clearStdinFallback() {
        if (this._stdinFallbackTimer) {
            clearTimeout(this._stdinFallbackTimer);
            this._stdinFallbackTimer = null;
        }
    }

    // ----- stderr summary --------------------------------------------------

    _stderrSummary() {
        const text = this.getStderr().trim();
        if (!text) return '';
        const collapsed = text.replace(/\r?\n/g, ' | ').replace(/\s+/g, ' ').trim();
        if (!collapsed) return '';
        const limit = MAX_PROXY_COMMAND_STDERR_SUMMARY_CHARS;
        const clipped = collapsed.length > limit ? collapsed.slice(0, limit) : collapsed;
        const truncated = this._stderrTruncated || collapsed.length > limit;
        return `${clipped}${truncated ? '…（stderr 已截断）' : ''}`;
    }
}

/**
 * Create a Duplex stream backed by a ProxyCommand child process.
 *
 * @param {object} options
 * @param {string} options.command OpenSSH-style ProxyCommand (may use %h/%p/%r/%n/%%).
 * @param {string} options.targetHost Target host used for %h (and %n fallback).
 * @param {number|string} options.targetPort Target port used for %p.
 * @param {string} [options.username] Used for %r.
 * @param {string} [options.hostAlias] Used for %n (defaults to targetHost).
 * @param {number} [options.timeoutMs=30000] Deadline for first stdout byte; 0 disables.
 * @param {string|object} [options.shell] Shell override (path or { executable, args }).
 * @param {object} [options.env] Extra environment variables merged over process.env.
 * @param {string} [options.cwd] Working directory for the child.
 * @returns {Duplex} stream usable as ssh2's `sock`.
 */
export function createProxyCommandStream(options) {
    const config = normalizeOptions(options);
    return new ProxyCommandStream(config);
}

export default createProxyCommandStream;
