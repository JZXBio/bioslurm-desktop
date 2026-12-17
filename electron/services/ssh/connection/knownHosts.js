// electron/services/ssh/connection/knownHosts.js
//
// OpenSSH `known_hosts` parsing, matching, verification and writing for the
// BioSlurm SSH connection layer (1.2.0).
//
// Pure Node.js: only `node:crypto`, `node:fs`, `node:net`, `node:os` and
// `node:path` are imported. No ssh2, no Electron, no external dependencies,
// and the OpenSSH binary is never executed. The module is designed to back an ssh2
// `hostVerifier`:
//
//     const store = await KnownHostsStore.load(knownHostsPath);
//     const result = await store.verify(host, port, keyBuffer, { policy });
//     if (!result.accepted) throw new Error(result.message);
//
// `keyBuffer` is the raw server host key blob that ssh2 passes to
// `hostVerifier(key, verify)` (its first SSH wire field is the key algorithm
// name). Do NOT set ssh2's `hostHash` option for this integration: ssh2 would
// then hand the verifier a hex digest instead of the raw key blob.
//
// ---------------------------------------------------------------------------
// Behaviour summary
// ---------------------------------------------------------------------------
//
// Host/port normalisation (matches OpenSSH's put_host_port()):
//   * default port 22  -> stored/matched as the bare host: `example.com`
//   * other ports      -> stored/matched as `[host]:port`: `[example.com]:2222`
//   * IPv6             -> `2001:db8::1` (port 22), `[2001:db8::1]:2222`
//   * hostnames are lower-cased for matching (hashed entries hash the
//     lower-cased host, exactly like OpenSSH).
//
// Matching semantics:
//   * plain patterns: comma separated, `*` / `?` wildcards, `!` negation (any
//     matching negated pattern vetoes the line), case-insensitive.
//   * hashed patterns: `|1|salt|hash` (HMAC-SHA1 over the lower-cased host
//     name; the salt is always 20 bytes, the digest 20 bytes).
//   * `@cert-authority` lines are parsed and exposed (`store.certAuthorities`)
//     but are never used as direct host keys (no certificate verification).
//   * `@revoked` lines are key-specific: presenting the revoked key for a
//     matching host is rejected with status `revoked`, regardless of policy
//     (except `off`). A revoked line for a *different* key does not block a
//     valid key for the same host.
//   * For non-default ports the primary lookup is the `[host]:port` entry.
//     When no `[host]:port` normal entry exists, a bare-host entry may still
//     vouch for the host (OpenSSH's "checking without port identifier"
//     fallback). A bare entry with a different key is treated as `new`, not
//     `mismatch`, which is what OpenSSH does. Set `bareHostFallback: false` (in
//     the constructor or per verify call) for strict port isolation.
//   * Bare-host `@revoked` entries are ALSO checked for non-default ports
//     (matching OpenSSH, which loads port-less revoked entries for every
//     port). This safety check is independent of `bareHostFallback`.
//
// Policy semantics (verify):
//   * `off`          - do not read the file, do not validate the key; always
//                      accept. Result is `{ status: 'match', accepted: true,
//                      skipped: true }` (status is kept inside the documented
//                      `match|new|mismatch|revoked` union; check `skipped` /
//                      `policy` if you need to know verification was bypassed).
//   * `accept-new`   - known key -> accept; unknown key -> append it to the
//                      file atomically, then accept (`status: 'new'`); known
//                      key mismatch or `@revoked` -> reject. If the append
//                      fails, verify throws instead of silently accepting an
//                      unpinned key. `auto` is accepted as an alias of
//                      `accept-new`.
//   * `strict`       - known key -> accept; unknown key -> reject (`new`);
//                      mismatch / revoked -> reject.
//   * default when `policy` is omitted: `strict`.
//
// Key comparison is **by SSH public key blob**, not by the textual key type:
// base64 is decoded and the raw blob bytes are compared after normalising
// `rsa-sha2-256` / `rsa-sha2-512` blobs to `ssh-rsa`. This makes
// `ssh-rsa`, `rsa-sha2-256` and `rsa-sha2-512` lines for the same RSA key
// interchangeable, and is what ssh2's host key blob needs. Common types
// (`ssh-rsa`, `rsa-sha2-*`, `ecdsa-sha2-*`, `ssh-ed25519`, `sk-*`, legacy
// `ssh-dss`, certificate key types, ...) are accepted as long as the blob is a
// well-formed SSH public key blob; unknown/new key types work too.
//
// File writing (add / accept-new):
//   * creates missing parent directories (`~/.ssh` style) with mode 0700;
//   * preserves every existing line/comment verbatim (only appends), and
//     keeps the file's CRLF/LF style;
//   * writes through a sibling temp file + rename, mode 0600 (chmod failures,
//     e.g. on Windows, are ignored);
//   * refuses exact duplicates (same host/port and key) instead of appending
//     them twice;
//   * serialises writes made through the same store instance. Concurrent
//     writers in *other* processes are handled by last-writer-wins atomic
//     replacement, not by locking.
//
// Out of scope / limitations (see the hand-off report for details):
//   * no host certificate validation (`@cert-authority` is recognised only);
//   * no DNS resolution or IP-address cross-check (`CheckHostIP`); only the
//     hostname/IP literal passed to verify() is matched;
//   * no HostKeyAlias, no `KnownHostsCommand`, no RevokedHostKeys files, no
//     `UpdateHostKeys`;
//   * no IPv6 address canonicalisation (textual match) and no IDNA/punycode
//     conversion;
//   * a store is a snapshot: it is not reloaded automatically when another
//     process edits the file (call `reload()` or load a fresh store);
//   * malformed lines are skipped (available as `store.parseErrors` / the
//     non-enumerable `errors` property of parseKnownHosts()'s result);
//   * error messages intentionally contain host/file information but never
//     key material.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_SSH_PORT = 22;
const DEFAULT_POLICY = 'strict';
const DEFAULT_BARE_HOST_FALLBACK = true; // OpenSSH-compatible fallback; see header.

const KNOWN_HOSTS_POLICIES = Object.freeze(['off', 'accept-new', 'strict']);
const KNOWN_HOSTS_POLICY_ALIASES = Object.freeze({ auto: 'accept-new' });

const HASH_ALGORITHM_ID = '1'; // OpenSSH HASH_MAGIC "|1|" = HMAC-SHA1.
const HASH_SALT_BYTES = 20;
const HASH_DIGEST_BYTES = 20;

const MAX_KEY_TYPE_LENGTH = 256;
const FILE_MODE = 0o600;
const DIR_MODE = 0o700;

// Informational only: the parser accepts any well-formed SSH public key blob,
// not just this list. Kept exported for UI/tests that want to advertise the
// common types.
const COMMON_HOST_KEY_TYPES = Object.freeze([
    'ssh-rsa',
    'rsa-sha2-256',
    'rsa-sha2-512',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'ssh-ed25519',
    'sk-ecdsa-sha2-nistp256@openssh.com',
    'sk-ssh-ed25519@openssh.com',
    'ssh-dss',
]);

