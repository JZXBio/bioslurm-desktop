// electron/modules/transfer/services/RemoteTransferService.js
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
    ensureSftp,
    getSshClient,
} from '../../../services/ssh/SSHConnectionPool.js';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';
import {
    uploadLocalFileViaExec,
    downloadFileViaExec,
    probeRemoteFileSizeViaExec,
    quoteShellArg,
    isAbortLikeError,
} from '../../../services/ssh/connection/execTransfer.js';

// ============================================================
// 读远端文件大小（不存在返回 -1）
// ============================================================
function getRemoteSize(sftp, remotePath) {
    return new Promise((resolve) => {
        sftp.stat(remotePath, (err, stat) => {
            if (err || !stat) return resolve(-1);
            resolve(stat.size || 0);
        });
    });
}

// ============================================================
// 本地文件 sha256
// ============================================================
function localSha256(filePath) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(filePath);
        stream.on('data', (d) => hash.update(d));
        stream.on('error', (e) => {
            const err = new Error(`读取本地文件失败: ${e.message}`);
            err.noFallback = true;
            reject(err);
        });
        stream.on('end', () => resolve(hash.digest('hex')));
    });
}

// ============================================================
// 🔥 远端 sha256 —— 走 agent（executeCommand）
// ============================================================
const MIN_REMOTE_HASH_SPEED = 10 * 1024 * 1024; // conservative 10 MB/s for slow HDD / NFS
const MIN_REMOTE_HASH_TIMEOUT = 120 * 1000;
const MAX_REMOTE_HASH_TIMEOUT = 24 * 60 * 60 * 1000;

export function getRemoteHashTimeoutMs(size) {
    const bytes = Number(size);
    if (!Number.isFinite(bytes) || bytes <= 0) return MIN_REMOTE_HASH_TIMEOUT;
    // Base 120s plus a conservative per-size allowance, capped at 24h.
    const estimated = Math.ceil(bytes / MIN_REMOTE_HASH_SPEED) * 1000 + 60 * 1000;
    return Math.max(MIN_REMOTE_HASH_TIMEOUT, Math.min(estimated, MAX_REMOTE_HASH_TIMEOUT));
}

async function remoteSha256(sftp, remotePath, sizeHint = null) {
    // 单引号转义：路径含空格/单引号/$/反引号时都不会被远端 shell 展开
    const cmd = `sha256sum ${quoteShellArg(remotePath)} 2>/dev/null`;

    let size = Number(sizeHint);
    if (!Number.isFinite(size) || size <= 0) {
        size = await getRemoteSize(sftp, remotePath);
    }
    const timeout = getRemoteHashTimeoutMs(size);

    const result = await executeCommand(cmd, {
        background: false,
        timeout,
    });

    if (!result.success) {
        throw new Error(`sha256sum 失败: ${result.error || '未知错误'}`);
    }
    if (result.code !== 0) {
        throw new Error(`sha256sum 失败: ${(result.stderr || '').trim() || `code ${result.code}`}`);
    }

    const hash = (result.stdout || '').trim().split(/\s+/)[0];
    if (!hash || hash.length !== 64) {
        throw new Error('sha256sum 输出无效');
    }
    return hash;
}

// ============================================================
// 空 sha256（0 字节文件的 sha256）
// ============================================================
const EMPTY_SHA256 = crypto.createHash('sha256').update('').digest('hex');

// ============================================================
// 在远端创建一个空文件
// ============================================================
function remoteTouch(sftp, remotePath) {
    return new Promise((resolve, reject) => {
        const ws = sftp.createWriteStream(remotePath);
        ws.on('close', () => resolve());
        ws.on('error', (err) => reject(err));
        ws.end();
    });
}

