// electron/services/ssh/connection/zmodemTransfer.js
//
// ZMODEM (rz/sz) support for SSH fallback terminals, built on the pure-JS
// `zmodem2` protocol state machines.
//
// The terminal output stream is scanned for ZMODEM headers (ZRQINIT from `sz`,
// ZRINIT from `rz`). When one is found, protocol bytes are hidden from the
// terminal, the transfer runs in the main process, and normal terminal output
// resumes when the session ends. Received files are always written inside the
// configured download directory with sanitized names (path traversal from remote
// file names is impossible). Sending asks the user to pick local files.
//
// Notes:
//   - Only usable on SSH fallback terminals (raw Buffers). Agent PTY output is
//     decoded as UTF-8 strings, which can corrupt binary ZMODEM payloads.
//   - Terminal input is ignored while a transfer is active; Ctrl+C cancels.
//   - No extra dependencies beyond zmodem2 (MIT, zero runtime deps).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
    Sender,
    Receiver,
    SenderEvent,
    ReceiverEvent,
    Frame,
    Header,
    decodeHeader,
    unescapeByte,
} from 'zmodem2';

const ZPAD = 0x2a;
const ZDLE = 0x18;
const CANCEL_SEQUENCE = Buffer.from([0x18, 0x18, 0x18, 0x18, 0x18]);
const EMPTY = Buffer.alloc(0);
const MAX_TAIL_HOLD = 3;

// Byte sequences that introduce a ZMODEM header:
//   **\x18B  ZHEX     *\x18A  ZBIN     *\x18C  ZBIN32     *\x18B  ZHEX (single ZPAD)
// We accept the single-ZPAD hex form too because zmodem2's header reader does.
export function findZmodemStart(buffer) {
    if (!buffer || buffer.length === 0) return null;
    for (let i = 0; i < buffer.length; i += 1) {
        if (buffer[i] !== ZPAD) continue;
        if (i + 3 < buffer.length
            && buffer[i + 1] === ZPAD
            && buffer[i + 2] === ZDLE
            && buffer[i + 3] === 0x42) {
            return { index: i, markerLen: 4, encoding: 66 };
        }
        if (i + 2 < buffer.length && buffer[i + 1] === ZDLE) {
            const encByte = buffer[i + 2];
            if (encByte === 0x41 || encByte === 0x42 || encByte === 0x43) {
                return {
                    index: i,
                    markerLen: 3,
                    encoding: encByte === 0x41 ? 65 : (encByte === 0x42 ? 66 : 67),
                };
            }
        }
    }
    return null;
}

function matchPatternAtStart(buffer) {
    if (!buffer || buffer.length < 3) return null;
    if (buffer.length >= 4
        && buffer[0] === ZPAD
        && buffer[1] === ZPAD
        && buffer[2] === ZDLE
        && buffer[3] === 0x42) {
        return { markerLen: 4, encoding: 66 };
    }
    if (buffer[0] === ZPAD && buffer[1] === ZDLE) {
        const encByte = buffer[2];
        if (encByte === 0x41 || encByte === 0x42 || encByte === 0x43) {
            return {
                markerLen: 3,
                encoding: encByte === 0x41 ? 65 : (encByte === 0x42 ? 66 : 67),
            };
        }
    }
    return null;
}

const PREFIX_CANDIDATES = [
    [0x2a, 0x2a, 0x18],
    [0x2a, 0x18, 0x41],
    [0x2a, 0x18, 0x42],
    [0x2a, 0x18, 0x43],
    [0x2a, 0x2a],
    [0x2a, 0x18],
    [0x2a],
];

export function zmodemPrefixHoldLength(buffer) {
    if (!buffer || buffer.length === 0) return 0;
    const max = Math.min(MAX_TAIL_HOLD, buffer.length);
    for (let len = max; len >= 1; len -= 1) {
        const suffix = buffer.subarray(buffer.length - len);
        for (const candidate of PREFIX_CANDIDATES) {
            if (candidate.length !== len) continue;
            let same = true;
            for (let i = 0; i < len; i += 1) {
                if (suffix[i] !== candidate[i]) { same = false; break; }
            }
            if (same) return len;
        }
    }
    return 0;
}

