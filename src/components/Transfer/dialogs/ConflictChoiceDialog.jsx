// src/components/Transfer/dialogs/ConflictChoiceDialog.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';
import { formatSize } from '../../MiddlePanel/FileManager/utils/fileHelpers';

const FILE_ICON = '\uD83D\uDCC4';

function toSize(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function ConflictChoiceDialog({
    isOpen,
    conflicts = [],
    action,
    targetPath = '',
    onConfirm,
    onCancel,
}) {
    const { t } = useTranslation();
    const [choice, setChoice] = useState('overwrite');
    const confirmBtnRef = useRef(null);

    useEffect(() => {
        if (!isOpen) return;
        setChoice('overwrite');
        const raf = requestAnimationFrame(() => {
            confirmBtnRef.current?.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, [isOpen]);

    // Esc / Enter
    useEffect(() => {
        if (!isOpen) return;
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancel?.();
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                onConfirm?.(choice);
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [isOpen, choice, onConfirm, onCancel]);

    if (!isOpen) return null;

    const items = conflicts.map((item) => (typeof item === 'string'
        ? { name: item, newSize: null, oldSize: null }
        : {
            name: item?.name || '',
            newSize: toSize(item?.newSize),
            oldSize: toSize(item?.oldSize),
        }));
    const maxVisibleItems = 10;
    const displayList = items.slice(0, maxVisibleItems);
    const moreCount = items.length - displayList.length;
    const actionText = action === 'download' ? t('transferDialog.download') : t('transferDialog.upload');
    const cleanLabel = (value) => String(value || '').replace(/^[^\p{L}\p{N}]+/u, '');
    const unknown = t('transferDialog.unknown');

    const formatDelta = (newSize, oldSize) => {
        if (newSize == null || oldSize == null) return unknown;
        const diff = Number(newSize) - Number(oldSize);
        if (!Number.isFinite(diff)) return unknown;
        if (diff === 0) return '+0 B';
        return `${diff > 0 ? '+' : '-'}${formatSize(Math.abs(diff))}`;
    };
    const getDiff = (newSize, oldSize) => {
        if (newSize == null || oldSize == null) return null;
        const diff = Number(newSize) - Number(oldSize);
        return Number.isFinite(diff) ? diff : null;
    };

    return (
        <DialogPortal>
            <div
                data-portal="true"
                className="absolute inset-0 bg-black/40 flex items-center justify-center z-[100000] select-none"
                onMouseDown={(e) => {
                    if (e.target === e.currentTarget) {
                        e.stopPropagation();
                        onCancel?.();
                    }
                }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    onCancel?.();
                }}
            >
                <div
                    className="bg-[#2d2d30] rounded-lg shadow-2xl w-[560px] max-w-[calc(100vw-24px)] p-5 border border-[#3d3d3d]"
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="flex items-center gap-2 mb-3">
                        <span className="text-lg">{'\u26A0\uFE0F'}</span>
                        <h3 className="text-base font-semibold text-gray-200">
                            {t('transferDialog.title')}
                        </h3>
                        <span className="text-xs text-gray-500 ml-auto">
                            {t('transferDialog.itemCount', { count: conflicts.length })}
                        </span>
                    </div>

                    <p className="text-sm text-gray-400 mb-3">
                        {t('transferDialog.prompt', { action: actionText })}
                    </p>

                    {targetPath && (
                        <div className="mb-3 rounded bg-[#1e1e1e] border border-[#3d3d3d] px-2.5 py-2">
                            <div className="mb-0.5 text-[10px] text-gray-500">
                                {t('transferDialog.targetPathLabel')}
                            </div>
                            <div className="break-all font-mono text-[11px] leading-4 text-gray-300">
                                {targetPath}
                            </div>
                        </div>
                    )}

                    <div className="mb-1 flex items-center justify-between px-1 text-[10px] text-gray-500">
                        <span>{t('transferDialog.fileName')}</span>
                        <span>{t('transferDialog.sizeChange')}</span>
                    </div>
                    <div className="mb-4 max-h-[240px] overflow-y-auto rounded border border-[#3d3d3d] bg-[#1e1e1e] p-2">
                        {displayList.map((item, i) => {
                            const oldText = item.oldSize != null ? formatSize(item.oldSize) : unknown;
                            const newText = item.newSize != null ? formatSize(item.newSize) : unknown;
                            const diff = getDiff(item.newSize, item.oldSize);
                            const deltaText = formatDelta(item.newSize, item.oldSize);
                            const deltaClass = diff == null
                                ? 'text-gray-500'
                                : diff > 0
                                    ? 'text-[#e0a96d]'
                                    : diff < 0
                                        ? 'text-[#7fc7a1]'
                                        : 'text-gray-500';
                            return (
                                <div
                                    key={`${item.name}:${i}`}
                                    className="flex items-start gap-3 py-0.5 text-xs font-mono text-gray-300"
                                    title={item.name}
                                >
                                    <span className="min-w-0 flex-1 break-all">
                                        <span className="mr-1">{FILE_ICON}</span>
                                        {item.name}
                                    </span>
                                    <span className="shrink-0 whitespace-nowrap text-right text-[10px]">
                                        <span className="text-gray-300">{oldText}</span>
                                        <span className="mx-1 text-gray-500">{'\u2192'}</span>
                                        <span className="text-gray-300">{newText}</span>
                                        <span className={`ml-1 ${deltaClass}`}>({deltaText})</span>
                                    </span>
                                </div>
                            );
                        })}
                        {moreCount > 0 && (
                            <div className="mt-1 py-0.5 text-xs italic text-gray-500">
                                {t('transferDialog.moreItems', { count: moreCount })}
                            </div>
                        )}
                    </div>

                    <div className="space-y-1.5 mb-5">
                        <label className="flex items-start gap-2 px-3 py-2 rounded cursor-pointer
                                          hover:bg-[#3a3a3d] transition-colors">
                            <input
                                type="radio"
                                checked={choice === 'overwrite'}
                                onChange={() => setChoice('overwrite')}
                                className="accent-[#4a90d9] mt-0.5 cursor-pointer"
                            />
                            <div className="flex-1 min-w-0">
                                <div className="text-sm text-gray-200">{cleanLabel(t('transferDialog.overwrite'))}</div>
                                <div className="text-xs text-gray-500">
                                    {t('transferDialog.overwriteDesc')}
                                </div>
                            </div>
                        </label>

                        <label className="flex items-start gap-2 px-3 py-2 rounded cursor-pointer
                                          hover:bg-[#3a3a3d] transition-colors">
                            <input
                                type="radio"
                                checked={choice === 'skip'}
                                onChange={() => setChoice('skip')}
                                className="accent-[#4a90d9] mt-0.5 cursor-pointer"
                            />
                            <div className="flex-1 min-w-0">
                                <div className="text-sm text-gray-200">{cleanLabel(t('transferDialog.skip'))}</div>
                                <div className="text-xs text-gray-500">
                                    {t('transferDialog.skipDesc')}
                                </div>
                            </div>
                        </label>
                        <label className="flex items-start gap-2 px-3 py-2 rounded cursor-pointer
                                          hover:bg-[#3a3a3d] transition-colors">
                            <input
                                type="radio"
                                checked={choice === 'rename'}
                                onChange={() => setChoice('rename')}
                                className="accent-[#4a90d9] mt-0.5 cursor-pointer"
                            />
                            <div className="flex-1 min-w-0">
                                <div className="text-sm text-gray-200">{t('transferDialog.rename')}</div>
                                <div className="text-xs text-gray-500">
                                    {t('transferDialog.renameDesc')}
                                </div>
                            </div>
                        </label>
                    </div>

                    <div className="flex justify-end gap-2">
                        <button
                            onClick={onCancel}
                            className="px-4 py-1.5 text-sm rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                       text-gray-300 transition-colors"
                        >
                            {t('transferDialog.cancel')}
                        </button>
                        <button
                            ref={confirmBtnRef}
                            onClick={() => onConfirm?.(choice)}
                            className="px-4 py-1.5 text-sm rounded text-white transition-colors
                                       bg-[#4a90d9] hover:bg-[#3a7bc8]"
                        >
                            {t('transferDialog.confirm')}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default ConflictChoiceDialog;