// ============================================================
// 上传单文件
// ============================================================
async function uploadFileViaSftp(localPath, remotePath, onProgress, taskCtl, options = {}) {
    const sftp = options.sftp || await ensureSftp();
    if (taskCtl?.cancelled) throw new Error('CANCELLED');
    if (taskCtl?.filePaused) throw new Error('FILE_PAUSED');
    if (taskCtl?.paused) throw new Error('PAUSED');
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;

    const partPath = `${remotePath}.part`;
    let localStat;
    try {
        localStat = fs.statSync(localPath);
    } catch (e) {
        const err = new Error(`读取本地文件失败: ${e.message}`);
        err.noFallback = true;
        throw err;
    }
    const total = localStat.size;

    // 0 字节文件：直接创建空文件
    if (total === 0) {
        console.log(`📄 [uploadFile] 空文件，直接创建: ${remotePath}`);
        await new Promise((r) => sftp.unlink(partPath, () => r()));
        await new Promise((r) => sftp.unlink(remotePath, () => r()));
        try {
            await remoteTouch(sftp, remotePath);
        } catch (e) {
            throw new Error(`创建空文件失败: ${e.message}`);
        }
        if (onProgress) onProgress(0, 0);
        return { sourceHash: EMPTY_SHA256, empty: true };
    }

    // 🔥 冲突处理：目标已存在 + conflictAction=skip → 直接跳过（不做 hash 校验）
    if (resume && conflictAction === 'skip') {
        const existingSize = await getRemoteSize(sftp, remotePath);
        if (existingSize >= 0) {
            console.log(`⏭️ [uploadFile] 跳过（已存在）: ${remotePath}`);
            if (onProgress) onProgress(total, total);
            return { skipped: true, reason: 'conflict-skip' };
        }
    }

    // 1. 本地源 hash
    let sourceHash = null;
    if (verify) {
        sourceHash = await localSha256(localPath);
    }

    // 2. 正式目标已存在 + hash 一致 → 跳过
    if (resume) {
        const existingSize = await getRemoteSize(sftp, remotePath);
        if (existingSize === total && total > 0) {
            if (verify && sourceHash) {
                try {
                    const existingHash = await remoteSha256(sftp, remotePath, total);
                    if (existingHash === sourceHash) {
                        if (onProgress) onProgress(total, total);
                        return { sourceHash, skipped: true };
                    }
                } catch (e) {
                    // hash 拿不到，保守重传
                }
            } else {
                if (onProgress) onProgress(total, total);
                return { sourceHash, skipped: true };
            }
        }
    }

    // 3. 断点起点
    let offset = 0;
    if (resume) {
        const partSize = await getRemoteSize(sftp, partPath);
        if (partSize === -1) {
            offset = 0;
        } else if (partSize > total) {
            await new Promise((r) => sftp.unlink(partPath, () => r()));
            offset = 0;
        } else {
            offset = partSize;
        }
    } else {
        await new Promise((r) => sftp.unlink(partPath, () => r()));
    }

    // 4. 传输
    if (offset < total) {
        await new Promise((resolve, reject) => {
            const readStream = fs.createReadStream(localPath, {
                start: offset,
                highWaterMark: 2 * 1024 * 1024,
            });
            const writeStream = sftp.createWriteStream(partPath, {
                flags: offset > 0 ? 'a' : 'w',
                highWaterMark: 2 * 1024 * 1024,
            });

            if (taskCtl) {
                taskCtl.currentRead = readStream;
                taskCtl.currentWrite = writeStream;
                taskCtl.registerStreams?.(readStream, writeStream);
            }

            let transferred = offset;
            let aborted = false;

            readStream.on('data', (chunk) => {
                if (taskCtl?.cancelled || taskCtl?.paused || taskCtl?.filePaused) {
                    readStream.destroy();
                    try { writeStream.destroy(); } catch (e) {}
                    return;
                }
                if (aborted) return;
                transferred += chunk.length;
                if (onProgress) onProgress(transferred, total);
            });

            readStream.on('error', (err) => {
                if (aborted) return;
                aborted = true;
                taskCtl?.clearStreams?.();
                reject(new Error(`读取失败: ${err.message}`));
            });

            writeStream.on('error', (err) => {
                if (aborted) return;
                aborted = true;
                taskCtl?.clearStreams?.();
                try { readStream.destroy(); } catch (e) {}
                reject(new Error(`上传失败: ${err.message}`));
            });

            writeStream.on('close', () => {
                if (aborted) return;
                taskCtl?.clearStreams?.();
                if (taskCtl?.cancelled) {
                    aborted = true;
                    reject(new Error('CANCELLED'));
                } else if (taskCtl?.filePaused) {
                    aborted = true;
                    reject(new Error('FILE_PAUSED'));
                } else if (taskCtl?.paused) {
                    aborted = true;
                    reject(new Error('PAUSED'));
                } else {
                    resolve();
                }
            });

            readStream.pipe(writeStream);
        });
    }

    // 5. 校验 .part
    if (verify && sourceHash) {
        const partSize = await getRemoteSize(sftp, partPath);
        if (partSize !== total) {
            throw new Error(`.part 大小不符: ${partSize} vs ${total}`);
        }
        const partHash = await remoteSha256(sftp, partPath, total);
        if (partHash !== sourceHash) {
            await new Promise((r) => sftp.unlink(partPath, () => r()));
            throw new Error(`校验失败: 源 ${sourceHash.slice(0, 8)} vs 目标 ${partHash.slice(0, 8)}`);
        }
    }

    // 6. rename
    await new Promise((r) => sftp.unlink(remotePath, () => r()));
    await new Promise((resolve, reject) => {
        sftp.rename(partPath, remotePath, (err) => {
            if (err) reject(new Error(`重命名失败: ${err.message}`));
            else resolve();
        });
    });

    if (onProgress) onProgress(total, total);
    return { sourceHash };
}

