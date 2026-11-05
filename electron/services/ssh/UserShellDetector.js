// electron/services/ssh/UserShellDetector.js
import { executeCommand } from './SSHCommandExecutor.js';

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

let _cached = null;
let _cachedAt = 0;
const TTL = 5 * 60 * 1000;

/**
 * 三级探测用户真实交互 shell
 *   只支持 bash / zsh，其他（fish、nushell、xonsh 等）一律回退 bash
 *
 * 返回 { shell, source }
 *   source: 'passwd' | 'bashrc-exec' | 'fallback'
 */
export async function detectUserShell({ force = false } = {}) {
    if (!force && _cached && Date.now() - _cachedAt < TTL) {
        return _cached;
    }

    let shell = '/bin/bash';
    let source = 'fallback';

    // ---------- 1. getent ----------
    try {
        const r = await executeCommand('getent passwd $USER | cut -d: -f7', {
            background: false,
            timeout: 5000,
        });
        const s = (r.stdout || '').trim();
        // 只认 bash / zsh
        if (s && /\/(bash|zsh)$/.test(s)) {
            shell = s;
            source = 'passwd';
        }
    } catch (e) {
        console.warn('[detectUserShell] getent 失败:', e.message);
    }

    // ---------- 2. .bashrc 里的 exec ----------
    try {
        const r = await executeCommand(
            `grep -nE '^[^#]*\\bexec\\s+' ~/.bashrc 2>/dev/null | head -5`,
            { background: false, timeout: 5000 }
        );
        const lines = (r.stdout || '').trim().split('\n').filter(Boolean);

        let homeDir = null;

        for (const line of lines) {
            const m = line.match(/\bexec\s+(\S+)/);
            if (!m) continue;

            let target = m[1];

            if (target.startsWith('~') || target.startsWith('$HOME')) {
                if (!homeDir) {
                    try {
                        const rh = await executeCommand('echo $HOME', {
                            background: false,
                            timeout: 3000,
                        });
                        homeDir = (rh.stdout || '').trim() || '~';
                    } catch (e) {
                        homeDir = '~';
                    }
                }
                target = target.replace(/^~/, homeDir).replace(/^\$HOME/, homeDir);
            }

            target = target.split(/\s/)[0];

            try {
                const chk = await executeCommand(
                    `test -x ${shellQuote(target)} && echo "${target}"`,
                    { background: false, timeout: 5000 }
                );
                const verified = (chk.stdout || '').trim();
                // 只认 bash / zsh
                if (verified && /\/(bash|zsh)$/.test(verified)) {
                    shell = verified;
                    source = 'bashrc-exec';
                    break;
                }
            } catch (e) {}
        }
    } catch (e) {
        console.warn('[detectUserShell] 解析 .bashrc exec 失败:', e.message);
    }

    // ---------- 3. 兜底 ----------
    if (!/\/(bash|zsh)$/.test(shell)) {
        shell = '/bin/bash';
        source = 'fallback';
    }

    _cached = { shell, source };
    _cachedAt = Date.now();

    console.log(`🐚 [detectUserShell] shell=${shell} source=${source}`);
    return _cached;
}

export function guessShellType(p) {
    if (!p) return 'bash';
    if (/\bzsh\b/.test(p)) return 'zsh';
    return 'bash';   // bash 和其他都按 bash 处理
}

export function clearUserShellCache() {
    _cached = null;
    _cachedAt = 0;
}