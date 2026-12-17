// electron/services/ssh/SSHFileService.js
import { getSshClient, getConnectedStatus, ensureSftp } from './SSHConnectionPool.js';
import { getUserName, getGroupName, formatPermissionsFn, executeCommand } from './SSHCommandExecutor.js';
import {
    EXEC_LIST_TIMEOUT_MS,
    PYTHON_LIST_SCRIPT,
    buildFindListCommand,
    parsePythonListOutput,
    parseFindListOutput,
} from './execDirectoryListing.js';

function sortFileEntries(files) {
    return [...files].sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return String(a.name || '').toLowerCase().localeCompare(String(b.name || '').toLowerCase());
    });
}

// ============================================================
// SFTP 列目录（首选实现）
// ============================================================
async function listFilesViaSftp(targetPath) {
    const sftpClient = await ensureSftp();
    const files = await new Promise((resolve, reject) => {
        sftpClient.readdir(targetPath, (err, list) => {
            if (err) reject(err);
            else resolve(list);
        });
    });

    const result = [];
    for (const item of files) {
        if (item.filename === '.' || item.filename === '..') continue;

        const attrs = item.attrs;
        const isDir = attrs.isDirectory ? attrs.isDirectory() : false;
        const isLink = attrs.isSymbolicLink ? attrs.isSymbolicLink() : false;
        const isChar = attrs.isCharacterDevice ? attrs.isCharacterDevice() : false;
        const isBlock = attrs.isBlockDevice ? attrs.isBlockDevice() : false;
        const size = attrs.size || 0;
        const mtime = attrs.mtime ? new Date(attrs.mtime * 1000).toLocaleString('zh-CN') : '';
        const permStr = formatPermissionsFn(attrs.mode, isDir);

        const nlink = attrs.nlink || 1;

        let owner = attrs.uid !== undefined ? attrs.uid.toString() : '';
        let group = attrs.gid !== undefined ? attrs.gid.toString() : '';

        if (attrs.uid !== undefined && attrs.uid >= 0) {
            const name = await getUserName(attrs.uid);
            if (name !== 'unknown') owner = name;
        }
        if (attrs.gid !== undefined && attrs.gid >= 0) {
            const name = await getGroupName(attrs.gid);
            if (name !== 'unknown') group = name;
        }

        let linkTarget = '';
        let linkBroken = false;
        let linkTargetIsDirectory = false;
        let linkTargetSize = 0;
        let realTargetPath = '';
        if (isLink) {
            try {
                const info = await readLink(`${String(targetPath).replace(/\/+$/, '')}/${item.filename}`);
                if (info?.success) {
                    linkTarget = info.linkTarget || '';
                    linkBroken = info.linkBroken === true;
                    linkTargetIsDirectory = info.linkTargetIsDirectory === true;
                    linkTargetSize = Number(info.linkTargetSize) || 0;
                }
            } catch { /* ignore link read errors */ }
            try {
                realTargetPath = await new Promise((resolve) => {
                    sftpClient.realpath(`${String(targetPath).replace(/\/+$/, '')}/${item.filename}`, (error, resolved) => {
                        resolve(error ? '' : String(resolved || ''));
                    });
                });
            } catch { /* ignore realpath errors */ }
        }

        result.push({
            name: item.filename,
            isDirectory: isDir || linkTargetIsDirectory,
            isFile: !isDir && !isLink && !isChar && !isBlock,
            isLink,
            isSymlinkToDirectory: isLink && linkTargetIsDirectory,
            linkTarget,
            linkBroken,
            linkTargetIsDirectory,
            linkTargetSize,
            realTargetPath,
            nlink,
            isCharDevice: isChar,
            isBlockDevice: isBlock,
            size: linkTargetIsDirectory ? 0 : (linkTargetSize || size),
            permissions: permStr || (attrs.mode ? attrs.mode.toString(8) : ''),
            owner,
            group,
            modifyTime: mtime,
        });
    }

    return result;
}

