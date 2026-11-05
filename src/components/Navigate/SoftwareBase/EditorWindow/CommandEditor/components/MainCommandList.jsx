// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/MainCommandList.jsx
import { useState, useEffect, useRef } from 'react';
import { ALL_NORMAL_TAG_TYPES } from '../constants';

export default function MainCommandList({
    mainCommands,
    hoveredTagId,
    setHoveredTagId,
    onRemoveCommand,
    onAddCustom,
    adding,
    onAddingChange,
}) {
    const [draft, setDraft] = useState('');
    const inputRef = useRef(null);

    useEffect(() => {
        if (!adding) {
            setDraft('');
            return;
        }
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, [adding]);

    const closeAdd = () => {
        setDraft('');
        onAddingChange?.(false);
    };

    const commit = () => {
        const trimmed = draft.trim();
        if (!trimmed) {
            closeAdd();
            return;
        }
        onAddCustom?.(trimmed);
        closeAdd();
    };

    return (
        <div className="flex flex-col gap-1.5">
            {mainCommands.map(group => {
                const config = ALL_NORMAL_TAG_TYPES.find(t => t.type === 'executor');
                const hoverKey = `executorKey:${group.key}`;
                const isHovered = hoveredTagId === hoverKey;

                // 统计：输入区标注的数量 / 手动添加的数量
                const inputCount = group.tags.filter(t => t.start >= 0).length;
                const manualCount = group.tags.filter(t => t.manual || t.start < 0).length;
                const isManualOnly = inputCount === 0;

                return (
                    <div
                        key={group.key}
                        onMouseEnter={() => {
                            if (inputCount > 0) setHoveredTagId(hoverKey);
                        }}
                        onMouseLeave={() => {
                            if (inputCount > 0) setHoveredTagId(null);
                        }}
                        className={`flex flex-wrap items-center gap-2 p-2 rounded border text-xs transition-colors ${
                            isHovered ? 'bg-yellow-50 border-yellow-300' : 'bg-white border-[#e0e0e0]'
                        }`}
                        title={
                            inputCount > 1
                                ? `共 ${inputCount} 处相同主命令，hover 会高亮全部，删除会一起删掉`
                                : isManualOnly
                                    ? `手动添加（输入区未标注）：${group.text}`
                                    : group.text
                        }
                    >
                        <span
                            className="px-1.5 py-0.5 rounded text-white font-medium shrink-0"
                            style={{ backgroundColor: config?.color }}
                        >
                            {config?.label}
                        </span>
                        <span
                            className="font-mono text-gray-600 flex-1 truncate min-w-[80px]"
                            title={group.text}
                        >
                            {group.text}
                        </span>

                        {isManualOnly && (
                            <span className="text-[10px] text-[#888888] flex-shrink-0">
                                手动
                            </span>
                        )}

                        {inputCount > 1 && (
                            <span className="text-[10px] text-gray-400 flex-shrink-0">
                                ×{inputCount}
                            </span>
                        )}

                        {manualCount > 0 && inputCount > 0 && (
                            <span className="text-[10px] text-gray-400 flex-shrink-0">
                                +手动
                            </span>
                        )}

                        <button
                            onClick={() => onRemoveCommand?.(group.key)}
                            className="text-red-400 hover:text-red-600 shrink-0"
                            title={
                                inputCount > 0
                                    ? `删除全部 ${group.tags.length} 处主命令标记`
                                    : '删除此手动主命令'
                            }
                        >
                            ✕
                        </button>
                    </div>
                );
            })}

            {adding && (
                <div className="flex items-center gap-1 bg-white border border-[#4a90d9] rounded px-1.5 py-1 text-xs">
                    <input
                        ref={inputRef}
                        type="text"
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                commit();
                            } else if (e.key === 'Escape') {
                                e.preventDefault();
                                e.stopPropagation();
                                closeAdd();
                            }
                        }}
                        onBlur={() => {
                            setTimeout(() => {
                                if (!draft.trim()) {
                                    onAddingChange?.(false);
                                } else {
                                    commit();
                                }
                            }, 100);
                        }}
                        placeholder="输入主命令名称（如 python）"
                        className="flex-1 min-w-0 border-none outline-none bg-transparent text-[11px] font-mono text-[#333333]"
                        spellCheck={false}
                    />
                    <button
                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={commit}
                        className="flex-shrink-0 px-1.5 py-0.5 rounded bg-[#4a90d9] hover:bg-[#3a7bc8] text-white text-[10px]"
                    >
                        添加
                    </button>
                    <button
                        onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }}
                        onClick={closeAdd}
                        className="flex-shrink-0 text-red-400 hover:text-red-600 text-[10px]"
                    >
                        ✕
                    </button>
                </div>
            )}

            {!adding && mainCommands.length === 0 && (
                <div className="text-[10px] text-gray-400 py-1 px-1">空</div>
            )}
        </div>
    );
}