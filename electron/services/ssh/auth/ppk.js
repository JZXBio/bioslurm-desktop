// electron/services/ssh/auth/ppk.js
//
// Pure-Node PuTTY PPK (PuTTY Private Key) v2/v3 reader and converter.
//
// Why this module exists
// ----------------------
// BioSlurm ships without a system OpenSSH client, and `ssh2` 1.17 only knows
// how to read PPK v2 RSA/DSA files.  Users coming from PuTTY / Xshell often
// have `.ppk` keys, including v3 (Argon2) and ECDSA/Ed25519 keys, so we
// convert them into an unencrypted OpenSSH `openssh-key-v1` private key plus
// an `authorized_keys`-style public key line that `ssh2` can consume.
//
// Design constraints
// ------------------
//  * No Electron imports, no external processes (no puttygen / ssh-keygen).
//  * Node built-ins + `hash-wasm` (pure WASM Argon2) only.
//  * Never log key material or passphrases; error messages never echo them.
//  * `parsePpk()` is async because PPK v3 needs Argon2 (hash-wasm exposes an
//    async API only).
//
// Format references
// -----------------
//  * PuTTY manual, Appendix C "PPK file format" (doc/pubkeyfmt.but):
//    PPK v2: SHA1-based key derivation, AES-256-CBC (zero IV), HMAC-SHA1 MAC.
//    PPK v3: Argon2i/d/id (80-byte output -> 32-byte AES key, 16-byte IV,
//            32-byte HMAC-SHA256 key), AES-256-CBC, HMAC-SHA256 MAC.
//    The MAC covers: string(algorithm) + string(encryption) + string(comment)
//    + string(public blob) + string(private plaintext, including random
//    padding).  Unencrypted v2 uses SHA1("putty-private-key-file-mac-key")
//    as MAC key; unencrypted v3 uses an empty MAC key.
//  * PuTTY sshpubk.c and the JSch / RustCrypto `ssh-key` implementations were
//    used to cross-check details.  The test suite (kept outside the repo)
//    validates against real PuTTY-generated files as well as the PuTTY
//    `testPPKLoadSave` vectors.
//
// Supported keys
// --------------
//  * PPK v2 and v3, encrypted (`aes256-cbc`) and unencrypted (`none`).
//  * ssh-rsa, ecdsa-sha2-nistp256/384/521, ssh-ed25519, ssh-dss.
//  * ssh-ed448 and PPK v1 are rejected with explicit errors (ssh2 cannot use
//    Ed448 keys; PPK v1 is obsolete and was never released).
//
// Passphrases are encoded as UTF-8 (or passed through as a Buffer), matching
// the reference implementations.  Non-ASCII passphrases created by very old
// PuTTY builds that used the Windows ANSI code page may not match.

import crypto from 'node:crypto';
import { Buffer } from 'node:buffer';
import { argon2d, argon2i, argon2id } from 'hash-wasm';

const PPK_V2_MAC_PREFIX = 'putty-private-key-file-mac-key';
const PPK_V2_MAC_KEY_PREFIX = Buffer.from(PPK_V2_MAC_PREFIX, 'ascii');
const PPK_V2_KEY_SEQ_0 = Buffer.from([0, 0, 0, 0]);
const PPK_V2_KEY_SEQ_1 = Buffer.from([0, 0, 0, 1]);

// PPK v3 Argon2 output: 32-byte AES-256 key + 16-byte IV + 32-byte HMAC key.
const ARGON2_OUTPUT_LENGTH = 80;
const SALT_MIN_BYTES = 8;
const SALT_MAX_BYTES = 1024;

// Upper bounds so a malicious/corrupt PPK header cannot make the main process
// allocate gigabytes or spin for minutes.  PuTTYgen's own defaults are
// 8 MiB / ~20 passes / 1 lane; these caps leave plenty of headroom.
const MAX_ARGON2_MEMORY_KIB = 1024 * 1024; // 1 GiB
const MAX_ARGON2_PASSES = 2048;
const MAX_ARGON2_PARALLELISM = 64;

const MAX_PUBLIC_LINES = 4096;
const MAX_PRIVATE_LINES = 65536;

const ED25519_PKCS8_PREFIX = Buffer.from(
    '302e020100300506032b657004220420',
    'hex',
);

// Key types we can turn into something ssh2 understands.
export const SUPPORTED_KEY_TYPES = Object.freeze([
    'ssh-rsa',
    'ecdsa-sha2-nistp256',
    'ecdsa-sha2-nistp384',
    'ecdsa-sha2-nistp521',
    'ssh-ed25519',
    'ssh-dss',
]);

const EC_CURVES = Object.freeze({
    'ecdsa-sha2-nistp256': Object.freeze({ curveName: 'nistp256', nodeCurve: 'prime256v1', size: 32 }),
    'ecdsa-sha2-nistp384': Object.freeze({ curveName: 'nistp384', nodeCurve: 'secp384r1', size: 48 }),
    'ecdsa-sha2-nistp521': Object.freeze({ curveName: 'nistp521', nodeCurve: 'secp521r1', size: 66 }),
});

const KDF_FUNCTIONS = Object.freeze({
    argon2id: argon2id,
    argon2i: argon2i,
    argon2d: argon2d,
});

const KDF_DISPLAY_NAMES = Object.freeze({
    argon2id: 'Argon2id',
    argon2i: 'Argon2i',
    argon2d: 'Argon2d',
});

export const PPK_ERROR_CODES = Object.freeze({
    NOT_PPK: 'PPK_NOT_PPK',
    INVALID_ARGUMENT: 'PPK_INVALID_ARGUMENT',
    UNSUPPORTED_VERSION: 'PPK_UNSUPPORTED_VERSION',
    UNSUPPORTED_KEY_TYPE: 'PPK_UNSUPPORTED_KEY_TYPE',
    UNSUPPORTED_ENCRYPTION: 'PPK_UNSUPPORTED_ENCRYPTION',
    UNSUPPORTED_KDF: 'PPK_UNSUPPORTED_KDF',
    MALFORMED: 'PPK_MALFORMED',
    ARGON2_PARAMS: 'PPK_ARGON2_PARAMS',
    ARGON2_FAILED: 'PPK_ARGON2_FAILED',
    PASSPHRASE_REQUIRED: 'PPK_PASSPHRASE_REQUIRED',
    PASSPHRASE_INCORRECT: 'PPK_PASSPHRASE_INCORRECT',
    INTEGRITY_FAILED: 'PPK_INTEGRITY_FAILED',
    INCONSISTENT_KEY: 'PPK_INCONSISTENT_KEY',
});

/**
 * Error thrown for every PPK problem.  `code` is one of PPK_ERROR_CODES so
 * callers (e.g. a passphrase prompt) can react without string matching.
 * Messages are user-facing Chinese and never contain key material or the
 * passphrase.
 */
