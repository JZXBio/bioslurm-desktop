// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/utils/naming.js

export const VAR_PREFIX = 'v_';
export const PH_PREFIX = 'p_';

// 占位符前缀按类型：自由字符串 p，执行前手动选择 s，执行时自动匹配 a
export const PH_PREFIX_BY_MODE = {
    free: 'p_',
    pre_select: 's_',
    auto_match: 'a_',
};

export function phPrefixOf(mode) {
    const m = String(mode || 'free');
    return PH_PREFIX_BY_MODE[m] || PH_PREFIX;
}

// 从任意前缀的名字里取数字（p_1 / s_3 / a_12 都为 1/3/12）
export function phNumber(name) {
    const m = /^[a-z]+_(\d+)$/i.exec(String(name || ''));
    return m ? parseInt(m[1], 10) : NaN;
}

// 占位符数字全局唯一：p_ / s_ / a_ 共用同一套编号。
export function collectUsedPlaceholderNumbers(placeholders, excludeId = null) {
    const used = new Set();
    for (const p of placeholders || []) {
        if (!p || (excludeId != null && p.id === excludeId)) continue;
        const n = phNumber(p.name);
        if (Number.isInteger(n) && n > 0) used.add(n);
    }
    return used;
}

export function nextPlaceholderNumber(placeholders, excludeId = null) {
    const used = collectUsedPlaceholderNumbers(placeholders, excludeId);
    let n = 1;
    while (used.has(n)) n += 1;
    return n;
}

// 改类型时优先保留原数字；数字已被别的占位符占用时，才补最小的空号。
export function makeUniquePlaceholderName(placeholders, mode, preferredNumber = NaN, excludeId = null) {
    const used = collectUsedPlaceholderNumbers(placeholders, excludeId);
    let n = Number.isInteger(preferredNumber) && preferredNumber > 0 && !used.has(preferredNumber)
        ? preferredNumber
        : null;
    if (n === null) {
        n = 1;
        while (used.has(n)) n += 1;
    }
    return `${phPrefixOf(mode)}${n}`;
}

export function wrapPh(name) {
    return `[${name}]`;
}

export function indexToLetters(index) {
    let n = Math.max(0, index) + 1;
    let s = '';
    while (n > 0) {
        n -= 1;
        s = String.fromCharCode(65 + (n % 26)) + s;
        n = Math.floor(n / 26);
    }
    return s;
}

export function computeLineNo(text, offset) {
    const t = String(text || '');
    const pos = Math.max(0, Math.min(offset | 0, t.length));
    let line = 1;
    for (let i = 0; i < pos; i++) {
        if (t[i] === '\n') line++;
    }
    return line;
}

export function makeVarName(lineNo, letters) {
    return `${VAR_PREFIX}${lineNo}${letters}`;
}

export function makePhName(index) {
    return `${PH_PREFIX}${index}`;
}

export function recomputeVarNames(text, tags) {
    const t = String(text || '');
    const list = Array.isArray(tags) ? tags : [];

    const targets = [];
    for (const tag of list) {
        if (tag.type !== 'param_var') continue;
        if (!(tag.start >= 0 && tag.end > tag.start)) continue;
        targets.push(tag);
    }

    targets.sort((a, b) => {
        const la = computeLineNo(t, a.start);
        const lb = computeLineNo(t, b.start);
        if (la !== lb) return la - lb;
        return a.start - b.start;
    });

    const nextNameById = new Map();
    const renameMap = {};

    let curLine = -1;
    let seqInLine = 0;

    for (const tag of targets) {
        const line = computeLineNo(t, tag.start);
        if (line !== curLine) {
            curLine = line;
            seqInLine = 0;
        }
        const letters = indexToLetters(seqInLine);
        const newName = makeVarName(line, letters);
        seqInLine++;

        const oldName = tag.var_name || '';
        if (oldName && oldName !== newName) {
            renameMap[oldName] = newName;
        }
        nextNameById.set(tag.id, newName);
    }

    const newTags = list.map((tag) => {
        if (!nextNameById.has(tag.id)) return tag;
        const newName = nextNameById.get(tag.id);
        if (tag.var_name === newName) return tag;
        return { ...tag, var_name: newName };
    });

    return { tags: newTags, renameMap };
}

// ============================================================
// 🔥 占位符命名（只分配 name，不再维护 start/end）
//   start/end 是历史遗留字段，保留但不再使用
//   "是否真占位符"由 param_var.defaultValue.ranges 判定
// ============================================================
export function recomputePlaceholderNames(text, placeholders) {
    const list = Array.isArray(placeholders) ? placeholders : [];

    if (list.length === 0) {
        return { text: String(text || ''), placeholders: list, renameMap: {} };
    }

    const usedNumbers = new Set();
    for (const p of list) {
        const num = phNumber(p.name);
        if (!isNaN(num)) usedNumbers.add(num);
    }

    const nextNameById = new Map();
    const renameMap = {};

    for (const p of list) {
        const num = phNumber(p.name);
        const wantPrefix = phPrefixOf(p.mode);
        if (!isNaN(num)) {
            // 已有名字：保留数字，字母按当前类型
            const newName = `${wantPrefix}${num}`;
            nextNameById.set(p.id, newName);
            if (p.name !== newName) renameMap[p.id] = newName;
        } else {
            let findNum = 1;
            while (usedNumbers.has(findNum)) findNum++;
            usedNumbers.add(findNum);
            const newName = `${wantPrefix}${findNum}`;
            nextNameById.set(p.id, newName);
            renameMap[p.id] = newName;
        }
    }

    // 🔥 只更新 name，start/end 保留原值（不再 indexOf）
    const newPlaceholders = list.map((p) => {
        const name = nextNameById.get(p.id);
        if (p.name === name) return p;
        return { ...p, name };
    });

    return { text: String(text || ''), placeholders: newPlaceholders, renameMap };
}

export function findPlaceholderPositions(text, placeholders) {
    // 历史 API 兼容：不再做 indexOf 扫描
    return Array.isArray(placeholders) ? placeholders : [];
}

const L_MIN = 10;
const L_MAX = 60;

function clampL(l) {
    const n = typeof l === 'number' ? l : 50;
    return Math.max(L_MIN, Math.min(L_MAX, n));
}

export function normalizeColor(c, fallbackHue = 0) {
    if (c && typeof c === 'object' && typeof c.h === 'number') {
        return {
            h: ((c.h % 360) + 360) % 360,
            s: typeof c.s === 'number' ? Math.max(0, Math.min(100, c.s)) : 95,
            l: clampL(c.l),
        };
    }
    if (typeof c === 'number' && !isNaN(c)) {
        return { h: ((c % 360) + 360) % 360, s: 95, l: 50 };
    }
    return { h: ((fallbackHue % 360) + 360) % 360, s: 95, l: 50 };
}

export function colorToCss(c) {
    const col = normalizeColor(c);
    return `hsl(${col.h} ${col.s}% ${col.l}%)`;
}

const PRESET_HUES = [0, 30, 120, 210, 265, 330, 55, 175, 300, 15, 180, 240];

export function presetColorAt(index) {
    const safeIndex = Math.max(0, (parseInt(index, 10) || 0) - 1);
    const h = PRESET_HUES[safeIndex % PRESET_HUES.length];
    return { h, s: 95, l: 50 };
}

export function randomSaturatedColor() {
    return {
        h: Math.floor(Math.random() * 360),
        s: 95,
        l: 30 + Math.random() * 25,
    };
}