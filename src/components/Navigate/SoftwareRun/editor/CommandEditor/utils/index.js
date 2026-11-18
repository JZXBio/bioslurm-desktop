// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/utils/index.js
export * from './naming';

// ============================================================
// 文本 diff
// ============================================================
export function computeDiff(oldText, newText) {
    const oldLen = oldText.length;
    const newLen = newText.length;
    let prefix = 0;
    const minLen = Math.min(oldLen, newLen);
    while (prefix < minLen && oldText[prefix] === newText[prefix]) prefix++;
    let suffix = 0;
    while (
        suffix < (minLen - prefix) &&
        oldText[oldLen - 1 - suffix] === newText[newLen - 1 - suffix]
    ) {
        suffix++;
    }
    return {
        deletedStart: prefix,
        deletedEnd: oldLen - suffix,
        insertedLen: newLen - prefix - suffix,
    };
}

// ============================================================
// 根据 diff 更新 tag range
// ============================================================
export function updateTagRange(tag, diff) {
    const { deletedStart, deletedEnd, insertedLen } = diff;
    const delta = insertedLen - (deletedEnd - deletedStart);

    const tagStart = tag.start;
    const tagEnd = tag.end;

    // 1. 删除 / 替换：与 tag 有交集 → 失效
    if (deletedEnd > deletedStart) {
        const overlapStart = Math.max(tagStart, deletedStart);
        const overlapEnd = Math.min(tagEnd, deletedEnd);
        if (overlapEnd > overlapStart) {
            return null;
        }
    } else {
        // 2. 纯插入：严格在 tag 内部 → 失效
        const pos = deletedStart;
        if (pos > tagStart && pos < tagEnd) {
            return null;
        }
    }

    // 3. 区间外改动：按偏移调整
    if (tagEnd <= deletedStart) {
        return { start: tagStart, end: tagEnd };
    }
    if (tagStart >= deletedEnd) {
        return { start: tagStart + delta, end: tagEnd + delta };
    }

    return null;
}

// ============================================================
// 占位符出现位置
//   - 只有记录在 ranges 里的 [p_x] 才是真正插入的占位符
//   - 手输的同名 token 没有 range，不会渲染
// ============================================================
export function ensurePlaceholderRanges(text, placeholders) {
    return (placeholders || []).map((p) => {
        if (!p) return p;
        if (Array.isArray(p.ranges)) return p;
        return { ...p, ranges: [] };
    });
}

export function updatePlaceholderRanges(placeholders, diff, text) {
    const source = String(text || '');
    return (placeholders || []).map((p) => {
        if (!p || !Array.isArray(p.ranges) || p.ranges.length === 0) return p;
        const token = `[${p.name}]`;
        const ranges = p.ranges
            .map((range) => updateTagRange(range, diff))
            .filter((range) => range && source.slice(range.start, range.end) === token);
        return { ...p, ranges };
    });
}

export function ensureResourceRanges(text, ranges) {
    return Array.isArray(ranges) ? ranges : [];
}

export function updateResourceRanges(ranges, diff, text) {
    if (!Array.isArray(ranges) || ranges.length === 0) return ranges;
    const source = String(text || '');
    return ranges
        .map((range) => {
            const shifted = updateTagRange(range, diff);
            if (!shifted) return null;
            const token = `{{${range.name}}}`;
            return source.slice(shifted.start, shifted.end) === token
                ? { ...range, ...shifted }
                : null;
        })
        .filter(Boolean);
}

// ============================================================
// 字符边界
// ============================================================
export function isBoundaryChar(ch) {
    return /\s/.test(ch);
}

// ============================================================
// 行信息
// ============================================================
export function computeLineInfo(text) {
    const lines = [];
    let pos = 0;
    for (const raw of text.split('\n')) {
        const lineStart = pos;
        const lineEnd = pos + raw.length;
        const isComment = raw.trimStart().startsWith('#');
        lines.push({ start: lineStart, end: lineEnd, isComment });
        pos = lineEnd + 1;
    }
    return lines;
}

export function selectionTouchesCommentLine(lines, start, end) {
    if (start >= end) return false;
    for (const line of lines) {
        if (!line.isComment) continue;
        if (start < line.end && end > line.start) return true;
    }
    return false;
}

export function overlapsAnyArgGroup(tags, start, end) {
    return tags.some(t => t.type === 'arg_group' && start < t.end && end > t.start);
}

// ============================================================
// 单字段校验
// ============================================================
export function validateSingleField({ text, start, end, lines }) {
    if (start === end) return false;
    const raw = text.substring(start, end);
    const leading = raw.match(/^\s*/)[0].length;
    const trailing = raw.match(/\s*$/)[0].length;
    const realStart = start + leading;
    const realEnd = end - trailing;
    if (realEnd <= realStart) return false;

    const trimmed = text.substring(realStart, realEnd);
    if (/\s/.test(trimmed)) return false;
    if (selectionTouchesCommentLine(lines, realStart, realEnd)) return false;

    const before = realStart === 0 ? '\n' : text[realStart - 1];
    const after = realEnd >= text.length ? '\n' : text[realEnd];
    return isBoundaryChar(before) && isBoundaryChar(after);
}

// ============================================================
// 参数组校验
// ============================================================
export function validateArgGroup({ text, start, end, lines, tags }) {
    if (start === end) return false;
    const raw = text.substring(start, end);
    const leading = raw.match(/^\s*/)[0].length;
    const trailing = raw.match(/\s*$/)[0].length;
    const realStart = start + leading;
    const realEnd = end - trailing;
    if (realEnd <= realStart) return false;

    const trimmed = text.substring(realStart, realEnd);
    if (/\n/.test(trimmed)) return false;
    if (selectionTouchesCommentLine(lines, realStart, realEnd)) return false;
    if (overlapsAnyArgGroup(tags, realStart, realEnd)) return false;

    const before = realStart === 0 ? '\n' : text[realStart - 1];
    const after = realEnd >= text.length ? '\n' : text[realEnd];
    return isBoundaryChar(before) && isBoundaryChar(after);
}

// ============================================================
// 🔥 defaultValue 工具
//   defaultValue: { text: "...", ranges: [{ name, start, end }] }
// ============================================================

/**
 * 把任意形态的 defaultValue 归一化为 { text, ranges }
 *   - 字符串 → { text: 字符串, ranges: [] }（老数据，手打的 [p_x] 不渲染）
 *   - { text, ranges } → 深拷贝返回
 *   - null/undefined → { text: '', ranges: [] }
 */
export function normalizeDefaultValue(v) {
    if (v == null) {
        return { text: '', ranges: [] };
    }
    if (typeof v === 'string') {
        return { text: v, ranges: [] };
    }
    if (typeof v === 'object') {
        const text = typeof v.text === 'string' ? v.text : '';
        const ranges = Array.isArray(v.ranges)
            ? v.ranges
                .filter(r => r && typeof r.name === 'string' && typeof r.start === 'number' && typeof r.end === 'number')
                .map(r => ({ name: r.name, start: r.start, end: r.end }))
            : [];
        return { text, ranges };
    }
    return { text: '', ranges: [] };
}

/**
 * 深拷贝 defaultValue
 */
export function cloneDefaultValue(v) {
    const n = normalizeDefaultValue(v);
    return {
        text: n.text,
        ranges: n.ranges.map(r => ({ ...r })),
    };
}

/**
 * 在 defaultValue 文本的 insertPos 处插入一段字符串
 *   - 新插入文本里的 [p_x] 会加入 ranges（相对插入点偏移）
 *   - 已有的 ranges 走 diff 平移
 * 返回新的 defaultValue
 */
export function insertIntoDefaultValue(prevDefaultValue, insertPos, insertedText) {
    const prev = normalizeDefaultValue(prevDefaultValue);
    const insertStr = String(insertedText || '');
    const pos = Math.max(0, Math.min(insertPos | 0, prev.text.length));

    const newText = prev.text.slice(0, pos) + insertStr + prev.text.slice(pos);
    const diff = { deletedStart: pos, deletedEnd: pos, insertedLen: insertStr.length };

    // 1. 已有的 ranges 走 diff 平移 + 文本校验
    let newRanges = prev.ranges
        .map(r => {
            const shifted = updateTagRange({ start: r.start, end: r.end }, diff);
            if (!shifted) return null;
            if (shifted.end <= shifted.start) return null;
            const expected = `[${r.name}]`;
            if (newText.slice(shifted.start, shifted.end) !== expected) return null;
            return { name: r.name, start: shifted.start, end: shifted.end };
        })
        .filter(Boolean);

    // 2. 新插入的 [p_x] 加入 ranges
    {
        const re = /\[([A-Za-z0-9_]+)\]/g;
        let m;
        while ((m = re.exec(insertStr)) !== null) {
            const start = pos + m.index;
            const end = start + m[0].length;
            // 去重：如果已有同范围，跳过
            if (newRanges.some(r => r.start === start && r.end === end)) continue;
            newRanges.push({ name: m[1], start, end });
        }
    }

    return { text: newText, ranges: newRanges };
}

