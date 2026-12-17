// electron/services/ssh/auth/keyLoader.js
//
// Unified SSH private-key loader.
//
// Reads a key file once, normalizes BOM/line endings, detects the format and
// returns a `privateKey` string ready to hand to `ssh2`:
//
//   * PPK (v2/v3)  -> parsed + verified + converted to OpenSSH format
//                     (see ./ppk.js).  The passphrase is consumed here.
//   * OpenSSH v1   -> returned as-is (normalized).  If it is encrypted, the
//   * PEM            caller must still pass the passphrase to ssh2.
//   * anything else -> clear KeyLoadError.
//
// This module is pure Node (no Electron, no external binaries) and never logs
// key material or passphrases.  Errors carry a `code` and never include key
// contents or the passphrase; only the file path and format metadata.
//
// Usage (e.g. inside the async connect path):
//
//   import { loadPrivateKey } from './auth/keyLoader.js';
//
//   const keyInfo = await loadPrivateKey({ keyPath, passphrase });
//   connectConfig.privateKey = keyInfo.privateKey;
//   // ssh2 ignores an extra passphrase for unencrypted/ converted keys, but
//   // encrypted OpenSSH/PEM keys still need it:
//   if (passphrase && keyInfo.format !== 'ppk') connectConfig.passphrase = passphrase;
//
// `loadPrivateKey()` is async because PPK v3 Argon2 is async.  For formats
// that need no conversion the returned promise resolves immediately.

import nodeFs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Buffer } from 'node:buffer';
import {
    isPpk,
    parsePpk,
    getPpkInfo,
    PpkError,
    PPK_ERROR_CODES,
    SUPPORTED_KEY_TYPES,
} from './ppk.js';

export {
    isPpk,
    parsePpk,
    getPpkInfo,
    PpkError,
    PPK_ERROR_CODES,
    SUPPORTED_KEY_TYPES,
};

export const KEY_LOAD_ERROR_CODES = Object.freeze({
    KEY_PATH_REQUIRED: 'KEY_PATH_REQUIRED',
    KEY_FILE_NOT_FOUND: 'KEY_FILE_NOT_FOUND',
    KEY_FILE_ACCESS_DENIED: 'KEY_FILE_ACCESS_DENIED',
    KEY_FILE_IS_DIRECTORY: 'KEY_FILE_IS_DIRECTORY',
    KEY_FILE_TOO_LARGE: 'KEY_FILE_TOO_LARGE',
    KEY_FILE_READ_FAILED: 'KEY_FILE_READ_FAILED',
    KEY_EMPTY: 'KEY_EMPTY',
    KEY_FORMAT_UNSUPPORTED: 'KEY_FORMAT_UNSUPPORTED',
    KEY_LOAD_FAILED: 'KEY_LOAD_FAILED',
});

/**
 * Error thrown by keyLoader itself (file I/O, empty file, unsupported
 * format).  PPK-specific failures are thrown as `PpkError` (see ./ppk.js)
 * with `keyPath` attached, so callers can keep using codes such as
 * `PPK_PASSPHRASE_INCORRECT` / `PPK_UNSUPPORTED_KEY_TYPE`.
 */
export class KeyLoadError extends Error {
    constructor(code, message, { cause, keyPath } = {}) {
        super(message, cause === undefined ? undefined : { cause });
        this.name = 'KeyLoadError';
        this.code = code;
        if (keyPath !== undefined) this.keyPath = keyPath;
    }
}

// A private key file should never be anywhere near this big.  The limit is a
// guard against accidentally selecting a huge file (e.g. a disk image).
const MAX_KEY_FILE_BYTES = 16 * 1024 * 1024;

const PPK_HEADER_RE = /^PuTTY-User-Key-File-\d+:/;
const OPENSSH_BEGIN = '-----BEGIN OPENSSH PRIVATE KEY-----';
// Classic PEM: PKCS#1 RSA/DSA, SEC1 EC, PKCS#8 (unencrypted or encrypted).
// Note: ssh2 1.17 parses classic RSA/DSA/EC PEM and OpenSSH format; plain
// PKCS#8 ("BEGIN PRIVATE KEY") is passed through untouched and may be
// rejected later by ssh2.  Use OpenSSH format for Ed25519/PKCS#8 keys.
const PEM_BEGIN_RE = /^-----BEGIN (?:ENCRYPTED )?(?:RSA |DSA |EC )?PRIVATE KEY-----/;

