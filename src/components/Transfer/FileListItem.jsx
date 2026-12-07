// src/components/Transfer/FileListItem.jsx
import { memo, useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { getFileIcon } from '../icons/FileTypes';

function formatSize(bytes) {
    if (!bytes || bytes === 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatTime(isoString) {
    if (!isoString) return '';
    try {
        const date = new Date(isoString);
        const now = new Date();
        const sameYear = date.getFullYear() === now.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        if (sameYear) return `${month}-${day} ${hours}:${minutes}`;
        return `${date.getFullYear()}-${month}-${day} ${hours}:${minutes}`;
    } catch {
        return '';
    }
}

function FileListItem({
    file,
    selected,
    onClick,
    onDoubleClick,
    onContextMenu,
    onToggleSelect,        // 🔥 新增：复选框切换
    isEditing = false,
    onCommitEdit,
    onCancelEdit,
    columnWidths = { size: 80, time: 96 },
    compact = false,
    showSize = true,
    showTime = true,
}) {
    const { t } = useTranslation();
    const IconComponent = getFileIcon(file);

    const size = file.isDirectory ? '' : formatSize(file.size);
    const time = formatTime(file.modifyTime);

    const [editValue, setEditValue] = useState(file.name);
    const [error, setError] = useState('');
    const inputRef = useRef(null);
    const committedRef = useRef(false);

    useEffect(() => {
        if (!isEditing) return;

        setEditValue(file.name);
        setError('');
        committedRef.current = false;

        let raf = null;
        raf = requestAnimationFrame(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus({ preventScroll: true });
            const len = el.value.length;
            try {
                el.setSelectionRange(len, len);
            } catch (e) {}
        });

        return () => {
            if (raf) cancelAnimationFrame(raf);
        };
    }, [isEditing, file.name]);

    const validate = (name) => {
        if (!name || !name.trim()) return t('transferChrome.nameRequired');
        if (name.includes('/')) return t('transferChrome.noSlash');
        if (name.includes('\\')) return t('transferChrome.noBackslash');
        return '';
    };

    const commit = () => {
        if (committedRef.current) return;
        committedRef.current = true;

        const trimmed = editValue.trim();
        const err = validate(trimmed);
        if (err) {
            if (!trimmed) {
                onCancelEdit?.();
                return;
            }
            setError(err);
            committedRef.current = false;
            setTimeout(() => inputRef.current?.focus(), 0);
            return;
        }
        onCommitEdit?.(trimmed);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            committedRef.current = true;
            onCancelEdit?.();
        }
    };

    const handleBlur = () => {
        setTimeout(() => commit(), 80);
    };

    // ============================================================
    // 编辑态（重命名）
    // ============================================================
    if (isEditing) {
        return (
            <div
                data-file-item="true"
                className={`flex items-center gap-2 px-3 py-1 select-none
                            ${selected ? 'bg-[#2d3d4d]' : 'bg-[#2a2a2d]'}`}
            >
                {/* 复选框占位 */}
                <span className="flex-shrink-0" style={{ width: 16 }} />

                <span className="flex-shrink-0 flex items-center justify-center"
                      style={{ width: '20px', height: '20px' }}>
                    <IconComponent style={{ width: '18px', height: '18px' }} />
                </span>
                <input
                    ref={inputRef}
                    type="text"
                    value={editValue}
                    onChange={(e) => {
                        setEditValue(e.target.value);
                        setError(validate(e.target.value));
                    }}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    className={`select-text flex-1 min-w-0 text-sm bg-white text-black
                               border rounded px-1.5 py-0.5
                               focus:outline-none ${error ? 'border-red-500' : 'border-[#4a90d9]'}`}
                    spellCheck={false}
                />
                {error && (
                    <span className="text-xs text-red-400 flex-shrink-0">
                        {error}
                    </span>
                )}
            </div>
        );
    }

    // ============================================================
    // 普通态
    // ============================================================
    return (
        <div
            data-file-item="true"
            className={`flex items-center gap-2 px-3 py-1 cursor-pointer
                       transition-colors select-none ${
                selected
                    ? 'bg-[#2d3d4d]'
                    : 'hover:bg-[#2a2a2d]'
            }`}
            onClick={onClick}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
        >
            {/* 🔥 复选框：文件 / 文件夹都有 */}
            <span
                className="flex-shrink-0 flex items-center justify-center"
                style={{ width: 16, height: 16 }}
            >
                <input
                    type="checkbox"
                    checked={!!selected}
                    onClick={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onChange={(e) => {
                        e.stopPropagation();
                        onToggleSelect?.(file.id);
                    }}
                    className="w-3.5 h-3.5 accent-[#4a90d9] cursor-pointer [color-scheme:dark]"
                    title={t('transferChrome.selectCheckbox')}
                />
            </span>

            <span className="flex-shrink-0 flex items-center justify-center"
                  style={{ width: '20px', height: '20px' }}>
                <IconComponent style={{ width: '18px', height: '18px' }} />
            </span>

            <span
                className={`flex-1 text-sm truncate ${selected ? 'text-white' : 'text-gray-300'}`}
                title={file.name}
            >
                {file.name}
            </span>

            {!compact && showSize && (
                <span
                    className="text-xs text-gray-500 text-right flex-shrink-0"
                    style={{ width: `${columnWidths.size}px` }}
                >
                    {size}
                </span>
            )}

            {!compact && showTime && (
                <span
                    className="text-xs text-gray-500 text-right flex-shrink-0"
                    style={{ width: `${columnWidths.time}px` }}
                >
                    {time}
                </span>
            )}
        </div>
    );
}

export default memo(FileListItem);