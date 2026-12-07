// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/OverlayExecutor.jsx
import { useEffect, useRef, useState } from 'react';
import i18n from '../../../../../../i18n';

export default function OverlayExecutor({
    anchor,
    tag,
    onClose,
    onUpdateVersionRequirement,
    onRemoveTag,
}) {
    const current = tag?.versionRequirement || { mode: 'any', value: '' };
    const [mode, setMode] = useState(current.mode || 'any');
    const [value, setValue] = useState(current.value || '');
    const inputRef = useRef(null);
    const rootRef = useRef(null);

    useEffect(() => {
        if (mode !== 'specific') return;
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
            const len = el.value.length;
            try { el.setSelectionRange(len, len); } catch (e) {}
        });
        return () => cancelAnimationFrame(raf);
    }, [mode]);

    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                commitAndClose();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, value]);

    // 点击外部自动关闭（冒泡阶段监听；徽章 onClick 会 stopPropagation）
    useEffect(() => {
        const onDocClick = (e) => {
            const root = rootRef.current;
            if (!root) return;
            if (root.contains(e.target)) return;
            commitAndClose();
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('click', onDocClick);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('click', onDocClick);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, value]);

    const commitAndClose = () => {
        const next = { mode, value: mode === 'specific' ? value : '' };
        const changed =
            next.mode !== (current.mode || 'any') ||
            next.value !== (current.value || '');
        if (changed) onUpdateVersionRequirement?.(tag.id, next);
        onClose?.();
    };

    const handleRemove = () => {
        onRemoveTag?.(tag.id);
        onClose?.();
    };

    const style = {
        position: 'absolute',
        left: (anchor?.left ?? 8) + (anchor?.width ?? 60) + 6,
        top: anchor?.top ?? 8,
        zIndex: 1002,
        pointerEvents: 'auto',
    };

    return (
        <div
            ref={rootRef}
            className="flex flex-col gap-1.5 bg-white/95 p-1.5 rounded border border-[#d0d0d0] shadow-lg"
            style={style}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
        >
            <div className="flex items-center gap-1">
                <span className="text-[11px] text-gray-600 shrink-0">{i18n.t('commandEditorComponents.versionReq')}</span>
                <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMode('any')}
                    className={`px-1.5 py-0.5 rounded text-[11px] transition-colors ${
                        mode === 'any'
                            ? 'bg-[#006699] text-white'
                            : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                    }`}
                >
                    {i18n.t('commandEditorComponents.noRequirement')}
                </button>
                <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setMode('specific')}
                    className={`px-1.5 py-0.5 rounded text-[11px] transition-colors ${
                        mode === 'specific'
                            ? 'bg-[#006699] text-white'
                            : 'bg-gray-200 text-gray-600 hover:bg-gray-300'
                    }`}
                >
                    {i18n.t('commandEditorComponents.specificVersion')}
                </button>
                <span className="flex-1" />
                <button
                    onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                    onClick={commitAndClose}
                    className="w-5 h-5 flex items-center justify-center rounded
                               bg-gray-200 hover:bg-gray-300 text-gray-600 text-[10px] font-bold shrink-0"
                    title={i18n.t('commandEditorComponents.closeSave')}
                >
                    ✕
                </button>
            </div>

            {mode === 'specific' && (
                <input
                    ref={inputRef}
                    type="text"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            commitAndClose();
                        }
                    }}
                    onBlur={() => {
                        const next = { mode, value };
                        const changed =
                            next.mode !== (current.mode || 'any') ||
                            next.value !== (current.value || '');
                        if (changed) onUpdateVersionRequirement?.(tag.id, next);
                    }}
                    placeholder={i18n.t('commandEditorComponents.versionExample')}
                    className="border border-[#006699] rounded px-1.5 py-0.5 text-[11px]
                               text-[#006699] bg-white focus:outline-none font-mono"
                    style={{ width: 220 }}
                    spellCheck={false}
                />
            )}

            <button
                onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                onClick={handleRemove}
                className="self-start px-2 py-0.5 rounded bg-red-500 hover:bg-red-600 text-white text-[10px] font-medium shrink-0"
                title={i18n.t('commandEditorComponents.deleteMainMark')}
            >
                {i18n.t('commandEditorComponents.deleteMainCommand')}
            </button>
        </div>
    );
}