// RSA signature algorithm names that may appear in place of `ssh-rsa` for the
// same public key blob (RFC 8332). They are normalised to `ssh-rsa` before
// comparison so that known_hosts entries written either way match.
const RSA_KEY_ALGORITHMS = new Set(['ssh-rsa', 'rsa-sha2-256', 'rsa-sha2-512']);

// ---------------------------------------------------------------------------
// Small generic helpers
// ---------------------------------------------------------------------------

function isNonEmptyString(value) {
    return typeof value === 'string' && value.length > 0;
}

function toBuffer(value) {
    if (Buffer.isBuffer(value)) return value;
    if (value instanceof Uint8Array) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    return null;
}

function formatEntryLocation(entry, fallbackFilePath) {
    const file = entry && entry.filePath ? entry.filePath : fallbackFilePath;
    if (!file) {
        return entry && entry.lineNumber != null ? `内存条目（第 ${entry.lineNumber} 行）` : '内存条目';
    }
    const line = entry && entry.lineNumber != null ? `:${entry.lineNumber}` : '';
    return `文件 ${file}${line}`;
}

function describeTargetForError(context) {
    const target = context && (context.label || context.hostKey);
    const hostPart = target ? `主机 ${target}` : '未知主机';
    const filePart = context && context.filePath ? `，文件 ${context.filePath}` : '';
    return `${hostPart}${filePart}`;
}

/**
 * Human-readable target for messages: always includes host and port, e.g.
 * `example.com:22`, `[2001:db8::1]:22`, `[example.com]:2222`. The canonical
 * known_hosts name (`hostKey`) intentionally stays bare for port 22; messages
 * should still tell the user which port was checked.
 *
 * @param {{ host: string, port: number, hostKey: string }} target
 * @returns {string}
 */
function formatTargetLabel(target) {
    if (target.port !== DEFAULT_SSH_PORT) return target.hostKey;
    return target.host.includes(':') ? `[${target.host}]:${target.port}` : `${target.host}:${target.port}`;
}

// ---------------------------------------------------------------------------
// Base64 / SSH wire format helpers
// ---------------------------------------------------------------------------

/**
 * Strict-ish base64 decoder: accepts standard base64 with or without `=`
 * padding (OpenSSH's b64_pton is lenient), rejects anything else and rejects
 * non-canonical encodings.
 *
 * @param {string} text
 * @returns {Buffer|null}
 */
function decodeBase64Strict(text) {
    if (typeof text !== 'string' || text.length === 0) return null;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
    const unpadded = text.replace(/=+$/, '');
    if (unpadded.length === 0 || unpadded.length % 4 === 1) return null;
    const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
    let buffer;
    try {
        buffer = Buffer.from(padded, 'base64');
    } catch (_) {
        return null;
    }
    if (buffer.length === 0) return null;
    if (buffer.toString('base64').replace(/=+$/, '') !== unpadded) return null;
    return buffer;
}

/**
 * Encode a string as an SSH `string` (uint32 big-endian length + bytes).
 *
 * @param {string} value
 * @returns {Buffer}
 */
function encodeSshString(value) {
    const data = Buffer.from(String(value), 'utf8');
    const length = Buffer.allocUnsafe(4);
    length.writeUInt32BE(data.length, 0);
    return Buffer.concat([length, data]);
}

/**
 * Parse the algorithm name and remaining body of an SSH public key blob.
 * Returns null when the buffer does not start with a plausible printable
 * algorithm name + at least one byte of key material.
 *
 * @param {Buffer} buffer
 * @returns {{ type: string, body: Buffer, blob: Buffer }|null}
 */
function parsePublicKeyBlob(buffer) {
    if (!Buffer.isBuffer(buffer) || buffer.length < 6) return null;
    const typeLength = buffer.readUInt32BE(0);
    if (typeLength < 1 || typeLength > MAX_KEY_TYPE_LENGTH) return null;
    // Require at least one byte of key body after the algorithm name.
    if (4 + typeLength >= buffer.length) return null;
    const typeBuffer = buffer.subarray(4, 4 + typeLength);
    for (const byte of typeBuffer) {
        if (byte < 0x21 || byte > 0x7e) return null;
    }
    return {
        type: typeBuffer.toString('latin1'),
        body: buffer.subarray(4 + typeLength),
        blob: buffer,
    };
}

/**
 * Normalise a public key blob for comparison. RSA SHA-2 algorithm names are
 * mapped back to `ssh-rsa`; every other type is returned unchanged. Unknown
 * or malformed blobs are returned unchanged (callers validate where needed).
 *
 * @param {Buffer} blob
 * @returns {Buffer}
 */
function normalizePublicKeyBlob(blob) {
    const info = parsePublicKeyBlob(blob);
    if (!info) return blob;
    if (RSA_KEY_ALGORITHMS.has(info.type) && info.type !== 'ssh-rsa') {
        return Buffer.concat([encodeSshString('ssh-rsa'), info.body]);
    }
    return blob;
}

/**
 * Validate a raw host key blob supplied by the caller (ssh2 hostVerifier) and
 * derive the pieces needed for matching and writing. Error messages never
 * include key bytes.
 *
 * @param {Buffer|Uint8Array} keyBuffer
 * @param {{ label?: string, hostKey?: string, filePath?: string|null }} context
 * @returns {{ keyBuffer: Buffer, normalizedKey: Buffer, keyType: string, keyBase64: string }}
 */
function validateKeyMaterial(keyBuffer, context) {
    const label = describeTargetForError(context);
    const buffer = toBuffer(keyBuffer);
    if (!buffer || buffer.length === 0) {
        throw new Error(`host key 数据无效（${label}）：需要非空的 Buffer`);
    }
    const info = parsePublicKeyBlob(buffer);
    if (!info) {
        throw new Error(`host key 数据无效（${label}）：不是有效的 SSH 公钥 blob`);
    }
    const normalizedKey = normalizePublicKeyBlob(buffer);
    const normalizedInfo = parsePublicKeyBlob(normalizedKey) || info;
    return {
        keyBuffer: buffer,
        normalizedKey,
        keyType: normalizedInfo.type,
        keyBase64: normalizedKey.toString('base64'),
    };
}

/**
 * Key equality used across verify/add. Entries carry a pre-normalised blob;
 * external entry objects (constructor `entries` option) are supported by
 * normalising their blob lazily.
 *
 * @param {object} entry
 * @param {Buffer} normalizedKey
 * @returns {boolean}
 */
function entryKeyEquals(entry, normalizedKey) {
    let entryKey = null;
    if (entry && Buffer.isBuffer(entry.keyBlobNormalized)) entryKey = entry.keyBlobNormalized;
    else if (entry && Buffer.isBuffer(entry.keyBlob)) entryKey = normalizePublicKeyBlob(entry.keyBlob);
    if (!entryKey || !Buffer.isBuffer(normalizedKey)) return false;
    return entryKey.length === normalizedKey.length && entryKey.equals(normalizedKey);
}

// ---------------------------------------------------------------------------
// Host / port normalisation and hashing
// ---------------------------------------------------------------------------

