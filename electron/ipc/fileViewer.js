// electron/ipc/fileViewer.js
import { ipcMain } from 'electron';
import { getSshClient, getConnectedStatus, ensureSftp } from '../services/ssh/SSHConnectionPool.js';
import { executeCommand } from '../services/ssh/SSHCommandExecutor.js';

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

function getMimeType(fileName) {
    const ext = String(fileName).split('.').pop()?.toLowerCase() || '';
    const map = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', pdf: 'application/pdf' };
    return map[ext] || 'application/octet-stream';
}

const MAX_TEXT_SIZE = 512 * 1024;
const MAX_BINARY_SIZE = 50 * 1024 * 1024;
const AUTO_READ_LIMIT = 64 * 1024;

// 🔥 按行累加读取时的参数
const READ_BLOCK = 64 * 1024;              // 每次 SFTP 读的块大小
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;   // 单次返回总量硬上限（4MB），防超长行无限读

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function validateMagic(buffer, mime) {
    if (!buffer || buffer.length === 0) return null;
    if (mime === 'application/pdf') {
        return buffer.slice(0, 5).toString('ascii') !== '%PDF-' ? '该文件不是有效的 PDF' : null;
    }
    if (mime === 'image/png') {
        if (buffer.length < 8 || buffer[0] !== 0x89 || buffer[1] !== 0x50 || buffer[2] !== 0x4e || buffer[3] !== 0x47) return '该文件不是有效的 PNG';
        return null;
    }
    if (mime === 'image/jpeg') {
        if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return '该文件不是有效的 JPEG';
        return null;
    }
    if (mime === 'image/gif') {
        const head = buffer.slice(0, 6).toString('ascii');
        if (head !== 'GIF87a' && head !== 'GIF89a') return '该文件不是有效的 GIF';
        return null;
    }
    if (mime === 'image/webp') {
        if (buffer.length < 12 || buffer.slice(0, 4).toString('ascii') !== 'RIFF' || buffer.slice(8, 12).toString('ascii') !== 'WEBP') return '该文件不是有效的 WEBP';
        return null;
    }
    if (mime === 'image/bmp') {
        if (buffer.length < 2 || buffer[0] !== 0x42 || buffer[1] !== 0x4d) return '该文件不是有效的 BMP';
        return null;
    }
    return null;
}

let reqSeq = 0;
function nextRequestId() { reqSeq = (reqSeq + 1) % 1000000; return `fv_${Date.now()}_${reqSeq}`; }
const activeReads = new Map();

async function getSftp() {
    const sshClient = getSshClient();
    if (!sshClient || !getConnectedStatus()) throw new Error('未连接到服务器');
    return await ensureSftp();
}

function readRemoteFileWithProgress({ sender, requestId, remotePath }) {
    return new Promise(async (resolve, reject) => {
        let readStream = null;
        try {
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) => sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s))));
            if (stat.isDirectory()) return reject(new Error('这是一个目录'));
            const total = stat.size || 0;
            try { sender.send('file-viewer:progress', { requestId, loaded: 0, total }); } catch (_) {}

            const chunks = []; let loaded = 0; let lastSentAt = 0; const THROTTLE_MS = 80;
            readStream = sftp.createReadStream(remotePath);
            const entry = { readStream, cancelled: false };
            activeReads.set(requestId, entry);

            readStream.on('data', (chunk) => {
                if (entry.cancelled) return;
                chunks.push(chunk); loaded += chunk.length;
                const now = Date.now();
                if (now - lastSentAt >= THROTTLE_MS) {
                    lastSentAt = now;
                    try { sender.send('file-viewer:progress', { requestId, loaded, total }); } catch (_) {}
                }
            });
            readStream.on('error', (err) => {
                activeReads.delete(requestId);
                if (entry.cancelled) return reject(new Error('CANCELLED'));
                reject(err);
            });
            readStream.on('end', () => {
                activeReads.delete(requestId);
                if (entry.cancelled) return reject(new Error('CANCELLED'));
                try { sender.send('file-viewer:progress', { requestId, loaded: total, total }); } catch (_) {}
                resolve({ buffer: Buffer.concat(chunks), size: total });
            });
        } catch (e) { activeReads.delete(requestId); reject(e); }
    });
}

