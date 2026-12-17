// electron/modules/transfer/services/TransferPlanner.js
import fs from 'fs';
import path from 'path';
import {
    ensureSftp,
} from '../../../services/ssh/SSHConnectionPool.js';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';
import {
    getLocalPlatform,
    sanitizeRelativePath,
    makePathKey,
    isPathTooLong,
    appendIndex,
} from './nameSanitizer.js';
import {
    createSftpGate,
    probeRemoteEntryViaExec,
} from './remotePlannerExec.js';

// SFTP 优先；一次建链失败后在冷却期内直接用 EXEC 探测/规划，避免逐个文件等待 SFTP 超时
const sftpGate = createSftpGate({
    ensureSftp,
    failureCooldownMs: 30 * 1000,
    log: console,
});

// ============================================================
// shell 安全引用
// ============================================================
const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// ============================================================
// 远端路径拼接
// ============================================================
function joinRemote(base, rel) {
    if (!base || base === '/') return '/' + rel.replace(/^\/+/, '');
    return base.replace(/\/+$/, '') + '/' + rel.replace(/^\/+/, '');
}

// ============================================================
// 远端平台探测（缓存，进程内只探一次）
//   BioSlurm 场景远端几乎一定是 Linux
//   非 Linux 也保守按 Linux 处理
// ============================================================
let _remotePlatformCache = null;

async function detectRemotePlatform() {
    if (_remotePlatformCache) return _remotePlatformCache;
    try {
        const result = await executeCommand('uname -s 2>/dev/null || echo UNKNOWN', {
            background: false,
            timeout: 10000,
        });
        const out = (result.stdout || '').trim().toLowerCase();
        _remotePlatformCache = out.includes('linux') ? 'linux' : 'linux';
    } catch (e) {
        _remotePlatformCache = 'linux';
    }
    return _remotePlatformCache;
}

// ============================================================
// 平台感知的"唯一相对路径"解析
//   1. 按目标平台净化
//   2. 同批内重名 → 加 (2)、(3)...
//   3. 只检测"本批内"冲突，本地/远端已有文件交给 conflictAction
//
// @param {string} rawRelPath   原始相对路径（用 / 分隔）
// @param {string} platform     'win' | 'linux'
// @param {Set}    usedPathKeys 已占用的路径 key（makePathKey 生成）
// ============================================================
function resolveUniqueRelPath(rawRelPath, platform, usedPathKeys) {
    // 1. 平台净化
    const { relPath: sanitized, changed, reasons } =
        sanitizeRelativePath(rawRelPath, platform);

    // 2. 拆出目录部分 + 文件名
    const parts = sanitized.split('/').filter(Boolean);
    const dirParts = parts.slice(0, -1);
    const fileName = parts[parts.length - 1] || '_';
    const dirPrefix = dirParts.join('/');

    const buildRel = (name) =>
        dirParts.length > 0 ? `${dirPrefix}/${name}` : name;

    const buildKey = (name) => {
        const rel = buildRel(name);
        return makePathKey(rel, platform);
    };

    // 3. 不冲突 → 直接用
    const key = buildKey(fileName);
    if (!usedPathKeys.has(key)) {
        usedPathKeys.add(key);
        return {
            relPath: buildRel(fileName),
            changed,
            reasons,
        };
    }

    // 4. 冲突 → 加序号
    let n = 2;
    let candidate = fileName;
    let candidateKey = key;
    const MAX_TRY = 10000;

    while (usedPathKeys.has(candidateKey) && n < MAX_TRY) {
        candidate = appendIndex(fileName, n);
        candidateKey = buildKey(candidate);
        n++;
    }

    // 极端兜底：加时间戳
    if (n >= MAX_TRY) {
        candidate = appendIndex(fileName, Date.now());
        candidateKey = buildKey(candidate);
    }

    usedPathKeys.add(candidateKey);

    return {
        relPath: buildRel(candidate),
        changed: true,
        reasons: [...reasons, 'name-conflict'],
    };
}