export const PRIVATE_KEY_FORMATS = Object.freeze(['ppk', 'openssh', 'pem', 'unknown']);

function toText(input) {
    if (typeof input === 'string') return input;
    if (Buffer.isBuffer(input)) return input.toString('utf8');
    if (input instanceof Uint8Array) return Buffer.from(input).toString('utf8');
    return '';
}

function stripBom(text) {
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
}

/**
 * Detect a private key format from its contents (not a path).
 *
 * @param {string|Buffer|Uint8Array} input
 * @returns {'ppk'|'openssh'|'pem'|'unknown'}
 */
export function detectPrivateKeyFormat(input) {
    if (input === null || input === undefined) return 'unknown';
    let text;
    try {
        text = stripBom(toText(input)).replace(/^\s+/, '');
    } catch {
        return 'unknown';
    }
    if (!text) return 'unknown';
    if (PPK_HEADER_RE.test(text)) return 'ppk';
    if (text.startsWith(OPENSSH_BEGIN)) return 'openssh';
    if (PEM_BEGIN_RE.test(text)) return 'pem';
    return 'unknown';
}

/**
 * Normalize text key files (BOM removed, CRLF/CR -> LF, trimmed).  Only used
 * for OpenSSH/PEM pass-through; PPK files are parsed as raw bytes so a
 * non-UTF-8 comment still matches the MAC.
 */
function normalizeKeyText(input) {
    const text = stripBom(toText(input)).replace(/\r\n?/g, '\n');
    return text.trim();
}

function expandHomeDir(keyPath) {
    if (keyPath === '~') return os.homedir();
    if (keyPath.startsWith('~/') || keyPath.startsWith('~\\')) {
        return path.join(os.homedir(), keyPath.slice(2));
    }
    return keyPath;
}

function toReadBuffer(data) {
    if (Buffer.isBuffer(data)) return data;
    if (data instanceof Uint8Array) return Buffer.from(data);
    if (typeof data === 'string') return Buffer.from(data, 'utf8');
    return null;
}

function mapFsError(err, keyPath) {
    if (err instanceof KeyLoadError) return err;
    const code = err && err.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
        return new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_FILE_NOT_FOUND,
            `私钥文件不存在: ${keyPath}`,
            { cause: err, keyPath },
        );
    }
    if (code === 'EACCES' || code === 'EPERM') {
        return new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_FILE_ACCESS_DENIED,
            `没有权限读取私钥文件: ${keyPath}`,
            { cause: err, keyPath },
        );
    }
    if (code === 'EISDIR') {
        return new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_FILE_IS_DIRECTORY,
            `私钥路径是目录而不是文件: ${keyPath}`,
            { cause: err, keyPath },
        );
    }
    return new KeyLoadError(
        KEY_LOAD_ERROR_CODES.KEY_FILE_READ_FAILED,
        `读取私钥文件失败: ${keyPath}${err && err.message ? `（${err.message}）` : ''}`,
        { cause: err, keyPath },
    );
}

async function readKeyFile(fsImpl, keyPath) {
    try {
        let data;
        if (fsImpl && fsImpl.promises && typeof fsImpl.promises.readFile === 'function') {
            data = await fsImpl.promises.readFile(keyPath);
        } else if (fsImpl && typeof fsImpl.readFileSync === 'function') {
            data = fsImpl.readFileSync(keyPath);
        } else if (fsImpl && typeof fsImpl.readFile === 'function') {
            data = await new Promise((resolve, reject) => {
                fsImpl.readFile(keyPath, (err, fileData) => {
                    if (err) reject(err);
                    else resolve(fileData);
                });
            });
        } else {
            throw new Error('fs 实现缺少 readFile / readFileSync 方法');
        }
        const buffer = toReadBuffer(data);
        if (!buffer) throw new Error('读取私钥文件返回了不支持的数据类型');
        return buffer;
    } catch (err) {
        throw mapFsError(err, keyPath);
    }
}

