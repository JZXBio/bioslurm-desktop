// electron/ipc/fileViewer.js
import { ipcMain } from 'electron';
import { getSshClient, getConnectedStatus, ensureSftp } from '../services/ssh/SSHConnectionPool.js';
import { executeCommand } from '../services/ssh/SSHCommandExecutor.js';
import { getAgentClient } from '../services/ssh/AgentClient.js';

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

function getMimeType(fileName) {
    const ext = String(fileName).split('.').pop()?.toLowerCase() || '';
    const map = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', pdf: 'application/pdf' };
    return map[ext] || 'application/octet-stream';
}

const MAX_TEXT_SIZE = 512 * 1024;
const MAX_BINARY_SIZE = 50 * 1024 * 1024;
const AUTO_READ_LIMIT = 64 * 1024;
// SFTP 不可用时，二进制文件走 Agent/EXEC base64 回退的大小上限。
// base64 会整块放进一帧/一段 stdout，过大时内存与解析开销不可控，这里保守限制。
const MAX_FALLBACK_BINARY_SIZE = 16 * 1024 * 1024;
// SFTP 建链（子系统请求）可能无响应，超时后走 Agent/EXEC 回退
const SFTP_ATTEMPT_TIMEOUT_MS = 6000;
// 降级读取（Agent fs.readFileBase64 / EXEC base64）单次超时
const FALLBACK_READ_TIMEOUT_MS = 120000;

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

// ============================================================
// 通用工具
// ============================================================
function toError(error) {
    return error instanceof Error ? error : new Error(String(error || '未知错误'));
}

function getReadyAgent() {
    try {
        const agent = getAgentClient();
        return agent && agent.isReady() ? agent : null;
    } catch (_) {
        return null;
    }
}

// SFTP 优先；不可用 / 超时 / 读取出错时由调用方降级到 Agent / EXEC。
// 注意：ensureSftp 本身没有超时，SFTP 子系统不响应时这里兜底。
async function getSftp() {
    const sshClient = getSshClient();
    if (!sshClient || !getConnectedStatus()) throw new Error('未连接到服务器');
    let timer = null;
    try {
        return await Promise.race([
            ensureSftp(),
            new Promise((_, reject) => {
                timer = setTimeout(
                    () => reject(new Error(`SFTP 连接超时 (${SFTP_ATTEMPT_TIMEOUT_MS}ms)`)),
                    SFTP_ATTEMPT_TIMEOUT_MS
                );
            }),
        ]);
    } finally {
        if (timer) clearTimeout(timer);
    }
}

function sftpStat(sftp, remotePath) {
    return new Promise((resolve, reject) => {
        sftp.stat(remotePath, (err, s) => (err ? reject(err) : resolve(s)));
    });
}

// 统一 stat 形状：{ size, mode, mtime, isDirectory, isFile, isSymbolicLink, source }
function normalizeSftpStat(stat) {
    return {
        size: Number(stat?.size) || 0,
        mode: Number(stat?.mode) || 0,
        mtime: stat?.mtime ? Number(stat.mtime) * 1000 : 0,
        isDirectory: typeof stat?.isDirectory === 'function' ? stat.isDirectory() : false,
        isFile: typeof stat?.isFile === 'function' ? stat.isFile() : false,
        isSymbolicLink: typeof stat?.isSymbolicLink === 'function' ? stat.isSymbolicLink() : false,
    };
}

function normalizeAgentStat(stat) {
    const mtime = stat?.mtime ? Date.parse(stat.mtime) : NaN;
    return {
        size: Number(stat?.size) || 0,
        mode: Number(stat?.mode) || 0,
        mtime: Number.isFinite(mtime) ? mtime : 0,
        isDirectory: stat?.isDirectory === true,
        isFile: stat?.isFile === true,
        isSymbolicLink: stat?.isSymbolicLink === true,
    };
}