/**
 * Normalise a target host: trim, accept one pair of surrounding IPv6 brackets,
 * lower-case. Ports are passed separately (never as `host:port`).
 *
 * @param {string} host
 * @returns {string}
 */
function normalizeHost(host) {
    if (typeof host !== 'string') {
        const received = host === null ? 'null' : typeof host;
        throw new Error(`主机名无效（收到 ${received}）；需要字符串主机名或 IP 地址`);
    }
    let value = host.trim();
    if (!value) throw new Error('主机名不能为空');
    if (value.startsWith('[') && value.endsWith(']')) {
        value = value.slice(1, -1).trim();
        if (!value) throw new Error(`主机名无效："${host}"`);
    }
    if (/[\s\x00-\x1f\x7f]/.test(value)) {
        throw new Error(`主机名无效："${host}"（包含空白或控制字符）`);
    }
    if (value.includes('[') || value.includes(']')) {
        throw new Error(`主机名无效："${host}"（host 与 port 需分开传入，IPv6 可带一对方括号）`);
    }
    if (value.includes(':')) {
        // Colons are only valid in an IPv6 literal. Reject `host:port` inputs
        // with a clear message instead of silently creating a bogus entry.
        const address = value.includes('%') ? value.slice(0, value.indexOf('%')) : value;
        if (net.isIP(address) !== 6) {
            throw new Error(`主机名无效："${host}"（host 与 port 需分开传入；IPv6 地址可带方括号）`);
        }
    }
    return value.toLowerCase();
}

/**
 * Normalise a target port. Undefined / null / empty means 22; 0 is treated as
 * "default port" like OpenSSH's `port == 0` checks. Valid range is 1..65535.
 *
 * @param {number|string|undefined|null} port
 * @param {string} [hostLabel]
 * @returns {number}
 */
function normalizePort(port, hostLabel = '') {
    if (port === undefined || port === null || port === '') return DEFAULT_SSH_PORT;
    const numeric = typeof port === 'number' ? port : Number(String(port).trim());
    const suffix = hostLabel ? `（主机 ${hostLabel}）` : '';
    if (!Number.isInteger(numeric) || numeric < 0 || numeric > 65535) {
        throw new Error(`端口无效：${String(port)}${suffix}（应为 1-65535，0 视同默认 22）`);
    }
    return numeric === 0 ? DEFAULT_SSH_PORT : numeric;
}

/**
 * Return the canonical known_hosts hostname for a target.
 *   port 22      -> `host`
 *   other ports  -> `[host]:port`
 * Lower-cased; IPv6 is bare for port 22 and bracketed for other ports.
 *
 * @param {string} host
 * @param {number|string} [port]
 * @returns {string}
 */
export function formatKnownHostsHost(host, port = DEFAULT_SSH_PORT) {
    const normalizedHost = normalizeHost(host);
    const normalizedPort = normalizePort(port, normalizedHost);
    return normalizedPort === DEFAULT_SSH_PORT
        ? normalizedHost
        : `[${normalizedHost}]:${normalizedPort}`;
}

/**
 * @param {string} host
 * @param {number|string|undefined|null} port
 * @returns {{ host: string, port: number, hostKey: string, names: string[] }}
 */
function normalizeTarget(host, port) {
    const normalizedHost = normalizeHost(host);
    const normalizedPort = normalizePort(port, normalizedHost);
    const hostKey = normalizedPort === DEFAULT_SSH_PORT
        ? normalizedHost
        : `[${normalizedHost}]:${normalizedPort}`;
    // `names[0]` is the primary lookup name. For non-default ports the bare
    // hostname is the secondary name used for @revoked checks and the
    // OpenSSH-compatible bare-host fallback.
    const names = normalizedPort === DEFAULT_SSH_PORT ? [normalizedHost] : [hostKey, normalizedHost];
    return { host: normalizedHost, port: normalizedPort, hostKey, names };
}

/**
 * Build an OpenSSH hashed hostname (`|1|base64(salt)|base64(HMAC-SHA1)`) for
 * the target's canonical known_hosts name. Random 20-byte salt, like OpenSSH.
 *
 * @param {string} host
 * @param {number|string} [port]
 * @returns {string}
 */
export function hashHostName(host, port = DEFAULT_SSH_PORT) {
    const target = normalizeTarget(host, port);
    return createHashedHostField(target.hostKey);
}

/**
 * @param {string} lowerHostKey already normalised canonical host name
 * @returns {string}
 */
function createHashedHostField(lowerHostKey) {
    const salt = crypto.randomBytes(HASH_SALT_BYTES);
    const digest = crypto.createHmac('sha1', salt).update(lowerHostKey, 'utf8').digest();
    return `|${HASH_ALGORITHM_ID}|${salt.toString('base64')}|${digest.toString('base64')}`;
}

// ---------------------------------------------------------------------------
// Pattern matching
// ---------------------------------------------------------------------------

/**
 * Glob matcher for OpenSSH hostname patterns: `*` matches any sequence
 * (including empty), `?` matches exactly one character, every other character
 * (including `.`, `[`, `]`, `:`, `/`) is literal. OpenSSH does not implement
 * bracket classes; neither do we. Iterative two-pointer algorithm, so there is
 * no regex backtracking risk. Both arguments are expected to be lower-cased by
 * the caller.
 *
 * @param {string} text
 * @param {string} pattern
 * @returns {boolean}
 */
function globMatch(text, pattern) {
    let ti = 0;
    let pi = 0;
    let starIndex = -1;
    let starMatch = 0;
    while (ti < text.length) {
        if (pi < pattern.length && (pattern[pi] === '?' || pattern[pi] === text[ti])) {
            ti += 1;
            pi += 1;
        } else if (pi < pattern.length && pattern[pi] === '*') {
            starIndex = pi;
            starMatch = ti;
            pi += 1;
        } else if (starIndex !== -1) {
            pi = starIndex + 1;
            starMatch += 1;
            ti = starMatch;
        } else {
            return false;
        }
    }
    while (pi < pattern.length && pattern[pi] === '*') pi += 1;
    return pi === pattern.length;
}

/**
 * Match one entry's plain (non-hashed) hostname patterns against a
 * lower-cased canonical name. Mirrors OpenSSH's match_hostname():
 * comma-separated patterns, optional leading `!` negation, any matching
 * negated subpattern vetoes the whole entry.
 *
 * @param {object} entry
 * @param {string} lowerName
 * @returns {boolean}
 */
function matchPlainPatterns(entry, lowerName) {
    const patterns = Array.isArray(entry.patterns) ? entry.patterns : [];
    let positive = false;
    for (const rawPattern of patterns) {
        if (!isNonEmptyString(rawPattern)) continue;
        let pattern = rawPattern;
        let negated = false;
        if (pattern.startsWith('!')) {
            negated = true;
            pattern = pattern.slice(1);
        }
        if (!pattern) continue;
        if (globMatch(lowerName, pattern.toLowerCase())) {
            if (negated) return false;
            positive = true;
        }
    }
    return positive;
}

