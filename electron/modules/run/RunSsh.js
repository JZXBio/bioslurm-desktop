// electron/modules/run/RunSsh.js
import { executeCommand } from '../../services/ssh/SSHCommandExecutor.js';

export function shQuote(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

export async function runRemote(command, options = {}) {
    const result = await executeCommand(command, { background: false, timeout: 60000, ...options });
    if (result?.success === false || (result?.code != null && result.code !== 0)) {
        throw new Error(result?.error || result?.stderr || `远程命令失败: ${command}`);
    }
    return result;
}

export async function ensureRemoteDir(dir) {
    const result = await runRemote(`mkdir -p ${shQuote(dir)} && cd ${shQuote(dir)} && pwd`);
    return String(result?.stdout || '').trim() || dir;
}

export async function uploadRemoteFile(filePath, content, mode = null) {
    const base64 = Buffer.from(String(content), 'utf8').toString('base64');
    const target = shQuote(filePath);
    const chmod = mode ? `chmod ${mode} "$tmp" && ` : '';
    // 原子写入：Orchestrator/Controller 会并发 watch 这些 JSON 文件。
    // 如果直接重定向到目标文件，watch 可能读到半个 JSON 并把它当成坏命令删除。
    const command = [
        `target=${target}`,
        'mkdir -p "$(dirname "$target")"',
        'tmp="$target.tmp.$$"',
        'base64 -d > "$tmp"',
        `${chmod}mv -f "$tmp" "$target" || { rm -f "$tmp"; exit 1; }`,
    ].join(' && ');
    await runRemote(command, { stdin: base64 });
}

export async function readRemoteJson(filePath, fallback = null) {
    try {
        const result = await runRemote(`cat ${shQuote(filePath)} 2>/dev/null || true`);
        const text = String(result?.stdout || '').trim();
        return text ? JSON.parse(text) : fallback;
    } catch {
        return fallback;
    }
}

export async function writeRemoteJson(filePath, value) {
    await uploadRemoteFile(filePath, JSON.stringify(value, null, 2));
}

export async function remoteFileExists(filePath) {
    const result = await executeCommand(`test -f ${shQuote(filePath)} && echo yes || true`);
    return String(result?.stdout || '').trim() === 'yes';
}

export async function tailRemoteFile(filePath, lines = 300) {
    const count = Math.max(1, Math.min(5000, Number(lines) || 300));
    try {
        const result = await runRemote(`tail -n ${count} ${shQuote(filePath)} 2>/dev/null || true`);
        return String(result?.stdout || '');
    } catch {
        return '';
    }
}
