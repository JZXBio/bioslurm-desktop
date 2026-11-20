// electron/ipc/terminal.js
import { ipcMain } from 'electron';
import { getAgentClient } from '../services/ssh/AgentClient.js';
import {
    getSshClient,
    getConnectedStatus,
    getUserInfo,
    getCurrentAgentMode,
} from '../services/ssh/SSHConnectionPool.js';
import {
    parseShellIntegration,
    cleanupTerminalPending,
    setRemoteIdentity,
} from '../services/ssh/ShellIntegrationParser.js';
import { getShellIntegrationWrite } from '../services/ssh/ShellIntegrationInjector.js';
import { detectUserShell, guessShellType } from '../services/ssh/UserShellDetector.js';
import { getTerminalShellSetting } from '../services/config.js';
import { executeCommand } from '../services/ssh/SSHCommandExecutor.js';

let mainWindowRef = null;

// terminalId -> { ptyId, displayNumber, shellType, shellSource, unsubscribeOutput, unsubscribeExit, rcDoneListener }
const terminalShells = new Map();

export function setMainWindowRef(window) {
    mainWindowRef = window;
}

function sendShellData(terminalId, data) {
    if (mainWindowRef && !mainWindowRef.isDestroyed()) {
        mainWindowRef.webContents.send(`ssh:shell-data:${terminalId}`, data);
    }
}

function sendShellReady(terminalId, shellType) {
    if (!mainWindowRef || mainWindowRef.isDestroyed()) return;
    mainWindowRef.webContents.send('ssh:shell-ready-with-type', {
        terminalId,
        shell: shellType,
    });
    mainWindowRef.webContents.send('ssh:shell-ready', { terminalId });
}

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// ============================================================
// Agent 不可用时的 SSH shell 降级终端
// ============================================================
async function createSshFallbackShell({
    sshClient,
    terminalId,
    cwd,
    displayNum,
    cols,
    rows,
    shellPath,
    shellType,
    shellSource,
}) {
    const stream = await new Promise((resolve, reject) => {
        sshClient.shell(
            {
                term: 'xterm-256color',
                cols,
                rows,
            },
            (err, shellStream) => {
                if (err) reject(new Error(`SSH 终端创建失败: ${err.message}`));
                else resolve(shellStream);
            }
        );
    });

    const onData = (chunk) => {
        const data = chunk.toString('utf8');
        try {
            parseShellIntegration(data, terminalId, displayNum);
        } catch (e) {
            console.warn('⚠️ OSC 解析失败:', e.message);
        }
        sendShellData(terminalId, data);
    };

    stream.on('data', onData);
    if (stream.stderr) stream.stderr.on('data', onData);

    stream.on('close', () => {
        console.log(`📟 终端 ${terminalId} SSH 降级 shell 关闭`);
        terminalShells.delete(terminalId);
        cleanupTerminalPending(terminalId);
    });

    stream.on('error', (err) => {
        console.warn(`⚠️ 终端 ${terminalId} SSH 降级 shell 错误:`, err.message);
        sendShellData(terminalId, `\r\n\x1b[31mSSH 终端错误: ${err.message}\x1b[0m\r\n`);
        terminalShells.delete(terminalId);
        cleanupTerminalPending(terminalId);
    });

    terminalShells.set(terminalId, {
        mode: 'ssh',
        stream,
        displayNumber: displayNum,
        shellType,
        shellSource: 'ssh-fallback',
        unsubscribeOutput: null,
        unsubscribeExit: null,
        rcDoneListener: null,
    });

    // 写入初始 cwd；不强制替换用户默认 shell，避免依赖 shell 类型
    if (cwd && typeof cwd === 'string' && cwd.trim().startsWith('/')) {
        stream.write(`cd -- ${shellQuote(cwd.trim())}\r`);
    }

    // 降级终端没有 OSC shell integration，直接通知前端已就绪
    sendShellReady(terminalId, shellType);

    return {
        success: true,
        terminalId,
        ptyId: null,
        mode: 'ssh',
        cols,
        rows,
        shellPath,
        shellType,
        shellSource: 'ssh-fallback',
    };
}

