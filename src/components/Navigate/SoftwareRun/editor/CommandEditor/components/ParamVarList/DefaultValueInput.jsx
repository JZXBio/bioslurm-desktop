// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/DefaultValueInput.jsx
import { useEffect, useRef, useState, useCallback, useMemo, useLayoutEffect } from 'react';
import i18n from '../../../../../../../i18n';
import { normalizeColor, colorToCss } from '../../utils';
import { normalizeDefaultValue, cloneDefaultValue } from '../../utils';

// ============================================================
// 🔥 DOM ↔ { text, ranges } 互转
//   - DOM 里 span[data-ph] 表示"软件插入的占位符"
//   - 纯文本节点里出现的 [p_x] 是"手打的"，不当占位符
// ============================================================

function buildDomFromValue(el, value, phColorMap, phDisplayMap, onPlaceholderClick) {
    if (!el) return;
    el.innerHTML = '';
    const v = normalizeDefaultValue(value);
    const text = v.text;
    const ranges = v.ranges || [];

    if (!text) return;

    // 把 ranges 按 start 排序，逐个切段
    const sorted = [...ranges].sort((a, b) => a.start - b.start);

    let cursor = 0;
    for (const r of sorted) {
        const expected = `[${r.name}]`;
        if (text.slice(r.start, r.end) !== expected) continue;
        if (r.start < cursor) continue;

        if (r.start > cursor) {
            el.appendChild(document.createTextNode(text.slice(cursor, r.start)));
        }

        const span = makePhSpan(r.name, phColorMap, phDisplayMap, onPlaceholderClick);
        el.appendChild(span);

        cursor = r.end;
    }

    if (cursor < text.length) {
        el.appendChild(document.createTextNode(text.slice(cursor)));
    }
}

function domToValue(el) {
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
                // 其他元素，取纯文本
                text += node.textContent || '';
            }
        }
    }

    return { text, ranges };
}

function makePhSpan(name, phColorMap, phDisplayMap, onPlaceholderClick) {
    const span = document.createElement('span');
    span.setAttribute('contenteditable', 'false');
    span.setAttribute('data-ph', name);
    span.textContent = (phDisplayMap && phDisplayMap[name]) || name;
    span.title = name;
    if (onPlaceholderClick) {
        span.style.cursor = 'pointer';
        span.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            onPlaceholderClick(name, span.getBoundingClientRect());
        });
    }

    const colorCss = (phColorMap && phColorMap[name]) || '#9ca3af';

    span.style.display = 'inline-flex';
    span.style.alignItems = 'center';
    span.style.justifyContent = 'center';
    span.style.background = colorCss;
    span.style.color = '#ffffff';
    span.style.borderRadius = '0';
    span.style.padding = '0 4px';
    span.style.height = '16px';
    span.style.lineHeight = '14px';
    span.style.fontSize = '10px';
    span.style.fontWeight = '700';
    span.style.fontFamily = 'Consolas, "Courier New", monospace';
    span.style.whiteSpace = 'nowrap';
    span.style.border = '1px solid #333';
    span.style.boxSizing = 'border-box';
    span.style.margin = '0 1px';
    span.style.verticalAlign = 'middle';
    span.style.userSelect = 'none';

    return span;
}