/**
 * Match a hashed hostname entry (`|1|salt|hash`) against a lower-cased name by
 * recomputing HMAC-SHA1 with the entry's salt.
 *
 * @param {object} entry
 * @param {string} lowerName
 * @returns {boolean}
 */
function matchHashedPattern(entry, lowerName) {
    const hash = entry.hash;
    if (!hash || hash.algorithm !== 'sha1' || !Buffer.isBuffer(hash.salt) || !Buffer.isBuffer(hash.digest)) {
        return false;
    }
    const digest = crypto.createHmac('sha1', hash.salt).update(lowerName, 'utf8').digest();
    if (digest.length !== hash.digest.length) return false;
    return crypto.timingSafeEqual(digest, hash.digest);
}

/**
 * @param {object} entry
 * @param {string} lowerName
 * @returns {boolean}
 */
function entryMatchesName(entry, lowerName) {
    if (!entry || typeof lowerName !== 'string') return false;
    if (entry.hashed) return matchHashedPattern(entry, lowerName);
    return matchPlainPatterns(entry, lowerName);
}

/**
 * @param {object} entry
 * @param {string[]} names
 * @returns {boolean}
 */
function entryMatchesAnyName(entry, names) {
    for (const name of names) {
        if (entryMatchesName(entry, name)) return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------

/**
 * @param {string} token
 * @returns {boolean}
 */
function isValidKeyTypeName(token) {
    return typeof token === 'string'
        && token.length > 0
        && token.length <= MAX_KEY_TYPE_LENGTH
        && /^[\x21-\x7e]+$/.test(token);
}

/**
 * Parse a `|1|salt|hash` hostname field. Returns `{ hash }` or `{ error }`.
 *
 * @param {string} hostField
 * @returns {{ hash?: { algorithm: 'sha1', salt: Buffer, digest: Buffer }, error?: { code: string, message: string } }}
 */
function parseHashedHostField(hostField) {
    if (!hostField.startsWith('|')) return {};
    const parts = hostField.split('|');
    // "|1|salt|hash".split('|') -> ['', '1', 'salt', 'hash']
    if (parts.length !== 4 || parts[0] !== '') {
        return { error: { code: 'INVALID_HOST_HASH', message: 'hashed hostname 格式无效（应为 |1|salt|hash）' } };
    }
    if (parts[1] !== HASH_ALGORITHM_ID) {
        return { error: { code: 'UNSUPPORTED_HOST_HASH', message: '不支持的 hashed hostname 算法（仅支持 |1| HMAC-SHA1）' } };
    }
    const salt = decodeBase64Strict(parts[2]);
    const digest = decodeBase64Strict(parts[3]);
    if (!salt || salt.length !== HASH_SALT_BYTES || !digest || digest.length !== HASH_DIGEST_BYTES) {
        return { error: { code: 'INVALID_HOST_HASH', message: 'hashed hostname 的 salt 或摘要无效（需为 20 字节 base64）' } };
    }
    return { hash: { algorithm: 'sha1', salt, digest } };
}

/**
 * Parse known_hosts text and collect malformed-line diagnostics.
 *
 * Returns `{ entries, errors }`. Each entry:
 *   {
 *     index, lineNumber, filePath, raw,
 *     marker: null | 'cert-authority' | 'revoked',
 *     revoked, certAuthority,
 *     hostnames,              // raw hostname field, e.g. "a.com,!bad.com" or "|1|..."
 *     patterns,               // comma-separated raw patterns (hashed: [raw hash])
 *     hashed,                 // true for "|1|salt|hash"
 *     hash,                   // { algorithm: 'sha1', salt: Buffer, digest: Buffer } | null
 *     keyType,                // textual key type from the line
 *     blobType,               // algorithm name embedded in the key blob
 *     keyBase64,              // base64 text from the line
 *     keyBlob,                // Buffer
 *     keyBlobNormalized,      // Buffer, RSA SHA-2 names normalised to ssh-rsa
 *     comment,
 *   }
 * Malformed lines are skipped; `errors` items contain `{ code, message,
 * lineNumber, filePath }` and never contain key material.
 *
 * @param {string|Buffer} text
 * @param {{ filePath?: string|null }} [options]
 * @returns {{ entries: object[], errors: object[] }}
 */
export function parseKnownHostsDetailed(text, options = {}) {
    const filePath = options && options.filePath ? String(options.filePath) : null;
    let source;
    if (typeof text === 'string') source = text;
    else if (Buffer.isBuffer(text)) source = text.toString('utf8');
    else throw new TypeError('parseKnownHosts 需要 known_hosts 文本（string 或 Buffer）');
    if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);

    const entries = [];
    const errors = [];
    const lines = source.split('\n');

    for (let i = 0; i < lines.length; i += 1) {
        const rawLine = lines[i].replace(/\r$/, '');
        const lineNumber = i + 1;
        const location = `${filePath ?? '<text>'}:${lineNumber}`;

        const fail = (code, message) => {
            errors.push({
                code,
                message: `known_hosts 解析错误（${location}）：${message}`,
                lineNumber,
                filePath,
            });
        };

        let rest = rawLine.replace(/^[ \t]+/, '');
        if (!rest || rest.startsWith('#')) continue;

        // Optional single marker: @cert-authority or @revoked.
        let marker = null;
        if (rest.startsWith('@')) {
            const markerMatch = rest.match(/^@([^ \t]+)[ \t]+(.*)$/);
            if (!markerMatch) {
                fail('INVALID_MARKER', '@ 标记后缺少内容');
                continue;
            }
            const markerName = markerMatch[1];
            if (markerName === 'cert-authority') marker = 'cert-authority';
            else if (markerName === 'revoked') marker = 'revoked';
            else {
                fail('INVALID_MARKER', `无法识别的 @ 标记 "@${markerName}"（仅支持 @cert-authority 与 @revoked）`);
                continue;
            }
            rest = markerMatch[2].replace(/^[ \t]+/, '');
            if (rest.startsWith('@')) {
                fail('INVALID_MARKER', '一行只允许一个 @ 标记');
                continue;
            }
        }

        // Hostname field, then key type + base64 blob + optional comment.
        const hostFieldEnd = rest.search(/[ \t]/);
        if (hostFieldEnd === -1) {
            fail('TRUNCATED', '缺少密钥字段');
            continue;
        }
        const hostField = rest.slice(0, hostFieldEnd);
        rest = rest.slice(hostFieldEnd).replace(/^[ \t]+/, '');
        if (!rest) {
            fail('TRUNCATED', '缺少密钥字段');
            continue;
        }
        const keyMatch = rest.match(/^([^ \t]+)[ \t]+([^ \t]+)(?:[ \t]+(.*))?$/);
        if (!keyMatch) {
            fail('TRUNCATED', '密钥字段不完整（需要 keytype 与 base64 key blob）');
            continue;
        }
        const keyType = keyMatch[1];
        const keyBase64 = keyMatch[2];
        const comment = (keyMatch[3] ?? '').replace(/[ \t]+$/, '');
        if (!isValidKeyTypeName(keyType)) {
            fail('INVALID_KEY_TYPE', 'key type 无效');
            continue;
        }

        let patterns;
        let hashed = false;
        let hash = null;
        if (hostField.startsWith('|')) {
            const parsedHash = parseHashedHostField(hostField);
            if (parsedHash.error) {
                fail(parsedHash.error.code, parsedHash.error.message);
                continue;
            }
            hashed = true;
            hash = parsedHash.hash;
            patterns = [hostField];
        } else {
            if (/[\x00-\x1f\x7f]/.test(hostField)) {
                fail('INVALID_HOST', 'hostname 字段包含非法控制字符');
                continue;
            }
            patterns = hostField.split(',').filter((pattern) => pattern.length > 0);
            if (patterns.length === 0) {
                fail('INVALID_HOST', 'hostname 字段为空');
                continue;
            }
        }

        const keyBlob = decodeBase64Strict(keyBase64);
        if (!keyBlob) {
            fail('INVALID_KEY_BASE64', '密钥 base64 数据无效');
            continue;
        }
        const blobInfo = parsePublicKeyBlob(keyBlob);
        if (!blobInfo) {
            fail('INVALID_KEY_BLOB', '密钥 blob 不是有效的 SSH 公钥格式');
            continue;
        }

        entries.push({
            index: entries.length,
            lineNumber,
            filePath,
            raw: rawLine,
            marker,
            revoked: marker === 'revoked',
            certAuthority: marker === 'cert-authority',
            hostnames: hostField,
            patterns,
            hashed,
            hash,
            keyType,
            blobType: blobInfo.type,
            keyBase64,
            keyBlob,
            keyBlobNormalized: normalizePublicKeyBlob(keyBlob),
            comment,
        });
    }

    return { entries, errors };
}

/**
 * Parse known_hosts text into an array of entry objects. Malformed lines are
 * skipped; the diagnostics are available on the non-enumerable `.errors`
 * property of the returned array (or use parseKnownHostsDetailed()).
 *
 * @param {string|Buffer} text
 * @param {{ filePath?: string|null }} [options]
 * @returns {object[]}
 */
export function parseKnownHosts(text, options = {}) {
    const { entries, errors } = parseKnownHostsDetailed(text, options);
    Object.defineProperty(entries, 'errors', {
        value: errors,
        enumerable: false,
        writable: false,
        configurable: false,
    });
    return entries;
}

// ---------------------------------------------------------------------------
// Policies
// ---------------------------------------------------------------------------

/**
 * Normalise a policy string: `off`, `accept-new`, `strict`; `auto` is an alias
 * of `accept-new`. Undefined/empty defaults to `strict`.
 *
 * @param {string} [policy]
 * @param {string} [hostKey] included in the error message when provided
 * @returns {'off'|'accept-new'|'strict'}
 */
function normalizePolicy(policy, hostKey) {
    let value = policy;
    if (value === undefined || value === null || value === '') value = DEFAULT_POLICY;
    const suffix = hostKey ? `（主机 ${hostKey}）` : '';
    if (typeof value !== 'string') {
        throw new Error(`不支持的 known_hosts 策略 "${String(value)}"${suffix}；支持 off / accept-new / strict（auto 等同 accept-new）`);
    }
    const key = value.trim().toLowerCase();
    const mapped = KNOWN_HOSTS_POLICY_ALIASES[key] ?? key;
    if (!KNOWN_HOSTS_POLICIES.includes(mapped)) {
        throw new Error(`不支持的 known_hosts 策略 "${value}"${suffix}；支持 off / accept-new / strict（auto 等同 accept-new）`);
    }
    return mapped;
}

/**
 * Public policy normaliser. Throws on unknown values.
 *
 * @param {string} [policy]
 * @returns {'off'|'accept-new'|'strict'}
 */
export function normalizeKnownHostsPolicy(policy) {
    return normalizePolicy(policy, undefined);
}

// ---------------------------------------------------------------------------
// File helpers
// ---------------------------------------------------------------------------

/**
 * @returns {string} `~/.ssh/known_hosts` (cross-platform, via os.homedir()).
 */
export function getDefaultKnownHostsPath() {
    return path.join(os.homedir(), '.ssh', 'known_hosts');
}

/**
 * Resolve a user-supplied known_hosts path. Supports `~` / `~/...` / `~\...`
 * (expanded via os.homedir()) and relative paths (resolved against cwd).
 *
 * @param {string} filePath
 * @returns {string}
 */
function resolveKnownHostsFilePath(filePath) {
    let value = String(filePath);
    if (value === '~') return os.homedir();
    if (value.startsWith('~/') || value.startsWith('~\\')) {
        value = path.join(os.homedir(), value.slice(2));
    }
    return path.resolve(value);
}

/**
 * Rename with a small retry on Windows, where an antivirus/indexer or another
 * process can transiently hold the destination open.
 *
 * @param {string} from
 * @param {string} to
 * @returns {Promise<void>}
 */
async function renameWithRetry(from, to) {
    const maxAttempts = process.platform === 'win32' ? 3 : 1;
    let lastError = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        try {
            await fs.rename(from, to);
            return;
        } catch (error) {
            lastError = error;
            const code = error && error.code;
            const retryable = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
            if (attempt < maxAttempts && retryable) {
                await new Promise((resolve) => setTimeout(resolve, 40 * attempt));
                continue;
            }
            throw error;
        }
    }
    throw lastError;
}