/**
 * Load a private key file and return a key ready for `ssh2`.
 *
 * @param {object} options
 * @param {string} options.keyPath - Path to the private key file.  A leading
 *   `~` / `~/` / `~\` is expanded to the current user's home directory.
 * @param {string|Buffer} [options.passphrase=''] - PPK passphrase.  Consumed
 *   by PPK conversion; ignored for unencrypted keys.
 * @param {typeof import('node:fs')} [options.fs] - Injectable fs for tests.
 * @returns {Promise<{
 *   privateKey: string,
 *   format: 'ppk'|'openssh'|'pem',
 *   convertedFromPpk: boolean,
 *   keyType?: string,
 *   publicKey?: string,
 *   comment?: string,
 *   ppkVersion?: 2|3,
 *   encrypted?: boolean,
 *   fingerprint?: string,
 * }>}
 * @throws {KeyLoadError|PpkError}
 */
export async function loadPrivateKey({
    keyPath,
    passphrase = '',
    fs: fsImpl,
} = {}) {
    if (typeof keyPath !== 'string' || keyPath.trim() === '') {
        throw new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_PATH_REQUIRED,
            '未提供私钥文件路径（keyPath）',
        );
    }

    const resolvedPath = expandHomeDir(keyPath);
    const fileBuffer = await readKeyFile(fsImpl || nodeFs, resolvedPath);

    if (fileBuffer.length > MAX_KEY_FILE_BYTES) {
        throw new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_FILE_TOO_LARGE,
            `私钥文件过大（${fileBuffer.length} 字节，上限 ${MAX_KEY_FILE_BYTES} 字节）: ${resolvedPath}`,
            { keyPath: resolvedPath },
        );
    }
    if (fileBuffer.length === 0 || fileBuffer.toString('utf8').trim() === '') {
        throw new KeyLoadError(
            KEY_LOAD_ERROR_CODES.KEY_EMPTY,
            `私钥文件为空: ${resolvedPath}`,
            { keyPath: resolvedPath },
        );
    }

    const format = detectPrivateKeyFormat(fileBuffer);

    if (format === 'ppk') {
        // Pass the raw bytes so a non-UTF-8 comment still matches the MAC.
        let parsed;
        try {
            parsed = await parsePpk(fileBuffer, passphrase);
        } catch (err) {
            if (err instanceof PpkError) {
                // Keep the PPK error code (e.g. PPK_PASSPHRASE_INCORRECT) and
                // attach the file path as context; no key material is added.
                err.keyPath = resolvedPath;
                throw err;
            }
            throw new KeyLoadError(
                KEY_LOAD_ERROR_CODES.KEY_LOAD_FAILED,
                `解析 PPK 私钥失败: ${resolvedPath}${err && err.message ? `（${err.message}）` : ''}`,
                { cause: err, keyPath: resolvedPath },
            );
        }
        return {
            privateKey: parsed.privateKey,
            publicKey: parsed.publicKey,
            format: 'ppk',
            keyType: parsed.keyType,
            comment: parsed.comment,
            convertedFromPpk: true,
            ppkVersion: parsed.version,
            encrypted: parsed.encrypted,
            fingerprint: parsed.fingerprint,
        };
    }

    if (format === 'openssh' || format === 'pem') {
        return {
            privateKey: normalizeKeyText(fileBuffer),
            format,
            convertedFromPpk: false,
        };
    }

    throw new KeyLoadError(
        KEY_LOAD_ERROR_CODES.KEY_FORMAT_UNSUPPORTED,
        `无法识别的私钥格式，仅支持 PuTTY PPK（v2/v3）、OpenSSH 新格式与 PEM 私钥: ${resolvedPath}`,
        { keyPath: resolvedPath },
    );
}

// Convenience alias, in case callers prefer the explicit name.
export const loadPrivateKeyFromFile = loadPrivateKey;
