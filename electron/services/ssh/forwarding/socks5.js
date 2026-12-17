// electron/services/ssh/forwarding/socks5.js
//
// 纯 Node 的 SOCKS5（RFC 1928）CONNECT 握手辅助，可选 RFC 1929 用户名/密码认证。
// 本模块不依赖 Electron，也不依赖 SSH 客户端：真正建立目标连接的动作由调用方
// 通过 `connect({ host, port, atyp })` 注入，因此可以直接用本地 socket 对做测试。
//
// 支持范围：
//   - 方法协商：0x00（无认证）；规则提供 username 时使用 0x02（用户名/密码）
//   - 命令：仅 CONNECT（0x01）；其他命令回复 0x07
//   - 地址类型：IPv4、域名（原样交给 SSH 服务器解析，即远端 DNS）、IPv6
//   - 握手数据任意分片；CONNECT 请求之后紧跟的应用数据会 unshift 回 socket
//   - 目标连接失败时按常见错误映射为合适的 SOCKS5 回复码
//   - 握手超时、客户端中途断开都会以 Socks5Error 结束并清理定时器
//
// 不负责：BIND/UDP ASSOCIATE、GSSAPI 等其它认证方式。

import { timingSafeEqual } from 'node:crypto';

export const SOCKS5_VERSION = 0x05;

export const SOCKS5_AUTH_METHOD = Object.freeze({
    NONE: 0x00,
    USERNAME_PASSWORD: 0x02,
    NO_ACCEPTABLE: 0xff,
});

export const SOCKS5_COMMAND = Object.freeze({
    CONNECT: 0x01,
});

export const SOCKS5_ATYP = Object.freeze({
    IPV4: 0x01,
    DOMAIN: 0x03,
    IPV6: 0x04,
});

export const SOCKS5_REPLY = Object.freeze({
    SUCCEEDED: 0x00,
    GENERAL_FAILURE: 0x01,
    NOT_ALLOWED: 0x02,
    NETWORK_UNREACHABLE: 0x03,
    HOST_UNREACHABLE: 0x04,
    CONNECTION_REFUSED: 0x05,
    TTL_EXPIRED: 0x06,
    COMMAND_NOT_SUPPORTED: 0x07,
    ADDRESS_TYPE_NOT_SUPPORTED: 0x08,
});

export const DEFAULT_SOCKS5_HANDSHAKE_TIMEOUT_MS = 30000;

const REPLY_WRITE_TIMEOUT_MS = 1000;

export class Socks5Error extends Error {
    constructor(message, code = 'SOCKS5_ERROR', options) {
        super(message, options);
        this.name = 'Socks5Error';
        this.code = code;
    }
}

/** 生成 SOCKS5 回复；BND.ADDR 固定为 0.0.0.0、BND.PORT 为 0（RFC 允许）。 */
export function buildSocks5Reply(replyCode) {
    const code = Number.isInteger(replyCode) ? replyCode & 0xff : SOCKS5_REPLY.GENERAL_FAILURE;
    return Buffer.from([
        SOCKS5_VERSION,
        code,
        0x00,
        SOCKS5_ATYP.IPV4,
        0x00, 0x00, 0x00, 0x00,
        0x00, 0x00,
    ]);
}

/** 把 16 字节 IPv6 转成标准压缩文本（例如 2001:db8::1）。 */
export function formatIPv6(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length !== 16) {
        throw new TypeError('formatIPv6 需要 16 字节 Buffer');
    }
    const groups = [];
    for (let i = 0; i < 16; i += 2) groups.push(buffer.readUInt16BE(i));

    let bestStart = -1;
    let bestLen = 0;
    for (let i = 0; i < 8;) {
        if (groups[i] !== 0) {
            i += 1;
            continue;
        }
        let j = i;
        while (j < 8 && groups[j] === 0) j += 1;
        if (j - i >= 2 && j - i > bestLen) {
            bestStart = i;
            bestLen = j - i;
        }
        i = j;
    }

    if (bestLen === 0) return groups.map((g) => g.toString(16)).join(':');
    const left = groups.slice(0, bestStart).map((g) => g.toString(16)).join(':');
    const right = groups.slice(bestStart + bestLen).map((g) => g.toString(16)).join(':');
    return `${left}::${right}`;
}

function formatEndpoint(host, port) {
    const text = String(host || '');
    return text.includes(':') && !text.startsWith('[') ? `[${text}]:${port}` : `${text}:${port}`;
}

