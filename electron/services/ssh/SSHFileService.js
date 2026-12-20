// electron/services/ssh/SSHFileService.js
import { getSshClient, getConnectedStatus, ensureSftp, reportChannelFailure } from './SSHConnectionPool.js';
import { getUserName, getGroupName, formatPermissionsFn, executeCommand } from './SSHCommandExecutor.js';
import { getAgentClient } from './AgentClient.js';
import {
    EXEC_LIST_TIMEOUT_MS,
    PYTHON_LIST_SCRIPT,
    buildFindListCommand,
    normalizeAgentDirectoryEntries,
    parsePythonListOutput,
    parseFindListOutput,
} from './execDirectoryListing.js';

// SFTP 可能一直不响应（子系统被禁用/网络异常），给首次建链一个上限，
// 超时后走 Agent / EXEC 回退，避免文件管理器无限等待。
const SFTP_ATTEMPT_TIMEOUT_MS = 6000;
// Agent 列目录要逐项 lstat / readlink，超大目录给更宽的超时
const AGENT_LIST_TIMEOUT_MS = 120000;
// 普通目录终端服务优先；已知超大目录（表/列表视图需要完整元数据时）走 SFTP。
const LARGE_DIR_THRESHOLD = 3000;
const AGENT_PRIMARY_TIMEOUT_MS = 20000;
const AGENT_FORCE_TIMEOUT_MS = 60000;
const dirEntryCountCache = new Map();

function rememberDirCount(targetPath, count) {
    if (dirEntryCountCache.size > 500) dirEntryCountCache.clear();
    dirEntryCountCache.set(targetPath, count);
}