// stat 输出：优先 "size mode(hex) mtime"，退化到 "size type-text"（兼容非 GNU stat）
function parseExecStatOutput(stdout) {
    const text = String(stdout || '').trim();
    if (!text) throw new Error('stat 未返回内容');

    const primary = text.match(/^(\d+)\s+([0-9a-fA-F]+)\s+(\d+)$/);
    if (primary) {
        const size = parseInt(primary[1], 10);
        const mode = parseInt(primary[2], 16);
        const mtime = parseInt(primary[3], 10) * 1000;
        const type = mode & 0o170000;
        return {
            size: Number.isFinite(size) ? size : 0,
            mode: Number.isFinite(mode) ? mode : 0,
            mtime: Number.isFinite(mtime) ? mtime : 0,
            isDirectory: type === 0o040000,
            isFile: type === 0o100000,
            isSymbolicLink: type === 0o120000,
        };
    }

    const fallback = text.match(/^(\d+)\s+(.+)$/);
    if (fallback) {
        const size = parseInt(fallback[1], 10);
        const kind = fallback[2].trim().toLowerCase();
        return {
            size: Number.isFinite(size) ? size : 0,
            mode: 0,
            mtime: 0,
            isDirectory: kind === 'directory',
            isFile: kind === 'regular file' || kind === 'regular empty file',
            isSymbolicLink: kind === 'symbolic link',
        };
    }

    throw new Error(`无法解析 stat 输出: ${text.slice(0, 120)}`);
}

async function execStatRemote(remotePath) {
    const quoted = shellQuote(remotePath);
    const errors = [];
    for (const format of ['%s %f %Y', '%s %F']) {
        try {
            const res = await executeCommand(`LC_ALL=C stat -c '${format}' -- ${quoted}`, {
                background: false,
                timeout: 30000,
            });
            const stdout = String(res?.stdout || '').trim();
            if (res && res.success !== false && res.code === 0 && stdout) {
                return { ...parseExecStatOutput(stdout), source: 'exec' };
            }
            errors.push(String(res?.stderr || res?.error || '').trim() || `stat 退出码 ${res?.code ?? '未知'}`);
        } catch (error) {
            errors.push(toError(error).message);
        }
    }
    throw new Error(`stat 失败: ${errors.join('；')}`);
}

// stat 回退链：SFTP → Agent fsStat → EXEC stat
async function statRemoteFile(remotePath) {
    let sftpError;
    try {
        const sftp = await getSftp();
        const raw = await sftpStat(sftp, remotePath);
        return { ...normalizeSftpStat(raw), source: 'sftp' };
    } catch (error) {
        sftpError = toError(error);
        console.warn(`⚠️ [FileViewer][SFTP] stat 失败，尝试 Agent/EXEC 降级: ${remotePath} - ${sftpError.message}`);
    }

    let agentError = null;
    const agent = getReadyAgent();
    if (agent) {
        try {
            const raw = await agent.fsStat(remotePath);
            console.log(`✅ [FileViewer][Agent] stat 成功: ${remotePath}`);
            return { ...normalizeAgentStat(raw), source: 'agent' };
        } catch (error) {
            agentError = toError(error);
            console.warn(`⚠️ [FileViewer][Agent] stat 失败，尝试 EXEC 降级: ${remotePath} - ${agentError.message}`);
        }
    } else {
        console.warn(`⚠️ [FileViewer][Agent] 未就绪，跳过 stat 降级: ${remotePath}`);
    }

    try {
        const stat = await execStatRemote(remotePath);
        console.log(`✅ [FileViewer][EXEC] stat 成功: ${remotePath}`);
        return stat;
    } catch (error) {
        const execError = toError(error);
        console.error(
            `❌ [FileViewer] stat 全部失败: ${remotePath} `
            + `(SFTP: ${sftpError.message}; Agent: ${agentError ? agentError.message : '未就绪'}; EXEC: ${execError.message})`
        );
        throw new Error(
            `无法读取文件信息（SFTP: ${sftpError.message}；Agent: ${agentError ? agentError.message : '未就绪'}；EXEC: ${execError.message}）`
        );
    }
}

// base64 -w0 为 GNU 写法；老系统不支持时退化为普通 base64（解码前会去掉空白）
function isBase64OptionError(stderrText) {
    return /base64/i.test(String(stderrText || ''))
        && /(invalid|illegal|unrecognized|unknown|bad).*option|option.*(invalid|illegal|unrecognized|unknown)|usage/i
            .test(String(stderrText || ''));
}