export class PpkError extends Error {
    constructor(code, message, { cause } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'PpkError';
        this.code = code;
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Cheap format sniff.  Returns true for any `PuTTY-User-Key-File-N:` header
 * (including unsupported v1, which parsePpk() then rejects with a clear
 * message).  Tolerates a UTF-8 BOM and leading whitespace.
 *
 * @param {string|Buffer|Uint8Array|null|undefined} input
 * @returns {boolean}
 */
export function isPpk(input) {
    if (input === null || input === undefined) return false;
    let head;
    try {
        if (typeof input === 'string') {
            head = input;
        } else if (Buffer.isBuffer(input) || input instanceof Uint8Array) {
            const buf = Buffer.isBuffer(input)
                ? input
                : Buffer.from(input.buffer, input.byteOffset, input.byteLength);
            let start = 0;
            if (buf.length >= 3 && buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) start = 3;
            head = buf.subarray(start, start + 128).toString('latin1');
        } else {
            return false;
        }
    } catch {
        return false;
    }
    head = head.replace(/^\uFEFF/, '').trimStart();
    return /^PuTTY-User-Key-File-\d+:/.test(head);
}

/**
 * Structural metadata for a PPK file.  Synchronous and passphrase-free: safe
 * to call before prompting the user.  It validates the header, key type,
 * public key blob and (for v3) Argon2 parameters, but does not decrypt or
 * verify the MAC, so it does not need the passphrase.
 *
 * @param {string|Buffer|Uint8Array} input
 * @returns {{
 *   format: 'ppk',
 *   version: 2|3,
 *   keyType: string,
 *   keyBits: number|null,
 *   encryption: 'none'|'aes256-cbc',
 *   encrypted: boolean,
 *   comment: string,
 *   keyDerivation: 'Argon2id'|'Argon2i'|'Argon2d'|null,
 *   argon2: { memoryKiB: number, passes: number, parallelism: number, saltHex: string }|null,
 *   publicKey: string,
 *   fingerprint: string,
 * }}
 */
export function getPpkInfo(input) {
    const outer = parseOuterLayer(input);
    return {
        format: 'ppk',
        version: outer.version,
        keyType: outer.algorithm,
        keyBits: outer.publicInfo.keyBits,
        encryption: outer.encryption,
        encrypted: outer.encrypted,
        comment: outer.comment,
        keyDerivation: outer.kdf ? outer.kdf.name : null,
        argon2: outer.kdf
            ? {
                memoryKiB: outer.kdf.memoryKiB,
                passes: outer.kdf.passes,
                parallelism: outer.kdf.parallelism,
                saltHex: outer.kdf.salt.toString('hex'),
            }
            : null,
        publicKey: formatOpenSshPublicKey(outer.algorithm, outer.publicBlob, outer.comment),
        fingerprint: computeFingerprint(outer.publicBlob),
    };
}

/**
 * Decrypt (if needed), authenticate and convert a PPK private key.
 *
 * The returned `privateKey` is an unencrypted OpenSSH `openssh-key-v1` PEM
 * block that `ssh2` (and OpenSSH) can parse; `publicKey` is an
 * `authorized_keys` line.  The MAC is always verified, and the public/private
 * halves are checked for consistency before anything is returned, so a wrong
 * passphrase or a tampered file triggers an explicit error instead of a
 * silently wrong key.
 *
 * @param {string|Buffer|Uint8Array} input - PPK file contents.
 * @param {string|Buffer} [passphrase=''] - UTF-8 string or raw passphrase bytes.
 * @returns {Promise<{
 *   privateKey: string,
 *   publicKey: string,
 *   keyType: string,
 *   format: 'ppk',
 *   version: 2|3,
 *   comment: string,
 *   encrypted: boolean,
 *   fingerprint: string,
 * }>}
 * @throws {PpkError}
 */
export async function parsePpk(input, passphrase = '') {
    const outer = parseOuterLayer(input);
    const passphraseBytes = normalizePassphrase(passphrase);

    let privatePlain = null;
    let privatePlainOwned = false;
    let macKey = null;

    try {
        if (outer.version === 2) {
            if (outer.encrypted) {
                if (passphraseBytes.length === 0) throw passphraseRequired();
                const derived = derivePpkV2Keys(passphraseBytes);
                macKey = derived.macKey;
                try {
                    privatePlain = aes256CbcDecrypt(derived.key, derived.iv, outer.privateBlob);
                } finally {
                    derived.key.fill(0);
                    derived.iv.fill(0);
                }
                privatePlainOwned = true;
            } else {
                // Unencrypted v2 uses the empty passphrase for the MAC key.
                macKey = crypto.createHash('sha1').update(PPK_V2_MAC_KEY_PREFIX).digest();
                privatePlain = outer.privateBlob;
            }
        } else if (outer.encrypted) {
            if (passphraseBytes.length === 0) throw passphraseRequired();
            const material = await deriveArgon2KeyMaterial(outer.kdf, passphraseBytes);
            const key = material.subarray(0, 32);
            const iv = material.subarray(32, 48);
            macKey = Buffer.from(material.subarray(48, 80));
            try {
                privatePlain = aes256CbcDecrypt(key, iv, outer.privateBlob);
                privatePlainOwned = true;
            } finally {
                material.fill(0);
            }
        } else {
            // Unencrypted v3 uses a zero-length MAC key.
            macKey = Buffer.alloc(0);
            privatePlain = outer.privateBlob;
        }

        verifyMac(outer, privatePlain, macKey);

        // Validate the private half and, importantly, that it really matches
        // the public half stored in the cleartext part of the file.
        const privateFields = decodePrivateKeyFields(outer, outer.publicInfo, privatePlain);

        const privateKey = buildOpenSshPrivateKey(
            outer.algorithm,
            outer.publicBlob,
            privateFields,
            outer.commentBytes,
        );

        return {
            privateKey,
            publicKey: formatOpenSshPublicKey(outer.algorithm, outer.publicBlob, outer.comment),
            keyType: outer.algorithm,
            format: 'ppk',
            version: outer.version,
            comment: outer.comment,
            encrypted: outer.encrypted,
            fingerprint: computeFingerprint(outer.publicBlob),
        };
    } finally {
        passphraseBytes.fill(0);
        if (macKey) macKey.fill(0);
        if (privatePlainOwned && privatePlain) privatePlain.fill(0);
    }
}

// ---------------------------------------------------------------------------
// Outer (text) layer parsing
// ---------------------------------------------------------------------------

function malformed(message, cause) {
    return new PpkError(PPK_ERROR_CODES.MALFORMED, message, cause === undefined ? undefined : { cause });
}

function passphraseRequired() {
    return new PpkError(
        PPK_ERROR_CODES.PASSPHRASE_REQUIRED,
        'PPK 私钥已加密，请输入私钥口令',
    );
}

function shortValue(value) {
    // Never echo long/untrusted field values into errors; strip control chars.
    let out = '';
    for (const ch of String(value).slice(0, 32)) {
        const code = ch.codePointAt(0);
        out += code < 0x20 || code === 0x7f ? '?' : ch;
    }
    return out;
}

function toInputBuffer(input) {
    if (Buffer.isBuffer(input)) return input;
    if (input instanceof Uint8Array) {
        return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
    }
    if (typeof input === 'string') return Buffer.from(input, 'utf8');
    throw new PpkError(PPK_ERROR_CODES.NOT_PPK, 'PPK 输入必须是字符串或 Buffer');
}

/**
 * Normalize BOM / CRLF / CR-only into an array of raw byte lines.  Lines are
 * kept as latin1 strings (one char == one byte) so the comment can be fed to
 * the MAC byte-for-byte, even if it is not valid UTF-8.
 */
function splitInputLines(input) {
    const raw = toInputBuffer(input);
    let start = 0;
    if (raw.length >= 3 && raw[0] === 0xEF && raw[1] === 0xBB && raw[2] === 0xBF) start = 3;
    const text = raw.subarray(start).toString('latin1').replace(/\r\n?/g, '\n');
    const lines = text.split('\n');
    let first = 0;
    while (first < lines.length && lines[first].trim() === '') first += 1;
    let last = lines.length;
    while (last > first && lines[last - 1].trim() === '') last -= 1;
    return lines.slice(first, last);
}

function parseKeyValueLine(line, what) {
    const idx = line.indexOf(':');
    if (idx <= 0) throw malformed(`PPK 格式错误：${what}缺少冒号分隔`);
    const key = line.slice(0, idx);
    let value = line.slice(idx + 1);
    // PuTTY writes "Name: value".  Strip exactly one separating space; any
    // further leading spaces belong to the value (important for comments).
    if (value.startsWith(' ')) value = value.slice(1);
    return { key, value };
}

function expectField(line, expectedKey, what) {
    const { key, value } = parseKeyValueLine(line, what);
    if (key !== expectedKey) {
        throw malformed(`PPK 格式错误：期望 ${expectedKey} 行，实际为 ${shortValue(key)}`);
    }
    return value;
}

function nextLine(state, what) {
    if (state.index >= state.lines.length) {
        throw malformed(`PPK 文件不完整：缺少 ${what}`);
    }
    const line = state.lines[state.index];
    state.index += 1;
    return line;
}

function readBase64Section(state, exactly, opts = {}) {
    const what = opts.what || exactly;
    const header = nextLine(state, `${what} 行`);
    const countText = expectField(header, exactly, what);
    if (!/^\d{1,6}$/.test(countText.trim())) {
        throw malformed(`PPK 格式错误：${what} 不是有效的行数`);
    }
    const count = Number(countText.trim());
    const max = opts.maxLines || 4096;
    if (count < 1 || count > max) {
        throw malformed(`PPK 格式错误：${what} 行数 ${count} 超出允许范围`);
    }
    let base64 = '';
    for (let i = 0; i < count; i += 1) {
        base64 += nextLine(state, `${what} 的 base64 数据`);
    }
    base64 = base64.replace(/\s+/g, '');
    return decodeBase64Strict(base64, what);
}

function decodeBase64Strict(text, what) {
    if (!text) throw malformed(`PPK 格式错误：${what} 的 base64 数据为空`);
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
        throw malformed(`PPK 格式错误：${what} 含有非法 base64 字符`);
    }
    if (text.length % 4 === 1) {
        throw malformed(`PPK 格式错误：${what} 的 base64 长度无效`);
    }
    const padded = text.length % 4 === 0 ? text : text + '='.repeat(4 - (text.length % 4));
    const decoded = Buffer.from(padded, 'base64');
    // Reject non-canonical base64 (Buffer.from() is intentionally lenient).
    if (decoded.toString('base64').replace(/=+$/, '') !== text.replace(/=+$/, '')) {
        throw malformed(`PPK 格式错误：${what} 的 base64 数据无效`);
    }
    return decoded;
}

function decodeHexStrict(text, what) {
    if (!/^[0-9a-fA-F]+$/.test(text) || text.length % 2 !== 0) {
        throw malformed(`PPK 格式错误：${what} 不是有效的十六进制数据`);
    }
    return Buffer.from(text, 'hex');
}

function parseArgon2Int(state, key, min, max) {
    const line = nextLine(state, `${key} 行`);
    const raw = expectField(line, key, key).trim();
    if (!/^\d{1,10}$/.test(raw)) {
        throw new PpkError(PPK_ERROR_CODES.ARGON2_PARAMS, `PPK v3 Argon2 参数 ${key} 不是有效整数`);
    }
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < min || value > max) {
        throw new PpkError(
            PPK_ERROR_CODES.ARGON2_PARAMS,
            `PPK v3 Argon2 参数 ${key}=${shortValue(raw)} 超出支持范围（${min}–${max}）`,
        );
    }
    return value;
}

