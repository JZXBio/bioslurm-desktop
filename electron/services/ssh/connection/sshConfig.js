// electron/services/ssh/connection/sshConfig.js
//
// 纯 Node 的 OpenSSH `~/.ssh/config` 常用子集解析器（不依赖 OpenSSH 可执行文件，
// 不依赖 Electron，不执行任何外部命令）。
//
// 用途：站点导入 / 连接配置参考。解析结果同时保留“原始配置”和“按 OpenSSH
// 规则合并后的有效值”，供 UI 展示或作为连接参数的参考。
//
// 导出：
//   parseSshConfig(text, options?)           解析文本 -> { hosts, matchBlocks, blocks, globals, optionOccurrences, includes, files, warnings, ... }
//   loadSshConfig(filePath, options?)        读取文件并解析；缺文件/读失败返回空结果 + ok:false + error（不抛异常）
//   listHostAliases(parsed, options?)        返回可导入 UI 的别名字符串数组
//   listHostEntries(parsed, options?)        返回带来源信息的别名条目
//   resolveHost(parsed, alias, overrides?)   按 OpenSSH 规则合并、展开 Token，返回规范化对象
//
// parseSshConfig / loadSshConfig 的 options（均可选）：
//   homeDir, baseDir（默认 ~/.ssh；相对 Include 的基准目录）, filePath（来源路径，用于诊断与循环检测）,
//   loader(absPath, ctx)（同步；返回 string | { text } | null；优先于 readFile）,
//   readFile(absPath)（同步；返回 string | Uint8Array | null；loadSshConfig 也用它读主文件）,
//   glob(absPattern)（同步；返回 string[]；使用自定义 loader 且未提供 glob 时不碰真实文件系统）,
//   maxIncludeDepth=16, maxIncludeFiles=64, maxFileSize=1MiB, maxTotalBytes=4MiB, maxGlobMatches=256,
//   allowedIncludeRoots=null（可选白名单；对越界路径与 symlink realpath 生效）,
//   warnOnMissingIncludes=false（缺失 Include 默认只在 includes[] 记录；true 时写入 warnings）。
// listHostAliases / listHostEntries 的 options：{ includeWildcards=false, dedupe=true }。
// parse 结果：hosts[]（每块含 patterns/options/first/last/conditions/file/line）、matchBlocks[]、blocks[]、
//   globals[]、optionOccurrences[]、includes[]（resolvedPattern/status/reason/files/truncated）、files[]、
//   warnings[]；loadSshConfig 统一附带 ok/path/notFound/error（失败时返回空 hosts 与 error，不抛异常）。
//
// OpenSSH 语义要点（均已对照 OpenSSH 10.0p2 源码与 `ssh -G` 验证）：
//   1. 选项在文件中按出现顺序生效，同一个选项“第一次获得的值生效”（first-obtained wins），
//      包括 `Host *` 出现在具体 Host 之前时也会先占位。
//   2. Host 行：空白分隔的多个模式取“或”；`!` 开头的否定模式一旦匹配即排除；只有否定模式时
//      永不匹配。Host 模式匹配区分大小写（OpenSSH 用原始 host 参数匹配），支持 `*` `?`。
//      Host 行不支持逗号分隔（`Host a,b` 是字面量模式 `a,b`，与 OpenSSH 一致）。
//   3. 首个 Host/Match 之前的选项是“全局选项”，对所有主机生效；由于 Include 是就地展开，
//      全局选项也可能出现在被包含文件定义的 Host 块之后，因此解析器按真实文本顺序记录选项。
//   4. Include 由 OpenSSH 就地展开：被包含文件里没有 Host/Match 头的选项归属于“Include 所在
//      的当前 Host 块”；被包含文件里的 Host/Match 只在该 Include 处于激活状态时才可能生效；
//      Include 返回后，父文件当前的 Host 状态恢复。相对路径按 OpenSSH 规则相对于 `~/.ssh`
//      （可用 options.baseDir 覆盖），不是相对于当前文件所在目录。
//   5. ProxyJump 与 ProxyCommand 之间遵守“先出现者生效”（`none` 视为不使用代理）；
//      ProxyJump 内多跳用逗号分隔，格式 `[user@]host[:port]`（IPv6 需方括号）。
//   6. IdentityFile 可出现多次并追加（去重、跳过 `none`，不自动补默认密钥；OpenSSH 每行只允许
//      一个参数，本实现宽松地把同一行的多个参数也视为多个文件并给出 warning）；UserKnownHostsFile
//      取第一次出现的整行参数（不去重、不自动补默认 known_hosts）；两者都会展开 `~` 与 Token。
//   7. Token：%h=最终 HostName、%n=原始 alias、%p=端口、%r=用户、%d=本地 home、%u=本地用户、
//      %l/%L=本地主机名、%i=本地 uid、%k=HostKeyAlias 或 alias、%j=最后一跳主机、%%=字面 %。
//      HostName 中 %h/%n 指向原始 alias（OpenSSH 只允许 %h，这里额外允许 %n）；User 中不允许 %r；
//      ProxyJump 不展开 Token（与 OpenSSH 一致，值原样保留并给出 warning）。
//   8. 解析值校验是“宽松”的：非法端口/时间/超时等不会抛异常，会给出 warning 并回退默认值
//      （OpenSSH 会直接报错退出）。未知选项原样保留，不报错。
//   9. Match：完整求值需要连接上下文（exec 还会执行命令，本模块绝不执行），因此只支持
//      `Match all`；其余 Match 块整块跳过并在结果中标注（supported:false、warnings），
//      其后的选项不会泄漏给前一个 Host 块。
//  10. 行尾注释：按 OpenSSH argv_split 规则，未加引号且位于 token 起始处的 `#` 开始注释；
//      引号内与 token 中部的 `#` 保留。ProxyCommand/LocalCommand/RemoteCommand 在本实现中
//      也会移除引号外的行尾注释（OpenSSH 把原始行交给 shell，shell 同样会把它当注释），
//      引号内 `#` 保留；这几个“整行原样值”选项会保留值内部的引号（只做 Token 展开）。
//  11. 大小写：关键字/选项名不区分大小写；Host 模式匹配区分大小写；最终 host 与 HostKeyAlias
//      默认按 OpenSSH 习惯转小写（IP 字面量除外；host 可用 overrides.lowercaseHost=false 关闭）。
//
// resolveHost(parsed, alias, overrides?) 的 overrides（优先于配置；null 表示回退默认/禁用；
// 不参与 Host 模式匹配，alias 仍是唯一匹配依据）：
//   host / hostName / hostname, port, user,
//   identityFiles（identityFilesMode: 'replace' 默认 | 'prepend' | 'append'）, certificateFiles,
//   proxyJump, proxyCommand（null/'none' 禁用对应方式；两者同时给时 proxyCommand 优先）,
//   forwardAgent, forwardX11, strictHostKeyChecking, userKnownHostsFile,
//   serverAliveInterval, serverAliveCountMax, connectTimeout, identitiesOnly, hostKeyAlias,
//   addKeysToAgent (+ addKeysToAgentLifespan), requestTTY, lowercaseHost。
//
// 安全：不 import child_process、不执行命令、不访问网络、不写文件、不 console 输出；
// Include 支持注入 loader/readFile，带循环检测、深度/文件数/单文件大小/总大小限制，可选
// allowedIncludeRoots 路径白名单；不把文件内容写入 warning/error。
// 注入 loader 且未提供 glob 时，不自动调用文件系统 glob（通配符路径原样交给 loader）；
// 需要虚拟 glob 时传 options.glob = (pattern) => string[]。
//
// 不支持（会按“未知项保留”或跳过处理）：
//   - Match 的 host/originalhost/user/localuser/exec/canonical/final/tagged 等条件；
//   - Include 路径中的 %Token 与 $ENV 展开（仅支持 ~，遇到会 warning 并按字面量处理）；
//   - 各选项值里的 $ENV 展开；%C/%f/%H 等 Token（保留字面量并 warning）；
//   - ProxyJump 内的 Token 展开；Match exec 永不执行。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';

// ============================================================
// 常量
// ============================================================

const UNKNOWN_INPUT_NAME = '<input>';
const DEFAULT_PORT = 22;
const DEFAULT_MAX_INCLUDE_DEPTH = 16; // 与 OpenSSH READCONF_MAX_DEPTH 一致
const DEFAULT_MAX_INCLUDE_FILES = 64;
const DEFAULT_MAX_FILE_SIZE = 1024 * 1024; // 单文件 1 MiB
const DEFAULT_MAX_TOTAL_BYTES = 4 * 1024 * 1024; // 总读取 4 MiB
const DEFAULT_MAX_GLOB_MATCHES = 256;
const MAX_IDENTITY_FILES = 100; // OpenSSH SSH_MAX_IDENTITY_FILES 的上限级别保护
const IS_WINDOWS = path.sep === '\\';

const encoder = new TextEncoder();

// ============================================================
// 通用小工具
// ============================================================

function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
}

function byteLength(str) {
    return encoder.encode(str).length;
}

function stripBom(text) {
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function truncateText(text, max = 160) {
    const s = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

function describeError(err) {
    if (!err) return 'unknown error';
    const code = err.code || '';
    const message = err.message ? truncateText(err.message) : '';
    if (code && message) return `${code}: ${message}`;
    return message || code || 'unknown error';
}

function isNotFoundError(err) {
    return !!err && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
}

function isUint8Array(value) {
    return typeof Uint8Array !== 'undefined' && value instanceof Uint8Array;
}

function decodeBytes(bytes) {
    try {
        return new TextDecoder('utf-8').decode(bytes);
    } catch {
        return '';
    }
}

function getLocalUser() {
    try {
        const info = os.userInfo();
        if (info && typeof info.username === 'string' && info.username) return info.username;
    } catch {
        // ignore
    }
    const proc = globalThis.process;
    if (proc && proc.env) {
        const fromEnv = proc.env.USER || proc.env.USERNAME || proc.env.LOGNAME;
        if (fromEnv) return fromEnv;
    }
    return 'unknown';
}

function getLocalUid() {
    try {
        const proc = globalThis.process;
        if (proc && typeof proc.getuid === 'function') return proc.getuid();
    } catch {
        // ignore
    }
    try {
        const info = os.userInfo();
        if (info && typeof info.uid === 'number') return info.uid;
    } catch {
        // ignore
    }
    return 0;
}

function getLocalHostInfo() {
    let host = 'localhost';
    try {
        host = os.hostname() || 'localhost';
    } catch {
        // ignore
    }
    return { host, short: host.split('.')[0] || host };
}

function normalizeLimit(value, fallback, { allowZero = false } = {}) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    const n = Math.floor(value);
    if (n < 0) return fallback;
    if (n === 0 && !allowZero) return fallback;
    return n;
}

function lowerForCompare(value) {
    return IS_WINDOWS ? value.toLowerCase() : value;
}

function normalizePathKey(p) {
    return lowerForCompare(path.resolve(p));
}

// `~` / `~/x` / `~\x` -> 绝对路径；`~user` 不支持，返回 null。
function expandTilde(value, homeDir) {
    if (typeof value !== 'string' || value.length === 0) return value;
    if (value === '~') return homeDir;
    if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(homeDir, value.slice(2));
    if (value.startsWith('~')) return null;
    return value;
}

function resolveTildePath(value, homeDir) {
    const expanded = expandTilde(value, homeDir);
    if (expanded === null) return null;
    return path.resolve(expanded);
}

function stripWrappingQuotes(input) {
    let s = input;
    for (let guard = 0; guard < 2; guard++) {
        if (s.length < 2) break;
        const quote = s[0];
        if (quote !== '"' && quote !== "'") break;
        let closedAt = -1;
        for (let i = 1; i < s.length; i++) {
            if (s[i] === '\\' && i + 1 < s.length) {
                i++;
                continue;
            }
            if (s[i] === quote) {
                closedAt = i;
                break;
            }
        }
        if (closedAt !== s.length - 1) break;
        s = s.slice(1, -1);
    }
    return s;
}

// 解析 `[user@]host[:port]` 的单跳（IPv6 需方括号），失败返回 { error }。
function parseProxyHop(hopText) {
    let hop = hopText.trim();
    hop = stripWrappingQuotes(hop).trim();
    if (!hop) return { error: 'empty hop' };

    let user = null;
    let hostPort = hop;
    let at = -1;
    let bracketDepth = 0;
    for (let i = 0; i < hop.length; i++) {
        const ch = hop[i];
        if (ch === '[') bracketDepth++;
        else if (ch === ']') {
            if (bracketDepth > 0) bracketDepth--;
        } else if (ch === '@' && bracketDepth === 0) {
            at = i;
        }
    }
    if (at !== -1) {
        user = stripWrappingQuotes(hop.slice(0, at).trim()).trim();
        hostPort = hop.slice(at + 1);
        if (!user) return { error: 'empty user' };
    }

    let host;
    let portText = null;
    if (hostPort.startsWith('[')) {
        const close = hostPort.indexOf(']');
        if (close === -1) return { error: "missing ']'" };
        host = hostPort.slice(1, close);
        const rest = hostPort.slice(close + 1);
        if (rest !== '') {
            if (!rest.startsWith(':')) return { error: 'unexpected characters after ]' };
            portText = rest.slice(1);
        }
    } else {
        const firstColon = hostPort.indexOf(':');
        if (firstColon !== -1) {
            if (hostPort.indexOf(':', firstColon + 1) !== -1) {
                return { error: 'unbracketed IPv6 address' };
            }
            host = hostPort.slice(0, firstColon);
            portText = hostPort.slice(firstColon + 1);
        } else {
            host = hostPort;
        }
    }

    host = stripWrappingQuotes(String(host).trim()).trim();
    if (!host || /\s/.test(host)) return { error: 'invalid host' };

    let port = null;
    if (portText !== null) {
        port = parsePortNumber(stripWrappingQuotes(String(portText).trim()));
        if (port === null) return { error: 'invalid port' };
    }
    return { hop: { raw: hopText.trim(), user: user || null, host, port } };
}

function splitProxyHopList(raw) {
    const parts = [];
    let start = 0;
    let quote = '';
    let bracketDepth = 0;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw[i];
        if (quote) {
            if (ch === '\\' && i + 1 < raw.length) {
                i++;
                continue;
            }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === '[') {
            bracketDepth++;
            continue;
        }
        if (ch === ']') {
            if (bracketDepth > 0) bracketDepth--;
            continue;
        }
        if (ch === ',' && bracketDepth === 0) {
            parts.push(raw.slice(start, i));
            start = i + 1;
        }
    }
    parts.push(raw.slice(start));
    return parts;
}