async function runExecBase64Command(buildCommand) {
    let lastError = null;
    for (const variant of ['gnu', 'portable']) {
        const command = buildCommand(variant);
        let res;
        try {
            res = await executeCommand(command, { background: false, timeout: FALLBACK_READ_TIMEOUT_MS });
        } catch (error) {
            lastError = toError(error);
            continue;
        }
        if (!res || res.success === false) {
            lastError = new Error(String(res?.error || res?.stderr || '').trim() || 'EXEC 读取命令执行失败');
            continue;
        }
        const stderrText = String(res.stderr || '').trim();
        if (res.code === 0 && !stderrText) {
            return Buffer.from(String(res.stdout || '').replace(/\s+/g, ''), 'base64');
        }
        lastError = new Error(stderrText || `EXEC 读取命令退出码 ${res.code}`);
        if (variant === 'gnu' && res.code !== 0 && isBase64OptionError(stderrText)) {
            console.warn(`⚠️ [FileViewer][EXEC] base64 -w0 不可用，尝试可移植写法: ${stderrText}`);
            continue;
        }
        break;
    }
    throw lastError || new Error('EXEC base64 读取失败');
}

// 整文件 base64 读取（避免超长行 / 二进制内容污染输出）
function execReadFullBase64(remotePath) {
    const quoted = shellQuote(remotePath);
    return runExecBase64Command((variant) => (
        variant === 'gnu'
            ? `LC_ALL=C base64 -w0 -- ${quoted}`
            : `LC_ALL=C base64 -- ${quoted}`
    ));
}

// 区间 base64 读取：只读 [start, start+length)，不整文件读入，避免大文件卡顿/爆内存
function execReadRangeBase64(remotePath, start, length) {
    const quoted = shellQuote(remotePath);
    const from = Math.max(0, Number(start) || 0) + 1; // tail -c 偏移是 1-based
    const safeLength = Math.max(0, Number(length) || 0);
    return runExecBase64Command((variant) => {
        const encoder = variant === 'gnu' ? 'base64 -w0' : 'base64';
        return `tail -c +${from} -- ${quoted} | head -c ${safeLength} | ${encoder}`;
    });
}

function cancelActiveEntry(entry) {
    if (!entry) return;
    entry.cancelled = true;
    if (entry.readStream) {
        try { entry.readStream.destroy(); } catch (_) {}
    }
}

// SFTP 流式读取（带进度事件，可取消）
async function readRemoteFileWithProgress({ sender, requestId, remotePath, totalSize }) {
    let entry = null;
    try {
        const sftp = await getSftp();
        let total;
        if (typeof totalSize === 'number' && totalSize >= 0) {
            total = totalSize;
        } else {
            const stat = await sftpStat(sftp, remotePath);
            if (stat?.isDirectory && stat.isDirectory()) throw new Error('这是一个目录');
            total = Number(stat?.size) || 0;
        }
        try { sender.send('file-viewer:progress', { requestId, loaded: 0, total }); } catch (_) {}

        return await new Promise((resolve, reject) => {
            const chunks = []; let loaded = 0; let lastSentAt = 0; const THROTTLE_MS = 80;
            const readStream = sftp.createReadStream(remotePath);
            entry = { readStream, cancelled: false };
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
                if (activeReads.get(requestId) === entry) activeReads.delete(requestId);
                if (entry.cancelled) return reject(new Error('CANCELLED'));
                reject(err);
            });
            readStream.on('end', () => {
                if (activeReads.get(requestId) === entry) activeReads.delete(requestId);
                if (entry.cancelled) return reject(new Error('CANCELLED'));
                try { sender.send('file-viewer:progress', { requestId, loaded: total, total }); } catch (_) {}
                resolve({ buffer: Buffer.concat(chunks), size: total });
            });
        });
    } catch (e) {
        if (entry && activeReads.get(requestId) === entry) activeReads.delete(requestId);
        throw e;
    }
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

