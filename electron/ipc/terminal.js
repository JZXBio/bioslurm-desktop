// electron/ipc/terminal.js
import { ipcMain, app, dialog } from 'electron';
import { Buffer } from 'buffer';
import path from 'path';
import os from 'os';
import { getAgentClient } from '../services/ssh/AgentClient.js';
import {
    getSshClient,
    getConnectedStatus,
    getUserInfo,
    getCurrentAgentMode,
    getCurrentConnectionConfig,
    waitForAgentReady,
} from '../services/ssh/SSHConnectionPool.js';
import {
    parseShellIntegration,
    cleanupTerminalPending,
    setRemoteIdentity,
} from '../services/ssh/ShellIntegrationParser.js';
import { prepareShellIntegration } from '../services/ssh/ShellIntegrationInstaller.js';
import { detectUserShell, guessShellType } from '../services/ssh/UserShellDetector.js';
import { getTerminalShellSetting } from '../services/config.js';
import { executeCommand } from '../services/ssh/SSHCommandExecutor.js';
import {
    maybeStartLoginScript,
    feedLoginScript,
    disposeLoginScript,
    buildEngineSteps,
} from '../services/ssh/scripts/loginScriptRunner.js';
import { createZmodemTerminalSession } from '../services/ssh/connection/zmodemTransfer.js';

let mainWindowRef = null;

// terminalId -> { ptyId, displayNumber, shellType, shellSource, unsubscribeOutput, unsubscribeExit }
const terminalShells = new Map();
const zmodemSessions = new Map();

// Login-script engines must be stopped before terminal pending state is dropped.
function cleanupTerminalSession(terminalId) {
    disposeLoginScript(terminalId);
    const zmodem = zmodemSessions.get(terminalId);
    if (zmodem) {
        try { zmodem.dispose(); } catch (_) {}
        zmodemSessions.delete(terminalId);
    }
    cleanupTerminalPending(terminalId);
}

// ============================================================
// 终端输出批处理
//   - 每个 terminalId 独立累积，约 8ms 或累计 64KB 合并为一次 IPC 发送
//   - 只合并“输出”，不触碰输入 / 回显链路
//   - 关闭、错误、重建、close-all、cleanupTerminals、PTY 退出等路径
//     都必须先 flush，避免尾部输出被定时器/高水位逻辑吞掉
// ============================================================
const SHELL_OUTPUT_FLUSH_MS = 8;
const SHELL_OUTPUT_FLUSH_BYTES = 64 * 1024;
// terminalId -> { chunks: Array<string|Uint8Array>, bytes: number, timer: Timeout | null }
const shellOutputBuffers = new Map();

export function setMainWindowRef(window) {
    mainWindowRef = window;
}

function canSendToRenderer() {
    return !!(mainWindowRef && !mainWindowRef.isDestroyed());
}

// 立即发送（不经过批处理队列），仅由 flush 流程调用
function sendShellDataNow(terminalId, data) {
    if (!canSendToRenderer()) return;
    try {
        mainWindowRef.webContents.send(`ssh:shell-data:${terminalId}`, data);
    } catch (e) {
        console.warn(`⚠️ 终端 ${terminalId} 输出发送失败:`, e.message);
    }
}

// 兼容 string / Buffer / Uint8Array；空数据直接忽略，其他类型按字符串处理
function normalizeShellOutputChunk(data) {
    if (data == null) return null;
    if (typeof data === 'string') return data.length > 0 ? data : null;
    if (Buffer.isBuffer(data)) return data.length > 0 ? data : null;
    if (data instanceof Uint8Array) return data.byteLength > 0 ? data : null;
    const text = String(data);
    return text.length > 0 ? text : null;
}

function shellOutputChunkBytes(chunk) {
    if (typeof chunk === 'string') return Buffer.byteLength(chunk, 'utf8');
    return chunk.byteLength;
}

function toOutputBuffer(chunk) {
    if (Buffer.isBuffer(chunk)) return chunk;
    if (chunk instanceof Uint8Array) {
        return Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength);
    }
    return Buffer.from(String(chunk), 'utf8');
}