// ProxyJump 原始值 -> hops。允许逗号两侧有空白、允许整串/单跳加引号（宽松扩展）。
function parseProxyJumpValue(raw) {
    const errors = [];
    const value = stripWrappingQuotes(String(raw).trim()).trim();
    if (!value) return { hops: [], errors: ['empty ProxyJump value'], none: false };
    if (value.toLowerCase() === 'none') return { hops: [], errors: [], none: true };
    const parts = splitProxyHopList(value);
    const hops = [];
    for (const part of parts) {
        if (!part.trim()) {
            errors.push('empty hop');
            continue;
        }
        const parsed = parseProxyHop(part);
        if (parsed.error) errors.push(`${parsed.error} in "${part.trim()}"`);
        else hops.push(parsed.hop);
    }
    if (errors.length > 0) return { hops: [], errors, none: false };
    return { hops, errors: [], none: false };
}

function parsePortNumber(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null;
    }
    if (typeof value !== 'string') return null;
    const s = value.trim();
    if (!/^\d{1,5}$/.test(s)) return null;
    const n = Number(s);
    return n >= 1 && n <= 65535 ? n : null;
}

function parseNonNegativeInt(value) {
    if (typeof value === 'number') {
        return Number.isInteger(value) && value >= 0 && Number.isSafeInteger(value) ? value : null;
    }
    if (typeof value !== 'string') return null;
    const s = value.trim();
    if (!/^\d+$/.test(s)) return null;
    const n = Number(s);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// OpenSSH convtime() 的常用子集：支持纯秒数，或带 s/m/h/d/w 单位的组合（如 1m30s）。
function parseSshTime(value) {
    if (typeof value === 'number') {
        return Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
    }
    if (typeof value !== 'string') return null;
    const s = value.trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) {
        const n = Number(s);
        return Number.isSafeInteger(n) ? n : null;
    }
    const units = { s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
    let total = 0;
    let i = 0;
    let matched = false;
    while (i < s.length) {
        let j = i;
        while (j < s.length && s[j] >= '0' && s[j] <= '9') j++;
        if (j === i) return null;
        const num = Number(s.slice(i, j));
        if (!Number.isSafeInteger(num)) return null;
        const unit = s[j] ? s[j].toLowerCase() : '';
        if (!unit || !hasOwn(units, unit)) return null;
        total += num * units[unit];
        if (!Number.isSafeInteger(total)) return null;
        matched = true;
        i = j + 1;
    }
    return matched ? total : null;
}

function parseFlagToken(value) {
    if (typeof value === 'boolean') return value;
    if (typeof value !== 'string') return null;
    switch (value.trim().toLowerCase()) {
        case 'yes':
        case 'true':
        case 'on':
            return true;
        case 'no':
        case 'false':
        case 'off':
            return false;
        default:
            return null;
    }
}

function parseStrictHostKeyChecking(value) {
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (typeof value !== 'string') return null;
    switch (value.trim().toLowerCase()) {
        case 'yes':
        case 'true':
            return 'yes';
        case 'no':
        case 'false':
        case 'off':
            return 'no';
        case 'ask':
            return 'ask';
        case 'accept-new':
            return 'accept-new';
        default:
            return null;
    }
}

function parseRequestTTY(value) {
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (typeof value !== 'string') return null;
    switch (value.trim().toLowerCase()) {
        case 'yes':
        case 'true':
            return 'yes';
        case 'no':
        case 'false':
            return 'no';
        case 'force':
            return 'force';
        case 'auto':
            return 'auto';
        default:
            return null;
    }
}

function toRawStringList(value) {
    if (value === null || value === undefined) return [];
    if (Array.isArray(value)) return value.filter((v) => typeof v === 'string' && v !== '');
    if (typeof value === 'string' && value !== '') return [value];
    return [];
}

function appendWarning(list, set, message) {
    if (!message || set.has(message)) return;
    set.add(message);
    list.push(message);
}

function makeLoc(file, line) {
    return `${file || UNKNOWN_INPUT_NAME}:${line}`;
}

// ============================================================
// 行解析：关键字 / 参数 / 注释（对照 OpenSSH readconf.c + misc.c argv_split）
// ============================================================

// 拆出关键字与剩余部分：关键字以空白、`=` 或 `"` 结束；关键字后可跟空白、一个 `=`、空白。
// 返回 null 表示空行或整行注释。
function parseLineHead(line) {
    const n = line.length;
    let i = 0;
    while (i < n && (line[i] === ' ' || line[i] === '\t')) i++;
    if (i >= n || line[i] === '#') return null;

    let keyword;
    if (line[i] === '"') {
        const close = line.indexOf('"', i + 1);
        if (close === -1) {
            keyword = line.slice(i + 1);
            i = n;
        } else {
            keyword = line.slice(i + 1, close);
            i = close + 1;
        }
    } else {
        const start = i;
        while (i < n && line[i] !== ' ' && line[i] !== '\t' && line[i] !== '=' && line[i] !== '"') i++;
        keyword = line.slice(start, i);
    }
    if (!keyword) return null;

    while (i < n && (line[i] === ' ' || line[i] === '\t')) i++;
    if (i < n && line[i] === '=') {
        i++;
        while (i < n && (line[i] === ' ' || line[i] === '\t')) i++;
    }
    return { keyword, rest: line.slice(i) };
}

// 与 OpenSSH argv_split(..., terminate_on_comment=1) 对齐：
// - 仅空格/制表符分隔；token 起始处的 `#` 开始注释，token 中部 `#` 保留；
// - 支持单/双引号；反斜杠仅转义 `'` `"` `\`，未加引号时还转义空格；
// - 引号未闭合时返回 unclosedQuote=true（宽松：仍返回已解析的 token）。
function argvSplit(input) {
    const s = String(input == null ? '' : input);
    const tokens = [];
    let unclosedQuote = false;
    let i = 0;
    while (i < s.length) {
        if (s[i] === ' ' || s[i] === '\t') {
            i++;
            continue;
        }
        if (s[i] === '#') break; // 注释开始
        let quote = '';
        let arg = '';
        while (i < s.length) {
            const ch = s[i];
            if (ch === '\\') {
                const next = s[i + 1];
                if (next === "'" || next === '"' || next === '\\' || (quote === '' && next === ' ')) {
                    i++;
                    arg += s[i];
                } else {
                    arg += ch;
                }
            } else if (quote === '' && (ch === ' ' || ch === '\t')) {
                break;
            } else if (quote === '' && (ch === '"' || ch === "'")) {
                quote = ch;
            } else if (quote !== '' && ch === quote) {
                quote = '';
            } else {
                arg += ch;
            }
            i++;
        }
        tokens.push(arg);
        if (i >= s.length) {
            if (quote !== '') unclosedQuote = true;
            break;
        }
    }
    return { tokens, unclosedQuote };
}

// 供 ProxyCommand / ProxyJump 这类“整行原样值”移除引号外的行尾注释（引号内 # 保留）。
// 与 argv_split 的注释判定一致：只有位于 token 起始处（行首或空白之后）的未转义 # 才算注释。
function stripTrailingComment(raw) {
    const s = String(raw == null ? '' : raw);
    let quote = '';
    let tokenStart = true;
    for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (quote !== '') {
            if (ch === '\\' && i + 1 < s.length) {
                i++;
                continue;
            }
            if (ch === quote) quote = '';
            continue;
        }
        if (ch === '\\') {
            i++;
            tokenStart = false;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            tokenStart = false;
            continue;
        }
        if (ch === ' ' || ch === '\t') {
            tokenStart = true;
            continue;
        }
        if (ch === '#' && tokenStart) return s.slice(0, i).replace(/[ \t]+$/, '');
        tokenStart = false;
    }
    return s.replace(/[ \t]+$/, '');
}

// ============================================================
// 选项表
// kind: scalar（单值，首次生效）| command（整行原样值，首次生效）| raw（整行原样值，首次生效）
//       appendOne（每次出现追加文件；多参数按宽松扩展全部追加，如 IdentityFile）| firstArgs（首次出现的全部参数）
//       appendLine（每次出现追加一行，参数以空格连接）| appendArgs（每次出现追加全部参数）
//       addkeys（AddKeysToAgent，可有 1~2 个参数）
// maxArgs: 单值选项超过该参数个数时给出 warning（默认 1）
// ============================================================

const OPTION_DEFS = Object.freeze({
    // 核心连接配置
    hostname: { name: 'HostName', kind: 'scalar' },
    user: { name: 'User', kind: 'scalar' },
    port: { name: 'Port', kind: 'scalar' },
    identityfile: { name: 'IdentityFile', kind: 'appendOne' },
    certificatefile: { name: 'CertificateFile', kind: 'appendOne' },
    proxyjump: { name: 'ProxyJump', kind: 'raw' },
    proxycommand: { name: 'ProxyCommand', kind: 'command' },
    localcommand: { name: 'LocalCommand', kind: 'command' },
    remotecommand: { name: 'RemoteCommand', kind: 'command' },
    knownhostscommand: { name: 'KnownHostsCommand', kind: 'command' },
    forwardagent: { name: 'ForwardAgent', kind: 'scalar' },
    forwardx11: { name: 'ForwardX11', kind: 'scalar' },
    forwardx11trusted: { name: 'ForwardX11Trusted', kind: 'scalar' },
    forwardx11timeout: { name: 'ForwardX11Timeout', kind: 'scalar' },
    stricthostkeychecking: { name: 'StrictHostKeyChecking', kind: 'scalar' },
    userknownhostsfile: { name: 'UserKnownHostsFile', kind: 'firstArgs' },
    globalknownhostsfile: { name: 'GlobalKnownHostsFile', kind: 'firstArgs' },
    serveraliveinterval: { name: 'ServerAliveInterval', kind: 'scalar' },
    serveralivecountmax: { name: 'ServerAliveCountMax', kind: 'scalar' },
    connecttimeout: { name: 'ConnectTimeout', kind: 'scalar' },
    connectionattempts: { name: 'ConnectionAttempts', kind: 'scalar' },
    identitiesonly: { name: 'IdentitiesOnly', kind: 'scalar' },
    hostkeyalias: { name: 'HostKeyAlias', kind: 'scalar' },
    addkeystoagent: { name: 'AddKeysToAgent', kind: 'addkeys' },
    requesttty: { name: 'RequestTTY', kind: 'scalar' },
    // 端口转发
    localforward: { name: 'LocalForward', kind: 'appendLine' },
    remoteforward: { name: 'RemoteForward', kind: 'appendLine' },
    dynamicforward: { name: 'DynamicForward', kind: 'appendLine' },
    clearallforwardings: { name: 'ClearAllForwardings', kind: 'scalar' },
    exitonforwardfailure: { name: 'ExitOnForwardFailure', kind: 'scalar' },
    gatewayports: { name: 'GatewayPorts', kind: 'scalar' },
    permitopen: { name: 'PermitOpen', kind: 'appendArgs' },
    permitlisten: { name: 'PermitListen', kind: 'appendArgs' },
    // 认证 / 密钥
    pubkeyauthentication: { name: 'PubkeyAuthentication', kind: 'scalar' },
    passwordauthentication: { name: 'PasswordAuthentication', kind: 'scalar' },
    kbdinteractiveauthentication: { name: 'KbdInteractiveAuthentication', kind: 'scalar' },
    hostbasedauthentication: { name: 'HostbasedAuthentication', kind: 'scalar' },
    gssapiauthentication: { name: 'GSSAPIAuthentication', kind: 'scalar' },
    gssapidelegatecredentials: { name: 'GSSAPIDelegateCredentials', kind: 'scalar' },
    preferredauthentications: { name: 'PreferredAuthentications', kind: 'scalar' },
    identityagent: { name: 'IdentityAgent', kind: 'scalar' },
    hashknownhosts: { name: 'HashKnownHosts', kind: 'scalar' },
    updatehostkeys: { name: 'UpdateHostKeys', kind: 'scalar' },
    verifyhostkeydns: { name: 'VerifyHostKeyDNS', kind: 'scalar' },
    // 连接 / 会话
    addressfamily: { name: 'AddressFamily', kind: 'scalar' },
    bindaddress: { name: 'BindAddress', kind: 'scalar' },
    bindinterface: { name: 'BindInterface', kind: 'scalar' },
    canonicalizehostname: { name: 'CanonicalizeHostname', kind: 'scalar' },
    canonicalizedomains: { name: 'CanonicalizeDomains', kind: 'scalar' },
    canonicalizepermittedcnames: { name: 'CanonicalizePermittedCNAMEs', kind: 'scalar' },
    controlmaster: { name: 'ControlMaster', kind: 'scalar' },
    controlpath: { name: 'ControlPath', kind: 'scalar' },
    controlpersist: { name: 'ControlPersist', kind: 'scalar' },
    ciphers: { name: 'Ciphers', kind: 'scalar' },
    macs: { name: 'MACs', kind: 'scalar' },
    hostkeyalgorithms: { name: 'HostKeyAlgorithms', kind: 'scalar' },
    kexalgorithms: { name: 'KexAlgorithms', kind: 'scalar' },
    pubkeyacceptedalgorithms: { name: 'PubkeyAcceptedAlgorithms', kind: 'scalar' },
    hostbasedacceptedalgorithms: { name: 'HostbasedAcceptedAlgorithms', kind: 'scalar' },
    casignaturealgorithms: { name: 'CASignatureAlgorithms', kind: 'scalar' },
    compression: { name: 'Compression', kind: 'scalar' },
    batchmode: { name: 'BatchMode', kind: 'scalar' },
    checkhostip: { name: 'CheckHostIP', kind: 'scalar' },
    tcpackalive: { name: 'TCPKeepAlive', kind: 'scalar' },
    ipqos: { name: 'IPQoS', kind: 'scalar', maxArgs: 2 },
    loglevel: { name: 'LogLevel', kind: 'scalar' },
    escapechar: { name: 'EscapeChar', kind: 'scalar' },
    sendenv: { name: 'SendEnv', kind: 'appendArgs' },
    setenv: { name: 'SetEnv', kind: 'firstArgs' },
    sessiontype: { name: 'SessionType', kind: 'scalar' },
    stdinnull: { name: 'StdinNull', kind: 'scalar' },
    forkafterauthentication: { name: 'ForkAfterAuthentication', kind: 'scalar' },
    enableescapecommandline: { name: 'EnableEscapeCommandline', kind: 'scalar' },
    obscurekeystroketiming: { name: 'ObscureKeystrokeTiming', kind: 'scalar' },
    proxyusefdpass: { name: 'ProxyUseFDPass', kind: 'scalar' },
    tag: { name: 'Tag', kind: 'scalar' },
    permitlocalcommand: { name: 'PermitLocalCommand', kind: 'scalar' },
});