// Determine the direction from the first ZMODEM header:
//   ZRINIT (remote `rz` waiting for files) -> send
//   ZRQINIT / ZFILE / ZSINIT / ZDATA (remote `sz`) -> receive
export function peekZmodemDirection(buffer) {
    if (!buffer || buffer.length === 0) return { status: 'need-more' };
    const pattern = matchPatternAtStart(buffer);
    if (!pattern) return { status: 'need-more' };

    let header;
    if (pattern.encoding === 66) {
        const dataSize = Header.readSize(66);
        if (buffer.length < pattern.markerLen + dataSize) return { status: 'need-more' };
        try {
            header = decodeHeader(66, new Uint8Array(buffer.subarray(pattern.markerLen, pattern.markerLen + dataSize)));
        } catch (err) {
            return { status: 'invalid', error: err?.message || 'ZMODEM 头校验失败' };
        }
    } else {
        const rawSize = Header.readSize(pattern.encoding);
        const raw = [];
        let escape = false;
        let i = pattern.markerLen;
        while (raw.length < rawSize && i < buffer.length) {
            const byte = buffer[i];
            i += 1;
            if (escape) {
                raw.push(unescapeByte(byte));
                escape = false;
            } else if (byte === ZDLE) {
                escape = true;
            } else {
                raw.push(byte);
            }
        }
        if (raw.length < rawSize) return { status: 'need-more' };
        try {
            header = decodeHeader(pattern.encoding, Uint8Array.from(raw));
        } catch (err) {
            return { status: 'invalid', error: err?.message || 'ZMODEM 头校验失败' };
        }
    }
    return {
        status: 'ok',
        frame: header.frame,
        direction: header.frame === Frame.ZRINIT ? 'send' : 'receive',
    };
}