// 纯字符串批次保持原样（与批处理前完全一致）；含二进制块时按 Buffer 拼接
function buildShellOutputPayload(chunks) {
    if (chunks.length === 1) return chunks[0];
    if (chunks.every((chunk) => typeof chunk === 'string')) return chunks.join('');
    return Buffer.concat(chunks.map(toOutputBuffer));
}

function flushShellOutput(terminalId) {
    const buffer = shellOutputBuffers.get(terminalId);
    if (!buffer) return;
    shellOutputBuffers.delete(terminalId);
    if (buffer.timer) {
        clearTimeout(buffer.timer);
        buffer.timer = null;
    }
    if (!buffer.chunks.length) return;

    const payload = buildShellOutputPayload(buffer.chunks);
    buffer.chunks = [];
    buffer.bytes = 0;
    if (payload != null) sendShellDataNow(terminalId, payload);
}

function flushAllShellOutput() {
    for (const terminalId of Array.from(shellOutputBuffers.keys())) {
        flushShellOutput(terminalId);
    }
}

// Shell integration OSC（633/133）会触发 command-start/end、ready 等事件。
// 批处理下如果当前块携带这些标记，先把此前缓冲的输出送出，维持
// “此前输出 → 集成事件 → 当前块输出”的原有跨通道顺序，避免命令回显
// 晚于 command-start 事件而影响前端命令跳转标记的定位。
const SHELL_INTEGRATION_OSC_RE = new RegExp(`${String.fromCharCode(0x1b)}\\](?:633|133);`);
function flushBeforeShellIntegration(terminalId, output) {
    if (typeof output === 'string' && SHELL_INTEGRATION_OSC_RE.test(output)) {
        flushShellOutput(terminalId);
    }
}

function sendShellData(terminalId, data, options = {}) {
    // 窗口已销毁时直接丢弃，不留下无主缓冲与定时器
    if (!canSendToRenderer()) {
        const stale = shellOutputBuffers.get(terminalId);
        if (stale) {
            if (stale.timer) clearTimeout(stale.timer);
            shellOutputBuffers.delete(terminalId);
        }
        return;
    }

    const chunk = normalizeShellOutputChunk(data);
    if (chunk == null) return;

    // Mirror output into the login-script expect engine (passive; it never
    // consumes or alters data). Active only while a script is running.
    feedLoginScript(terminalId, chunk);

    let buffer = shellOutputBuffers.get(terminalId);
    if (!buffer) {
        buffer = { chunks: [], bytes: 0, timer: null };
        shellOutputBuffers.set(terminalId, buffer);
    }
    buffer.chunks.push(chunk);
    buffer.bytes += shellOutputChunkBytes(chunk);

    // 高水位或要求立即发送（错误提示等）：同步送出当前全部缓冲，保证顺序
    if (buffer.bytes >= SHELL_OUTPUT_FLUSH_BYTES || options.immediate) {
        flushShellOutput(terminalId);
        return;
    }

    // 从首块开始计时，不做 debounce，避免持续输出时尾部迟迟不发送
    if (!buffer.timer) {
        buffer.timer = setTimeout(() => {
            buffer.timer = null;
            if (shellOutputBuffers.get(terminalId) !== buffer) return;
            flushShellOutput(terminalId);
        }, SHELL_OUTPUT_FLUSH_MS);
    }
}

