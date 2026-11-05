// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/utils/hash.js

export function stableStringify(obj) {
    if (obj === null || typeof obj !== 'object') {
        return JSON.stringify(obj);
    }
    if (Array.isArray(obj)) {
        return '[' + obj.map(stableStringify).join(',') + ']';
    }
    const keys = Object.keys(obj).sort();
    return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',') + '}';
}

export async function sha256Hex(str) {
    // 直接使用浏览器/Electron 原生的 crypto 即可
    const enc = new TextEncoder();
    const data = enc.encode(str);
    const buf = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
}

export async function hashSnapshot(snapshot) {
    return sha256Hex(stableStringify(snapshot));
}