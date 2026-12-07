// electron/services/ssh/SSHFileService.js
import { getSshClient, getConnectedStatus, ensureSftp } from './SSHConnectionPool.js';
import { getUserName, getGroupName, formatPermissionsFn } from './SSHCommandExecutor.js';

export async function listFiles(path) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, message: '未连接到服务器' };
    }

    // 🔥 用全局唯一的 SFTP
    let sftpClient;
    try {
        sftpClient = await ensureSftp();
    } catch (err) {
        return { success: false, message: 'SFTP 连接失败: ' + err.message };
    }

    const targetPath = path || '/home';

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
            isLink: isLink,
            isSymlinkToDirectory: isLink && linkTargetIsDirectory,
            linkTarget,
            linkBroken,
            linkTargetIsDirectory,
            linkTargetSize,
            realTargetPath,
            nlink: nlink,
            isCharDevice: isChar,
            isBlockDevice: isBlock,
            size: linkTargetIsDirectory ? 0 : (linkTargetSize || size),
            permissions: permStr || (attrs.mode ? attrs.mode.toString(8) : ''),
            owner: owner,
            group: group,
            modifyTime: mtime,
        });
    }

    result.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    });

    return { success: true, files: result };
}

// ============================================================
// 🔥 按需查询：读取单个软链接的目标
// ============================================================
export async function readLink(path) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, error: '未连接到服务器' };
    }

    // 🔥 用全局唯一的 SFTP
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