// ============================================================
// 下载单文件
// ============================================================
async function downloadFileViaSftp(remotePath, localPath, onProgress, taskCtl, options = {}) {
    const sftp = options.sftp || await ensureSftp();
    if (taskCtl?.cancelled) throw new Error('CANCELLED');
    if (taskCtl?.filePaused) throw new Error('FILE_PAUSED');
    if (taskCtl?.paused) throw new Error('PAUSED');
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;

    const partPath = `${localPath}.part`;

    const parentDir = path.dirname(localPath);
    if (!fs.existsSync(parentDir)) {
        try {
            fs.mkdirSync(parentDir, { recursive: true });
        } catch (e) {
            const err = new Error(`本地创建目录失败: ${e.message}`);
            err.noFallback = true;
            throw err;
        }
    }

    const stat = await new Promise((resolve, reject) => {
        sftp.stat(remotePath, (err, s) => {
            if (err) reject(new Error(`无法读取远端文件信息: ${err.message}`));
            else resolve(s);
        });
    });
    const total = stat.size;

    // 0 字节文件
    if (total === 0) {
        console.log(`📄 [downloadFile] 空文件，直接创建: ${localPath}`);
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (e) {}
        try { if (fs.existsSync(localPath)) fs.unlinkSync(localPath); } catch (e) {}
        try {
            fs.writeFileSync(localPath, Buffer.alloc(0));
        } catch (e) {
            const err = new Error(`写入本地文件失败: ${e.message}`);
            err.noFallback = true;
            throw err;
        }
        if (onProgress) onProgress(0, 0);
        return { sourceHash: EMPTY_SHA256, empty: true };
    }

    // 🔥 冲突处理：本地已存在 + conflictAction=skip → 直接跳过（不做 hash 校验）
    if (resume && conflictAction === 'skip' && fs.existsSync(localPath)) {
        console.log(`⏭️ [downloadFile] 跳过（已存在）: ${localPath}`);
        if (onProgress) onProgress(total, total);
        return { skipped: true, reason: 'conflict-skip' };
    }

    let sourceHash = null;
    if (verify) {
        sourceHash = await remoteSha256(sftp, remotePath, total);
    }

    // 正式目标已存在 + hash 一致 → 跳过
    if (resume && fs.existsSync(localPath)) {
        try {
            const existingSize = fs.statSync(localPath).size;
            if (existingSize === total && total > 0) {
                if (verify && sourceHash) {
                    const existingHash = await localSha256(localPath);
                    if (existingHash === sourceHash) {
                        if (onProgress) onProgress(total, total);
                        return { sourceHash, skipped: true };
                    }
                } else {
                    if (onProgress) onProgress(total, total);
                    return { sourceHash, skipped: true };
                }
            }
        } catch (e) {}
    }

    let offset = 0;
    if (resume) {
        try {
            if (fs.existsSync(partPath)) {
                offset = fs.statSync(partPath).size;
            }
        } catch (e) { offset = 0; }
        if (offset > total) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            offset = 0;
        }
    } else {
        try { fs.unlinkSync(partPath); } catch (e) {}
    }

    if (offset < total) {
        await new Promise((resolve, reject) => {
            const readStream = sftp.createReadStream(remotePath, {
                start: offset,
                highWaterMark: 2 * 1024 * 1024,
            });
            const writeStream = fs.createWriteStream(partPath, {
                flags: offset > 0 ? 'a' : 'w',
                highWaterMark: 2 * 1024 * 1024,
            });

            if (taskCtl) {
                taskCtl.currentRead = readStream;
                taskCtl.currentWrite = writeStream;
                taskCtl.registerStreams?.(readStream, writeStream);
            }

            let transferred = offset;
            let aborted = false;

            readStream.on('data', (chunk) => {
                if (taskCtl?.cancelled || taskCtl?.paused || taskCtl?.filePaused) {
                    readStream.destroy();
                    try { writeStream.destroy(); } catch (e) {}
                    return;
                }
                if (aborted) return;
                transferred += chunk.length;
                if (onProgress) onProgress(transferred, total);
            });

            readStream.on('error', (err) => {
                if (aborted) return;
                aborted = true;
                taskCtl?.clearStreams?.();
                reject(new Error(`读取远端失败: ${err.message}`));
            });

            writeStream.on('error', (err) => {
                if (aborted) return;
                aborted = true;
                taskCtl?.clearStreams?.();
                try { readStream.destroy(); } catch (e) {}
                reject(new Error(`写入本地失败: ${err.message}`));
            });

            writeStream.on('close', () => {
                if (aborted) return;
                taskCtl?.clearStreams?.();
                if (taskCtl?.cancelled) {
                    aborted = true;
                    reject(new Error('CANCELLED'));
                } else if (taskCtl?.filePaused) {
                    aborted = true;
                    reject(new Error('FILE_PAUSED'));
                } else if (taskCtl?.paused) {
                    aborted = true;
                    reject(new Error('PAUSED'));
                } else {
                    resolve();
                }
            });

            readStream.pipe(writeStream);
        });
    }

    if (verify && sourceHash) {
        let partSize = 0;
        try { partSize = fs.statSync(partPath).size; } catch (e) { partSize = 0; }
        if (partSize !== total) {
            throw new Error(`.part 大小不符: ${partSize} vs ${total}`);
        }
        const partHash = await localSha256(partPath);
        if (partHash !== sourceHash) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            throw new Error(`校验失败: 源 ${sourceHash.slice(0, 8)} vs 目标 ${partHash.slice(0, 8)}`);
        }
    }

    try { if (fs.existsSync(localPath)) fs.unlinkSync(localPath); } catch (e) {}
    try {
        fs.renameSync(partPath, localPath);
    } catch (e) {
        const err = new Error(`保存本地文件失败: ${e.message}`);
        err.noFallback = true;
        throw err;
    }

    if (onProgress) onProgress(total, total);
    return { sourceHash };
}

