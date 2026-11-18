// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/utils.js
import { buildPhStyle } from '../../utils/placeholderStyle';

// 🔥 改成极简短标记 [p_1]
export const wrapPh = (name) => `[${name}]`;
export const PH_TOKEN_RE = /\[([A-Za-z0-9_]+)\]/g;

// ============================================================
// contentEditable ↔ { text, ranges }
// ============================================================

export function tokenizeDefaultValue(str) {
    const text = String(str || '');
    const parts = [];
    let lastIndex = 0;
    PH_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = PH_TOKEN_RE.exec(text)) !== null) {
        const start = m.index;
        const end = m.index + m[0].length;
        if (start > lastIndex) {
            parts.push({ type: 'text', text: text.slice(lastIndex, start) });
        }
        parts.push({ type: 'ph', name: m[1], token: text.slice(start, end) });
        lastIndex = end;
    }
    if (lastIndex < text.length) {
        parts.push({ type: 'text', text: text.slice(lastIndex) });
    }
    return parts;
}

export function makePhSpan(name, phColorMap) {
    const span = document.createElement('span');
    span.setAttribute('contenteditable', 'false');
    span.setAttribute('data-ph', name);
    span.textContent = name;

    const colorCss = (phColorMap && phColorMap[name]) || '#9ca3af';

    const styleObj = buildPhStyle(colorCss, {
        fontSize: 10,
        height: 16,
        padding: '0 4px',
        border: '1px solid #333',
    });

    Object.assign(span.style, styleObj);
    return span;
}

export function placeCaretAtEnd(el) {
    if (!el) return;
    const range = document.createRange();
    const sel = window.getSelection();
    range.selectNodeContents(el);
    range.collapse(false);
    sel.removeAllRanges();
    sel.addRange(range);
}

/**
 * 在光标位置插入一个 [p_name] 占位符 span
 * 返回 true 表示成功
 */
/** 记录当前选区在元素内的字符偏移（只算 DOM 文本，含占位符名字） */
export function getSelectionOffsets(el) {
    const sel = window.getSelection();
    if (!el || !sel || sel.rangeCount === 0) return null;
    const r = sel.getRangeAt(0);
    if (!el.contains(r.startContainer) || !el.contains(r.endContainer)) return null;
    const count = (container, offset) => {
        const pre = document.createRange();
        pre.selectNodeContents(el);
        pre.setEnd(container, offset);
        return pre.toString().length;
    };
    return { start: count(r.startContainer, r.startOffset), end: count(r.endContainer, r.endOffset) };
}

/** 按字符偏移恢复选区（start === end 时是光标），失败返回 false */
export function setSelectionOffsets(el, offsets) {
    if (!el || !offsets) return false;
    const { start, end } = offsets;
    const findNode = (target) => {
        let remaining = Math.max(0, target);
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
        let node;
        while ((node = walker.nextNode())) {
            const len = node.textContent.length;
            if (remaining <= len) return { node, offset: remaining };
            remaining -= len;
        }
        return null;
    };
    const a = findNode(start);
    const b = findNode(end);
    if (!a || !b) return false;
    const range = document.createRange();
    range.setStart(a.node, a.offset);
    range.setEnd(b.node, b.offset);
    const sel = window.getSelection();
    if (!sel) return false;
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
}

export function insertPhSpanAtCaret(el, name, phColorMap) {
    if (!el) return false;
    const span = makePhSpan(name, phColorMap);
    const sel = window.getSelection();
    let range = null;
    if (sel && sel.rangeCount > 0) {
        const r = sel.getRangeAt(0);
        if (el.contains(r.commonAncestorContainer)) {
            range = r.cloneRange();
        }
    }
    if (!range) {
        el.appendChild(span);
        const range2 = document.createRange();
        range2.setStartAfter(span);
        range2.collapse(true);
        if (sel) {
            sel.removeAllRanges();
            sel.addRange(range2);
        }
        return true;
    }
    range.deleteContents();
    range.insertNode(span);
    const rangeAfter = document.createRange();
    rangeAfter.setStartAfter(span);
    rangeAfter.collapse(true);
    sel.removeAllRanges();
    sel.addRange(rangeAfter);
    return true;
}

/**
 * DOM → { text, ranges }
 *   - span[data-ph] → 占位符，进 ranges
 *   - 其他文本节点 → 纯文本
 */
export function domToValue(el) {
    if (!el) return { text: '', ranges: [] };
    let text = '';
    const ranges = [];

    for (const node of Array.from(el.childNodes)) {
        if (node.nodeType === Node.TEXT_NODE) {
            text += node.textContent || '';
        } else if (node.nodeType === Node.ELEMENT_NODE) {
            if (node.hasAttribute && node.hasAttribute('data-ph')) {
                const name = node.getAttribute('data-ph') || '';
                const token = `[${name}]`;
                ranges.push({ name, start: text.length, end: text.length + token.length });
                text += token;
            } else if (node.tagName === 'BR') {
                // ignore
            } else {
                text += node.textContent || '';
            }
        }
    }

    return { text, ranges };
}

/**
 * { text, ranges } → DOM
 */
export function buildDomFromValue(el, value, phColorMap) {
    if (!el) return;
    el.innerHTML = '';
    const text = String(value?.text || '');
    const ranges = Array.isArray(value?.ranges) ? value.ranges : [];
    if (!text) return;

    const sorted = [...ranges].sort((a, b) => a.start - b.start);
    let cursor = 0;
    for (const r of sorted) {
        const expected = `[${r.name}]`;
        if (text.slice(r.start, r.end) !== expected) continue;
        if (r.start < cursor) continue;

        if (r.start > cursor) {
            el.appendChild(document.createTextNode(text.slice(cursor, r.start)));
        }
        el.appendChild(makePhSpan(r.name, phColorMap));
        cursor = r.end;
    }
    if (cursor < text.length) {
        el.appendChild(document.createTextNode(text.slice(cursor)));
    }
}

// ============================================================
// 参数变量排序：v_{行号}{字母}
// ============================================================
export function parseVarName(name) {
    const m = /^v_(\d+)([A-Z]+)$/.exec(name || '');
    if (!m) return { line: Infinity, letters: '', valid: false };
    return { line: parseInt(m[1], 10), letters: m[2], valid: true };
}

export function lettersToIndex(s) {
    let n = 0;
    for (const ch of s) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n;
}

export function compareParamVars(a, b) {
    const pa = parseVarName(a.var_name);
    const pb = parseVarName(b.var_name);
    if (!pa.valid && !pb.valid) return 0;
    if (!pa.valid) return 1;
    if (!pb.valid) return -1;
    if (pa.line !== pb.line) return pa.line - pb.line;
    return lettersToIndex(pa.letters) - lettersToIndex(pb.letters);
}