// src/components/Transfer/dialogs/ConflictChoiceDialog.jsx
import { useEffect, useRef, useState } from 'react';
import { DialogPortal } from './DialogPortal';

function ConflictChoiceDialog({
    isOpen,
    conflicts = [],
    action,
    onConfirm,
    onCancel,
}) {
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

    const displayList = conflicts.slice(0, 8);
    const moreCount = conflicts.length - displayList.length;
    const actionText = action === 'download' ? '下载到本地' : '上传到远端';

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
                    className="bg-[#2d2d30] rounded-lg shadow-2xl w-[460px] p-5 border border-[#3d3d3d]"
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="flex items-center gap-2 mb-3">
                        <span className="text-lg">⚠️</span>
                        <h3 className="text-base font-semibold text-gray-200">
                            发现同名文件
                        </h3>
                        <span className="text-xs text-gray-500 ml-auto">
                            {conflicts.length} 项
                        </span>
                    </div>

                    <p className="text-sm text-gray-400 mb-3">
                        目标目录中已存在以下同名文件，{actionText}时如何处理？
                    </p>

                    {/* 冲突列表 */}
                    <div className="bg-[#1e1e1e] rounded p-2 mb-4 max-h-[140px] overflow-y-auto
                                    border border-[#3d3d3d]">
                        {displayList.map((name, i) => (
                            <div
                                key={i}
                                className="text-xs text-gray-300 font-mono py-0.5 truncate"
                                title={name}
                            >
                                📄 {name}
                            </div>
                        ))}
                        {moreCount > 0 && (
                            <div className="text-xs text-gray-500 italic py-0.5 mt-1">
                                ... 等 {moreCount} 项
                            </div>
                        )}
                    </div>

                    {/* 选项 */}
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
                                <div className="text-sm text-gray-200">🔄 覆盖</div>
                                <div className="text-xs text-gray-500">
                                    用源文件替换目标中已存在的同名文件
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
                                <div className="text-sm text-gray-200">⏭️ 跳过</div>
                                <div className="text-xs text-gray-500">
                                    不传输这些已存在的文件，其他文件正常传输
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
                            取消
                        </button>
                        <button
                            ref={confirmBtnRef}
                            onClick={() => onConfirm?.(choice)}
                            className="px-4 py-1.5 text-sm rounded text-white transition-colors
                                       bg-[#4a90d9] hover:bg-[#3a7bc8]"
                        >
                            确定
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default ConflictChoiceDialog;