function DefaultValueInput({ value, onChange, placeholders, onMount, hidePlaceholder = false, onPlaceholderClick }) {
    const innerRef = useRef(null);
    const lastValueRef = useRef(null);
    const phColorMapRef = useRef({});
    const phDisplayMapRef = useRef({});
    const [focused, setFocused] = useState(false);

    const phColorMap = useMemo(() => {
        const map = {};
        for (const p of placeholders || []) {
            if (!p || !p.name) continue;
            map[p.name] = colorToCss(normalizeColor(p.color));
        }
        return map;
    }, [placeholders]);

    phColorMapRef.current = phColorMap;

    const phDisplayMap = useMemo(() => {
        const map = {};
        for (const p of placeholders || []) {
            if (!p || !p.name) continue;
            const mode = String(p.mode || 'free');
            const choices = Array.isArray(p.choices) ? p.choices : [];
            const label = (v) => (v === '__EMPTY__' ? i18n.t('commandEditorComponents.emptyValue') : v === '__UNSELECTED__' ? i18n.t('commandEditorComponents.unselected') : String(v ?? ''));
            if (mode === 'free') {
                map[p.name] = p.display || '';
            } else if (mode === 'auto_match') {
                map[p.name] = choices.length ? `[ ${choices.map(label).join(' / ')} ]` : `[ ${i18n.t('commandEditorComponents.unselected')} ]`;
            } else {
                map[p.name] = `{ ${choices.length ? choices.map(label).join(' / ') : i18n.t('commandEditorComponents.unselected')} }`;
            }
        }
        return map;
    }, [placeholders]);
    phDisplayMapRef.current = phDisplayMap;

    useLayoutEffect(() => {
        const el = innerRef.current;
        if (!el) return;
        const v = normalizeDefaultValue(value);
        const sig = JSON.stringify(v);
        if (sig === lastValueRef.current) return;
        buildDomFromValue(el, v, phColorMapRef.current, phDisplayMapRef.current, onPlaceholderClick);
        lastValueRef.current = sig;
    }, [value]);

    useEffect(() => {
        const el = innerRef.current;
        if (!el) return;
        const spans = el.querySelectorAll('[data-ph]');
        spans.forEach((span) => {
            const name = span.getAttribute('data-ph') || '';
            const css = phColorMap[name];
            if (css) span.style.background = css;
        });
    }, [phColorMap]);

    useEffect(() => {
        const el = innerRef.current;
        if (!el) return;
        el.querySelectorAll('[data-ph]').forEach((span) => {
            const name = span.getAttribute('data-ph') || '';
            span.textContent = phDisplayMap[name] || name;
        });
    }, [phDisplayMap]);

    useEffect(() => {
        onMount?.(innerRef.current);
        return () => onMount?.(null);
    }, [onMount]);

    const flushValue = useCallback(() => {
        const el = innerRef.current;
        if (!el) return;
        const next = domToValue(el);
        const sig = JSON.stringify(next);
        if (sig === lastValueRef.current) return;
        lastValueRef.current = sig;
        onChange?.(next);
    }, [onChange]);

    const handleInput = useCallback(() => { flushValue(); }, [flushValue]);

    const handlePaste = useCallback((e) => {
        e.preventDefault();
        const txt = e.clipboardData?.getData('text/plain') || '';
        if (!txt) return;
        const clean = txt.replace(/\r?\n/g, ' ');
        try { document.execCommand('insertText', false, clean); } catch (_) {}
    }, []);

    const handleKeyDown = useCallback((e) => {
        if (e.ctrlKey || e.metaKey) {
            const k = e.key.toLowerCase();
            if (k === 'z' || k === 'y') {
                e.preventDefault();
                e.stopPropagation();
            }
        }
    }, []);

    const handleCopy = useCallback((e) => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return;

        const range = sel.getRangeAt(0);
        const container = document.createElement('div');
        container.appendChild(range.cloneContents());

        const spans = container.querySelectorAll('[data-ph]');
        spans.forEach(span => {
            const name = span.getAttribute('data-ph');
            if (name) {
                span.replaceWith(document.createTextNode(`[${name}]`));
            }
        });

        const cleanText = container.textContent || container.innerText;
        if (cleanText) {
            e.preventDefault();
            e.clipboardData?.setData('text/plain', cleanText);
        }
    }, []);

    const handleCut = useCallback((e) => {
        handleCopy(e);
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            range.deleteContents();
            flushValue();
        }
    }, [handleCopy, flushValue]);

    return (
        <div
            onClick={() => {
                const el = innerRef.current;
                if (el && document.activeElement !== el) el.focus();
            }}
            className={`relative flex-1 min-w-0 h-[26px] rounded
                        border bg-white cursor-text overflow-hidden
                        ${focused ? 'border-[#4a90d9]' : 'border-[#d0d0d0]'}`}
        >
            <div
                ref={innerRef}
                contentEditable
                suppressContentEditableWarning
                spellCheck={false}
                onInput={handleInput}
                onPaste={handlePaste}
                onKeyDown={handleKeyDown}
                onCopy={handleCopy}
                onCut={handleCut}
                onFocus={() => setFocused(true)}
                onBlur={() => { setFocused(false); flushValue(); }}
                className="absolute inset-0 w-full h-full
                           px-1 text-xs font-mono text-[#333333]
                           outline-none whitespace-pre overflow-x-auto overflow-y-hidden"
                style={{
                    lineHeight: '24px',
                    caretColor: '#4a90d9',
                    scrollbarWidth: 'none',
                    wordBreak: 'normal',
                }}
            />
            {!hidePlaceholder && (() => {
                const v = normalizeDefaultValue(value);
                if (v.text || focused) return null;
                return (
                    <div className="absolute left-1 top-1/2 -translate-y-1/2
                                    text-xs text-[#aaaaaa] pointer-events-none">
                        {i18n.t('paramVarList.defaultValue')}
                    </div>
                );
            })()}
        </div>
    );
}

export default DefaultValueInput;