/**
 * Atomically write `content` to `target`: write a sibling temp file (0600),
 * fsync, rename over the target, best-effort chmod 0600. Creates missing
 * parent directories (0700). Permission failures are ignored where the
 * platform does not support them (Windows).
 *
 * @param {string} target
 * @param {string} content
 * @returns {Promise<void>}
 */
async function writeFileAtomic(target, content) {
    const directory = path.dirname(target);
    try {
        await fs.mkdir(directory, { recursive: true, mode: DIR_MODE });
    } catch (error) {
        throw new Error(`无法创建 known_hosts 目录 "${directory}"：${error?.message ?? error}`, { cause: error });
    }

    const tempPath = path.join(
        directory,
        `.${path.basename(target)}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString('hex')}.tmp`,
    );
    let handle = null;
    let tempCreated = false;
    try {
        handle = await fs.open(tempPath, 'wx', FILE_MODE);
        tempCreated = true;
        await handle.writeFile(content, 'utf8');
        try {
            await handle.sync();
        } catch (_) {
            // Best effort; not all filesystems support fsync on files.
        }
        await handle.close();
        handle = null;
        try {
            await fs.chmod(tempPath, FILE_MODE);
        } catch (_) {
            // Windows / unsupported filesystem: ignore.
        }
        await renameWithRetry(tempPath, target);
        tempCreated = false;
        try {
            await fs.chmod(target, FILE_MODE);
        } catch (_) {
            // Windows / unsupported filesystem: ignore.
        }
        if (process.platform !== 'win32') {
            // Best-effort directory fsync so the rename survives a crash.
            try {
                const directoryHandle = await fs.open(directory, 'r');
                try {
                    await directoryHandle.sync();
                } finally {
                    await directoryHandle.close();
                }
            } catch (_) {
                // Ignore.
            }
        }
    } catch (error) {
        if (handle) {
            try {
                await handle.close();
            } catch (_) {
                // Ignore.
            }
        }
        if (tempCreated) {
            try {
                await fs.unlink(tempPath);
            } catch (_) {
                // Ignore.
            }
        }
        throw error;
    }
}