async function ensureSftpWithTimeout() {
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
    const sftpClient = await ensureSftpWithTimeout();
    const files = await new Promise((resolve, reject) => {
        sftpClient.readdir(targetPath, (err, list) => {
            if (err) reject(err);
            else resolve(list);
        });
    });
    console.log(`📂 [SFTP] readdir ${targetPath}: raw=${files.length}`);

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
// 终端服务列目录（文件管理器首选实现）。
// 终端服务与终端 shell 在同一个远端会话里，避免某些 SFTP 子系统返回
// 滞后的目录视图（刚生成的新文件看不到）。fs.readdir 已直接返回
// FileManager 所需元数据（含软链信息），这里只做字段规范化。
// ============================================================
async function listFilesViaAgent(targetPath, timeoutMs = AGENT_LIST_TIMEOUT_MS) {
    const agent = getAgentClient();
    if (!agent.isReady()) throw new Error('终端服务未就绪');
    const res = await agent.fsReaddir(targetPath, timeoutMs);
    return normalizeAgentDirectoryEntries(res?.entries, targetPath);
}

// 网格视图用的轻量列目录：只返回名称/类型（软链仍解析目标），
// 不逐项 lstat，避免大目录里大量 stat 拖慢首屏。
async function listFilesViaAgentBasic(targetPath, timeoutMs = AGENT_PRIMARY_TIMEOUT_MS) {
    const agent = getAgentClient();
    if (!agent.isReady()) throw new Error('终端服务未就绪');
    const res = await agent.fsReaddir(targetPath, timeoutMs, { basic: true });
    const files = normalizeAgentDirectoryEntries(res?.entries, targetPath);
    if (res?.basic) {
        for (const file of files) file.__basic = true;
    }
    return files;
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
// 列出目录
// - 普通目录：终端服务 fs.readdir 优先（与终端 shell 一致、实时）
// - 网格 basic 模式：终端服务只返回名称/类型，不逐项 lstat
// - 已知超大目录 + full 模式：SFTP 优先（批量返回 attrs，性能更好）
// - 手动刷新：forceAgent 强制终端服务（超时放宽）
// - 最后兜底：EXEC Python / find
// ============================================================
export async function listFiles(path, options = {}) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, message: '未连接到服务器' };
    }

    const targetPath = path || '/home';
    const mode = options.mode === 'basic' ? 'basic' : 'full';
    const forceAgent = !!options.forceAgent;
    const failures = [];
    const listStartedAt = Date.now();
    const agent = getAgentClient();

    const tryAgent = async () => {
        if (!agent.isReady()) {
            console.log(`ℹ️ [Agent] 未就绪，跳过终端服务列目录: ${targetPath}`);
            return null;
        }
        try {
            // 文件管理器传入 20s（basic/full 都是）；其它调用方（Transfer/Run/
            // 代码树等）默认沿用 full 的 120s，避免大目录被新的 20s 超时误伤。
            const requestedTimeout = Number(options.agentTimeoutMs);
            const defaultTimeout = mode === 'basic' ? AGENT_PRIMARY_TIMEOUT_MS : AGENT_LIST_TIMEOUT_MS;
            const timeoutMs = forceAgent
                ? AGENT_FORCE_TIMEOUT_MS
                : (Number.isFinite(requestedTimeout) && requestedTimeout > 0
                    ? Math.min(requestedTimeout, AGENT_LIST_TIMEOUT_MS)
                    : defaultTimeout);
            const files = mode === 'basic'
                ? await listFilesViaAgentBasic(targetPath, timeoutMs)
                : await listFilesViaAgent(targetPath, timeoutMs);
            rememberDirCount(targetPath, files.length);
            console.log(
                `✅ [Agent] 目录读取成功: ${targetPath} (${files.length} 项, ${Date.now() - listStartedAt}ms, mode=${mode}${forceAgent ? ', force' : ''})`
            );
            return { success: true, files: sortFileEntries(files), source: 'agent' };
        } catch (agentError) {
            failures.push({ source: 'agent', message: agentError.message });
            reportChannelFailure('agent', agentError, { context: 'listFiles' });
            console.warn(`⚠️ [Agent] 读取目录失败: ${targetPath} - ${agentError.message}`);
            return null;
        }
    };

    const trySftp = async () => {
        try {
            const files = await listFilesViaSftp(targetPath);
            rememberDirCount(targetPath, files.length);
            console.log(`✅ [SFTP] 目录读取成功: ${targetPath} (${files.length} 项, ${Date.now() - listStartedAt}ms)`);
            return { success: true, files: sortFileEntries(files), source: 'sftp' };
        } catch (sftpError) {
            failures.push({ source: 'sftp', message: sftpError.message });
            if (sftpError?.code !== 'SFTP_COOLDOWN') {
                reportChannelFailure('sftp', sftpError, { context: 'listFilesViaSftp' });
            }
            console.warn(`⚠️ [SFTP] 读取目录失败: ${targetPath} - ${sftpError.message}`);
            return null;
        }
    };

    const tryExec = async () => {
        try {
            const files = await listFilesViaExec(targetPath);
            rememberDirCount(targetPath, files.length);
            console.log(`✅ [EXEC] 目录读取成功: ${targetPath} (${files.length} 项, ${Date.now() - listStartedAt}ms)`);
            return { success: true, files: sortFileEntries(files), source: 'exec' };
        } catch (execError) {
            failures.push({ source: 'exec', message: execError.message });
            return null;
        }
    };

    const knownCount = dirEntryCountCache.get(targetPath) || 0;
    const sftpFirst = mode === 'full' && knownCount > LARGE_DIR_THRESHOLD && !forceAgent;
    if (sftpFirst) {
        console.log(`📂 [listFiles] ${targetPath} 已知大目录(${knownCount} 项)，SFTP 优先`);
        const sftpResult = await trySftp();
        if (sftpResult) return sftpResult;
        const agentResult = await tryAgent();
        if (agentResult) return agentResult;
    } else {
        // 优先终端服务：与终端 shell 同一会话；SFTP 可能存在旧视图。
        const agentResult = await tryAgent();
        if (agentResult) return agentResult;
        const sftpResult = await trySftp();
        if (sftpResult) return sftpResult;
    }

    const execResult = await tryExec();
    if (execResult) return execResult;

    const sftpMessage = failures.find((item) => item.source === 'sftp')?.message || '未知错误';
    const agentFailure = failures.find((item) => item.source === 'agent');
    const execFailure = failures.find((item) => item.source === 'exec');
    console.error(`❌ 目录读取失败（SFTP${agentFailure ? '/Agent' : ''}/EXEC 均失败）: ${targetPath}`);
    for (const failure of failures) {
        console.error(`   ${failure.source.toUpperCase()}: ${failure.message}`);
    }

    return {
        success: false,
        message: `SFTP 读取失败: ${sftpMessage}`
            + (agentFailure ? `；终端服务读取失败: ${agentFailure.message}` : '')
            + `；EXEC 读取失败: ${execFailure?.message || '未知错误'}`,
        error: sftpMessage,
        path: targetPath,
    };
}

// ============================================================
// 按需取选中文件大小（网格 basic 列表不带 size）
// 只对用户选中的文件做 lstat，避免为了右下角总大小重扫整个目录。
// ============================================================
async function mapWithConcurrency(items, concurrency, worker) {
    const results = new Array(items.length);
    let nextIndex = 0;
    const run = async () => {
        while (nextIndex < items.length) {
            const index = nextIndex++;
            results[index] = await worker(items[index], index);
        }
    };
    const workerCount = Math.max(1, Math.min(concurrency, items.length));
    await Promise.all(Array.from({ length: workerCount }, run));
    return results;
}