function parseOuterLayer(input) {
    const lines = splitInputLines(input);
    if (lines.length === 0) throw malformed('PPK 文件为空');
    const state = { lines, index: 0 };

    // --- header ---------------------------------------------------------
    // Tolerate leading whitespace before the first line (isPpk() does too);
    // this whitespace is not part of any MAC-covered field.
    const headerLine = nextLine(state, 'PuTTY-User-Key-File 头').trimStart();
    const headerMatch = /^PuTTY-User-Key-File-(\d+):(.*)$/.exec(headerLine);
    if (!headerMatch) {
        throw new PpkError(
            PPK_ERROR_CODES.NOT_PPK,
            '不是 PuTTY PPK 私钥文件（缺少 PuTTY-User-Key-File-N 头）',
        );
    }
    const versionText = headerMatch[1];
    let algorithm = headerMatch[2];
    if (algorithm.startsWith(' ')) algorithm = algorithm.slice(1);
    const version = Number(versionText);
    if (version !== 2 && version !== 3) {
        throw new PpkError(
            PPK_ERROR_CODES.UNSUPPORTED_VERSION,
            `不支持的 PPK 版本 v${shortValue(versionText)}：仅支持 PPK v2 与 v3`,
        );
    }
    assertSupportedKeyType(algorithm);

    // --- encryption / comment ------------------------------------------
    const encryption = expectField(
        nextLine(state, 'Encryption 行'),
        'Encryption',
        'Encryption',
    );
    if (encryption !== 'none' && encryption !== 'aes256-cbc') {
        throw new PpkError(
            PPK_ERROR_CODES.UNSUPPORTED_ENCRYPTION,
            `不支持的 PPK 加密方式「${shortValue(encryption)}」：仅支持 none 与 aes256-cbc`,
        );
    }
    const encrypted = encryption !== 'none';

    const commentRaw = expectField(nextLine(state, 'Comment 行'), 'Comment', 'Comment');
    const commentBytes = Buffer.from(commentRaw, 'latin1');
    const comment = commentBytes.toString('utf8');

    // --- public key blob -------------------------------------------------
    const publicBlob = readBase64Section(state, 'Public-Lines', {
        what: 'Public-Lines',
        maxLines: MAX_PUBLIC_LINES,
    });
    if (publicBlob.length === 0) throw malformed('PPK 公钥数据为空');
    const publicInfo = parsePublicBlob(algorithm, publicBlob);

    // --- v3 Argon2 parameters (only when encrypted) ---------------------
    let kdf = null;
    if (version === 3 && encrypted) {
        const derivationRaw = expectField(
            nextLine(state, 'Key-Derivation 行'),
            'Key-Derivation',
            'Key-Derivation',
        );
        const kdfName = KDF_DISPLAY_NAMES[derivationRaw.trim().toLowerCase()];
        if (!kdfName) {
            throw new PpkError(
                PPK_ERROR_CODES.UNSUPPORTED_KDF,
                `不支持的 PPK v3 密钥派生算法「${shortValue(derivationRaw)}」：仅支持 Argon2id / Argon2i / Argon2d`,
            );
        }
        const memoryKiB = parseArgon2Int(state, 'Argon2-Memory', 8, MAX_ARGON2_MEMORY_KIB);
        const passes = parseArgon2Int(state, 'Argon2-Passes', 1, MAX_ARGON2_PASSES);
        const parallelism = parseArgon2Int(state, 'Argon2-Parallelism', 1, MAX_ARGON2_PARALLELISM);
        const saltRaw = expectField(
            nextLine(state, 'Argon2-Salt 行'),
            'Argon2-Salt',
            'Argon2-Salt',
        ).trim();
        const salt = decodeHexStrict(saltRaw, 'Argon2-Salt');
        if (salt.length < SALT_MIN_BYTES || salt.length > SALT_MAX_BYTES) {
            throw new PpkError(
                PPK_ERROR_CODES.ARGON2_PARAMS,
                `PPK v3 Argon2-Salt 长度无效（${salt.length} 字节，应为 ${SALT_MIN_BYTES}–${SALT_MAX_BYTES} 字节）`,
            );
        }
        if (memoryKiB < 8 * parallelism) {
            throw new PpkError(
                PPK_ERROR_CODES.ARGON2_PARAMS,
                `PPK v3 Argon2 参数无效：Argon2-Memory（${memoryKiB} KiB）不能小于 8 × Argon2-Parallelism（${parallelism}）`,
            );
        }
        kdf = {
            name: kdfName,
            fn: KDF_FUNCTIONS[kdfName.toLowerCase()],
            memoryKiB,
            passes,
            parallelism,
            salt,
        };
    }

    // --- private key blob (possibly encrypted) ---------------------------
    const privateBlob = readBase64Section(state, 'Private-Lines', {
        what: 'Private-Lines',
        maxLines: MAX_PRIVATE_LINES,
    });
    if (privateBlob.length === 0) throw malformed('PPK 私钥数据为空');
    if (encrypted && privateBlob.length % 16 !== 0) {
        throw malformed('PPK 加密私钥数据长度无效（不是 AES 块大小的整数倍）');
    }

    // --- MAC -------------------------------------------------------------
    const macRaw = expectField(
        nextLine(state, 'Private-MAC 行'),
        'Private-MAC',
        'Private-MAC',
    ).trim();
    const mac = decodeHexStrict(macRaw, 'Private-MAC');
    const expectedMacLength = version === 2 ? 20 : 32; // SHA1 vs SHA256
    if (mac.length !== expectedMacLength) {
        throw malformed(
            `PPK 格式错误：Private-MAC 长度无效（v${version} 应为 ${expectedMacLength * 2} 个十六进制字符）`,
        );
    }

    if (state.index < state.lines.length) {
        throw malformed('PPK 格式错误：Private-MAC 之后存在无法识别的内容');
    }

    return {
        version,
        algorithm,
        encryption,
        encrypted,
        commentBytes,
        comment,
        publicBlob,
        publicInfo,
        kdf,
        privateBlob,
        mac,
    };
}