// OpenSSH 兼容别名（旧写法 -> 当前规范 key）
const OPTION_ALIASES = Object.freeze({
    identityfile2: 'identityfile',
    challengeresponseauthentication: 'kbdinteractiveauthentication',
    pubkeyacceptedkeytypes: 'pubkeyacceptedalgorithms',
    hostbasedacceptedkeytypes: 'hostbasedacceptedalgorithms',
});

// resolveHost 的 overrides 接受输出字段名（大小写不敏感）及少量常见别名。
const OVERRIDE_KEY_LOOKUP = (() => {
    const known = [
        'host',
        'hostName',
        'port',
        'user',
        'identityFiles',
        'identityFilesMode',
        'certificateFiles',
        'proxyJump',
        'proxyCommand',
        'forwardAgent',
        'forwardX11',
        'strictHostKeyChecking',
        'userKnownHostsFile',
        'serverAliveInterval',
        'serverAliveCountMax',
        'connectTimeout',
        'identitiesOnly',
        'hostKeyAlias',
        'addKeysToAgent',
        'addKeysToAgentLifespan',
        'requestTTY',
        'lowercaseHost',
    ];
    const lookup = new Map();
    for (const key of known) lookup.set(key.toLowerCase(), key);
    lookup.set('hostname', 'host');
    lookup.set('identityfile', 'identityFiles');
    lookup.set('identityfilemode', 'identityFilesMode');
    lookup.set('certificatefile', 'certificateFiles');
    return lookup;
})();

function optionMaxArgs(def) {
    if (!def) return Infinity;
    switch (def.kind) {
        case 'command':
        case 'raw':
        case 'firstArgs':
        case 'appendLine':
        case 'appendArgs':
            return Infinity;
        case 'addkeys':
            return 2;
        default:
            return typeof def.maxArgs === 'number' ? def.maxArgs : 1;
    }
}

// ============================================================
// Host 模式匹配（仅 * / ?，区分大小写；负模式 ! 排除）
// ============================================================

function matchWildcard(pattern, text) {
    // 贪心回溯：* 匹配任意长度（含空），? 匹配单个字符。
    let p = 0;
    let t = 0;
    let star = -1;
    let starMatch = 0;
    while (t < text.length) {
        if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
            p++;
            t++;
        } else if (p < pattern.length && pattern[p] === '*') {
            star = p;
            p++;
            starMatch = t;
        } else if (star !== -1) {
            p = star + 1;
            starMatch++;
            t = starMatch;
        } else {
            return false;
        }
    }
    while (p < pattern.length && pattern[p] === '*') p++;
    return p === pattern.length;
}

// 返回 { matched, matchedPatterns, negatedBy }。否定模式一旦匹配即排除；仅否定模式永不匹配。
function evaluateHostPatterns(patterns, host) {
    if (!Array.isArray(patterns) || patterns.length === 0) {
        return { matched: false, matchedPatterns: [], negatedBy: null };
    }
    const positives = [];
    for (const raw of patterns) {
        if (typeof raw !== 'string' || raw === '') continue;
        if (raw.startsWith('!')) {
            if (matchWildcard(raw.slice(1), host)) {
                return { matched: false, matchedPatterns: [], negatedBy: raw };
            }
        } else {
            positives.push(raw);
        }
    }
    const matchedPatterns = positives.filter((p) => matchWildcard(p, host));
    return { matched: matchedPatterns.length > 0, matchedPatterns, negatedBy: null };
}

// 判断块的外层条件（Include 所在 Host/Match 上下文）是否成立。
function conditionsMatch(conditions, alias) {
    if (!Array.isArray(conditions) || conditions.length === 0) return true;
    for (const cond of conditions) {
        if (!cond) return false;
        if (cond.type === 'host') {
            if (!evaluateHostPatterns(cond.patterns, alias).matched) return false;
        } else if (cond.type === 'match') {
            if (cond.matchAll !== true || cond.supported === false) return false;
        } else {
            return false;
        }
    }
    return true;
}

// ============================================================
// Include glob（POSIX glob 常用子集：* ? [...]；无外部依赖，不调用 shell）
// ============================================================

function escapeRegexChar(ch) {
    return /[\\^$.*+?()[\]{}|]/.test(ch) ? '\\' + ch : ch;
}

function hasGlobMagicInSegment(seg, useBackslashEscape = !IS_WINDOWS) {
    for (let i = 0; i < seg.length; i++) {
        const ch = seg[i];
        if (useBackslashEscape && ch === '\\') {
            i++;
            continue;
        }
        if (ch === '*' || ch === '?' || ch === '[') return true;
    }
    return false;
}

function unescapeGlobSegment(seg, useBackslashEscape = !IS_WINDOWS) {
    if (!useBackslashEscape || seg.indexOf('\\') === -1) return seg;
    let out = '';
    for (let i = 0; i < seg.length; i++) {
        if (seg[i] === '\\' && i + 1 < seg.length) {
            out += seg[++i];
        } else {
            out += seg[i];
        }
    }
    return out;
}

function globSegmentToRegExp(seg, useBackslashEscape = !IS_WINDOWS) {
    let re = '^';
    for (let i = 0; i < seg.length; i++) {
        const ch = seg[i];
        if (useBackslashEscape && ch === '\\') {
            if (i + 1 < seg.length) re += escapeRegexChar(seg[++i]);
            else re += '\\\\';
            continue;
        }
        if (ch === '*') {
            re += '.*';
            continue;
        }
        if (ch === '?') {
            re += '.';
            continue;
        }
        if (ch === '[') {
            let j = i + 1;
            let cls = '';
            if (j < seg.length && (seg[j] === '!' || seg[j] === '^')) {
                cls += '^';
                j++;
            }
            if (j < seg.length && seg[j] === ']') {
                cls += '\\]';
                j++;
            }
            let closed = false;
            for (; j < seg.length; j++) {
                const c = seg[j];
                if (c === ']') {
                    closed = true;
                    break;
                }
                if (c === '\\' || c === ']' || c === '[' || c === '^') cls += '\\' + c;
                else cls += c;
            }
            if (closed) {
                re += '[' + cls + ']';
                i = j;
            } else {
                re += '\\[';
            }
            continue;
        }
        re += escapeRegexChar(ch);
    }
    re += '$';
    try {
        return new RegExp(re);
    } catch {
        return null;
    }
}

function globMatchName(name, seg) {
    // POSIX glob 默认规则：以 . 开头的名字必须显式匹配 . 才能命中（* ? [...] 不匹配前导点）。
    const explicitDot = seg.startsWith('.') || (!IS_WINDOWS && seg.startsWith('\\.'));
    if (name.startsWith('.') && !explicitDot) return false;
    const re = globSegmentToRegExp(seg);
    return re ? re.test(name) : false;
}

// 拆出绝对路径的 root 与各段（Windows 同时接受 / 与 \ 作为分隔符）。
function splitGlobPattern(pattern) {
    const parsed = path.parse(pattern);
    const root = parsed.root || '';
    const rest = pattern.slice(root.length);
    const sepRe = IS_WINDOWS ? /[\\/]+/ : /\/+/;
    const segments = rest.split(sepRe).filter((s) => s !== '');
    return { root, segments };
}

// 取模式中第一个含通配符的段之前的“静态前缀”路径，用于在展开 glob 前做 allowedIncludeRoots 检查。
function globStaticPrefix(pattern) {
    const { root, segments } = splitGlobPattern(pattern);
    const prefix = [];
    for (const seg of segments) {
        if (hasGlobMagicInSegment(seg)) break;
        prefix.push(unescapeGlobSegment(seg));
    }
    if (prefix.length === 0) return root || path.resolve('.');
    if (!root) return path.resolve(...prefix);
    return path.join(root, ...prefix);
}

function safeStat(target) {
    try {
        return fs.statSync(target);
    } catch {
        return null;
    }
}

function isRegularFile(target) {
    const st = safeStat(target);
    return !!st && st.isFile();
}

function isDirectory(target) {
    const st = safeStat(target);
    return !!st && st.isDirectory();
}

// 返回 { matches, truncated }。仅返回普通文件；不存在的路径静默跳过。
function expandGlobFileSystem(pattern, opts = {}) {
    const limit = typeof opts.limit === 'number' ? opts.limit : DEFAULT_MAX_GLOB_MATCHES;
    const canAccessDir = typeof opts.canAccessDir === 'function' ? opts.canAccessDir : () => true;
    const { root, segments } = splitGlobPattern(pattern);
    if (segments.length === 0) return { matches: [], truncated: false };
    let current = [root || path.resolve('.')];
    let truncated = false;
    for (let idx = 0; idx < segments.length; idx++) {
        const seg = segments[idx];
        const isLast = idx === segments.length - 1;
        const magic = hasGlobMagicInSegment(seg);
        const next = [];
        for (const base of current) {
            if (magic) {
                if (!canAccessDir(base)) continue;
                let entries;
                try {
                    entries = fs.readdirSync(base, { withFileTypes: true });
                } catch {
                    continue;
                }
                const names = [];
                for (const entry of entries) {
                    const name = entry.name;
                    if (!globMatchName(name, seg)) continue;
                    const full = path.join(base, name);
                    if (isLast) {
                        if (isRegularFile(full)) names.push(name);
                    } else if (isDirectory(full)) {
                        names.push(name);
                    }
                }
                names.sort();
                for (const name of names) next.push(path.join(base, name));
            } else {
                const full = path.join(base, unescapeGlobSegment(seg));
                if (isLast) {
                    if (isRegularFile(full)) next.push(full);
                } else if (isDirectory(full) && canAccessDir(full)) {
                    next.push(full);
                }
            }
        }
        if (next.length > limit) {
            truncated = true;
            next.length = limit;
        }
        current = next;
        if (current.length === 0) break;
    }
    return { matches: current, truncated };
}

// ============================================================
// 解析选项归一化
// ============================================================

function resolveHomeDir(value) {
    const fallback = os.homedir();
    if (typeof value !== 'string' || !value) return fallback;
    const expanded = expandTilde(value, fallback);
    return path.resolve(expanded === null ? value : expanded);
}

function buildAllowedRoots(roots, homeDir) {
    if (!Array.isArray(roots)) return null;
    const list = [];
    for (const raw of roots) {
        if (typeof raw !== 'string' || !raw) continue;
        const expanded = expandTilde(raw, homeDir);
        if (expanded === null) continue;
        const abs = path.resolve(expanded);
        const real = tryRealpath(abs);
        list.push({ path: abs, real });
    }
    return list;
}

function isPathInside(candidate, root) {
    const c = lowerForCompare(path.resolve(candidate));
    const r = lowerForCompare(path.resolve(root));
    if (c === r) return true;
    const prefix = r.endsWith(path.sep) ? r : r + path.sep;
    return c.startsWith(prefix);
}

function tryRealpath(target) {
    try {
        return path.resolve(fs.realpathSync.native ? fs.realpathSync.native(target) : fs.realpathSync(target));
    } catch {
        return null;
    }
}

function isInsideAllowedRoots(target, roots) {
    if (!roots) return true;
    if (roots.length === 0) return false;
    const abs = path.resolve(target);
    const real = tryRealpath(abs);
    if (real) {
        for (const root of roots) {
            if (root.real && isPathInside(real, root.real)) return true;
            if (isPathInside(real, root.path)) return true;
        }
        return false;
    }
    for (const root of roots) {
        if (isPathInside(abs, root.path)) return true;
        if (root.real && isPathInside(abs, root.real)) return true;
    }
    return false;
}

