// electron/modules/transfer/services/nameSanitizer.js
import path from 'path';

// ============================================================
// 平台能力表
// ============================================================
const PLATFORM_RULES = {
    win: {
        illegalChars: /[<>:"/\\|?*\x00-\x1f]/g,
        charMap: {
            '<': '＜', '>': '＞', ':': '：', '"': '＂',
            '/': '／', '\\': '＼', '|': '｜',
            '?': '？', '*': '＊',
        },
        reservedNames: new Set([
            'CON', 'PRN', 'AUX', 'NUL',
            'COM1', 'COM2', 'COM3', 'COM4', 'COM5',
            'COM6', 'COM7', 'COM8', 'COM9',
            'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5',
            'LPT6', 'LPT7', 'LPT8', 'LPT9',
        ]),
        stripTrailing: /[. ]+$/,
        caseSensitive: false,
        maxPathLen: 250,        // 保守值，留出 .part 后缀空间
        maxComponentLen: 255,
    },
    linux: {
        // Linux 只禁 NUL 和 /（Windows 源不会产生，防御性处理）
        illegalChars: /[\x00/]/g,
        charMap: {
            '\x00': '_',
            '/': '_',
        },
        reservedNames: null,
        stripTrailing: null,
        caseSensitive: true,
        maxPathLen: 4000,
        maxComponentLen: 255,
    },
};

// ============================================================
// 判断本地平台
// ============================================================
export function getLocalPlatform() {
    return process.platform === 'win32' ? 'win' : 'linux';
}

// ============================================================
// 净化单个文件名组件
// ============================================================
export function sanitizeFileNameComponent(rawName, platform) {
    const rules = PLATFORM_RULES[platform] || PLATFORM_RULES.linux;
    let name = String(rawName || '');
    const reasons = [];

    // 1. 非法字符替换
    if (rules.illegalChars.test(name)) {
        rules.illegalChars.lastIndex = 0;
        name = name.replace(rules.illegalChars, (ch) => {
            return rules.charMap[ch] || '_';
        });
        reasons.push(`${platform}-illegal-chars`);
    }

    // 2. 去尾点/尾空格（只有 Windows 需要）
    if (rules.stripTrailing && rules.stripTrailing.test(name)) {
        const trimmed = name.replace(rules.stripTrailing, '');
        if (trimmed !== name) {
            name = trimmed;
            reasons.push('trailing-dot-space');
        }
    }

    // 3. 空名兜底
    if (!name) {
        name = '_';
        reasons.push('empty');
    }

    // 4. Windows 保留名
    if (rules.reservedNames) {
        const base = name.split('.')[0].toUpperCase();
        if (rules.reservedNames.has(base)) {
            name = `_${name}`;
            reasons.push('reserved-name');
        }
    }

    // 5. 单组件长度限制
    if (name.length > rules.maxComponentLen) {
        const dot = name.lastIndexOf('.');
        const ext = dot > 0 ? name.slice(dot) : '';
        const base = dot > 0 ? name.slice(0, dot) : name;
        name = base.slice(0, rules.maxComponentLen - ext.length) + ext;
        reasons.push('component-too-long');
    }

    return { name, changed: reasons.length > 0, reasons };
}

// ============================================================
// 净化整个相对路径（逐段净化）
// 返回 { relPath, changed, reasons }
// ============================================================
export function sanitizeRelativePath(rawRelPath, platform) {
    const parts = String(rawRelPath || '').split(/[\\/]/).filter(Boolean);

    const outParts = [];
    const allReasons = [];
    let changed = false;

    for (const part of parts) {
        const r = sanitizeFileNameComponent(part, platform);
        outParts.push(r.name);
        if (r.changed) {
            changed = true;
            allReasons.push(...r.reasons);
        }
    }

    return {
        relPath: outParts.join('/'),
        changed,
        reasons: [...new Set(allReasons)],
    };
}

// ============================================================
// 平台感知的"目标路径 key"，用于冲突检测
//   Windows → 全部小写（不区分大小写）
//   Linux   → 保留原样（区分大小写）
// ============================================================
export function makePathKey(relPath, platform) {
    const rules = PLATFORM_RULES[platform] || PLATFORM_RULES.linux;
    const normalized = String(relPath || '').replace(/\\/g, '/');
    return rules.caseSensitive ? normalized : normalized.toLowerCase();
}

// ============================================================
// 判断路径总长度是否超限
// ============================================================
export function isPathTooLong(fullPath, platform) {
    const rules = PLATFORM_RULES[platform] || PLATFORM_RULES.linux;
    return fullPath.length > rules.maxPathLen;
}

// ============================================================
// 给文件名加序号：(2)、(3)...
//   a.txt → a(2).txt → a(3).txt
// ============================================================
export function appendIndex(fileName, index) {
    const dot = fileName.lastIndexOf('.');
    // 隐藏文件（.bashrc）不拆扩展名
    if (dot <= 0) {
        return `${fileName}(${index})`;
    }
    const base = fileName.slice(0, dot);
    const ext = fileName.slice(dot);
    return `${base}(${index})${ext}`;
}