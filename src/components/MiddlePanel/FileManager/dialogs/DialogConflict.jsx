// src/components/MiddlePanel/FileManager/dialogs/DialogConflict.jsx
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';
import { WarningIcon } from '../../../icons/System';
import { formatSize } from '../utils/fileHelpers';

function DialogConflict({ isOpen, conflicts, onConfirm, onCancel }) {
    const { t } = useTranslation();
    const [selectedAction, setSelectedAction] = useState('overwrite');

    const formatSizeDelta = (newSize, oldSize) => {
        if (newSize == null || oldSize == null) return t('fileDialogs.common.sizeUnknown');
        const diff = Number(newSize) - Number(oldSize);
        if (!Number.isFinite(diff)) return t('fileDialogs.common.sizeUnknown');
        if (diff === 0) return '+0 B';
        return `${diff > 0 ? '+' : '-'}${formatSize(Math.abs(diff))}`;
    };

    if (!isOpen || !conflicts || conflicts.length === 0) return null;

    const items = conflicts.map((item) => (
        typeof item === 'string'
            ? { name: item, oldSize: null, newSize: null }
            : {
                name: item.name || '',
                oldSize: Number.isFinite(Number(item.oldSize)) ? Number(item.oldSize) : null,
                newSize: Number.isFinite(Number(item.newSize)) ? Number(item.newSize) : null,
            }
    ));
    const displayNames = items.length > 10
        ? `${items.slice(0, 10).map((item) => `${item.name}${item.oldSize != null ? `  (${formatSize(item.oldSize)})` : ''}`).join('\n')}\n${t('fileDialogs.conflict.moreFiles', { count: items.length })}`
        : items.map((item) => `${item.name}${item.oldSize != null ? `  (${formatSize(item.oldSize)})` : ''}`).join('\n');

    return (
        <DialogPortal>
            <div
                className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10001] select-none"
                onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if (e.target === e.currentTarget) onCancel();
                }}
            >
                <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[480px] p-6 dialog-content">
                    <div className="flex items-center gap-3 mb-4">
                        <WarningIcon className="w-7 h-7" />
                        <h3 className="text-lg font-semibold text-[#333333]">{t('fileDialogs.conflict.title')}</h3>
                    </div>

                    <p className="text-sm text-[#666666] mb-2">
                        {t('fileDialogs.conflict.targetCount', { count: items.length })}
                    </p>
                    <div className="bg-[#e8e8e8] rounded p-3 max-h-40 overflow-y-auto text-sm text-[#555555] font-mono whitespace-pre-wrap mb-4">
                        {displayNames}
                    </div>
                    {items.length === 1 && (
                        <div className="bg-[#e8f2ff] rounded p-2 mb-4 text-sm text-[#4a6fa5] font-mono">
                            <div className="flex items-center justify-between gap-2">
                                <span>{t('fileDialogs.conflict.newSize', { size: items[0].newSize != null ? formatSize(items[0].newSize) : t('fileDialogs.conflict.unknown') })}</span>
                                <span className="text-xs text-[#7b8ba3]">
                                    {t('fileDialogs.conflict.delta', { delta: formatSizeDelta(items[0].newSize, items[0].oldSize) })}
                                </span>
                            </div>
                        </div>
                    )}

                    <p className="text-sm text-[#666666] mb-3">{t('fileDialogs.conflict.choose')}</p>

                    <div className="space-y-2 mb-4">
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'overwrite'}
                                onChange={() => setSelectedAction('overwrite')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">{t('fileDialogs.conflict.overwrite')}</span>
                            <span className="text-xs text-[#888888]">{t('fileDialogs.conflict.overwriteDesc')}</span>
                        </label>
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'skip'}
                                onChange={() => setSelectedAction('skip')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">{t('fileDialogs.conflict.skip')}</span>
                            <span className="text-xs text-[#888888]">{t('fileDialogs.conflict.skipDesc')}</span>
                        </label>
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'rename'}
                                onChange={() => setSelectedAction('rename')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">{t('fileDialogs.conflict.rename')}</span>
                            <span className="text-xs text-[#888888]">{t('fileDialogs.conflict.renameDesc')}</span>
                        </label>
                    </div>

                    <div className="flex gap-3 justify-end">
                        <button
                            onClick={onCancel}
                            className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            onClick={() => onConfirm(selectedAction)}
                            className="px-6 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors"
                        >
                            {t('common.confirm')}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogConflict;