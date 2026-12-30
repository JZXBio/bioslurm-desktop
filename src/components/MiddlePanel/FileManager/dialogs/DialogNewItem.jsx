// src/components/MiddlePanel/FileManager/dialogs/DialogNewItem.jsx
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';

function DialogNewItem({
    isOpen,
    type,
    currentPath,
    onConfirm,
    onCancel,
    existingNames,
}) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [errorIsSuccess, setErrorIsSuccess] = useState(false);
    const inputRef = useRef(null);
    const isMountedRef = useRef(true);
    const confirmTimerRef = useRef(null);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            if (confirmTimerRef.current) {
                clearTimeout(confirmTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        if (isOpen) {
            const defaultName = type === 'folder' ? t('newItemDialog.defaultFolder') : t('newItemDialog.defaultFile');
            setName(defaultName);
            setError('');
            setErrorIsSuccess(false);
            setTimeout(() => {
                checkNameExists(defaultName);
            }, 100);
            setTimeout(() => {
                if (inputRef.current && isMountedRef.current) {
                    inputRef.current.focus();
                    inputRef.current.setSelectionRange(inputRef.current.value.length, inputRef.current.value.length);
                }
            }, 150);
        }
    }, [isOpen, type]);

    const getExistingList = () => {
        return [
            ...(existingNames?.folders || []),
            ...(existingNames?.files || []),
        ];
    };

    const checkNameExists = (value) => {
        setErrorIsSuccess(false);
        if (!value || value.trim() === '') {
            setError('');
            return false;
        }

        const trimmed = value.trim();

        if (trimmed.includes('/')) {
            setError(t('newItemDialog.nameSlashOnly', { char: '/' }));
            return true;
        }
        if (trimmed.includes('\\')) {
            setError(t('newItemDialog.nameSlashOnly', { char: '\\' }));
            return true;
        }

        const list = getExistingList();
        const exists = list.some(name => name === trimmed);
        if (exists) {
            setError(t('newItemDialog.nameExists', { name: trimmed }));
        } else {
            setError('');
        }
        return exists;
    };

    const handleChange = (e) => {
        const value = e.target.value;
        setName(value);
        setErrorIsSuccess(false);

        if (!value || value.trim() === '') {
            setError('');
            return;
        }

        checkNameExists(value);
    };

    const isNameExists = (value) => {
        if (!value || value.trim() === '') return false;
        const trimmed = value.trim();
        const list = getExistingList();
        return list.some(name => name === trimmed);
    };

    const generateUniqueName = (baseName) => {
        const trimmed = baseName.trim();
        if (!trimmed) return '';

        const lastDotIndex = trimmed.lastIndexOf('.');
        let nameWithoutExt = trimmed;
        let ext = '';
        if (lastDotIndex > 0 && type !== 'folder') {
            nameWithoutExt = trimmed.substring(0, lastDotIndex);
            ext = trimmed.substring(lastDotIndex);
        }

        const now = new Date();
        const year = now.getFullYear();
        const month = String(now.getMonth() + 1).padStart(2, '0');
        const day = String(now.getDate()).padStart(2, '0');
        const hours = String(now.getHours()).padStart(2, '0');
        const minutes = String(now.getMinutes()).padStart(2, '0');
        const seconds = String(now.getSeconds()).padStart(2, '0');
        const timestamp = `${year}${month}${day}_${hours}${minutes}${seconds}`;

        let baseNameWithoutTimestamp = nameWithoutExt;
        const timestampPattern = /_\d{8}_\d{6}$/;
        if (timestampPattern.test(nameWithoutExt)) {
            baseNameWithoutTimestamp = nameWithoutExt.replace(timestampPattern, '');
        }

        let newName = `${baseNameWithoutTimestamp}_${timestamp}${ext}`;

        let counter = 1;
        while (isNameExists(newName)) {
            newName = `${baseNameWithoutTimestamp}_${timestamp}_${counter}${ext}`;
            counter++;
        }

        return newName;
    };

    const handleConfirm = () => {
        setErrorIsSuccess(false);
        if (!name || !name.trim()) {
            setError(t('newItemDialog.nameRequired'));
            return;
        }
        const trimmed = name.trim();
        if (trimmed.includes('/') || trimmed.includes('\\')) {
            setError(t('newItemDialog.nameSlash'));
            return;
        }

        if (isNameExists(trimmed)) {
            setError(t('newItemDialog.nameExistsAuto', { name: trimmed }));
            return;
        }

        onConfirm(trimmed);
        onCancel();
    };

    const handleAutoRenameConfirm = () => {
        setErrorIsSuccess(false);
        if (!name || !name.trim()) {
            setError(t('newItemDialog.nameRequired'));
            return;
        }
        const trimmed = name.trim();
        if (trimmed.includes('/') || trimmed.includes('\\')) {
            setError(t('newItemDialog.nameSlash'));
            return;
        }

        let finalName = trimmed;

        if (isNameExists(trimmed)) {
            finalName = generateUniqueName(trimmed);
            console.log('🔄 防重名: 原始名称=', trimmed, '生成名称=', finalName);

            if (!finalName) {
                setError(t('newItemDialog.autoRenameFailed'));
                return;
            }

            setName(finalName);
            setError(t('newItemDialog.autoRenameSuccess', { name: finalName })); setErrorIsSuccess(true);

            if (confirmTimerRef.current) {
                clearTimeout(confirmTimerRef.current);
            }
            confirmTimerRef.current = setTimeout(() => {
                onConfirm(finalName);
                onCancel();
                confirmTimerRef.current = null;
            }, 300);
            return;
        }

        onConfirm(finalName);
        onCancel();
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            handleAutoRenameConfirm();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            onCancel();
        }
    };

    if (!isOpen) return null;

    const typeLabel = type === 'folder' ? t('newItemDialog.typeFolder') : t('newItemDialog.typeFile');
    const typeEmoji = type === 'folder' ? '📁' : '📄';
    const hasName = name && name.trim();

    const list = getExistingList();
    const count = list.length;

    const isSuccess = errorIsSuccess && !!error;
    const isWarning = !!error && !isSuccess;

    return (
        <DialogPortal>
            <div
                className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                onClick={(e) => {
                    if (e.target === e.currentTarget) {
                        onCancel();
                    }
                }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if (e.target === e.currentTarget) onCancel();
                }}
            >
                <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[420px] max-w-[calc(100vw-32px)] p-6 dialog-content select-none">
                    <h3 className="text-lg font-semibold text-[#333333] mb-2 select-none">
                        {typeEmoji} {type === 'folder' ? t('newItemDialog.titleFolder') : t('newItemDialog.titleFile')}
                    </h3>
                    <p className="text-sm text-[#888888] mb-4 select-none leading-5 break-all">
                        {t('newItemDialog.createIn', { path: currentPath })}
                        <span className="text-xs text-[#999999] ml-2">
                            {t('newItemDialog.existingCount', { count })}
                        </span>
                    </p>

                    <input
                        ref={inputRef}
                        type="text"
                        maxLength={255}
                        className={`w-full px-3 py-2 bg-white border rounded text-[#333333] text-sm focus:outline-none focus:border-[#4a90d9] transition-colors select-text ${
                            isWarning ? 'border-yellow-400' :
                            isSuccess ? 'border-green-400' :
                            'border-[#d0d0d0]'
                        }`}
                        value={name}
                        onChange={handleChange}
                        onKeyDown={handleKeyDown}
                        onContextMenu={(e) => e.stopPropagation()}
                        placeholder={t('newItemDialog.placeholder', { type: typeLabel })}
                        spellCheck={false}
                    />

                    <div className="mt-2 min-h-5">
                        {error && (
                            <div className={`text-sm flex items-start gap-1 min-w-0 select-none break-all ${
                                isSuccess ? 'text-green-600' : 'text-yellow-600'
                            }`}>
                                <span className="flex-shrink-0">{isSuccess ? '✅' : '⚠️'}</span>
                                <span className="min-w-0 break-all">{error}</span>
                            </div>
                        )}
                    </div>

                    <div className="flex gap-3 justify-end mt-3 select-none">
                        <button
                            onClick={onCancel}
                            className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors select-none"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            onClick={handleConfirm}
                            disabled={!hasName}
                            className={`px-4 py-2 rounded text-sm transition-colors select-none ${
                                !hasName
                                    ? 'bg-[#e8e8e8] text-[#bbbbbb] cursor-not-allowed'
                                    : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                            }`}
                        >
                            {t('newItemDialog.create')}
                        </button>
                        <button
                            onClick={handleAutoRenameConfirm}
                            disabled={!hasName}
                            className={`px-4 py-2 rounded text-sm transition-colors select-none ${
                                !hasName
                                    ? 'bg-[#e8e8e8] text-[#bbbbbb] cursor-not-allowed'
                                    : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                            }`}
                            title={hasName ? t('newItemDialog.autoRenameTitle') : t('newItemDialog.autoRenameDisabled')}
                        >
                            {t('newItemDialog.autoRenameButton')}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogNewItem;