// ============================================================
// SFTP 不可用时的 EXEC 回退（上传 / 下载）
//
// 触发条件：ensureSftp 失败（sftp-server 缺失/权限/超时）、SFTP 通道异常、
// SFTP 读写/校验/重命名失败。取消/暂停/连接变化、本地读写错误不回退。
//
// EXEC 回退语义：
// - 上传：整文件经 exec 通道写 stdin（base64，失败自动换 cat），远端先写
//   `<目标>.part`（helper 内部临时文件 + 校验 + mv 原子落盘），校验 sha256 后
//   再 `mv -f part 目标`；不续传已有 `.part`（从 0 重传），保留 skip/覆盖/校验语义。
// - 下载：经 exec 通道读 stdout 写入本地 `<目标>.part`，校验后 rename 到目标；
//   不续传已有 `.part`（从 0 重传），保留 skip/覆盖/校验语义。
// - 进度/取消/暂停沿用原有 onProgress / taskCtl 约定。
// ============================================================
const EXEC_FALLBACK_TIMEOUT_MS = 30 * 60 * 1000;
const EXEC_FALLBACK_IDLE_TIMEOUT_MS = 60 * 1000;

const NO_EXEC_FALLBACK_PATTERNS = [
    /^CANCELLED$/,
    /^FILE_PAUSED$/,
    /^PAUSED$/,
    /^读取本地文件失败/,
    /^读取失败/,
    /^写入本地失败/,
    /^写入本地文件失败/,
    /^本地/,
];

function shouldFallbackTransferToExec(err) {
    if (!err) return false;
    if (isAbortLikeError(err)) return false;
    if (err.noFallback === true || err.local === true) return false;
    const message = String(err.message || err).trim();
    if (NO_EXEC_FALLBACK_PATTERNS.some((re) => re.test(message))) return false;
    return true;
}

function buildExecFallbackOptions(taskCtl, options = {}) {
    return {
        sshClient: getSshClient(),
        timeoutMs: Number(options.execTimeoutMs) > 0 ? Number(options.execTimeoutMs) : EXEC_FALLBACK_TIMEOUT_MS,
        idleTimeoutMs: Number(options.execIdleTimeoutMs) > 0 ? Number(options.execIdleTimeoutMs) : EXEC_FALLBACK_IDLE_TIMEOUT_MS,
        controlTimeoutMs: 120 * 1000,
        shouldAbort: () => {
            if (taskCtl?.cancelled) return 'CANCELLED';
            if (taskCtl?.filePaused) return 'FILE_PAUSED';
            if (taskCtl?.paused) return 'PAUSED';
            return null;
        },
        logger: {
            log: (...args) => console.log(...args),
            warn: (...args) => console.warn(...args),
            debug: () => {},
        },
    };
}

function checkTaskControl(taskCtl) {
    if (taskCtl?.cancelled) throw new Error('CANCELLED');
    if (taskCtl?.filePaused) throw new Error('FILE_PAUSED');
    if (taskCtl?.paused) throw new Error('PAUSED');
}

async function getRemoteSizeViaExec(remotePath, execOpts) {
    if (!execOpts.sshClient) throw new Error('EXEC 回退不可用: SSH 未连接');
    const probe = await probeRemoteFileSizeViaExec(remotePath, execOpts);
    return probe.exists ? probe.size : -1;
}

async function runRemoteExecCommand(command, timeoutMs, actionLabel) {
    let result;
    try {
        result = await executeCommand(command, { background: false, timeout: timeoutMs });
    } catch (e) {
        throw new Error(`${actionLabel}失败: ${e.message}`);
    }
    if (!result || !result.success) {
        throw new Error(`${actionLabel}失败: ${result?.error || '未知错误'}`);
    }
    if (result.code !== 0) {
        throw new Error(`${actionLabel}失败: ${(result.stderr || '').trim() || `code ${result.code}`}`);
    }
    return result;
}

async function removeRemoteFileViaExec(remotePath) {
    return runRemoteExecCommand(`rm -f -- ${quoteShellArg(remotePath)}`, 30000, '清理远端 .part');
}

async function renameRemoteFileViaExec(src, dst) {
    return runRemoteExecCommand(
        `mv -f -- ${quoteShellArg(src)} ${quoteShellArg(dst)}`,
        120000,
        '重命名远端文件'
    );
}

async function uploadFileViaExecFallback(localPath, remotePath, onProgress, taskCtl, options = {}) {
    checkTaskControl(taskCtl);
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;
    const execOpts = buildExecFallbackOptions(taskCtl, options);
    if (!execOpts.sshClient) throw new Error('EXEC 回退不可用: SSH 未连接');

    let localStat;
    try {
        localStat = fs.statSync(localPath);
    } catch (e) {
        const err = new Error(`读取本地文件失败: ${e.message}`);
        err.noFallback = true;
        throw err;
    }
    const total = localStat.size;
    const partPath = `${remotePath}.part`;
    const report = (transferred, t) => {
        if (onProgress) onProgress(transferred, t || total);
    };
    const uploadTo = (targetPath) => uploadLocalFileViaExec(localPath, targetPath, {
        ...execOpts,
        mode: options.mode ?? 0o644,
        onProgress: report,
    });

    // 0 字节文件：与 SFTP 路径一致，直接创建目标（跳过冲突判断）
    if (total === 0) {
        console.log(`📄 [uploadFile/EXEC] 空文件，直接创建: ${remotePath}`);
        await uploadTo(remotePath);
        if (onProgress) onProgress(0, 0);
        return { sourceHash: EMPTY_SHA256, empty: true, via: 'exec' };
    }

    // 冲突处理：目标已存在 + conflictAction=skip → 直接跳过
    if (resume && conflictAction === 'skip') {
        const existingSize = await getRemoteSizeViaExec(remotePath, execOpts);
        if (existingSize >= 0) {
            console.log(`⏭️ [uploadFile/EXEC] 跳过（已存在）: ${remotePath}`);
            if (onProgress) onProgress(total, total);
            return { skipped: true, reason: 'conflict-skip', via: 'exec' };
        }
    }

    let sourceHash = null;
    if (verify) sourceHash = await localSha256(localPath);

    // 正式目标已存在 + hash 一致 → 跳过
    if (resume) {
        const existingSize = await getRemoteSizeViaExec(remotePath, execOpts);
        if (existingSize === total && total > 0) {
            if (verify && sourceHash) {
                try {
                    const existingHash = await remoteSha256(null, remotePath, total);
                    if (existingHash === sourceHash) {
                        if (onProgress) onProgress(total, total);
                        return { sourceHash, skipped: true, via: 'exec' };
                    }
                } catch (e) {
                    // hash 拿不到，保守重传
                }
            } else {
                if (onProgress) onProgress(total, total);
                return { sourceHash, skipped: true, via: 'exec' };
            }
        }
    }

    checkTaskControl(taskCtl);
    console.log(`📦 [uploadFile/EXEC] 通过 EXEC 通道上传: ${localPath} -> ${remotePath} (${total} 字节)`);
    await uploadTo(partPath);

    checkTaskControl(taskCtl);
    if (verify && sourceHash) {
        const partSize = await getRemoteSizeViaExec(partPath, execOpts);
        if (partSize !== total) {
            await removeRemoteFileViaExec(partPath).catch(() => {});
            throw new Error(`.part 大小不符: ${partSize} vs ${total}`);
        }
        const partHash = await remoteSha256(null, partPath, total);
        if (partHash !== sourceHash) {
            await removeRemoteFileViaExec(partPath).catch(() => {});
            throw new Error(`校验失败: 源 ${sourceHash.slice(0, 8)} vs 目标 ${partHash.slice(0, 8)}`);
        }
    }

    await renameRemoteFileViaExec(partPath, remotePath);
    if (onProgress) onProgress(total, total);
    return { sourceHash, via: 'exec' };
}

async function downloadFileViaExecFallback(remotePath, localPath, onProgress, taskCtl, options = {}) {
    checkTaskControl(taskCtl);
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;
    const execOpts = buildExecFallbackOptions(taskCtl, options);
    if (!execOpts.sshClient) throw new Error('EXEC 回退不可用: SSH 未连接');

    const partPath = `${localPath}.part`;
    const parentDir = path.dirname(localPath);
    if (!fs.existsSync(parentDir)) {
        try {
            fs.mkdirSync(parentDir, { recursive: true });
        } catch (e) {
            const err = new Error(`本地创建目录失败: ${e.message}`);
            err.noFallback = true;
            throw err;
        }
    }

    const probe = await probeRemoteFileSizeViaExec(remotePath, execOpts);
    if (!probe.exists) {
        throw new Error(`无法读取远端文件信息: ${probe.stderr || '文件不存在或无权限'}`);
    }
    const total = probe.size;
    const report = (transferred, t) => {
        if (onProgress) onProgress(transferred, t || total);
    };

    // 0 字节文件
    if (total === 0) {
        console.log(`📄 [downloadFile/EXEC] 空文件，直接创建: ${localPath}`);
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch (e) {}
        try { if (fs.existsSync(localPath)) fs.unlinkSync(localPath); } catch (e) {}
        try {
            fs.writeFileSync(localPath, Buffer.alloc(0));
        } catch (e) {
            const err = new Error(`写入本地文件失败: ${e.message}`);
            err.noFallback = true;
            throw err;
        }
        if (onProgress) onProgress(0, 0);
        return { sourceHash: EMPTY_SHA256, empty: true, via: 'exec' };
    }

    // 冲突处理：本地已存在 + conflictAction=skip → 直接跳过
    if (resume && conflictAction === 'skip' && fs.existsSync(localPath)) {
        console.log(`⏭️ [downloadFile/EXEC] 跳过（已存在）: ${localPath}`);
        if (onProgress) onProgress(total, total);
        return { skipped: true, reason: 'conflict-skip', via: 'exec' };
    }

    let sourceHash = null;
    if (verify) sourceHash = await remoteSha256(null, remotePath, total);

    // 正式目标已存在 + hash 一致 → 跳过
    if (resume && fs.existsSync(localPath)) {
        try {
            const existingSize = fs.statSync(localPath).size;
            if (existingSize === total && total > 0) {
                if (verify && sourceHash) {
                    const existingHash = await localSha256(localPath);
                    if (existingHash === sourceHash) {
                        if (onProgress) onProgress(total, total);
                        return { sourceHash, skipped: true, via: 'exec' };
                    }
                } else {
                    if (onProgress) onProgress(total, total);
                    return { sourceHash, skipped: true, via: 'exec' };
                }
            }
        } catch (e) {
            if (e?.noFallback) throw e;
        }
    }

    checkTaskControl(taskCtl);
    console.log(`📦 [downloadFile/EXEC] 通过 EXEC 通道下载: ${remotePath} -> ${localPath} (${total} 字节)`);
    await downloadFileViaExec(remotePath, partPath, {
        ...execOpts,
        expectedSize: total,
        onProgress: report,
    });

    checkTaskControl(taskCtl);
    if (verify && sourceHash) {
        let partSize = 0;
        try { partSize = fs.statSync(partPath).size; } catch (e) { partSize = 0; }
        if (partSize !== total) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            throw new Error(`.part 大小不符: ${partSize} vs ${total}`);
        }
        const partHash = await localSha256(partPath);
        if (partHash !== sourceHash) {
            try { fs.unlinkSync(partPath); } catch (e) {}
            throw new Error(`校验失败: 源 ${sourceHash.slice(0, 8)} vs 目标 ${partHash.slice(0, 8)}`);
        }
    }

    try { if (fs.existsSync(localPath)) fs.unlinkSync(localPath); } catch (e) {}
    try {
        fs.renameSync(partPath, localPath);
    } catch (e) {
        const err = new Error(`保存本地文件失败: ${e.message}`);
        err.noFallback = true;
        throw err;
    }
    if (onProgress) onProgress(total, total);
    return { sourceHash, via: 'exec' };
}

/**
 * 上传单文件（导出入口）：SFTP 优先；SFTP 不可用/失败时回退 EXEC。
 * options.execFallback === false 可强制禁用回退（保持旧行为）。
 */