/**
 * Find an existing normal entry for the canonical target with the same key.
 * Used to keep add() idempotent.
 *
 * @param {object[]} entries
 * @param {{ host: string, port: number, hostKey: string }} target
 * @param {Buffer} normalizedKey
 * @returns {object|null}
 */
function findExistingEntry(entries, target, normalizedKey) {
    for (const entry of entries) {
        if (!entry || entry.marker !== null) continue;
        if (!entryMatchesName(entry, target.hostKey)) continue;
        if (entryKeyEquals(entry, normalizedKey)) return entry;
    }
    return null;
}

/**
 * Parse a generated known_hosts line and override its location metadata.
 *
 * @param {string} line
 * @param {{ lineNumber: number, filePath: string|null, index: number }} location
 * @returns {object}
 */
function parseSyntheticEntry(line, location) {
    const { entries, errors } = parseKnownHostsDetailed(line, { filePath: location.filePath });
    const entry = entries[0];
    if (!entry) {
        throw new Error(`内部错误：生成的 known_hosts 条目无法解析（${errors[0]?.message ?? '未知原因'}）`);
    }
    entry.lineNumber = location.lineNumber;
    entry.filePath = location.filePath;
    entry.index = location.index;
    return entry;
}

/**
 * Add context (host, file) to an error while preserving the original cause and
 * code. If the message already mentions the host, it is returned unchanged.
 *
 * @param {unknown} error
 * @param {{ hostKey: string }} target
 * @param {string|null} filePath
 * @returns {Error}
 */
function contextualizeError(error, target, filePath) {
    const message = error && typeof error.message === 'string' ? error.message : String(error);
    if (message.includes(target.hostKey) || message.includes(formatTargetLabel(target))) {
        return error instanceof Error ? error : new Error(message);
    }
    const fileText = filePath ? `，文件 ${filePath}` : '';
    const wrapped = new Error(`known_hosts 校验失败（主机 ${formatTargetLabel(target)}${fileText}）：${message}`, {
        cause: error instanceof Error ? error : undefined,
    });
    if (error && typeof error === 'object' && error.code) wrapped.code = error.code;
    return wrapped;
}

// ---------------------------------------------------------------------------
// KnownHostsStore
// ---------------------------------------------------------------------------

/**
 * In-memory view of a known_hosts file with verify()/add() helpers.
 *
 * Construction:
 *   new KnownHostsStore()                       -> default ~/.ssh/known_hosts,
 *                                                  loaded lazily on first use
 *   new KnownHostsStore({ filePath })           -> that file, loaded lazily
 *   new KnownHostsStore({ text })               -> in-memory, filePath = null
 *   new KnownHostsStore(text)                   -> in-memory, filePath = null
 *   new KnownHostsStore({ filePath, text })     -> filePath is the write target;
 *                                                  `text` seeds the entries and
 *                                                  is used as the base if the
 *                                                  file does not exist yet
 *   new KnownHostsStore({ filePath: null })     -> in-memory, no default path
 *
 * Options:
 *   filePath          string|null  known_hosts path (defaults as above)
 *   text              string|Buffer seed content (in-memory unless filePath set)
 *   entries           object[]     pre-parsed entries (e.g. parseKnownHosts())
 *   hashKnownHosts    boolean      write hashed entries on accept-new (default false)
 *   bareHostFallback  boolean      OpenSSH bare-host fallback for non-22 ports
 *                                  (default true; can be overridden per verify())
 *
 * `KnownHostsStore.load(filePath)` is the recommended async factory.
 */
export class KnownHostsStore {
    /**
     * @param {string|Buffer|object} [options]
     */
    constructor(options = {}) {
        let opts;
        if (typeof options === 'string' || Buffer.isBuffer(options)) opts = { text: options };
        else if (options && typeof options === 'object') opts = options;
        else if (options === undefined || options === null) opts = {};
        else throw new TypeError('KnownHostsStore 构造参数必须是 known_hosts 文本或选项对象');

        const hasText = opts.text !== undefined && opts.text !== null;
        let filePath;
        if (hasText && opts.filePath === undefined) {
            filePath = null; // text-only construction is in-memory
        } else if (opts.filePath === undefined) {
            filePath = getDefaultKnownHostsPath();
        } else if (opts.filePath === null || opts.filePath === '') {
            filePath = null;
        } else {
            filePath = resolveKnownHostsFilePath(opts.filePath);
        }

        this._filePath = filePath;
        this.hashKnownHosts = opts.hashKnownHosts === true;
        this.bareHostFallback = opts.bareHostFallback === undefined
            ? DEFAULT_BARE_HOST_FALLBACK
            : opts.bareHostFallback === true;
        this.entries = [];
        this.parseErrors = [];
        this._snapshotText = null;
        this._loaded = false;
        this._writeQueue = Promise.resolve();

        if (Array.isArray(opts.entries)) {
            this.entries = opts.entries.slice();
            // If the file does not exist yet, seed writes from the raw lines of
            // the supplied entries so they are not lost on the first add().
            const rawLines = this.entries
                .map((entry) => (entry && typeof entry.raw === 'string' ? entry.raw : ''))
                .filter((line) => line.length > 0);
            this._snapshotText = rawLines.length > 0 ? `${rawLines.join('\n')}\n` : null;
            this._loaded = true;
        } else if (hasText) {
            const parsed = parseKnownHostsDetailed(opts.text, { filePath });
            this.entries = parsed.entries;
            this.parseErrors = parsed.errors;
            this._snapshotText = typeof opts.text === 'string'
                ? opts.text
                : Buffer.isBuffer(opts.text)
                    ? opts.text.toString('utf8')
                    : null;
            this._loaded = true;
        }
    }

    /** @returns {string|null} resolved known_hosts path, or null for in-memory stores */
    get filePath() {
        return this._filePath;
    }

    /** Entries with the `@cert-authority` marker (parsed, never used as host keys). */
    get certAuthorities() {
        return this.entries.filter((entry) => entry && entry.marker === 'cert-authority');
    }

    /** Entries with the `@revoked` marker. */
    get revokedEntries() {
        return this.entries.filter((entry) => entry && entry.marker === 'revoked');
    }

    /**
     * Load and parse a known_hosts file. A missing file is an empty store;
     * any other read error is thrown with the file path (and no key material).
     *
     * @param {string} [filePath] defaults to the store's path or ~/.ssh/known_hosts
     * @returns {Promise<KnownHostsStore>} this
     */
    async load(filePath = this._filePath ?? getDefaultKnownHostsPath()) {
        const target = filePath === null || filePath === undefined || filePath === ''
            ? getDefaultKnownHostsPath()
            : resolveKnownHostsFilePath(filePath);
        this._filePath = target;
        let content;
        try {
            content = await fs.readFile(target, 'utf8');
        } catch (error) {
            if (error && error.code === 'ENOENT') {
                content = '';
            } else {
                throw new Error(`无法读取 known_hosts 文件 "${target}"：${error?.message ?? error}`, { cause: error });
            }
        }
        const parsed = parseKnownHostsDetailed(content, { filePath: target });
        this.entries = parsed.entries;
        this.parseErrors = parsed.errors;
        this._snapshotText = content;
        this._loaded = true;
        return this;
    }

