// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ListEditor.jsx
import { useState, useRef, useMemo, useCallback } from 'react';
import { normalizeColor, colorToCss } from '../utils';
import { placeCaretAtEnd, insertPhSpanAtCaret, domToValue } from './ParamVarList/utils';
import DefaultValueInput from './ParamVarList/DefaultValueInput';
import PlaceholderInsertMenu from './ParamVarList/PlaceholderInsertMenu';

function ListItemCard({
    index,
    item,
    listKey,
    placeholders,
    onUpdate,
    onRemove,
}) {
    const editableRef = useRef(null);
    const addBtnRef = useRef(null);
    const phColorMapRef = useRef({});
    const [insertMenu, setInsertMenu] = useState(null);

    const dv = useMemo(() => {
        const v = item.value;
        if (v && typeof v === 'object' && typeof v.text === 'string') {
            return { text: v.text, ranges: Array.isArray(v.ranges) ? v.ranges : [] };
        }
        if (typeof v === 'string') return { text: v, ranges: [] };
        return { text: '', ranges: [] };
    }, [item.value]);

    useMemo(() => {
        const map = {};
        for (const p of placeholders || []) {
            if (!p || !p.name) continue;
            map[p.name] = colorToCss(normalizeColor(p.color));
        }
        phColorMapRef.current = map;
        return map;
    }, [placeholders]);

    // 🔥 输出列表固定为「文件」，不显示切换器
    const showShapeToggle = listKey === 'inputList';

    const handleOpenInsertMenu = useCallback(() => {
        const btn = addBtnRef.current;
        if (!btn) return;
        const rect = btn.getBoundingClientRect();
        setInsertMenu({ anchor: rect });
    }, []);

    const handleCloseInsertMenu = useCallback(() => {
        setInsertMenu(null);
    }, []);

    const handlePickPlaceholder = useCallback((phName) => {
        const el = editableRef.current;
        if (!el) return;
        if (document.activeElement !== el) {
            el.focus();
            placeCaretAtEnd(el);
        }
        insertPhSpanAtCaret(el, phName, phColorMapRef.current);
        const next = domToValue(el);
        onUpdate(listKey, index, {
            ...item,
            shape: listKey === 'outputList' ? 'path' : item.shape,
            value: { text: next.text, ranges: next.ranges },
        });
    }, [listKey, index, onUpdate, item]);

    const handleChangeValue = useCallback((next) => {
        onUpdate(listKey, index, {
            ...item,
            shape: listKey === 'outputList' ? 'path' : item.shape,
            value: { text: next.text, ranges: next.ranges },
        });
    }, [listKey, index, onUpdate, item]);

    const handleChangeName = useCallback((e) => {
        onUpdate(listKey, index, {
            ...item,
            shape: listKey === 'outputList' ? 'path' : item.shape,
            name: e.target.value,
        });
    }, [listKey, index, onUpdate, item]);

    // 🔥 极浅底纹：文件=冷蓝系，文字=暖橙系；输出列表固定文件
    const shapeBgClass = listKey === 'outputList'
        ? 'bg-[#fffaf3]'
        : (item.shape === 'scalar' ? 'bg-[#f4f8ff]' : 'bg-[#fffaf3]');

    return (
        <div className={`group flex flex-col gap-1 p-2 border border-[#e0e0e0] rounded text-xs transition-colors ${shapeBgClass}`}>

            {/* 第一行：序号 + 名称输入框 + 删除 */}
            <div className="flex items-center gap-2">
                <span className="text-[10px] text-gray-400 shrink-0">
                    #{index + 1}
                </span>
                <input
                    type="text"
                    value={item.name || ''}
                    onChange={handleChangeName}
                    placeholder="名称"
                    className="flex-1 min-w-0 h-[22px] text-[11px] font-mono text-[#333] bg-transparent border border-transparent rounded px-1.5 placeholder:text-gray-400 group-hover:bg-white/60 group-hover:border-[#d0d0d0] focus:border-[#4a90d9] focus:bg-white outline-none transition-colors"
                    spellCheck={false}
                />
                <button
                    onClick={() => onRemove(listKey, index)}
                    className="text-red-400 hover:text-red-600 shrink-0 w-5 h-5 flex items-center justify-center transition-colors"
                    title="删除"
                >
                    ✕
                </button>
            </div>

            {/* 第二行：形态分段 + 内容输入框 + +p */}
            <div className="flex items-start gap-1">

                {/* 🔥 只有输入列表才显示「文件/文字」切换（低调配色，跟随色系） */}
                {showShapeToggle && (
                    <div className="flex items-center shrink-0 mt-[1px]">
                        <button
                            type="button"
                            onClick={() => onUpdate(listKey, index, { ...item, shape: 'path' })}
                            className={`relative px-1.5 h-[22px] text-[10px] border rounded-l transition-colors ${
                                item.shape === 'path'
                                    ? 'z-10 bg-[#e5f0fa] text-[#4a90d9] border-[#4a90d9]'
                                    : 'bg-white/70 text-gray-400 border-[#e0e0e0] hover:bg-white hover:text-gray-600'
                            }`}
                            title="文件：文件或目录的路径"
                        >
                            文件
                        </button>
                        <button
                            type="button"
                            onClick={() => onUpdate(listKey, index, { ...item, shape: 'scalar' })}
                            className={`relative -ml-px px-1.5 h-[22px] text-[10px] border rounded-r transition-colors ${
                                item.shape === 'scalar'
                                    ? 'z-10 bg-[#fdf0e0] text-[#c67a2a] border-[#e8b87a]'
                                    : 'bg-white/70 text-gray-400 border-[#e0e0e0] hover:bg-white hover:text-gray-600'
                            }`}
                            title="文字：普通文本参数"
                        >
                            文字
                        </button>
                    </div>
                )}

                {/* 🔥 输出列表：固定显示不可点的「文件」标记，保持布局对齐 */}
                {!showShapeToggle && (
                    <div className="flex items-center shrink-0 mt-[1px]">
                        <span
                            className="px-1.5 h-[22px] inline-flex items-center text-[10px] border rounded bg-white/70 text-gray-400 border-[#e0e0e0] select-none"
                            title="输出项固定为文件"
                        >
                            文件
                        </span>
                    </div>
                )}

                <div className="flex-1 min-w-0">
                    <DefaultValueInput
                        value={dv}
                        onChange={handleChangeValue}
                        placeholders={placeholders || []}
                        onMount={(el) => { editableRef.current = el; }}
                        hidePlaceholder
                    />
                </div>
                <button
                    ref={addBtnRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleOpenInsertMenu}
                    className="flex-shrink-0 w-5 h-5 mt-[1px] flex items-center justify-center rounded border border-dashed border-[#b8cfe8] text-[#4a90d9] hover:bg-[#e8f0fe] hover:border-[#4a90d9] text-[11px] leading-none font-bold transition-colors"
                    title="插入全局占位符"
                >
                    +p
                </button>
            </div>

            {insertMenu && (
                <PlaceholderInsertMenu
                    placeholders={placeholders || []}
                    anchorRect={insertMenu.anchor}
                    onPick={handlePickPlaceholder}
                    onClose={handleCloseInsertMenu}
                />
            )}
        </div>
    );
}

export default function ListEditor({
    listKey,
    list,
    placeholders = [],
    onAdd,
    onRemove,
    onUpdate,
}) {
    return (
        <div className="flex flex-col gap-1.5">
            {list.length === 0 ? (
                <div className="text-[10px] text-gray-400 px-1 py-1">空</div>
            ) : (
                list.map((item, idx) => {
                    // 🔥 输出列表渲染时强制为文件，兜住旧数据
                    const normalizedItem = listKey === 'outputList'
                        ? { ...item, shape: 'path' }
                        : item;

                    return (
                        <ListItemCard
                            key={idx}
                            index={idx}
                            item={normalizedItem}
                            listKey={listKey}
                            placeholders={placeholders}
                            onUpdate={onUpdate}
                            onRemove={onRemove}
                        />
                    );
                })
            )}
        </div>
    );
}