// glob 向下遍历时使用：允许进入“allowed root 本身或其祖先目录”，以便从文件系统根走到白名单目录；
// 白名单目录内部的 symlink 若指向外部，realpath 检查仍会拒绝。
function canTraverseAllowedDir(dir, roots) {
    if (!roots) return true;
    if (isInsideAllowedRoots(dir, roots)) return true;
    for (const root of roots) {
        if (root.real && isPathInside(root.real, dir)) return true;
        if (isPathInside(root.path, dir)) return true;
    }
    return false;
}

function normalizeParseOptions(options) {
    const opts = options && typeof options === 'object' ? options : {};
    const homeDir = resolveHomeDir(opts.homeDir);
    let baseDir;
    if (typeof opts.baseDir === 'string' && opts.baseDir) {
        const expanded = expandTilde(opts.baseDir, homeDir);
        baseDir = path.resolve(expanded === null ? opts.baseDir : expanded);
    } else {
        baseDir = path.join(homeDir, '.ssh');
    }
    const allowedRootList = buildAllowedRoots(opts.allowedIncludeRoots, homeDir);
    return {
        homeDir,
        baseDir,
        filePath: typeof opts.filePath === 'string' && opts.filePath ? opts.filePath : null,
        loader: typeof opts.loader === 'function' ? opts.loader : null,
        readFile: typeof opts.readFile === 'function' ? opts.readFile : null,
        glob: typeof opts.glob === 'function' ? opts.glob : null,
        maxIncludeDepth: normalizeLimit(opts.maxIncludeDepth, DEFAULT_MAX_INCLUDE_DEPTH, { allowZero: true }),
        maxIncludeFiles: normalizeLimit(opts.maxIncludeFiles, DEFAULT_MAX_INCLUDE_FILES, { allowZero: true }),
        maxFileSize: normalizeLimit(opts.maxFileSize, DEFAULT_MAX_FILE_SIZE),
        maxTotalBytes: normalizeLimit(opts.maxTotalBytes, DEFAULT_MAX_TOTAL_BYTES),
        maxGlobMatches: normalizeLimit(opts.maxGlobMatches, DEFAULT_MAX_GLOB_MATCHES),
        allowedIncludeRoots: Array.isArray(opts.allowedIncludeRoots) ? opts.allowedIncludeRoots.slice() : null,
        allowedRootList,
        warnOnMissingIncludes: opts.warnOnMissingIncludes === true,
    };
}

function createEmptyParsed(homeDir, baseDir, mainFile = null) {
    return {
        ok: true,
        path: mainFile,
        notFound: false,
        error: null,
        homeDir,
        baseDir,
        hosts: [],
        matchBlocks: [],
        blocks: [],
        globals: [],
        optionOccurrences: [],
        includes: [],
        files: [],
        warnings: [],
    };
}

// ============================================================
// parseSshConfig
// ============================================================

