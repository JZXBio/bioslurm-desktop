// electron/services/ssh/SSHCommandExecutor.js
import { getAgentClient } from './AgentClient.js';
import {
    getSshClient,
    getConnectedStatus,
    getCurrentAgentMode,
    waitForAgentReady,
    reportChannelFailure,
} from './SSHConnectionPool.js';

// 存储正在运行的进程信息
const runningProcesses = new Map();
const userCache = new Map();
const groupCache = new Map();

// 🔥 命令行长度保护：单参数超过 Linux MAX_ARG_STRLEN（通常 128KB）会触发 E2BIG
//    保守取 100KB
const MAX_CMD_LEN = 100 * 1024;

function generateExecId() {
    return Date.now() + '_' + Math.random().toString(36).substr(2, 9);
}

function formatPermissions(mode, isDirectory) {
    if (!mode) return '';
    const m = mode & 0o777;
    const type = isDirectory ? 'd' : '-';
    const r = (m & 0o400) ? 'r' : '-';
    const w = (m & 0o200) ? 'w' : '-';
    const x = (m & 0o100) ? 'x' : '-';
    const r2 = (m & 0o040) ? 'r' : '-';
    const w2 = (m & 0o020) ? 'w' : '-';
    const x2 = (m & 0o010) ? 'x' : '-';
    const r3 = (m & 0o004) ? 'r' : '-';
    const w3 = (m & 0o002) ? 'w' : '-';
    const x3 = (m & 0o001) ? 'x' : '-';
    return `${type}${r}${w}${x}${r2}${w2}${x2}${r3}${w3}${x3}`;
}

export async function getUserName(uid) {
    if (userCache.has(uid)) return userCache.get(uid);
    try {
        const result = await executeCommand(`id -nu ${uid} 2>/dev/null || echo "unknown"`, {
            background: false,
            timeout: 5000
        });
        const name = result.success ? result.stdout.trim() : 'unknown';
        userCache.set(uid, name);
        return name;
    } catch (error) {
        return 'unknown';
    }
}

export async function getGroupName(gid) {
    if (groupCache.has(gid)) return groupCache.get(gid);
    try {
        const result = await executeCommand(`id -ng ${gid} 2>/dev/null || echo "unknown"`, {
            background: false,
            timeout: 5000
        });
        const name = result.success ? result.stdout.trim() : 'unknown';
        groupCache.set(gid, name);
        return name;
    } catch (error) {
        return 'unknown';
    }
}

export function clearUserGroupCache() {
    userCache.clear();
    groupCache.clear();
}

