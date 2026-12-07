// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/MainCommandList.jsx
import { useState, useEffect, useRef } from 'react';
import i18n from '../../../../../../i18n';
import { createPortal } from 'react-dom';

export default function MainCommandList({
    mainCommands,
    hoveredTagId,
    setHoveredTagId,
    onRemoveCommand,
    onAddCustom,
    onUpdateVersionCommand,
    adding,
    onAddingChange,
}) {
    const [draft, setDraft] = useState('');
    const [versionEditor, setVersionEditor] = useState(null);
    const versionRef = useRef(null);
    const inputRef = useRef(null);

    useEffect(() => {
        if (!versionEditor) return undefined;
        const onDown = (e) => {
            if (versionRef.current?.contains(e.target)) return;
            setVersionEditor(null);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [versionEditor]);

    const openVersionEditor = (e, group) => {
        const vr = group.tags[0]?.versionRequirement || {};
        const value = vr.mode === 'specific' ? (vr.value || '') : '';
        const r = e.currentTarget.getBoundingClientRect();
        const width = 260;
        let left = r.left;
        if (left + width > window.innerWidth - 8) left = Math.max(8, r.right - width);
        setVersionEditor({ key: group.key, group, value, left, top: r.bottom + 4 });
    };

    const saveVersion = () => {
        if (!versionEditor) return;
        const value = versionEditor.value.trim();
        onUpdateVersionCommand?.(versionEditor.group, {
            mode: value ? 'specific' : 'any',
            value,
        });
        setVersionEditor(null);
    };

    useEffect(() => {
        if (!adding) {
            setDraft('');
            return;
        }
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, [adding]);

    const closeAdd = () => {
        setDraft('');
        onAddingChange?.(false);
    };

    const commit = () => {
        const trimmed = draft.trim();
        if (!trimmed) {
            closeAdd();
            return;
        }
        onAddCustom?.(trimmed);
        closeAdd();
    };

    return (
        <div className="flex flex-col gap-1.5">
            {mainCommands.map(group => {
                const hoverKey = `executorKey:${group.key}`;
                const isHovered = hoveredTagId === hoverKey;

                // 统计：输入区标注的数量
                const inputCount = group.tags.filter(t => t.start >= 0).length;
                const vr = group.tags[0]?.versionRequirement || {};
                const versionValue = vr.mode === 'specific' ? (vr.value || '') : '';
                const versionLabel = versionValue || i18n.t('commandEditorComponents.unlimitedVersion');

                return (
                    <div
                        key={group.key}
                        onMouseEnter={() => {
                            if (inputCount > 0) setHoveredTagId(hoverKey);
                        }}
                        onMouseLeave={() => {
                            if (inputCount > 0) setHoveredTagId(null);
                        }}
                        className={`flex flex-wrap items-center gap-2 px-1 py-0 rounded text-xs transition-colors ${
                            isHovered ? 'bg-yellow-50' : 'hover:bg-[#f5f9ff]'
                        }`}
                        title={
                            inputCount > 1
                                ? i18n.t('commandEditorComponents.sameCommands', { count: inputCount })
                                : group.text
                        }
                    >
                        <span className="flex-1 min-w-[80px] min-w-0">
                            <span
                                className="inline-block max-w-full truncate rounded-md bg-[#2b2b2b] px-2 py-1 font-mono text-[12px] text-white"
                                title={group.text}
                            >
                                {group.text}
                            </span>
                        </span>

                        <button
                            type="button"
                            onClick={(e) => openVersionEditor(e, group)}
                            className="shrink-0 px-1 py-0 rounded border border-transparent bg-transparent text-[10px] leading-4 text-[#8a8a8a] hover:border-[#d8d8d8] hover:bg-[#fafafa] hover:text-[#4a90d9]"
                            title={i18n.t('commandEditorComponents.versionEditTitle')}
                        >
                            {i18n.t('commandEditorComponents.versionLabel')}{versionLabel}
                        </button>

                        {inputCount > 1 && (
                            <span className="text-[10px] text-gray-400 flex-shrink-0">
                                ×{inputCount}
                            </span>
                        )}

                        <button
                            onClick={() => onRemoveCommand?.(group.key)}
                            className="text-red-400 hover:text-red-600 shrink-0"
                            title={i18n.t('commandEditorComponents.deleteAllMarks', { count: group.tags.length })}
                        >
                            ✕
                        </button>
                    </div>
                );
            })}

            {adding && (
                <div className="flex items-center gap-1 bg-white border border-[#4a90d9] rounded px-1.5 py-1 text-xs">
                    <input
                        ref={inputRef}
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                commit();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                closeAdd();
                            }
                        }}
                        onBlur={() => {
                            setTimeout(() => {
                                if (!draft.trim()) {
                                    onAddingChange?.(false);
                                } else {
                                    commit();
                                }
                            }, 100);
                        }}
                        placeholder={i18n.t('commandEditorComponents.mainCommandPlaceholder')}
                        className="flex-1 min-w-0 border-none outline-none bg-transparent text-[11px] font-mono text-[#333333]"
                        spellCheck={false}
                    />
                    <button
                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={commit}
                        className="flex-shrink-0 px-1.5 py-0.5 rounded bg-[#4a90d9] hover:bg-[#3a7bc8] text-white text-[10px]"
                    >
                        {i18n.t('commandEditorComponents.add')}
                    </button>
                    <button
                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={closeAdd}
                        className="flex-shrink-0 text-red-400 hover:text-red-600 text-[10px]"
                    >
                        ✕
                    </button>
                </div>
            )}

            {!adding && mainCommands.length === 0 && (
                <div className="text-[10px] text-gray-400 py-1 px-1">{i18n.t('commandEditorComponents.empty')}</div>
            )}

            {versionEditor && createPortal(
                <div
                    ref={versionRef}
                    className="fixed z-[2000002] w-[260px] bg-white border border-[#c8c8c8] rounded shadow-xl p-2"
                    style={{ left: versionEditor.left, top: versionEditor.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="text-[11px] text-[#555] font-semibold mb-1">{i18n.t('commandEditorComponents.versionReq')}</div>
                    <input
                        autoFocus
                        value={versionEditor.value}
                        onChange={(e) => setVersionEditor((v) => ({ ...v, value: e.target.value }))}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') { e.preventDefault(); saveVersion(); }
                            if (e.key === 'Escape') { e.preventDefault(); setVersionEditor(null); }
                        }}
                        placeholder={i18n.t('commandEditorComponents.versionPlaceholder')}
                        className="w-full h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1.5 font-mono focus:outline-none focus:border-[#4a90d9]"
                        spellCheck={false}
                    />
                    <div className="text-[10px] text-[#999] mt-1 leading-snug">
                        {i18n.t('commandEditorComponents.versionHelp')}
                    </div>
                    <div className="flex justify-end gap-1 mt-1.5">
                        <button type="button" className="px-2 py-0.5 text-[11px] border rounded" onClick={() => setVersionEditor(null)}>{i18n.t('commandEditorComponents.cancel')}</button>
                        <button type="button" className="px-2 py-0.5 text-[11px] text-white rounded bg-[#4a90d9]" onClick={saveVersion}>{i18n.t('commandEditorComponents.save')}</button>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}