    /**
     * Reload the store from its configured file.
     *
     * @returns {Promise<KnownHostsStore>} this
     */
    async reload() {
        if (!this._filePath) throw new Error('未配置 known_hosts 文件路径，无法重新加载');
        return this.load(this._filePath);
    }

    /**
     * Async factory: create a store bound to `filePath` and load it.
     *
     * @param {string} [filePath] defaults to ~/.ssh/known_hosts
     * @param {object} [options] constructor options (filePath/text are overridden)
     * @returns {Promise<KnownHostsStore>}
     */
    static async load(filePath = getDefaultKnownHostsPath(), options = {}) {
        const store = new KnownHostsStore({ ...(options || {}), filePath, text: null });
        await store.load(filePath);
        return store;
    }

    /**
     * Async factory: create an in-memory store from known_hosts text. Pass
     * `{ filePath }` in options to bind a write target.
     *
     * @param {string|Buffer} text
     * @param {object} [options]
     * @returns {KnownHostsStore}
     */
    static fromText(text, options = {}) {
        return new KnownHostsStore({ ...(options || {}), text });
    }

    async _ensureLoaded() {
        if (this._loaded) return;
        if (!this._filePath) {
            this._loaded = true;
            return;
        }
        await this.load(this._filePath);
    }

    /**
     * Verify a server host key against the store.
     *
     * @param {string} host target hostname or IP literal (no port; IPv6 may be bracketed)
     * @param {number|string} [port=22] target port
     * @param {Buffer} keyBuffer raw host key blob from ssh2's hostVerifier
     * @param {{ policy?: 'off'|'accept-new'|'strict'|'auto', hashed?: boolean, bareHostFallback?: boolean }|string} [options]
     * @returns {Promise<{
     *   status: 'match'|'new'|'mismatch'|'revoked',
     *   accepted: boolean,
     *   policy: 'off'|'accept-new'|'strict',
     *   host: string,
     *   port: number,
     *   hostKey: string,
     *   filePath: string|null,
     *   entry?: object,
     *   message: string,
     *   skipped?: boolean,
     *   persisted?: boolean,
     *   warning?: string,
     *   matchedViaBareHost?: boolean,
     * }>}
     */
    async verify(host, port = DEFAULT_SSH_PORT, keyBuffer, options = {}) {
        // Allow verify(host, keyBuffer, options) for the default port.
        let actualPort = port;
        let actualKeyBuffer = keyBuffer;
        let actualOptions = options;
        if (Buffer.isBuffer(port) || port instanceof Uint8Array) {
            actualKeyBuffer = port;
            actualOptions = keyBuffer ?? {};
            actualPort = DEFAULT_SSH_PORT;
        }
        const opts = typeof actualOptions === 'string'
            ? { policy: actualOptions }
            : (actualOptions && typeof actualOptions === 'object' ? actualOptions : {});

        const target = normalizeTarget(host, actualPort);
        const label = formatTargetLabel(target);
        const policy = normalizePolicy(opts.policy, label);
        const baseResult = {
            policy,
            host: target.host,
            port: target.port,
            hostKey: target.hostKey,
            filePath: this._filePath,
        };

        if (policy === 'off') {
            return {
                ...baseResult,
                status: 'match',
                accepted: true,
                skipped: true,
                message: `known_hosts 校验已关闭（policy=off），已接受主机 ${label}（known_hosts 文件 ${this._filePath ?? '未配置'}）`,
            };
        }

        // Validate key before touching the file: malformed key data is an error
        // (never silently "new"), and the message must not include key bytes.
        const keyInfo = validateKeyMaterial(actualKeyBuffer, {
            label,
            filePath: this._filePath,
        });
        const normalizedKey = keyInfo.normalizedKey;

        try {
            await this._ensureLoaded();
        } catch (error) {
            throw contextualizeError(error, target, this._filePath);
        }

        const entries = this.entries;
        const fallbackEnabled = opts.bareHostFallback === undefined
            ? this.bareHostFallback
            : opts.bareHostFallback === true;

        // 1) @revoked: key-specific, checked against the canonical name and the
        //    bare hostname (port-less revoked lines apply to every port).
        for (const entry of entries) {
            if (!entry || entry.marker !== 'revoked') continue;
            if (!entryMatchesAnyName(entry, target.names)) continue;
            if (entryKeyEquals(entry, normalizedKey)) {
                return {
                    ...baseResult,
                    status: 'revoked',
                    accepted: false,
                    entry,
                    message: `主机 ${label} 的 host key 在 known_hosts 中被标记为 @revoked（${formatEntryLocation(entry, this._filePath)}），已拒绝。该密钥已被明确撤销，请确认主机是否安全。`,
                };
            }
        }

        // 2) Primary normal lookup: `[host]:port` for non-default ports, bare
        //    host for port 22.
        let conflictingEntry = null;
        for (const entry of entries) {
            if (!entry || entry.marker !== null) continue;
            if (!entryMatchesName(entry, target.hostKey)) continue;
            if (entryKeyEquals(entry, normalizedKey)) {
                return {
                    ...baseResult,
                    status: 'match',
                    accepted: true,
                    entry,
                    message: `主机 ${label} 的 host key 与 known_hosts 记录匹配（${formatEntryLocation(entry, this._filePath)}）`,
                };
            }
            if (!conflictingEntry) conflictingEntry = entry;
        }
        if (conflictingEntry) {
            return {
                ...baseResult,
                status: 'mismatch',
                accepted: false,
                entry: conflictingEntry,
                message: `主机 ${label} 的 host key 与 known_hosts 中已记录的密钥不匹配（${formatEntryLocation(conflictingEntry, this._filePath)}）；可能是中间人攻击，或主机密钥已更换。如确认密钥已更换，请先从 known_hosts 移除旧条目再重试。`,
            };
        }

        // 3) OpenSSH-compatible bare-host fallback for non-default ports. Only
        //    reached when the port-specific lookup found no normal entry; a
        //    bare entry with a different key is NOT a mismatch (OpenSSH treats
        //    the target as new and records a port-specific entry).
        if (target.port !== DEFAULT_SSH_PORT && fallbackEnabled) {
            for (const entry of entries) {
                if (!entry || entry.marker !== null) continue;
                if (!entryMatchesName(entry, target.host)) continue;
                if (entryKeyEquals(entry, normalizedKey)) {
                    return {
                        ...baseResult,
                        status: 'match',
                        accepted: true,
                        entry,
                        matchedViaBareHost: true,
                        message: `主机 ${label} 的 host key 与 known_hosts 中裸主机名记录匹配（${formatEntryLocation(entry, this._filePath)}）`,
                    };
                }
            }
        }

        // 4) Unknown host key.
        if (policy === 'strict') {
            return {
                ...baseResult,
                status: 'new',
                accepted: false,
                message: `主机 ${label} 的 host key 未知（known_hosts 文件 ${this._filePath ?? '未配置'}；strict 策略拒绝）。请先确认主机身份并手动添加该密钥，或将站点策略改为 accept-new。`,
            };
        }

        // accept-new: persist first, then accept. A write failure throws; we
        // never silently accept a key we failed to pin.
        let addResult;
        try {
            addResult = await this.add(host, actualPort, actualKeyBuffer, {
                hashed: opts.hashed === undefined ? this.hashKnownHosts : opts.hashed === true,
            });
        } catch (error) {
            throw contextualizeError(error, target, this._filePath);
        }
        const persisted = addResult.persisted === true;
        const result = {
            ...baseResult,
            status: 'new',
            accepted: true,
            entry: addResult.entry,
            persisted,
            message: persisted
                ? `主机 ${label} 的 host key 未知，已添加至 known_hosts（${this._filePath}）`
                : `主机 ${label} 的 host key 未知，已接受但未持久化（未配置 known_hosts 文件路径）`,
        };
        if (addResult.warning) result.warning = addResult.warning;
        return result;
    }

