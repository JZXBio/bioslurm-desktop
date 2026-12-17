// electron/services/ssh/connection/xshellConfig.js
//
// Read-only Xshell session (.xsh) importer. Xshell stores sessions as INI files
// with sections such as [CONNECTION], [CONNECTION:AUTHENTICATION] and
// [CONNECTION:SSH]. This module never returns or logs Xshell password /
// passphrase / key-store secret values; it only imports non-secret connection
// fields and warns about everything it cannot safely translate.
//
// Supported mapping:
//   Host/Port/Protocol/UserName -> site connection fields
//   UserKey (if a readable path) -> privateKeyPath
//   [CONNECTION:SSH] AgentForwarding / ForwardX11 -> forwarding options
//   [CONNECTION:AUTHENTICATION] UseExpectSend + ExpectSend_* -> login script
//   Password / Passphrase / UserKey key-store / Proxy / RemoteCommand /
//   InitRemoteDirectory / FwdReqCount -> not imported (warnings)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeConnectionOptions } from './connectionOptions.js';

export const XSHELL_IMPORT_MAX_SESSIONS = 200;
const MAX_LOGIN_STEPS = 64;
const MAX_VALUE_LENGTH = 8192;
const DEFAULT_STEP_TIMEOUT_MS = 15000;

function isTruthy(value) {
    if (value === true) return true;
    if (value === false || value == null) return false;
    const text = String(value).trim().toLowerCase();
    if (!text) return false;
    if (['0', 'false', 'no', 'off'].includes(text)) return false;
    return true;
}

function clampText(value, max = MAX_VALUE_LENGTH) {
    const text = value == null ? '' : String(value);
    return text.length > max ? text.slice(0, max) : text;
}

function stripQuotes(value) {
    const text = clampText(value).trim();
    if (text.length >= 2) {
        const first = text[0];
        const last = text[text.length - 1];
        if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
            return text.slice(1, -1);
        }
    }
    return text;
}

// Xshell may write UTF-8 (with or without BOM) or UTF-16; older localized
// versions can contain GBK text in descriptions/keys. Prefer UTF-8, fall back to
// GBK when the UTF-8 decode contains replacement characters.
export function decodeXshellBuffer(buffer) {
    if (!Buffer.isBuffer(buffer)) return String(buffer ?? '');
    if (buffer.length >= 2) {
        if (buffer[0] === 0xFF && buffer[1] === 0xFE) {
            return buffer.slice(2).toString('utf16le');
        }
        if (buffer[0] === 0xFE && buffer[1] === 0xFF) {
            const swapped = Buffer.from(buffer.slice(2));
            swapped.swap16();
            return swapped.toString('utf16le');
        }
    }
    if (buffer.length >= 3 && buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
        return buffer.slice(3).toString('utf8');
    }
    const utf8 = buffer.toString('utf8');
    if (!utf8.includes('\uFFFD')) return utf8;
    try {
        const decoder = new TextDecoder('gbk', { fatal: false });
        const gbk = decoder.decode(buffer);
        if (gbk && !gbk.includes('\uFFFD')) return gbk;
        return gbk || utf8;
    } catch (_) {
        return utf8;
    }
}

// Minimal INI parser: case-insensitive section/key names, first '=' splits key
// and value, values may contain '=' (cipher lists, commands), comments start
// with ';' or '#'. Duplicate keys use the last value (Xshell semantics).
export function parseXshellIni(text) {
    const sections = new Map();
    let current = null;
    const lines = String(text ?? '').split(/\r?\n/);
    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || line.startsWith(';') || line.startsWith('#')) continue;
        if (line.startsWith('[') && line.endsWith(']')) {
            const name = line.slice(1, -1).trim().toLowerCase();
            if (!name) {
                current = null;
                continue;
            }
            current = sections.get(name);
            if (!current) {
                current = new Map();
                sections.set(name, current);
            }
            continue;
        }
        if (!current) continue;
        const eq = line.indexOf('=');
        if (eq < 0) continue;
        const key = line.slice(0, eq).trim().toLowerCase();
        if (!key) continue;
        const value = stripQuotes(line.slice(eq + 1));
        current.set(key, clampText(value));
    }
    return sections;
}

function sectionValue(sections, section, key) {
    const map = sections.get(String(section || '').toLowerCase());
    if (!map) return '';
    return map.get(String(key || '').toLowerCase()) ?? '';
}

