// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/EditorCanvas.jsx
import { useRef, useEffect, useLayoutEffect, useCallback, useState, useMemo } from 'react';
import i18n from '../../../../../../i18n';
import { createPortal } from 'react-dom';
import {
    ALL_NORMAL_TAG_TYPES,
    ARG_GROUP_CONFIG,
    EDITOR_LINE_HEIGHT,
    EDITOR_PADDING,
    BADGE_HEIGHT,
    BADGE_GAP,
    SELECTION_ACTIVE,
    SELECTION_INACTIVE,
    COMMENT_COLOR,
    HOVER_OVERLAY,
} from '../constants';
import { normalizeColor, colorToCss } from '../utils/naming';
import OverlayArgGroup from './OverlayArgGroup';
import OverlayExecutor from './OverlayExecutor';

const EXECUTOR_KEY_PREFIX = 'executorKey:';
const SCROLLBAR_WIDTH = 10;

// 🔥 取 param_var 的底纹色（外层方括号区域用）
const PARAM_VAR_BG = (() => {
    const cfg = ALL_NORMAL_TAG_TYPES.find(t => t.type === 'param_var');
    return cfg ? cfg.bg : null;
})();

function isTagHovered(tag, hoveredTagId) {
    if (!tag || !hoveredTagId) return false;
    if (hoveredTagId === tag.id) return true;
    if (typeof hoveredTagId === 'string' && hoveredTagId.startsWith(EXECUTOR_KEY_PREFIX)) {
        if (tag.type !== 'executor') return false;
        const key = hoveredTagId.slice(EXECUTOR_KEY_PREFIX.length);
        return (tag.text || '').trim() === key;
    }
    return false;
}

function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br/>');
}

// ============================================================
// 渲染单个占位符
//   - 外层 span：铺 param_var 的红色底纹（方括号区域显示红色）
//   - 名字 span：占位符自身颜色，左右 box-shadow 扩 2px（不占布局）
// ============================================================
function renderPlaceholderHTML(ph, groupInfo = null, paramVarBg = null, groupIds = '', isHovered = false) {
    const colorCss = ph.colorCss;
    const name = ph.name || '';
    const mode = String(ph.mode || 'free');
    const choices = Array.isArray(ph.choices) ? ph.choices : [];
    const choiceLabel = (v) => {
        if (v === '__EMPTY__') return i18n.t('commandEditorComponents.emptyValue');
        if (v === '__UNSELECTED__') return i18n.t('commandEditorComponents.unselected');
        return String(v ?? '');
    };
    const display = mode === 'free'
        ? (ph.display || '')
        : (mode === 'auto_match'
            ? (choices.length ? `[ ${choices.map(choiceLabel).join(' / ')} ]` : `[ ${i18n.t('commandEditorComponents.unselected')} ]`)
            : `{ ${choices.length ? choices.map(choiceLabel).join(' / ') : i18n.t('commandEditorComponents.unselected')} }`);

    const underlineStyle = groupInfo
        ? (
            'border-bottom: ' +
            (groupInfo.hovered ? ARG_GROUP_CONFIG.borderBottomHover : ARG_GROUP_CONFIG.borderBottom) +
            ';'
        )
        : '';

    const outerBg = paramVarBg || 'transparent';

    return (
        '<span ' +
            'data-ph-name="' + esc(name) + '" ' +
            'title="' + esc(display) + '" ' +
            (groupIds ? 'data-group-seg="' + esc(groupIds) + '" ' : '') +
            'style="' +
                'display: inline-block;' +
                'width: ' + (name.length + 2) + 'ch;' +
                'height: 16px;' +
                'line-height: 16px;' +
                'vertical-align: middle;' +
                'box-sizing: border-box;' +
                'overflow: hidden;' +
                'white-space: nowrap;' +
                'text-align: center;' +
                'background: ' + outerBg + ';' +
                'font-family: inherit;' +
                'font-size: inherit;' +
                'font-weight: inherit;' +
                'border-radius: 0;' +
                'padding: 0;' +
                'margin: 0;' +
                underlineStyle +
                (groupInfo ? 'padding-bottom: 2px;margin-bottom: -2px;' : '') +
                (isHovered ? 'outline: 2px solid ' + colorCss + '; outline-offset: 1px; border-radius: 2px;' : '') +
            '">' +
            '<span style="' +
                'display: block;' +
                'width: 100%;' +
                'color: #fff;' +
                'background: ' + colorCss + ';' +
                'font-weight: bold;' +
                'font-size: inherit;' +
                'height: 16px;' +
                'line-height: 16px;' +
                'overflow: hidden;' +
                'text-overflow: ellipsis;' +
                'text-align: center;' +
                'white-space: nowrap;' +
                'box-sizing: border-box;' +
            '">' + esc(display || '\u200b') + '</span>' +
        '</span>'
    );
}

