// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/ParamVarCard.jsx
import { useCallback, useMemo, memo, useState, useRef, useEffect } from 'react';
import i18n from '../../../../../../../i18n';
import { normalizeColor, colorToCss } from '../../utils';
import {
    placeCaretAtEnd,
    insertPhSpanAtCaret,
    getSelectionOffsets,
    setSelectionOffsets,
    domToValue,
} from './utils';

import DefaultValueInput from './DefaultValueInput';
import PlaceholderInsertMenu from './PlaceholderInsertMenu';

const ParamVarCard = memo(function ParamVarCard({
    tag,
    isHovered,
    onMouseEnter,
    onMouseLeave,
    onRemoveTag,
    onUpdateTagField,
    onUpdateDefault,
    placeholders,
}) {
    const addBtnRef = useRef(null);
    const editableRef = useRef(null);
    const phColorMapRef = useRef({});
    const [insertMenu, setInsertMenu] = useState(null);

    const noteTextRef = useRef(null);
    const [isEditingNote, setIsEditingNote] = useState(false);
    const [isHoverNote, setIsHoverNote] = useState(false);

    const currentNote = tag.note || '';
    const hasNote = currentNote.trim().length > 0;
    const showNoteRow = hasNote || isEditingNote;

    useEffect(() => {
        if (isEditingNote && noteTextRef.current) {
            const el = noteTextRef.current;
            el.style.height = 'auto';
            el.style.height = `${el.scrollHeight}px`;
        }
    }, [isEditingNote, currentNote]);

    useMemo(() => {
        const map = {};
        for (const p of placeholders || []) {
            if (!p || !p.name) continue;
            map[p.name] = colorToCss(normalizeColor(p.color));
        }
        phColorMapRef.current = map;
        return map;
    }, [placeholders]);

    const lastSelRef = useRef(null);

    const handleOpenInsertMenu = useCallback(() => {
        const btn = addBtnRef.current;
        if (!btn) return;
        const rect = btn.getBoundingClientRect();
        setInsertMenu({ anchor: rect });
    }, []);

    const handleCloseInsertMenu = useCallback(() => {
        setInsertMenu(null);
    }, []);

    const handlePickPlaceholder = useCallback((phName) => {
        const el = editableRef.current;
        if (!el) return;
        if (document.activeElement !== el) {
            el.focus();
            // 之前选中的区间要恢复，否则会插到末尾
            const saved = lastSelRef.current;
            if (!saved || !setSelectionOffsets(el, saved)) placeCaretAtEnd(el);
        }
        insertPhSpanAtCaret(el, phName, phColorMapRef.current);

        const next = domToValue(el);
        if (onUpdateDefault) onUpdateDefault(tag.id, next);
        else onUpdateTagField(tag.id, 'defaultValue', next);
    }, [tag.id, onUpdateDefault, onUpdateTagField]);

    const handleStartNote = () => {
        setIsEditingNote(true);
        setIsHoverNote(false);
        setTimeout(() => {
            if (noteTextRef.current) {
                noteTextRef.current.focus();
                const len = noteTextRef.current.value.length;
                noteTextRef.current.setSelectionRange(len, len);
            }
        }, 0);
    };

    const handleNoteChange = (e) => {
        onUpdateTagField(tag.id, 'note', e.target.value);
    };

    const handleNoteBlur = () => {
        setIsEditingNote(false);
    };

    return (
        <div
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            className={`flex flex-col gap-1.5 p-2 rounded border text-xs transition-colors relative ${
                isHovered ? 'bg-yellow-50 border-yellow-300' : 'bg-white border-[#e0e0e0]'
            }`}
        >
            {/* 头部 */}
            <div className="flex items-center gap-2">
                <span
                    className="px-1.5 py-0.5 rounded text-white font-medium shrink-0 font-mono"
                    style={{ backgroundColor: '#e74c3c' }}
                    title={i18n.t('paramVarList.varAutoName')}
                >
                    {tag.var_name || i18n.t('paramVarList.pendingAssign')}
                </span>

                <span className="flex-1" />

                {!hasNote && !isEditingNote && (
                    <button
                        type="button"
                        onClick={handleStartNote}
                        className="flex-shrink-0 px-1.5 py-0.5 rounded border border-dashed border-[#b8cfe8] text-[10px] text-[#4a90d9] hover:bg-[#e8f0fe] hover:border-[#4a90d9] transition-colors"
                        title={i18n.t('paramVarList.addNote')}
                    >
                        {i18n.t('paramVarList.plusNote')}
                    </button>
                )}

                <button
                    onClick={() => onRemoveTag(tag.id)}
                    className="text-red-400 hover:text-red-600 shrink-0"
                    title={i18n.t('paramVarList.deleteParam')}
                >
                    ✕
                </button>
            </div>

            {/* 内容行 */}
            <div className="flex items-start gap-1">
                <span className="text-[10px] text-gray-500 shrink-0 pt-[5px] whitespace-nowrap">{i18n.t('paramVarList.content')}</span>
                <div className="flex-1 min-w-0">
                    <DefaultValueInput
                        value={tag.defaultValue || { text: '', ranges: [] }}
                        onChange={(next) => {
                            if (onUpdateDefault) onUpdateDefault(tag.id, next);
                            else onUpdateTagField(tag.id, 'defaultValue', next);
                        }}
                        placeholders={placeholders || []}
                        onMount={(el) => {
                            editableRef.current = el;
                            if (!el || el.__selHooked) return;
                            el.__selHooked = true;
                            const save = () => {
                                const offs = getSelectionOffsets(el);
                                if (offs) lastSelRef.current = offs;
                            };
                            el.addEventListener('mouseup', save);
                            el.addEventListener('keyup', save);
                            document.addEventListener('selectionchange', save);
                        }}
                    />
                </div>
                <button
                    ref={addBtnRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleOpenInsertMenu}
                    className="flex-shrink-0 w-5 h-5 flex items-center justify-center rounded mt-[2px] border border-dashed border-[#b8cfe8] text-[#4a90d9] hover:bg-[#e8f0fe] hover:border-[#4a90d9] text-[11px] leading-none font-bold transition-colors"
                    title={i18n.t('paramVarList.insertPlaceholder')}
                >
                    +p
                </button>
            </div>

            {/* 备注行 */}
            {showNoteRow && (
                <div className="flex items-start gap-1 relative">
                    <span className="text-[10px] text-gray-500 shrink-0 pt-[3px] whitespace-nowrap">{i18n.t('paramVarList.note')}</span>
                    <div className="flex-1 min-w-0 pr-1">
                        {isEditingNote ? (
                            <textarea
                                ref={noteTextRef}
                                value={currentNote}
                                onChange={handleNoteChange}
                                onBlur={handleNoteBlur}
                                placeholder={i18n.t('paramVarList.notePlaceholder')}
                                className="w-full min-h-[24px] p-1.5 text-[11px] leading-tight bg-white border border-[#4a90d9] rounded text-[#333333] font-sans focus:outline-none resize-none overflow-hidden block"
                                style={{ height: 'auto' }}
                                spellCheck={false}
                            />
                        ) : (
                            <div className="relative">
                                <div
                                    onClick={handleStartNote}
                                    onMouseEnter={() => setIsHoverNote(true)}
                                    onMouseLeave={() => setIsHoverNote(false)}
                                    className={`text-[11px] leading-relaxed break-all cursor-text rounded px-1 py-0.5 transition-colors ${
                                        isHoverNote ? 'bg-[#f0f7ff] text-[#333333]' : 'text-[#555555]'
                                    } line-clamp-1`}
                                    title={i18n.t('paramVarList.editNote')}
                                >
                                    {currentNote || <span className="text-[#aaaaaa] italic">{i18n.t('paramVarList.emptyNote')}</span>}
                                </div>

                                {isHoverNote && currentNote && (
                                    <div
                                        className="absolute left-0 top-full mt-1 z-[100] w-full min-w-[200px] max-w-[400px]
                                                   p-2 bg-[#2d2d30] text-[#e0e0e0] text-[11px] leading-relaxed
                                                   rounded border border-[#3d3d3d] shadow-2xl
                                                   whitespace-pre-wrap break-all pointer-events-none"
                                    >
                                        {currentNote}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {insertMenu && (
                <PlaceholderInsertMenu
                    placeholders={placeholders || []}
                    anchorRect={insertMenu.anchor}
                    onPick={handlePickPlaceholder}
                    onClose={handleCloseInsertMenu}
                />
            )}
        </div>
    );
}, (prev, next) => {
    return (
        prev.tag === next.tag &&
        prev.isHovered === next.isHovered &&
        prev.placeholders === next.placeholders &&
        prev.onMouseEnter === next.onMouseEnter &&
        prev.onMouseLeave === next.onMouseLeave &&
        prev.onRemoveTag === next.onRemoveTag &&
        prev.onUpdateTagField === next.onUpdateTagField &&
        prev.onUpdateDefault === next.onUpdateDefault
    );
});

export default ParamVarCard;