// ============================================================
// 🔥 executeCommand：优先走 agent，agent 不可用时回退到 sshClient.exec
//    v1.4：支持 stdin
// ============================================================
export async function executeCommand(command, options = {}) {
    const { background = false, timeout = 30000, stdin } = options;
    const execId = generateExecId();

    const cmdStr = String(command || '');

    // 🔥 命令长度保护：防止 E2BIG 干掉 agent
    //    stdin 不计入此限制
    if (!stdin && cmdStr.length > MAX_CMD_LEN) {
        console.error(
            `❌ [${execId}] 命令过长 (${cmdStr.length} > ${MAX_CMD_LEN})，拒绝执行以免 E2BIG`
        );
        return {
            success: false,
            error: `命令长度超限 (${cmdStr.length} > ${MAX_CMD_LEN})，请改用 stdin 方式`,
            stdout: '',
            stderr: '',
            code: -1,
            execId,
        };
    }

    const agent = getAgentClient();
    const forceExec = getCurrentAgentMode() === 'exec';

    // 后台 Agent 正在初始化时，不要并发打开新的 exec channel。
    // 先等后台 Agent 就绪，再走 Agent；失败/超时才回退 SSH exec。
    // 这样可避免 aTrust 对并发 channel 的限流或拒绝。
    if (!forceExec && !agent.isReady() && getConnectedStatus()) {
        const ready = await waitForAgentReady(45000);
        if (ready) {
            console.log(`⏳ [${execId}] 后台终端服务已就绪，改用终端服务执行`);
        }
    }

    // 连接在等待期间已关闭：直接返回，不要继续“回退到 sshClient.exec”。
    if (!getConnectedStatus()) {
        return {
            success: false,
            error: '未连接到服务器',
            stdout: '',
            stderr: '',
            code: -1,
            execId,
        };
    }

    if (!forceExec && agent.isReady()) {
        // ------- 走 agent -------
        try {
            if (background) {
                const escapedCommand = cmdStr.replace(/'/g, "'\\''");
                const bgCmd = `nohup bash --norc -c '${escapedCommand}' > /dev/null 2>&1 & echo $!`;
                const data = await agent.exec(bgCmd, { timeout: timeout + 5000 });

                const trimmed = (data.stdout || '').trim();
                let pid = null;
                if (trimmed) {
                    const num = parseInt(trimmed, 10);
                    if (!isNaN(num) && num > 0) pid = num;
                }

                if (pid) {
                    runningProcesses.set(execId, {
                        pid,
                        command: cmdStr,
                        startTime: Date.now(),
                        execId,
                        stderr: data.stderr,
                        exitCode: data.code,
                    });
                }

                return {
                    success: true,
                    pid,
                    execId,
                    stdout: trimmed,
                    stderr: (data.stderr || '').trim(),
                    code: data.code,
                    background: true,
                };
            } else {
                const escapedCommand = cmdStr.replace(/'/g, "'\\''");
                const wrapped = `bash --norc -c '${escapedCommand}'`;

                // 🔥 关键：把 stdin 一起传给 agent
                const data = await agent.exec(wrapped, { timeout, stdin });

                return {
                    success: true,
                    stdout: data.stdout || '',
                    stderr: data.stderr || '',
                    code: data.code,
                    execId,
                };
            }
        } catch (error) {
            if (!getConnectedStatus()) {
                console.warn(`⚠️ [${execId}] 连接已断开，取消执行`);
                return {
                    success: false,
                    error: '未连接到服务器',
                    stdout: '',
                    stderr: '',
                    code: -1,
                    execId,
                };
            }
            console.error(`❌ [${execId}] agent 执行失败:`, error.message);
            reportChannelFailure('agent', error, { context: `executeCommand:${execId}` });
            // 走 fallback
        }
    }

    if (!getConnectedStatus()) {
        return {
            success: false,
            error: '未连接到服务器',
            stdout: '',
            stderr: '',
            code: -1,
            execId,
        };
    }

    // ------- fallback：老的 sshClient.exec -------
    if (!forceExec) {
        console.warn(`⚠️ [${execId}] agent 未就绪，回退到 sshClient.exec`);
    }
    return executeCommandFallback(command, options, execId);
}

// ============================================================
// 老的 exec 实现（fallback）
//   v1.4：支持 stdin（通过 stream.write 写入）
// ============================================================
function executeCommandFallback(command, options = {}, execId) {
    return new Promise((resolve, reject) => {
        const sshClient = getSshClient();
        const isConnected = getConnectedStatus();
        if (!sshClient || !isConnected) {
            return resolve({
                success: false,
                error: '未连接到服务器',
                stdout: '',
                stderr: '',
                code: -1,
                execId,
            });
        }

        const { background = false, timeout = 30000, stdin } = options;

        let execCommand;
        if (background) {
            const escapedCommand = String(command).replace(/'/g, "'\\''");
            execCommand = `nohup bash --norc -c '${escapedCommand}' > /dev/null 2>&1 & echo $!`;
        } else {
            const escapedCommand = String(command).replace(/'/g, "'\\''");
            execCommand = `bash --norc -c '${escapedCommand}'`;
        }

        sshClient.exec(execCommand, (err, stream) => {
            if (err) {
                reportChannelFailure('exec', err, { context: `executeCommandFallback:${execId}` });
                return resolve({
                    success: false,
                    error: err.message,
                    stdout: '',
                    stderr: '',
                    code: -1,
                    execId,
                });
            }

            let stdout = '';
            let stderr = '';
            let resolved = false;

            const onData = (data) => { stdout += data.toString(); };
            const onStderr = (data) => { stderr += data.toString(); };
            const onClose = (code) => {
                if (resolved) return;
                resolved = true;
                if (background) {
                    const trimmed = stdout.trim();
                    let pid = null;
                    if (trimmed) {
                        const num = parseInt(trimmed, 10);
                        if (!isNaN(num) && num > 0) pid = num;
                    }
                    if (pid) {
                        runningProcesses.set(execId, {
                            pid, command, startTime: Date.now(), execId,
                            stderr, exitCode: code,
                        });
                    }
                    resolve({
                        success: true,
                        pid,
                        execId,
                        stdout: trimmed,
                        stderr: stderr.trim(),
                        code,
                        background: true,
                    });
                } else {
                    resolve({ success: true, stdout, stderr, code, execId });
                }
            };
            const onError = (error) => {
                if (resolved) return;
                resolved = true;
                reportChannelFailure('exec', error, { context: `executeCommandFallbackStream:${execId}` });
                resolve({
                    success: false,
                    error: error.message,
                    stdout,
                    stderr,
                    code: -1,
                    execId,
                });
            };

            stream.on('data', onData);
            stream.stderr.on('data', onStderr);
            stream.on('close', onClose);
            stream.on('error', onError);

            // 🔥 关键：写入 stdin 并关闭
            if (stdin !== undefined && stdin !== null) {
                try {
                    stream.write(stdin);
                    stream.end();
                } catch (e) {
                    console.warn(`[${execId}] 写入 stdin 失败:`, e.message);
                }
            }

            const timer = setTimeout(() => {
                if (resolved) return;
                resolved = true;
                try { stream.destroy(); } catch (_) {}
                resolve({
                    success: false,
                    error: `命令执行超时 (${timeout}ms)`,
                    stdout,
                    stderr,
                    code: -1,
                    execId,
                });
            }, timeout);

            const cleanup = () => {
                clearTimeout(timer);
                stream.removeListener('data', onData);
                stream.removeListener('close', onClose);
                stream.removeListener('error', onError);
            };

            const originalResolve = resolve;
            resolve = (value) => { cleanup(); originalResolve(value); };
            const originalReject = reject;
            reject = (value) => { cleanup(); originalReject(value); };
        });
    });
}

// ============================================================
// 进程管理（保留原有接口）
// ============================================================
export async function checkProcess(pid) {
    const result = await executeCommand(`ps -p ${pid} -o pid= 2>/dev/null | head -1`, { background: false });
    return result.stdout && result.stdout.trim().length > 0;
}

export async function killProcess(pid) {
    console.log(`🔪 杀死进程 PID: ${pid}`);
    await executeCommand(
        `kill -15 ${pid} 2>/dev/null || true; sleep 0.5; kill -9 ${pid} 2>/dev/null || true`,
        { background: false }
    );
    for (const [key, value] of runningProcesses) {
        if (value.pid === pid) {
            runningProcesses.delete(key);
            break;
        }
    }
}

export async function killProcessByExecId(execId) {
    const processInfo = runningProcesses.get(execId);
    if (!processInfo) return { success: false, error: '进程不存在' };
    const { pid } = processInfo;
    if (!pid) return { success: false, error: '进程 PID 未知' };
    runningProcesses.delete(execId);
    await killProcess(pid);
    return { success: true, message: `进程 ${pid} 已杀死` };
}

export function getRunningProcesses() {
    return Array.from(runningProcesses.values());
}

export function getProcessStderr(execId) {
    const info = runningProcesses.get(execId);
    return info && info.stderr ? info.stderr : null;
}

export function getProcessExitCode(execId) {
    const info = runningProcesses.get(execId);
    return info && info.exitCode !== undefined ? info.exitCode : null;
}

export function getProcessByPid(pid) {
    for (const [key, value] of runningProcesses) {
        if (value.pid === pid) return { ...value, execId: key };
    }
    return null;
}

export function formatPermissionsFn(mode, isDirectory) {
    return formatPermissions(mode, isDirectory);
}