// ============================================================
// EXEC 列目录（SFTP 不可用时的降级实现）
// ============================================================
async function listFilesViaExec(targetPath) {
    const errors = [];
    const pythonPathArg = `'${String(targetPath).replace(/'/g, `'\\''`)}'`;

    // Prefer python3 (fallback python), because it handles special filenames
    // and metadata robustly without parsing ls output.
    for (const python of ['python3', 'python']) {
        const res = await executeCommand(`${python} - ${pythonPathArg}`, {
            background: false,
            timeout: EXEC_LIST_TIMEOUT_MS,
            stdin: PYTHON_LIST_SCRIPT,
        });
        const parsed = parsePythonListOutput(res?.stdout);
        if (parsed.ok) return parsed.files;

        const stderrText = String(res?.stderr || '').trim();
        const errorText = stderrText || parsed.error || res?.error || '未知错误';
        errors.push(`${python}: ${errorText}`);
    }

    // Last resort: GNU find -printf (Linux clusters normally have GNU find).
    const findRes = await executeCommand(buildFindListCommand(targetPath), {
        background: false,
        timeout: EXEC_LIST_TIMEOUT_MS,
    });
    if (findRes?.success && findRes.code === 0) {
        return parseFindListOutput(findRes.stdout);
    }
    const findError = String(findRes?.stderr || findRes?.error || '').trim()
        || `find 退出码 ${findRes?.code ?? '未知'}`;
    errors.push(`find: ${findError}`);

    throw new Error(errors.join('；'));
}

// ============================================================
// 列出目录：优先 SFTP，失败时自动降级为 SSH exec
// ============================================================
export async function listFiles(path) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, message: '未连接到服务器' };
    }

    const targetPath = path || '/home';

    try {
        const files = await listFilesViaSftp(targetPath);
        return { success: true, files: sortFileEntries(files), source: 'sftp' };
    } catch (sftpError) {
        console.warn(`⚠️ [SFTP] 读取目录失败，尝试 EXEC 降级: ${targetPath} - ${sftpError.message}`);
        try {
            const files = await listFilesViaExec(targetPath);
            console.log(`✅ [EXEC] 目录读取成功: ${targetPath} (${files.length} 项)`);
            return { success: true, files: sortFileEntries(files), source: 'exec' };
        } catch (execError) {
            console.error(`❌ 目录读取失败（SFTP 与 EXEC 均失败）: ${targetPath}`);
            console.error(`   SFTP: ${sftpError.message}`);
            console.error(`   EXEC: ${execError.message}`);
            return {
                success: false,
                message: `SFTP 读取失败: ${sftpError.message}；EXEC 读取失败: ${execError.message}`,
                error: sftpError.message,
                path: targetPath,
            };
        }
    }
}

// ============================================================
// 按需查询：读取单个软链接的目标
// ============================================================
export async function readLink(path) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, error: '未连接到服务器' };
    }

    let sftpClient;
    try {
        sftpClient = await ensureSftp();
    } catch (err) {
        return { success: false, error: 'SFTP 连接失败: ' + err.message };
    }

    if (!path) {
        return { success: false, error: 'path 不能为空' };
    }

    // 1. readlink 拿目标字符串
    let target = null;
    try {
        target = await new Promise((resolve, reject) => {
            sftpClient.readlink(path, (err, t) => {
                if (err) reject(err);
                else resolve(t);
            });
        });
    } catch (err) {
        return { success: false, error: 'readlink 失败: ' + err.message };
    }

    // 2. stat 跟随链接，判断目标类型 / 是否断链
    let broken = false;
    let targetIsDirectory = false;
    let targetSize = 0;
    try {
        const targetStat = await new Promise((resolve, reject) => {
            sftpClient.stat(path, (err, s) => {
                if (err) reject(err);
                else resolve(s);
            });
        });
        targetIsDirectory = targetStat.isDirectory();
        targetSize = targetStat.size || 0;
    } catch (e) {
        broken = true;
    }

    return {
        success: true,
        linkTarget: target,
        linkBroken: broken,
        linkTargetIsDirectory: targetIsDirectory,
        linkTargetSize: targetSize,
    };
}