function normalizeAuth(auth) {
    if (!auth || typeof auth !== 'object') return null;
    const username = typeof auth.username === 'string' ? auth.username : '';
    const password = typeof auth.password === 'string' ? auth.password : '';
    if (!username) return null;
    if (Buffer.byteLength(username, 'utf8') > 255 || Buffer.byteLength(password, 'utf8') > 255) {
        throw new Socks5Error('SOCKS5 用户名或密码超过 255 字节', 'SOCKS5_PROTOCOL');
    }
    return { username, password };
}

function credentialsEqual(actualBuffer, expected) {
    const expectedBuffer = Buffer.from(String(expected ?? ''), 'utf8');
    if (!Buffer.isBuffer(actualBuffer) || actualBuffer.length !== expectedBuffer.length) return false;
    try {
        return timingSafeEqual(actualBuffer, expectedBuffer);
    } catch (_) {
        return false;
    }
}

/**
 * 在 socket 上按字节读取；缓存已到达但尚未消费的数据，支持任意分片。
 * 读完 CONNECT 请求后调用方 pause()，再通过 remaining() 取回多读的字节。
 */
function createSocketReader(socket) {
    let buffer = Buffer.alloc(0);
    let ended = false;
    let failure = null;
    let waiting = null;
    let detached = false;

    const closedError = () => new Socks5Error('SOCKS5 连接在握手完成前关闭', 'SOCKS5_CLOSED');

    const settleWaiting = () => {
        if (!waiting) return;
        const current = waiting;
        if (buffer.length >= current.need) {
            waiting = null;
            const out = Buffer.from(buffer.subarray(0, current.need));
            buffer = buffer.subarray(current.need);
            current.resolve(out);
            return;
        }
        if (failure || ended) {
            waiting = null;
            current.reject(failure || closedError());
        }
    };

    const onData = (chunk) => {
        if (!chunk || !chunk.length) return;
        buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
        settleWaiting();
    };
    const onEnd = () => {
        ended = true;
        settleWaiting();
    };
    const onClose = () => {
        ended = true;
        settleWaiting();
    };
    const onError = (err) => {
        failure = new Socks5Error(`SOCKS5 握手读取出错：${err?.message || err}`, 'SOCKS5_IO', { cause: err });
        settleWaiting();
    };

    socket.on('data', onData);
    socket.on('end', onEnd);
    socket.on('close', onClose);
    socket.on('error', onError);

    return {
        readExactly(n) {
            if (n === 0) return Promise.resolve(Buffer.alloc(0));
            if (buffer.length >= n) {
                const out = Buffer.from(buffer.subarray(0, n));
                buffer = buffer.subarray(n);
                return Promise.resolve(out);
            }
            if (failure || ended) return Promise.reject(failure || closedError());
            if (waiting) return Promise.reject(new Socks5Error('SOCKS5 读取状态异常', 'SOCKS5_PROTOCOL'));
            return new Promise((resolve, reject) => {
                waiting = { need: n, resolve, reject };
            });
        },
        remaining() {
            return buffer;
        },
        detach() {
            if (detached) return;
            detached = true;
            socket.removeListener('data', onData);
            socket.removeListener('end', onEnd);
            socket.removeListener('close', onClose);
            socket.removeListener('error', onError);
        },
    };
}

/** 把数据写入 socket，最多等待 timeoutMs；socket 已断开时直接返回。 */
function writeBuffer(socket, buffer, timeoutMs = REPLY_WRITE_TIMEOUT_MS) {
    return new Promise((resolve) => {
        if (!socket || socket.destroyed || socket.writable === false) {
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
            socket.removeListener('close', done);
            socket.removeListener('error', done);
            resolve();
        };
        timer = setTimeout(done, timeoutMs);
        timer.unref?.();
        socket.once('close', done);
        socket.once('error', done);
        try {
            socket.write(buffer, () => done());
        } catch (_) {
            done();
        }
    });
}

function mapConnectError(err) {
    const code = String(err?.code || '').toUpperCase();
    const text = String(err?.message || err || '').toLowerCase();
    if (code === 'ECONNREFUSED' || text.includes('econnrefused') || text.includes('connection refused') || text.includes('connect failed')) {
        return SOCKS5_REPLY.CONNECTION_REFUSED;
    }
    if (code === 'EHOSTUNREACH' || text.includes('ehostunreach') || text.includes('no route to host') || text.includes('host unreachable')) {
        return SOCKS5_REPLY.HOST_UNREACHABLE;
    }
    if (code === 'ENETUNREACH' || text.includes('enetunreach') || text.includes('network is unreachable')) {
        return SOCKS5_REPLY.NETWORK_UNREACHABLE;
    }
    if (text.includes('timed out') || text.includes('timeout') || text.includes('超时')) {
        return SOCKS5_REPLY.HOST_UNREACHABLE;
    }
    if (text.includes('administratively prohibited') || text.includes('not permitted') || text.includes('permission denied')) {
        return SOCKS5_REPLY.NOT_ALLOWED;
    }
    return SOCKS5_REPLY.GENERAL_FAILURE;
}