export function sanitizeZmodemFileName(rawName, fallback = 'zmodem-file') {
    let name = String(rawName ?? '');
    // Strip any directory component, including Windows and POSIX separators.
    name = name.replace(/\\/g, '/');
    name = name.split('/').filter(Boolean).pop() || '';
    name = name.replace(/[\u0000-\u001f<>:"|?*]/g, '_');
    name = name.replace(/[. ]+$/g, '').trim();
    if (!name || name === '.' || name === '..') name = fallback;
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(name)) {
        name = `_${name}`;
    }
    if (name.length > 160) {
        const ext = path.extname(name).slice(0, 20);
        name = `${name.slice(0, 160 - ext.length)}${ext}`;
    }
    return name || fallback;
}

function formatSize(bytes) {
    const value = Number(bytes) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
    if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
    return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function toBuffer(chunk) {
    if (Buffer.isBuffer(chunk)) return chunk;
    if (chunk instanceof Uint8Array) return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    if (typeof chunk === 'string') return Buffer.from(chunk, 'utf8');
    return EMPTY;
}

function uniqueTargetPath(dir, fileName) {
    const ext = path.extname(fileName);
    const stem = ext ? fileName.slice(0, -ext.length) : fileName;
    let candidate = path.join(dir, fileName);
    let i = 1;
    while (fs.existsSync(candidate) && i < 10000) {
        candidate = path.join(dir, `${stem} (${i})${ext}`);
        i += 1;
    }
    return candidate;
}

export function createZmodemTerminalSession({
    terminalId = null,
    writeRaw,
    emit,
    emitStatus,
    getDownloadDir = () => path.join(os.homedir(), 'Downloads'),
    pickSendFiles = async () => [],
    log = (message) => console.warn(message),
    tailDelayMs = 150,
} = {}) {
    if (typeof writeRaw !== 'function') throw new Error('ZMODEM 需要 writeRaw 回调');
    if (typeof emit !== 'function') throw new Error('ZMODEM 需要 emit 回调');
    const tag = terminalId != null ? `[zmodem:${terminalId}]` : '[zmodem]';
    const status = typeof emitStatus === 'function' ? emitStatus : (text) => emit(Buffer.from(text, 'utf8'));

    let state = 'idle'; // idle | detecting | preparing | receiving | sending
    let disposed = false;
    let pending = EMPTY; // output not yet emitted/consumed while idle/detecting/preparing
    let activeLeftover = EMPTY; // input bytes the protocol state machine could not consume yet
    let tailTimer = null;
    let detecting = false;

    let receiver = null;
    let sender = null;
    let currentReceive = null; // { tempPath, finalPath, fd, bytes, rawName, fileName }
    let currentSend = null; // { path, name, fd, size }
    let sendFiles = [];
    let sendIndex = 0;
    let receivedFiles = [];
    let sentCount = 0;

    const clearTailTimer = () => {
        if (tailTimer) {
            clearTimeout(tailTimer);
            tailTimer = null;
        }
    };

    const emitOutput = (data) => {
        if (!data || data.length === 0 || disposed) return;
        try { emit(Buffer.isBuffer(data) ? data : Buffer.from(data)); } catch (err) {
            log(`${tag} 终端输出失败：${err?.message || err}`);
        }
    };

    const emitLine = (text) => {
        if (disposed) return;
        try { status(text); } catch (_) {}
    };

    const scheduleTailFlush = () => {
        if (tailTimer || pending.length === 0 || detecting) return;
        tailTimer = setTimeout(() => {
            tailTimer = null;
            if (disposed || detecting || state !== 'idle' || pending.length === 0) return;
            const data = pending;
            pending = EMPTY;
            emitOutput(data);
        }, Math.max(1, tailDelayMs));
        tailTimer.unref?.();
    };

    const closeReceiveFile = ({ unlink = false } = {}) => {
        const current = currentReceive;
        if (!current) return;
        currentReceive = null;
        try { if (current.fd != null) fs.closeSync(current.fd); } catch (_) {}
        if (unlink) {
            try { fs.unlinkSync(current.tempPath); } catch (_) {}
        }
    };

    const closeSendFile = () => {
        const current = currentSend;
        if (!current) return;
        currentSend = null;
        try { if (current.fd != null) fs.closeSync(current.fd); } catch (_) {}
    };

    const cleanupAll = ({ unlinkReceive = true } = {}) => {
        closeReceiveFile({ unlink: unlinkReceive });
        closeSendFile();
        receiver = null;
        sender = null;
        pending = EMPTY;
        activeLeftover = EMPTY;
        detecting = false;
        clearTailTimer();
        state = 'idle';
    };

    const sendCancel = () => {
        try { writeRaw(CANCEL_SEQUENCE); } catch (_) {}
    };

    const abortSession = (reason, { sendCan = true } = {}) => {
        const wasActive = state !== 'idle';
        if (sendCan && wasActive) sendCancel();
        cleanupAll({ unlinkReceive: true });
        if (reason) emitLine(`\r\n\x1b[31m${tag} ${reason}\x1b[0m\r\n`);
    };

    const fail = (err) => {
        const message = err?.message || String(err);
        log(`${tag} ${message}`);
        abortSession(`传输失败：${message}`);
    };

    const flushOutgoing = () => {
        const session = state === 'receiving' ? receiver : (state === 'sending' ? sender : null);
        if (!session) return;
        try {
            const outgoing = session.drainOutgoing();
            if (outgoing && outgoing.length) writeRaw(Buffer.from(outgoing));
        } catch (err) {
            log(`${tag} 发送协议数据失败：${err?.message || err}`);
            throw err;
        }
    };

    const writeReceived = (bytes) => {
        if (!currentReceive || currentReceive.fd == null) {
            throw new Error('收到文件数据但当前没有打开的文件');
        }
        const chunk = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        fs.writeSync(currentReceive.fd, chunk);
        currentReceive.bytes += chunk.length;
    };

    const onReceiveFileStart = () => {
        closeReceiveFile({ unlink: true });
        const rawName = receiver.getFileName();
        const fileName = sanitizeZmodemFileName(rawName, 'zmodem-file');
        const dir = String(getDownloadDir() || path.join(os.homedir(), 'Downloads'));
        fs.mkdirSync(dir, { recursive: true });
        const finalPath = uniqueTargetPath(dir, fileName);
        const tempPath = `${finalPath}.part-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const fd = fs.openSync(tempPath, 'wx');
        const size = receiver.getFileSize();
        currentReceive = {
            rawName,
            fileName,
            tempPath,
            finalPath,
            fd,
            bytes: 0,
            size,
            mtime: receiver.getFileMtime(),
        };
        emitLine(`\x1b[36m${tag} 开始接收 ${fileName} (${formatSize(size)})…\x1b[0m\r\n`);
    };

    const onReceiveFileComplete = () => {
        const current = currentReceive;
        if (!current) return;
        currentReceive = null;
        try { if (current.fd != null) fs.closeSync(current.fd); } catch (_) {}
        let target = current.finalPath;
        try {
            if (fs.existsSync(target)) {
                target = uniqueTargetPath(path.dirname(target), current.fileName);
            }
            fs.renameSync(current.tempPath, target);
            if (Number.isFinite(current.mtime) && current.mtime > 0) {
                try {
                    const mtime = new Date(current.mtime);
                    fs.utimesSync(target, mtime, mtime);
                } catch (_) {}
            }
        } catch (err) {
            try { fs.unlinkSync(current.tempPath); } catch (_) {}
            throw err;
        }
        receivedFiles.push({
            name: path.basename(target),
            path: target,
            rawName: current.rawName,
            bytes: current.bytes,
        });
        emitLine(`\x1b[32m${tag} 已保存 ${target} (${formatSize(current.bytes)})\x1b[0m\r\n`);
    };

    const finishReceive = () => {
        const count = receivedFiles.length;
        try { flushOutgoing(); } catch (_) {}
        closeReceiveFile({ unlink: true });
        emitLine(`\x1b[36m${tag} 接收完成，共 ${count} 个文件\x1b[0m\r\n`);
        receiver = null;
        state = 'idle';
        activeLeftover = EMPTY;
    };

    const pumpReceiver = () => {
        const session = receiver;
        if (!session) return;
        try { flushOutgoing(); } catch (_) {}
        let event;
        while ((event = session.pollEvent()) !== null) {
            if (event === ReceiverEvent.FileStart) {
                onReceiveFileStart();
            } else if (event === ReceiverEvent.FileComplete) {
                onReceiveFileComplete();
            } else if (event === ReceiverEvent.SessionComplete) {
                finishReceive();
                return;
            }
        }
        if (state !== 'receiving') return;
        const bytes = session.drainFile();
        if (bytes && bytes.length) writeReceived(bytes);
        try { flushOutgoing(); } catch (err) { throw err; }
    };

    const readSendSlice = (request) => {
        const current = currentSend;
        if (!current || current.fd == null) throw new Error('当前没有待发送文件');
        const length = Math.max(0, Number(request?.len) || 0);
        if (length === 0) return Buffer.alloc(0);
        const buffer = Buffer.alloc(length);
        const read = fs.readSync(current.fd, buffer, 0, length, Number(request.offset) || 0);
        if (read !== length) {
            throw new Error(`读取待发送文件失败：期望 ${length} 字节，实际 ${read} 字节`);
        }
        return buffer;
    };

    const startNextSendFile = () => {
        closeSendFile();
        const file = sendFiles[sendIndex];
        if (!file) return;
        const fd = fs.openSync(file.path, 'r');
        currentSend = { ...file, fd };
        sender.startFile(file.name, file.size, file.mtimeMs);
        emitLine(`\x1b[36m${tag} 开始发送 ${file.name} (${formatSize(file.size)})…\x1b[0m\r\n`);
    };

    const finishSend = () => {
        const count = sentCount;
        try { flushOutgoing(); } catch (_) {}
        closeSendFile();
        emitLine(`\x1b[36m${tag} 发送完成，共 ${count} 个文件\x1b[0m\r\n`);
        sender = null;
        state = 'idle';
        activeLeftover = EMPTY;
    };

    const pumpSender = () => {
        const session = sender;
        if (!session) return;
        let event;
        while ((event = session.pollEvent()) !== null) {
            if (event === SenderEvent.FileComplete || event === SenderEvent.FileSkipped) {
                const name = currentSend?.name || '';
                const skipped = event === SenderEvent.FileSkipped;
                closeSendFile();
                sentCount += 1;
                if (name) {
                    emitLine(skipped
                        ? `\x1b[33m${tag} 远端跳过 ${name}\x1b[0m\r\n`
                        : `\x1b[32m${tag} 已发送 ${name}\x1b[0m\r\n`);
                }
                sendIndex += 1;
                if (sendIndex < sendFiles.length) {
                    startNextSendFile();
                } else {
                    session.finishSession();
                }
            } else if (event === SenderEvent.SessionComplete) {
                finishSend();
                return;
            }
        }
        if (state !== 'sending') return;
        let request;
        while ((request = session.pollFile()) !== null) {
            const chunk = readSendSlice(request);
            session.feedFile(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
            try { flushOutgoing(); } catch (err) { throw err; }
        }
        try { flushOutgoing(); } catch (err) { throw err; }
    };

    const prepareSend = async () => {
        let chosen = [];
        try {
            const result = await pickSendFiles();
            chosen = Array.isArray(result) ? result.filter((p) => typeof p === 'string' && p) : [];
        } catch (err) {
            fail(err);
            return;
        }
        if (disposed) return;
        const files = [];
        for (const filePath of chosen) {
            try {
                const stat = fs.statSync(filePath);
                if (!stat.isFile()) continue;
                files.push({
                    path: filePath,
                    name: path.basename(filePath),
                    size: stat.size,
                    mtimeMs: stat.mtimeMs,
                });
            } catch (err) {
                log(`${tag} 忽略无法读取的文件 ${filePath}：${err?.message || err}`);
            }
        }
        if (files.length === 0) {
            abortSession('已取消发送');
            return;
        }
        const incoming = pending;
        pending = EMPTY;
        sendFiles = files;
        sendIndex = 0;
        sentCount = 0;
        sender = new Sender(false);
        state = 'sending';
        try {
            startNextSendFile();
            const leftover = feedProtocol(incoming);
            if (state !== 'sending') {
                if (leftover && leftover.length) handleOutput(leftover);
            }
        } catch (err) {
            fail(err);
        }
    };

    const startReceiveSession = (initialData) => {
        state = 'receiving';
        receiver = new Receiver();
        currentReceive = null;
        receivedFiles = [];
        activeLeftover = EMPTY;
        emitLine(`\x1b[36m${tag} 检测到 ZMODEM 传输，开始接收…\x1b[0m\r\n`);
        try {
            flushOutgoing();
            const leftover = feedProtocol(initialData);
            if (state !== 'receiving' && leftover && leftover.length) handleOutput(leftover);
        } catch (err) {
            fail(err);
        }
    };

    const startSendSession = (initialData) => {
        state = 'preparing';
        pending = Buffer.from(initialData);
        emitLine(`\x1b[36m${tag} 远端正在等待文件（rz），请选择要发送的文件…\x1b[0m\r\n`);
        prepareSend().catch((err) => fail(err));
    };

    const startSession = (direction, initialData) => {
        if (direction === 'send') startSendSession(initialData);
        else startReceiveSession(initialData);
    };

    function feedProtocol(input) {
        let data = input && input.length ? input : EMPTY;
        if (activeLeftover.length) {
            data = Buffer.concat([activeLeftover, data]);
            activeLeftover = EMPTY;
        }
        let offset = 0;
        let guard = 0;
        while (offset < data.length && (state === 'receiving' || state === 'sending') && guard < 100000) {
            guard += 1;
            const session = state === 'receiving' ? receiver : sender;
            if (!session) break;
            let consumed = 0;
            try {
                consumed = session.feedIncoming(data.subarray(offset));
            } catch (err) {
                fail(err);
                return null;
            }
            if (consumed <= 0) {
                activeLeftover = Buffer.from(data.subarray(offset));
                return null;
            }
            offset += consumed;
            try {
                if (state === 'receiving') pumpReceiver();
                else pumpSender();
            } catch (err) {
                fail(err);
                return null;
            }
        }
        if (state === 'receiving' || state === 'sending') {
            if (offset < data.length) activeLeftover = Buffer.from(data.subarray(offset));
            return null;
        }
        return data.subarray(offset);
    }

    function processIdle() {
        if (disposed) return;
        if (detecting) {
            const peek = peekZmodemDirection(pending);
            if (peek.status === 'need-more') return;
            const data = pending;
            pending = EMPTY;
            detecting = false;
            clearTailTimer();
            if (peek.status === 'invalid') {
                log(`${tag} 忽略无效的 ZMODEM 头：${peek.error || '校验失败'}`);
                if (data.length) emitOutput(data);
                return;
            }
            startSession(peek.direction, data);
            return;
        }

        const match = findZmodemStart(pending);
        if (!match) {
            const hold = zmodemPrefixHoldLength(pending);
            const emitLength = pending.length - hold;
            if (emitLength > 0) {
                const data = pending.subarray(0, emitLength);
                pending = pending.subarray(emitLength);
                emitOutput(data);
            }
            scheduleTailFlush();
            return;
        }
        const prefix = pending.subarray(0, match.index);
        const rest = pending.subarray(match.index);
        pending = EMPTY;
        clearTailTimer();
        if (prefix.length) emitOutput(prefix);
        pending = Buffer.from(rest);
        detecting = true;
        processIdle();
    }

    function handleOutput(chunk) {
        if (disposed) return;
        const input = toBuffer(chunk);
        if (input.length === 0) return;
        try {
            if (state === 'preparing') {
                pending = Buffer.concat([pending, input]);
                return;
            }
            if (state === 'receiving' || state === 'sending') {
                const leftover = feedProtocol(input);
                if (state === 'receiving' || state === 'sending') return;
                if (!leftover || leftover.length === 0) return;
                pending = Buffer.concat([pending, leftover]);
                processIdle();
                return;
            }
            pending = Buffer.concat([pending, input]);
            processIdle();
        } catch (err) {
            fail(err);
        }
    }

    function handleInput(data) {
        if (disposed) return false;
        if (state === 'idle' && !detecting) return false;
        const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? '');
        if (text.includes('\x03')) {
            if (detecting) {
                pending = EMPTY;
                detecting = false;
                clearTailTimer();
                emitLine(`\r\n\x1b[31m${tag} 已取消 ZMODEM\x1b[0m\r\n`);
            } else {
                abortSession('已取消传输');
            }
        }
        // Swallow keyboard input while the protocol owns the stream.
        return true;
    }

    function dispose() {
        if (disposed) return;
        disposed = true;
        closeReceiveFile({ unlink: true });
        closeSendFile();
        receiver = null;
        sender = null;
        pending = EMPTY;
        activeLeftover = EMPTY;
        detecting = false;
        clearTailTimer();
        state = 'idle';
    }

    return {
        handleOutput,
        handleInput,
        dispose,
        getState: () => state,
        getActive: () => state === 'receiving' || state === 'sending' || state === 'preparing' || detecting,
        getReceivedFiles: () => receivedFiles.slice(),
        getDownloadDir,
    };
}

export default createZmodemTerminalSession;