function assertSupportedKeyType(keyType) {
    if (!SUPPORTED_KEY_TYPES.includes(keyType)) {
        const display = keyType === 'ssh-ed448'
            ? 'ssh-ed448（Ed448）'
            : shortValue(keyType);
        throw new PpkError(
            PPK_ERROR_CODES.UNSUPPORTED_KEY_TYPE,
            `不支持的 PPK 密钥类型「${display}」：当前仅支持 ssh-rsa、ECDSA（nistp256/384/521）、ssh-ed25519 与 ssh-dss`,
        );
    }
}

// ---------------------------------------------------------------------------
// Public key blob
// ---------------------------------------------------------------------------

class BlobReader {
    constructor(buffer, label) {
        this.buffer = buffer;
        this.label = label;
        this.pos = 0;
    }

    get remaining() {
        return this.buffer.length - this.pos;
    }

    readUInt32(field) {
        if (this.remaining < 4) {
            throw malformed(`${this.label}数据不完整（读取 ${field} 的长度失败）`);
        }
        const value = this.buffer.readUInt32BE(this.pos);
        this.pos += 4;
        return value;
    }

    readString(field) {
        const length = this.readUInt32(field);
        if (length > this.remaining) {
            throw malformed(
                `${this.label}数据不完整（${field} 声明长度 ${length}，剩余 ${this.remaining} 字节）`,
            );
        }
        const value = this.buffer.subarray(this.pos, this.pos + length);
        this.pos += length;
        return value;
    }

    /**
     * Read an mpint-style field and return its unsigned magnitude bytes.
     * Tolerates PuTTY's raw fixed-length encoding (see normalizeUnsignedMpint).
     */
    readMpint(field) {
        return normalizeUnsignedMpint(this.readString(field));
    }

    readMpintBigInt(field) {
        return bufferToBigInt(this.readMpint(field));
    }

    assertAtEnd() {
        if (this.remaining !== 0) {
            throw malformed(`${this.label}数据末尾存在 ${this.remaining} 字节多余内容`);
        }
    }
}

function normalizeUnsignedMpint(raw) {
    // We deliberately do NOT reject a set high bit: PuTTY stores some private
    // values (notably the Ed25519 seed) as a raw fixed-length byte string
    // rather than a sign-padded mpint.  All callers treat the result as an
    // unsigned magnitude and the public/private consistency check below
    // rejects anything that is not a valid scalar/seed, so tolerating both
    // encodings is safe and avoids rejecting real PuTTY files.
    let start = 0;
    while (start < raw.length && raw[start] === 0) start += 1;
    return raw.subarray(start);
}

