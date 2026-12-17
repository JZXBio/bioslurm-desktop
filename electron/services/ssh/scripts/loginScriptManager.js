// electron/services/ssh/scripts/loginScriptManager.js
//
// Pure login-script manager (no Electron / SSH pool imports) so it can be
// unit tested with injected config and connection-state subscription.
// The production singleton wiring lives in loginScriptRunner.js.

import { createExpectEngine } from './expectEngine.js';

export const DEFAULT_LOGIN_STEP_TIMEOUT_MS = 15000;

function defaultLog(message) {
    console.warn(message);
}

// Decode the small escape vocabulary users expect in login scripts.
// Unknown escapes (e.g. \d) are preserved literally.
export function decodeSendEscapes(raw) {
    const text = String(raw ?? '');
    let out = '';
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (ch !== '\\' || i + 1 >= text.length) {
            out += ch;
            continue;
        }
        const next = text[i + 1];
        if (next === 'r') { out += '\r'; i += 1; continue; }
        if (next === 'n') { out += '\n'; i += 1; continue; }
        if (next === 't') { out += '\t'; i += 1; continue; }
        if (next === '\\') { out += '\\'; i += 1; continue; }
        if (next === 'x' && /^[0-9a-fA-F]{2}$/.test(text.slice(i + 2, i + 4))) {
            out += String.fromCharCode(parseInt(text.slice(i + 2, i + 4), 16));
            i += 3;
            continue;
        }
        out += ch;
    }
    return out;
}

export function prepareSendText(step) {
    const decoded = decodeSendEscapes(step?.send);
    if (!decoded) return '';
    if (step?.appendEnter !== false && !/[\r\n]$/.test(decoded)) {
        return `${decoded}\r`;
    }
    return decoded;
}

export function buildEngineSteps(steps) {
    if (!Array.isArray(steps)) return [];
    return steps
        .map((step) => {
            if (!step || typeof step !== 'object') return null;
            const expect = typeof step.expect === 'string' ? step.expect : '';
            const send = prepareSendText(step);
            if (!expect && !send) return null;
            return {
                name: step.name || '',
                expect,
                send,
                isRegex: Boolean(step.isRegex),
                caseSensitive: Boolean(step.caseSensitive),
                timeoutMs: Number.isFinite(Number(step.timeoutMs))
                    ? Math.max(1000, Math.min(300000, Math.trunc(Number(step.timeoutMs))))
                    : DEFAULT_LOGIN_STEP_TIMEOUT_MS,
            };
        })
        .filter(Boolean);
}

function describeStep(info) {
    const index = Number.isInteger(info?.stepIndex) ? info.stepIndex + 1 : '?';
    const name = info?.stepName ? `「${info.stepName}」` : '';
    return `步骤 ${index}${name}`;
}

