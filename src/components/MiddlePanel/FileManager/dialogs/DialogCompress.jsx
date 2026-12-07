// src/components/MiddlePanel/FileManager/dialogs/DialogCompress.jsx
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { DialogPortal } from './DialogPortal';

const FORMATS = [
    { value: 'zip', label: '.zip' },
    { value: 'tar.gz', label: '.tar.gz' },
    { value: 'tar.bz2', label: '.tar.bz2' },
    { value: 'tar', label: '.tar' },
    { value: 'gz', label: '.gz' },
];

function DialogCompress({ isOpen, files, currentPath, onConfirm, onCancel }) {
    const { t } = useTranslation();
    const [name, setName] = useState('');
    const [format, setFormat] = useState('zip');
    const [conflictAction, setConflictAction] = useState('overwrite');
    const [showConflict, setShowConflict] = useState(false);
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState('');
    const inputRef = useRef(null);
    const isFirstOpenRef = useRef(true);

    const checkFileExists = async (filename, ext) => {
        if (!filename || !filename.trim()) return false;
        const targetPath = currentPath === '/' ? `/${filename.trim()}.${ext}` : `${currentPath}/${filename.trim()}.${ext}`;
        try {
            const result = await window.electronAPI.sshExec(`test -f "${targetPath}" && echo "exists" || echo "not exists"`);
            return result.success && result.stdout.trim() === 'exists';
        } catch {
            return false;
        }
    };

    useEffect(() => {
        if (isOpen && files && files.length > 0) {
            const now = new Date();
            const timestamp = 
                `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
            
            const baseName = files.length === 1 
                ? files[0].name.replace(/\.[^.]+$/, '') 
                : `archive_${timestamp}`;
            setName(baseName);
            setFormat('zip');
            setShowConflict(false);
            setConflictAction('overwrite');
            setError('');
            isFirstOpenRef.current = true;
        }
    }, [isOpen, files]);

    useEffect(() => {
        if (isOpen && !showConflict && inputRef.current) {
            requestAnimationFrame(() => {
                if (inputRef.current) {
                    inputRef.current.focus();
                    const len = inputRef.current.value.length;
                    inputRef.current.setSelectionRange(len, len);
                }
            });
        }
    }, [isOpen, showConflict, name]);

    const handleCheckAndConfirm = async () => {
        if (!name.trim()) {
            setError(t('fileDialogs.compress.errorName'));
            setTimeout(() => inputRef.current?.focus(), 50);
            return;
        }
        setError('');

        setChecking(true);
        const exists = await checkFileExists(name.trim(), format);
        setChecking(false);

        if (exists) {
            setShowConflict(true);
        } else {
            onConfirm({ name: name.trim(), format, conflictAction: 'overwrite' });
        }
    };

    const handleConflictConfirm = () => {
        setShowConflict(false);
        if (conflictAction === 'cancel') {
            return;
        }
        if (conflictAction === 'rename') {
            const now = new Date();
            const ts = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
            const newName = `${name.trim()}_${ts}`;
            onConfirm({ name: newName, format, conflictAction: 'rename' });
        } else {
            onConfirm({ name: name.trim(), format, conflictAction: 'overwrite' });
        }
    };

    if (!isOpen || !files || files.length === 0) return null;

    const total = files.length;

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
                <div className="bg-[#f5f5f5] rounded-lg shadow-xl w-[440px] p-6 dialog-content">
                    <h3 className="text-lg font-semibold text-[#333333] mb-2">{t('fileDialogs.compress.title')}</h3>
                    <p className="text-sm text-[#666666] mb-4">
                        {t('fileDialogs.compress.compressTo', { count: total })}
                    </p>

                    {!showConflict && (
                        <>
                            <div className="space-y-3">
                                <div className="flex items-center gap-3">
                                    <span className="text-sm text-[#666666] w-16">{t('fileDialogs.compress.fileName')}</span>
                                    <input
                                        ref={inputRef}
                                        type="text"
                                        className={`flex-1 px-3 py-2 bg-white border rounded text-sm focus:outline-none focus:border-[#4a90d9] focus:ring-1 focus:ring-[#4a90d9] ${
                                            error ? 'border-red-500' : 'border-[#d0d0d0]'
                                        }`}
                                        value={name}
                                        onChange={(e) => {
                                            setName(e.target.value);
                                            if (error) setError('');
                                        }}
                                        onContextMenu={(e) => e.stopPropagation()}
                                        placeholder={t('fileDialogs.compress.placeholder')}
                                        autoFocus={false}
                                        spellCheck={false} 
                                    />
                                </div>
                                <div className="flex items-center gap-3">
                                    <span className="text-sm text-[#666666] w-16">{t('fileDialogs.compress.format')}</span>
                                    <select
                                        className="flex-1 px-3 py-2 bg-white border border-[#d0d0d0] rounded text-sm focus:outline-none focus:border-[#4a90d9]"
                                        value={format}
                                        onChange={(e) => setFormat(e.target.value)}
                                    >
                                        {FORMATS.map(f => (
                                            <option key={f.value} value={f.value}>{f.label}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            {error && (
                                <div className="mt-2 text-sm text-red-500 flex items-center gap-1">
                                    <span>⚠️</span>
                                    <span>{error}</span>
                                </div>
                            )}

                            <div className="flex gap-3 justify-end mt-5">
                                <button 
                                    onClick={onCancel} 
                                    className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                                >
                                    {t('common.cancel')}
                                </button>
                                <button 
                                    onClick={handleCheckAndConfirm}
                                    disabled={checking || !name.trim()}
                                    className={`px-4 py-2 rounded text-sm transition-colors ${
                                        checking || !name.trim()
                                            ? 'bg-[#e8e8e8] text-[#bbbbbb] cursor-not-allowed'
                                            : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                                    }`}
                                >
                                    {checking ? t('fileDialogs.compress.checking') : t('fileDialogs.compress.compress')}
                                </button>
                            </div>
                        </>
                    )}

                    {showConflict && (
                        <>
                            <div className="bg-yellow-50 border border-yellow-200 rounded p-4 mb-4">
                                <div className="flex items-center gap-2 mb-2">
                                    <span className="text-xl">⚠️</span>
                                    <span className="text-sm font-medium text-[#333333]">{t('fileDialogs.compress.exists')}</span>
                                </div>
                                <p className="text-sm text-[#666666] mb-3">
                                    {t('fileDialogs.compress.existsDesc', { file: `${name.trim()}.${format}` })}
                                </p>
                                <div className="space-y-2">
                                    <label className="flex items-center gap-2 cursor-pointer hover:bg-yellow-100/50 rounded px-2 py-1 transition-colors">
                                        <input
                                            type="radio"
                                            checked={conflictAction === 'overwrite'}
                                            onChange={() => setConflictAction('overwrite')}
                                            className="accent-blue-500 cursor-pointer"
                                        />
                                        <span className="text-sm text-[#333333]">{t('fileDialogs.compress.overwrite')}</span>
                                        <span className="text-xs text-[#888888]">{t('fileDialogs.compress.overwriteDesc')}</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer hover:bg-yellow-100/50 rounded px-2 py-1 transition-colors">
                                        <input
                                            type="radio"
                                            checked={conflictAction === 'rename'}
                                            onChange={() => setConflictAction('rename')}
                                            className="accent-blue-500 cursor-pointer"
                                        />
                                        <span className="text-sm text-[#333333]">{t('fileDialogs.compress.autoRename')}</span>
                                        <span className="text-xs text-[#888888]">{t('fileDialogs.compress.autoRenameDesc')}</span>
                                    </label>
                                    <label className="flex items-center gap-2 cursor-pointer hover:bg-yellow-100/50 rounded px-2 py-1 transition-colors">
                                        <input
                                            type="radio"
                                            checked={conflictAction === 'cancel'}
                                            onChange={() => setConflictAction('cancel')}
                                            className="accent-gray-500 cursor-pointer"
                                        />
                                        <span className="text-sm text-[#333333]">{t('fileDialogs.compress.cancel')}</span>
                                        <span className="text-xs text-[#888888]">{t('fileDialogs.compress.cancelDesc')}</span>
                                    </label>
                                </div>
                            </div>
                            <div className="flex gap-3 justify-end">
                                <button 
                                    onClick={() => {
                                        setShowConflict(false);
                                        setConflictAction('overwrite');
                                        setTimeout(() => inputRef.current?.focus(), 50);
                                    }}
                                    className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                                >
                                    {t('fileDialogs.compress.back')}
                                </button>
                                <button 
                                    onClick={handleConflictConfirm}
                                    className="px-4 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors"
                                >
                                    {t('common.confirm')}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogCompress;