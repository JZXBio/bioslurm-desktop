// electron/services/security/credentialStore.js
//
// SSH credentials are stored encrypted at rest.
//
// Windows: a random 256-bit master key is kept in a shared location and
// protected with Windows DPAPI (CurrentUser). Every BioSlurm profile on the
// same Windows account can use the same key, which is required because
// multiple windows/profiles share one SQLite database. Secrets themselves are
// encrypted with AES-256-GCM.
//
// Legacy: rows written by the first implementation use Electron safeStorage
// (`enc:v1:`). They can still be read by the profile that wrote them and are
// migrated to `enc:v2:` when possible.
//
// Other platforms fall back to Electron safeStorage (`enc:v1:`) for now.

import { app, safeStorage } from 'electron';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

const PREFIX_V1 = 'enc:v1:';
const PREFIX_V2 = 'enc:v2:';
const MASTER_KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;

let cachedMasterKey = null;
let cachedProfileKeys = null;

export function isEncryptedSecret(value) {
    const text = value == null ? '' : String(value);
    return text.startsWith(PREFIX_V1) || text.startsWith(PREFIX_V2);
}

export function isEncryptionAvailable() {
    if (process.platform === 'win32') return true;
    try {
        return safeStorage.isEncryptionAvailable();
    } catch {
        return false;
    }
}

function masterKeyPath() {
    return path.join(app.getPath('appData'), app.getName(), 'shared', 'credential-key.bin');
}

function runDpapi(inputBase64, protect) {
    const script = protect
        ? [
            'Add-Type -AssemblyName System.Security',
            '$in=[Console]::In.ReadToEnd().Trim()',
            'if (-not $in) { exit 2 }',
            '$bytes=[Convert]::FromBase64String($in)',
            '$out=[System.Security.Cryptography.ProtectedData]::Protect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
            '[Console]::Out.Write([Convert]::ToBase64String($out))',
        ].join('; ')
        : [
            'Add-Type -AssemblyName System.Security',
            '$in=[Console]::In.ReadToEnd().Trim()',
            'if (-not $in) { exit 2 }',
            '$bytes=[Convert]::FromBase64String($in)',
            '$out=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
            '[Console]::Out.Write([Convert]::ToBase64String($out))',
        ].join('; ');

    const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
        input: inputBase64,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 20000,
    });
    if (result.error) throw new Error(`Windows 凭据保护调用失败: ${result.error.message}`);
    if (result.status !== 0) {
        const detail = String(result.stderr || '').trim().slice(0, 300);
        throw new Error(`Windows 凭据保护失败${detail ? `: ${detail}` : ''}`);
    }
    const output = String(result.stdout || '').trim();
    if (!output) throw new Error('Windows 凭据保护未返回数据');
    return output;
}

function runDpapiBatch(inputsBase64) {
    const script = [
        'Add-Type -AssemblyName System.Security',
        '$in=[Console]::In.ReadToEnd()',
        '$items=$in | ConvertFrom-Json',
        '$out=@()',
        'foreach($item in $items){',
        '  $bytes=[Convert]::FromBase64String($item)',
        '  $plain=[System.Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,[System.Security.Cryptography.DataProtectionScope]::CurrentUser)',
        '  $out += [Convert]::ToBase64String($plain)',
        '}',
        '[Console]::Out.Write(($out | ConvertTo-Json -Compress))',
    ].join('\n');
    const encodedCommand = Buffer.from(script, 'utf16le').toString('base64');
    const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], {
        input: JSON.stringify(inputsBase64),
        encoding: 'utf8',
        windowsHide: true,
        timeout: 30000,
    });
    if (result.error) throw new Error(`Windows 凭据恢复失败: ${result.error.message}`);
    if (result.status !== 0) throw new Error('Windows 凭据恢复失败');
    const parsed = JSON.parse(String(result.stdout || '[]'));
    return Array.isArray(parsed) ? parsed : [parsed];
}

function decryptChromiumV10(key, base64) {
    const blob = Buffer.from(base64, 'base64');
    const version = blob.subarray(0, 3).toString();
    if (version !== 'v10' && version !== 'v11') throw new Error('不支持的旧凭据格式');
    const nonce = blob.subarray(3, 15);
    const tag = blob.subarray(blob.length - 16);
    const ciphertext = blob.subarray(15, blob.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

// Older v1 ciphertext used Electron safeStorage, whose Chromium key lives in
// each profile's Local State. Since the SQLite DB is shared by all profiles,
// a password may be encrypted by window-2 but read from window-3. Recover all
// profile keys (DPAPI-protected) and try them before asking the user to retype.
function loadProfileKeys() {
    if (cachedProfileKeys) return cachedProfileKeys;
    cachedProfileKeys = [];

    const appData = app.getPath('appData');
    const appDir = path.join(appData, app.getName());
    const roots = [...new Set([appDir, path.join(appData, 'BioSlurm')])];
    const localStates = [];
    for (const root of roots) {
        const defaultState = path.join(root, 'Local State');
        if (fs.existsSync(defaultState)) localStates.push(defaultState);
        const profilesDir = path.join(root, 'profiles');
        try {
            for (const name of fs.readdirSync(profilesDir)) {
                const file = path.join(profilesDir, name, 'Local State');
                if (fs.existsSync(file)) localStates.push(file);
            }
        } catch { /* no profiles directory */ }
    }

    const protectedKeys = [];
    for (const file of localStates) {
        try {
            const json = JSON.parse(fs.readFileSync(file, 'utf8'));
            const encoded = json?.os_crypt?.encrypted_key;
            if (!encoded) continue;
            const raw = Buffer.from(encoded, 'base64');
            if (raw.subarray(0, 5).toString() !== 'DPAPI') continue;
            protectedKeys.push(raw.subarray(5).toString('base64'));
        } catch { /* ignore bad Local State */ }
    }
    if (!protectedKeys.length) return cachedProfileKeys;

    try {
        const plainKeys = runDpapiBatch(protectedKeys);
        cachedProfileKeys = plainKeys
            .map((value) => Buffer.from(value, 'base64'))
            .filter((key) => key.length === 32);
    } catch (error) {
        console.warn('[credentials] 旧 profile 密钥恢复失败:', error.message);
    }
    return cachedProfileKeys;
}


function loadOrCreateMasterKey() {
    if (cachedMasterKey) return cachedMasterKey;

    const keyFile = masterKeyPath();
    try {
        const protectedBase64 = fs.readFileSync(keyFile, 'utf8').trim();
        const plainBase64 = runDpapi(protectedBase64, false);
        const key = Buffer.from(plainBase64, 'base64');
        if (key.length !== MASTER_KEY_BYTES) throw new Error('共享凭据密钥长度无效');
        cachedMasterKey = key;
        return cachedMasterKey;
    } catch (error) {
        if (error.code !== 'ENOENT') {
            throw new Error(`无法读取共享凭据密钥，请重新输入密码（${error.message}）`);
        }
    }

    fs.mkdirSync(path.dirname(keyFile), { recursive: true });
    const key = crypto.randomBytes(MASTER_KEY_BYTES);
    const protectedBase64 = runDpapi(key.toString('base64'), true);
    try {
        fs.writeFileSync(keyFile, protectedBase64, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        cachedMasterKey = key;
        return cachedMasterKey;
    } catch (error) {
        if (error.code !== 'EEXIST') {
            throw new Error(`无法创建共享凭据密钥: ${error.message}`);
        }
    }

    // Another window/profile won the race to create the shared key.
    const existingProtected = fs.readFileSync(keyFile, 'utf8').trim();
    const existingKey = Buffer.from(runDpapi(existingProtected, false), 'base64');
    if (existingKey.length !== MASTER_KEY_BYTES) throw new Error('共享凭据密钥长度无效');
    cachedMasterKey = existingKey;
    return cachedMasterKey;
}

function encryptWithMasterKey(plaintext) {
    const key = loadOrCreateMasterKey();
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${PREFIX_V2}${Buffer.concat([iv, tag, ciphertext]).toString('base64')}`;
}

function decryptWithMasterKey(value, fieldLabel) {
    const key = loadOrCreateMasterKey();
    try {
        const buffer = Buffer.from(value.slice(PREFIX_V2.length), 'base64');
        if (buffer.length < IV_BYTES + TAG_BYTES) throw new Error('密文长度无效');
        const iv = buffer.subarray(0, IV_BYTES);
        const tag = buffer.subarray(IV_BYTES, IV_BYTES + TAG_BYTES);
        const ciphertext = buffer.subarray(IV_BYTES + TAG_BYTES);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    } catch {
        throw new Error(`${fieldLabel}无法解密，请重新输入密码。`);
    }
}

function decryptLegacySafeStorage(value, fieldLabel) {
    const encoded = value.slice(PREFIX_V1.length);
    if (safeStorage.isEncryptionAvailable()) {
        try {
            return safeStorage.decryptString(Buffer.from(encoded, 'base64'));
        } catch { /* try the shared profile-key recovery below */ }
    }

    if (process.platform === 'win32') {
        const profileKeys = loadProfileKeys();
        for (const key of profileKeys) {
            try {
                return decryptChromiumV10(key, encoded);
            } catch { /* wrong profile key */ }
        }
    }

    throw new Error(`${fieldLabel}无法解密，请重新输入密码。`);
}

export function encryptSecret(value) {
    const text = value == null ? '' : String(value);
    if (!text) return '';
    if (isEncryptedSecret(text)) return text;

    if (process.platform === 'win32') {
        return encryptWithMasterKey(text);
    }

    if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全凭据存储，无法保存密码。');
    }
    return `${PREFIX_V1}${safeStorage.encryptString(text).toString('base64')}`;
}

export function decryptSecret(value, fieldLabel = 'SSH 凭据') {
    const text = value == null ? '' : String(value);
    if (!text) return '';
    if (text.startsWith(PREFIX_V2)) return decryptWithMasterKey(text, fieldLabel);
    if (text.startsWith(PREFIX_V1)) return decryptLegacySafeStorage(text, fieldLabel);
    // Legacy plaintext rows are still usable until migrated.
    return text;
}