function parsePublicBlob(keyType, blob) {
    const reader = new BlobReader(blob, '公钥');
    const declaredType = reader.readString('算法名').toString('latin1');
    if (declaredType !== keyType) {
        throw malformed(
            `PPK 公钥数据中的算法「${shortValue(declaredType)}」与文件头「${shortValue(keyType)}」不一致`,
        );
    }

    let result;
    switch (keyType) {
        case 'ssh-rsa': {
            const e = reader.readMpintBigInt('e');
            const n = reader.readMpintBigInt('n');
            if (e < 3n || (e & 1n) === 0n) throw malformed('RSA 公钥指数 e 无效');
            if (n < 3n || (n & 1n) === 0n) throw malformed('RSA 公钥模数 n 无效');
            result = { keyBits: bigIntBitLength(n), e, n };
            break;
        }
        case 'ssh-dss': {
            const p = reader.readMpintBigInt('p');
            const q = reader.readMpintBigInt('q');
            const g = reader.readMpintBigInt('g');
            const y = reader.readMpintBigInt('y');
            if (p <= 1n || q <= 1n || g <= 1n || y <= 0n || y >= p) {
                throw malformed('DSA 公钥参数无效');
            }
            result = { keyBits: bigIntBitLength(p), p, q, g, y };
            break;
        }
        case 'ecdsa-sha2-nistp256':
        case 'ecdsa-sha2-nistp384':
        case 'ecdsa-sha2-nistp521': {
            const spec = EC_CURVES[keyType];
            const curveName = reader.readString('曲线名').toString('latin1');
            const point = reader.readString('公钥点');
            if (curveName !== spec.curveName) {
                throw malformed(
                    `ECDSA 公钥曲线名「${shortValue(curveName)}」与算法 ${keyType} 不一致`,
                );
            }
            if (point.length !== 1 + 2 * spec.size || point[0] !== 0x04) {
                throw malformed('ECDSA 公钥点格式无效（应为未压缩点 0x04 || X || Y）');
            }
            result = { keyBits: spec.size * 8, curve: spec, point };
            break;
        }
        case 'ssh-ed25519': {
            const publicKey = reader.readString('Ed25519 公钥');
            if (publicKey.length !== 32) {
                throw malformed('Ed25519 公钥长度无效（应为 32 字节）');
            }
            result = { keyBits: 256, publicKey };
            break;
        }
        default:
            // assertSupportedKeyType() runs before this point; keep a guard.
            assertSupportedKeyType(keyType);
            throw malformed(`无法解析的公钥类型：${shortValue(keyType)}`);
    }

    reader.assertAtEnd();
    return result;
}

// ---------------------------------------------------------------------------
// Key derivation, decryption and MAC
// ---------------------------------------------------------------------------

function normalizePassphrase(passphrase) {
    if (passphrase === undefined || passphrase === null) return Buffer.alloc(0);
    if (typeof passphrase === 'string') return Buffer.from(passphrase, 'utf8');
    if (Buffer.isBuffer(passphrase)) return Buffer.from(passphrase);
    if (passphrase instanceof Uint8Array) return Buffer.from(passphrase);
    throw new PpkError(
        PPK_ERROR_CODES.INVALID_ARGUMENT,
        'PPK 口令必须是字符串或 Buffer',
    );
}

function derivePpkV2Keys(passphraseBytes) {
    // Key = first 32 bytes of SHA1(uint32(0) || passphrase) ||
    //                              SHA1(uint32(1) || passphrase).
    // IV = 16 zero bytes.
    // MAC key = SHA1("putty-private-key-file-mac-key" || passphrase).
    const keyMaterial = Buffer.concat([
        crypto.createHash('sha1')
            .update(PPK_V2_KEY_SEQ_0)
            .update(passphraseBytes)
            .digest(),
        crypto.createHash('sha1')
            .update(PPK_V2_KEY_SEQ_1)
            .update(passphraseBytes)
            .digest(),
    ]);
    const key = Buffer.from(keyMaterial.subarray(0, 32));
    keyMaterial.fill(0);
    const iv = Buffer.alloc(16);
    const macKey = crypto.createHash('sha1')
        .update(PPK_V2_MAC_KEY_PREFIX)
        .update(passphraseBytes)
        .digest();
    return { key, iv, macKey };
}

async function deriveArgon2KeyMaterial(kdf, passphraseBytes) {
    // Argon2 tag length is 80: 32-byte cipher key + 16-byte IV + 32-byte MAC
    // key, in that order.  Secret key and associated data are both empty.
    let output;
    try {
        output = await kdf.fn({
            password: passphraseBytes,
            salt: kdf.salt,
            parallelism: kdf.parallelism,
            iterations: kdf.passes,
            memorySize: kdf.memoryKiB,
            hashLength: ARGON2_OUTPUT_LENGTH,
            outputType: 'binary',
        });
    } catch (err) {
        throw new PpkError(
            PPK_ERROR_CODES.ARGON2_FAILED,
            'PPK v3 私钥的 Argon2 密钥派生失败，请检查文件是否损坏或参数是否受支持',
            { cause: err },
        );
    }
    if (!(output instanceof Uint8Array) || output.length !== ARGON2_OUTPUT_LENGTH) {
        throw new PpkError(
            PPK_ERROR_CODES.ARGON2_FAILED,
            'PPK v3 私钥的 Argon2 密钥派生返回了意外的数据长度',
        );
    }
    // Copy into a standalone Buffer so the WASM heap view can be discarded.
    return Buffer.from(output);
}

