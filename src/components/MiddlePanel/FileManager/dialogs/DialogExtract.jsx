// src/components/MiddlePanel/FileManager/dialogs/DialogExtract.jsx
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';

const getBaseName = (filename) => {
    const complexExts = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst', '.tgz', '.tbz2'];
    for (const ext of complexExts) {
        if (filename.endsWith(ext)) {
            return filename.slice(0, -ext.length);
        }
    }
    const lastDot = filename.lastIndexOf('.');
    if (lastDot > 0) {
        return filename.slice(0, lastDot);
    }
    return filename;
};

const getExtension = (filename) => {
    const complexExts = ['.tar.gz', '.tar.bz2', '.tar.xz', '.tar.zst', '.tgz', '.tbz2'];
    for (const ext of complexExts) {
        if (filename.endsWith(ext)) {
            return ext;
        }
    }
    const lastDot = filename.lastIndexOf('.');
    if (lastDot > 0) {
        return filename.slice(lastDot);
    }
    return '';
};

const getFormatDisplay = (filename) => {
    const ext = getExtension(filename);
    if (!ext) return '';
    return ext.slice(1).toLowerCase();
};

function DialogExtract({ isOpen, file, currentPath, onConfirm, onCancel }) {
    const { t } = useTranslation();
    const [folderName, setFolderName] = useState('');
    const [conflictAction, setConflictAction] = useState('overwrite');
    const [hasConflict, setHasConflict] = useState(false);
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState('');

    const checkPathExists = async (path) => {
        if (!path || path.trim() === '') return false;
        try {
            const result = await window.electronAPI.sshExec(`test -e "${path}" && echo "exists" || echo "not exists"`);
            return result.success && result.stdout.trim() === 'exists';
        } catch (error) {
            return false;
        }
    };

    useEffect(() => {
        if (isOpen && file) {
            const base = getBaseName(file.name);
            setFolderName(base);
            setConflictAction('overwrite');
            setHasConflict(false);
            setError('');
        }
    }, [isOpen, file]);

    useEffect(() => {
        if (!isOpen || !folderName || folderName.trim() === '') {
            setHasConflict(false);
            return;
        }
        const fullPath = currentPath === '/' ? `/${folderName}` : `${currentPath}/${folderName}`;
        setChecking(true);
        const timer = setTimeout(async () => {
            const exists = await checkPathExists(fullPath);
            setHasConflict(exists);
            setChecking(false);
        }, 300);
        return () => clearTimeout(timer);
    }, [folderName, currentPath, isOpen]);

    if (!isOpen || !file) return null;

    const fullPath = currentPath === '/' ? `/${folderName}` : `${currentPath}/${folderName}`;
    const fileName = file.name;
    const fileSize = file.size ? (file.size / 1024 / 1024).toFixed(1) + ' MB' : t('fileDialogs.extract.unknown');
    const formatDisplay = getFormatDisplay(fileName) || t('fileDialogs.extract.unknown');

    const handleConfirm = () => {
        if (!folderName || folderName.trim() === '') {
            setError(t('fileDialogs.extract.errorName'));
            return;
        }
        const trimmed = folderName.trim();
        if (trimmed.includes('/') || trimmed.includes('\\')) {
            setError(t('fileDialogs.extract.errorSlash'));
            return;
        }
        setError('');

        const finalPath = currentPath === '/' ? `/${trimmed}` : `${currentPath}/${trimmed}`;
        onConfirm({
            targetDir: finalPath,
            conflictAction: hasConflict ? conflictAction : 'overwrite',
        });
    };

    return (
        <DialogPortal>
            <div
                className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if (e.target === e.currentTarget) onCancel();
                }}
            >
                <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[460px] p-6 dialog-content">
                    <div className="flex items-center gap-3 mb-4">
                        <span className="text-2xl">📂</span>
                        <div>
                            <h3 className="text-lg font-semibold text-[#333333]">{t('fileDialogs.extract.title')}</h3>
                            <p className="text-sm text-[#888888] truncate max-w-[360px]">{fileName}</p>
                        </div>
                    </div>

                    <div className="bg-[#e8e8e8] rounded p-2 text-xs text-[#666666] flex gap-4 mb-4">
                        <span>{t('fileDialogs.extract.size', { size: fileSize })}</span>
                        <span>{t('fileDialogs.extract.format', { format: formatDisplay })}</span>
                    </div>

                    <div className="mb-3">
                        <label className="block text-sm text-[#666666] mb-1">{t('fileDialogs.extract.extractTo')}</label>
                        <div className="flex items-center bg-[#e8e8e8] rounded px-3 py-2 text-sm text-[#666666]">
                            <span className="truncate">{currentPath}</span>
                            <span className="mx-1 text-[#999999]">/</span>
                            <input
                                type="text"
                                className={`flex-1 bg-transparent text-[#333333] focus:outline-none min-w-[80px] ${
                                    hasConflict ? 'text-red-600' : ''
                                }`}
                                value={folderName}
                                onChange={(e) => {
                                    setFolderName(e.target.value);
                                    if (error) setError('');
                                }}
                                onContextMenu={(e) => e.stopPropagation()}
                                placeholder={t('fileDialogs.extract.placeholder')}
                                autoFocus
                                spellCheck={false}
                            />
                        </div>
                        {checking && (
                            <div className="text-xs text-blue-500 mt-1">{t('fileDialogs.extract.checking')}</div>
                        )}
                        {hasConflict && !checking && (
                            <div className="text-xs text-red-500 mt-1">{t('fileDialogs.extract.exists')}</div>
                        )}
                        {error && (
                            <div className="text-xs text-red-500 mt-1 flex items-center gap-1">
                                <span>⚠️</span>
                                <span>{error}</span>
                            </div>
                        )}
                    </div>

                    {hasConflict && !checking && (
                        <div className="bg-red-50 border border-red-200 rounded p-3 mb-4">
                            <p className="text-sm text-red-600 font-medium mb-2">{t('fileDialogs.extract.exists')}</p>
                            <div className="space-y-1.5">
                                <label className="flex items-center gap-2 cursor-pointer hover:bg-red-100/50 rounded px-2 py-1 transition-colors">
                                    <input
                                        type="radio"
                                        checked={conflictAction === 'overwrite'}
                                        onChange={() => setConflictAction('overwrite')}
                                        className="accent-red-500 cursor-pointer"
                                    />
                                    <span className="text-sm text-[#333333]">{t('fileDialogs.extract.overwrite')}</span>
                                    <span className="text-xs text-[#888888]">{t('fileDialogs.extract.overwriteDesc')}</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer hover:bg-red-100/50 rounded px-2 py-1 transition-colors">
                                    <input
                                        type="radio"
                                        checked={conflictAction === 'rename'}
                                        onChange={() => setConflictAction('rename')}
                                        className="accent-blue-500 cursor-pointer"
                                    />
                                    <span className="text-sm text-[#333333]">{t('fileDialogs.extract.autoRename')}</span>
                                    <span className="text-xs text-[#888888]">{t('fileDialogs.extract.autoRenameDesc')}</span>
                                </label>
                                <label className="flex items-center gap-2 cursor-pointer hover:bg-red-100/50 rounded px-2 py-1 transition-colors">
                                    <input
                                        type="radio"
                                        checked={conflictAction === 'skip'}
                                        onChange={() => setConflictAction('skip')}
                                        className="accent-gray-500 cursor-pointer"
                                    />
                                    <span className="text-sm text-[#333333]">{t('fileDialogs.extract.skip')}</span>
                                    <span className="text-xs text-[#888888]">{t('fileDialogs.extract.skipDesc')}</span>
                                </label>
                            </div>
                        </div>
                    )}

                    <div className="text-xs text-[#888888] bg-[#f0f0f0] rounded p-2 mb-4">
                        {t('fileDialogs.extract.fullPath')} <span className="text-[#333333] font-mono">{fullPath}</span>
                    </div>

                    <div className="flex gap-3 justify-end">
                        <button
                            onClick={onCancel}
                            className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                        >
                            {t('common.cancel')}
                        </button>
                        <button
                            onClick={handleConfirm}
                            className={`px-6 py-2 rounded text-sm transition-colors ${
                                hasConflict && conflictAction === 'skip'
                                    ? 'bg-gray-400 hover:bg-gray-500 text-white'
                                    : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                            }`}
                        >
                            {hasConflict && conflictAction === 'skip' ? t('fileDialogs.extract.skip') : `📂 ${t('fileDialogs.extract.title')}`}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogExtract;