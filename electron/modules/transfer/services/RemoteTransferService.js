// electron/modules/transfer/services/RemoteTransferService.js
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import {
    ensureSftp,
} from '../../../services/ssh/SSHConnectionPool.js';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';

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
        stream.on('error', reject);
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
    const safePath = String(remotePath).replace(/"/g, '\\"');
    const cmd = `sha256sum "${safePath}" 2>/dev/null`;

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
export async function uploadFile(localPath, remotePath, onProgress, taskCtl, options = {}) {
    const sftp = options.sftp || await ensureSftp();
    if (taskCtl?.cancelled) throw new Error('CANCELLED');
    if (taskCtl?.filePaused) throw new Error('FILE_PAUSED');
    if (taskCtl?.paused) throw new Error('PAUSED');
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;

    const partPath = `${remotePath}.part`;
    const localStat = fs.statSync(localPath);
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
export async function downloadFile(remotePath, localPath, onProgress, taskCtl, options = {}) {
    const sftp = options.sftp || await ensureSftp();
    if (taskCtl?.cancelled) throw new Error('CANCELLED');
    if (taskCtl?.filePaused) throw new Error('FILE_PAUSED');
    if (taskCtl?.paused) throw new Error('PAUSED');
    const { resume = true, verify = true, conflictAction = 'overwrite' } = options;

    const partPath = `${localPath}.part`;

    const parentDir = path.dirname(localPath);
    if (!fs.existsSync(parentDir)) {
        fs.mkdirSync(parentDir, { recursive: true });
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
        fs.writeFileSync(localPath, Buffer.alloc(0));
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
    fs.renameSync(partPath, localPath);

    if (onProgress) onProgress(total, total);
    return { sourceHash };
}

// ============================================================
// 远端路径判断 / 删除
// ============================================================
export async function remoteExists(remotePath) {
    const sftp = options.sftp || await ensureSftp();
    return new Promise((resolve) => {
        sftp.stat(remotePath, (err) => resolve(!err));
    });
}

export async function remoteIsDirectory(remotePath) {
    const sftp = options.sftp || await ensureSftp();
    return new Promise((resolve) => {
        sftp.stat(remotePath, (err, stats) => {
            if (err) resolve(false);
            else resolve(stats.isDirectory());
        });
    });
}

// 🔥 走 agent
export async function removeRemote(remotePath) {
    const cmd = `rm -rf "${String(remotePath).replace(/"/g, '\\"')}"`;
    const result = await executeCommand(cmd, { background: false, timeout: 120000 });
    return result;
}

// 🔥 走 agent
async function execRemote(command) {
    return executeCommand(command, { background: false, timeout: 120000 });
}