    /**
     * Append a host key entry to the bound known_hosts file (or to memory for
     * in-memory stores). Exact duplicates (same canonical host/port and key)
     * are not appended twice.
     *
     * @param {string} host target hostname or IP literal
     * @param {number|string} [port=22] target port
     * @param {Buffer} keyBuffer raw host key blob (same shape as ssh2's hostVerifier key)
     * @param {{ hashed?: boolean }} [options] hashed=true writes `|1|salt|hash`
     * @returns {Promise<{
     *   added: boolean, wrote: boolean, persisted: boolean,
     *   entry: object, filePath: string|null,
     *   host: string, port: number, hostKey: string,
     *   line?: string, warning?: string,
     * }>}
     */
    async add(host, port = DEFAULT_SSH_PORT, keyBuffer, options = {}) {
        // Allow add(host, keyBuffer, options) for the default port.
        let actualPort = port;
        let actualKeyBuffer = keyBuffer;
        let actualOptions = options;
        if (Buffer.isBuffer(port) || port instanceof Uint8Array) {
            actualKeyBuffer = port;
            actualOptions = keyBuffer ?? {};
            actualPort = DEFAULT_SSH_PORT;
        }
        const opts = actualOptions && typeof actualOptions === 'object' ? actualOptions : {};
        const target = normalizeTarget(host, actualPort);

        const run = () => this._addInternal(target, actualKeyBuffer, opts);
        const pending = this._writeQueue.then(run, run);
        // Keep the chain alive even when a write rejects.
        this._writeQueue = pending.then(() => undefined, () => undefined);
        return pending;
    }

    /**
     * @param {{ host: string, port: number, hostKey: string }} target
     * @param {Buffer} keyBuffer
     * @param {{ hashed?: boolean }} opts
     * @returns {Promise<object>}
     */
    async _addInternal(target, keyBuffer, opts) {
        const hashed = opts.hashed === true;
        const filePath = this._filePath;
        const label = formatTargetLabel(target);
        const keyInfo = validateKeyMaterial(keyBuffer, { label, filePath });
        const hostField = hashed ? createHashedHostField(target.hostKey) : target.hostKey;
        const line = `${hostField} ${keyInfo.keyType} ${keyInfo.keyBase64}`;
        const baseResult = {
            filePath,
            host: target.host,
            port: target.port,
            hostKey: target.hostKey,
        };

        if (!filePath) {
            // In-memory store: append to this.entries only.
            const existing = findExistingEntry(this.entries, target, keyInfo.normalizedKey);
            if (existing) {
                return { ...baseResult, added: false, wrote: false, persisted: false, entry: existing };
            }
            const entry = parseSyntheticEntry(line, {
                lineNumber: this.entries.length + 1,
                filePath: null,
                index: this.entries.length,
            });
            this.entries.push(entry);
            this._loaded = true;
            return {
                ...baseResult,
                added: true,
                wrote: false,
                persisted: false,
                entry,
                line,
                warning: '未配置 known_hosts 文件路径，条目仅保存在内存中，未写入磁盘',
            };
        }

        // Read the latest file content so other lines/comments (including
        // edits made by OpenSSH) are preserved. If the file does not exist yet,
        // fall back to the last snapshot (constructor text / last load) so a
        // seeded store is not truncated on its first add.
        let baseText;
        try {
            baseText = await fs.readFile(filePath, 'utf8');
        } catch (error) {
            if (error && error.code === 'ENOENT') {
                baseText = this._snapshotText ?? '';
            } else {
                throw new Error(`无法读取 known_hosts 文件 "${filePath}"（主机 ${label}）：${error?.message ?? error}`, {
                    cause: error,
                });
            }
        }

        const parsedBase = parseKnownHostsDetailed(baseText, { filePath });
        const existing = findExistingEntry(parsedBase.entries, target, keyInfo.normalizedKey);
        if (existing) {
            this.entries = parsedBase.entries;
            this.parseErrors = parsedBase.errors;
            this._snapshotText = baseText;
            this._loaded = true;
            return {
                ...baseResult,
                added: false,
                wrote: false,
                persisted: true,
                entry: existing,
            };
        }

        const eol = baseText.includes('\r\n') ? '\r\n' : '\n';
        let nextText = baseText;
        if (nextText.length > 0 && !nextText.endsWith('\n')) nextText += eol;
        // After ensuring a trailing newline, `split('\n').length` equals the
        // 1-based line number of the line we are about to append.
        const lineNumber = nextText.split('\n').length;
        nextText += line + eol;

        // Preserve a symlinked known_hosts (e.g. dotfile management): rename
        // over the resolved target, not over the symlink itself. If the path
        // does not exist yet (or is a dangling link) realpath() fails and we
        // write to the configured path directly.
        let writeTarget = filePath;
        try {
            writeTarget = await fs.realpath(filePath);
        } catch (_) {
            writeTarget = filePath;
        }
        try {
            await writeFileAtomic(writeTarget, nextText);
        } catch (error) {
            throw new Error(`无法写入 known_hosts 文件 "${filePath}"（主机 ${label}）：${error?.message ?? error}`, {
                cause: error,
            });
        }

        const entry = parseSyntheticEntry(line, {
            lineNumber,
            filePath,
            index: parsedBase.entries.length,
        });
        parsedBase.entries.push(entry);
        this.entries = parsedBase.entries;
        this.parseErrors = parsedBase.errors;
        this._snapshotText = nextText;
        this._loaded = true;
        return {
            ...baseResult,
            added: true,
            wrote: true,
            persisted: true,
            entry,
            line,
        };
    }
}

// Informational exports for callers that build policy/settings UIs. The
// module itself accepts any valid SSH key blob type.
export {
    KNOWN_HOSTS_POLICIES,
    KNOWN_HOSTS_POLICY_ALIASES,
    COMMON_HOST_KEY_TYPES,
};