function sendShellReady(terminalId, shellType) {
    // 先送出已缓冲的初始输出（如 prompt / cd 回显），保证其顺序早于 ready
    flushShellOutput(terminalId);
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
    x11 = false,
    zmodem = false,
}) {
    const stream = await new Promise((resolve, reject) => {
        sshClient.shell(
            {
                term: 'xterm-256color',
                cols,
                rows,
            },
            x11 ? { x11: true } : undefined,
            (err, shellStream) => {
                if (err) reject(new Error(`SSH 终端创建失败: ${err.message}`));
                else resolve(shellStream);
            }
        );
    });

    let initialCwdWritten = false;
    const writeInitialCwd = () => {
        if (initialCwdWritten) return;
        initialCwdWritten = true;
        if (cwd && typeof cwd === 'string' && cwd.trim().startsWith('/')) {
            try {
                stream.write(`cd -- ${shellQuote(cwd.trim())}\r`);
            } catch (_) {}
        }
    };
    // Login scripts drive menu bastions; only send the initial `cd` after a
    // successful script run (timeout/error must not inject a command into a
    // still-open menu).
    const loginScriptHandle = maybeStartLoginScript({
        terminalId,
        write: (text) => stream.write(text),
        onFinished: ({ reason }) => {
            if (reason === 'done') writeInitialCwd();
        },
    });

    const emitTerminalText = (data) => {
        const text = Buffer.isBuffer(data) ? data.toString('utf8') : String(data ?? '');
        flushBeforeShellIntegration(terminalId, text);
        try {
            parseShellIntegration(text, terminalId, displayNum);
        } catch (e) {
            console.warn('OSC 解析失败:', e.message);
        }
        sendShellData(terminalId, text);
    };

    let zmodemSession = null;
    if (zmodem) {
        const pickSendFiles = async () => {
            const defaultDir = (() => {
                try { return app.getPath('downloads'); } catch (_) { return path.join(os.homedir(), 'Downloads'); }
            })();
            const options = {
                title: '选择要通过 ZMODEM 发送的文件',
                defaultPath: defaultDir,
                properties: ['openFile', 'multiSelections'],
            };
            const result = mainWindowRef && !mainWindowRef.isDestroyed()
                ? await dialog.showOpenDialog(mainWindowRef, options)
                : await dialog.showOpenDialog(options);
            return result.canceled ? [] : result.filePaths;
        };
        try {
            zmodemSession = createZmodemTerminalSession({
                terminalId,
                writeRaw: (buf) => {
                    try { stream.write(buf); } catch (err) {
                        console.warn(`终端 ${terminalId} ZMODEM 写入失败:`, err.message);
                    }
                },
                emit: (buf) => emitTerminalText(buf),
                emitStatus: (text) => sendShellData(terminalId, text, { immediate: true }),
                getDownloadDir: () => {
                    if (process.env.BIOSLURM_ZMODEM_DOWNLOAD_DIR) return process.env.BIOSLURM_ZMODEM_DOWNLOAD_DIR;
                    try { return app.getPath('downloads'); } catch (_) { return path.join(os.homedir(), 'Downloads'); }
                },
                pickSendFiles,
                log: (message) => console.warn(message),
            });
            zmodemSessions.set(terminalId, zmodemSession);
        } catch (err) {
            console.warn(`终端 ${terminalId} 初始化 ZMODEM 失败:`, err.message);
            zmodemSession = null;
        }
    }

    const onData = (chunk) => {
        if (zmodemSession) {
            zmodemSession.handleOutput(chunk);
            return;
        }
        const data = chunk.toString('utf8');
        flushBeforeShellIntegration(terminalId, data);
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
        // 关闭前 flush 尾部输出
        flushShellOutput(terminalId);
        terminalShells.delete(terminalId);
        cleanupTerminalSession(terminalId);
    });

    stream.on('error', (err) => {
        console.warn(`⚠️ 终端 ${terminalId} SSH 降级 shell 错误:`, err.message);
        // immediate：连同已缓冲输出一起立即送出，错误提示不延迟
        sendShellData(
            terminalId,
            `\r\n\x1b[31mSSH 终端错误: ${err.message}\x1b[0m\r\n`,
            { immediate: true }
        );
        terminalShells.delete(terminalId);
        cleanupTerminalSession(terminalId);
    });

    terminalShells.set(terminalId, {
        mode: 'ssh',
        stream,
        displayNumber: displayNum,
        shellType,
        shellSource: 'ssh-fallback',
        unsubscribeOutput: null,
        unsubscribeExit: null,
        zmodemSession,
    });

    // 写入初始 cwd；不强制替换用户默认 shell，避免依赖 shell 类型
    if (!loginScriptHandle) writeInitialCwd();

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

        // 同名终端重建 / 连接异常前，先送出旧缓冲，避免尾部输出被吞或与新输出错序
        flushShellOutput(terminalId);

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
            cleanupTerminalSession(terminalId);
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

        // Baseline args used when no integration startup files are prepared
        // (e.g. login-script terminals). The init-file / ZDOTDIR paths set
        // their own args in prepareShellIntegration().
        const shellArgs = shellType === 'zsh' ? ['-il'] : ['-i'];

        console.log(
            `📟 [create-shell] shell=${shellPath} args=${shellArgs.join(' ')} source=${shellSource}`
        );

        // Login scripts drive menu bastions; they need the raw shell prompt, so
        // do not load shell integration for those terminals.
        const loginScriptConfig = getCurrentConnectionConfig()?.options?.loginScript;
        let hasLoginScript = false;
        try {
            hasLoginScript = Boolean(
                loginScriptConfig?.enabled &&
                buildEngineSteps(loginScriptConfig.steps).length > 0
            );
        } catch (_) {}

        // X11 forwarding and ZMODEM need an SSH session channel / raw byte
        // stream. The remote Agent PTY can support neither, so such sites use
        // the SSH fallback shell for terminals.
        const forwardingOptions = getCurrentConnectionConfig()?.options?.forwarding || {};
        const x11Enabled = Boolean(forwardingOptions.x11);
        const zmodemEnabled = Boolean(forwardingOptions.zmodem);
        const sshOnlyFeatures = [x11Enabled ? 'X11' : '', zmodemEnabled ? 'ZMODEM' : ''].filter(Boolean).join('/');
        if (x11Enabled || zmodemEnabled) {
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
                    x11: x11Enabled,
                    zmodem: zmodemEnabled,
                });
            } catch (err) {
                console.error(`[create-shell] ${sshOnlyFeatures} 终端创建失败:`, err);
                return { success: false, error: `${sshOnlyFeatures} 需要 SSH 通道，但创建终端失败: ${err.message}` };
            }
        }

        // User preference: prefer a real SSH login shell over Agent PTY even
        // when the Agent is ready (e.g. to see server MOTD / login welcome).
        if (getTerminalShellSetting().launchMode === 'native') {
            console.log(`[create-shell] 终端启动方式=优先原生 SSH Shell，终端 ${terminalId} 使用 SSH 模式`);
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
                console.warn(`[create-shell] 原生 SSH Shell 创建失败:`, err.message);
                const canUseAgent = agent.isReady() && !options.forceExec && getCurrentAgentMode() !== 'exec';
                if (!canUseAgent) {
                    return { success: false, error: `原生 SSH Shell 创建失败: ${err.message}` };
                }
                console.warn(`[create-shell] 优先原生 Shell 失败，终端 ${terminalId} 回退 Agent PTY`);
            }
        }

        // 连接成功后 Agent 改为后台初始化；这里等待它，而不是立即降级到
        // 原生 SSH。若后台已经失败/用户选择 EXEC，则跳过并走原降级分支。
        if (!options.forceExec && !agent.isReady()) {
            console.log(`[create-shell] 终端 ${terminalId} 等待后台终端服务初始化...`);
            await waitForAgentReady(45000);
            if (agent.isReady()) {
                console.log(`[create-shell] 终端 ${terminalId} 终端服务已就绪`);
            }
        }

        if (!agent.isReady() || options.forceExec || getCurrentAgentMode() === 'exec') {
            console.warn(
                `[create-shell] ${options.forceExec ? '手动选择 SSH 降级' : getCurrentAgentMode() === 'exec' ? '全局 EXEC 模式' : '终端服务未就绪'}，终端 ${terminalId} 使用 SSH 模式`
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
                        : `终端服务未就绪，且 SSH 降级终端失败: ${err.message}`,
                };
            }
        }

        // Load the OSC integration from shell startup files under ~/.bioslurm.
        // No command is typed into the PTY, so shell history stays clean and
        // the user's rc output (welcome banners etc.) is preserved.
        let integrationLaunch = null;
        if (!hasLoginScript) {
            let remoteHome = userInfo?.homeDir || '';
            if (!remoteHome) {
                try {
                    const info = await agent.userinfo();
                    remoteHome = info?.homeDir || '';
                } catch (_) {}
            }
            try {
                integrationLaunch = await prepareShellIntegration({
                    agent,
                    shellType,
                    homeDir: remoteHome,
                });
                console.log(
                    `🧩 [create-shell] shell integration 启动文件就绪: ${integrationLaunch.paths.dir} ` +
                    `(${shellType}, args=${integrationLaunch.args.join(' ')})`
                );
            } catch (prepErr) {
                console.warn(
                    `[create-shell] Shell integration 启动文件准备失败，回退原生 SSH 终端:`,
                    prepErr.message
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
                } catch (fallbackErr) {
                    return {
                        success: false,
                        error: `Shell 启动脚本准备失败（${prepErr.message}），且 SSH 降级终端失败: ${fallbackErr.message}`,
                    };
                }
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
                    args: integrationLaunch ? integrationLaunch.args : shellArgs,
                    env: integrationLaunch?.env && Object.keys(integrationLaunch.env).length
                        ? integrationLaunch.env
                        : undefined,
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
            // Login scripts consume raw PTY output through sendShellData and
            // write through ptyWrite. Start before subscribing to output so a
            // menu prompt in the very first chunk cannot be missed.
            maybeStartLoginScript({
                terminalId,
                write: (text) => agent.ptyWrite(ptyId, text),
            });
            const unsubscribeOutput = agent.onPtyOutput((params) => {
                if (params.ptyId !== ptyId) return;
                const output = params.data || '';
                flushBeforeShellIntegration(terminalId, output);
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
                // PTY 异常退出 / 正常退出：先送出尚未合并发送的尾部输出
                flushShellOutput(terminalId);
                terminalShells.delete(terminalId);
                cleanupTerminalSession(terminalId);
            });

            terminalShells.set(terminalId, {
                ptyId,
                displayNumber: displayNum,
                shellType,
                shellSource,
                unsubscribeOutput,
                unsubscribeExit,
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
            // 创建中途失败：兜底送出已到达的输出
            flushShellOutput(terminalId);
            disposeLoginScript(terminalId);
            { const zm = zmodemSessions.get(terminalId); if (zm) { try { zm.dispose(); } catch (_) {} zmodemSessions.delete(terminalId); } }
            return { success: false, error: err.message };
        }
    });

    // ============================================================
    // 写数据
    // ============================================================
    ipcMain.on('ssh:shell-write', async (event, { terminalId, data }) => {
        const entry = terminalShells.get(terminalId);
        if (!entry) return;

        // ZMODEM owns the wire while active; Ctrl+C inside handleInput cancels.
        if (entry.zmodemSession && entry.zmodemSession.handleInput(data)) return;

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
        // 关闭前 flush 尾部输出（即使 entry 已不存在，也清理可能残留的缓冲）
        flushShellOutput(terminalId);

        const entry = terminalShells.get(terminalId);
        if (!entry) return { success: false, error: '终端不存在' };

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
        cleanupTerminalSession(terminalId);
        return { success: true };
    });

    ipcMain.handle('ssh:close-all-shells', async () => {
        const ids = Array.from(terminalShells.keys());
        flushAllShellOutput();
        for (const id of ids) {
            const entry = terminalShells.get(id);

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
            cleanupTerminalSession(id);
        }
        terminalShells.clear();
        // 关闭过程中（await 期间）仍可能有输出到达，清空后兜底再 flush 一次
        flushAllShellOutput();
        return { success: true };
    });
}

export function cleanupTerminals() {
    flushAllShellOutput();
    for (const [id, entry] of terminalShells) {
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
        cleanupTerminalSession(id);
    }
    terminalShells.clear();
    // 关闭过程中可能又有输出进入缓冲，退出前兜底 flush
    flushAllShellOutput();
}