export function parseSshConfig(text, options = {}) {
    if (typeof text !== 'string') {
        throw new TypeError('parseSshConfig(text, options): text must be a string');
    }
    const cfg = normalizeParseOptions(options);

    const state = {
        blocks: [],
        hosts: [],
        matchBlocks: [],
        globals: [],
        optionOccurrences: [],
        includes: [],
        files: [],
        warnings: [],
        warningSet: new Set(),
        occurrenceOrder: 0,
        includeFiles: 0,
        totalBytes: 0,
        stack: [],
        warnedIncludeFileLimit: false,
    };

    let mainFile = null;
    if (cfg.filePath) {
        mainFile = resolveTildePath(cfg.filePath, cfg.homeDir);
        if (mainFile === null) {
            addWarning(`unsupported ~user expansion in filePath "${cfg.filePath}"; using anonymous input`);
        }
    }
    const mainLabel = mainFile || UNKNOWN_INPUT_NAME;
    const rawText = stripBom(text);
    const mainBytes = byteLength(text);
    state.totalBytes = mainBytes;
    state.files.push({ path: mainFile, bytes: mainBytes, depth: 0, main: true });
    if (mainFile) state.stack.push(canonicalKey(mainFile));
    if (rawText.includes('\0')) {
        addWarning(`${mainLabel}: input contains NUL bytes; parsed leniently`);
    }

    // ---------- 内部工具 ----------

    function addWarning(message) {
        appendWarning(state.warnings, state.warningSet, message);
    }

    function createBlock(fields) {
        const block = {
            type: fields.type,
            index: state.blocks.length,
            patterns: fields.patterns || [],
            options: [],
            first: {},
            last: {},
            conditions: fields.conditions || [],
            file: fields.file,
            line: fields.line,
        };
        if (fields.type === 'match') {
            block.matchAll = fields.matchAll === true;
            block.supported = fields.supported === true;
            block.criteria = fields.criteria || '';
            block.tokens = fields.tokens || [];
        }
        state.blocks.push(block);
        if (block.type === 'host') state.hosts.push(block);
        else state.matchBlocks.push(block);
        return block;
    }

    function addOptionOccurrence(occ, currentBlock) {
        state.optionOccurrences.push(occ);
        if (currentBlock) {
            currentBlock.options.push(occ);
            if (!hasOwn(currentBlock.first, occ.key)) currentBlock.first[occ.key] = occ.value;
            currentBlock.last[occ.key] = occ.value;
        } else {
            state.globals.push(occ);
        }
    }

    // ---------- Include ----------

    function readIncludeContent(filePath, ctx) {
        const finalize = (raw) => {
            const text = stripBom(raw);
            const bytes = byteLength(raw);
            if (bytes > cfg.maxFileSize) {
                return {
                    status: 'skipped',
                    reason: 'file-too-large',
                    message: `Include file exceeds maxFileSize (${cfg.maxFileSize} bytes): ${filePath}`,
                };
            }
            if (state.totalBytes + bytes > cfg.maxTotalBytes) {
                return {
                    status: 'skipped',
                    reason: 'total-size-limit',
                    message: `Include skipped because maxTotalBytes (${cfg.maxTotalBytes}) would be exceeded: ${filePath}`,
                };
            }
            if (text.includes('\0')) {
                return {
                    status: 'skipped',
                    reason: 'binary',
                    message: `Include file looks like binary data (contains NUL bytes): ${filePath}`,
                };
            }
            return { status: 'loaded', text, bytes };
        };

        if (cfg.loader) {
            let result;
            try {
                result = cfg.loader(filePath, {
                    pattern: ctx.pattern,
                    depth: ctx.depth,
                    fromFile: ctx.fromFile,
                    line: ctx.line,
                    baseDir: cfg.baseDir,
                    homeDir: cfg.homeDir,
                });
            } catch (err) {
                if (isNotFoundError(err)) return { status: 'not-found', reason: 'not-found' };
                return {
                    status: 'error',
                    reason: 'loader-error',
                    message: `Include loader failed for ${filePath}: ${describeError(err)}`,
                };
            }
            if (result === null || result === undefined) return { status: 'not-found', reason: 'not-found' };
            if (typeof result.then === 'function') {
                return {
                    status: 'error',
                    reason: 'async-unsupported',
                    message: `Include loader must be synchronous (returned a Promise) for ${filePath}`,
                };
            }
            let raw;
            if (typeof result === 'string') raw = result;
            else if (isUint8Array(result)) raw = decodeBytes(result);
            else if (typeof result === 'object' && result !== null) {
                if (typeof result.text === 'string') raw = result.text;
                else if (isUint8Array(result.text)) raw = decodeBytes(result.text);
            }
            if (typeof raw !== 'string') {
                return {
                    status: 'error',
                    reason: 'loader-result',
                    message: `Include loader returned an unsupported value for ${filePath}`,
                };
            }
            return finalize(raw);
        }

        if (cfg.readFile) {
            let result;
            try {
                result = cfg.readFile(filePath);
            } catch (err) {
                if (isNotFoundError(err)) return { status: 'not-found', reason: 'not-found' };
                return {
                    status: 'error',
                    reason: 'read-error',
                    message: `Failed to read Include file ${filePath}: ${describeError(err)}`,
                };
            }
            if (result === null || result === undefined) return { status: 'not-found', reason: 'not-found' };
            if (typeof result.then === 'function') {
                return {
                    status: 'error',
                    reason: 'async-unsupported',
                    message: `readFile must be synchronous (returned a Promise) for ${filePath}`,
                };
            }
            let raw;
            if (typeof result === 'string') raw = result;
            else if (isUint8Array(result)) raw = decodeBytes(result);
            if (typeof raw !== 'string') {
                return {
                    status: 'error',
                    reason: 'read-result',
                    message: `readFile returned an unsupported value for ${filePath}`,
                };
            }
            return finalize(raw);
        }

        // 默认：直接读文件系统（先 stat 再读，避免读入不必要的大文件）
        let st;
        try {
            st = fs.statSync(filePath);
        } catch (err) {
            if (isNotFoundError(err)) return { status: 'not-found', reason: 'not-found' };
            return {
                status: 'error',
                reason: 'stat-error',
                message: `Failed to stat Include file ${filePath}: ${describeError(err)}`,
            };
        }
        if (!st.isFile()) {
            return {
                status: 'skipped',
                reason: 'not-regular-file',
                message: `Include target is not a regular file: ${filePath}`,
            };
        }
        if (st.size > cfg.maxFileSize) {
            return {
                status: 'skipped',
                reason: 'file-too-large',
                message: `Include file exceeds maxFileSize (${cfg.maxFileSize} bytes): ${filePath}`,
            };
        }
        if (state.totalBytes + st.size > cfg.maxTotalBytes) {
            return {
                status: 'skipped',
                reason: 'total-size-limit',
                message: `Include skipped because maxTotalBytes (${cfg.maxTotalBytes}) would be exceeded: ${filePath}`,
            };
        }
        let raw;
        try {
            raw = fs.readFileSync(filePath, 'utf8');
        } catch (err) {
            if (isNotFoundError(err)) return { status: 'not-found', reason: 'not-found' };
            return {
                status: 'error',
                reason: 'read-error',
                message: `Failed to read Include file ${filePath}: ${describeError(err)}`,
            };
        }
        return finalize(raw);
    }

    function processIncludeArgs(args, ctx) {
        const childDepth = ctx.depth + 1;
        for (const rawArg of args) {
            const rec = {
                pattern: rawArg,
                fromFile: ctx.file,
                line: ctx.line,
                depth: childDepth,
                resolvedPattern: null,
                status: 'pending',
                reason: null,
                truncated: false,
                files: [],
            };
            state.includes.push(rec);
            const loc = makeLoc(ctx.file, ctx.line);

            if (childDepth > cfg.maxIncludeDepth) {
                rec.status = 'skipped';
                rec.reason = 'max-include-depth';
                addWarning(`${loc}: Include depth limit (${cfg.maxIncludeDepth}) exceeded for "${rawArg}"; skipped`);
                continue;
            }
            if (rawArg.includes('\0')) {
                rec.status = 'skipped';
                rec.reason = 'invalid-path';
                addWarning(`${loc}: Include path contains NUL byte; skipped`);
                continue;
            }

            // 1) 解析 Include 路径：~ 支持；相对路径相对于 baseDir（OpenSSH 用户配置默认 ~/.ssh）。
            let resolvedPattern;
            if (rawArg.startsWith('~')) {
                const expanded = expandTilde(rawArg, cfg.homeDir);
                if (expanded === null) {
                    rec.status = 'skipped';
                    rec.reason = 'unsupported-tilde-user';
                    addWarning(`${loc}: unsupported ~user expansion in Include path "${rawArg}"; skipped`);
                    continue;
                }
                resolvedPattern = path.resolve(expanded);
            } else if (path.isAbsolute(rawArg)) {
                resolvedPattern = path.resolve(rawArg);
            } else {
                resolvedPattern = path.resolve(path.join(cfg.baseDir, rawArg));
            }
            rec.resolvedPattern = resolvedPattern;

            if (/[%$]/.test(rawArg)) {
                addWarning(`${loc}: Include path "${rawArg}" uses %Token or $ENV expansion, which is not supported; treated literally`);
            }

            // 2) 路径白名单：在展开 glob 之前先检查静态前缀，避免越界列目录。
            if (cfg.allowedRootList && !isInsideAllowedRoots(globStaticPrefix(resolvedPattern), cfg.allowedRootList)) {
                rec.status = 'skipped';
                rec.reason = 'outside-allowed-roots';
                addWarning(`${loc}: Include path "${rawArg}" resolves outside allowedIncludeRoots; skipped`);
                continue;
            }

            // 3) 展开候选文件：支持自定义 glob；自定义 loader 且未提供 glob 时不调用文件系统 glob。
            let candidates;
            let truncated = false;
            const useCustomGlob = !!cfg.glob;
            const split = splitGlobPattern(resolvedPattern);
            const hasMagic = split.segments.some((seg) => hasGlobMagicInSegment(seg));

            if (useCustomGlob) {
                let result;
                try {
                    result = cfg.glob(resolvedPattern, {
                        pattern: rawArg,
                        fromFile: ctx.file,
                        line: ctx.line,
                        depth: childDepth,
                    });
                } catch (err) {
                    rec.status = 'error';
                    rec.reason = 'glob-error';
                    addWarning(`${loc}: Include glob failed for "${rawArg}": ${describeError(err)}`);
                    continue;
                }
                let list;
                if (Array.isArray(result)) list = result;
                else if (typeof result === 'string') list = [result];
                else if (result === null || result === undefined) list = [];
                else {
                    rec.status = 'error';
                    rec.reason = 'glob-result';
                    addWarning(`${loc}: glob returned an unsupported value for "${rawArg}"`);
                    continue;
                }
                const resolvedList = [];
                for (const item of list) {
                    if (typeof item !== 'string' || item === '') continue;
                    const expanded = expandTilde(item, cfg.homeDir);
                    resolvedList.push(path.resolve(expanded === null ? item : expanded));
                }
                if (resolvedList.length > cfg.maxGlobMatches) {
                    truncated = true;
                    candidates = resolvedList.slice(0, cfg.maxGlobMatches);
                } else {
                    candidates = resolvedList;
                }
            } else if (hasMagic) {
                // 自定义 loader 时默认不碰真实文件系统（虚拟文件系统可自行传 glob）。
                if (cfg.loader) {
                    candidates = [resolvedPattern];
                } else {
                    const globResult = expandGlobFileSystem(resolvedPattern, {
                        limit: Math.min(cfg.maxGlobMatches, Math.max(1, cfg.maxIncludeFiles)),
                        canAccessDir: (dir) => canTraverseAllowedDir(dir, cfg.allowedRootList),
                    });
                    candidates = globResult.matches;
                    truncated = globResult.truncated;
                }
            } else {
                candidates = [resolvedPattern];
            }

            if (truncated) {
                rec.truncated = true;
                addWarning(`${loc}: Include glob for "${rawArg}" exceeded maxGlobMatches (${cfg.maxGlobMatches}); results truncated`);
            }

            // 去重（保留顺序）
            const seenCandidates = new Set();
            const uniqueCandidates = [];
            for (const candidate of candidates) {
                const key = canonicalKey(candidate);
                if (seenCandidates.has(key)) continue;
                seenCandidates.add(key);
                uniqueCandidates.push(candidate);
            }
            candidates = uniqueCandidates;

            if (candidates.length === 0) {
                rec.status = 'not-found';
                rec.reason = 'no-match';
                if (cfg.warnOnMissingIncludes) addWarning(`${loc}: Include "${rawArg}" matched no files`);
                continue;
            }

            // 4) 逐个就地解析
            for (const candidate of candidates) {
                if (state.includeFiles >= cfg.maxIncludeFiles) {
                    rec.files.push({ path: candidate, status: 'skipped', reason: 'max-include-files' });
                    if (!state.warnedIncludeFileLimit) {
                        state.warnedIncludeFileLimit = true;
                        addWarning(`${loc}: Include file limit (${cfg.maxIncludeFiles}) reached; further Include files are skipped`);
                    }
                    continue;
                }
                if (!isInsideAllowedRoots(candidate, cfg.allowedRootList)) {
                    rec.files.push({ path: candidate, status: 'skipped', reason: 'outside-allowed-roots' });
                    addWarning(`${loc}: Include file "${candidate}" is outside allowedIncludeRoots; skipped`);
                    continue;
                }
                const key = canonicalKey(candidate);
                if (state.stack.includes(key)) {
                    rec.files.push({ path: candidate, status: 'skipped', reason: 'include-cycle' });
                    addWarning(`${loc}: circular Include detected for "${candidate}"; skipped`);
                    continue;
                }
                const loaded = readIncludeContent(candidate, {
                    pattern: rawArg,
                    depth: childDepth,
                    fromFile: ctx.file,
                    line: ctx.line,
                });
                if (loaded.status !== 'loaded') {
                    rec.files.push({
                        path: candidate,
                        status: loaded.status,
                        reason: loaded.reason || null,
                        message: loaded.message || null,
                    });
                    if (loaded.status === 'not-found') {
                        if (cfg.warnOnMissingIncludes) addWarning(`${loc}: Include file not found: ${candidate}`);
                    } else if (loaded.status === 'error') {
                        addWarning(`${loc}: ${loaded.message || `failed to read Include file ${candidate}`}`);
                    } else {
                        addWarning(`${loc}: ${loaded.message || `Include file skipped: ${candidate}`}`);
                    }
                    continue;
                }

                state.includeFiles += 1;
                state.totalBytes += loaded.bytes;
                rec.files.push({ path: candidate, status: 'loaded', bytes: loaded.bytes, depth: childDepth });
                state.files.push({
                    path: candidate,
                    bytes: loaded.bytes,
                    depth: childDepth,
                    main: false,
                    fromFile: ctx.file,
                    line: ctx.line,
                });
                state.stack.push(key);
                try {
                    parseFileContent(loaded.text, {
                        file: candidate,
                        depth: childDepth,
                        baseConditions: ctx.includeConditions,
                        parentBlock: ctx.currentBlock,
                    });
                } finally {
                    state.stack.pop();
                }
            }

            // 5) 汇总 Include 记录状态
            const statuses = rec.files.map((f) => f.status);
            const loadedCount = statuses.filter((s) => s === 'loaded').length;
            const skippedCount = statuses.filter((s) => s === 'skipped').length;
            const errorCount = statuses.filter((s) => s === 'error').length;
            const notFoundCount = statuses.filter((s) => s === 'not-found').length;
            if (loadedCount > 0 && (skippedCount + errorCount + notFoundCount > 0 || rec.truncated)) rec.status = 'partial';
            else if (loadedCount > 0) rec.status = 'loaded';
            else if (skippedCount > 0) rec.status = 'skipped';
            else if (errorCount > 0) rec.status = 'error';
            else rec.status = 'not-found';
            if (rec.status !== 'loaded' && rec.status !== 'partial' && !rec.reason) {
                const firstIssue = rec.files.find((f) => f.status !== 'loaded' && f.reason);
                if (firstIssue) rec.reason = firstIssue.reason;
            }
        }
    }

    // ---------- 单文件解析（就地递归展开 Include） ----------

    function parseFileContent(fileText, ctx) {
        const { file, depth, baseConditions, parentBlock } = ctx;
        let currentBlock = parentBlock;
        let localCondition = null;

        const lines = fileText.split('\n');
        for (let li = 0; li < lines.length; li++) {
            const lineNo = li + 1;
            let line = lines[li];
            if (line.endsWith('\r')) line = line.slice(0, -1);
            // 与 OpenSSH 一样去掉行尾空白（空格/制表符/CR/FF）；行首空白保留给解析器处理。
            line = line.replace(/[ \t\r\f]+$/, '');

            const head = parseLineHead(line);
            if (!head) continue;
            const loc = makeLoc(file, lineNo);
            const keywordLower = head.keyword.toLowerCase();
            const split = argvSplit(head.rest);
            if (split.unclosedQuote) {
                addWarning(`${loc}: unterminated quote in "${head.keyword}" line; parsed leniently`);
            }
            const tokens = split.tokens;

            // ----- Host -----
            if (keywordLower === 'host') {
                const patterns = [];
                for (const token of tokens) {
                    if (token === '') {
                        addWarning(`${loc}: empty pattern ignored in Host directive`);
                        continue;
                    }
                    patterns.push(token);
                }
                if (patterns.length === 0) {
                    addWarning(`${loc}: Host directive has no patterns; block will never match`);
                }
                const block = createBlock({ type: 'host', patterns, conditions: baseConditions, file, line: lineNo });
                currentBlock = block;
                localCondition = { type: 'host', patterns, blockIndex: block.index, file, line: lineNo };
                continue;
            }

            // ----- Match（只支持 Match all，其余整块跳过并标注） -----
            if (keywordLower === 'match') {
                let matchAll = false;
                let supported = false;
                const criteria = tokens.join(' ');
                if (tokens.length === 1 && tokens[0].toLowerCase() === 'all') {
                    matchAll = true;
                    supported = true;
                } else if (tokens.length === 0) {
                    addWarning(`${loc}: Match directive requires criteria; block will be ignored`);
                } else {
                    addWarning(
                        `${loc}: Match block with criteria "${truncateText(criteria, 120)}" is not supported; its options are skipped`
                    );
                }
                const block = createBlock({
                    type: 'match',
                    matchAll,
                    supported,
                    criteria,
                    tokens,
                    conditions: baseConditions,
                    file,
                    line: lineNo,
                });
                currentBlock = block;
                localCondition = { type: 'match', matchAll, supported, blockIndex: block.index, file, line: lineNo };
                continue;
            }

            // ----- Include -----
            if (keywordLower === 'include') {
                const includeArgs = [];
                for (const token of tokens) {
                    if (token === '') {
                        addWarning(`${loc}: empty argument ignored in Include directive`);
                        continue;
                    }
                    includeArgs.push(token);
                }
                if (includeArgs.length === 0) {
                    addWarning(`${loc}: Include directive requires at least one path; ignored`);
                    continue;
                }
                if (localCondition && localCondition.type === 'match' && localCondition.supported !== true) {
                    addWarning(`${loc}: Include inside an unsupported Match block is skipped`);
                    for (const arg of includeArgs) {
                        state.includes.push({
                            pattern: arg,
                            fromFile: file,
                            line: lineNo,
                            depth: depth + 1,
                            resolvedPattern: null,
                            status: 'skipped',
                            reason: 'unsupported-match',
                            truncated: false,
                            files: [],
                        });
                    }
                    continue;
                }
                const includeConditions = localCondition ? [...baseConditions, localCondition] : baseConditions;
                processIncludeArgs(includeArgs, {
                    file,
                    line: lineNo,
                    depth,
                    currentBlock,
                    includeConditions,
                });
                continue;
            }

            // ----- 普通选项 / 未知项 -----
            const originalKeyword = head.keyword;
            let key = keywordLower;
            if (hasOwn(OPTION_ALIASES, key)) key = OPTION_ALIASES[key];
            const def = hasOwn(OPTION_DEFS, key) ? OPTION_DEFS[key] : null;
            const kind = def ? def.kind : 'scalar';

            let value;
            let values;
            if (kind === 'command' || kind === 'raw') {
                // OpenSSH 对 ProxyCommand / ProxyJump 等取整行剩余部分（保留引号），
                // 这里按本模块约定移除引号外的行尾注释（引号内 # 保留）。
                const remainder = stripTrailingComment(head.rest.replace(/^[ \t=]+/, ''));
                if (!remainder) {
                    addWarning(`${loc}: ${def ? def.name : originalKeyword} has no value; ignored`);
                    continue;
                }
                value = remainder;
                values = [remainder];
            } else {
                const nonEmpty = [];
                for (const token of tokens) {
                    if (token === '') {
                        addWarning(`${loc}: empty argument ignored for ${def ? def.name : originalKeyword}`);
                        continue;
                    }
                    nonEmpty.push(token);
                }
                if (nonEmpty.length === 0) {
                    if (!def) {
                        // 未知选项即使没有参数也保留，便于 UI 展示/诊断。
                        value = '';
                        values = [];
                    } else {
                        addWarning(`${loc}: ${def.name} has no value; ignored`);
                        continue;
                    }
                } else {
                    values = nonEmpty;
                    if (kind === 'appendOne') value = values.join(' ');
                    else if (kind === 'addkeys') value = values.join(' ');
                    else if (def && (def.kind === 'firstArgs' || def.kind === 'appendLine' || def.kind === 'appendArgs')) {
                        value = values.join(' ');
                    } else if (def && typeof def.maxArgs === 'number' && def.maxArgs > 1) value = values.join(' ');
                    else if (!def) value = values.join(' ');
                    else value = values[0];
                }
            }

            const occurrence = {
                key,
                name: def ? def.name : originalKeyword,
                kind,
                known: !!def,
                value,
                values,
                order: state.occurrenceOrder++,
                blockIndex: currentBlock ? currentBlock.index : -1,
                file,
                line: lineNo,
            };
            addOptionOccurrence(occurrence, currentBlock);
        }
    }

    function canonicalKey(target) {
        // 文件不存在（loader/虚拟文件系统模式）时 tryRealpath 返回 null，退回字面路径。
        return normalizePathKey(tryRealpath(target) || path.resolve(target));
    }

    // 与 OpenSSH 一样：主文件 depth=0，Include 深度逐层 +1。
    parseFileContent(rawText, { file: mainLabel, depth: 0, baseConditions: [], parentBlock: null });

    return {
        ok: true,
        path: mainFile,
        notFound: false,
        error: null,
        homeDir: cfg.homeDir,
        baseDir: cfg.baseDir,
        hosts: state.hosts,
        matchBlocks: state.matchBlocks,
        blocks: state.blocks,
        globals: state.globals,
        optionOccurrences: state.optionOccurrences,
        includes: state.includes,
        files: state.files,
        warnings: state.warnings,
    };
}

// ============================================================
// loadSshConfig
// ============================================================