function looksLikePath(value) {
    const text = String(value || '').trim();
    if (!text) return false;
    return text.startsWith('/') || text.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('~');
}

export function resolveXshellKeyPath(userKey) {
    const text = String(userKey || '').trim();
    if (!looksLikePath(text)) return '';
    let resolved = text;
    if (resolved.startsWith('~')) resolved = path.join(os.homedir(), resolved.slice(1));
    try {
        if (fs.statSync(resolved).isFile()) return resolved;
    } catch (_) {}
    return '';
}

function buildLoginSteps(sections, warnings) {
    const authSection = 'connection:authentication';
    const useExpect = isTruthy(sectionValue(sections, authSection, 'useexpectsend'));
    const countRaw = Number(sectionValue(sections, authSection, 'expectsend_count'));
    let count = Number.isFinite(countRaw) ? Math.max(0, Math.min(MAX_LOGIN_STEPS, Math.trunc(countRaw))) : 0;
    if (!useExpect) {
        if (count > 0) warnings.push('Xshell 的 Expect 登录步骤存在但未启用，未导入。');
        return [];
    }
    if (count <= 0) count = 1;

    const steps = [];
    let hiddenCount = 0;
    const limit = Math.min(MAX_LOGIN_STEPS, count);
    for (let i = 0; i < limit; i += 1) {
        const expect = sectionValue(sections, authSection, `expectsend_expect_${i}`);
        const send = sectionValue(sections, authSection, `expectsend_send_${i}`);
        if (!expect && !send) continue;
        if (isTruthy(sectionValue(sections, authSection, `expectsend_hide_${i}`))) {
            hiddenCount += 1;
        }
        steps.push({
            name: `Xshell ${i + 1}`,
            expect,
            send,
            isRegex: false,
            caseSensitive: false,
            appendEnter: true,
            timeoutMs: DEFAULT_STEP_TIMEOUT_MS,
        });
    }
    if (hiddenCount > 0) {
        warnings.push('Xshell 登录脚本中有隐藏输入步骤；脚本内容会以明文导入，请检查并避免保存密码/OTP。');
    }
    if (steps.length > 0) {
        warnings.push('Xshell Expect 步骤已按字面量导入（默认不区分大小写、发送后自动回车）；如 Xshell 中使用了通配符、特殊按键或正则表达式，请在“高级连接 → 登录脚本”中调整。');
    }
    return steps;
}

