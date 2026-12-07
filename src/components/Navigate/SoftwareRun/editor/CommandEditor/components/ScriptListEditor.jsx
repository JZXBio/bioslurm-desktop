// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ScriptListEditor.jsx
import { useState, useRef, useEffect } from 'react';
import i18n from '../../../../../../i18n';
import { createPortal } from 'react-dom';
import ScriptCodeEditor from '../../../../../ScriptCodeEditor';

/**
 * 附属脚本列表
 * - 每项：白底圆角卡片，行内改名字，右侧「编辑」（内容弹层）/「✕」（删除）
 * - 内容编辑弹层走本地 draft，点「完成」才提交一次
 */
export default function ScriptListEditor({ scripts, onAdd, onUpdate, onRemove }) {
    const [editingId, setEditingId] = useState(null);
    const [editingName, setEditingName] = useState('');
    const nameInputRef = useRef(null);

    useEffect(() => {
        if (!editingId) return;
        const el = nameInputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
            const len = el.value.length;
            try { el.setSelectionRange(len, len); } catch (e) {}
        });
        return () => cancelAnimationFrame(raf);
    }, [editingId]);

    const startRename = (s) => {
        setEditingId(s.id);
        setEditingName(s.name);
    };

    const cancelRename = () => {
        setEditingId(null);
        setEditingName('');
    };

    const commitRename = (s) => {
        if (editingId !== s.id) return;
        const trimmed = (editingName || '').trim();
        setEditingId(null);
        setEditingName('');
        if (trimmed && trimmed !== s.name) {
            onUpdate(s.id, { name: trimmed });
        }
    };

    const [openScript, setOpenScript] = useState(null);
    const [draft, setDraft] = useState({ name: '', content: '' });
    const [codeEditor, setCodeEditor] = useState(null);
    const [overlayTarget, setOverlayTarget] = useState(null);
    const rootRef = useRef(null);

    const openEditor = (s) => {
        setOpenScript(s);
        setCodeEditor(null);
        const host = rootRef.current?.closest?.('[data-editor-content]')
            || rootRef.current?.closest?.('[data-editor-window]')
            || document.body;
        setOverlayTarget(host);
        setDraft({ name: s.name, content: s.content || '' });
    };

    const closeEditor = (commit) => {
        if (!openScript) return;
        if (commit) {
            const trimmedName = (draft.name || '').trim();
            const name = trimmedName || openScript.name;
            const content = draft.content || '';
            const changed =
                name !== openScript.name ||
                content !== (openScript.content || '');
            if (changed) {
                onUpdate(openScript.id, { name, content });
            }
        }
        setOpenScript(null);
        setCodeEditor(null);
        setDraft({ name: '', content: '' });
    };

    return (
        <div ref={rootRef} className="flex flex-col gap-1">
            {scripts.length === 0 ? (
                <div className="text-[10px] text-gray-400 px-1 py-1">{i18n.t('commandEditorComponents.empty')}</div>
            ) : (
                scripts.map((s) => {
                    const isEditing = editingId === s.id;
                    return (
                        <div
                            key={s.id}
                            className="flex items-center gap-1.5 bg-white border border-[#e0e0e0]
                                       rounded px-1.5 py-1 text-xs"
                        >
                            <span className="text-sm flex-shrink-0">📄</span>

                            {isEditing ? (
                                <input
                                    ref={nameInputRef}
                                    type="text"
                                    value={editingName}
                                    onChange={e => setEditingName(e.target.value)}
                                    onKeyDown={e => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            commitRename(s);
                                        } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            cancelRename();
                                        }
                                    }}
                                    onBlur={() => commitRename(s)}
                                    className="flex-1 min-w-0 border border-[#4a90d9] rounded px-1 py-0
                                               text-[11px] font-mono bg-white focus:outline-none"
                                    spellCheck={false}
                                />
                            ) : (
                                <span
                                    onClick={() => startRename(s)}
                                    onDoubleClick={() => startRename(s)}
                                    className="flex-1 min-w-0 truncate font-mono text-[11px]
                                               text-[#333333] cursor-text"
                                    title={i18n.t('commandEditorComponents.chars', { count: (s.content || '').length })}
                                >
                                    {s.name}
                                </span>
                            )}

                            {!isEditing && (
                                <>
                                    <button
                                        onClick={() => openEditor(s)}
                                        className="text-[10px] px-1.5 py-0.5 rounded
                                                   bg-[#e8f0fe] text-[#4a90d9] hover:bg-[#d6e6fc]
                                                   shrink-0"
                                        title={i18n.t('commandEditorComponents.editScriptContent')}
                                    >
                                        {i18n.t('commandEditorComponents.edit')}
                                    </button>
                                    <button
                                        onClick={() => onRemove(s.id)}
                                        className="text-red-400 hover:text-red-600 shrink-0 text-[10px]"
                                        title={i18n.t('commandEditorComponents.deleteScript')}
                                    >
                                        ✕
                                    </button>
                                </>
                            )}
                        </div>
                    );
                })
            )}

            {openScript && overlayTarget && createPortal(
                <div
                    className="absolute inset-0 z-[200000] bg-black/40 flex items-center justify-center"
                    onMouseDown={(e) => {
                        if (e.target === e.currentTarget) closeEditor(false);
                    }}
                >
                    <div
                        className="bg-[#fafafa] rounded-lg shadow-2xl w-[80vw] max-w-[900px] h-[70vh] flex flex-col overflow-hidden"
                        onMouseDown={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                closeEditor(false);
                            }
                        }}
                    >
                        <div className="flex items-center gap-2 px-4 py-2.5 border-b border-[#d0d0d0] flex-shrink-0 bg-[#f0f0f0]">
                            <span className="text-sm font-semibold text-[#333333]">
                                {i18n.t('commandEditorComponents.editScript')}
                            </span>
                            <input
                                type="text"
                                value={draft.name}
                                onChange={(e) =>
                                    setDraft((d) => ({ ...d, name: e.target.value }))
                                }
                                className="ml-2 border border-[#d0d0d0] rounded px-2 py-0.5 text-xs font-mono w-64 focus:outline-none focus:border-[#4a90d9]"
                                placeholder={i18n.t('commandEditorComponents.scriptFileName')}
                                spellCheck={false}
                            />
                            <span className="text-[10px] text-[#999999]">
                                {i18n.t('finalUi.scriptChars', { count: (draft.content || '').length })}
                            </span>
                            <button
                                type="button"
                                onClick={() => setCodeEditor('ace')}
                                className="ml-2 px-1.5 py-0.5 text-[10px] rounded border border-[#c8c8c8] bg-white text-[#2f7d4a] hover:bg-[#eef7f1]"
                                title={i18n.t('finalUi.editWithAce')}
                            >ACE</button>
                            <button
                                type="button"
                                onClick={() => setCodeEditor('monaco')}
                                className="px-1.5 py-0.5 text-[10px] rounded border border-[#c8c8c8] bg-white text-[#4a90d9] hover:bg-[#eef5ff]"
                                title={i18n.t('finalUi.editWithMonaco')}
                            >Monaco</button>
                            <span className="flex-1" />
                            <button
                                onClick={() => closeEditor(false)}
                                className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] transition-colors"
                                title={i18n.t('commandEditorComponents.closeEsc')}
                            >
                                ✕
                            </button>
                        </div>

                        <textarea
                            value={draft.content}
                            onChange={(e) =>
                                setDraft((d) => ({ ...d, content: e.target.value }))
                            }
                            className="flex-1 min-h-0 w-full p-3 font-mono text-xs bg-[#fdfdfd] outline-none resize-none"
                            placeholder={i18n.t('commandEditorComponents.scriptPlaceholder')}
                            spellCheck={false}
                        />

                        <div className="px-4 py-2.5 border-t border-[#d0d0d0] flex justify-end gap-2 flex-shrink-0 bg-[#f0f0f0]">
                            <button
                                onClick={() => closeEditor(false)}
                                className="px-4 py-1.5 text-sm bg-white border border-[#d0d0d0] rounded hover:bg-[#f0f0f0] transition-colors"
                            >
                                {i18n.t('finalUi.cancel')}
                            </button>
                            <button
                                onClick={() => closeEditor(true)}
                                className="px-4 py-1.5 text-sm bg-[#4a90d9] text-white rounded hover:bg-[#3a7bc8] transition-colors"
                            >
                                {i18n.t('finalUi.done')}
                            </button>
                        </div>
                    </div>
                </div>,
                overlayTarget
            )}

            {codeEditor && openScript && overlayTarget && createPortal(
                <ScriptCodeEditor
                    engine={codeEditor}
                    scoped
                    fileName={draft.name || openScript.name || 'script.py'}
                    value={draft.content}
                    onComplete={(content) => {
                        setDraft((d) => ({ ...d, content }));
                        setCodeEditor(null);
                    }}
                    onCancel={() => setCodeEditor(null)}
                />,
                overlayTarget
            )}
        </div>
    );
}