export function loadSshConfig(filePath, options = {}) {
    if (typeof filePath !== 'string' || !filePath) {
        throw new TypeError('loadSshConfig(filePath, options): filePath must be a non-empty string');
    }
    const opts = options && typeof options === 'object' ? options : {};
    const homeDir = resolveHomeDir(opts.homeDir);
    let baseDir;
    if (typeof opts.baseDir === 'string' && opts.baseDir) {
        const expanded = expandTilde(opts.baseDir, homeDir);
        baseDir = path.resolve(expanded === null ? opts.baseDir : expanded);
    } else {
        baseDir = path.join(homeDir, '.ssh');
    }
    const maxFileSize = normalizeLimit(opts.maxFileSize, DEFAULT_MAX_FILE_SIZE);

    const makeError = (absPath, code, message, notFound) => {
        const parsed = createEmptyParsed(homeDir, baseDir, absPath);
        parsed.ok = false;
        parsed.notFound = !!notFound;
        parsed.error = { code, message };
        parsed.warnings.push(message);
        return parsed;
    };

    let absPath;
    if (filePath.startsWith('~')) {
        const expanded = expandTilde(filePath, homeDir);
        if (expanded === null) {
            return makeError(filePath, 'EINVAL', `unsupported ~user expansion in SSH config path: ${filePath}`, false);
        }
        absPath = path.resolve(expanded);
    } else {
        absPath = path.resolve(filePath);
    }

    const readMain = () => {
        if (typeof opts.readFile === 'function') {
            let result;
            try {
                result = opts.readFile(absPath);
            } catch (err) {
                return { ok: false, code: err && err.code ? err.code : 'EIO', message: `Failed to read SSH config ${absPath}: ${describeError(err)}`, notFound: isNotFoundError(err) };
            }
            if (result === null || result === undefined) {
                return { ok: false, code: 'ENOENT', message: `SSH config file not found: ${absPath}`, notFound: true };
            }
            if (typeof result.then === 'function') {
                return { ok: false, code: 'EINVAL', message: `readFile must be synchronous (returned a Promise) for ${absPath}`, notFound: false };
            }
            let content;
            if (typeof result === 'string') content = result;
            else if (isUint8Array(result)) content = decodeBytes(result);
            else {
                return { ok: false, code: 'EINVAL', message: `readFile returned an unsupported value for ${absPath}`, notFound: false };
            }
            if (byteLength(content) > maxFileSize) {
                return { ok: false, code: 'EFBIG', message: `SSH config file exceeds maxFileSize (${maxFileSize} bytes): ${absPath}`, notFound: false };
            }
            return { ok: true, content };
        }

        let st;
        try {
            st = fs.statSync(absPath);
        } catch (err) {
            if (isNotFoundError(err)) {
                return { ok: false, code: 'ENOENT', message: `SSH config file not found: ${absPath}`, notFound: true };
            }
            return { ok: false, code: err && err.code ? err.code : 'EIO', message: `Failed to stat SSH config ${absPath}: ${describeError(err)}`, notFound: false };
        }
        if (!st.isFile()) {
            return { ok: false, code: 'EISDIR', message: `SSH config path is not a regular file: ${absPath}`, notFound: false };
        }
        if (st.size > maxFileSize) {
            return { ok: false, code: 'EFBIG', message: `SSH config file exceeds maxFileSize (${maxFileSize} bytes): ${absPath}`, notFound: false };
        }
        let content;
        try {
            content = fs.readFileSync(absPath, 'utf8');
        } catch (err) {
            if (isNotFoundError(err)) {
                return { ok: false, code: 'ENOENT', message: `SSH config file not found: ${absPath}`, notFound: true };
            }
            return { ok: false, code: err && err.code ? err.code : 'EIO', message: `Failed to read SSH config ${absPath}: ${describeError(err)}`, notFound: false };
        }
        return { ok: true, content };
    };

    const main = readMain();
    if (!main.ok) return makeError(absPath, main.code, main.message, main.notFound);

    const parsed = parseSshConfig(main.content, { ...opts, filePath: absPath });
    // 保留 load 的元数据（parse 已按 absPath 填充 path/ok/notFound/error）。
    parsed.ok = true;
    parsed.path = absPath;
    parsed.notFound = false;
    parsed.error = null;
    return parsed;
}

// ============================================================
// 别名列表
// ============================================================

function isUiImportableAliasPattern(pattern, includeWildcards) {
    if (typeof pattern !== 'string' || pattern === '') {
        return false;
    }
    if (pattern.startsWith('!')) return false;
    if (/\s/.test(pattern)) return false;
    for (let i = 0; i < pattern.length; i++) {
        const code = pattern.charCodeAt(i);
        if (code < 0x20 || code === 0x7f) return false;
    }
    if (!includeWildcards && /[*?]/.test(pattern)) return false;
    return true;
}

export function listHostEntries(parsed, options = {}) {
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.hosts)) {
        throw new TypeError('listHostEntries(parsed, options): parsed must be the result of parseSshConfig/loadSshConfig');
    }
    const opts = options && typeof options === 'object' ? options : {};
    const includeWildcards = opts.includeWildcards === true;
    const dedupe = opts.dedupe !== false;
    const entries = [];
    const seen = new Set();

    for (const block of parsed.hosts) {
        if (!block || block.type !== 'host' || !Array.isArray(block.patterns)) continue;
        const conditions = Array.isArray(block.conditions) ? block.conditions : [];
        for (const pattern of block.patterns) {
            if (!isUiImportableAliasPattern(pattern, includeWildcards)) continue;
            // Include 所在 Host/Match 上下文必须对该别名成立，否则这个别名不可达。
            if (!conditionsMatch(conditions, pattern)) continue;
            // `Host foo !foo` / `Host * !bar` 等：别名若被本块否定或本块无正模式命中，则不可导入。
            if (!includeWildcards || !/[*?]/.test(pattern)) {
                if (!evaluateHostPatterns(block.patterns, pattern).matched) continue;
            }
            if (dedupe) {
                if (seen.has(pattern)) continue;
                seen.add(pattern);
            }
            entries.push({
                alias: pattern,
                blockIndex: block.index,
                patterns: block.patterns.slice(),
                conditional: conditions.length > 0,
                file: block.file,
                line: block.line,
            });
        }
    }
    return entries;
}

export function listHostAliases(parsed, options = {}) {
    return listHostEntries(parsed, options).map((entry) => entry.alias);
}

// ============================================================
// Token 展开 & resolveHost
// ============================================================

function makeTokenExpander(ctx, warn) {
    return function expand(value, optionName) {
        if (typeof value !== 'string' || value.indexOf('%') === -1) return value;
        let out = '';
        for (let i = 0; i < value.length; i++) {
            const ch = value[i];
            if (ch !== '%') {
                out += ch;
                continue;
            }
            const next = value[i + 1];
            if (next === undefined) {
                out += '%';
                continue;
            }
            if (next === '%') {
                out += '%';
                i++;
                continue;
            }
            let tokenValue;
            switch (next) {
                case 'h':
                    tokenValue = ctx.host;
                    break;
                case 'n':
                    tokenValue = ctx.alias;
                    break;
                case 'p':
                    tokenValue = String(ctx.port);
                    break;
                case 'r':
                    tokenValue = ctx.user;
                    break;
                case 'u':
                    tokenValue = ctx.localUser;
                    break;
                case 'd':
                    tokenValue = ctx.homeDir;
                    break;
                case 'l':
                    tokenValue = ctx.localHost;
                    break;
                case 'L':
                    tokenValue = ctx.localShortHost;
                    break;
                case 'i':
                    tokenValue = String(ctx.localUid);
                    break;
                case 'k':
                    tokenValue = ctx.hostKeyAlias || ctx.alias;
                    break;
                case 'j':
                    tokenValue = ctx.jumpHost || '';
                    break;
                default:
                    tokenValue = undefined;
                    break;
            }
            if (tokenValue === undefined || tokenValue === null) {
                warn(`unsupported token %${next} in ${optionName}; left as-is`);
                out += '%' + next;
            } else {
                out += String(tokenValue);
            }
            i++;
        }
        return out;
    };
}

// 解析单行样式的 AddKeysToAgent 参数（1~2 个 arg）。
function interpretAddKeysToAgent(args) {
    if (!args || args.length === 0) {
        return { mode: 'no', lifespan: null, error: null };
    }
    const first = String(args[0]).trim().toLowerCase();
    const second = args.length > 1 ? String(args[1]).trim() : null;
    const modeMap = { yes: 'yes', true: 'yes', no: 'no', false: 'no', ask: 'ask', confirm: 'confirm' };
    const mode = hasOwn(modeMap, first) ? modeMap[first] : null;
    if (mode === null) {
        const lifespan = parseSshTime(first);
        if (lifespan === null) return { mode: 'no', lifespan: null, error: `unsupported AddKeysToAgent value "${args[0]}"` };
        if (second !== null) return { mode: 'no', lifespan: null, error: 'too many arguments for AddKeysToAgent' };
        return { mode: 'yes', lifespan, error: null };
    }
    let lifespan = null;
    if (second !== null) {
        if (mode !== 'confirm') return { mode, lifespan: null, error: `unexpected extra argument "${args[1]}" for AddKeysToAgent` };
        const parsed = parseSshTime(second);
        if (parsed === null) return { mode, lifespan: null, error: `invalid AddKeysToAgent lifespan "${args[1]}"` };
        lifespan = parsed;
    }
    return { mode, lifespan, error: null };
}