// 降级整文件读取：Agent fs.readFileBase64 → EXEC base64（进度 0 → 完成，可取消）
async function readFullFileViaFallback({ sender, requestId, remotePath, fileSize }) {
    const entry = { readStream: null, cancelled: false, fallback: true };
    activeReads.set(requestId, entry);
    try {
        try { sender.send('file-viewer:progress', { requestId, loaded: 0, total: fileSize }); } catch (_) {}

        let buffer = null;
        let agentError = null;
        const agent = getReadyAgent();
        if (agent) {
            try {
                const res = await agent.fsReadFileBase64(remotePath, FALLBACK_READ_TIMEOUT_MS);
                buffer = Buffer.from(String(res?.base64 || ''), 'base64');
                console.log(`✅ [FileViewer][Agent] 读取成功: ${remotePath} (${buffer.length} 字节)`);
            } catch (error) {
                agentError = toError(error);
                console.warn(`⚠️ [FileViewer][Agent] 读取失败，尝试 EXEC 降级: ${remotePath} - ${agentError.message}`);
            }
        } else {
            console.log(`ℹ️ [FileViewer][Agent] 未就绪，走 EXEC 读取: ${remotePath}`);
        }

        if (entry.cancelled) throw new Error('CANCELLED');

        if (!buffer) {
            try {
                buffer = await execReadFullBase64(remotePath);
                console.log(`✅ [FileViewer][EXEC] 读取成功: ${remotePath} (${buffer.length} 字节)`);
            } catch (error) {
                const execMessage = toError(error).message;
                throw new Error(
                    `降级读取失败（Agent: ${agentError ? agentError.message : '未就绪'}；EXEC: ${execMessage}）`
                );
            }
        }

        if (entry.cancelled) throw new Error('CANCELLED');
        try { sender.send('file-viewer:progress', { requestId, loaded: buffer.length, total: fileSize }); } catch (_) {}
        return { buffer, size: fileSize };
    } catch (error) {
        if (entry.cancelled) throw new Error('CANCELLED');
        throw error;
    } finally {
        if (activeReads.get(requestId) === entry) activeReads.delete(requestId);
    }
}

// 整文件读取回退链：SFTP 流式 → Agent/EXEC base64
async function readFullFileWithFallback({ sender, requestId, remotePath, fileSize, preferSftp = true, maxFallbackSize = 0 }) {
    const knownSize = Number.isFinite(fileSize) && fileSize >= 0 ? fileSize : 0;
    let sftpError = null;

    if (preferSftp) {
        try {
            return await readRemoteFileWithProgress({ sender, requestId, remotePath, totalSize: knownSize });
        } catch (error) {
            if (error?.message === 'CANCELLED') throw error;
            sftpError = toError(error);
            console.warn(`⚠️ [FileViewer][SFTP] 读取失败，尝试 Agent/EXEC 降级: ${remotePath} - ${sftpError.message}`);
        }
    } else {
        console.log(`ℹ️ [FileViewer][SFTP] SFTP 不可用，直接走 Agent/EXEC 降级读取: ${remotePath}`);
    }

    if (maxFallbackSize > 0 && knownSize > maxFallbackSize) {
        const reasonPrefix = sftpError
            ? `SFTP 读取失败（${sftpError.message}）`
            : 'SFTP 不可用';
        throw new Error(
            `${reasonPrefix}，文件大小 ${formatSize(knownSize)} 超过降级读取上限 ${formatSize(maxFallbackSize)}`
        );
    }

    try {
        return await readFullFileViaFallback({ sender, requestId, remotePath, fileSize: knownSize });
    } catch (error) {
        if (error?.message === 'CANCELLED') throw error;
        const fallbackMessage = toError(error).message;
        throw new Error(sftpError ? `${fallbackMessage}；SFTP: ${sftpError.message}` : fallbackMessage);
    }
}

// 区间读取回退链：SFTP 区间读 → EXEC tail/head/base64
async function readRemoteRangeWithFallback(remotePath, start, length, { preferSftp = true } = {}) {
    const safeLength = Math.max(0, Number(length) || 0);
    if (safeLength === 0) return Buffer.alloc(0);

    let sftpError = null;
    if (preferSftp) {
        try {
            return await readRemoteFileRange(remotePath, start, safeLength);
        } catch (error) {
            sftpError = toError(error);
            console.warn(
                `⚠️ [FileViewer][SFTP] 区间读取失败，尝试 EXEC 降级: ${remotePath} [${start}+${safeLength}] - ${sftpError.message}`
            );
        }
    } else {
        console.log(`ℹ️ [FileViewer][SFTP] SFTP 不可用，直接走 EXEC 区间读取: ${remotePath} [${start}+${safeLength}]`);
    }

    try {
        const buffer = await execReadRangeBase64(remotePath, start, safeLength);
        console.log(`✅ [FileViewer][EXEC] 区间读取成功: ${remotePath} [${start}+${safeLength}] (${buffer.length} 字节)`);
        return buffer;
    } catch (error) {
        const execMessage = toError(error).message;
        throw new Error(
            sftpError
                ? `区间读取失败（EXEC: ${execMessage}；SFTP: ${sftpError.message}）`
                : `区间读取失败（EXEC: ${execMessage}）`
        );
    }
}