// ============================================================
// 扫描本地多选顶层项
// ============================================================
export function scanLocalPaths(localPaths) {
    const dirs = [];
    const files = [];

    function walkDir(rootFullPath, relBase, entryId, entryName) {
        let entries;
        try {
            entries = fs.readdirSync(rootFullPath, { withFileTypes: true });
        } catch (e) {
            return;
        }
        for (const entry of entries) {
            const fullPath = path.join(rootFullPath, entry.name);
            const relPath = relBase ? `${relBase}/${entry.name}` : entry.name;

            if (entry.isDirectory()) {
                dirs.push({
                    entryId, entryName, entryIsDir: 1,
                    name: entry.name, relPath, fullPath,
                });
                walkDir(fullPath, relPath, entryId, entryName);
            } else if (entry.isFile()) {
                let st;
                try { st = fs.statSync(fullPath); } catch (e) { continue; }
                files.push({
                    entryId, entryName, entryIsDir: 0,
                    name: entry.name, relPath, fullPath,
                    size: st.size || 0,
                });
            }
        }
    }

    localPaths.forEach((p, idx) => {
        const entryId = `e_${idx}`;

        let st;
        try { st = fs.statSync(p); } catch (e) { return; }
        const baseName = path.basename(p);

        if (st.isDirectory()) {
            dirs.push({
                entryId, entryName: baseName, entryIsDir: 1,
                name: baseName, relPath: baseName, fullPath: p,
            });
            walkDir(p, baseName, entryId, baseName);
        } else if (st.isFile()) {
            files.push({
                entryId, entryName: baseName, entryIsDir: 0,
                name: baseName, relPath: baseName, fullPath: p,
                size: st.size || 0,
            });
        }
    });

    const totalFiles = files.length;
    const totalSize = files.reduce((s, f) => s + (f.size || 0), 0);

    return { dirs, files, totalFiles, totalSize };
}

// ============================================================
// 扫描远端多选顶层项 —— 用 find 一次扫完整个子树
// ============================================================
export async function scanRemotePaths(remotePaths) {
    const dirs = [];
    const files = [];
    // SFTP 优先；不可用/失败时改用 EXEC 探测（find 本身已走 executeCommand，不依赖 SFTP）
    let sftp = await sftpGate.getSftp();

    for (let idx = 0; idx < remotePaths.length; idx++) {
        const p = remotePaths[idx];
        const entryId = `e_${idx}`;

        let entry = null;
        let sftpError = null;
        if (sftp) {
            try {
                const attrs = await new Promise((resolve, reject) => {
                    sftp.stat(p, (err, s) => (err ? reject(err) : resolve(s)));
                });
                entry = {
                    exists: true,
                    isDirectory: attrs.isDirectory(),
                    isFile: attrs.isFile(),
                    size: attrs.size || 0,
                };
            } catch (e) {
                sftpError = e;
            }
        }
        if (!entry) {
            try {
                entry = await probeRemoteEntryViaExec(p, { executeCommand });
            } catch (e) {
                console.warn(`⚠️ [scanRemotePaths] EXEC 探测远端路径失败，跳过: ${p} - ${e.message}`);
                continue;
            }
            if (sftpError && entry.exists) {
                // SFTP stat 报错但 EXEC 能读到：说明 SFTP 通道不可靠，后续直接走 EXEC
                console.warn(`⚠️ [scanRemotePaths] SFTP stat 失败（${sftpError.message}），后续改用 EXEC 探测`);
                sftpGate.markUnavailable(sftpError);
                sftp = null;
            }
        }
        if (!entry.exists) continue;
        const baseName = p.split('/').filter(Boolean).pop() || p;

        if (entry.isDirectory) {
            dirs.push({
                entryId, entryName: baseName, entryIsDir: 1,
                name: baseName, relPath: baseName, fullPath: p,
            });

            // 🔥 用 find 一次扫完整个子树
            //   %y = 类型 (d 目录 / f 文件 / l 链接)
            //   %P = 相对起点的路径
            //   %s = 字节大小
            const cmd = `find ${shellQuote(p)} -mindepth 1 -printf '%y|%P|%s\\n' 2>/dev/null`;
            const result = await executeCommand(cmd, {
                background: false,
                timeout: 300000,
            });

            const out = result.stdout || '';
            const lines = out.split('\n');

            for (const line of lines) {
                if (!line) continue;
                const parts = line.split('|');
                if (parts.length < 3) continue;

                const type = parts[0];
                const relFromBase = parts[1];
                const size = parseInt(parts[2], 10) || 0;

                if (!relFromBase) continue;

                const relPath = `${baseName}/${relFromBase}`;
                const fullPath = `${p}/${relFromBase}`;
                const name = relFromBase.split('/').pop();

                if (type === 'd') {
                    dirs.push({
                        entryId, entryName: baseName, entryIsDir: 1,
                        name, relPath, fullPath,
                    });
                } else if (type === 'f') {
                    files.push({
                        entryId, entryName: baseName, entryIsDir: 0,
                        name, relPath, fullPath, size,
                    });
                }
                // 链接 / 其他类型跳过（不下载不复制）
            }
        } else if (entry.isFile) {
            files.push({
                entryId, entryName: baseName, entryIsDir: 0,
                name: baseName, relPath: baseName, fullPath: p,
                size: entry.size || 0,
            });
        }
    }

    const totalFiles = files.length;
    const totalSize = files.reduce((s, f) => s + (f.size || 0), 0);

    return { dirs, files, totalFiles, totalSize };
}