export function parseXshellSession(text, {
    fileName = '',
    filePath = '',
    resolveKeyPath = resolveXshellKeyPath,
} = {}) {
    const sections = parseXshellIni(text);
    if (!sections.has('connection') && !sections.has('sessioninfo')) {
        return { ok: false, error: '不是有效的 Xshell (.xsh) 会话文件（缺少 [CONNECTION]/[SessionInfo]）' };
    }

    const protocolRaw = sectionValue(sections, 'connection', 'protocol').trim();
    const protocol = protocolRaw ? protocolRaw.toUpperCase() : 'SSH';
    if (!protocol.startsWith('SSH')) {
        return { ok: false, error: `暂不支持 ${protocol} 协议会话（仅支持 SSH）` };
    }

    const host = sectionValue(sections, 'connection', 'host').trim();
    if (!host) {
        return { ok: false, error: '会话缺少 Host' };
    }

    const warnings = [];
    const portRaw = sectionValue(sections, 'connection', 'port').trim();
    let port = Number(portRaw);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        if (portRaw) warnings.push(`Xshell 端口无效（${portRaw}），已回退为 22。`);
        port = 22;
    }

    const username = (
        sectionValue(sections, 'connection:authentication', 'username')
        || sectionValue(sections, 'connection', 'username')
    ).trim();
    if (!username) warnings.push('会话未填写用户名，请在站点中补充。');

    const base = fileName || filePath;
    let name = path.basename(base || host);
    name = name.replace(/\.xsh$/i, '').trim() || host;

    const passwordSet = Boolean(sectionValue(sections, 'connection:authentication', 'password'));
    const passphraseSet = Boolean(sectionValue(sections, 'connection:authentication', 'passphrase'));
    const userKey = sectionValue(sections, 'connection:authentication', 'userkey').trim();
    const useAgent = isTruthy(sectionValue(sections, 'connection:authentication', 'useauthagent'))
        || isTruthy(sectionValue(sections, 'connection:authentication', 'launchauthagent'))
        || isTruthy(sectionValue(sections, 'connection:ssh', 'useauthagent'))
        || isTruthy(sectionValue(sections, 'connection:ssh', 'launchauthagent'));

    let authType = 'password';
    let privateKeyPath = '';
    if (useAgent && !userKey && !passwordSet) {
        authType = 'agent';
    } else if (userKey && !passwordSet) {
        authType = 'key';
    } else if (passwordSet) {
        authType = 'password';
    } else if (userKey) {
        authType = 'key';
    } else if (useAgent) {
        authType = 'agent';
    }

    if (authType === 'key') {
        privateKeyPath = typeof resolveKeyPath === 'function' ? (resolveKeyPath(userKey) || '') : '';
        if (!privateKeyPath) {
            warnings.push(userKey
                ? `Xshell 私钥「${userKey}」位于 Xshell 密钥库中，未导入；请选择对应的私钥文件，或改用 OpenSSH Agent/Pageant。`
                : 'Xshell 会话使用私钥认证，但未导入私钥文件；请选择对应的私钥文件。');
        }
    }
    if (userKey && authType !== 'key') {
        warnings.push(`Xshell 私钥「${userKey}」位于 Xshell 密钥库中，未导入；如需密钥认证请选择对应私钥文件。`);
    }
    if (useAgent) {
        warnings.push('Xshell 使用 Xagent/Agent 认证；BioSlurm 支持 OpenSSH Agent 或 Pageant，请确认其中已加载对应密钥。');
    }
    if (passwordSet) {
        warnings.push('Xshell 中保存的密码已加密，不会导入；请在站点中重新填写密码。');
    }
    if (passphraseSet) {
        warnings.push('Xshell 中保存的私钥口令不会导入；如私钥有口令，请在站点中填写。');
    }

    const agentForward = isTruthy(sectionValue(sections, 'connection:ssh', 'agentforwarding'));
    const x11 = isTruthy(sectionValue(sections, 'connection:ssh', 'forwardx11'));
    const x11DisplayRaw = sectionValue(sections, 'connection:ssh', 'display').trim();
    const x11Display = x11DisplayRaw || 'localhost:0';
    if (x11) {
        warnings.push(`Xshell X11 转发已导入（显示 ${x11Display}）；启用后终端会改用 SSH 降级通道并连接本机 X Server，请确认本机 VcXsrv/Xming 已启动。`);
    }
    if (isTruthy(sectionValue(sections, 'connection:ssh', 'forwardtoxmanager'))) {
        warnings.push('Xshell 的 Xmanager 转发设置未导入。');
    }
    if (isTruthy(sectionValue(sections, 'connection:ssh', 'compression'))) {
        warnings.push('Xshell 的 SSH 压缩设置未导入。');
    }

    if (isTruthy(sectionValue(sections, 'transfer', 'autozmodem'))) {
        warnings.push('Xshell 的 ZMODEM 自动传输未自动启用；如需 ZMODEM 请在“高级连接 → 转发”中勾选（会改用 SSH 终端通道）。');
    }

    const initScriptPath = sectionValue(sections, 'connection:authentication', 'scriptpath').trim();
    if (isTruthy(sectionValue(sections, 'connection:authentication', 'useinitscript')) || initScriptPath) {
        warnings.push('Xshell 的登录初始化脚本（ScriptPath）不会作为程序执行；请改用高级连接中的 Expect 登录脚本。');
    }

    const loginSteps = buildLoginSteps(sections, warnings);
    const proxyRaw = sectionValue(sections, 'connection:proxy', 'proxy').trim();
    if (proxyRaw) {
        warnings.push('Xshell 代理配置不会自动导入；请在“高级连接”中手动设置 HTTP/SOCKS 代理或 ProxyCommand。');
    }
    const remoteCommand = sectionValue(sections, 'connection:ssh', 'remotecommand').trim();
    if (remoteCommand) {
        warnings.push('Xshell 的 RemoteCommand 未导入；可在连接后手动执行。');
    }
    const initRemoteDirectory = sectionValue(sections, 'connection:ssh', 'initremotedirectory').trim();
    if (initRemoteDirectory) {
        warnings.push(`Xshell 的初始目录（${initRemoteDirectory}）未导入。`);
    }
    const fwdCount = Number(sectionValue(sections, 'connection:ssh', 'fwdreqcount'));
    if (Number.isFinite(fwdCount) && fwdCount > 0) {
        warnings.push('Xshell 的端口转发规则未自动导入；请在“高级连接 → 端口转发”中设置。');
    }

    const connectionOptions = normalizeConnectionOptions({
        agent: { type: 'openSSH' },
        forwarding: { agent: agentForward, x11, x11Display },
        loginScript: { enabled: loginSteps.length > 0, steps: loginSteps },
        knownHosts: { policy: 'off' },
        proxy: { type: 'none' },
    });

    const uniqueWarnings = Array.from(new Set(warnings)).slice(0, 20);
    const site = {
        name,
        host,
        port,
        username,
        authType,
        privateKeyPath,
        connectionOptions,
        warnings: uniqueWarnings,
        source: filePath || fileName || '',
    };

    return { ok: true, site, warnings: uniqueWarnings };
}

