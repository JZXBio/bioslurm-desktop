// electron/services/security/credentialStore.js
//
// Encrypts secrets that must be persisted for SSH connections (passwords and
// private-key passphrases) with Electron safeStorage. On Windows this is
// backed by DPAPI, so the ciphertext is bound to the current Windows user.
//
// Stored format: enc:v1:<base64>. Rows written by older versions are plain
// text and remain readable until migrated on startup.

import { safeStorage } from 'electron';

const PREFIX = 'enc:v1:';

export function isEncryptedSecret(value) {
    return typeof value === 'string' && value.startsWith(PREFIX);
}

export function isEncryptionAvailable() {
    try {
        return safeStorage.isEncryptionAvailable();
    } catch {
        return false;
    }
}

export function encryptSecret(value) {
    const text = value == null ? '' : String(value);
    if (!text) return '';
    if (isEncryptedSecret(text)) return text;
    if (!isEncryptionAvailable()) {
        throw new Error('当前系统不支持安全凭据存储，无法保存密码；请检查系统密钥环/凭据服务后重试。');
    }
    const encrypted = safeStorage.encryptString(text);
    return `${PREFIX}${encrypted.toString('base64')}`;
}

export function decryptSecret(value, fieldLabel = 'SSH 凭据') {
    const text = value == null ? '' : String(value);
    if (!text) return '';
    // Legacy plaintext rows are still usable until migrated.
    if (!isEncryptedSecret(text)) return text;
    if (!isEncryptionAvailable()) {
        throw new Error('当前系统无法解密已保存的凭据，请重新输入密码。');
    }
    try {
        return safeStorage.decryptString(Buffer.from(text.slice(PREFIX.length), 'base64'));
    } catch {
        throw new Error(`${fieldLabel}无法解密，可能来自其他 Windows 用户或设备，请重新输入密码。`);
    }
}