function readRemoteFileRange(remotePath, start, length) {
    return new Promise(async (resolve, reject) => {
        try {
            const sftp = await getSftp();
            const readStream = sftp.createReadStream(remotePath, { start, end: start + length - 1 });
            const chunks = []; let settled = false;
            const finish = () => { if (settled) return; settled = true; resolve(Buffer.concat(chunks)); };
            readStream.on('data', (chunk) => chunks.push(chunk));
            readStream.on('error', (err) => { if (settled) return; settled = true; reject(err); });
            readStream.on('close', finish); readStream.on('end', finish);
        } catch (e) { reject(e); }
    });
}

function cancelRead(requestId) {
    const entry = activeReads.get(requestId);
    if (!entry) return false;
    entry.cancelled = true;
    try { entry.readStream.destroy(); } catch (_) {}
    activeReads.delete(requestId);
    return true;
}

// ============================================================
// 🔥 按行累加读取
//   从 startByte 开始，一行一行往下读，累计内容字节数 >= targetBytes 时停
//   - 每读到一块，找最后一个 '\n'
//   - 有换行：完整行 push 到 parts，剩余作为 carry（下一行开头）
//   - 没换行（超长行）：整块 push 到 parts，继续读这一行的剩余
//   - 累计已确认内容 >= targetBytes → 停（此时 carry 是下一行开头，丢掉）
//   - 到 EOF → 把 carry（最后一行，可能无换行）也 push 进去
// ============================================================
async function readByLinesAtLeast(remotePath, startByte, targetBytes, totalSize) {
    const parts = [];           // 已确认的完整行（或超长行的分段）
    let curBytes = 0;           // parts 累计的 utf8 字节数
    let curByte = startByte;    // 当前读取位置（远端文件字节偏移）
    let carry = '';             // 上一块末尾的不完整行（等待被补全）
    let atEof = false;
    let hitHardLimit = false;

    while (curByte < totalSize) {
        // ---------- 退出条件 ----------
        // 1) 累计已达 targetBytes，且没有未完成的 carry（carry 为空 = 当前块结尾正好在行尾）
        //    carry 非空时，说明还有半行，需要补全再判断
        if (curBytes >= targetBytes && carry === '') break;
        // 2) 硬上限
        if (curBytes >= MAX_TOTAL_BYTES) { hitHardLimit = true; break; }

        // ---------- 读一块 ----------
        const remain = totalSize - curByte;
        const len = Math.min(READ_BLOCK, remain);
        if (len <= 0) break;

        const buf = await readRemoteFileRange(remotePath, curByte, len);
        curByte += len;
        atEof = curByte >= totalSize;

        // ---------- 拼到 carry 后面 ----------
        let text = carry + buf.toString('utf8');
        carry = '';

        // ---------- 找最后一个换行 ----------
        const lastNl = text.lastIndexOf('\n');

        if (lastNl === -1) {
            // 整个 text 无换行（超长行的一段）
            // 整段 push 进去，carry 保持空
            if (text) {
                parts.push(text);
                curBytes += Buffer.byteLength(text, 'utf8');
            }
        } else {
            // 有换行：最后一个换行之前的都是完整行
            const complete = text.slice(0, lastNl + 1);
            carry = text.slice(lastNl + 1);

            if (complete) {
                parts.push(complete);
                curBytes += Buffer.byteLength(complete, 'utf8');
            }
        }

        // 到 EOF 就不再循环
        if (atEof) break;
    }

    // ---------- EOF 处理：carry 是最后一行（可能没有换行） ----------
    if (atEof && carry) {
        parts.push(carry);
        curBytes += Buffer.byteLength(carry, 'utf8');
        carry = '';
    }

    // ---------- 非 EOF 时的 carry 直接丢掉（它不属于本次展示范围） ----------
    // 除非是硬上限触发，且 carry 是超长行的一部分 —— 也丢，避免多吐半行

    const text = parts.join('');
    const shownBytes = curBytes;
    const truncated = !atEof || hitHardLimit;

    return { text, shownBytes, truncated };
}