export async function uploadFile(localPath, remotePath, onProgress, taskCtl, options = {}) {
    if (options.execFallback === false) {
        return uploadFileViaSftp(localPath, remotePath, onProgress, taskCtl, options);
    }
    let sftpError = null;
    try {
        return await uploadFileViaSftp(localPath, remotePath, onProgress, taskCtl, options);
    } catch (err) {
        sftpError = err;
        if (!shouldFallbackTransferToExec(err)) throw err;
    }
    console.warn(`⚠️ [uploadFile] SFTP 上传失败 (${sftpError.message})，回退 EXEC 通道: ${remotePath}`);
    try {
        const result = await uploadFileViaExecFallback(localPath, remotePath, onProgress, taskCtl, options);
        console.log(`✅ [uploadFile] EXEC 回退上传完成: ${remotePath}`);
        return result;
    } catch (execError) {
        if (!shouldFallbackTransferToExec(execError)) throw execError;
        const combined = new Error(
            `SFTP 与 EXEC 上传均失败: SFTP: ${sftpError.message}; EXEC: ${execError.message}`
        );
        combined.code = 'TRANSFER_FALLBACK_FAILED';
        combined.sftpError = sftpError;
        combined.execError = execError;
        throw combined;
    }
}

/**
 * 下载单文件（导出入口）：SFTP 优先；SFTP 不可用/失败时回退 EXEC。
 * options.execFallback === false 可强制禁用回退（保持旧行为）。
 */
export async function downloadFile(remotePath, localPath, onProgress, taskCtl, options = {}) {
    if (options.execFallback === false) {
        return downloadFileViaSftp(remotePath, localPath, onProgress, taskCtl, options);
    }
    let sftpError = null;
    try {
        return await downloadFileViaSftp(remotePath, localPath, onProgress, taskCtl, options);
    } catch (err) {
        sftpError = err;
        if (!shouldFallbackTransferToExec(err)) throw err;
    }
    console.warn(`⚠️ [downloadFile] SFTP 下载失败 (${sftpError.message})，回退 EXEC 通道: ${remotePath}`);
    try {
        const result = await downloadFileViaExecFallback(remotePath, localPath, onProgress, taskCtl, options);
        console.log(`✅ [downloadFile] EXEC 回退下载完成: ${localPath}`);
        return result;
    } catch (execError) {
        if (!shouldFallbackTransferToExec(execError)) throw execError;
        const combined = new Error(
            `SFTP 与 EXEC 下载均失败: SFTP: ${sftpError.message}; EXEC: ${execError.message}`
        );
        combined.code = 'TRANSFER_FALLBACK_FAILED';
        combined.sftpError = sftpError;
        combined.execError = execError;
        throw combined;
    }
}

// ============================================================
// 远端路径判断 / 删除
// ============================================================
export async function remoteExists(remotePath, options = {}) {
    try {
        const sftp = options.sftp || await ensureSftp();
        return await new Promise((resolve) => {
            sftp.stat(remotePath, (err) => resolve(!err));
        });
    } catch (e) {
        // SFTP 不可用时经 EXEC 探测
        try {
            const r = await executeCommand(
                `[ -e ${quoteShellArg(remotePath)} ] && echo YES || echo NO`,
                { background: false, timeout: 30000 }
            );
            return !!(r && r.success && String(r.stdout || '').includes('YES'));
        } catch (_) {
            return false;
        }
    }
}

export async function remoteIsDirectory(remotePath, options = {}) {
    try {
        const sftp = options.sftp || await ensureSftp();
        return await new Promise((resolve) => {
            sftp.stat(remotePath, (err, stats) => {
                if (err) resolve(false);
                else resolve(stats.isDirectory());
            });
        });
    } catch (e) {
        try {
            const r = await executeCommand(
                `test -d ${quoteShellArg(remotePath)} && echo YES || echo NO`,
                { background: false, timeout: 30000 }
            );
            return !!(r && r.success && String(r.stdout || '').includes('YES'));
        } catch (_) {
            return false;
        }
    }
}

// 🔥 走 agent
export async function removeRemote(remotePath) {
    const cmd = `rm -rf ${quoteShellArg(remotePath)}`;
    const result = await executeCommand(cmd, { background: false, timeout: 120000 });
    return result;
}

// 🔥 走 agent
async function execRemote(command) {
    return executeCommand(command, { background: false, timeout: 120000 });
}
