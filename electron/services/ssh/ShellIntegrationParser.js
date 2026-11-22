// electron/services/ssh/ShellIntegrationParser.js
import { BrowserWindow } from 'electron';
import { createCommandHistory2 } from '../database/index.js';
import {
    getUserUuid,
    getServerConnectId,
    getUserInfo,
    getSessionId,
} from './SSHConnectionPool.js';

const pending = new Map();
const oscBuffer = new Map();
const rcDoneListeners = new Set();

export function onRcDone(listener) {
    rcDoneListeners.add(listener);
    return () => rcDoneListeners.delete(listener);
}

let cachedHostname = '';
let cachedUsername = '';

// 每个 terminalId 当前已知的 shell 类型（'bash' | 'zsh'）
const shellTypes = new Map();

export function setRemoteIdentity({ hostname, username }) {
    if (hostname) cachedHostname = hostname;
    if (username) cachedUsername = username;
}

export function getTerminalShellType(terminalId) {
    return shellTypes.get(terminalId) || 'bash';
}

function decodeHex(hex) {
    try {
        return Buffer.from(hex, 'hex').toString('utf8');
    } catch {
        return '';
    }
}

function broadcast(channel, payload) {
    try {
        const windows = BrowserWindow.getAllWindows();
        for (const w of windows) {
            if (w && w.webContents && !w.webContents.isDestroyed()) {
                w.webContents.send(channel, payload);
            }
        }
    } catch (e) {}
}

export function parseShellIntegration(data, terminalId, displayNumber) {
    if (!data) return;

    const prev = oscBuffer.get(terminalId) || '';
    const merged = prev + data;

    const regex = /\x1b\](633|133);([^\x07\x1b]*)(\x07|\x1b\\)/g;
    let match;
    let lastIndex = 0;

    while ((match = regex.exec(merged)) !== null) {
        const proto = match[1];
        const payload = match[2];
        lastIndex = regex.lastIndex;

        // ============================================================
        // 🔥 RcDone：source .bashrc 完成的哨兵
        //   由 create-shell 的 source 命令末尾 printf 发出
        // ============================================================
        if (proto === '633' && payload === 'P;RcDone=1') {
            broadcast('ssh:rc-done', { terminalId });
            for (const listener of rcDoneListeners) {
                try { listener(terminalId); } catch (_) {}
            }
            continue;
        }

        // ============================================================
        // Ready 事件（可带 Shell=xxx）
        // ============================================================
        if (proto === '633' && payload.startsWith('P;Ready=1')) {
            const m = payload.match(/Shell=(\w+)/);
            if (m) {
                const shell = m[1] === 'zsh' ? 'zsh' : 'bash';
                shellTypes.set(terminalId, shell);
                broadcast('ssh:shell-ready-with-type', { terminalId, shell });
            }
            broadcast('ssh:shell-ready', { terminalId });
            continue;
        }

        if (!pending.has(terminalId)) {
            pending.set(terminalId, {});
        }
        const state = pending.get(terminalId);

        if (proto === '633' && payload.startsWith('E;')) {
            const hex = payload.slice(2);
            const command = decodeHex(hex);
            if (command) {
                state.command = command;
                state.startedAt = new Date().toISOString();

                broadcast('ssh:shell-command-start', {
                    terminalId,
                    command,
                    cwd: state.cwd || '',
                    startedAt: state.startedAt,
                });
            }
            continue;
        }

        if (proto === '633' && payload.startsWith('D;')) {
            const exitCode = parseInt(payload.slice(2), 10);
            if (!isNaN(exitCode)) state.exitCode = exitCode;
            continue;
        }

        if ((proto === '633' || proto === '133') && payload.startsWith('P;Cwd=')) {
            const cwd = payload.slice(6);
            state.cwd = cwd;
            broadcast('ssh:shell-cwd', { terminalId, cwd });
            continue;
        }

        if (proto === '133' && payload === 'C') {
            if (!state.startedAt) {
                state.startedAt = new Date().toISOString();
            }
            continue;
        }

        if (proto === '133' && payload.startsWith('D;')) {
            const exitCode = parseInt(payload.slice(2), 10);
            state.exitCode = isNaN(exitCode) ? null : exitCode;
            state.finishedAt = new Date().toISOString();

            broadcast('ssh:shell-command-end', {
                terminalId,
                command: state.command || '',
                cwd: state.cwd || '',
                exitCode: state.exitCode,
                startedAt: state.startedAt,
                finishedAt: state.finishedAt,
                durationMs:
                    state.startedAt && state.finishedAt
                        ? new Date(state.finishedAt).getTime() - new Date(state.startedAt).getTime()
                        : null,
            });

            flushTerminalCommand(terminalId, state, displayNumber);

            state.command = '';
            state.startedAt = null;
            state.finishedAt = null;
            state.exitCode = null;
            continue;
        }
    }

    if (lastIndex < merged.length) {
        oscBuffer.set(terminalId, merged.slice(lastIndex));
    } else {
        oscBuffer.delete(terminalId);
    }
}

async function flushTerminalCommand(terminalId, state, displayNumber) {
    if (!state.command || state.command.trim() === '') {
        return;
    }

    const cmd = state.command.trim();

    if (cmd.startsWith('__bioslurm_')) {
        return;
    }

    const sessionId = getSessionId() || null;

    const terminalIdStr = String(terminalId);
    const displayIdStr = displayNumber != null
        ? String(displayNumber)
        : terminalIdStr;

    let durationMs = null;
    if (state.startedAt && state.finishedAt) {
        durationMs = new Date(state.finishedAt).getTime() - new Date(state.startedAt).getTime();
    }

    try {
        await createCommandHistory2({
            sessionId,
            terminalId: terminalIdStr,
            displayId: displayIdStr,
            command: state.command,
            cwd: state.cwd || '',
            exitCode: state.exitCode,
            remoteUsername: cachedUsername || '',
            hostname: cachedHostname || '',
            startedAt: state.startedAt,
            finishedAt: state.finishedAt,
            durationMs,
        });
        console.log(`📝 [终端 ${displayIdStr}] 记录命令: ${state.command}  (cwd=${state.cwd || '?'}, exit=${state.exitCode}, session=${sessionId})`);
    } catch (e) {
        console.warn('⚠️ 写入 command_history2 失败:', e.message);
    }
}

export function cleanupTerminalPending(terminalId) {
    pending.delete(terminalId);
    oscBuffer.delete(terminalId);
    shellTypes.delete(terminalId);
}