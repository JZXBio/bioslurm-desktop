// src/components/MiddlePanel/FileManager/dialogs/DialogConflict.jsx
import { useState } from 'react';
import { DialogPortal } from './DialogPortal';
import { WarningIcon } from '../../../icons/System';
import { formatSize } from '../utils/fileHelpers';

function formatSizeDelta(newSize, oldSize) {
    if (newSize == null || oldSize == null) return '差异未知';
    const diff = Number(newSize) - Number(oldSize);
    if (!Number.isFinite(diff)) return '差异未知';
    if (diff === 0) return '+0 B';
    return `${diff > 0 ? '+' : '-'}${formatSize(Math.abs(diff))}`;
}

function DialogConflict({ isOpen, conflicts, onConfirm, onCancel }) {
    const [selectedAction, setSelectedAction] = useState('overwrite');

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
        ? `${items.slice(0, 10).map((item) => `${item.name}${item.oldSize != null ? `  (${formatSize(item.oldSize)})` : ''}`).join('\n')}\n... 等 ${items.length} 个文件`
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
                        <h3 className="text-lg font-semibold text-[#333333]">文件冲突</h3>
                    </div>

                    <p className="text-sm text-[#666666] mb-2">
                        目标目录存在 <span className="font-bold text-[#333333]">{items.length}</span> 个同名文件：
                    </p>
                    <div className="bg-[#e8e8e8] rounded p-3 max-h-40 overflow-y-auto text-sm text-[#555555] font-mono whitespace-pre-wrap mb-4">
                        {displayNames}
                    </div>
                    {items.length === 1 && (
                        <div className="bg-[#e8f2ff] rounded p-2 mb-4 text-sm text-[#4a6fa5] font-mono">
                            <div className="flex items-center justify-between gap-2">
                                <span>新文件大小：{items[0].newSize != null ? formatSize(items[0].newSize) : '未知'}</span>
                                <span className="text-xs text-[#7b8ba3]">
                                    （实际大小差异 {formatSizeDelta(items[0].newSize, items[0].oldSize)}）
                                </span>
                            </div>
                        </div>
                    )}

                    <p className="text-sm text-[#666666] mb-3">请选择处理方式：</p>

                    <div className="space-y-2 mb-4">
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'overwrite'}
                                onChange={() => setSelectedAction('overwrite')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">🔄 覆盖</span>
                            <span className="text-xs text-[#888888]">替换同名文件</span>
                        </label>
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'skip'}
                                onChange={() => setSelectedAction('skip')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">⏭️ 跳过</span>
                            <span className="text-xs text-[#888888]">不复制这些文件</span>
                        </label>
                        <label className="flex items-center gap-3 cursor-pointer hover:bg-[#e8f0fe] rounded px-3 py-2 transition-colors">
                            <input
                                type="radio"
                                checked={selectedAction === 'rename'}
                                onChange={() => setSelectedAction('rename')}
                                className="accent-blue-500 cursor-pointer w-4 h-4"
                            />
                            <span className="text-sm text-[#333333]">📝 重命名</span>
                            <span className="text-xs text-[#888888]">自动添加 (2), (3) 等</span>
                        </label>
                    </div>

                    <div className="flex gap-3 justify-end">
                        <button
                            onClick={onCancel}
                            className="px-4 py-2 bg-[#e8e8e8] hover:bg-[#d8d8d8] text-[#555555] rounded text-sm transition-colors"
                        >
                            取消
                        </button>
                        <button
                            onClick={() => onConfirm(selectedAction)}
                            className="px-6 py-2 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors"
                        >
                            确认
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}

export default DialogConflict;