function cancelRead(requestId) {
    const entry = activeReads.get(requestId);
    if (!entry) return false;
    cancelActiveEntry(entry);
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
            // wc 走 EXEC，不依赖 SFTP
            const res = await executeCommand(`LC_ALL=C wc -l -- ${shellQuote(remotePath)}`, { background: false, timeout: 30000 });
            const lines = parseInt(String(res?.stdout || '').trim().split(/\s+/)[0], 10);
            if (isNaN(lines)) {
                const reason = String(res?.stderr || res?.error || '').trim() || 'wc 未返回行数';
                console.warn(`⚠️ [FileViewer][EXEC] 统计行数失败: ${remotePath} - ${reason}`);
                return { success: false, error: reason };
            }
            return { success: true, lines };
        } catch (error) {
            console.warn(`⚠️ [FileViewer][EXEC] 统计行数异常: ${remotePath} - ${error.message}`);
            return { success: false, error: error.message };
        }
    });

    // 大文件虚拟滚动按区间读取
    ipcMain.handle('file-viewer:read-range', async (event, remotePath, start, length) => {
        try {
            if (!remotePath) return { success: false, error: '路径不能为空' };
            const remoteStat = await statRemoteFile(remotePath);
            if (remoteStat.isDirectory) return { success: false, error: '这是一个目录' };
            const totalSize = remoteStat.size || 0;

            const safeStart = Math.max(0, Math.min(Number(start) || 0, totalSize));
            const safeLength = Math.max(0, Math.min(Number(length) || 0, totalSize - safeStart));

            if (safeLength === 0) {
                return { success: true, text: '', actualStart: safeStart, actualLength: 0, startLineNo: 1 };
            }

            let startLineNo = 1;
            if (safeStart > 0) {
                try {
                    const wcRes = await executeCommand(`LC_ALL=C head -c ${safeStart} -- ${shellQuote(remotePath)} 2>/dev/null | wc -l`, { background: false, timeout: 30000 });
                    const count = parseInt(String(wcRes?.stdout || '0').trim(), 10);
                    startLineNo = (isNaN(count) ? 0 : count) + 1;
                } catch (e) {
                    startLineNo = 1;
                }
            }

            const buffer = await readRemoteRangeWithFallback(remotePath, safeStart, safeLength, {
                preferSftp: remoteStat.source === 'sftp',
            });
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

            const remoteStat = await statRemoteFile(remotePath);
            if (remoteStat.isDirectory) return { success: false, error: '这是一个目录' };

            const totalSize = remoteStat.size || 0;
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
            const cmd = `LC_ALL=C tail -n +${safeLine} -- ${shellQuote(remotePath)} | head -c ${targetBytes}`;

            const res = await executeCommand(cmd, {
                background: false,
                timeout: 60000,
            });

            const text = res?.stdout || '';
            const stderrText = String(res?.stderr || '').trim();
            if (!text && (res?.success === false || stderrText)) {
                const reason = stderrText || res?.error || '读取失败';
                console.warn(`⚠️ [FileViewer][EXEC] 按行读取失败: ${remotePath} line=${safeLine} - ${reason}`);
                return { success: false, error: `按行读取失败: ${reason}` };
            }
            if (remoteStat.source !== 'sftp') {
                console.log(`ℹ️ [FileViewer][EXEC] 按行读取（SFTP 不可用，stat=${remoteStat.source}）: ${remotePath} line=${safeLine}`);
            }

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

    ipcMain.handle('file-viewer:stat', async (_event, remotePath) => {
        try {
            if (!remotePath) return { success: false, error: '路径不能为空' };
            const remoteStat = await statRemoteFile(remotePath);
            return {
                success: true,
                size: Number(remoteStat.size) || 0,
                mtime: Number(remoteStat.mtime) || 0,
                isDirectory: Boolean(remoteStat.isDirectory),
                source: remoteStat.source || '',
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('file-viewer:read-text', async (event, remotePath, mode = 'full') => {
        const requestId = nextRequestId();
        try {
            if (!remotePath) return { success: false, error: '路径不能为空', requestId };
            const remoteStat = await statRemoteFile(remotePath);
            if (remoteStat.isDirectory) return { success: false, error: '这是一个目录', requestId };
            const fileSize = remoteStat.size || 0;
            const preferSftp = remoteStat.source === 'sftp';

            if (mode === 'head' || mode === 'tail') {
                if (fileSize <= AUTO_READ_LIMIT) {
                    const { buffer, size } = await readFullFileWithFallback({
                        sender: event.sender, requestId, remotePath, fileSize, preferSftp,
                    });
                    return { success: true, text: buffer.toString('utf8'), size, mode: 'full', headSize: size, startLineNo: 1, requestId };
                }
                let start = mode === 'head' ? 0 : Math.max(0, fileSize - AUTO_READ_LIMIT);
                let length = AUTO_READ_LIMIT;
                try { event.sender.send('file-viewer:progress', { requestId, loaded: 0, total: length }); } catch (_) {}

                let startLineNo = 1;
                if (mode === 'tail' && start > 0) {
                    try {
                        const wcRes = await executeCommand(`LC_ALL=C head -c ${start} -- ${shellQuote(remotePath)} 2>/dev/null | wc -l`, { background: false, timeout: 30000 });
                        const count = parseInt(String(wcRes?.stdout || '0').trim(), 10);
                        startLineNo = (isNaN(count) ? 0 : count) + 1;
                    } catch (e) {}
                }
                const buffer = await readRemoteRangeWithFallback(remotePath, start, length, { preferSftp });
                try { event.sender.send('file-viewer:progress', { requestId, loaded: buffer.length, total: length }); } catch (_) {}
                return { success: true, text: buffer.toString('utf8'), size: fileSize, mode, headSize: buffer.length, startLineNo, requestId };
            }

            if (fileSize > MAX_TEXT_SIZE) {
                return { success: false, tooLarge: true, size: fileSize, maxSize: MAX_TEXT_SIZE, headSize: AUTO_READ_LIMIT, error: `文件超过 ${formatSize(MAX_TEXT_SIZE)} 上限`, requestId };
            }
            const { buffer, size } = await readFullFileWithFallback({
                sender: event.sender, requestId, remotePath, fileSize, preferSftp,
            });
            return { success: true, text: buffer.toString('utf8'), size, mode: 'full', startLineNo: 1, requestId };
        } catch (error) {
            if (error.message === 'CANCELLED') return { success: false, cancelled: true, requestId };
            return { success: false, error: error.message, requestId };
        }
    });

    ipcMain.handle('file-viewer:read-binary', async (event, remotePath) => {
        const requestId = nextRequestId();
        try {
            if (!remotePath) return { success: false, error: '路径不能为空', requestId };
            const remoteStat = await statRemoteFile(remotePath);
            if (remoteStat.isDirectory) return { success: false, error: '这是一个目录', requestId };
            if (remoteStat.size > MAX_BINARY_SIZE) return { success: false, error: `文件过大`, requestId };

            const { buffer, size } = await readFullFileWithFallback({
                sender: event.sender,
                requestId,
                remotePath,
                fileSize: remoteStat.size || 0,
                preferSftp: remoteStat.source === 'sftp',
                maxFallbackSize: MAX_FALLBACK_BINARY_SIZE,
            });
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
            if (!remotePath) return { success: false, error: '路径不能为空', requestId };
            const remoteStat = await statRemoteFile(remotePath);
            if (remoteStat.isDirectory) return { success: false, error: '这是一个目录', requestId };
            const fileSize = remoteStat.size || 0;
            const preferSftp = remoteStat.source === 'sftp';

            if (fileSize <= AUTO_READ_LIMIT) {
                const { buffer, size } = await readFullFileWithFallback({
                    sender: event.sender, requestId, remotePath, fileSize, preferSftp,
                });
                return { success: true, mode: 'full', text: buffer.toString('utf8'), size, headSize: size, startLineNo: 1, requestId };
            }
            // 大文件只读头部 64KB，走 EXEC 区间读取，不整文件读入
            const buffer = await readRemoteRangeWithFallback(remotePath, 0, AUTO_READ_LIMIT, { preferSftp });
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
        for (const entry of activeReads.values()) { cancelActiveEntry(entry); count++; }
        activeReads.clear();
        return { success: true, count };
    });
}

export function cancelAllFileViewerReads() {
    let count = 0;
    for (const entry of activeReads.values()) { cancelActiveEntry(entry); count++; }
    activeReads.clear();
    return count;
}