export function resolveHost(parsed, alias, overrides = {}) {
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.hosts) || !Array.isArray(parsed.blocks) || !Array.isArray(parsed.optionOccurrences)) {
        throw new TypeError('resolveHost(parsed, alias, overrides): parsed must be the result of parseSshConfig/loadSshConfig');
    }
    if (typeof alias !== 'string' || alias === '') {
        throw new TypeError('resolveHost(parsed, alias, overrides): alias must be a non-empty string');
    }
    if (overrides === null || overrides === undefined) overrides = {};
    if (typeof overrides !== 'object' || Array.isArray(overrides)) {
        throw new TypeError('resolveHost(parsed, alias, overrides): overrides must be a plain object');
    }

    const warnings = [];
    const warningSet = new Set();
    if (Array.isArray(parsed.warnings)) {
        for (const w of parsed.warnings) appendWarning(warnings, warningSet, w);
    }
    const warn = (message) => appendWarning(warnings, warningSet, message);
    const overrideWarn = (message) => warn(`<overrides>: ${message}`);

    // overrides 规范化：键名大小写不敏感，支持常见别名；未知键给出 warning 并忽略。
    {
        const normalized = {};
        for (const [rawKey, value] of Object.entries(overrides)) {
            const canonical = OVERRIDE_KEY_LOOKUP.get(rawKey.toLowerCase());
            if (!canonical) {
                overrideWarn(`unknown override option "${truncateText(rawKey, 60)}" ignored`);
                continue;
            }
            if (hasOwn(normalized, canonical)) {
                overrideWarn(`duplicate override option "${truncateText(rawKey, 60)}" ignored`);
                continue;
            }
            normalized[canonical] = value;
        }
        overrides = normalized;
    }

    const homeDir = typeof parsed.homeDir === 'string' && parsed.homeDir ? parsed.homeDir : os.homedir();
    const localUser = getLocalUser();
    const localHostInfo = getLocalHostInfo();
    const localUid = getLocalUid();

    // ---------- 1) 匹配 Host / Match all 块 ----------
    const activeBlockIndexes = new Set();
    const matchedBlocks = [];
    const matchedHosts = [];
    const matchedHostSet = new Set();

    for (const block of parsed.blocks) {
        if (!block || typeof block !== 'object') continue;
        const conditions = Array.isArray(block.conditions) ? block.conditions : [];
        if (!conditionsMatch(conditions, alias)) continue;
        if (block.type === 'host') {
            if (!Array.isArray(block.patterns)) continue;
            const result = evaluateHostPatterns(block.patterns, alias);
            if (!result.matched) continue;
            activeBlockIndexes.add(block.index);
            for (const pattern of result.matchedPatterns) {
                if (!matchedHostSet.has(pattern)) {
                    matchedHostSet.add(pattern);
                    matchedHosts.push(pattern);
                }
            }
            matchedBlocks.push({
                index: block.index,
                type: 'host',
                patterns: block.patterns.slice(),
                matchedPatterns: result.matchedPatterns.slice(),
                file: block.file,
                line: block.line,
            });
        } else if (block.type === 'match' && block.matchAll === true && block.supported !== false) {
            activeBlockIndexes.add(block.index);
            matchedBlocks.push({
                index: block.index,
                type: 'match',
                criteria: 'all',
                file: block.file,
                line: block.line,
            });
        }
    }

    // ---------- 2) 按真实文本顺序合并选项（first-obtained wins；列表项按各自语义） ----------
    const effective = new Map(); // key -> occurrence[]（生效的 occurrence，保持顺序）
    let proxyChoice = null; // 先出现的 ProxyCommand / ProxyJump
    let proxyOther = null;
    for (const occ of parsed.optionOccurrences) {
        if (!occ || typeof occ !== 'object') continue;
        const blockIndex = occ.blockIndex;
        const isGlobal = blockIndex === -1 || blockIndex === null || blockIndex === undefined;
        if (!isGlobal && !activeBlockIndexes.has(blockIndex)) continue;
        const def = hasOwn(OPTION_DEFS, occ.key) ? OPTION_DEFS[occ.key] : null;
        const kind = def ? def.kind : 'scalar';
        if (occ.key === 'proxyjump' || occ.key === 'proxycommand') {
            if (!proxyChoice) proxyChoice = { key: occ.key, occ };
            else if (proxyChoice.key !== occ.key && !proxyOther) proxyOther = occ;
        }
        if (kind === 'appendOne' || kind === 'appendLine' || kind === 'appendArgs') {
            if (!effective.has(occ.key)) effective.set(occ.key, []);
            effective.get(occ.key).push(occ);
        } else if (!effective.has(occ.key)) {
            effective.set(occ.key, [occ]);
        }
    }

    // 额外参数检查（只针对生效的 occurrence）
    for (const [key, occurrences] of effective) {
        const def = hasOwn(OPTION_DEFS, key) ? OPTION_DEFS[key] : null;
        if (!def) continue;
        if (def.kind === 'appendOne') {
            for (const occ of occurrences) {
                if (Array.isArray(occ.values) && occ.values.length > 1) {
                    warn(
                        `${makeLoc(occ.file, occ.line)}: ${def.name} received ${occ.values.length} arguments on one line; treated as separate file entries (OpenSSH accepts one per line)`
                    );
                }
            }
            continue;
        }
        const max = optionMaxArgs(def);
        if (!Number.isFinite(max)) continue;
        for (const occ of occurrences) {
            if (Array.isArray(occ.values) && occ.values.length > max) {
                warn(`${makeLoc(occ.file, occ.line)}: ${def.name} received ${occ.values.length} arguments; only ${max === 1 ? 'the first is' : `the first ${max} are`} used`);
            }
        }
    }

    // 生成 options / unknownOptions（按选项自身 first-wins / 追加 语义的原始值，未做 Token/~ 展开）
    const options = {};
    const unknownOptions = {};
    for (const [key, occurrences] of effective) {
        const def = hasOwn(OPTION_DEFS, key) ? OPTION_DEFS[key] : null;
        let value;
        if (!def) {
            value = occurrences[0].value;
            unknownOptions[key] = value;
        } else if (def.kind === 'appendOne') {
            value = occurrences.flatMap((o) => o.values.slice());
        } else if (def.kind === 'firstArgs') {
            value = occurrences[0].values.slice();
        } else if (def.kind === 'appendLine') {
            value = occurrences.map((o) => o.value);
        } else if (def.kind === 'appendArgs') {
            value = occurrences.flatMap((o) => o.values.slice());
        } else {
            value = occurrences[0].value;
        }
        options[key] = value;
    }

    const firstOcc = (key) => {
        const list = effective.get(key);
        return list && list.length > 0 ? list[0] : null;
    };
    const rawScalar = (key) => {
        const occ = firstOcc(key);
        return occ ? occ.value : undefined;
    };
    const occWarn = (occ, fallbackFile, fallbackLine) => {
        const file = occ ? occ.file : fallbackFile;
        const line = occ ? occ.line : fallbackLine;
        return (message) => warn(`${makeLoc(file, line)}: ${message}`);
    };

    // ---------- 3) 端口（后续 HostName 的 %p / Token 需要用） ----------
    let port = DEFAULT_PORT;
    {
        const occ = firstOcc('port');
        if (occ) {
            const parsedPort = parsePortNumber(occ.value);
            if (parsedPort === null) {
                occWarn(occ)(`invalid Port "${occ.value}"; using default ${DEFAULT_PORT}`);
            } else {
                port = parsedPort;
            }
        }
        if (hasOwn(overrides, 'port')) {
            const ov = overrides.port;
            if (ov === null || ov === undefined) {
                port = DEFAULT_PORT;
            } else {
                const parsedPort = parsePortNumber(ov);
                if (parsedPort === null) overrideWarn(`invalid port override "${truncateText(ov)}"; using ${port}`);
                else port = parsedPort;
            }
        }
    }

    // ---------- 4) HostKeyAlias / Proxy 原始值（%k、%j 及 Token 上下文需要） ----------
    let hostKeyAlias = rawScalar('hostkeyalias') !== undefined ? rawScalar('hostkeyalias') : null;
    if (hostKeyAlias === '') hostKeyAlias = null;
    if (hasOwn(overrides, 'hostKeyAlias')) {
        const ov = overrides.hostKeyAlias;
        if (ov === null || ov === undefined) hostKeyAlias = null;
        else {
            const s = String(ov).trim();
            hostKeyAlias = s === '' ? null : s;
        }
    }
    // 与 OpenSSH 一致：HostKeyAlias 在实际连接前会被转为小写。
    if (hostKeyAlias) hostKeyAlias = hostKeyAlias.toLowerCase();

    let configProxyKind = proxyChoice ? proxyChoice.key : null;
    const configProxyRaw = proxyChoice ? proxyChoice.occ.value : null;
    let proxyKind = configProxyKind;
    let proxyRaw = configProxyRaw;
    let proxySource = proxyChoice ? 'config' : null;
    let proxyLoc = proxyChoice ? { file: proxyChoice.occ.file, line: proxyChoice.occ.line } : null;

    if (proxyOther) {
        warn(
            `${makeLoc(proxyChoice.occ.file, proxyChoice.occ.line)}: both ProxyJump and ProxyCommand are configured; the first one (${proxyChoice.key === 'proxyjump' ? 'ProxyJump' : 'ProxyCommand'}) wins`
        );
    }

    {
        const hasCmd = hasOwn(overrides, 'proxyCommand');
        const hasJump = hasOwn(overrides, 'proxyJump');
        const normalizeOverride = (value, label) => {
            if (value === null || value === undefined) return { disable: true, raw: null };
            if (typeof value !== 'string') {
                overrideWarn(`invalid ${label} override; expected string or null`);
                return { invalid: true };
            }
            const s = value.trim();
            if (!s || s.toLowerCase() === 'none') return { disable: true, raw: null };
            return { disable: false, raw: s };
        };
        const cmdNorm = hasCmd ? normalizeOverride(overrides.proxyCommand, 'proxyCommand') : null;
        const jumpNorm = hasJump ? normalizeOverride(overrides.proxyJump, 'proxyJump') : null;
        const cmdActive = hasCmd && !cmdNorm.invalid && !cmdNorm.disable;
        const jumpActive = hasJump && !jumpNorm.invalid && !jumpNorm.disable;
        if (cmdActive && jumpActive) {
            overrideWarn('both proxyCommand and proxyJump overrides provided; proxyCommand wins');
            proxyKind = 'proxycommand';
            proxyRaw = cmdNorm.raw;
            proxySource = 'override';
            proxyLoc = null;
        } else if (cmdActive) {
            proxyKind = 'proxycommand';
            proxyRaw = cmdNorm.raw;
            proxySource = 'override';
            proxyLoc = null;
        } else if (jumpActive) {
            proxyKind = 'proxyjump';
            proxyRaw = jumpNorm.raw;
            proxySource = 'override';
            proxyLoc = null;
        } else if (hasCmd && cmdNorm.disable && configProxyKind === 'proxycommand') {
            proxyKind = null;
            proxyRaw = null;
            proxySource = null;
            proxyLoc = null;
        } else if (hasJump && jumpNorm.disable && configProxyKind === 'proxyjump') {
            proxyKind = null;
            proxyRaw = null;
            proxySource = null;
            proxyLoc = null;
        }
        // 注意：hasCmd/hasJump 为 disable 但 config 是另一种代理类型时保持 config 值不变。
    }

    // ProxyJump 的 hops 与 %j：OpenSSH 的 jump_host 是“最后一跳”，多跳时较早的跳在 -J 中。
    let proxyHopResult = { hops: [], errors: [], none: false };
    if (proxyKind === 'proxyjump' && proxyRaw != null) {
        proxyHopResult = parseProxyJumpValue(proxyRaw);
        if (proxyHopResult.errors.length > 0) {
            const w = proxySource === 'override' ? overrideWarn : (message) => warn(`${makeLoc(proxyLoc && proxyLoc.file, proxyLoc && proxyLoc.line)}: ${message}`);
            for (const err of proxyHopResult.errors) w(`invalid ProxyJump "${truncateText(proxyRaw)}": ${err}`);
        }
        if (/%/.test(proxyRaw)) {
            const w = proxySource === 'override' ? overrideWarn : (message) => warn(`${makeLoc(proxyLoc && proxyLoc.file, proxyLoc && proxyLoc.line)}: ${message}`);
            w('ProxyJump tokens are not expanded (OpenSSH-compatible); value kept literally');
        }
    }
    const jumpHostToken =
        proxyKind === 'proxyjump' && proxyHopResult.hops.length > 0 ? proxyHopResult.hops[proxyHopResult.hops.length - 1].host : '';

    // ---------- 5) HostName / host ----------
    const rawHostname = rawScalar('hostname');
    const hostTokenCtx = {
        alias,
        host: alias, // HostName 中的 %h 指向原始 alias（与 OpenSSH 一致）；%n 也指向 alias
        port,
        user: undefined, // HostName 中不支持 %r（避免循环；OpenSSH 本身也只允许 %h）
        homeDir,
        localUser,
        localHost: localHostInfo.host,
        localShortHost: localHostInfo.short,
        localUid,
        hostKeyAlias,
        jumpHost: jumpHostToken,
    };
    let hostCase;
    const hostOverrideProvided = hasOwn(overrides, 'host') || hasOwn(overrides, 'hostName') || hasOwn(overrides, 'hostname');
    // 先得到“配置决定的 host”，override 非法时回退到它。
    if (rawHostname !== undefined) {
        const hostOcc = firstOcc('hostname');
        const expand = makeTokenExpander(hostTokenCtx, occWarn(hostOcc));
        hostCase = expand(rawHostname, 'HostName');
        if (!hostCase) {
            warn(`${makeLoc(hostOcc && hostOcc.file, hostOcc && hostOcc.line)}: HostName is empty; using alias as host`);
            hostCase = alias;
        }
    } else {
        hostCase = alias;
    }
    if (hostOverrideProvided) {
        const rawOverride = hasOwn(overrides, 'host') ? overrides.host : hasOwn(overrides, 'hostName') ? overrides.hostName : overrides.hostname;
        if (rawOverride === null || rawOverride === undefined) {
            hostCase = alias;
        } else if (typeof rawOverride !== 'string' || rawOverride.trim() === '') {
            overrideWarn('host override must be a non-empty string; ignored');
        } else {
            hostCase = rawOverride.trim();
        }
    }
    const lowercaseHost = overrides.lowercaseHost === false ? false : true;
    let host;
    if (!lowercaseHost) {
        host = hostCase;
    } else if (hostCase && isIP(hostCase) !== 0) {
        host = hostCase;
    } else {
        host = hostCase.toLowerCase();
    }

    // ---------- 6) User ----------
    const rawUser = rawScalar('user');
    let configUser = localUser;
    if (rawUser !== undefined) {
        const userOcc = firstOcc('user');
        const userTokenCtx = {
            alias,
            host,
            port,
            user: undefined, // User 中不允许 %r（OpenSSH 也拒绝）
            homeDir,
            localUser,
            localHost: localHostInfo.host,
            localShortHost: localHostInfo.short,
            localUid,
            hostKeyAlias,
            jumpHost: jumpHostToken,
        };
        const expand = makeTokenExpander(userTokenCtx, occWarn(userOcc));
        const expanded = expand(rawUser, 'User');
        if (expanded === '') {
            warn(`${makeLoc(userOcc && userOcc.file, userOcc && userOcc.line)}: User is empty; using local user "${localUser}"`);
        } else {
            configUser = expanded;
        }
    }
    let user = configUser;
    if (hasOwn(overrides, 'user')) {
        const ov = overrides.user;
        if (ov === null || ov === undefined) {
            user = localUser;
        } else if (typeof ov === 'string' && ov.trim() !== '') {
            user = ov.trim();
        } else {
            overrideWarn('invalid user override (expected non-empty string or null); ignored');
        }
    }

    // ---------- 7) 完整 Token 上下文 ----------
    const tokenCtx = {
        alias,
        host,
        port,
        user,
        homeDir,
        localUser,
        localHost: localHostInfo.host,
        localShortHost: localHostInfo.short,
        localUid,
        hostKeyAlias,
        jumpHost: jumpHostToken,
    };

    // ---------- 8) 代理：ProxyCommand（展开 Token）/ ProxyJump（原样 + hops） ----------
    let proxyCommand = null;
    let proxyJump = null;
    let proxyHops = [];
    if (proxyKind === 'proxycommand' && proxyRaw != null) {
        const raw = proxySource === 'override' ? String(proxyRaw) : proxyRaw;
        if (raw.trim().toLowerCase() === 'none') {
            // 与 OpenSSH option_clear_or_none 一致：ProxyCommand none 表示不使用代理。
            proxyCommand = null;
        } else {
            const warnFn = proxySource === 'override' ? overrideWarn : (message) => warn(`${makeLoc(proxyLoc && proxyLoc.file, proxyLoc && proxyLoc.line)}: ${message}`);
            const expand = makeTokenExpander(tokenCtx, warnFn);
            const expanded = expand(raw, 'ProxyCommand');
            proxyCommand = expanded === '' ? null : expanded;
        }
    } else if (proxyKind === 'proxyjump' && proxyRaw != null) {
        if (proxyHopResult.errors.length === 0 && !proxyHopResult.none) {
            proxyJump = proxyRaw;
            proxyHops = proxyHopResult.hops;
        } else if (proxyHopResult.none) {
            proxyJump = null;
            proxyHops = [];
        } else {
            // 语法错误的 ProxyJump：保留原始值供参考，hops 留空并已给出 warning。
            proxyJump = proxyRaw;
            proxyHops = [];
        }
    }

    // ---------- 9) 各类标量 / 多值选项 ----------
    // ForwardX11
    let forwardX11 = false;
    {
        const occ = firstOcc('forwardx11');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            const parsed = parseFlagToken(value);
            if (parsed === null) occWarn(occ)(`invalid ForwardX11 "${value}"; using no`);
            else forwardX11 = parsed;
        }
        if (hasOwn(overrides, 'forwardX11')) {
            const ov = overrides.forwardX11;
            if (ov === null || ov === undefined) forwardX11 = false;
            else {
                const parsed = parseFlagToken(ov);
                if (parsed === null) overrideWarn(`invalid forwardX11 override "${truncateText(ov)}"; ignored`);
                else forwardX11 = parsed;
            }
        }
    }

    // IdentitiesOnly
    let identitiesOnly = false;
    {
        const occ = firstOcc('identitiesonly');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            const parsed = parseFlagToken(value);
            if (parsed === null) occWarn(occ)(`invalid IdentitiesOnly "${value}"; using no`);
            else identitiesOnly = parsed;
        }
        if (hasOwn(overrides, 'identitiesOnly')) {
            const ov = overrides.identitiesOnly;
            if (ov === null || ov === undefined) identitiesOnly = false;
            else {
                const parsed = parseFlagToken(ov);
                if (parsed === null) overrideWarn(`invalid identitiesOnly override "${truncateText(ov)}"; ignored`);
                else identitiesOnly = parsed;
            }
        }
    }

    // StrictHostKeyChecking
    let strictHostKeyChecking = 'ask';
    {
        const occ = firstOcc('stricthostkeychecking');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            const parsed = parseStrictHostKeyChecking(value);
            if (parsed === null) occWarn(occ)(`invalid StrictHostKeyChecking "${value}"; using "ask"`);
            else strictHostKeyChecking = parsed;
        }
        if (hasOwn(overrides, 'strictHostKeyChecking')) {
            const ov = overrides.strictHostKeyChecking;
            if (ov === null || ov === undefined) strictHostKeyChecking = 'ask';
            else {
                const parsed = parseStrictHostKeyChecking(ov);
                if (parsed === null) overrideWarn(`invalid strictHostKeyChecking override "${truncateText(ov)}"; ignored`);
                else strictHostKeyChecking = parsed;
            }
        }
    }

    // RequestTTY
    let requestTTY = 'auto';
    {
        const occ = firstOcc('requesttty');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            const parsed = parseRequestTTY(value);
            if (parsed === null) occWarn(occ)(`invalid RequestTTY "${value}"; using "auto"`);
            else requestTTY = parsed;
        }
        if (hasOwn(overrides, 'requestTTY')) {
            const ov = overrides.requestTTY;
            if (ov === null || ov === undefined) requestTTY = 'auto';
            else {
                const parsed = parseRequestTTY(ov);
                if (parsed === null) overrideWarn(`invalid requestTTY override "${truncateText(ov)}"; ignored`);
                else requestTTY = parsed;
            }
        }
    }

    // AddKeysToAgent (+ lifespan)
    let addKeysToAgent = 'no';
    let addKeysToAgentLifespan = null;
    {
        const occ = firstOcc('addkeystoagent');
        if (occ) {
            const result = interpretAddKeysToAgent(occ.values);
            if (result.error) occWarn(occ)(`${result.error}; using "no"`);
            addKeysToAgent = result.error ? 'no' : result.mode;
            addKeysToAgentLifespan = result.error ? null : result.lifespan;
        }
        if (hasOwn(overrides, 'addKeysToAgent')) {
            const ov = overrides.addKeysToAgent;
            if (ov === null || ov === undefined) {
                addKeysToAgent = 'no';
                addKeysToAgentLifespan = null;
            } else if (typeof ov === 'boolean') {
                addKeysToAgent = ov ? 'yes' : 'no';
                addKeysToAgentLifespan = null;
            } else if (typeof ov === 'string') {
                const args = [ov];
                if (hasOwn(overrides, 'addKeysToAgentLifespan') && overrides.addKeysToAgentLifespan !== null && overrides.addKeysToAgentLifespan !== undefined) {
                    args.push(String(overrides.addKeysToAgentLifespan));
                }
                const result = interpretAddKeysToAgent(args);
                if (result.error) overrideWarn(`${result.error}; ignored`);
                else {
                    addKeysToAgent = result.mode;
                    addKeysToAgentLifespan = result.lifespan;
                }
            } else {
                overrideWarn('invalid addKeysToAgent override; ignored');
            }
        } else if (hasOwn(overrides, 'addKeysToAgentLifespan')) {
            const rawLifespan = overrides.addKeysToAgentLifespan;
            if (rawLifespan === null || rawLifespan === undefined) addKeysToAgentLifespan = null;
            else {
                const parsed = parseSshTime(rawLifespan);
                if (parsed === null) overrideWarn(`invalid addKeysToAgentLifespan override "${truncateText(rawLifespan)}"; ignored`);
                else addKeysToAgentLifespan = parsed;
            }
        }
    }

    // ServerAliveInterval
    let serverAliveInterval = 0;
    {
        const occ = firstOcc('serveraliveinterval');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            if (value.trim().toLowerCase() === 'none') {
                serverAliveInterval = 0;
            } else {
                const parsed = parseSshTime(value);
                if (parsed === null) occWarn(occ)(`invalid ServerAliveInterval "${value}"; using 0`);
                else serverAliveInterval = parsed;
            }
        }
        if (hasOwn(overrides, 'serverAliveInterval')) {
            const ov = overrides.serverAliveInterval;
            if (ov === null || ov === undefined) serverAliveInterval = 0;
            else if (typeof ov === 'string' && ov.trim().toLowerCase() === 'none') serverAliveInterval = 0;
            else {
                const parsed = parseSshTime(ov);
                if (parsed === null) overrideWarn(`invalid serverAliveInterval override "${truncateText(ov)}"; ignored`);
                else serverAliveInterval = parsed;
            }
        }
    }

    // ServerAliveCountMax
    let serverAliveCountMax = 3;
    {
        const occ = firstOcc('serveralivecountmax');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            const parsed = parseNonNegativeInt(value);
            if (parsed === null) occWarn(occ)(`invalid ServerAliveCountMax "${value}"; using 3`);
            else serverAliveCountMax = parsed;
        }
        if (hasOwn(overrides, 'serverAliveCountMax')) {
            const ov = overrides.serverAliveCountMax;
            if (ov === null || ov === undefined) serverAliveCountMax = 3;
            else {
                const parsed = parseNonNegativeInt(ov);
                if (parsed === null) overrideWarn(`invalid serverAliveCountMax override "${truncateText(ov)}"; ignored`);
                else serverAliveCountMax = parsed;
            }
        }
    }

    // ConnectTimeout（none -> null）
    let connectTimeout = null;
    {
        const occ = firstOcc('connecttimeout');
        const value = occ ? occ.value : undefined;
        if (value !== undefined) {
            if (value.trim().toLowerCase() === 'none') {
                connectTimeout = null;
            } else {
                const parsed = parseSshTime(value);
                if (parsed === null) occWarn(occ)(`invalid ConnectTimeout "${value}"; using none`);
                else connectTimeout = parsed;
            }
        }
        if (hasOwn(overrides, 'connectTimeout')) {
            const ov = overrides.connectTimeout;
            if (ov === null || ov === undefined) connectTimeout = null;
            else if (typeof ov === 'string' && ov.trim().toLowerCase() === 'none') connectTimeout = null;
            else {
                const parsed = parseSshTime(ov);
                if (parsed === null) overrideWarn(`invalid connectTimeout override "${truncateText(ov)}"; ignored`);
                else connectTimeout = parsed;
            }
        }
    }

    // ForwardAgent（yes/no/true/false 或 agent socket 路径）
    let forwardAgent = false;
    let forwardAgentSocketPath = null;
    {
        const occ = firstOcc('forwardagent');
        if (occ) {
            const raw = occ.value;
            const parsedFlag = parseFlagToken(raw);
            if (parsedFlag !== null) {
                forwardAgent = parsedFlag;
            } else {
                // OpenSSH：不是 yes/no 时视为 agent socket 路径
                const expandedTilde = expandTilde(raw, homeDir);
                let pathValue = expandedTilde === null ? raw : expandedTilde;
                if (expandedTilde === null) occWarn(occ)(`unsupported ~user expansion in ForwardAgent "${raw}"; left as-is`);
                const expand = makeTokenExpander(tokenCtx, occWarn(occ));
                pathValue = expand(pathValue, 'ForwardAgent');
                if (pathValue) {
                    forwardAgent = true;
                    forwardAgentSocketPath = pathValue;
                } else {
                    occWarn(occ)('ForwardAgent path is empty; using no');
                }
            }
        }
        if (hasOwn(overrides, 'forwardAgent')) {
            const ov = overrides.forwardAgent;
            if (ov === null || ov === undefined) {
                forwardAgent = false;
                forwardAgentSocketPath = null;
            } else if (typeof ov === 'boolean') {
                forwardAgent = ov;
                forwardAgentSocketPath = null;
            } else if (typeof ov === 'string') {
                const parsedFlag = parseFlagToken(ov);
                if (parsedFlag !== null) {
                    forwardAgent = parsedFlag;
                    forwardAgentSocketPath = null;
                } else {
                    const expandedTilde = expandTilde(ov, homeDir);
                    const pathValue = makeTokenExpander(tokenCtx, overrideWarn)(expandedTilde === null ? ov : expandedTilde, 'ForwardAgent');
                    if (pathValue) {
                        forwardAgent = true;
                        forwardAgentSocketPath = pathValue;
                    } else {
                        overrideWarn('forwardAgent override path is empty; ignored');
                    }
                }
            } else {
                overrideWarn('invalid forwardAgent override; ignored');
            }
        }
    }

    // ~ 与 Token 展开（IdentityFile / CertificateFile / UserKnownHostsFile 等）
    const expandPathValue = (raw, optionName, warnFn) => {
        let value = raw;
        const tildeExpanded = expandTilde(value, homeDir);
        if (tildeExpanded === null) {
            warnFn(`unsupported ~user expansion in ${optionName} "${raw}"; left as-is`);
            value = raw;
        } else {
            value = tildeExpanded;
        }
        const expanded = makeTokenExpander(tokenCtx, warnFn)(value, optionName);
        if (!expanded) return '';
        // 本地路径（IdentityFile / UserKnownHostsFile / CertificateFile）统一为本机路径分隔符；
        // 相对路径保持相对（OpenSSH 相对当前工作目录，本模块不假设 cwd）。
        return path.isAbsolute(expanded) ? path.normalize(expanded) : expanded;
    };

    const dedupeStrings = (list) => {
        const seen = new Set();
        const out = [];
        for (const item of list) {
            if (seen.has(item)) continue;
            seen.add(item);
            out.push(item);
        }
        return out;
    };

    let identityFiles;
    {
        const configOccurrences = effective.get('identityfile') || [];
        const configRaw = [];
        for (const occ of configOccurrences) {
            const warnFn = occWarn(occ);
            for (const raw of occ.values) {
                if (raw === '') continue;
                if (raw.trim().toLowerCase() === 'none') continue;
                configRaw.push({ raw, warnFn, optionName: 'IdentityFile' });
            }
        }
        const expandItems = (items) => {
            const out = [];
            for (const item of items) {
                const expanded = expandPathValue(item.raw, item.optionName, item.warnFn);
                if (expanded) out.push(expanded);
            }
            return out;
        };
        identityFiles = expandItems(configRaw);
        if (hasOwn(overrides, 'identityFiles')) {
            const ovList = toRawStringList(overrides.identityFiles);
            const ovExpanded = expandItems(ovList.map((raw) => ({ raw, warnFn: overrideWarn, optionName: 'IdentityFile' })));
            const mode = overrides.identityFilesMode === undefined ? 'replace' : overrides.identityFilesMode;
            if (mode === 'prepend') identityFiles = [...ovExpanded, ...identityFiles];
            else if (mode === 'append') identityFiles = [...identityFiles, ...ovExpanded];
            else {
                if (mode !== 'replace') overrideWarn(`unknown identityFilesMode "${truncateText(mode)}"; using "replace"`);
                identityFiles = ovExpanded;
            }
        }
        identityFiles = dedupeStrings(identityFiles);
        if (identityFiles.length > MAX_IDENTITY_FILES) {
            warn(`IdentityFile list truncated to ${MAX_IDENTITY_FILES} entries`);
            identityFiles = identityFiles.slice(0, MAX_IDENTITY_FILES);
        }
    }

    let certificateFiles;
    {
        const occurrences = effective.get('certificatefile') || [];
        const items = [];
        for (const occ of occurrences) {
            for (const raw of occ.values) {
                if (!raw || raw.trim().toLowerCase() === 'none') continue;
                items.push({ raw, warnFn: occWarn(occ), optionName: 'CertificateFile' });
            }
        }
        if (hasOwn(overrides, 'certificateFiles')) {
            for (const raw of toRawStringList(overrides.certificateFiles)) {
                items.push({ raw, warnFn: overrideWarn, optionName: 'CertificateFile' });
            }
        }
        const expanded = [];
        for (const item of items) {
            const value = expandPathValue(item.raw, item.optionName, item.warnFn);
            if (value) expanded.push(value);
        }
        certificateFiles = dedupeStrings(expanded);
    }

    // UserKnownHostsFile
    let userKnownHostsFile;
    {
        let items = [];
        const occ = firstOcc('userknownhostsfile');
        if (occ) {
            for (const raw of occ.values) {
                if (!raw) continue;
                if (raw.trim().toLowerCase() === 'none') continue;
                items.push({ raw, warnFn: occWarn(occ), optionName: 'UserKnownHostsFile' });
            }
        }
        if (hasOwn(overrides, 'userKnownHostsFile')) {
            const ovList = toRawStringList(overrides.userKnownHostsFile);
            items = ovList
                .filter((raw) => raw.trim().toLowerCase() !== 'none')
                .map((raw) => ({ raw, warnFn: overrideWarn, optionName: 'UserKnownHostsFile' }));
        }
        userKnownHostsFile = [];
        for (const item of items) {
            const expanded = expandPathValue(item.raw, item.optionName, item.warnFn);
            if (expanded) userKnownHostsFile.push(expanded);
        }
    }

    // 转发列表（原样字符串；不展开 Token，与选项原值保持一致）
    const localForwards = (effective.get('localforward') || []).map((o) => o.value);
    const remoteForwards = (effective.get('remoteforward') || []).map((o) => o.value);
    const dynamicForwards = (effective.get('dynamicforward') || []).map((o) => o.value);

    // ---------- 10) 汇总 ----------
    const result = {
        alias,
        host,
        hostName: hostCase,
        port,
        user,
        identityFiles,
        certificateFiles,
        proxyJump,
        proxyHops,
        proxyCommand,
        forwardAgent,
        forwardAgentSocketPath,
        forwardX11,
        strictHostKeyChecking,
        userKnownHostsFile,
        serverAliveInterval,
        serverAliveCountMax,
        connectTimeout,
        identitiesOnly,
        hostKeyAlias,
        addKeysToAgent,
        addKeysToAgentLifespan,
        requestTTY,
        localForwards,
        remoteForwards,
        dynamicForwards,
        matchedHosts,
        matchedBlocks,
        matchedGlobals: Array.isArray(parsed.globals) ? parsed.globals.length > 0 : false,
        options,
        unknownOptions,
        warnings,
    };
    return result;
}
