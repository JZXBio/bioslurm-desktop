// electron/services/ssh/connection/proxyConnector.js
//
// Establish a TCP tunnel to an SSH target through an HTTP CONNECT, SOCKS4/
// SOCKS4a or SOCKS5 proxy, without depending on OpenSSH or native addons.
//
// The module is intentionally pure Node (no Electron, no extra dependencies)
// so it can be unit tested outside the Electron main process and reused by the
// connection pool / ProxyCommand integration.
//
// Usage:
//   const socket = await connectViaProxy({
//       type: 'http',                 // 'http' | 'socks4' | 'socks4a' | 'socks5'
//       proxyHost: '127.0.0.1',
//       proxyPort: 8080,
//       username: 'user',             // optional (HTTP Basic / SOCKS5 / SOCKS4 userid)
//       password: 'secret',           // optional (HTTP Basic / SOCKS5)
//       targetHost: '10.0.0.5',       // IPv4, IPv6 or hostname
//       targetPort: 22,
//       timeoutMs: 15000,             // 0 disables the handshake timeout
//   });
//   // `socket` is a connected net.Socket whose TCP payload now belongs to the
//   // target. It is returned in paused mode so no bytes can be lost between
//   // the handshake and the consumer attaching its 'data' listener; consumers
//   // must call socket.resume() after attaching (ssh2 does this itself), or
//   // simply pass it as `sock` to ssh2's Client.connect().
//
// All failures reject with an Error whose `code` starts with `PROXY_`:
//   PROXY_INVALID_ARGUMENT      invalid options
//   PROXY_UNSUPPORTED           valid request that the protocol cannot carry
//   PROXY_CONNECT_FAILED        could not reach / talk to the proxy at TCP level
//   PROXY_TIMEOUT               overall handshake deadline elapsed
//   PROXY_CLOSED                proxy closed the connection mid-handshake
//   PROXY_HTTP_HEADER_TOO_LARGE HTTP response headers exceeded the limit
//   PROXY_HTTP_PROTOCOL         malformed HTTP proxy response
//   PROXY_HTTP_AUTH             HTTP 407 (bad/missing proxy credentials)
//   PROXY_HTTP_STATUS           other non-2xx HTTP CONNECT response
//   PROXY_SOCKS4_REJECTED       SOCKS4 request denied / target unreachable
//   PROXY_SOCKS5_AUTH           SOCKS5 method negotiation / auth failure
//   PROXY_SOCKS5_REJECTED       SOCKS5 CONNECT reply reported failure
//   PROXY_SOCKS5_PROTOCOL       malformed SOCKS5 response
//
// Proxy passwords are never included in error messages, codes or properties.
import net from 'node:net';
import { Buffer } from 'node:buffer';

export const DEFAULT_PROXY_TIMEOUT_MS = 15000;
export const MAX_HTTP_RESPONSE_HEADER_BYTES = 16 * 1024;
export const MAX_PROXY_HOST_LENGTH = 255;

const HTTP_HEADER_END = Buffer.from('\r\n\r\n', 'latin1');
const HTTP_STATUS_RE = /^HTTP\/\d+(?:\.\d+)?\s+(\d{3})(?:\s+(.*))?$/i;
const SOCKS5_DOMAIN_MAX_BYTES = 255;
const SOCKS5_USERNAME_MAX_BYTES = 255;
const SOCKS5_PASSWORD_MAX_BYTES = 255;

// Aliases accepted for convenience; the canonical types are the values.
const PROXY_TYPE_ALIASES = new Map([
    ['http', 'http'],
    ['http-connect', 'http'],
    ['socks4', 'socks4'],
    ['socks4a', 'socks4a'],
    ['socks5', 'socks5'],
    ['socks5h', 'socks5'],
    ['socks', 'socks5'],
]);

const PROXY_TYPE_LABELS = {
    http: 'HTTP',
    socks4: 'SOCKS4',
    socks4a: 'SOCKS4a',
    socks5: 'SOCKS5',
};

