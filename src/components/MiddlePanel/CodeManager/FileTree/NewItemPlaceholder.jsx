// src/components/MiddlePanel/CodeManager/FileTree/NewItemPlaceholder.jsx
import { useState, useEffect, useRef, memo } from 'react';
import i18n from '../../../../i18n';
import { getFileIcon } from '../../../icons/FileTypes';
import useFileTreeStore from '../../../../store/codeManager/fileTreeStore';

const NewItemPlaceholder = memo(function NewItemPlaceholder({ type, depth }) {
    const commitCreate = useFileTreeStore((s) => s.commitCreate);
    const cancelCreate = useFileTreeStore((s) => s.cancelCreate);

    const inputRef = useRef(null);
    const committedRef = useRef(false);

    const defaultName = type === 'folder' ? i18n.t('codeManagerMisc.newFolder') : i18n.t('codeManagerMisc.newFile');
    const [value, setValue] = useState(defaultName);

    const IconComponent = getFileIcon({
        name: defaultName,
        isDirectory: type === 'folder',
        isLink: false,
    });

    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
            try {
                el.setSelectionRange(0, el.value.length);
            } catch (e) {}
        });
        return () => cancelAnimationFrame(raf);
    }, []);

    const commit = () => {
        if (committedRef.current) return;
        committedRef.current = true;
        const trimmed = value.trim();
        if (!trimmed) {
            setValue(defaultName);
            return;
        }
        commitCreate(trimmed);
    };

    const cancel = () => {
        if (committedRef.current) return;
        committedRef.current = true;
        cancelCreate();
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancel();
        }
    };

    const handleBlur = () => {
        setTimeout(() => commit(), 0);
    };

    return (
        <div>
            {/* 🔥 占位行背景用主题变量 */}
            <div
                className="flex items-center gap-1 pr-2 select-none text-sm whitespace-nowrap
                           bg-[var(--cm-placeholder-bg)] text-[var(--cm-placeholder-text)] transition-colors"
                style={{
                    paddingLeft: `${8 + depth * 14}px`,
                    height: 24,
                }}
            >
                {/* 空的小三角占位 */}
                <span
                    className="flex-shrink-0 flex items-center justify-center"
                    style={{ width: 14, height: 14 }}
                />

                <span
                    className="flex-shrink-0 flex items-center justify-center"
                    style={{ width: 16, height: 16 }}
                >
                    <IconComponent style={{ width: 14, height: 14 }} />
                </span>

                {/* 🔥 输入框：文字色 + 底边色用变量 */}
                <input
                    ref={inputRef}
                    type="text"
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className="bg-transparent text-[var(--cm-placeholder-text)] text-sm
                               border-b border-[var(--cm-placeholder-border)]
                               focus:outline-none
                               min-w-[80px] py-0"
                    style={{
                        lineHeight: '20px',
                        caretColor: 'var(--cm-placeholder-border)',
                    }}
                    spellCheck={false}
                    autoComplete="off"
                />
            </div>
        </div>
    );
});

export default NewItemPlaceholder;