function aes256CbcDecrypt(key, iv, ciphertext) {
    try {
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        // PPK pads with random bytes, not PKCS#7; leave padding in place (it
        // is part of the MAC preimage) and ignore it when decoding fields.
        decipher.setAutoPadding(false);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch (err) {
        throw new PpkError(
            PPK_ERROR_CODES.MALFORMED,
            'PPK 加密私钥数据解密失败（密文格式无效或文件已损坏）',
            { cause: err },
        );
    }
}

function buildMacPreimage(outer, privatePlain) {
    // MAC preimage: five SSH strings (algorithm, encryption, comment, public
    // blob, plaintext private blob including the random padding).
    return Buffer.concat([
        sshString(Buffer.from(outer.algorithm, 'latin1')),
        sshString(Buffer.from(outer.encryption, 'latin1')),
        sshString(outer.commentBytes),
        sshString(outer.publicBlob),
        sshString(privatePlain),
    ]);
}

function verifyMac(outer, privatePlain, macKey) {
    const preimage = buildMacPreimage(outer, privatePlain);
    const computed = outer.version === 2
        ? crypto.createHmac('sha1', macKey).update(preimage).digest()
        : crypto.createHmac('sha256', macKey).update(preimage).digest();
    const matches = computed.length === outer.mac.length
        && crypto.timingSafeEqual(computed, outer.mac);
    if (!matches) {
        if (outer.encrypted) {
            // Wrong passphrase and a tampered/corrupt encrypted file are
            // indistinguishable here (both break the MAC).  Say so, and use
            // a dedicated code so the UI can prompt for the passphrase again.
            throw new PpkError(
                PPK_ERROR_CODES.PASSPHRASE_INCORRECT,
                'PPK 私钥口令错误，或文件已损坏（MAC 完整性校验失败）',
            );
        }
        throw new PpkError(
            PPK_ERROR_CODES.INTEGRITY_FAILED,
            'PPK 文件完整性校验失败（MAC 不匹配），文件可能已损坏或被修改',
        );
    }
}

// ---------------------------------------------------------------------------
// Private key blob -> OpenSSH key material
// ---------------------------------------------------------------------------

function inconsistent(message) {
    return new PpkError(PPK_ERROR_CODES.INCONSISTENT_KEY, message);
}

/**
 * Decode the private blob, validate it against the public blob and return the
 * SSH-wire-encoded fields (without the leading key-type string) that go into
 * the OpenSSH private key.
 */
function decodePrivateKeyFields(outer, pub, privatePlain) {
    const reader = new BlobReader(privatePlain, '私钥');

    switch (outer.algorithm) {
        case 'ssh-rsa': {
            const d = reader.readMpintBigInt('d');
            const p = reader.readMpintBigInt('p');
            const q = reader.readMpintBigInt('q');
            const iqmp = reader.readMpintBigInt('iqmp');

            if (d <= 0n || p <= 1n || q <= 1n || iqmp <= 0n) {
                throw inconsistent('RSA 私钥参数无效');
            }
            if (p === q) throw inconsistent('RSA 私钥的两个质数相同，密钥无效');
            if (p * q !== pub.n) {
                throw inconsistent('RSA 私钥质数与公钥模数不匹配（私钥数据与公钥不一致）');
            }
            const lambda = lcmBigInt(p - 1n, q - 1n);
            if ((d * pub.e) % lambda !== 1n) {
                throw inconsistent('RSA 私钥指数与公钥指数不匹配（私钥数据与公钥不一致）');
            }
            if ((q * iqmp) % p !== 1n) {
                throw inconsistent('RSA 私钥 CRT 参数（iqmp）无效');
            }

            // OpenSSH openssh-key-v1 RSA private fields: n, e, d, iqmp, p, q.
            return [
                bigIntToMpint(pub.n),
                bigIntToMpint(pub.e),
                bigIntToMpint(d),
                bigIntToMpint(iqmp),
                bigIntToMpint(p),
                bigIntToMpint(q),
            ].map(sshString);
        }

        case 'ssh-dss': {
            const x = reader.readMpintBigInt('x');
            if (x <= 0n || x >= pub.q) {
                throw inconsistent('DSA 私钥参数 x 无效');
            }
            if (modPowBigInt(pub.g, x, pub.p) !== pub.y) {
                throw inconsistent('DSA 私钥与公钥不匹配（g^x mod p != y）');
            }
            // OpenSSH openssh-key-v1 DSA private fields: p, q, g, y, x.
            return [
                bigIntToMpint(pub.p),
                bigIntToMpint(pub.q),
                bigIntToMpint(pub.g),
                bigIntToMpint(pub.y),
                bigIntToMpint(x),
            ].map(sshString);
        }

        case 'ecdsa-sha2-nistp256':
        case 'ecdsa-sha2-nistp384':
        case 'ecdsa-sha2-nistp521': {
            const spec = pub.curve;
            const dRaw = reader.readMpint('d');
            if (dRaw.length === 0 || dRaw.length > spec.size) {
                throw inconsistent('ECDSA 私钥标量长度无效');
            }
            const dPadded = Buffer.concat([Buffer.alloc(spec.size - dRaw.length), dRaw]);

            // Derive the public point from the private scalar and compare it
            // with the public blob.  Also rejects out-of-range scalars.
            let derived;
            try {
                const ecdh = crypto.createECDH(spec.nodeCurve);
                ecdh.setPrivateKey(dPadded);
                derived = ecdh.getPublicKey(null, 'uncompressed');
            } catch (err) {
                throw new PpkError(
                    PPK_ERROR_CODES.INCONSISTENT_KEY,
                    'ECDSA 私钥无效（无法从私钥推导公钥）',
                    { cause: err },
                );
            }
            if (!derived.equals(pub.point)) {
                throw inconsistent('ECDSA 私钥与公钥不匹配（私钥数据与公钥不一致）');
            }
            // OpenSSH openssh-key-v1 ECDSA private fields: curve, Q, d.
            return [
                sshString(Buffer.from(spec.curveName, 'ascii')),
                sshString(pub.point),
                sshString(bigIntToMpint(bufferToBigInt(dRaw))),
            ];
        }

        case 'ssh-ed25519': {
            const seedRaw = reader.readMpint('Ed25519 私钥种子');
            if (seedRaw.length === 0 || seedRaw.length > 32) {
                throw inconsistent('Ed25519 私钥种子长度无效（应为 1–32 字节）');
            }
            const seed = Buffer.concat([Buffer.alloc(32 - seedRaw.length), seedRaw]);

            // Derive the Ed25519 public key from the seed and compare.
            let derived;
            try {
                const pkcs8 = Buffer.concat([ED25519_PKCS8_PREFIX, seed]);
                const privateKey = crypto.createPrivateKey({
                    key: pkcs8,
                    format: 'der',
                    type: 'pkcs8',
                });
                const spki = crypto.createPublicKey(privateKey).export({
                    format: 'der',
                    type: 'spki',
                });
                derived = spki.subarray(spki.length - 32);
            } catch (err) {
                throw new PpkError(
                    PPK_ERROR_CODES.INCONSISTENT_KEY,
                    'Ed25519 私钥无效（无法从私钥推导公钥）',
                    { cause: err },
                );
            }
            if (!derived.equals(pub.publicKey)) {
                throw inconsistent('Ed25519 私钥与公钥不匹配（私钥数据与公钥不一致）');
            }
            // OpenSSH openssh-key-v1 Ed25519 private fields: public, secret
            // (64 bytes = 32-byte seed || 32-byte public key).
            return [
                sshString(pub.publicKey),
                sshString(Buffer.concat([seed, pub.publicKey])),
            ];
        }

        default:
            throw new PpkError(
                PPK_ERROR_CODES.UNSUPPORTED_KEY_TYPE,
                `不支持的 PPK 密钥类型「${shortValue(outer.algorithm)}」`,
            );
    }
}

/**
 * Assemble an unencrypted OpenSSH `openssh-key-v1` private key.  ssh2 1.17
 * accepts this format for RSA, DSA, ECDSA and Ed25519 keys.
 */
function buildOpenSshPrivateKey(keyType, publicBlob, privateFields, commentBytes) {
    const checkint = crypto.randomBytes(4);

    // Private section: checkint, checkint, key type, key fields, comment,
    // then padding 1..padlen so the total is a multiple of 8 bytes.
    const bodyParts = [
        sshString(Buffer.from(keyType, 'ascii')),
        ...privateFields,
        sshString(commentBytes),
    ];
    const bodyLength = bodyParts.reduce((sum, part) => sum + part.length, 8);
    const padLength = (8 - (bodyLength % 8)) % 8;
    const padding = Buffer.alloc(padLength);
    for (let i = 0; i < padLength; i += 1) padding[i] = i + 1;

    const privateSection = Buffer.concat([checkint, checkint, ...bodyParts, padding]);

    const blob = Buffer.concat([
        Buffer.from('openssh-key-v1\0', 'ascii'),
        sshString(Buffer.from('none', 'ascii')), // ciphername
        sshString(Buffer.from('none', 'ascii')), // kdfname
        sshString(Buffer.alloc(0)), // kdfoptions
        sshUInt32(1), // number of keys
        sshString(publicBlob),
        sshString(privateSection),
    ]);

    const base64 = blob.toString('base64');
    const wrapped = [];
    for (let i = 0; i < base64.length; i += 70) wrapped.push(base64.slice(i, i + 70));
    return `-----BEGIN OPENSSH PRIVATE KEY-----\n${wrapped.join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`;
}

// ---------------------------------------------------------------------------
// Output helpers
// ---------------------------------------------------------------------------

function formatOpenSshPublicKey(keyType, publicBlob, comment) {
    const base = `${keyType} ${publicBlob.toString('base64')}`;
    return comment ? `${base} ${comment}` : base;
}

function computeFingerprint(publicBlob) {
    const digest = crypto.createHash('sha256').update(publicBlob).digest('base64');
    return `SHA256:${digest.replace(/=+$/, '')}`;
}

// ---------------------------------------------------------------------------
// SSH wire / bigint helpers
// ---------------------------------------------------------------------------

function sshUInt32(value) {
    const buf = Buffer.alloc(4);
    buf.writeUInt32BE(value >>> 0, 0);
    return buf;
}

function sshString(data) {
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
    return Buffer.concat([sshUInt32(buf.length), buf]);
}

function bufferToBigInt(bytes) {
    if (!bytes || bytes.length === 0) return 0n;
    return BigInt(`0x${bytes.toString('hex')}`);
}

function bigIntToMpint(value) {
    if (value < 0n) throw new Error('Cannot encode a negative mpint');
    if (value === 0n) return Buffer.alloc(0);
    let hex = value.toString(16);
    if (hex.length % 2 !== 0) hex = `0${hex}`;
    let buf = Buffer.from(hex, 'hex');
    if ((buf[0] & 0x80) !== 0) buf = Buffer.concat([Buffer.from([0]), buf]);
    return buf;
}

function bigIntBitLength(value) {
    if (value <= 0n) return 0;
    return value.toString(2).length;
}

function gcdBigInt(a, b) {
    let x = a < 0n ? -a : a;
    let y = b < 0n ? -b : b;
    while (y !== 0n) {
        const t = x % y;
        x = y;
        y = t;
    }
    return x;
}

function lcmBigInt(a, b) {
    if (a === 0n || b === 0n) return 0n;
    return (a / gcdBigInt(a, b)) * b;
}

function modPowBigInt(base, exponent, modulus) {
    if (modulus === 1n) return 0n;
    let result = 1n;
    let b = base % modulus;
    let e = exponent;
    while (e > 0n) {
        if ((e & 1n) === 1n) result = (result * b) % modulus;
        e >>= 1n;
        b = (b * b) % modulus;
    }
    return result;
}