export function createLoginScriptManager({
    getConfig,
    subscribe,
    log = defaultLog,
} = {}) {
    const activeScripts = new Map(); // terminalId -> handle

    const readConfig = () => {
        try {
            return typeof getConfig === 'function' ? getConfig() : null;
        } catch (err) {
            log(`[login-script] 读取配置失败：${err?.message || err}`);
            return null;
        }
    };

    const disposeLoginScript = (terminalId) => {
        const handle = activeScripts.get(terminalId);
        if (!handle) return false;
        try { handle.dispose?.(); } catch (_) {}
        activeScripts.delete(terminalId);
        return true;
    };

    const disposeAllLoginScripts = () => {
        for (const terminalId of Array.from(activeScripts.keys())) {
            disposeLoginScript(terminalId);
        }
    };

    const feedLoginScript = (terminalId, data) => {
        const handle = activeScripts.get(terminalId);
        if (!handle?.engine || data == null) return false;
        try {
            return handle.engine.feed(data);
        } catch (err) {
            log(`[login-script] 终端 ${terminalId} 处理输出失败：${err?.message || err}`);
            return false;
        }
    };

    const maybeStartLoginScript = ({ terminalId, write, onFinished, log: stepLog = log } = {}) => {
        if (terminalId == null || typeof write !== 'function') return null;

        // Defensive: a rebuilt terminalId should not inherit an old engine.
        if (activeScripts.has(terminalId)) disposeLoginScript(terminalId);

        const script = readConfig()?.options?.loginScript;
        if (!script?.enabled) return null;
        const steps = buildEngineSteps(script.steps);
        if (steps.length === 0) return null;

        let finished = false;
        let engine = null;
        const handle = {
            terminalId,
            engine: null,
            dispose: null,
        };

        const finish = (reason, info) => {
            if (finished) return;
            finished = true;
            if (activeScripts.get(terminalId) === handle) activeScripts.delete(terminalId);
            if (typeof onFinished === 'function') {
                try {
                    onFinished({ reason, info });
                } catch (err) {
                    stepLog(`[login-script] 终端 ${terminalId} onFinished 回调失败：${err?.message || err}`);
                }
            }
        };

        try {
            engine = createExpectEngine({
                steps,
                autoStart: false,
                overallTimeoutMs: 0,
                onSend: (text) => {
                    try {
                        const result = write(text);
                        if (result && typeof result.catch === 'function') {
                            result.catch((err) => {
                                stepLog(`[login-script] 终端 ${terminalId} 写入终端失败：${err?.message || err}`);
                            });
                        }
                    } catch (err) {
                        stepLog(`[login-script] 终端 ${terminalId} 写入终端失败：${err?.message || err}`);
                        throw err;
                    }
                },
                onDone: (info) => {
                    stepLog(`[login-script] 终端 ${terminalId} 登录脚本完成（${steps.length} 步）`);
                    finish('done', info);
                },
                onTimeout: (info) => {
                    stepLog(`[login-script] 终端 ${terminalId} ${describeStep(info)} 等待超时（${info?.kind || 'step'}），已停止登录脚本`);
                    finish('timeout', info);
                },
                onError: (info) => {
                    stepLog(`[login-script] 终端 ${terminalId} 登录脚本错误：${info?.code || 'UNKNOWN'}${info?.message ? ` - ${info.message}` : ''}`);
                    finish('error', info);
                },
                onOverflow: () => {
                    stepLog(`[login-script] 终端 ${terminalId} 输出超过缓冲上限，已截断旧内容`);
                },
            });
        } catch (err) {
            stepLog(`[login-script] 终端 ${terminalId} 初始化失败：${err?.message || err}`);
            return null;
        }

        handle.engine = engine;
        handle.dispose = () => {
            if (finished) return;
            finished = true;
            if (activeScripts.get(terminalId) === handle) activeScripts.delete(terminalId);
            try { engine.dispose(); } catch (_) {}
        };
        activeScripts.set(terminalId, handle);

        let started = false;
        try {
            started = engine.start();
        } catch (err) {
            stepLog(`[login-script] 终端 ${terminalId} 启动失败：${err?.message || err}`);
            started = false;
        }
        if (!started) {
            if (!finished) {
                finished = true;
                if (activeScripts.get(terminalId) === handle) activeScripts.delete(terminalId);
                try { engine.dispose(); } catch (_) {}
                if (typeof onFinished === 'function') {
                    try { onFinished({ reason: 'error' }); } catch (_) {}
                }
            }
            return null;
        }
        return handle;
    };

    const getActiveLoginScriptIds = () => Array.from(activeScripts.keys());

    if (typeof subscribe === 'function') {
        try {
            subscribe((event) => {
                if (event?.state === 'disconnected') disposeAllLoginScripts();
            });
        } catch (_) {}
    }

    return {
        maybeStartLoginScript,
        feedLoginScript,
        disposeLoginScript,
        disposeAllLoginScripts,
        getActiveLoginScriptIds,
    };
}