// ============================================================
// 生成上传 plan（本地 → 远端）
//   远端是 Linux（BioSlurm 场景）：不净化 + 大小写敏感冲突检测
//   远端是 Windows（极少）：净化 + 大小写不敏感冲突检测
//
//   ⚠️ 已改为 async
// ============================================================
export async function buildUploadPlan({ taskId, localPaths, remoteDir, conflictAction = 'overwrite' }) {
    const scan = scanLocalPaths(localPaths);

    // 🔥 目标平台 = 远端平台
    const targetPlatform = await detectRemotePlatform();

    // 🔥 只注册"本批内"路径
    //    远端已有文件的冲突交给 uploadFile 里的 conflictAction 处理
    const usedPathKeys = new Set();
    let existsRemote = null;
    if (conflictAction === 'rename') {
        const sftpClient = await sftpGate.getSftp();
        if (sftpClient) {
            existsRemote = (remotePath) => new Promise((resolve) => {
                sftpClient.stat(remotePath, (error) => {
                    if (!error) {
                        resolve(true);
                        return;
                    }
                    const code = error.code;
                    if (code === 2 || code === 'ENOENT' || /no such file/i.test(String(error.message || ''))) {
                        resolve(false);
                        return;
                    }
                    // 权限/通道异常等无法判断是否真的不存在 → 用 EXEC 再确认，避免重命名冲突时覆盖已有文件
                    probeRemoteEntryViaExec(remotePath, { executeCommand })
                        .then((probe) => resolve(probe.exists))
                        .catch(() => resolve(false));
                });
            });
        } else {
            existsRemote = async (remotePath) => {
                try {
                    const probe = await probeRemoteEntryViaExec(remotePath, { executeCommand });
                    return probe.exists;
                } catch (e) {
                    console.warn(`⚠️ [buildUploadPlan] EXEC 探测远端路径失败（按不存在处理）: ${remotePath} - ${e.message}`);
                    return false;
                }
            };
        }
    }

    // ============================================================
    // 1. 目录：净化 + 占位
    //    目录是 DFS 顺序（父先于子），父目录 key 先注册
    // ============================================================
    const dirRecords = [];
    for (const d of scan.dirs) {
        const { relPath: safeRel } =
            sanitizeRelativePath(d.relPath, targetPlatform);

        // 目录本身注册进 usedPathKeys（防止后面的文件撞目录名）
        usedPathKeys.add(makePathKey(safeRel, targetPlatform));

        const targetPath = joinRemote(remoteDir, safeRel);

        if (isPathTooLong(targetPath, targetPlatform)) {
            console.warn(
                `⚠️ [buildUploadPlan] 远端路径超长，跳过目录: ${targetPath}`
            );
            continue;
        }

        dirRecords.push({
            taskId,
            entryId: d.entryId,
            entryName: d.entryName,
            entryIsDir: d.entryIsDir,
            name: safeRel.split('/').pop(),
            relPath: safeRel,
            sourcePath: d.fullPath,
            targetPath,
            partPath: '',
            isDirectory: true,
            size: 0,
            status: 'pending',
        });
    }

    // ============================================================
    // 2. 文件：净化 + 冲突去重
    // ============================================================
    const fileRecords = [];
    for (const f of scan.files) {
        const { relPath: safeRel } = resolveUniqueRelPath(
            f.relPath,
            targetPlatform,
            usedPathKeys
        );

        let finalRel = safeRel;
        if (conflictAction === 'rename' && existsRemote) {
            const dirPart = path.posix.dirname(finalRel);
            const baseName = path.posix.basename(finalRel);
            let candidate = finalRel;
            let n = 2;
            while (await existsRemote(joinRemote(remoteDir, candidate))) {
                const nextName = appendIndex(baseName, n);
                candidate = dirPart === '.' ? nextName : `${dirPart}/${nextName}`;
                n += 1;
            }
            if (candidate !== finalRel) {
                finalRel = candidate;
                usedPathKeys.add(makePathKey(finalRel, targetPlatform));
            }
        }

        const targetPath = joinRemote(remoteDir, finalRel);

        if (isPathTooLong(targetPath, targetPlatform)) {
            console.warn(
                `⚠️ [buildUploadPlan] 远端路径超长，跳过文件: ${targetPath}`
            );
            continue;
        }

        fileRecords.push({
            taskId,
            entryId: f.entryId,
            entryName: f.entryName,
            entryIsDir: f.entryIsDir,
            name: finalRel.split('/').pop(),
            relPath: finalRel,
            sourcePath: f.fullPath,
            targetPath,
            partPath: `${targetPath}.part`,
            isDirectory: false,
            size: f.size,
            status: 'pending',
        });
    }

    return {
        dirs: dirRecords,
        files: fileRecords,
        totalFiles: fileRecords.length,
        totalSize: fileRecords.reduce((s, f) => s + (f.size || 0), 0),
    };
}