// SOCKS5 CONNECT reply codes (RFC 1928 section 6).
const SOCKS5_REPLY_DESCRIPTIONS = new Map([
    [0x01, '常规 SOCKS 服务器故障'],
    [0x02, '连接被规则集拒绝'],
    [0x03, '网络不可达'],
    [0x04, '主机不可达'],
    [0x05, '连接被拒绝'],
    [0x06, 'TTL 过期'],
    [0x07, '不支持的命令'],
    [0x08, '不支持的地址类型'],
]);

function createProxyError(message, code, cause) {
    const error = new Error(message);
    error.name = 'ProxyConnectionError';
    error.code = code || 'PROXY_ERROR';
    if (cause !== undefined) error.cause = cause;
    return error;
}

function invalidArgument(message) {
    return createProxyError(message, 'PROXY_INVALID_ARGUMENT');
}

function sanitizeForMessage(value, maxLength = 160) {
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

function formatAuthority(host, port) {
    return net.isIPv6(host) ? `[${host}]:${port}` : `${host}:${port}`;
}

function normalizePort(value, label) {
    let port = value;
    if (typeof port === 'string') {
        const trimmed = port.trim();
        port = trimmed === '' ? Number.NaN : Number(trimmed);
    }
    if (typeof port !== 'number' || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw invalidArgument(`${label}必须是 1-65535 之间的整数`);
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

// Strict-but-practical host validation: IPv4/IPv6 literals or DNS-ish names.
// Rejecting whitespace, control characters and shell/HTTP metacharacters keeps
// both the CONNECT authority and the SOCKS address fields well-formed.
function normalizeHost(value, label) {
    if (typeof value !== 'string') throw invalidArgument(`${label}必须是字符串`);
    let host = value.trim();
    if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
    if (!host) throw invalidArgument(`${label}不能为空`);
    if (host.length > MAX_PROXY_HOST_LENGTH) {
        throw invalidArgument(`${label}过长（最多 ${MAX_PROXY_HOST_LENGTH} 个字符）`);
    }
    if (net.isIP(host) !== 0) return host;
    if (host.length > 253) throw invalidArgument(`${label}过长（域名最多 253 个字符）`);
    const labels = (host.endsWith('.') ? host.slice(0, -1) : host).split('.');
    const validLabel = /^[\p{L}\p{N}_](?:[\p{L}\p{N}_-]*[\p{L}\p{N}_])?$/u;
    if (!labels.length || labels.some((part) => !part || part.length > 63 || !validLabel.test(part))) {
        throw invalidArgument(`${label}格式不正确: ${sanitizeForMessage(host, 80)}`);
    }
    return host;
}

function normalizeUsername(value, label) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw invalidArgument(`${label}必须是字符串`);
    if (value.includes('\0')) throw invalidArgument(`${label}不能包含 NUL 字符`);
    return value;
}

function normalizePassword(value, label) {
    if (value === undefined || value === null) return '';
    if (typeof value !== 'string') throw invalidArgument(`${label}必须是字符串`);
    return value;
}

function normalizeOptions(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw invalidArgument('connectViaProxy 参数必须是对象');
    }
    const typeKey = typeof raw.type === 'string' ? raw.type.trim().toLowerCase() : '';
    if (!typeKey) {
        throw invalidArgument('代理类型 type 不能为空（支持 http、socks4、socks5）');
    }
    const proxyType = PROXY_TYPE_ALIASES.get(typeKey);
    if (!proxyType) {
        throw invalidArgument(
            `不支持的代理类型: ${sanitizeForMessage(raw.type, 32)}（支持 http、socks4、socks5）`,
        );
    }

    const proxyHost = normalizeHost(raw.proxyHost, '代理主机 proxyHost');
    const proxyPort = normalizePort(raw.proxyPort, '代理端口 proxyPort');
    const targetHost = normalizeHost(raw.targetHost, '目标主机 targetHost');
    const targetPort = normalizePort(raw.targetPort, '目标端口 targetPort');
    const timeoutMs = normalizeTimeoutMs(raw.timeoutMs, DEFAULT_PROXY_TIMEOUT_MS);
    const username = normalizeUsername(raw.username, '代理用户名 username');
    const password = normalizePassword(raw.password, '代理密码 password');

    const targetIsIp = net.isIP(targetHost) !== 0;
    if (proxyType === 'socks4' || proxyType === 'socks4a') {
        if (targetIsIp && net.isIP(targetHost) === 6) {
            throw createProxyError(
                `SOCKS4 代理不支持 IPv6 目标 (${targetHost})，请改用 SOCKS5 代理`,
                'PROXY_UNSUPPORTED',
            );
        }
    }
    if (!targetIsIp && Buffer.byteLength(targetHost, 'utf8') > SOCKS5_DOMAIN_MAX_BYTES) {
        throw invalidArgument(`目标主机名过长（UTF-8 编码后最多 ${SOCKS5_DOMAIN_MAX_BYTES} 字节）`);
    }
    if (proxyType === 'socks5') {
        if (Buffer.byteLength(username, 'utf8') > SOCKS5_USERNAME_MAX_BYTES) {
            throw invalidArgument(`SOCKS5 用户名过长（UTF-8 编码后最多 ${SOCKS5_USERNAME_MAX_BYTES} 字节）`);
        }
        if (Buffer.byteLength(password, 'utf8') > SOCKS5_PASSWORD_MAX_BYTES) {
            throw invalidArgument(`SOCKS5 密码过长（UTF-8 编码后最多 ${SOCKS5_PASSWORD_MAX_BYTES} 字节）`);
        }
    }

    return {
        proxyType,
        proxyHost,
        proxyPort,
        targetHost,
        targetPort,
        timeoutMs,
        username,
        password,
    };
}

function parseIpv4Bytes(host) {
    const parts = host.split('.');
    if (parts.length !== 4) {
        throw invalidArgument(`无效的 IPv4 地址: ${sanitizeForMessage(host, 80)}`);
    }
    const bytes = Buffer.alloc(4);
    for (let i = 0; i < 4; i += 1) {
        if (!/^\d{1,3}$/.test(parts[i])) {
            throw invalidArgument(`无效的 IPv4 地址: ${sanitizeForMessage(host, 80)}`);
        }
        const value = Number(parts[i]);
        if (value > 255) {
            throw invalidArgument(`无效的 IPv4 地址: ${sanitizeForMessage(host, 80)}`);
        }
        bytes[i] = value;
    }
    return bytes;
}

function parseIpv6Bytes(host) {
    let text = host;
    if (text.startsWith('[') && text.endsWith(']')) text = text.slice(1, -1);
    const zoneIndex = text.indexOf('%');
    if (zoneIndex !== -1) text = text.slice(0, zoneIndex);
    if (!text) throw invalidArgument(`无效的 IPv6 地址: ${sanitizeForMessage(host, 80)}`);

    // Fold an embedded IPv4 tail (e.g. ::ffff:192.0.2.1) into two hex groups.
    let ipv4Tail = null;
    const lastColon = text.lastIndexOf(':');
    if (lastColon !== -1) {
        const tail = text.slice(lastColon + 1);
        if (tail.includes('.')) {
            ipv4Tail = parseIpv4Bytes(tail);
            text = `${text.slice(0, lastColon + 1)}0:0`;
        }
    }

    let groups;
    const doubleColonIndex = text.indexOf('::');
    if (doubleColonIndex !== -1) {
        if (text.indexOf('::', doubleColonIndex + 2) !== -1) {
            throw invalidArgument(`无效的 IPv6 地址: ${sanitizeForMessage(host, 80)}`);
        }
        const left = text.slice(0, doubleColonIndex);
        const right = text.slice(doubleColonIndex + 2);
        const leftGroups = left ? left.split(':') : [];
        const rightGroups = right ? right.split(':') : [];
        const missing = 8 - leftGroups.length - rightGroups.length;
        if (missing < 1) {
            throw invalidArgument(`无效的 IPv6 地址: ${sanitizeForMessage(host, 80)}`);
        }
        groups = [...leftGroups, ...new Array(missing).fill('0'), ...rightGroups];
    } else {
        groups = text.split(':');
    }
    if (groups.length !== 8 || groups.some((group) => !/^[0-9a-fA-F]{1,4}$/.test(group))) {
        throw invalidArgument(`无效的 IPv6 地址: ${sanitizeForMessage(host, 80)}`);
    }

    const bytes = Buffer.alloc(16);
    for (let i = 0; i < 8; i += 1) {
        bytes.writeUInt16BE(Number.parseInt(groups[i], 16), i * 2);
    }
    if (ipv4Tail) ipv4Tail.copy(bytes, 12);
    return bytes;
}

function encodeSocks5Address(host) {
    const ipVersion = net.isIP(host);
    if (ipVersion === 4) {
        return Buffer.concat([Buffer.from([0x01]), parseIpv4Bytes(host)]);
    }
    if (ipVersion === 6) {
        return Buffer.concat([Buffer.from([0x04]), parseIpv6Bytes(host)]);
    }
    const domain = Buffer.from(host, 'utf8');
    if (!domain.length || domain.length > SOCKS5_DOMAIN_MAX_BYTES) {
        throw invalidArgument(`目标主机名过长（UTF-8 编码后最多 ${SOCKS5_DOMAIN_MAX_BYTES} 字节）`);
    }
    return Buffer.concat([Buffer.from([0x03, domain.length]), domain]);
}

// Minimal buffered reader over a net.Socket. It owns the socket's data/error/
// end/close listeners for the duration of the handshake and removes all of them
// in detach(), so no listeners are left on the returned socket.
class SocketReader {
    constructor(socket, createClosedError) {
        this.socket = socket;
        this.createClosedError = createClosedError;
        this.buffer = Buffer.alloc(0);
        this.error = null;
        this.ended = false;
        this.closed = false;
        this.detached = false;
        this._waiter = null;
        this._handlers = {
            data: (chunk) => {
                this.buffer = this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
                this._wake();
            },
            end: () => {
                this.ended = true;
                this._wake();
            },
            close: () => {
                this.closed = true;
                this._wake();
            },
            error: (error) => {
                this.error = error;
                this._wake();
            },
        };
        socket.on('data', this._handlers.data);
        socket.on('end', this._handlers.end);
        socket.on('close', this._handlers.close);
        socket.on('error', this._handlers.error);
    }

    _wake() {
        const waiter = this._waiter;
        if (!waiter) return;
        this._waiter = null;
        waiter();
    }

    _waitForData() {
        if (this.detached || this.error || this.ended || this.closed) return Promise.resolve();
        return new Promise((resolve) => {
            this._waiter = resolve;
        });
    }

    _throwIfUnavailable() {
        if (this.detached) throw this.createClosedError();
        if (this.error) throw this.error;
        if (this.ended || this.closed) throw this.createClosedError();
    }

    async readExact(byteCount) {
        for (;;) {
            if (this.buffer.length >= byteCount) {
                const out = this.buffer.subarray(0, byteCount);
                this.buffer = this.buffer.subarray(byteCount);
                return out;
            }
            this._throwIfUnavailable();
            await this._waitForData();
        }
    }

    async readUntil(delimiter, maxBytes, createOverflowError) {
        for (;;) {
            const endIndex = this.buffer.indexOf(delimiter);
            if (endIndex !== -1) {
                const end = endIndex + delimiter.length;
                if (end > maxBytes) throw createOverflowError();
                const out = this.buffer.subarray(0, end);
                this.buffer = this.buffer.subarray(end);
                return out;
            }
            if (this.buffer.length > maxBytes) throw createOverflowError();
            this._throwIfUnavailable();
            await this._waitForData();
        }
    }

    takeRemaining() {
        const remaining = this.buffer;
        this.buffer = Buffer.alloc(0);
        return remaining;
    }

    detach() {
        if (this.detached) return;
        this.detached = true;
        const { socket, _handlers: handlers } = this;
        socket.removeListener('data', handlers.data);
        socket.removeListener('end', handlers.end);
        socket.removeListener('close', handlers.close);
        socket.removeListener('error', handlers.error);
        // Wake a pending read so the abandoned handshake promise settles too.
        this._wake();
    }
}

async function handshakeHttp(reader, options) {
    const authority = formatAuthority(options.targetHost, options.targetPort);
    const lines = [
        `CONNECT ${authority} HTTP/1.1`,
        `Host: ${authority}`,
        'Proxy-Connection: keep-alive',
    ];
    if (options.username || options.password) {
        const token = Buffer.from(`${options.username}:${options.password}`, 'utf8').toString('base64');
        lines.push(`Proxy-Authorization: Basic ${token}`);
    }
    reader.socket.write(`${lines.join('\r\n')}\r\n\r\n`);

    const rawHeader = await reader.readUntil(
        HTTP_HEADER_END,
        MAX_HTTP_RESPONSE_HEADER_BYTES,
        () => createProxyError(
            `HTTP 代理响应头超过大小限制（${MAX_HTTP_RESPONSE_HEADER_BYTES} 字节）`,
            'PROXY_HTTP_HEADER_TOO_LARGE',
        ),
    );
    const headerText = rawHeader.toString('latin1');
    const statusLine = headerText.split('\r\n', 1)[0] || '';
    const match = HTTP_STATUS_RE.exec(statusLine);
    if (!match) {
        throw createProxyError(
            `HTTP 代理返回了无法识别的响应: "${sanitizeForMessage(statusLine, 120)}"`,
            'PROXY_HTTP_PROTOCOL',
        );
    }
    const status = Number(match[1]);
    const reason = sanitizeForMessage(match[2] || '', 160);
    const detail = reason ? `${status} ${reason}` : String(status);
    // RFC 9110: any 2xx response to CONNECT indicates the tunnel is established.
    if (status >= 200 && status < 300) return;
    if (status === 407) {
        throw createProxyError(
            `HTTP 代理认证失败 (${detail})，请检查代理用户名和密码`,
            'PROXY_HTTP_AUTH',
        );
    }
    if (status >= 500) {
        throw createProxyError(`HTTP 代理无法连接到目标 (${detail})`, 'PROXY_HTTP_STATUS');
    }
    throw createProxyError(`HTTP 代理 CONNECT 被拒绝 (${detail})`, 'PROXY_HTTP_STATUS');
}

async function handshakeSocks4(reader, options, forceSocks4a) {
    const { targetHost, targetPort, username } = options;
    const ipVersion = net.isIP(targetHost);
    if (ipVersion === 6) {
        throw createProxyError(
            `SOCKS4 代理不支持 IPv6 目标 (${targetHost})，请改用 SOCKS5 代理`,
            'PROXY_UNSUPPORTED',
        );
    }
    let useSocks4a = forceSocks4a;
    let ipv4Bytes = null;
    if (ipVersion === 4) {
        ipv4Bytes = parseIpv4Bytes(targetHost);
    } else {
        // Hostnames require SOCKS4a so the proxy resolves the name remotely.
        useSocks4a = true;
    }

    const portBytes = Buffer.alloc(2);
    portBytes.writeUInt16BE(targetPort, 0);
    const userid = Buffer.from(username, 'utf8');
    const chunks = [Buffer.from([0x04, 0x01]), portBytes];
    if (useSocks4a) {
        const domain = Buffer.from(targetHost, 'utf8');
        if (!domain.length || domain.length > SOCKS5_DOMAIN_MAX_BYTES) {
            throw invalidArgument(
                `SOCKS4a 目标主机名过长（UTF-8 编码后最多 ${SOCKS5_DOMAIN_MAX_BYTES} 字节）`,
            );
        }
        // 0.0.0.x with x != 0 marks a SOCKS4a request; 0.0.0.1 is conventional.
        chunks.push(Buffer.from([0x00, 0x00, 0x00, 0x01]), userid, Buffer.from([0x00]), domain, Buffer.from([0x00]));
    } else {
        chunks.push(ipv4Bytes, userid, Buffer.from([0x00]));
    }
    reader.socket.write(Buffer.concat(chunks));

    const reply = await reader.readExact(8);
    const version = reply[0];
    const code = reply[1];
    if (version !== 0x00 && version !== 0x04) {
        throw createProxyError(
            `SOCKS4 代理响应格式错误（VN=0x${version.toString(16).padStart(2, '0')}）`,
            'PROXY_SOCKS4_PROTOCOL',
        );
    }
    if (code === 0x5a) return;
    const hex = `0x${code.toString(16).padStart(2, '0')}`;
    let detail;
    if (code === 0x5b) detail = '请求被拒绝或目标连接失败';
    else if (code === 0x5c) detail = '无法连接到 identd';
    else if (code === 0x5d) detail = 'identd 用户校验失败';
    else detail = '未知错误';
    throw createProxyError(
        `SOCKS4 代理请求失败（code ${code}/${hex}，${detail}）`,
        'PROXY_SOCKS4_REJECTED',
    );
}

function createSocks5ReplyError(replyCode) {
    const hex = `0x${replyCode.toString(16).padStart(2, '0')}`;
    const description = SOCKS5_REPLY_DESCRIPTIONS.get(replyCode) || '未知错误';
    return createProxyError(
        `SOCKS5 代理无法连接到目标（REP=${hex}，${description}）`,
        'PROXY_SOCKS5_REJECTED',
    );
}

async function handshakeSocks5(reader, options) {
    const { targetHost, targetPort, username, password } = options;
    const hasCredentials = username !== '' || password !== '';
    // Offering "no auth" first keeps compatibility with proxies that do not
    // require credentials; RFC 1928 lets the server choose.
    const methods = hasCredentials ? [0x00, 0x02] : [0x00];
    reader.socket.write(Buffer.from([0x05, methods.length, ...methods]));

    const greeting = await reader.readExact(2);
    if (greeting[0] !== 0x05) {
        throw createProxyError(
            `SOCKS5 代理响应格式错误（期望版本 0x05，实际 0x${greeting[0].toString(16).padStart(2, '0')}）`,
            'PROXY_SOCKS5_PROTOCOL',
        );
    }
    const method = greeting[1];
    if (method === 0x02) {
        if (!hasCredentials) {
            throw createProxyError(
                'SOCKS5 代理要求用户名/密码认证，但未提供代理凭据',
                'PROXY_SOCKS5_AUTH',
            );
        }
        const userBytes = Buffer.from(username, 'utf8');
        const passBytes = Buffer.from(password, 'utf8');
        reader.socket.write(Buffer.concat([
            Buffer.from([0x01, userBytes.length]),
            userBytes,
            Buffer.from([passBytes.length]),
            passBytes,
        ]));
        const authReply = await reader.readExact(2);
        if (authReply[0] !== 0x01 && authReply[0] !== 0x05) {
            throw createProxyError(
                `SOCKS5 代理认证响应格式错误（版本 0x${authReply[0].toString(16).padStart(2, '0')}）`,
                'PROXY_SOCKS5_PROTOCOL',
            );
        }
        if (authReply[1] !== 0x00) {
            throw createProxyError(
                `SOCKS5 代理认证失败（status 0x${authReply[1].toString(16).padStart(2, '0')}），请检查代理用户名和密码`,
                'PROXY_SOCKS5_AUTH',
            );
        }
    } else if (method === 0xff) {
        throw createProxyError(
            hasCredentials
                ? 'SOCKS5 代理不接受提供的认证方式（无可用认证方法）'
                : 'SOCKS5 代理要求认证，但未提供用户名/密码',
            'PROXY_SOCKS5_AUTH',
        );
    } else if (method !== 0x00) {
        throw createProxyError(
            `SOCKS5 代理选择了不支持的认证方式（0x${method.toString(16).padStart(2, '0')}）`,
            'PROXY_SOCKS5_PROTOCOL',
        );
    }

    const portBytes = Buffer.alloc(2);
    portBytes.writeUInt16BE(targetPort, 0);
    const address = encodeSocks5Address(targetHost);
    reader.socket.write(Buffer.concat([
        Buffer.from([0x05, 0x01, 0x00]),
        address,
        portBytes,
    ]));

    const head = await reader.readExact(4);
    if (head[0] !== 0x05) {
        throw createProxyError(
            `SOCKS5 代理响应格式错误（期望版本 0x05，实际 0x${head[0].toString(16).padStart(2, '0')}）`,
            'PROXY_SOCKS5_PROTOCOL',
        );
    }
    if (head[1] !== 0x00) throw createSocks5ReplyError(head[1]);
    const addressType = head[3];
    if (addressType === 0x01) {
        await reader.readExact(4 + 2);
    } else if (addressType === 0x04) {
        await reader.readExact(16 + 2);
    } else if (addressType === 0x03) {
        const lengthBuffer = await reader.readExact(1);
        await reader.readExact(lengthBuffer[0] + 2);
    } else {
        throw createProxyError(
            `SOCKS5 代理返回了不支持的地址类型（ATYP=0x${addressType.toString(16).padStart(2, '0')}）`,
            'PROXY_SOCKS5_PROTOCOL',
        );
    }
}

function wrapTransportError(error, { proxyLabel, targetLabel }) {
    const rawMessage = error && error.message ? error.message : String(error || '未知错误');
    const causeCode = error && error.code ? String(error.code) : '';
    const wrapped = createProxyError(
        `无法通过 ${proxyLabel} 连接 ${targetLabel}: ${sanitizeForMessage(rawMessage, 300)}`,
        'PROXY_CONNECT_FAILED',
        error,
    );
    if (causeCode) wrapped.causeCode = causeCode;
    return wrapped;
}

/**
 * Connect to targetHost:targetPort through an HTTP CONNECT / SOCKS4 / SOCKS5
 * proxy and resolve with the tunnelled net.Socket.
 *
 * The returned socket is paused; attach listeners and call resume() (ssh2
 * does this automatically) to start receiving target data.
 */
export async function connectViaProxy(options = {}) {
    const params = normalizeOptions(options);
    const { proxyType, proxyHost, proxyPort, targetHost, targetPort, timeoutMs } = params;
    const proxyLabel = `${PROXY_TYPE_LABELS[proxyType]} 代理 ${formatAuthority(proxyHost, proxyPort)}`;
    const targetLabel = formatAuthority(targetHost, targetPort);

    return new Promise((resolve, reject) => {
        let socket = null;
        let reader = null;
        let timer = null;
        let settled = false;

        const clearTimer = () => {
            if (timer) {
                clearTimeout(timer);
                timer = null;
            }
        };

        const detachReader = () => {
            if (reader) {
                reader.detach();
                reader = null;
            }
        };

        const destroySocketQuietly = () => {
            if (!socket || socket.destroyed) return;
            // Swallow any late error emitted between listener detach and close.
            const swallow = () => {};
            socket.on('error', swallow);
            socket.once('close', () => {
                socket.removeListener('error', swallow);
            });
            socket.destroy();
        };

        const fail = (error) => {
            if (settled) return;
            settled = true;
            clearTimer();
            detachReader();
            const finalError = error && typeof error.code === 'string' && error.code.startsWith('PROXY_')
                ? error
                : wrapTransportError(error, { proxyLabel, targetLabel });
            destroySocketQuietly();
            reject(finalError);
        };

        const succeed = () => {
            if (settled) return;
            if (reader && (reader.error || reader.ended || reader.closed)) {
                fail(reader.error || createProxyError(
                    `${proxyLabel} 在握手完成后立即关闭了连接（目标 ${targetLabel}）`,
                    'PROXY_CLOSED',
                ));
                return;
            }
            settled = true;
            clearTimer();
            // Pause before detaching so no target bytes can slip through the
            // listener hand-off window; anything already buffered is pushed back.
            socket.pause();
            const remaining = reader ? reader.takeRemaining() : Buffer.alloc(0);
            detachReader();
            if (remaining.length > 0) socket.unshift(remaining);
            resolve(socket);
        };

        try {
            socket = net.connect({ host: proxyHost, port: proxyPort });
        } catch (error) {
            fail(error);
            return;
        }

        const closedError = () => createProxyError(
            `${proxyLabel} 在握手完成前关闭了连接（目标 ${targetLabel}）`,
            'PROXY_CLOSED',
        );
        reader = new SocketReader(socket, closedError);

        if (timeoutMs > 0) {
            timer = setTimeout(() => {
                timer = null;
                fail(createProxyError(
                    `通过 ${proxyLabel} 连接 ${targetLabel} 超时（${timeoutMs}ms）`,
                    'PROXY_TIMEOUT',
                ));
            }, timeoutMs);
            if (typeof timer.unref === 'function') timer.unref();
        }

        let handshake;
        if (proxyType === 'http') {
            handshake = handshakeHttp(reader, params);
        } else if (proxyType === 'socks4' || proxyType === 'socks4a') {
            handshake = handshakeSocks4(reader, params, proxyType === 'socks4a');
        } else {
            handshake = handshakeSocks5(reader, params);
        }

        handshake.then(
            () => {
                try {
                    succeed();
                } catch (error) {
                    fail(error);
                }
            },
            fail,
        );
    });
}

export default connectViaProxy;