/**
 * 在 defaultValue 文本里删除 [from, to) 区间
 *   - 已有 ranges 走 diff 平移 + 文本校验
 * 返回新的 defaultValue
 */
export function deleteFromDefaultValue(prevDefaultValue, from, to) {
    const prev = normalizeDefaultValue(prevDefaultValue);
    const start = Math.max(0, Math.min(from | 0, prev.text.length));
    const end = Math.max(start, Math.min(to | 0, prev.text.length));
    if (start === end) return { text: prev.text, ranges: prev.ranges.map(r => ({ ...r })) };

    const newText = prev.text.slice(0, start) + prev.text.slice(end);
    const diff = { deletedStart: start, deletedEnd: end, insertedLen: 0 };

    const newRanges = prev.ranges
        .map(r => {
            const shifted = updateTagRange({ start: r.start, end: r.end }, diff);
            if (!shifted) return null;
            if (shifted.end <= shifted.start) return null;
            const expected = `[${r.name}]`;
            if (newText.slice(shifted.start, shifted.end) !== expected) return null;
            return { name: r.name, start: shifted.start, end: shifted.end };
        })
        .filter(Boolean);

    return { text: newText, ranges: newRanges };
}

// ============================================================
// 深拷贝 formData
// ============================================================
// ============================================================
// 深拷贝 formData
// ============================================================
export function cloneFormData(data) {
    return {
        ...data,
        tags: data.tags.map(t => {
            const base = { ...t };
            if (t.type === 'param_var') {
                base.defaultValue = cloneDefaultValue(t.defaultValue);
                if (t.dataFlow) base.dataFlow = { ...t.dataFlow };
            }
            return base;
        }),
        // 🔥 列表项深拷贝（value 是 { text, ranges }）
        inputList: (data.inputList || []).map(cloneListItem),
        outputList: (data.outputList || []).map(cloneListItem),
        scripts: (data.scripts || []).map(x => ({ ...x })),
        resources: data.resources ? { ...data.resources } : {},
        resourceRanges: Array.isArray(data.resourceRanges) ? data.resourceRanges.map(r => ({ ...r })) : data.resourceRanges,
        placeholders: (data.placeholders || []).map(x => ({
            ...x,
            color: x.color ? { ...x.color } : x.color,
            choices: Array.isArray(x.choices) ? [...x.choices] : x.choices,
            ranges: Array.isArray(x.ranges) ? x.ranges.map(r => ({ ...r })) : x.ranges,
        })),
    };
}

function cloneListItem(item) {
    if (!item || typeof item !== 'object') return item;
    if (item.type === 'var') return { ...item };
    const v = item.value;
    if (v && typeof v === 'object' && typeof v.text === 'string') {
        return {
            ...item,
            value: {
                text: v.text,
                ranges: Array.isArray(v.ranges)
                    ? v.ranges.map(r => ({ ...r }))
                    : [],
            },
        };
    }
    return { ...item };
}

// ============================================================
// 从 tags 派生变量列表
//   defaultValue 序列化为纯文本（执行时用）
// ============================================================
export function deriveVariables(tags) {
    const seen = new Set();
    const vars = [];
    for (const t of tags) {
        if (t.type !== 'param_var' || !t.var_name) continue;
        if (seen.has(t.var_name)) continue;
        seen.add(t.var_name);
        const dv = normalizeDefaultValue(t.defaultValue);
        vars.push({
            key: t.var_name,
            default: dv.text,
            options: Array.isArray(t.options) ? t.options : [],
            dataFlow: t.dataFlow || { input: false, output: false },
        });
    }
    return vars;
}

// ============================================================
// 命名 + 颜色相关（统一从 naming.js 重新导出）
// ============================================================
export {
    VAR_PREFIX,
    PH_PREFIX,
    indexToLetters,
    computeLineNo,
    makeVarName,
    makePhName,
    recomputeVarNames,
    recomputePlaceholderNames,
    findPlaceholderPositions,
    normalizeColor,
    colorToCss,
    randomSaturatedColor,
    presetColorAt,
} from './naming';

// ============================================================
// 旧 API 兼容（已弃用）
// ============================================================
export const PLACEHOLDER_NAMES = [];
export const MAX_PLACEHOLDERS = 0;
export const PLACEHOLDER_LETTERS = [];

export function generateVarName() {
    return '';
}

export function generatePlaceholderName() {
    return null;
}

export function findPlaceholderNamesInText() {
    return new Set();
}

// ============================================================
// normalize
// ============================================================
export { normalizeTag, normalizeInitialContent } from './normalize';