export function getDefaultXshellSessionsDir() {
    const home = os.homedir();
    const candidates = [];
    for (const version of ['9', '8', '7', '6']) {
        candidates.push(path.join(home, 'Documents', 'NetSarang Computer', version, 'Xshell', 'Sessions'));
        candidates.push(path.join(home, 'OneDrive', 'Documents', 'NetSarang Computer', version, 'Xshell', 'Sessions'));
    }
    candidates.push(path.join(home, 'Documents', 'NetSarang Computer', 'Xshell', 'Sessions'));
    for (const candidate of candidates) {
        try {
            if (fs.statSync(candidate).isDirectory()) return candidate;
        } catch (_) {}
    }
    return '';
}

export function expandXshellPath(inputPath) {
    let value = String(inputPath || '').trim();
    if (!value) return '';
    if (value.startsWith('~')) value = path.join(os.homedir(), value.slice(1));
    value = value.replace(/%([^%]+)%/g, (match, name) => process.env[name] ?? match);
    return path.resolve(value);
}

function collectXshellFiles(dirPath, maxFiles, depth = 0, out = []) {
    if (out.length >= maxFiles || depth > 3) return out;
    let entries;
    try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch (_) {
        return out;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
        if (out.length >= maxFiles) break;
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dirPath, entry.name);
        if (entry.isDirectory()) {
            collectXshellFiles(full, maxFiles, depth + 1, out);
        } else if (entry.isFile() && /\.xsh$/i.test(entry.name)) {
            out.push(full);
        }
    }
    return out;
}

function readSessionFile(filePath) {
    const buffer = fs.readFileSync(filePath);
    const text = decodeXshellBuffer(buffer);
    return parseXshellSession(text, { filePath, fileName: path.basename(filePath) });
}

/**
 * Load one .xsh file or every .xsh in a session directory.
 * Returns { ok, file, sessions, warnings } or { ok:false, error, file }.
 */
export function loadXshellSessions(inputPath = '') {
    const requested = String(inputPath || '').trim();
    const file = requested
        ? expandXshellPath(requested)
        : (getDefaultXshellSessionsDir() || '');

    if (!file) {
        return {
            ok: false,
            file: '',
            error: '未找到 Xshell 会话目录（默认查找 Documents/NetSarang Computer/*/Xshell/Sessions）；请选择 .xsh 文件或会话目录。',
        };
    }

    let stat;
    try {
        stat = fs.statSync(file);
    } catch (err) {
        return {
            ok: false,
            file,
            notFound: true,
            error: `未找到 Xshell 会话文件或目录：${file}`,
        };
    }

    const files = stat.isDirectory()
        ? collectXshellFiles(file, XSHELL_IMPORT_MAX_SESSIONS)
        : [file];
    if (files.length === 0) {
        return {
            ok: false,
            file,
            error: '所选目录中没有 .xsh 会话文件。',
        };
    }

    const sessions = [];
    const fileWarnings = [];
    for (const sessionFile of files) {
        try {
            const parsed = readSessionFile(sessionFile);
            if (parsed.ok) {
                sessions.push({
                    id: sessionFile,
                    file: sessionFile,
                    ...parsed.site,
                });
            } else {
                fileWarnings.push(`${path.basename(sessionFile)}：${parsed.error}`);
            }
        } catch (err) {
            fileWarnings.push(`${path.basename(sessionFile)}：${err?.message || '读取失败'}`);
        }
    }

    if (sessions.length === 0) {
        return {
            ok: false,
            file,
            error: fileWarnings[0] || '未解析到可导入的 SSH 会话。',
        };
    }

    return {
        ok: true,
        file,
        sessions,
        warnings: fileWarnings.slice(0, 20),
        truncated: stat.isDirectory() && files.length >= XSHELL_IMPORT_MAX_SESSIONS,
    };
}