export default function EditorCanvas({
    textValue, tags, placeholders = [], lines, isScript, maximized, placeholder, fillHeight = false,
    selectionState, isFocused, hoveredTagId, setHoveredTagId, onTagClick,
    executorOverlay, setExecutorOverlay, updateExecutorVersionRequirement, onRemoveExecutor,
    editingArgGroupId, editingNoteValue, setEditingNoteValue, startEditArgGroupNote, commitArgGroupNote, cancelArgGroupNote, deleteEditingArgGroup, updateTagField,
    onChangeText, onScrollExternal, onSelect, onKeyUp, onMouseUp, onMouseDown, onFocus, onBlur,
    textareaRef, showToast, onPlaceholderValueChange,
    revealAll = false,
}) {
    const highlightRef = useRef(null);
    const badgeLayerRef = useRef(null);
    const [badgePositions, setBadgePositions] = useState({});
    const [groupHotzones, setGroupHotzones] = useState({});
    const [phHotzones, setPhHotzones] = useState([]);
    const [hoveredPh, setHoveredPh] = useState(null);
    const [phMenu, setPhMenu] = useState(null);

    const phMap = useMemo(() => {
        const map = new Map();
        for (const p of placeholders || []) {
            map.set(p.name, { ...p, colorCss: colorToCss(normalizeColor(p.color)) });
        }
        return map;
    }, [placeholders]);

    // 🔥 param_var 列表（用于占位符凭证校验）
    const paramVarTags = useMemo(
        () => (tags || []).filter(t => t.type === 'param_var' && t.start >= 0 && t.end > t.start),
        [tags]
    );

    // ============================================================
    // 🔥 核心：只有「落在 param_var 内」且「在 defaultValue.ranges 里」
    //   的 [p_x] 才是真占位符
    // ============================================================
    const validPhRanges = useMemo(() => {
        const list = [];
        const text = textValue || '';
        if (!text) return list;

        const regex = /\[([A-Za-z0-9_]+)\]/g;
        let match;
        while ((match = regex.exec(text)) !== null) {
            const name = match[1];
            const meta = phMap.get(name);
            if (!meta) continue;

            const phStart = match.index;
            const phEnd = match.index + match[0].length;

            list.push({
                ...meta,
                name,
                start: phStart,
                end: phEnd,
                colorCss: meta.colorCss,
            });
        }
        return list;
    }, [textValue, phMap, paramVarTags]);

    const handleKeyDown = useCallback((e) => {
        if (e.ctrlKey || e.metaKey) return;
        const ta = textareaRef.current;
        if (!ta) return;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;

        const touched = validPhRanges.filter((p) => {
            if (start !== end) return start < p.end && end > p.start;
            if (e.key === 'Backspace') return start > p.start && start <= p.end;
            if (e.key === 'Delete') return start >= p.start && start < p.end;
            return start > p.start && start < p.end;
        });

        if (touched.length > 0) {
            if (e.key === 'Backspace' || e.key === 'Delete') {
                e.preventDefault();
                let from = start;
                let to = end;
                for (const p of touched) {
                    from = Math.min(from, p.start);
                    to = Math.max(to, p.end);
                }
                if (from === to) {
                    from = touched[0].start;
                    to = touched[0].end;
                }
                onChangeText(textValue.slice(0, from) + textValue.slice(to));
                setTimeout(() => {
                    const el = textareaRef.current;
                    if (el) el.setSelectionRange(from, from);
                }, 0);
                return;
            }
            if (e.key.length === 1) {
                e.preventDefault();
            }
            return;
        }

        const insideParam = tags.find(t =>
            t.type === 'param_var' &&
            ((start > t.start && start < t.end) || (end > t.start && end < t.end) || (start < t.start && end > t.end))
        );

        if (insideParam) {
            if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') {
                e.preventDefault();
                if (showToast) showToast(i18n.t('commandEditorComponents.cannotEditVar'));
                return;
            }
        }
    }, [textValue, tags, validPhRanges, onChangeText, textareaRef, showToast]);

    const handleBeforeInput = useCallback((e) => {
        const ta = textareaRef.current;
        if (!ta) return;
        if (e.inputType === 'insertFromPaste') return;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;

        for (const p of validPhRanges) {
            if (Math.max(start, p.start) < Math.min(end, p.end) || (start === end && start > p.start && start < p.end)) {
                e.preventDefault();
                return;
            }
        }

        const insideParam = tags.find(t =>
            t.type === 'param_var' &&
            ((start > t.start && start < t.end) || (end > t.start && end < t.end) || (start < t.start && end > t.end))
        );

        if (insideParam) {
            if (e.inputType === 'deleteContentBackward' || e.inputType === 'deleteContentForward' || e.inputType === 'insertText' || e.inputType === 'insertCompositionText') {
                e.preventDefault();
                if (showToast) showToast(i18n.t('commandEditorComponents.cannotEditVar'));
                return;
            }
        }
    }, [tags, validPhRanges, showToast, textareaRef]);

    const expandSelectionToPlaceholders = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        let start = ta.selectionStart;
        let end = ta.selectionEnd;
        if (start === end) return;
        let changed = false;
        for (const p of validPhRanges) {
            if (start < p.end && end > p.start) {
                if (start > p.start) { start = p.start; changed = true; }
                if (end < p.end) { end = p.end; changed = true; }
            }
        }
        if (changed) ta.setSelectionRange(start, end);
    }, [validPhRanges, textareaRef]);

    const handleAtomicSelect = useCallback(() => {
        expandSelectionToPlaceholders();
        onSelect?.();
    }, [expandSelectionToPlaceholders, onSelect]);

    const handleAtomicKeyUp = useCallback((e) => {
        expandSelectionToPlaceholders();
        onKeyUp?.(e);
    }, [expandSelectionToPlaceholders, onKeyUp]);

    const handleAtomicMouseUp = useCallback((e) => {
        expandSelectionToPlaceholders();
        onMouseUp?.(e);
    }, [expandSelectionToPlaceholders, onMouseUp]);

    const handleCopyOrCut = useCallback(() => {
        expandSelectionToPlaceholders();
    }, [expandSelectionToPlaceholders]);

    const handlePasteAtomic = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        if (ta.selectionStart === ta.selectionEnd) {
            const pos = ta.selectionStart;
            const p = validPhRanges.find((r) => pos > r.start && pos < r.end);
            if (p) ta.setSelectionRange(p.end, p.end);
        } else {
            expandSelectionToPlaceholders();
        }
    }, [expandSelectionToPlaceholders, validPhRanges, textareaRef]);

    const renderHighlightedHTML = useCallback(() => {
        const text = textValue || '';
        if (!text) return '';

        const normalRanges = tags.filter(t => t.type !== 'arg_group' && t.start >= 0 && t.end > t.start).map(t => ({ ...t, config: ALL_NORMAL_TAG_TYPES.find(tt => tt.type === t.type) })).filter(t => t.config);
        const groupRanges = tags.filter(t => t.type === 'arg_group' && t.start >= 0 && t.end > t.start);
        const selStart = selectionState.start;
        const selEnd = selectionState.end;
        const hasSelection = selEnd > selStart;
        const selColor = isFocused ? SELECTION_ACTIVE : SELECTION_INACTIVE;

        const points = new Set([0, text.length]);
        normalRanges.forEach(t => { points.add(t.start); points.add(t.end); });
        groupRanges.forEach(t => { points.add(t.start); points.add(t.end); });
        validPhRanges.forEach(p => { points.add(p.start); points.add(p.end); });
        if (hasSelection) { points.add(selStart); points.add(selEnd); }
        lines.forEach(l => { points.add(l.start); points.add(l.end); });

        const sortedPoints = Array.from(points).sort((a, b) => a - b);
        let html = '';
        const emittedMarkerIds = new Set();
        const emitMarker = (tag) => {
            if (!tag || emittedMarkerIds.has(tag.id)) return;
            emittedMarkerIds.add(tag.id);
            html += '<span data-tag-marker="' + tag.id + '" style="display: inline; position: relative; width: 0; height: 0;"></span>';
        };

        for (let i = 0; i < sortedPoints.length - 1; i++) {
            const start = sortedPoints[i];
            const end = sortedPoints[i + 1];
            if (start >= end) continue;

            const coveringPhs = validPhRanges.filter(p => p.start <= start && p.end >= end);

            if (coveringPhs.length > 0) {
                const coveringPh = coveringPhs[0];
                if (start === coveringPh.start) {
                    // 参数值以占位符开头（甚至整段就是一个占位符）时，普通文本分支不会执行，这里补发标记
                    normalRanges
                        .filter(t => t.start >= coveringPh.start && t.start <= coveringPh.end)
                        .forEach(emitMarker);
                    // 🔥 找包住这个占位符的 param_var
                    let coveringPv = null;
                    for (const t of paramVarTags) {
                        if (t.start <= coveringPh.start && t.end >= coveringPh.end) {
                            if (!coveringPv || (t.end - t.start) < (coveringPv.end - coveringPv.start)) {
                                coveringPv = t;
                            }
                        }
                    }

                    const coveringGroupsForPh = groupRanges.filter(
                        g => g.start <= coveringPh.start && g.end >= coveringPh.end
                    );
                    const phInGroup = coveringGroupsForPh.length > 0;
                    const phGroupHovered = revealAll || coveringGroupsForPh.some(g => g.id === hoveredTagId);

                    html += renderPlaceholderHTML(
                        coveringPh,
                        phInGroup ? { hovered: phGroupHovered } : null,
                        coveringPv ? PARAM_VAR_BG : null,
                        coveringGroupsForPh.map(g => g.id).join(',')
                    );
                }
                continue;
            }

            const startingNormals = normalRanges.filter(t => t.start === start);
            startingNormals.forEach(emitMarker);

            const segmentText = text.substring(start, end);
            const isComment = lines.some(l => l.isComment && start >= l.start && end <= l.end);
            if (isComment) {
                const escaped = esc(segmentText);
                const inSelection = hasSelection && start >= selStart && end <= selEnd;
                if (inSelection) {
                    html += `<span style="color: ${COMMENT_COLOR}; box-shadow: inset 0 -1.4em 0 0 ${selColor};">${escaped}</span>`;
                } else {
                    html += `<span style="color: ${COMMENT_COLOR};">${escaped}</span>`;
                }
                continue;
            }

            const coveringNormals = normalRanges.filter(t => t.start <= start && t.end >= end);
            const coveringGroups = groupRanges.filter(t => t.start <= start && t.end >= end);
            const inSelection = hasSelection && start >= selStart && end <= selEnd;

            let bg = 'transparent';
            let fontWeight = 'normal';
            let color = 'inherit';
            let normalHovered = false;
            if (coveringNormals.length > 0) {
                const top = coveringNormals[coveringNormals.length - 1].config;
                bg = top.bg;
                fontWeight = top.fontWeight;
                color = top.textColor;
                normalHovered = revealAll || coveringNormals.some(t => isTagHovered(t, hoveredTagId));
            }

            const hasGroup = coveringGroups.length > 0;
            const groupHovered = revealAll || coveringGroups.some(g => g.id === hoveredTagId);
            let borderBottom = 'none';
            if (hasGroup) borderBottom = groupHovered ? ARG_GROUP_CONFIG.borderBottomHover : ARG_GROUP_CONFIG.borderBottom;

            const escaped = esc(segmentText);
            const hasStyle = bg !== 'transparent' || fontWeight !== 'normal' || color !== 'inherit' || hasGroup || inSelection || normalHovered;

            if (!hasStyle) {
                html += escaped;
            } else {
                const styleParts = [];
                if (color !== 'inherit') styleParts.push(`color: ${color}`);
                if (fontWeight !== 'normal') styleParts.push(`font-weight: ${fontWeight}`);

                if (inSelection) {
                    styleParts.push(`box-shadow: inset 0 -1.4em 0 0 ${selColor}`);
                    if (bg !== 'transparent') {
                        styleParts.push(`background-image: linear-gradient(${bg}, ${bg})`);
                        styleParts.push(`background-clip: content-box`);
                    }
                } else if (bg !== 'transparent' || normalHovered) {
                    const baseBg = bg !== 'transparent' ? bg : 'transparent';
                    if (normalHovered && baseBg !== 'transparent') {
                        styleParts.push(`background-image: linear-gradient(${HOVER_OVERLAY}, ${HOVER_OVERLAY}), linear-gradient(${baseBg}, ${baseBg})`);
                        styleParts.push(`background-clip: content-box`);
                        styleParts.push(`box-shadow: inset 0 -1.4em 0 0 ${baseBg}`);
                    } else if (normalHovered) {
                        styleParts.push(`box-shadow: inset 0 -1.4em 0 0 ${HOVER_OVERLAY}`);
                    } else {
                        styleParts.push(`box-shadow: inset 0 -1.4em 0 0 ${baseBg}`);
                    }
                }

                if (hasGroup) {
                    styleParts.push(`border-bottom: ${borderBottom}`);
                    styleParts.push('padding-bottom: 2px');
                    styleParts.push('margin-bottom: -2px');
                }
                const groupAttr = coveringGroups.length > 0 ? ` data-group-seg="${coveringGroups.map(g => g.id).join(',')}"` : '';
                html += `<span${groupAttr} style="${styleParts.join('; ')};">${escaped}</span>`;
            }
        }
        return html;
    }, [textValue, tags, validPhRanges, selectionState, isFocused, lines, hoveredTagId, revealAll, paramVarTags]);

    const measurePositions = useCallback(() => {
        const highlightEl = highlightRef.current;
        if (!highlightEl) return;

        const positions = {};
        highlightEl.querySelectorAll('[data-tag-marker]').forEach(marker => {
            positions[marker.getAttribute('data-tag-marker')] = { left: marker.offsetLeft, top: marker.offsetTop };
        });
        setBadgePositions(positions);

        const hotzones = {};
        const segEls = highlightEl.querySelectorAll('[data-group-seg]');
        const highlightRect = highlightEl.getBoundingClientRect();
        segEls.forEach(el => {
            const gids = (el.getAttribute('data-group-seg') || '').split(',').filter(Boolean);
            if (gids.length === 0) return;
            const r = el.getBoundingClientRect();
            for (const gid of gids) {
                if (!hotzones[gid]) hotzones[gid] = [];
                hotzones[gid].push({ left: r.left - highlightRect.left, top: r.top - highlightRect.top, width: r.width, height: r.height });
            }
        });
        setGroupHotzones(hotzones);

        const phZones = [];
        highlightEl.querySelectorAll('[data-ph-name]').forEach(el => {
            const name = el.getAttribute('data-ph-name');
            const r = el.getBoundingClientRect();
            phZones.push({
                name,
                left: r.left - highlightRect.left,
                top: r.top - highlightRect.top,
                width: r.width,
                height: r.height,
            });
        });
        setPhHotzones(phZones);
    }, []);

    const syncScroll = useCallback(() => {
        const ta = textareaRef.current, hl = highlightRef.current, bl = badgeLayerRef.current;
        if (!ta) return;
        if (hl) hl.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
        if (bl) bl.style.transform = `translate(${-ta.scrollLeft}px, ${-ta.scrollTop}px)`;
    }, [textareaRef]);

    const handleScroll = useCallback(() => {
        syncScroll();
        if (onScrollExternal) onScrollExternal();
    }, [syncScroll, onScrollExternal]);

    useLayoutEffect(() => {
        const highlightEl = highlightRef.current;
        if (!highlightEl) return;
        highlightEl.innerHTML = renderHighlightedHTML();
        const raf = requestAnimationFrame(() => { measurePositions(); syncScroll(); });
        return () => cancelAnimationFrame(raf);
    }, [textValue, tags, validPhRanges, selectionState, isFocused, hoveredTagId, revealAll, renderHighlightedHTML, measurePositions, syncScroll]);

    useEffect(() => {
        const handleResize = () => { measurePositions(); syncScroll(); };
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, [measurePositions, syncScroll]);

    const getGroupAnchor = useCallback((gid) => {
        const rects = groupHotzones[gid];
        if (!rects || rects.length === 0) return null;
        let best = rects[0];
        for (const r of rects) {
            if (r.top < best.top || (r.top === best.top && r.left < best.left)) best = r;
        }
        return best;
    }, [groupHotzones]);

    const argGroups = tags.filter(t => t.type === 'arg_group');
    const executorOverlayTag = executorOverlay ? tags.find(t => t.id === executorOverlay.tagId) : null;
    const height = fillHeight ? '100%' : (isScript ? '120px' : (maximized ? '420px' : '320px'));

    return (
        <div className="relative w-full rounded border border-[#d0d0d0] bg-[#fdfdfd]" style={{ height, overflow: 'hidden', cursor: 'text' }}>
            <style>{`
                .bioslurm-cmd-textarea::selection { background: transparent; }
                .bioslurm-cmd-textarea::-moz-selection { background: transparent; }
                .bioslurm-cmd-textarea::-webkit-scrollbar { width: ${SCROLLBAR_WIDTH}px; height: ${SCROLLBAR_WIDTH}px; }
                .bioslurm-cmd-textarea::-webkit-scrollbar-thumb { background: #c0c0c0; border-radius: ${SCROLLBAR_WIDTH / 2}px; }
            `}</style>

            <textarea
                ref={textareaRef}
                value={textValue}
                onChange={(e) => onChangeText(e.target.value)}
                onKeyDown={handleKeyDown}
                onBeforeInput={handleBeforeInput}
                onScroll={handleScroll}
                onSelect={handleAtomicSelect}
                onKeyUp={handleAtomicKeyUp}
                onMouseUp={handleAtomicMouseUp}
                onCopy={handleCopyOrCut}
                onCut={handleCopyOrCut}
                onPaste={handlePasteAtomic}
                onMouseDown={onMouseDown}
                onFocus={onFocus}
                onBlur={onBlur}
                wrap="off"
                placeholder={placeholder}
                className="bioslurm-cmd-textarea absolute inset-0 w-full h-full font-mono text-sm text-transparent focus:outline-none resize-none z-20"
                style={{
                    fontFamily: 'Consolas, "Courier New", monospace',
                    lineHeight: EDITOR_LINE_HEIGHT, caretColor: '#1e5b9e', padding: EDITOR_PADDING,
                    paddingRight: `calc(12px + ${SCROLLBAR_WIDTH}px)`, overflowY: 'scroll', overflowX: 'auto',
                    whiteSpace: 'pre', backgroundColor: '#fdfdfd', cursor: 'text',
                }}
                spellCheck={false}
            />

            <div
                ref={highlightRef}
                className="absolute top-0 left-0 font-mono text-sm whitespace-pre pointer-events-none"
                style={{
                    fontFamily: 'Consolas, "Courier New", monospace', lineHeight: EDITOR_LINE_HEIGHT,
                    color: '#333', padding: EDITOR_PADDING, paddingRight: `calc(12px + ${SCROLLBAR_WIDTH}px)`,
                    willChange: 'transform', minWidth: '100%', minHeight: '100%', zIndex: 25, cursor: 'text',
                    whiteSpace: 'pre', wordBreak: 'keep-all',
                }}
            />

            <div
                ref={badgeLayerRef}
                className="absolute top-0 left-0 pointer-events-none"
                style={{
                    padding: EDITOR_PADDING, paddingRight: `calc(12px + ${SCROLLBAR_WIDTH}px)`,
                    willChange: 'transform', minWidth: '100%', minHeight: '100%', zIndex: 40, cursor: 'text',
                }}
            >
                {phHotzones.map((z, idx) => (
                    <div
                        key={`ph-zone-${idx}`}
                        className="absolute"
                        style={{
                            left: z.left,
                            top: z.top,
                            width: z.width,
                            height: z.height,
                            pointerEvents: 'auto',
                            zIndex: hoveredPh?.name === z.name ? 998 : 1,
                        }}
                        onMouseEnter={() => setHoveredPh({
                            name: z.name,
                            left: z.left,
                            top: z.top,
                            width: z.width,
                            height: z.height,
                        })}
                        onMouseLeave={() => setHoveredPh(null)}
                        onClick={(e) => {
                            e.stopPropagation();
                            const ph = phMap.get(z.name);
                            if (!ph || String(ph.mode || '') !== 'pre_select') return;
                            const choices = Array.isArray(ph.choices) ? ph.choices : [];
                            if (choices.length === 0) return;
                            const rect = e.currentTarget.getBoundingClientRect();
                            setPhMenu({
                                name: z.name,
                                left: rect.left,
                                top: rect.bottom + 4,
                                choices,
                                value: String(ph.value ?? ''),
                            });
                        }}
                    />
                ))}

                {Object.entries(badgePositions).map(([tagId, pos]) => {
                    const tag = tags.find(t => t.id === tagId);
                    if (!tag || tag.type === 'arg_group') return null;
                    const config = ALL_NORMAL_TAG_TYPES.find(t => t.type === tag.type);
                    if (!config) return null;
                    const isHovered = revealAll || isTagHovered(tag, hoveredTagId);
                    const isParamVar = tag.type === 'param_var';
                    const isExecutor = tag.type === 'executor';

                    return (
                        <span
                            key={tagId}
                            onMouseEnter={() => setHoveredTagId(tagId)}
                            onMouseLeave={() => setHoveredTagId(null)}
                            onClick={(e) => {
                                if (isParamVar) {
                                    onTagClick?.(tagId);
                                } else if (isExecutor) {
                                    e.stopPropagation();
                                    const w = e.currentTarget.offsetWidth || 60;
                                    setExecutorOverlay(prev => {
                                        if (prev?.tagId === tagId) return null;
                                        return {
                                            tagId, anchor: { left: pos.left, top: pos.top - BADGE_HEIGHT - BADGE_GAP, width: w, height: BADGE_HEIGHT },
                                        };
                                    });
                                }
                            }}
                            className="absolute select-none pointer-events-auto"
                            style={{
                                left: pos.left, top: pos.top, transform: `translateY(-${BADGE_HEIGHT + BADGE_GAP -2}px)`,
                                padding: '1px 6px', height: BADGE_HEIGHT, lineHeight: `${BADGE_HEIGHT - 2}px`, borderRadius: 3,
                                backgroundColor: config.color, color: '#ffffff', fontSize: 10, fontWeight: 500, whiteSpace: 'nowrap',
                                boxShadow: isHovered ? '0 3px 10px rgba(0,0,0,0.35)' : '0 1px 2px rgba(0,0,0,0.15)',
                                cursor: (isParamVar || isExecutor) ? 'pointer' : 'text', zIndex: isHovered ? 999 : 1,
                            }}
                        >
                            {isParamVar ? tag.var_name : config.label}
                        </span>
                    );
                })}

                <OverlayArgGroup
                    argGroups={argGroups}
                    groupHotzones={groupHotzones}
                    hoveredTagId={hoveredTagId}
                    setHoveredTagId={setHoveredTagId}
                    editingArgGroupId={editingArgGroupId}
                    editingNoteValue={editingNoteValue}
                    setEditingNoteValue={setEditingNoteValue}
                    getGroupAnchor={getGroupAnchor}
                    startEditArgGroupNote={startEditArgGroupNote}
                    commitArgGroupNote={commitArgGroupNote}
                    cancelArgGroupNote={cancelArgGroupNote}
                    deleteEditingArgGroup={deleteEditingArgGroup}
                    updateTagField={updateTagField}
                />

                {executorOverlay && executorOverlayTag && (
                    <OverlayExecutor
                        anchor={executorOverlay.anchor}
                        tag={executorOverlayTag}
                        onClose={() => setExecutorOverlay?.(null)}
                        onUpdateVersionRequirement={updateExecutorVersionRequirement}
                        onRemoveTag={onRemoveExecutor}
                    />
                )}

                {(() => {
                    const targets = revealAll
                        ? phHotzones.map(z => ({ ...z, __all: true }))
                        : (hoveredPh ? [{ ...hoveredPh, __all: false }] : []);

                    if (targets.length === 0) return null;

                    const renderOne = (target, idx) => {
                        const ph = (placeholders || []).find(p => p.name === target.name);
                        if (!ph) return null;

                        const modeLabel = {
                            free: i18n.t('commandEditorComponents.freeString'),
                            pre_select: i18n.t('commandEditorComponents.preSelect'),
                            auto_match: i18n.t('commandEditorComponents.autoMatch'),
                        }[ph.mode] || i18n.t('commandEditorComponents.freeString');

                        let contentItems;
                        if (ph.mode === 'free' || !ph.mode) {
                            const v = ph.value;
                            contentItems = (v == null || String(v) === '')
                                ? []
                                : [{ text: String(v), isEmpty: false }];
                        } else {
                            const arr = Array.isArray(ph.choices) ? ph.choices : [];
                            const labelOf = (v) => {
                                if (v === '__EMPTY__') return i18n.t('commandEditorComponents.emptyValue');
                                if (v === '__UNSELECTED__') return i18n.t('commandEditorComponents.unselected');
                                return String(v);
                            };
                            contentItems = arr.length === 0
                                ? [{ text: i18n.t('commandEditorComponents.emptyValue'), isEmpty: true }]
                                : arr.map(v => (
                                    (v === '' || v == null)
                                        ? { text: i18n.t('commandEditorComponents.emptyValue'), isEmpty: true }
                                        : { text: labelOf(v), isEmpty: false }
                                ));
                        }

                        return (
                            <div
                                key={`ph-tip-${idx}`}
                                className="absolute pointer-events-none select-none"
                                style={{
                                    left: target.left,
                                    top: target.top + target.height + 4,
                                    zIndex: target.__all ? 990 + idx : 1000,
                                }}
                            >
                                <div className="bg-white border border-[#d0d0d0] rounded shadow-lg px-1.5 py-1.5 text-[11px] text-[#333333] whitespace-nowrap max-w-[360px]">
                                    <div className="flex items-center gap-1">
                                        <span
                                            className="inline-block w-2 h-2 rounded-sm flex-shrink-0 border border-black/20"
                                            style={{ background: colorToCss(normalizeColor(ph.color)) }}
                                        />
                                        <span className="text-[#4a90d9]">{modeLabel}</span>
                                    </div>
                                    {contentItems.length > 0 && (
                                        <div
                                            className="mt-0.5 font-mono flex flex-col gap-0.5 max-h-[160px] overflow-y-auto thin-scrollbar"
                                            title={contentItems.map(c => c.text).join('\n')}
                                        >
                                            {contentItems.map((c, i) => (
                                                <div
                                                    key={i}
                                                    className="flex items-center gap-1.5 whitespace-nowrap"
                                                >
                                                    <span className={c.isEmpty ? 'text-[#999999]' : 'text-[#333333]'}>
                                                        {c.isEmpty ? c.text : `${c.text}`}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    };

                    return <>{targets.map((t, i) => renderOne(t, i))}</>;
                })()}
            </div>

            {phMenu && createPortal(
                <div
                    data-ph-menu="true"
                    className="fixed z-[2000000] bg-white border border-[#c8c8c8] rounded shadow-lg py-0.5 min-w-[120px] max-h-[200px] overflow-y-auto thin-scrollbar"
                    style={{ left: phMenu.left, top: phMenu.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {phMenu.choices.map((choice) => {
                        const label = choice === '__EMPTY__' ? i18n.t('commandEditorComponents.emptyValue')
                            : choice === '__UNSELECTED__' ? i18n.t('commandEditorComponents.unselected') : choice;
                        return (
                            <button
                                key={choice}
                                type="button"
                                onClick={() => {
                                    onPlaceholderValueChange?.(phMenu.name, choice);
                                    setPhMenu(null);
                                }}
                                className={`w-full text-left px-2 py-1 text-[11px] hover:bg-[#eef5fd] ${
                                    choice === phMenu.value ? 'text-[#4a90d9] font-semibold' : 'text-[#333333]'
                                }`}
                            >
                                {label}
                            </button>
                        );
                    })}
                </div>,
                document.body
            )}
        </div>
    );
}