export async function getFileSizes(paths) {
    const unique = [...new Set(
        (Array.isArray(paths) ? paths : [])
            .filter((p) => typeof p === 'string' && p)
    )].slice(0, 2000);
    if (!unique.length) return { success: true, sizes: {} };
    if (!getConnectedStatus()) {
        return { success: false, message: '未连接到服务器', sizes: {} };
    }

    const sizes = {};
    const pending = new Set(unique);

    const agent = getAgentClient();
    if (agent.isReady()) {
        const results = await mapWithConcurrency(unique, 16, async (filePath) => {
            try {
                const data = await agent.fsLstat(filePath, 10000);
                return { path: filePath, ok: true, size: Number(data?.size) || 0 };
            } catch (_) {
                return { path: filePath, ok: false };
            }
        });
        for (const item of results) {
            if (!item.ok) continue;
            sizes[item.path] = item.size;
            pending.delete(item.path);
        }
    }

    // Agent 不可用/个别失败时，用 SFTP lstat 补齐
    if (pending.size) {
        try {
            const sftp = await ensureSftp({ timeoutMs: 6000 });
            const results = await mapWithConcurrency([...pending], 16, async (filePath) => {
                try {
                    const stat = await new Promise((resolve, reject) => {
                        sftp.lstat(filePath, (err, value) => err ? reject(err) : resolve(value));
                    });
                    return { path: filePath, ok: true, size: Number(stat?.size) || 0 };
                } catch (_) {
                    return { path: filePath, ok: false };
                }
            });
            for (const item of results) {
                if (!item.ok) continue;
                sizes[item.path] = item.size;
                pending.delete(item.path);
            }
        } catch (e) {
            console.warn('⚠️ [fileSizes] SFTP 补充大小失败:', e.message);
        }
    }

    return {
        success: Object.keys(sizes).length > 0,
        sizes,
        failed: [...pending],
    };
}

// ============================================================
// 按需查询：读取单个软链接的目标
// ============================================================
async function readLinkViaSftp(sftpClient, path) {
    // 1. readlink 拿目标字符串
    const target = await new Promise((resolve, reject) => {
        sftpClient.readlink(path, (err, t) => {
            if (err) reject(err);
            else resolve(t);
        });
    });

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

async function readLinkViaAgent(path) {
    const agent = getAgentClient();
    if (!agent.isReady()) throw new Error('终端服务未就绪');

    const linkRes = await agent.fsReadlink(path);
    const target = linkRes?.target;
    if (!target) throw new Error('终端服务未返回软链接目标');

    let broken = false;
    let targetIsDirectory = false;
    let targetSize = 0;
    let realTargetPath = '';
    try {
        const targetStat = await agent.fsStat(path);
        targetIsDirectory = !!targetStat?.isDirectory;
        targetSize = Number(targetStat?.size) || 0;
        try {
            const realRes = await agent.fsRealpath(path);
            realTargetPath = realRes?.realPath || '';
        } catch (_) { /* realpath 失败不影响断链判断 */ }
    } catch (_) {
        broken = true;
    }

    return {
        success: true,
        linkTarget: target,
        linkBroken: broken,
        linkTargetIsDirectory: targetIsDirectory,
        linkTargetSize: targetSize,
        realTargetPath,
    };
}

export async function readLink(path) {
    const sshClient = getSshClient();
    const isConnected = getConnectedStatus();

    if (!sshClient || !isConnected) {
        return { success: false, error: '未连接到服务器' };
    }

    if (!path) {
        return { success: false, error: 'path 不能为空' };
    }

    let sftpClient = null;
    let sftpError = null;
    try {
        sftpClient = await ensureSftpWithTimeout();
    } catch (err) {
        sftpError = err;
    }

    if (sftpClient) {
        try {
            return await readLinkViaSftp(sftpClient, path);
        } catch (err) {
            sftpError = err;
            console.warn(`⚠️ [SFTP] readlink 失败，尝试 Agent 降级: ${path} - ${err.message}`);
        }
    } else {
        console.warn(`⚠️ [SFTP] 不可用，尝试 Agent readlink 降级: ${path} - ${sftpError?.message || 'SFTP 连接失败'}`);
    }

    try {
        const result = await readLinkViaAgent(path);
        console.log(`✅ [Agent] readlink 成功: ${path}`);
        return result;
    } catch (agentError) {
    if (agentError?.message === '终端服务未就绪') {
            return {
                success: false,
                error: `SFTP 连接失败: ${sftpError?.message || '未知错误'}；终端服务未就绪`,
            };
        }
        console.warn(`⚠️ [Agent] readlink 失败: ${path} - ${agentError.message}`);
        return {
            success: false,
            error: `SFTP readlink 失败: ${sftpError?.message || '未知错误'}；Agent 失败: ${agentError.message}`,
        };
    }
}
