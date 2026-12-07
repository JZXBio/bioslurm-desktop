// src/components/MiddlePanel/FileManager/dialogs/DialogDelete.jsx
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';
import SoftwarePanelIcon from '../../../icons/System/software_scanner/SoftwarePanelIcon';

function DialogDelete({ isOpen, files, onConfirm, onCancel }) {
    const { t } = useTranslation();
    const [isDeleting, setIsDeleting] = useState(false);

    useEffect(() => {
        if (!isOpen) {
            setIsDeleting(false);
        }
    }, [isOpen]);

    // ============================================================
    // 🔥 键盘监听：Enter 等同"取消"
    // ============================================================
    useEffect(() => {
        if (!isOpen) return;

        const handleKeyDown = (e) => {
            if (isDeleting) return;
            if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                onCancel();
            }
        };

        document.addEventListener('keydown', handleKeyDown, true);
        return () => {
            document.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [isOpen, isDeleting, onCancel]);

    if (!isOpen || !files || files.length === 0) return null;

    const fileCount = files.filter(f => !f.isDirectory).length;
    const folderCount = files.filter(f => f.isDirectory).length;
    const total = files.length;

    const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);
    const formatSize = (bytes) => {
        if (!bytes || bytes === 0) return '';
        if (bytes < 1024) return bytes + ' B';
        if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
        if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
        return (bytes / 1073741824).toFixed(2) + ' GB';
    };
    const sizeStr = formatSize(totalSize);

    const getFileNames = () => {
        if (total <= 5) {
            return files.map(f => f.name).join(t('fileDialogs.common.listSeparator'));
        }
        return files.slice(0, 5).map(f => f.name).join(t('fileDialogs.common.listSeparator')) + ' ' + t('fileDialogs.common.andMore', { count: total });
    };

    const handleConfirm = () => {
        setIsDeleting(true);
        setTimeout(() => {
            onConfirm();
        }, 100);
    };

    return (
        <DialogPortal>
            <div
                className="absolute inset-0 bg-black/30 flex items-center justify-center z-[10000] select-none"
                onClick={(e) => {
                    if (e.target === e.currentTarget && !isDeleting) onCancel();
                }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    if (e.target === e.currentTarget && !isDeleting) onCancel();
                }}
            >
                <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[420px] p-6 dialog-content">
                    <div className="flex items-center gap-3 mb-2">
                        <span className="text-2xl">🗑️</span>
                        <h3 className="text-lg font-semibold text-[#333333]">{t('fileDialogs.delete.title')}</h3>
                    </div>

                    <div className="space-y-3">
                        <p className="text-sm text-[#666666]">
                            {total === 1
                                ? t('fileDialogs.delete.confirmOne', { name: files[0]?.name })
                                : t('fileDialogs.delete.confirmMany', { count: total })
                            }
                        </p>

                        {total > 1 && (
                            <div className="bg-[#e8e8e8] rounded p-2 max-h-20 overflow-y-auto text-sm text-[#555555]">
                                {getFileNames()}
                            </div>
                        )}

                        <div className="flex flex-wrap gap-3 text-xs text-[#888888]">
                            {fileCount > 0 && (
                                <span>📄 {t('fileDialogs.delete.fileCount', { count: fileCount })}</span>
                            )}
                            {folderCount > 0 && (
                                <span>📁 {t('fileDialogs.delete.folderCount', { count: folderCount })}</span>
                            )}
                            {sizeStr && (
                                <span className="flex items-center gap-1">
                                    <SoftwarePanelIcon className="w-3.5 h-3.5" />
                                    {t('fileDialogs.delete.size', { size: sizeStr })}
                                </span>
                            )}
                        </div>

                        <div className="text-xs text-red-500 bg-red-50 rounded p-2 border border-red-200">
                            {t('fileDialogs.delete.irreversible')}
                        </div>
                    </div>

                    <div className="flex gap-3 justify-end mt-5">
                        <button
                            onClick={onCancel}
                            disabled={isDeleting}
                            className={`px-4 py-2 rounded text-sm transition-colors ${
                                isDeleting
                                    ? 'bg-[#e8e8e8] text-[#bbbbbb] cursor-not-allowed'
                                    : 'bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555]'
                            }`}
                        >
                            {t('fileDialogs.delete.cancelWithEnter')}
                        </button>
                        <button
                            onClick={handleConfirm}
                            disabled={isDeleting}
                            className={`px-4 py-2 rounded text-sm transition-colors flex items-center gap-2 ${
                                isDeleting
                                    ? 'bg-red-400 cursor-not-allowed'
                                    : 'bg-red-600 hover:bg-red-700'
                            } text-white`}
                        >
                            {isDeleting ? (
                                <>
                                    <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                    </svg>
                                    {t('fileDialogs.delete.deleting')}
                                </>
                            ) : (
                                t('fileDialogs.delete.confirmMouse')
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogDelete;