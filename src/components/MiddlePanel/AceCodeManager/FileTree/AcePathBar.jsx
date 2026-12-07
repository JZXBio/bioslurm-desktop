// src/components/MiddlePanel/AceCodeManager/FileTree/AcePathBar.jsx
import { useState, useEffect, useRef, useCallback } from 'react';
import i18n from '../../../../i18n';

function AcePathBar({ rootPath, onNavigate }) {
    const [isEditing, setIsEditing] = useState(false);
    const [editValue, setEditValue] = useState('');
    const inputRef = useRef(null);
    const scrollRef = useRef(null);

    useEffect(() => {
        if (isEditing) return;
        const el = scrollRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.scrollLeft = el.scrollWidth - el.clientWidth;
        });
        return () => cancelAnimationFrame(raf);
    }, [isEditing, rootPath]);

    const enterEditMode = useCallback(() => {
        if (!rootPath) return;
        if (isEditing) return;
        setEditValue(rootPath);
        setIsEditing(true);
    }, [rootPath, isEditing]);

    useEffect(() => {
        if (!isEditing) return;
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
            const len = el.value.length;
            try {
                el.setSelectionRange(len, len);
            } catch (e) {}
        });
        return () => cancelAnimationFrame(raf);
    }, [isEditing]);

    const cancelEdit = useCallback(() => {
        setIsEditing(false);
        setEditValue('');
    }, []);

    const commitEdit = useCallback(() => {
        let trimmed = editValue.trim();
        setIsEditing(false);
        setEditValue('');
        if (!trimmed) return;
        if (trimmed === rootPath) return;
        onNavigate(trimmed);
    }, [editValue, rootPath, onNavigate]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitEdit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelEdit();
        }
    };

    const handleBlur = () => {
        cancelEdit();
    };

    return (
        <div
            className="flex items-center px-2 py-1 border-b border-[var(--cm-panel-border)] bg-[var(--cm-pathbar-bg)] flex-shrink-0
                       w-full min-w-0 overflow-hidden transition-colors"
        >
            {isEditing ? (
                <input
                    ref={inputRef}
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    className="flex-1 min-w-0 bg-[var(--cm-pathbar-input-bg)] text-[var(--cm-pathbar-input-text)] text-xs
                               border border-[var(--cm-accent)] rounded
                               px-1.5 py-0.5 focus:outline-none"
                    spellCheck={false}
                    autoComplete="off"
                />
            ) : (
                <div
                    ref={scrollRef}
                    onClick={enterEditMode}
                    className="flex-1 min-w-0 text-xs text-[var(--cm-pathbar-text)] font-mono
                               cursor-text whitespace-nowrap overflow-hidden
                               hover:text-[var(--cm-node-text)] transition-colors
                               px-1 py-0.5"
                    title={rootPath || i18n.t('codeManagerMisc.noRootPath')}
                >
                    {rootPath || i18n.t('codeManagerMisc.noRootPath')}
                </div>
            )}
        </div>
    );
}

export default AcePathBar;