// ============================================================
// 决定 shell 路径 / 参数 / 类型
//
// 只支持 bash / zsh，其他一律回退 /bin/bash
// ============================================================
async function resolveShell() {
    const setting = getTerminalShellSetting();

    if (setting.mode === 'force' && setting.forcePath) {
        // 白名单校验：只允许 bash / zsh
        const allowed = /\/(bash|zsh)$/.test(setting.forcePath);

        if (!allowed) {
            console.warn(
                `[create-shell] 强制 shell 不是 bash/zsh: ${setting.forcePath}，回退 /bin/bash`
            );
            if (mainWindowRef && !mainWindowRef.isDestroyed()) {
                mainWindowRef.webContents.send('ssh:shell-fallback', {
                    requested: setting.forcePath,
                    fallback: '/bin/bash',
                    reason: '仅支持 bash 和 zsh',
                });
            }
            return {
                shellPath: '/bin/bash',
                shellType: 'bash',
                shellSource: 'forced-fallback',
            };
        }

        const chk = await executeCommand(
            `test -x ${shellQuote(setting.forcePath)} && echo OK`,
            { background: false, timeout: 5000 }
        );
        const ok = (chk.stdout || '').trim() === 'OK';

        if (ok) {
            const type = guessShellType(setting.forcePath);
            return {
                shellPath: setting.forcePath,
                shellType: type,
                shellSource: 'forced',
            };
        }

        // shell 不存在 → 回退
        console.warn(
            `[create-shell] 强制 shell 不存在: ${setting.forcePath}，回退 /bin/bash`
        );
        if (mainWindowRef && !mainWindowRef.isDestroyed()) {
            mainWindowRef.webContents.send('ssh:shell-fallback', {
                requested: setting.forcePath,
                fallback: '/bin/bash',
                reason: '指定 shell 不存在',
            });
        }
        return {
            shellPath: '/bin/bash',
            shellType: 'bash',
            shellSource: 'forced-fallback',
        };
    }

    // ---------- 自动检测 ----------
    const { shell, source } = await detectUserShell();
    const type = guessShellType(shell);

    // 兜底：如果真的拿到非 bash/zsh（防御性）
    if (type !== 'bash' && type !== 'zsh') {
        return {
            shellPath: '/bin/bash',
            shellType: 'bash',
            shellSource: 'fallback',
        };
    }

    return { shellPath: shell, shellType: type, shellSource: source };
}

