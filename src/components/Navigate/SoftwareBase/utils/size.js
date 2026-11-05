// src/components/Navigate/softwareBase/utils/size.js

/**
 * 把 content_json 的字节数格式化成可读文本。
 *   < 1024        → "998 B"
 *   < 1MB         → "1.9 KB" / "128 KB"
 *   >= 1MB        → "1.2 MB"
 */
export function formatContentSize(bytes) {
    const n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n < 1024) return `${n} B`;

    const kb = n / 1024;
    if (kb < 1024) {
        return `${kb < 100 ? kb.toFixed(1) : Math.round(kb)} KB`;
    }

    const mb = kb / 1024;
    return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`;
}

export default formatContentSize;
