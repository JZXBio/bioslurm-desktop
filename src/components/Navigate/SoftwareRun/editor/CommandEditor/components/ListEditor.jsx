// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ListEditor.jsx
import { useState, useRef, useMemo, useCallback } from 'react';
import i18n from '../../../../../../i18n';
import TokenEditor from './TokenEditor';
import PlaceholderInsertMenu from './ParamVarList/PlaceholderInsertMenu';

function rangesFromText(text, placeholders) {
    const names = new Set((placeholders || []).map((p) => p.name));
    const ranges = [];
    const re = /\[([A-Za-z0-9_]+)\]/g;
    let m;
    while ((m = re.exec(String(text || ''))) !== null) {
        if (!names.has(m[1])) continue;
        ranges.push({ name: m[1], start: m.index, end: m.index + m[0].length });
    }
    return ranges;
}

function ListItemCard({
    index,
    item,
    listKey,
    placeholders,
    onUpdate,
    onRemove,
    onPlaceholderValueChange,
    onPlaceholderChoicesChange,
    onPlaceholderDisplayChange,
    onPlaceholderModeChange,
    onPlaceholderColorChange,
    onRemovePlaceholder,
    disablePlaceholderPopover = false,
}) {
    const addBtnRef = useRef(null);
    const editorRef = useRef(null);
    const [insertMenu, setInsertMenu] = useState(null);

    const dv = useMemo(() => {
        const v = item.value;
        if (v && typeof v === 'object' && typeof v.text === 'string') {
            return { text: v.text, ranges: Array.isArray(v.ranges) ? v.ranges : [] };
        }
        if (typeof v === 'string') return { text: v, ranges: [] };
        return { text: '', ranges: [] };
    }, [item.value]);

    // 输入/输出列表都允许在「文件 / 文字」之间切换
    const showShapeToggle = true;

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
        editorRef.current?.insertToken?.(phName);
    }, []);

    const handleChangeValue = useCallback((nextText) => {
        onUpdate(listKey, index, {
            ...item,
            shape: item.shape || 'path',
            value: { text: nextText, ranges: rangesFromText(nextText, placeholders) },
        });
    }, [listKey, index, onUpdate, item, placeholders]);

    const handleChangeName = useCallback((e) => {
        onUpdate(listKey, index, {
            ...item,
            shape: item.shape || 'path',
            name: e.target.value,
        });
    }, [listKey, index, onUpdate, item]);

    // 极浅底纹：文字=蓝色系，文件=暖色系
    const shapeBgClass = item.shape === 'scalar'
        ? 'bg-[#f4f8ff]'
        : (item.shape === 'dir' ? 'bg-[#fffaf3]' : 'bg-[#eef8f2]');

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
                    placeholder={i18n.t('commandEditorComponents.namePlaceholder')}
                    className="flex-1 min-w-0 h-[22px] text-[11px] font-mono text-[#333] bg-transparent border border-transparent rounded px-1.5 placeholder:text-gray-400 group-hover:bg-white/60 group-hover:border-[#d0d0d0] focus:border-[#4a90d9] focus:bg-white outline-none transition-colors"
                    spellCheck={false}
                />
                <button
                    onClick={() => onRemove(listKey, index)}
                    className="text-red-400 hover:text-red-600 shrink-0 w-5 h-5 flex items-center justify-center transition-colors"
                    title={i18n.t('commandEditorComponents.delete')}
                >
                    ✕
                </button>
            </div>

            {/* 第二行：形态分段 + 内容输入框 + +p */}
            <div className="flex items-start gap-1">

                {/* 文件 / 文字 切换：输入、输出列表都可用 */}
                {showShapeToggle && (
                    <select
                        value={item.shape === 'dir' ? 'dir' : (item.shape === 'scalar' ? 'scalar' : 'path')}
                        onChange={(e) => onUpdate(listKey, index, { ...item, shape: e.target.value })}
                        className={`shrink-0 mt-[1px] h-[22px] w-[68px] px-1 text-[10px] border rounded outline-none cursor-pointer ${
                            item.shape === 'scalar'
                                ? 'bg-[#e5f0fa] text-[#4a90d9] border-[#4a90d9]'
                                : item.shape === 'dir'
                                    ? 'bg-[#fdf0e0] text-[#c67a2a] border-[#e8b87a]'
                                    : 'bg-[#dff1e6] text-[#23633d] border-[#7fb894]'
                        }`}
                        title={item.shape === 'scalar'
                            ? i18n.t('commandEditorComponents.textTitle')
                            : item.shape === 'dir'
                                ? i18n.t('softwareRunPicker.directory')
                                : i18n.t('commandEditorComponents.fileTitle')}
                    >
                        <option value="path">{i18n.t('finalUi.file')}</option>
                        <option value="dir">{i18n.t('softwareRunPicker.directory')}</option>
                        <option value="scalar">{i18n.t('finalUi.text')}</option>
                    </select>
                )}

                <div className="flex-1 min-w-0">
                    <TokenEditor
                        editorApiRef={editorRef}
                        compact
                        value={dv.text}
                        placeholders={placeholders || []}
                        placeholderRanges={dv.ranges}
                        onChange={handleChangeValue}
                        onPlaceholderValueChange={onPlaceholderValueChange}
                        onPlaceholderChoicesChange={onPlaceholderChoicesChange}
                        onPlaceholderDisplayChange={onPlaceholderDisplayChange}
                        onPlaceholderModeChange={onPlaceholderModeChange}
                        onPlaceholderColorChange={onPlaceholderColorChange}
                        onRemovePlaceholder={onRemovePlaceholder}
                        disablePlaceholderPopover={disablePlaceholderPopover}
                    />
                </div>
                <button
                    ref={addBtnRef}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleOpenInsertMenu}
                    className="flex-shrink-0 w-5 h-5 mt-[1px] flex items-center justify-center rounded border border-dashed border-[#b8cfe8] text-[#4a90d9] hover:bg-[#e8f0fe] hover:border-[#4a90d9] text-[11px] leading-none font-bold transition-colors"
                    title={i18n.t('commandEditorComponents.insertPlaceholder')}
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
    onPlaceholderValueChange,
    onPlaceholderChoicesChange,
    onPlaceholderDisplayChange,
    onPlaceholderModeChange,
    onPlaceholderColorChange,
    onRemovePlaceholder,
    disablePlaceholderPopover = false,
}) {
    return (
        <div className="flex flex-col gap-1.5">
            {list.length === 0 ? (
                <div className="text-[10px] text-gray-400 px-1 py-1">{i18n.t('commandEditorComponents.empty')}</div>
            ) : (
                list.map((item, idx) => {
                    return (
                        <ListItemCard
                            key={idx}
                            index={idx}
                            item={item}
                            listKey={listKey}
                            placeholders={placeholders}
                            onUpdate={onUpdate}
                            onRemove={onRemove}
                            onPlaceholderValueChange={onPlaceholderValueChange}
                            onPlaceholderChoicesChange={onPlaceholderChoicesChange}
                            onPlaceholderDisplayChange={onPlaceholderDisplayChange}
                            onPlaceholderModeChange={onPlaceholderModeChange}
                            onPlaceholderColorChange={onPlaceholderColorChange}
                            onRemovePlaceholder={onRemovePlaceholder}
                            disablePlaceholderPopover={disablePlaceholderPopover}
                        />
                    );
                })
            )}
        </div>
    );
}