export function registerFileViewerIpc() {
    // 异步统计总行数
    ipcMain.handle('file-viewer:count-lines', async (event, remotePath) => {
        try {
            if (!remotePath) return { success: false };
            const res = await executeCommand(`wc -l ${shellQuote(remotePath)} 2>/dev/null | awk '{print $1}'`, { background: false, timeout: 30000 });
            const lines = parseInt((res.stdout || '').trim(), 10);
            return isNaN(lines) ? { success: false } : { success: true, lines };
        } catch (error) { return { success: false, error: error.message }; }
    });

    // 大文件虚拟滚动按区间读取
    ipcMain.handle('file-viewer:read-range', async (event, remotePath, start, length) => {
        try {
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) => {
                sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s)));
            });
            const totalSize = stat.size || 0;

            const safeStart = Math.max(0, Math.min(start, totalSize));
            const safeLength = Math.max(0, Math.min(length, totalSize - safeStart));

            if (safeLength === 0) {
                return { success: true, text: '', actualStart: safeStart, actualLength: 0, startLineNo: 1 };
            }

            let startLineNo = 1;
            if (safeStart > 0) {
                try {
                    const wcRes = await executeCommand(`head -c ${safeStart} ${shellQuote(remotePath)} 2>/dev/null | wc -l`, { background: false, timeout: 30000 });
                    startLineNo = (parseInt((wcRes.stdout || '0').trim(), 10) || 0) + 1;
                } catch (e) {
                    startLineNo = 1;
                }
            }

            const buffer = await readRemoteFileRange(remotePath, safeStart, safeLength);
            let text = buffer.toString('utf8');
            let lastNewline = text.lastIndexOf('\n');
            let actualLength = safeLength;

            if (lastNewline !== -1 && safeStart + safeLength < totalSize) {
                text = text.slice(0, lastNewline + 1);
                actualLength = Buffer.byteLength(text, 'utf8');
            } else if (lastNewline === -1) {
                text = buffer.toString('utf8');
                actualLength = buffer.length;
            }

            return {
                success: true,
                text: text,
                actualStart: safeStart,
                actualLength: actualLength,
                startLineNo: startLineNo,
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 按行号读取：从第 N 行开始，一行一行往下累加，
    //   直到累计内容 ≥ length 字节 或 到文件末尾
    // ============================================================
    ipcMain.handle('file-viewer:read-range-by-line', async (event, remotePath, lineNo, length) => {
        try {
            if (!remotePath) return { success: false, error: '路径不能为空' };
            const safeLine = parseInt(lineNo, 10);
            if (isNaN(safeLine) || safeLine < 1) {
                return { success: false, error: '行号必须 >= 1' };
            }
    
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) =>
                sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s)))
            );
            if (stat.isDirectory()) return { success: false, error: '这是一个目录' };
    
            const totalSize = stat.size || 0;
            if (totalSize === 0) {
                return { success: true, text: '', startLineNo: safeLine, truncated: false, size: 0 };
            }
    
            // 目标读取字节数（至少 64KB，最多 4MB）
            const targetBytes = Math.max(
                AUTO_READ_LIMIT,
                Math.min(
                    parseInt(length, 10) || AUTO_READ_LIMIT,
                    MAX_TOTAL_BYTES
                )
            );
    
            // ============================================================
            // 🔥 核心：tail -n +N 直接从第 N 行开始输出，
            //    head -c targetBytes 截断到目标字节数。
            //    只读一次文件，不再 head -n N-1 | wc -c 数前缀。
            //    GNU tail 对大文件会 seek 到末尾附近，比 head 从头扫快。
            // ============================================================
            const cmd = `tail -n +${safeLine} ${shellQuote(remotePath)} 2>/dev/null | head -c ${targetBytes}`;
    
            const res = await executeCommand(cmd, {
                background: false,
                timeout: 60000,
            });
    
            const text = res.stdout || '';
            const shownBytes = Buffer.byteLength(text, 'utf8');
            const truncated = shownBytes >= targetBytes;
    
            return {
                success: true,
                text,
                startLineNo: safeLine,
                truncated,
                size: totalSize,
                shownBytes,
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('file-viewer:read-text', async (event, remotePath, mode = 'full') => {
        const requestId = nextRequestId();
        try {
            if (!remotePath) return { success: false, error: '路径不能为空', requestId };
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) => sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s))));
            if (stat.isDirectory()) return { success: false, error: '这是一个目录', requestId };
            const fileSize = stat.size || 0;

            if (mode === 'head' || mode === 'tail') {
                if (fileSize <= AUTO_READ_LIMIT) {
                    const { buffer, size } = await readRemoteFileWithProgress({ sender: event.sender, requestId, remotePath });
                    return { success: true, text: buffer.toString('utf8'), size, mode: 'full', headSize: size, startLineNo: 1, requestId };
                }
                let start = mode === 'head' ? 0 : Math.max(0, fileSize - AUTO_READ_LIMIT);
                let length = AUTO_READ_LIMIT;
                try { event.sender.send('file-viewer:progress', { requestId, loaded: 0, total: length }); } catch (_) {}

                let startLineNo = 1;
                if (mode === 'tail' && start > 0) {
                    try {
                        const wcRes = await executeCommand(`head -c ${start} ${shellQuote(remotePath)} 2>/dev/null | wc -l`, { background: false, timeout: 30000 });
                        startLineNo = (parseInt((wcRes.stdout || '0').trim(), 10) || 0) + 1;
                    } catch (e) {}
                }
                const buffer = await readRemoteFileRange(remotePath, start, length);
                try { event.sender.send('file-viewer:progress', { requestId, loaded: buffer.length, total: length }); } catch (_) {}
                return { success: true, text: buffer.toString('utf8'), size: fileSize, mode, headSize: buffer.length, startLineNo, requestId };
            }

            if (fileSize > MAX_TEXT_SIZE) {
                return { success: false, tooLarge: true, size: fileSize, maxSize: MAX_TEXT_SIZE, headSize: AUTO_READ_LIMIT, error: `文件超过 ${formatSize(MAX_TEXT_SIZE)} 上限`, requestId };
            }
            const { buffer, size } = await readRemoteFileWithProgress({ sender: event.sender, requestId, remotePath });
            return { success: true, text: buffer.toString('utf8'), size, mode: 'full', startLineNo: 1, requestId };
        } catch (error) {
            if (error.message === 'CANCELLED') return { success: false, cancelled: true, requestId };
            return { success: false, error: error.message, requestId };
        }
    });

    ipcMain.handle('file-viewer:read-binary', async (event, remotePath) => {
        const requestId = nextRequestId();
        try {
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) => sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s))));
            if (stat.isDirectory()) return { success: false, error: '这是一个目录', requestId };
            if (stat.size > MAX_BINARY_SIZE) return { success: false, error: `文件过大`, requestId };

            const { buffer, size } = await readRemoteFileWithProgress({ sender: event.sender, requestId, remotePath });
            const mime = getMimeType(remotePath.split('/').pop() || '');
            const magicError = validateMagic(buffer, mime);
            if (magicError) return { success: false, error: magicError, requestId };
            return { success: true, base64: buffer.toString('base64'), mime, size, requestId };
        } catch (error) {
            if (error.message === 'CANCELLED') return { success: false, cancelled: true, requestId };
            return { success: false, error: error.message, requestId };
        }
    });

    ipcMain.handle('file-viewer:read-auto', async (event, remotePath) => {
        const requestId = nextRequestId();
        try {
            const sftp = await getSftp();
            const stat = await new Promise((res, rej) => sftp.stat(remotePath, (err, s) => (err ? rej(err) : res(s))));
            if (stat.isDirectory()) return { success: false, error: '这是一个目录', requestId };
            const fileSize = stat.size || 0;

            if (fileSize <= AUTO_READ_LIMIT) {
                const { buffer, size } = await readRemoteFileWithProgress({ sender: event.sender, requestId, remotePath });
                return { success: true, mode: 'full', text: buffer.toString('utf8'), size, headSize: size, startLineNo: 1, requestId };
            }
            const buffer = await readRemoteFileRange(remotePath, 0, AUTO_READ_LIMIT);
            return { success: true, mode: 'head', text: buffer.toString('utf8'), size: fileSize, headSize: buffer.length, startLineNo: 1, requestId };
        } catch (error) {
            if (error.message === 'CANCELLED') return { success: false, cancelled: true, requestId };
            return { success: false, error: error.message, requestId };
        }
    });

    ipcMain.handle('file-viewer:cancel', (event, requestId) => {
        if (!requestId) return { success: false };
        return { success: true, cancelled: cancelRead(requestId) };
    });

    ipcMain.handle('file-viewer:cancel-all', () => {
        let count = 0;
        for (const [id, entry] of activeReads) { entry.cancelled = true; try { entry.readStream.destroy(); } catch (_) {} count++; }
        activeReads.clear();
        return { success: true, count };
    });
}

export function cancelAllFileViewerReads() {
    let count = 0;
    for (const [id, entry] of activeReads) { entry.cancelled = true; try { entry.readStream.destroy(); } catch (_) {} count++; }
    activeReads.clear();
    return count;
}