// ============================================================
// 生成下载 plan（远端 → 本地）
//   本地是 Windows：净化 + 大小写不敏感冲突检测
//   本地是 Linux  ：不净化 + 大小写敏感冲突检测
// ============================================================
export async function buildDownloadPlan({ taskId, remotePaths, localDir, conflictAction = 'overwrite' }) {
    const scan = await scanRemotePaths(remotePaths);

    // 🔥 目标平台 = 本地平台
    const targetPlatform = getLocalPlatform();

    // 🔥 只注册"本批内"路径
    //    本地已有文件的冲突交给 downloadFile 里的 conflictAction 处理
    const usedPathKeys = new Set();

    // ============================================================
    // 1. 目录：净化 + 占位
    // ============================================================
    const dirRecords = [];
    for (const d of scan.dirs) {
        const { relPath: safeRel } =
            sanitizeRelativePath(d.relPath, targetPlatform);

        // 目录本身注册进 usedPathKeys
        usedPathKeys.add(makePathKey(safeRel, targetPlatform));

        const targetPath = path.join(localDir, safeRel);

        if (isPathTooLong(targetPath, targetPlatform)) {
            console.warn(
                `⚠️ [buildDownloadPlan] 路径超长，跳过目录: ${targetPath} (${targetPath.length})`
            );
            continue;
        }

        dirRecords.push({
            taskId,
            entryId: d.entryId,
            entryName: d.entryName,
            entryIsDir: d.entryIsDir,
            name: safeRel.split('/').pop(),
            relPath: safeRel,
            sourcePath: d.fullPath,
            targetPath,
            partPath: '',
            isDirectory: true,
            size: 0,
            status: 'pending',
        });
    }

    // ============================================================
    // 2. 文件：净化 + 冲突去重
    // ============================================================
    const fileRecords = [];
    for (const f of scan.files) {
        const { relPath: safeRel } = resolveUniqueRelPath(
            f.relPath,
            targetPlatform,
            usedPathKeys
        );

        let finalRel = safeRel;
        if (conflictAction === 'rename') {
            const dirPart = path.posix.dirname(finalRel);
            const baseName = path.posix.basename(finalRel);
            let candidate = finalRel;
            let n = 2;
            while (fs.existsSync(path.join(localDir, candidate))) {
                const nextName = appendIndex(baseName, n);
                candidate = dirPart === '.' ? nextName : `${dirPart}/${nextName}`;
                n += 1;
            }
            if (candidate !== finalRel) {
                finalRel = candidate;
                usedPathKeys.add(makePathKey(finalRel, targetPlatform));
            }
        }

        const targetPath = path.join(localDir, finalRel);

        if (isPathTooLong(targetPath, targetPlatform)) {
            console.warn(
                `⚠️ [buildDownloadPlan] 路径超长，跳过文件: ${targetPath} (${targetPath.length})`
            );
            continue;
        }

        fileRecords.push({
            taskId,
            entryId: f.entryId,
            entryName: f.entryName,
            entryIsDir: f.entryIsDir,
            name: finalRel.split('/').pop(),
            relPath: finalRel,
            sourcePath: f.fullPath,
            targetPath,
            partPath: `${targetPath}.part`,
            isDirectory: false,
            size: f.size,
            status: 'pending',
        });
    }

    return {
        dirs: dirRecords,
        files: fileRecords,
        totalFiles: fileRecords.length,
        totalSize: fileRecords.reduce((s, f) => s + (f.size || 0), 0),
    };
}

// ============================================================
// 导出
// ============================================================
export { joinRemote, ensureSftp };
