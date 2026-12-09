// src/components/Navigate/SoftwareBase/EditorWindow/CommandEditor/components/TokenEditor.jsx
// 可见内容 + 隐藏 ID 的编辑器原型：
// - 屏幕上显示占位符实际内容
// - DOM 上只保留 data-ph-name 作为隐藏 ID
// - 用原生 contenteditable Selection 处理光标、选区和输入法
// - 保存时序列化回 raw_command 的 [p_1] token
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import i18n from '../../../../../../i18n';
import { createPortal } from 'react-dom';
import { normalizeColor, colorToCss } from '../utils/naming';
import { RESOURCE_TOKEN_LABELS, normalizeResources } from '../utils/resources';
import PlaceholderRow from './ParamVarList/PlaceholderRow';

const RESOURCE_OR_PH_RE = /\{\{(CPU|RAM|GPU)\}\}|\[([A-Za-z0-9_]+)\]/g;
const EMPTY_TAGS = [];

function esc(s) {
    return String(s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function serializeNode(node) {
    if (!node) return '';
    if (node.nodeType === Node.TEXT_NODE) return (node.nodeValue || '').replace(/\u200b/g, '');
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    if (node.hasAttribute && node.hasAttribute('data-ph-boundary')) return '';
    if (node.hasAttribute && node.hasAttribute('data-ph-name')) {
        return `[${node.getAttribute('data-ph-name')}]`;
    }
    if (node.hasAttribute && node.hasAttribute('data-res-name')) {
        return `{{${node.getAttribute('data-res-name')}}}`;
    }
    if (node.tagName === 'BR') return '\n';
    return Array.from(node.childNodes).map(serializeNode).join('');
}

function serializeFragment(fragment) {
    return Array.from(fragment.childNodes).map(serializeNode).join('');
}

function rawOffsetAt(root, node, offset) {
    try {
        const range = document.createRange();
        range.selectNodeContents(root);
        range.setEnd(node, offset);
        return serializeFragment(range.cloneContents()).length;
    } catch {
        return 0;
    }
}

function locateRawPoint(root, rawOffset) {
    let remaining = Math.max(0, rawOffset);
    let point = null;
    const walk = (parent) => {
        for (const child of Array.from(parent.childNodes)) {
            if (point) return;
            if (child.nodeType === Node.TEXT_NODE) {
                const value = child.nodeValue || '';
                const visible = value.replace(/\u200b/g, '');
                const len = visible.length;
                if (remaining <= len) {
                    let offset = 0;
                    let seen = 0;
                    while (offset < value.length) {
                        if (value[offset] !== '\u200b') {
                            if (seen === remaining) break;
                            seen += 1;
                        }
                        offset += 1;
                    }
                    point = { node: child, offset };
                    return;
                }
                remaining -= len;
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                if (child.hasAttribute && child.hasAttribute('data-ph-boundary')) {
                    continue;
                }
                if (child.hasAttribute && child.hasAttribute('data-ph-name')) {
                    const len = `[${child.getAttribute('data-ph-name')}]`.length;
                    if (remaining < len) {
                        const idx = Array.from(parent.childNodes).indexOf(child);
                        point = { node: parent, offset: remaining <= 0 ? idx : idx + 1 };
                        return;
                    }
                    remaining -= len;
                } else if (child.hasAttribute && child.hasAttribute('data-res-name')) {
                    const len = `{{${child.getAttribute('data-res-name')}}}`.length;
                    if (remaining < len) {
                        const idx = Array.from(parent.childNodes).indexOf(child);
                        point = { node: parent, offset: remaining <= 0 ? idx : idx + 1 };
                        return;
                    }
                    remaining -= len;
                } else {
                    walk(child);
                }
            }
        }
    };
    walk(root);
    return point || { node: root, offset: root.childNodes.length };
}

function displayTextOf(p) {
    if (!p) return '';
    const mode = String(p.mode || 'free');
    let choices = Array.isArray(p.choices) ? p.choices.map((v) => String(v ?? '')) : [];
    const label = (v) => (v === '__EMPTY__' ? i18n.t('commandEditorComponents.emptyValue') : v === '__UNSELECTED__' ? i18n.t('commandEditorComponents.unselected') : v);
    if (mode === 'auto_match') {
        const rank = (v) => (v === '__EMPTY__' ? 2 : v === '__UNSELECTED__' ? 3 : 1);
        choices = [...choices].sort((a, b) => {
            const diff = rank(a) - rank(b);
            if (diff !== 0) return diff;
            return String(a).toLowerCase().localeCompare(String(b).toLowerCase());
        });
    }
    if (mode === 'free') return p.display || '';
    if (mode === 'auto_match') return choices.length ? `[ ${choices.map(label).join(' / ')} ]` : `[ ${i18n.t('commandEditorComponents.unselected')} ]`;
    const all = choices.length ? choices.map(label).join(' / ') : i18n.t('commandEditorComponents.unselected');
    return `{ ${all} }`;
}

function buildHtml(text, placeholders, resourceRanges, placeholderRanges) {
    const map = new Map();
    for (const p of placeholders || []) {
        if (p && p.name) map.set(p.name, p);
    }
    let html = '';
    let last = 0;
    RESOURCE_OR_PH_RE.lastIndex = 0;
    let m;
    while ((m = RESOURCE_OR_PH_RE.exec(text)) !== null) {
        if (m[1]) {
            const name = m[1];
            const end = m.index + m[0].length;
            if (!Array.isArray(resourceRanges) || !resourceRanges.some((range) => range.name === name && range.start === m.index && range.end === end)) continue;
            html += esc(text.slice(last, m.index));
            html += `<span data-res-name="${esc(name)}" contenteditable="false" style="display:inline;padding:0 4px;border-radius:3px;background:#1f1f1f;color:#fff;font-weight:600;font-size:inherit;line-height:inherit;white-space:nowrap;user-select:text;">${esc(RESOURCE_TOKEN_LABELS[name] || name)}</span>&#8203;`;
            last = m.index + m[0].length;
            continue;
        }
        const p = map.get(m[2]);
        if (!p) continue;
        const localRanges = Array.isArray(placeholderRanges) ? placeholderRanges : null;
        const end = m.index + m[0].length;
        if (localRanges) {
            if (!localRanges.some((range) => range.name === p.name && range.start === m.index && range.end === end)) continue;
        } else if (!Array.isArray(p.ranges) || !p.ranges.some((range) => range.start === m.index && range.end === end)) {
            continue;
        }
        html += esc(text.slice(last, m.index));
        const display = displayTextOf(p);
        const color = colorToCss(normalizeColor(p.color));
        html += `<span data-ph-name="${esc(p.name)}" contenteditable="true" style="display:inline;padding:0 4px;border-radius:3px;background:${color};color:#fff;font-weight:600;font-size:inherit;line-height:inherit;white-space:nowrap;user-select:text;">${esc(display || '\u200b')}</span>&#8203;`;
        last = m.index + m[0].length;
    }
    html += esc(text.slice(last));
    return html;
}

export default function TokenEditor({
    value,
    textValue,
    placeholders = [],
    resourceRanges,
    resources,
    placeholderRanges,
    tags = EMPTY_TAGS,
    onChange,
    onChangeText,
    textareaRef,
    onSelect,
    onSelectOffsets,
    onPlaceholderValueChange,
    onPlaceholderChoicesChange,
    onPlaceholderDisplayChange,
    onPlaceholderModeChange,
    onPlaceholderColorChange,
    onRemovePlaceholder,
    onUpdateTagField,
    onRemoveTag,
    disablePlaceholderPopover = false,
    caretHint,
    editorApiRef,
    onCaretHintApplied,
    onFocus,
    onBlur,
    fillHeight = false,
    compact = false,
    placeholder = '',
}) {
    const rawValue = value != null ? value : (textValue || '');
    const emitChange = onChange || onChangeText;
    const rootRef = useRef(null);
    const hostRef = useRef(null);
    const scrollRafRef = useRef(0);
    const skipBuildRef = useRef(false);
    const htmlRef = useRef('');
    const suppressClickRef = useRef(false);
    const pendingCaretRef = useRef(null);
    const [popover, setPopover] = useState(null);
    const [resourcePopover, setResourcePopover] = useState(null);
    const [noteEditor, setNoteEditor] = useState(null);
    const [hoveredNoteId, setHoveredNoteId] = useState(null);
    const [focused, setFocused] = useState(false);
    const [groupLines, setGroupLines] = useState([]);
    const [selectionBoxes, setSelectionBoxes] = useState([]);
    const [scrollTick, setScrollTick] = useState(0);

    const html = useMemo(() => buildHtml(rawValue, placeholders, resourceRanges, placeholderRanges), [rawValue, placeholders, resourceRanges, placeholderRanges]);

    const syncHiddenSelection = useCallback(() => {
        const root = rootRef.current;
        const ta = textareaRef?.current;
        if (!root || !ta) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || !root.contains(sel.getRangeAt(0).commonAncestorContainer)) return;
        const range = sel.getRangeAt(0);
        if (range.collapsed) {
            const anchor = range.startContainer;
            const anchorEl = anchor.nodeType === Node.ELEMENT_NODE ? anchor : anchor.parentNode;
            const chip = anchorEl?.closest?.('[data-ph-name]');
            if (chip) {
                const next = document.createRange();
                next.setStartAfter(chip);
                next.collapse(true);
                sel.removeAllRanges();
                sel.addRange(next);
            }
        }
        const activeRange = sel.rangeCount > 0 ? sel.getRangeAt(0) : range;
        const start = rawOffsetAt(root, activeRange.startContainer, activeRange.startOffset);
        const end = rawOffsetAt(root, activeRange.endContainer, activeRange.endOffset);
        ta.value = rawValue;
        try { ta.setSelectionRange(start, end); } catch { /* ignore */ }
        if (onSelectOffsets) onSelectOffsets(start, end);
        else onSelect?.();
    }, [onSelect, onSelectOffsets, rawValue, textareaRef]);

    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        if (skipBuildRef.current) {
            skipBuildRef.current = false;
            htmlRef.current = root.innerHTML;
            return;
        }
        if (htmlRef.current === html) return;
        root.innerHTML = html;
        htmlRef.current = html;
        if (pendingCaretRef.current != null) {
            const point = locateRawPoint(root, pendingCaretRef.current);
            pendingCaretRef.current = null;
            if (point) {
                const range = document.createRange();
                range.setStart(point.node, point.offset);
                range.collapse(true);
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
            }
        }
    }, [html]);

    useLayoutEffect(() => {
        if (!caretHint || caretHint.offset == null) return;
        const root = rootRef.current;
        if (!root) return;
        const point = locateRawPoint(root, caretHint.offset);
        if (!point) return;
        root.focus();
        const range = document.createRange();
        range.setStart(point.node, point.offset);
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        onCaretHintApplied?.();
    }, [caretHint, html, onCaretHintApplied]);

    const emit = useCallback((patches = null) => {
        const root = rootRef.current;
        if (!root) return;
        const pmap = new Map((placeholders || []).map((p) => [p.name, p]));
        let repaired = false;
        root.querySelectorAll('[data-ph-name]').forEach((chip) => {
            const p = pmap.get(chip.getAttribute('data-ph-name'));
            if (!p) return;
            const expected = displayTextOf(p) || '\u200b';
            if (chip.textContent !== expected) {
                chip.textContent = expected;
                repaired = true;
            }
        });
        skipBuildRef.current = true;
        htmlRef.current = root.innerHTML;
        emitChange?.(serializeNode(root), null, null, patches);
        syncHiddenSelection();
        if (repaired) {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                const chip = sel.anchorNode?.parentNode?.closest?.('[data-ph-name]');
                if (chip) {
                    const range = document.createRange();
                    range.setStartAfter(chip);
                    range.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(range);
                }
            }
        }
    }, [emitChange, placeholders, syncHiddenSelection]);

    const insertToken = useCallback((name) => {
        const root = rootRef.current;
        if (!root || !name) return false;
        let sel = window.getSelection();
        let range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
        if (!range || !root.contains(range.commonAncestorContainer)) {
            root.focus();
            range = document.createRange();
            range.selectNodeContents(root);
            range.collapse(false);
            sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
        }
        if (range.collapsed) {
            const n = range.startContainer;
            const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentNode;
            const chip = el?.closest?.('[data-ph-name]');
            if (chip) {
                range.setStartAfter(chip);
                range.collapse(true);
            }
        }
        const start = rawOffsetAt(root, range.startContainer, range.startOffset);
        const end = rawOffsetAt(root, range.endContainer, range.endOffset);
        const token = `[${name}]`;
        const next = rawValue.slice(0, start) + token + rawValue.slice(end);
        pendingCaretRef.current = start + token.length;
        skipBuildRef.current = false;
        emitChange?.(next);
        return true;
    }, [emitChange, rawValue]);

    useEffect(() => {
        if (editorApiRef) editorApiRef.current = { insertToken };
        return () => {
            if (editorApiRef) editorApiRef.current = null;
        };
    }, [editorApiRef, insertToken]);

    useEffect(() => {
        if (!popover && !noteEditor && !resourcePopover) return undefined;
        const onDown = (e) => {
            if (e.target?.closest?.('[data-ph-popover]') || e.target?.closest?.('[data-note-popover]') || e.target?.closest?.('[data-res-popover]')) return;
            setPopover(null);
            setNoteEditor(null);
            setResourcePopover(null);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [popover, noteEditor, resourcePopover]);

    const syncSelectionOverlay = useCallback(() => {
        const root = rootRef.current;
        const host = hostRef.current;
        if (!root || !host) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) {
            setSelectionBoxes([]);
            return;
        }
        const range = sel.getRangeAt(0);
        if (range.collapsed || !root.contains(range.commonAncestorContainer)) {
            setSelectionBoxes([]);
            return;
        }
        const base = host.getBoundingClientRect();
        const fontSize = parseFloat(window.getComputedStyle(root).fontSize) || 14;
        const height = Math.max(16, fontSize * 1.55);
        const boxes = [];
        for (const rect of Array.from(range.getClientRects())) {
            if (rect.width <= 0 || rect.height <= 0) continue;
            boxes.push({
                left: rect.left - base.left,
                top: rect.top - base.top + (rect.height - height) / 2,
                width: rect.width,
                height,
            });
        }
        setSelectionBoxes(boxes);
    }, []);

    useEffect(() => {
        const onSelectionChange = () => {
            const root = rootRef.current;
            if (!root) return;
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                syncHiddenSelection();
                syncSelectionOverlay();
            }
        };
        document.addEventListener('selectionchange', onSelectionChange);
        return () => document.removeEventListener('selectionchange', onSelectionChange);
    }, [syncHiddenSelection, syncSelectionOverlay]);

    useLayoutEffect(() => {
        syncSelectionOverlay();
    }, [html, scrollTick, syncSelectionOverlay]);

    const syncLineScroll = useCallback(() => {
        if (scrollRafRef.current) return;
        scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = 0;
            setScrollTick((value) => value + 1);
        });
    }, []);

    const handleWheel = useCallback((event) => {
        const root = rootRef.current;
        if (!root || event.ctrlKey || event.metaKey) return;
        if (root.scrollHeight <= root.clientHeight) return;
        const raw = event.deltaMode === 1
            ? event.deltaY * 16
            : event.deltaMode === 2
                ? event.deltaY * root.clientHeight
                : event.deltaY;
        if (!raw) return;
        event.preventDefault();
        root.scrollTop += Math.max(-48, Math.min(48, raw * 0.4));
    }, []);

    useEffect(() => {
        const root = rootRef.current;
        if (!root) return undefined;
        root.addEventListener('wheel', handleWheel, { passive: false });
        return () => root.removeEventListener('wheel', handleWheel);
    }, [handleWheel]);

    useLayoutEffect(() => () => {
        if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    }, []);

    useLayoutEffect(() => {
        const root = rootRef.current;
        const host = hostRef.current;
        if (!root || !host) return;
        const base = host.getBoundingClientRect();
        const fontSize = parseFloat(window.getComputedStyle(root).fontSize) || 14;
        const lines = [];
        for (const tag of tags || []) {
            if (tag.type !== 'arg_group' || tag.start == null || tag.end == null) continue;
            const a = locateRawPoint(root, tag.start);
            const b = locateRawPoint(root, tag.end);
            if (!a || !b) continue;
            const range = document.createRange();
            try {
                range.setStart(a.node, a.offset);
                range.setEnd(b.node, b.offset);
            } catch {
                continue;
            }
            for (const r of Array.from(range.getClientRects())) {
                if (r.width <= 0 || r.height <= 0) continue;
                lines.push({
                    left: r.left - base.left,
                    top: r.top - base.top + Math.min(r.height, fontSize * 1.4) - 3,
                    width: r.width,
                    tagId: tag.id,
                    note: tag.note || '',
                    noteMode: tag.noteMode || 'always',
                });
            }
        }
        lines.sort((x, y) => (x.top - y.top) || (x.left - y.left));
        const merged = [];
        for (const line of lines) {
            const prev = merged[merged.length - 1];
            if (prev && Math.abs(prev.top - line.top) < 2 && line.left <= prev.left + prev.width + 2) {
                prev.width = Math.max(prev.width, line.left - prev.left + line.width);
            } else {
                merged.push({ ...line });
            }
        }
        setGroupLines(merged);
    }, [html, tags, scrollTick]);

    const selectionTouchesPlaceholder = useCallback(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return false;
        const range = sel.getRangeAt(0);
        if (range.collapsed) {
            const n = range.startContainer;
            const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentNode;
            return !!el?.closest?.('[data-ph-name]');
        }
        for (const chip of rootRef.current?.querySelectorAll('[data-ph-name]') || []) {
            if (range.intersectsNode(chip)) return true;
        }
        return false;
    }, []);

    const moveCaretAfterChip = useCallback((chip) => {
        if (!chip) return;
        const next = chip.nextSibling;
        const range = document.createRange();
        if (next && next.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200b')) {
            range.setStart(next, 1);
        } else {
            range.setStartAfter(chip);
        }
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }, []);

    const moveCaretBeforeChip = useCallback((chip) => {
        if (!chip) return;
        const range = document.createRange();
        range.setStartBefore(chip);
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    }, []);

    const handleBeforeInput = (e) => {
        if (selectionTouchesPlaceholder()) {
            e.preventDefault();
            const sel = window.getSelection();
            const n = sel?.anchorNode;
            const el = n?.nodeType === Node.ELEMENT_NODE ? n : n?.parentNode;
            moveCaretAfterChip(el?.closest?.('[data-ph-name]'));
        }
    };

    const expandRangeToChips = useCallback((range) => {
        const root = rootRef.current;
        if (!root) return;
        for (const chip of Array.from(root.querySelectorAll('[data-ph-name]'))) {
            if (!range.intersectsNode(chip)) continue;
            const chipRange = document.createRange();
            chipRange.selectNode(chip);
            if (range.compareBoundaryPoints(Range.START_TO_START, chipRange) > 0) {
                range.setStartBefore(chip);
            }
            if (range.compareBoundaryPoints(Range.END_TO_END, chipRange) < 0) {
                range.setEndAfter(chip);
            }
        }
        for (const chip of Array.from(root.querySelectorAll('[data-res-name]'))) {
            if (!range.intersectsNode(chip)) continue;
            const chipRange = document.createRange();
            chipRange.selectNode(chip);
            if (range.compareBoundaryPoints(Range.START_TO_START, chipRange) > 0) {
                range.setStartBefore(chip);
            }
            if (range.compareBoundaryPoints(Range.END_TO_END, chipRange) < 0) {
                range.setEndAfter(chip);
            }
        }
    }, []);

    const handleCompositionStart = () => {
        if (!selectionTouchesPlaceholder()) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        const n = range.startContainer;
        const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentNode;
        const chip = el?.closest?.('[data-ph-name]');
        if (chip) moveCaretAfterChip(chip);
    };

    const setCaretAt = (node, offset) => {
        const range = document.createRange();
        range.setStart(node, offset);
        range.collapse(true);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
    };

    const handleKeyDown = (e) => {
        const key = String(e.key || '').toLowerCase();
        const plainCtrl = (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey;
        if (plainCtrl && (key === 'c' || key === 'x')) {
            const raw = getSelectedRaw();
            if (!raw) return;
            e.preventDefault();
            writeClipboard(raw);
            if (key === 'x') {
                const sel = window.getSelection();
                if (sel && sel.rangeCount > 0) {
                    const range = sel.getRangeAt(0);
                    expandRangeToChips(range);
                    range.deleteContents();
                    emit();
                }
            }
            return;
        }
        if (e.key === 'Enter' && !e.isComposing && !e.nativeEvent?.isComposing) {
            e.preventDefault();
            const root = rootRef.current;
            const sel = window.getSelection();
            if (!root || !sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            const start = rawOffsetAt(root, range.startContainer, range.startOffset);
            const end = rawOffsetAt(root, range.endContainer, range.endOffset);
            if (start == null || end == null) return;
            const next = rawValue.slice(0, start) + '\n' + rawValue.slice(end);
            pendingCaretRef.current = start + 1;
            skipBuildRef.current = false;
            emitChange?.(next);
            return;
        }
        if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey && !e.metaKey && !e.altKey) {
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                const range = sel.getRangeAt(0);
                if (range.collapsed) {
                    let target = null;
                    const node = range.startContainer;
                    const offset = range.startOffset;
                    if (node.nodeType === Node.ELEMENT_NODE) {
                        target = e.key === 'Backspace' ? node.childNodes[offset - 1] : node.childNodes[offset];
                    } else if (node.nodeType === Node.TEXT_NODE) {
                        target = e.key === 'Backspace'
                            ? (offset === 0 ? node.previousSibling : null)
                            : (offset === node.nodeValue.length ? node.nextSibling : null);
                    }
                    if (target?.nodeType === Node.TEXT_NODE && target.nodeValue === '\u200b') {
                        target = e.key === 'Backspace' ? target.previousSibling : target.nextSibling;
                    }
                    if (target?.nodeType === Node.ELEMENT_NODE && target.hasAttribute?.('data-res-name')) {
                        e.preventDefault();
                        target.remove();
                        emit();
                        return;
                    }
                }
            }
        }
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            if (!range.collapsed) return;
            const node = range.startContainer;
            const offset = range.startOffset;
            const el = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
            const chip = el?.closest?.('[data-ph-name]');
            if (chip) {
                e.preventDefault();
                if (e.key === 'ArrowRight') moveCaretAfterChip(chip);
                else {
                    const before = document.createRange();
                    before.setStartBefore(chip);
                    before.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(before);
                }
                return;
            }
            if (node.nodeType === Node.TEXT_NODE) {
                if (e.key === 'ArrowLeft' && offset > 0 && node.nodeValue[offset - 1] === '\u200b') {
                    e.preventDefault();
                    setCaretAt(node, offset - 1);
                    return;
                }
                if (e.key === 'ArrowLeft' && offset === 0) {
                    const prev = node.previousSibling;
                    if (prev?.nodeType === Node.TEXT_NODE && prev.nodeValue.endsWith('\u200b')) {
                        e.preventDefault();
                        setCaretAt(prev, Math.max(0, prev.nodeValue.length - 1));
                        return;
                    }
                    if (prev?.nodeType === Node.ELEMENT_NODE && prev.hasAttribute('data-ph-boundary')) {
                        e.preventDefault();
                        setCaretAt(prev, 0);
                        return;
                    }
                    if (prev?.nodeType === Node.ELEMENT_NODE && prev.hasAttribute('data-ph-name')) {
                        e.preventDefault();
                        moveCaretBeforeChip(prev);
                        return;
                    }
                }
                if (e.key === 'ArrowRight' && offset === node.nodeValue.length) {
                    const next = node.nextSibling;
                    if (next?.nodeType === Node.TEXT_NODE && next.nodeValue.startsWith('\u200b')) {
                        e.preventDefault();
                        setCaretAt(next, 1);
                        return;
                    }
                    if (next?.nodeType === Node.ELEMENT_NODE && next.hasAttribute('data-ph-boundary')) {
                        e.preventDefault();
                        setCaretAt(next, 0);
                        return;
                    }
                    if (next?.nodeType === Node.ELEMENT_NODE && next.hasAttribute('data-ph-name')) {
                        e.preventDefault();
                        moveCaretAfterChip(next);
                        return;
                    }
                }
            }
            return;
        }
        if (selectionTouchesPlaceholder()
            && (e.key.length === 1 || e.isComposing || e.key === 'Process')) {
            e.preventDefault();
            const sel = window.getSelection();
            const n = sel?.anchorNode;
            const el = n?.nodeType === Node.ELEMENT_NODE ? n : n?.parentNode;
            moveCaretAfterChip(el?.closest?.('[data-ph-name]'));
            return;
        }
        if (e.key !== 'Backspace' && e.key !== 'Delete') return;
        const root = rootRef.current;
        const sel = window.getSelection();
        if (!root || !sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (!range.collapsed) {
            if (selectionTouchesPlaceholder()) {
                e.preventDefault();
                expandRangeToChips(range);
                range.deleteContents();
                emit();
            }
            return;
        }
        const node = range.startContainer;
        const parent = node.nodeType === Node.ELEMENT_NODE ? node : node.parentNode;
        const chip = parent?.closest?.('[data-ph-name]');
        if (chip) {
            e.preventDefault();
            chip.remove();
            emit();
            return;
        }
        // 光标紧贴占位符右侧按 Backspace / 左侧按 Delete 时，整体{i18n.t('commandEditorComponents.delete')}。
        const container = range.startContainer;
        const offset = range.startOffset;
        let adjacent = null;
        if (e.key === 'Backspace') {
            if (container.nodeType === Node.TEXT_NODE && offset === 0) {
                adjacent = container.previousSibling;
            } else if (container.nodeType === Node.ELEMENT_NODE) {
                adjacent = container.childNodes[offset - 1];
            }
        } else if (container.nodeType === Node.ELEMENT_NODE) {
            adjacent = container.childNodes[offset];
        }
        if (adjacent?.nodeType === Node.ELEMENT_NODE && adjacent.hasAttribute?.('data-ph-name')) {
            e.preventDefault();
            adjacent.remove();
            emit();
        }
    };

    const getSelectedRaw = useCallback(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return '';
        const range = sel.getRangeAt(0);
        expandRangeToChips(range);
        return serializeFragment(range.cloneContents());
    }, [expandRangeToChips]);

    const writeClipboard = useCallback((text) => {
        try {
            if (navigator.clipboard?.writeText) {
                navigator.clipboard.writeText(text).catch(() => {});
            }
        } catch {
            // ignore
        }
    }, []);

    const handleCopy = (e) => {
        const raw = getSelectedRaw();
        if (!raw) return;
        e.preventDefault();
        e.clipboardData?.setData('text/plain', raw);
        writeClipboard(raw);
    };

    const handleCut = (e) => {
        const raw = getSelectedRaw();
        if (!raw) return;
        e.preventDefault();
        e.clipboardData?.setData('text/plain', raw);
        writeClipboard(raw);
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        expandRangeToChips(range);
        range.deleteContents();
        emit();
    };

    const handlePaste = (e) => {
        e.preventDefault();
        const text = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
        if (!text) return;
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;
        const range = sel.getRangeAt(0);
        if (range.collapsed) {
            const n = range.startContainer;
            const el = n.nodeType === Node.ELEMENT_NODE ? n : n.parentNode;
            const chip = el?.closest?.('[data-ph-name]');
            if (chip) {
                range.setStartAfter(chip);
                range.collapse(true);
            }
        }
        expandRangeToChips(range);
        const node = document.createTextNode(text);
        range.deleteContents();
        range.insertNode(node);
        range.setStartAfter(node);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);

        const root = rootRef.current;
        const caretRaw = root
            ? rawOffsetAt(root, range.startContainer, range.startOffset)
            : null;
        const insertStart = caretRaw == null ? 0 : Math.max(0, caretRaw - text.length);
        const names = new Set((placeholders || []).map((p) => p.name));
        const placeholderPatches = [];
        const tokenRe = /\[([A-Za-z0-9_]+)\]/g;
        let m;
        while ((m = tokenRe.exec(text)) !== null) {
            if (!names.has(m[1])) continue;
            placeholderPatches.push({
                name: m[1],
                start: insertStart + m.index,
                end: insertStart + m.index + m[0].length,
            });
        }
        const resourcePatches = [];
        const resourceRe = /\{\{(CPU|RAM|GPU)\}\}/g;
        while ((m = resourceRe.exec(text)) !== null) {
            resourcePatches.push({
                name: m[1],
                start: insertStart + m.index,
                end: insertStart + m.index + m[0].length,
            });
        }
        const hasPatches = placeholderPatches.length > 0 || resourcePatches.length > 0;

        if (hasPatches) {
            pendingCaretRef.current = caretRaw;
            emit({ placeholders: placeholderPatches, resources: resourcePatches });
            skipBuildRef.current = false;
        } else {
            emit();
            skipBuildRef.current = true;
        }
    };

    const handleClick = (e) => {
        if (disablePlaceholderPopover) return;
        if (suppressClickRef.current) {
            suppressClickRef.current = false;
            return;
        }
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed) return;
        const resChip = e.target.closest?.('[data-res-name]');
        if (resChip) {
            e.preventDefault();
            e.stopPropagation();
            const rect = resChip.getBoundingClientRect();
            const width = 200;
            let left = rect.left;
            if (typeof window !== 'undefined' && left + width > window.innerWidth - 8) {
                left = Math.max(8, rect.right - width);
            }
            setPopover(null);
            setResourcePopover({
                name: resChip.getAttribute('data-res-name'),
                left,
                top: rect.bottom + 4,
                chip: resChip,
            });
            return;
        }
        const chip = e.target.closest?.('[data-ph-name]');
        if (!chip) return;
        const name = chip.getAttribute('data-ph-name');
        const p = (placeholders || []).find((x) => x.name === name);
        if (!p) return;
        e.preventDefault();
        e.stopPropagation();
        const rect = chip.getBoundingClientRect();
        const width = 300;
        let left = rect.left;
        if (typeof window !== 'undefined' && left + width > window.innerWidth - 8) {
            left = Math.max(8, rect.right - width);
        }
        setPopover({ name, left, top: rect.bottom + 4 });
    };

    const handleDoubleClick = (e) => {
        const chip = e.target.closest?.('[data-ph-name], [data-res-name]');
        if (chip) {
            e.preventDefault();
            const range = document.createRange();
            range.selectNode(chip);
            const apply = () => {
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(range);
                syncHiddenSelection();
            };
            apply();
            setTimeout(apply, 0);
            return;
        }
        const doc = document;
        const pointRange = doc.caretRangeFromPoint?.(e.clientX, e.clientY)
            || (doc.caretPositionFromPoint
                ? (() => {
                    const pos = doc.caretPositionFromPoint(e.clientX, e.clientY);
                    if (!pos) return null;
                    const range = document.createRange();
                    range.setStart(pos.offsetNode, pos.offset);
                    range.collapse(true);
                    return range;
                })()
                : null);
        const node = pointRange?.startContainer;
        if (!node || node.nodeType !== Node.TEXT_NODE) return;
        const text = node.nodeValue || '';
        const isWord = (ch) => !!ch && ch !== '\u200b' && !/\s/.test(ch);
        let start = pointRange.startOffset;
        let end = start;
        while (start > 0 && isWord(text[start - 1])) start -= 1;
        while (end < text.length && isWord(text[end])) end += 1;
        if (end <= start) return;
        e.preventDefault();
        const wordRange = document.createRange();
        wordRange.setStart(node, start);
        wordRange.setEnd(node, end);
        const apply = () => {
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(wordRange);
            syncHiddenSelection();
        };
        apply();
        setTimeout(apply, 0);
    };

    const popPh = popover ? (placeholders || []).find((p) => p.name === popover.name) : null;
    const resourceValues = normalizeResources(resources || {});

    return (
        <div ref={hostRef} className={`relative w-full rounded ${compact ? 'border border-transparent bg-white token-editor-compact-scroll' : 'border border-[#d0d0d0] bg-[#fdfdfd]'}`} style={{ height: compact ? 26 : (fillHeight ? '100%' : 320), overflow: 'hidden' }}>
            <style>{`.token-editor-input::selection, .token-editor-input *::selection { background: transparent; color: inherit; }`}</style>
            {compact && (
                <style>{`
                    .token-editor-compact-scroll .token-editor-input::-webkit-scrollbar { display: none; height: 0; }
                    .token-editor-compact-scroll .token-editor-input { scrollbar-width: none; -ms-overflow-style: none; }
                `}</style>
            )}
            <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 1 }}>
                {selectionBoxes.map((box, index) => (
                    <div
                        key={index}
                        className="absolute bg-[#2f6fd0]/80"
                        style={{ left: box.left, top: box.top, width: box.width, height: box.height }}
                    />
                ))}
            </div>
            <div className="absolute inset-0 pointer-events-none" style={{ zIndex: 3 }}>
                {groupLines.map((l, i) => (
                    <div
                        key={i}
                        className="absolute cursor-pointer"
                        style={{ left: l.left, top: l.top - 4, width: l.width, height: 11, background: 'transparent', pointerEvents: 'auto' }}
                        onMouseEnter={() => setHoveredNoteId(l.tagId)}
                        onMouseLeave={() => setHoveredNoteId(null)}
                        onClick={(e) => {
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            setNoteEditor({
                                tagId: l.tagId,
                                note: l.note || '',
                                noteMode: l.noteMode || 'always',
                                left: rect.left,
                                top: rect.bottom + 4,
                            });
                        }}
                    >
                        <div style={{ marginTop: 5, height: 3, background: '#006699' }} />
                    </div>
                ))}

                {Array.from(new Map(groupLines.map((l) => [l.tagId, l])).values())
                    .filter((l) => l.note && (l.noteMode !== 'auto' || hoveredNoteId === l.tagId))
                    .map((l) => (
                        <span
                            key={`note_${l.tagId}`}
                            className="absolute select-none cursor-text"
                            onMouseEnter={() => setHoveredNoteId(l.tagId)}
                            onMouseLeave={() => setHoveredNoteId(null)}
                            onClick={(e) => {
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                setNoteEditor({
                                    tagId: l.tagId,
                                    note: l.note || '',
                                    noteMode: l.noteMode || 'always',
                                    left: rect.left,
                                    top: rect.bottom + 4,
                                });
                            }}
                            style={{
                                left: l.left,
                                top: l.top + 5,
                                maxWidth: 300,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                fontSize: 11,
                                lineHeight: 1.3,
                                color: hoveredNoteId === l.tagId ? '#006699' : '#1f4e79',
                                background: hoveredNoteId === l.tagId ? '#f0f7ff' : 'transparent',
                                padding: '1px 4px',
                                borderRadius: 3,
                                pointerEvents: 'auto',
                                zIndex: 3,
                            }}
                            title={l.note}
                        >
                            {l.note}
                        </span>
                    ))}
            </div>
            {!rawValue && !focused && (
                <div className="absolute left-3 top-3 text-sm text-[#aaaaaa] pointer-events-none">{placeholder}</div>
            )}
            <div
                ref={rootRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                className={`token-editor-input bioslurm-text-cursor absolute inset-0 outline-none font-mono text-[#333] ${compact ? 'px-1 py-0 text-[11px] overflow-x-auto overflow-y-hidden' : 'overflow-auto px-3 py-3 text-sm'}`}
                style={{
                    ...(compact
                        ? { whiteSpace: 'pre', wordBreak: 'normal', lineHeight: '24px', fontFamily: 'Consolas, "Courier New", monospace' }
                        : { whiteSpace: 'pre-wrap', wordBreak: 'break-word', lineHeight: 3, fontFamily: 'Consolas, "Courier New", monospace' }),
                    zIndex: 2,
                    caretColor: '#333',
                }}
                onInput={emit}
                onScroll={syncLineScroll}
                onBeforeInput={handleBeforeInput}
                onCompositionStart={handleCompositionStart}
                onKeyDown={handleKeyDown}
                onCopy={handleCopy}
                onCut={handleCut}
                onPaste={handlePaste}
                onClick={handleClick}
                onMouseDown={(e) => {
                    const chip = e.target.closest?.('[data-ph-name]');
                    if (!chip) return;
                    const rect = chip.getBoundingClientRect();
                    if (e.clientX >= rect.right - 8) {
                        e.preventDefault();
                        suppressClickRef.current = true;
                        moveCaretAfterChip(chip);
                    }
                }}
                onDoubleClick={handleDoubleClick}
                onFocus={() => { setFocused(true); onFocus?.(); }}
                onBlur={() => { setFocused(false); setSelectionBoxes([]); onBlur?.(); }}
            />

            <textarea
                ref={textareaRef}
                value={rawValue}
                readOnly
                tabIndex={-1}
                aria-hidden="true"
                style={{ position: 'fixed', left: -9999, top: 0, width: 1, height: 1, opacity: 0, pointerEvents: 'none' }}
            />

            {noteEditor && createPortal(
                <div
                    data-note-popover="true"
                    className="fixed z-[2000000] bg-white border border-[#c8c8c8] rounded shadow-xl p-1.5 w-[300px] flex flex-col gap-1"
                    style={{ left: noteEditor.left, top: noteEditor.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="flex items-center gap-1 text-[11px]">
                        <span className="text-[#666] shrink-0">{i18n.t('commandEditorComponents.noteDisplay')}</span>
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                setNoteEditor((n) => ({ ...n, noteMode: 'always' }));
                                onUpdateTagField?.(noteEditor.tagId, 'noteMode', 'always');
                            }}
                            className={`px-1.5 py-0.5 rounded ${noteEditor.noteMode === 'always' ? 'bg-[#006699] text-white' : 'bg-gray-200 text-gray-600'}`}
                        >{i18n.t('commandEditorComponents.alwaysShow')}</button>
                        <button
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                setNoteEditor((n) => ({ ...n, noteMode: 'auto' }));
                                onUpdateTagField?.(noteEditor.tagId, 'noteMode', 'auto');
                            }}
                            className={`px-1.5 py-0.5 rounded ${noteEditor.noteMode === 'auto' ? 'bg-[#006699] text-white' : 'bg-gray-200 text-gray-600'}`}
                        >{i18n.t('commandEditorComponents.hoverShow')}</button>
                        <button
                            type="button"
                            className="ml-auto text-[11px] text-[#c0392b]"
                            onClick={() => { onRemoveTag?.(noteEditor.tagId); setNoteEditor(null); }}
                        >{i18n.t('commandEditorComponents.delete')}</button>
                    </div>
                    <div className="flex items-center gap-1">
                        <input
                            autoFocus
                            value={noteEditor.note}
                            onChange={(e) => setNoteEditor((n) => ({ ...n, note: e.target.value }))}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                    e.preventDefault();
                                    onUpdateTagField?.(noteEditor.tagId, 'note', noteEditor.note);
                                    setNoteEditor(null);
                                } else if (e.key === 'Escape') {
                                    setNoteEditor(null);
                                }
                            }}
                            className="flex-1 h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1.5 outline-none focus:border-[#4a90d9]"
                            placeholder={i18n.t('commandEditorComponents.addNotePlaceholder')}
                        />
                        <button type="button" className="px-2 py-0.5 text-[11px] border rounded" onClick={() => setNoteEditor(null)}>{i18n.t('commandEditorComponents.cancel')}</button>
                        <button
                            type="button"
                            className="px-2 py-0.5 text-[11px] text-white rounded bg-[#006699]"
                            onClick={() => {
                                onUpdateTagField?.(noteEditor.tagId, 'note', noteEditor.note);
                                setNoteEditor(null);
                            }}
                        >{i18n.t('commandEditorComponents.save')}</button>
                    </div>
                </div>,
                document.body
            )}

            {resourcePopover && createPortal(
                <div
                    data-res-popover="true"
                    className="fixed z-[2000000] bg-white border border-[#c8c8c8] rounded shadow-xl p-2 w-[200px]"
                    style={{ left: resourcePopover.left, top: resourcePopover.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="text-[11px] font-semibold text-[#333] mb-1.5">
                        {i18n.t('commandEditorComponents.perfPreset')}{RESOURCE_TOKEN_LABELS[resourcePopover.name] || resourcePopover.name}
                    </div>
                    <div className="grid grid-cols-1 gap-1 text-[10px]">
                        <div className="rounded bg-[#f5f5f5] px-1.5 py-1 flex items-center justify-between">
                            <div className="text-[#999]">{resourcePopover.name}</div>
                            <div className="font-mono text-[11px] text-[#333]">
                                {resourcePopover.name === 'RAM'
                                    ? (resourceValues.memoryGb > 0 ? `${resourceValues.memoryGb}G` : 0)
                                    : resourcePopover.name === 'GPU'
                                        ? resourceValues.gpu
                                        : resourceValues.cpu}
                            </div>
                        </div>
                    </div>
                    <div className="flex justify-start mt-1.5 pt-1.5 border-t border-[#eee]">
                        <button
                            type="button"
                            className="px-2 py-0.5 text-[11px] rounded border border-[#e8b4ae] text-[#c0392b] hover:bg-[#fdf0ef]"
                            onClick={() => {
                                try { resourcePopover.chip?.remove(); } catch { /* ignore */ }
                                setResourcePopover(null);
                                emit();
                            }}
                        >
                            {i18n.t('commandEditorComponents.delete')}
                        </button>
                    </div>
                </div>,
                document.body
            )}

            {popover && popPh && createPortal(
                <div
                    data-ph-popover="true"
                    className="fixed z-[2000000] bg-white border border-[#c8c8c8] rounded shadow-xl p-1.5 w-[300px]"
                    style={{ left: popover.left, top: popover.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <PlaceholderRow
                        item={popPh}
                        onUpdatePlaceholderMode={(id, mode) => onPlaceholderModeChange?.(id, mode)}
                        onUpdatePlaceholderChoices={(id, choices) => onPlaceholderChoicesChange?.(id, choices)}
                        onUpdatePlaceholderDisplay={(id, display) => onPlaceholderDisplayChange?.(id, display)}
                        onRemovePlaceholder={() => setPopover(null)}
                        onSetPlaceholderColor={(id, color) => onPlaceholderColorChange?.(id, color)}
                        onCommitPlaceholderColor={(id, color) => onPlaceholderColorChange?.(id, color)}
                        embeddedMenus
                    />
                    <div className="flex justify-start mt-1 pt-1 border-t border-[#eee]">
                        <button
                            type="button"
                            className="px-2 py-0.5 text-[11px] rounded border border-[#e8b4ae] text-[#c0392b] hover:bg-[#fdf0ef]"
                            onClick={() => {
                                onRemovePlaceholder?.(popPh.id);
                                setPopover(null);
                            }}
                        >
                            {i18n.t('commandEditorComponents.delete')}
                        </button>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}