/**
 * 完成一次 SOCKS5 CONNECT 协商并建立目标连接。
 *
 * @param {import('node:stream').Duplex} socket 本地客户端 TCP socket
 * @param {object} options
 * @param {{ username: string, password?: string } | null} [options.auth] 启用 RFC 1929 认证
 * @param {(target: { host: string, port: number, atyp: number }) => Promise<import('node:stream').Duplex>} options.connect
 * @param {number} [options.timeoutMs] 握手阶段超时（0 表示关闭）
 * @returns {Promise<{ stream: import('node:stream').Duplex, target: { host: string, port: number, atyp: number } }>}
 *
 * 成功时：已向客户端发送成功回复，socket 保持 paused 状态，多读的应用数据已 unshift
 * 回 socket；调用方负责 pipe 并在失败时销毁 socket。抛错时：能回复的错误已尽量回复。
 */
export async function handleSocks5Connect(socket, options = {}) {
    if (!socket || typeof socket.on !== 'function' || typeof socket.write !== 'function') {
        throw new TypeError('handleSocks5Connect 需要可读写的 socket');
    }
    if (typeof options.connect !== 'function') {
        throw new TypeError('handleSocks5Connect 需要 connect 回调');
    }
    const auth = normalizeAuth(options.auth);
    const connect = options.connect;
    const rawTimeout = Number(options.timeoutMs);
    const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout >= 0
        ? rawTimeout
        : DEFAULT_SOCKS5_HANDSHAKE_TIMEOUT_MS;

    const reader = createSocketReader(socket);

    let timer = null;
    let timeoutPromise = null;
    let rejectTimeout = null;
    if (timeoutMs > 0) {
        // 预挂 catch，避免超时后无人 await 时产生 unhandledRejection。
        timeoutPromise = new Promise((_, reject) => {
            rejectTimeout = reject;
        });
        timeoutPromise.catch(() => {});
        timer = setTimeout(() => {
            try {
                socket.destroy();
            } catch (_) {}
            if (rejectTimeout) rejectTimeout(new Socks5Error(`SOCKS5 握手超时（${timeoutMs}ms）`, 'SOCKS5_TIMEOUT'));
        }, timeoutMs);
        timer.unref?.();
    }

    const read = (n) => (timeoutPromise ? Promise.race([reader.readExactly(n), timeoutPromise]) : reader.readExactly(n));
    const send = (buffer) => writeBuffer(socket, buffer);
    const replyAndThrow = async (replyCode, message, errorCode) => {
        await send(buildSocks5Reply(replyCode));
        throw new Socks5Error(message, errorCode);
    };

    let handshakeFinished = false;
    try {
        // ------------------------------------------------------------
        // 1. 方法协商
        // ------------------------------------------------------------
        const greeting = await read(2);
        if (greeting[0] !== SOCKS5_VERSION) {
            throw new Socks5Error(`不支持的 SOCKS 版本：0x${greeting[0].toString(16)}`, 'SOCKS5_PROTOCOL');
        }
        const methods = await read(greeting[1]);
        const wantAuth = Boolean(auth);
        const wantedMethod = wantAuth ? SOCKS5_AUTH_METHOD.USERNAME_PASSWORD : SOCKS5_AUTH_METHOD.NONE;
        if (!methods.includes(wantedMethod)) {
            await send(Buffer.from([SOCKS5_VERSION, SOCKS5_AUTH_METHOD.NO_ACCEPTABLE]));
            throw new Socks5Error(
                wantAuth ? 'SOCKS5 客户端未提供用户名密码认证方式' : 'SOCKS5 客户端未提供无认证方式',
                'SOCKS5_AUTH',
            );
        }
        await send(Buffer.from([SOCKS5_VERSION, wantedMethod]));

        // ------------------------------------------------------------
        // 2. 可选：用户名/密码认证（RFC 1929）
        // ------------------------------------------------------------
        if (wantAuth) {
            const authHeader = await read(2);
            if (authHeader[0] !== 0x01) {
                await send(Buffer.from([0x01, 0x01]));
                throw new Socks5Error(`不支持的用户名密码认证版本：0x${authHeader[0].toString(16)}`, 'SOCKS5_AUTH');
            }
            const usernameBuffer = await read(authHeader[1]);
            const passwordLength = (await read(1))[0];
            const passwordBuffer = await read(passwordLength);
            const usernameOk = credentialsEqual(usernameBuffer, auth.username);
            const passwordOk = credentialsEqual(passwordBuffer, auth.password);
            if (!usernameOk || !passwordOk) {
                await send(Buffer.from([0x01, 0x01]));
                throw new Socks5Error('SOCKS5 用户名或密码错误', 'SOCKS5_AUTH');
            }
            await send(Buffer.from([0x01, 0x00]));
        }

        // ------------------------------------------------------------
        // 3. CONNECT 请求
        // ------------------------------------------------------------
        const request = await read(4);
        if (request[0] !== SOCKS5_VERSION) {
            throw new Socks5Error(`不支持的 SOCKS 版本：0x${request[0].toString(16)}`, 'SOCKS5_PROTOCOL');
        }
        const command = request[1];
        const addressType = request[3];
        if (command !== SOCKS5_COMMAND.CONNECT) {
            await replyAndThrow(
                SOCKS5_REPLY.COMMAND_NOT_SUPPORTED,
                `不支持的 SOCKS5 命令：0x${command.toString(16)}（仅支持 CONNECT）`,
                'SOCKS5_COMMAND_NOT_SUPPORTED',
            );
        }

        let host;
        if (addressType === SOCKS5_ATYP.IPV4) {
            const bytes = await read(4);
            host = bytes.join('.');
        } else if (addressType === SOCKS5_ATYP.DOMAIN) {
            const length = (await read(1))[0];
            if (length === 0) {
                await replyAndThrow(SOCKS5_REPLY.GENERAL_FAILURE, 'SOCKS5 目标域名为空', 'SOCKS5_PROTOCOL');
            }
            const bytes = await read(length);
            host = bytes.toString('utf8');
            // 域名交给远端 SSH 服务器解析；这里只做最基本的合法性检查。
            if (!host || /[\u0000-\u001f\u007f]/.test(host)) {
                await replyAndThrow(SOCKS5_REPLY.GENERAL_FAILURE, 'SOCKS5 目标域名无效', 'SOCKS5_PROTOCOL');
            }
        } else if (addressType === SOCKS5_ATYP.IPV6) {
            const bytes = await read(16);
            host = formatIPv6(bytes);
        } else {
            await replyAndThrow(
                SOCKS5_REPLY.ADDRESS_TYPE_NOT_SUPPORTED,
                `不支持的 SOCKS5 地址类型：0x${addressType.toString(16)}`,
                'SOCKS5_ADDRESS_NOT_SUPPORTED',
            );
        }
        const portBuffer = await read(2);
        const port = portBuffer.readUInt16BE(0);
        if (port === 0) {
            await replyAndThrow(SOCKS5_REPLY.GENERAL_FAILURE, 'SOCKS5 目标端口无效（0）', 'SOCKS5_PROTOCOL');
        }

        // 请求已完整读取：暂停 socket，防止应用数据被继续读走；握手超时不再覆盖连接阶段。
        socket.pause();
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        const target = { host, port, atyp: addressType };

        // ------------------------------------------------------------
        // 4. 通过注入的 connect 建立到目标的通道（通常是 ssh.forwardOut）
        // ------------------------------------------------------------
        let stream;
        try {
            stream = await connect(target);
        } catch (err) {
            const reply = mapConnectError(err);
            await send(buildSocks5Reply(reply));
            throw new Socks5Error(
                `SOCKS5 连接目标 ${formatEndpoint(host, port)} 失败：${err?.message || err}`,
                'SOCKS5_CONNECT_FAILED',
                { cause: err },
            );
        }
        if (!stream || typeof stream.on !== 'function' || typeof stream.pipe !== 'function') {
            await send(buildSocks5Reply(SOCKS5_REPLY.GENERAL_FAILURE));
            throw new Socks5Error('SOCKS5 目标连接未返回可用通道', 'SOCKS5_CONNECT_FAILED');
        }

        await send(buildSocks5Reply(SOCKS5_REPLY.SUCCEEDED));

        // 成功：把多读的字节放回 socket，交由调用方 pipe。
        const leftover = reader.remaining();
        reader.detach();
        handshakeFinished = true;
        if (leftover.length > 0) {
            try {
                socket.unshift(leftover);
            } catch (_) {
                // 客户端已半关闭等极端情况：无法放回时丢弃剩余字节，不影响已建立的通道。
            }
        }
        return { stream, target };
    } catch (err) {
        if (err instanceof Socks5Error) throw err;
        throw new Socks5Error(`SOCKS5 握手失败：${err?.message || err}`, 'SOCKS5_PROTOCOL', { cause: err });
    } finally {
        if (timer) {
            clearTimeout(timer);
            timer = null;
        }
        if (!handshakeFinished) reader.detach();
    }
}