export function registerTerminalIpc() {
    // ============================================================
    // 创建终端
    // ============================================================
    ipcMain.handle('ssh:create-shell', async (event, terminalId, cwd, displayNumber, cols, rows, options = {}) => {
        console.log(`📟 [create-shell] terminalId=${terminalId} cols=${cols} rows=${rows}`);

        const sshClient = getSshClient();
        const isConnected = getConnectedStatus();
        const agent = getAgentClient();

        if (!sshClient || !isConnected) {
            return { success: false, error: '未连接到服务器' };
        }

        // 同一 terminalId 重建前，先清掉旧 shell，避免旧 stream 占用或串输出
        const previous = terminalShells.get(terminalId);
        if (previous) {
            try {
                if (previous.mode === 'ssh') {
                    previous.stream.end();
                    previous.stream.destroy?.();
                } else {
                    const oldAgent = getAgentClient();
                    if (oldAgent.isReady()) oldAgent.ptyClose(previous.ptyId);
                }
            } catch (_) {}
            terminalShells.delete(terminalId);
            cleanupTerminalPending(terminalId);
        }

        const userInfo = getUserInfo();
        setRemoteIdentity({
            hostname: userInfo?.hostname || '',
            username: userInfo?.remoteUsername || '',
        });

        const displayNum = displayNumber != null ? String(displayNumber) : String(terminalId);
        const safeCols = (typeof cols === 'number' && cols > 0) ? cols : 120;
        const safeRows = (typeof rows === 'number' && rows > 0) ? rows : 30;

        // ---------- 决定 shell ----------
        let shellPath, shellType, shellSource;
        try {
            const r = await resolveShell();
            shellPath = r.shellPath;
            shellType = r.shellType;
            shellSource = r.shellSource;
        } catch (e) {
            console.warn('[create-shell] resolveShell 失败，回退 bash:', e.message);
            shellPath = '/bin/bash';
            shellType = 'bash';
            shellSource = 'fallback';
        }

        // bash 用 -i，zsh 用 -l
        const shellArgs = shellType === 'zsh' ? ['-l'] : ['-i'];

        console.log(
            `📟 [create-shell] shell=${shellPath} args=${shellArgs.join(' ')} source=${shellSource}`
        );

        if (!agent.isReady() || options.forceExec || getCurrentAgentMode() === 'exec') {
            console.warn(
                `[create-shell] ${options.forceExec ? '手动选择 SSH 降级' : getCurrentAgentMode() === 'exec' ? '全局 EXEC 模式' : 'Agent 未就绪'}，终端 ${terminalId} 使用 SSH 模式`
            );
            try {
                return await createSshFallbackShell({
                    sshClient,
                    terminalId,
                    cwd,
                    displayNum,
                    cols: safeCols,
                    rows: safeRows,
                    shellPath,
                    shellType,
                    shellSource,
                });
            } catch (err) {
                console.error(`❌ [create-shell] SSH 降级终端创建失败:`, err);
                return {
                    success: false,
                    error: options.forceExec
                        ? `SSH 降级终端失败: ${err.message}`
                        : `Agent 未就绪，且 SSH 降级终端失败: ${err.message}`,
                };
            }
        }

        try {
            let ptyId;
            try {
                ({ ptyId } = await agent.ptyOpen({
                    cols: safeCols,
                    rows: safeRows,
                    cwd: (cwd && typeof cwd === 'string' && cwd.trim().startsWith('/'))
                        ? cwd.trim()
                        : undefined,
                    shell: shellPath,
                    args: shellArgs,
                }));
            } catch (ptyErr) {
                console.warn(`[create-shell] Agent PTY 创建失败，终端 ${terminalId} 使用 SSH 降级模式:`, ptyErr.message);
                return await createSshFallbackShell({
                    sshClient,
                    terminalId,
                    cwd,
                    displayNum,
                    cols: safeCols,
                    rows: safeRows,
                    shellPath,
                    shellType,
                    shellSource,
                });
            }

            // ---------- 订阅输出 ----------
            const unsubscribeOutput = agent.onPtyOutput((params) => {
                if (params.ptyId !== ptyId) return;
                const output = params.data || '';
                try {
                    parseShellIntegration(output, terminalId, displayNum);
                } catch (e) {
                    console.warn('⚠️ OSC 解析失败:', e.message);
                }
                sendShellData(terminalId, output);
            });

            const unsubscribeExit = agent.onPtyExit((params) => {
                if (params.ptyId !== ptyId) return;
                console.log(`📟 终端 ${terminalId} pty 退出 code=${params.exitCode}`);
                // 清理 rc-done 监听
                const entry = terminalShells.get(terminalId);
                if (entry?.rcDoneListener && mainWindowRef && !mainWindowRef.isDestroyed()) {
                    try {
                        mainWindowRef.webContents.removeListener('ssh:rc-done', entry.rcDoneListener);
                    } catch (_) {}
                }
                terminalShells.delete(terminalId);
                cleanupTerminalPending(terminalId);
            });

            // ============================================================
            // 注入 shell integration
            // ============================================================

            let rcDoneListener = null;

            if (shellType === 'zsh') {
                // zsh：延迟注入（等 .zshrc 加载完）
                let injected = false;
                const doInject = () => {
                    if (injected) return;
                    injected = true;
                    try {
                        agent.ptyWrite(ptyId, getShellIntegrationWrite('zsh')).catch(() => {});
                    } catch (e) {}
                };
                const unsub = agent.onPtyOutput((params) => {
                    if (params.ptyId !== ptyId) return;
                    setTimeout(doInject, 500);
                    unsub();
                });
                setTimeout(doInject, 3000);
            } else {
                // ============================================================
                // bash：source rc → 等 RcDone 哨兵 → 注入 integration
                //
                // source 命令末尾 printf 一个 OSC 序列，ShellIntegrationParser
                // 解析到后广播 ssh:rc-done，这里收到再注入。
                // 这样 .bashrc 慢也不会把 integration 插到 source 中间。
                // ============================================================
                try {
                    agent.ptyWrite(
                        ptyId,
                        'source ~/.bash_profile 2>/dev/null || true; ' +
                        'source ~/.bashrc 2>/dev/null || true; ' +
                        'printf "\\033]633;P;RcDone=1\\033\\\\"; ' +
                        'true\r'
                    ).catch(() => {});
                } catch (e) {}

                let injected = false;
                const doInject = () => {
                    if (injected) return;
                    injected = true;
                    try {
                        agent.ptyWrite(ptyId, getShellIntegrationWrite('bash')).catch(() => {});
                    } catch (e) {}
                };

                rcDoneListener = (data) => {
                    if (data?.terminalId !== terminalId) return;
                    doInject();
                };

                if (mainWindowRef && !mainWindowRef.isDestroyed()) {
                    mainWindowRef.webContents.on('ssh:rc-done', rcDoneListener);
                }

                // 兜底：10 秒还没等到就强注（防 sentinel 丢失）
                setTimeout(() => {
                    if (injected) return;
                    console.warn(
                        `[create-shell] 终端 ${terminalId} rc-done 超时，强制注入`
                    );
                    doInject();
                }, 10000);
            }

            terminalShells.set(terminalId, {
                ptyId,
                displayNumber: displayNum,
                shellType,
                shellSource,
                unsubscribeOutput,
                unsubscribeExit,
                rcDoneListener,
            });

            return {
                success: true,
                terminalId,
                ptyId,
                cols: safeCols,
                rows: safeRows,
                shellPath,
                shellType,
                shellSource,
            };
        } catch (err) {
            console.error(`❌ [create-shell] 创建终端失败:`, err);
            return { success: false, error: err.message };
        }
    });

    // ============================================================
    // 写数据
    // ============================================================
    ipcMain.on('ssh:shell-write', async (event, { terminalId, data }) => {
        const entry = terminalShells.get(terminalId);
        if (!entry) return;

        if (entry.mode === 'ssh') {
            try {
                entry.stream.write(data);
            } catch (e) {
                console.warn(`⚠️ 终端 ${terminalId} 写入失败:`, e.message);
            }
            return;
        }

        const agent = getAgentClient();
        if (!agent.isReady()) return;
        try {
            await agent.ptyWrite(entry.ptyId, data);
        } catch (e) {
            console.warn(`⚠️ 终端 ${terminalId} 写入失败:`, e.message);
        }
    });

    // ============================================================
    // resize
    // ============================================================
    ipcMain.on('ssh:resize-shell', async (event, { terminalId, cols, rows }) => {
        const entry = terminalShells.get(terminalId);
        if (!entry) return;
        const safeCols = (typeof cols === 'number' && cols > 0) ? cols : 120;
        const safeRows = (typeof rows === 'number' && rows > 0) ? rows : 30;

        if (entry.mode === 'ssh') {
            try {
                entry.stream.setWindow(safeRows, safeCols, 0, 0);
            } catch (e) {}
            return;
        }

        const agent = getAgentClient();
        if (!agent.isReady()) return;
        try {
            await agent.ptyResize(entry.ptyId, safeCols, safeRows);
        } catch (e) {}
    });

    // ============================================================
    // 关闭
    // ============================================================
    ipcMain.handle('ssh:close-shell', async (event, terminalId) => {
        const entry = terminalShells.get(terminalId);
        if (!entry) return { success: false, error: '终端不存在' };

        // 清理 rc-done 监听
        if (entry.rcDoneListener && mainWindowRef && !mainWindowRef.isDestroyed()) {
            try {
                mainWindowRef.webContents.removeListener('ssh:rc-done', entry.rcDoneListener);
            } catch (_) {}
        }

        try {
            if (entry.unsubscribeOutput) entry.unsubscribeOutput();
            if (entry.unsubscribeExit) entry.unsubscribeExit();
        } catch (_) {}
        try {
            if (entry.mode === 'ssh') {
                entry.stream.end();
                entry.stream.destroy?.();
            } else {
                const agent = getAgentClient();
                if (agent.isReady()) await agent.ptyClose(entry.ptyId);
            }
        } catch (_) {}
        terminalShells.delete(terminalId);
        cleanupTerminalPending(terminalId);
        return { success: true };
    });

    ipcMain.handle('ssh:close-all-shells', async () => {
        const ids = Array.from(terminalShells.keys());
        for (const id of ids) {
            const entry = terminalShells.get(id);

            if (entry.rcDoneListener && mainWindowRef && !mainWindowRef.isDestroyed()) {
                try {
                    mainWindowRef.webContents.removeListener('ssh:rc-done', entry.rcDoneListener);
                } catch (_) {}
            }

            try {
                if (entry.unsubscribeOutput) entry.unsubscribeOutput();
                if (entry.unsubscribeExit) entry.unsubscribeExit();
            } catch (_) {}
            try {
                if (entry.mode === 'ssh') {
                    entry.stream.end();
                    entry.stream.destroy?.();
                } else {
                    const agent = getAgentClient();
                    if (agent.isReady()) await agent.ptyClose(entry.ptyId);
                }
            } catch (_) {}
            cleanupTerminalPending(id);
        }
        terminalShells.clear();
        return { success: true };
    });
}

export function cleanupTerminals() {
    for (const [id, entry] of terminalShells) {
        if (entry.rcDoneListener && mainWindowRef && !mainWindowRef.isDestroyed()) {
            try {
                mainWindowRef.webContents.removeListener('ssh:rc-done', entry.rcDoneListener);
            } catch (_) {}
        }

        try {
            if (entry.unsubscribeOutput) entry.unsubscribeOutput();
            if (entry.unsubscribeExit) entry.unsubscribeExit();
        } catch (_) {}
        try {
            if (entry.mode === 'ssh') {
                entry.stream.end();
                entry.stream.destroy?.();
            } else {
                const agent = getAgentClient();
                if (agent.isReady()) agent.ptyClose(entry.ptyId);
            }
        } catch (_) {}
        cleanupTerminalPending(id);
    }
    terminalShells.clear();
}