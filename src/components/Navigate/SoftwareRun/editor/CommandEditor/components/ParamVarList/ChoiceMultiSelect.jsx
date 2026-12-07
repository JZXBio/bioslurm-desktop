// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/ChoiceMultiSelect.jsx
import { useEffect, useRef, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../../../../i18n';
import { createPortal } from 'react-dom';

// 数据库里用替代符，界面显示中文
const UNSELECTED = '__UNSELECTED__';
const EMPTY_LABEL = '__EMPTY__';

const choiceLabel = (v) => {
    if (v === EMPTY_LABEL) return i18n.t('editorChrome.emptyValue');
    if (v === UNSELECTED) return i18n.t('editorChrome.unselected');
    return v;
};

function ChoiceMultiSelect({
    choices,
    onChange,
    placeholder = '',
    allowEmpty = true,
    mode,
    embedded = false,
}) {
    const { t } = useTranslation();
    const isAutoMatch = mode === 'auto_match';
    const [open, setOpen] = useState(false);
    const [input, setInput] = useState('');
    const [menuPos, setMenuPos] = useState({ left: 0, top: 0, width: 200 }); // 🔥 用于记录悬浮位置和宽度
    const rootRef = useRef(null);
    const inputRef = useRef(null);

    const list = Array.isArray(choices) ? choices : [];

    // 点击外部关闭（考虑到了 Portal 的情况）
    useEffect(() => {
        if (!open) return;
        const onDown = (e) => {
            if (rootRef.current && rootRef.current.contains(e.target)) return;
            const portalEl = document.getElementById('choice-multi-select-portal');
            if (portalEl && portalEl.contains(e.target)) return;
            setOpen(false);
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
        };
    }, [open]);

    useEffect(() => {
        if (!open) return;
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => el.focus());
        return () => cancelAnimationFrame(raf);
    }, [open]);

    // 计算悬浮位置
    const updatePosition = () => {
        if (rootRef.current) {
            const rect = rootRef.current.getBoundingClientRect();
            // 下拉框宽度至少 200px，且不能超出屏幕右边
            const width = Math.max(200, rect.width);
            const left = Math.min(rect.left, window.innerWidth - width - 10);
            setMenuPos({
                left,
                top: rect.bottom + 4,
                width,
            });
        }
    };

    const handleToggle = () => {
        if (!open) {
            updatePosition();
        }
        setOpen(v => !v);
    };

    const addChoice = (v) => {
        const val = String(v ?? '');
        const normalized = val === '' ? '' : val.trim();
        if (normalized === '' && !allowEmpty) return;
        if (list.includes(normalized)) return;
        onChange?.([...list, normalized]);
    };

    const removeChoice = (v) => {
        onChange?.(list.filter((x) => x !== v));
    };

    const handleInputKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            if (input.trim()) {
                addChoice(input);
                setInput('');
            }
        } else if (e.key === 'Backspace' && !input && list.length > 0) {
            e.preventDefault();
            removeChoice(list[list.length - 1]);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            setOpen(false);
        }
    };

    const hasEmpty = list.includes(EMPTY_LABEL);


    // 保持原有顺序：空值也是一般选项，参与排序
    const sortedList = useMemo(() => {
        const arr = [...list];
        if (!isAutoMatch) return arr;
        const tokenRank = (v) => {
            if (v === EMPTY_LABEL || v === '__EMPTY__') return 2;
            if (v === UNSELECTED || v === '__UNSELECTED__') return 3;
            return 1;
        };
        return arr
            .map((v, i) => ({ v, i }))
            .sort((a, b) => {
                const ra = tokenRank(a.v);
                const rb = tokenRank(b.v);
                if (ra !== rb) return ra - rb;
                const sa = String(a.v).toLowerCase();
                const sb = String(b.v).toLowerCase();
                if (sa < sb) return -1;
                if (sa > sb) return 1;
                return a.i - b.i;
            })
            .map((x) => x.v);
    }, [list, isAutoMatch]);

    // 默认项：第一个非空值（没有就第一个）
    const defaultIndex = sortedList.length > 0 ? 0 : -1;

    const moveChoice = (from, to) => {
        if (from === to || from == null || to == null || to < 0 || to >= sortedList.length) return;
        const arr = [...sortedList];
        const [item] = arr.splice(from, 1);
        arr.splice(to, 0, item);
        onChange?.(arr);
    };

    const displayText = sortedList.length === 0
        ? ''
        : sortedList.map((v) => choiceLabel(v)).join(' / ');

    return (
        <div ref={rootRef} className="relative flex-1 min-w-0">
            {/* 触发器 */}
            <div
                onClick={handleToggle}
                className="h-[22px] flex items-center gap-1
                           px-1.5 py-0.5 bg-white border border-[#d8d8d8] rounded
                           cursor-pointer hover:border-[#4a90d9]"
            >
                <span
                    className={`flex-1 min-w-0 truncate text-[11px] font-mono ${
                        sortedList.length === 0 ? 'text-[#aaaaaa]' : 'text-[#333333]'
                    }`}
                    title={displayText || placeholder || t('editorChrome.unselected')}
                >
                    {displayText || placeholder || t('editorChrome.unselected')}
                </span>
                <span className="flex-shrink-0 text-[#999999] text-[10px]">▾</span>
            </div>

            {/* 🔥 Portal 悬浮层 */}
            {open && embedded && (
                <div className="absolute left-0 top-full mt-1 w-full z-[20] bg-white border border-[#c8c8c8] rounded shadow-xl overflow-hidden">
                    <div className="p-1 border-b border-[#eeeeee]">
                        <input
                            ref={inputRef}
                            type="text"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleInputKeyDown}
                            placeholder={t('editorChrome.addPlaceholder')}
                            className="w-full px-1.5 py-0.5 text-[11px] font-mono border border-[#d8d8d8] rounded focus:outline-none focus:border-[#4a90d9]"
                        />
                    </div>
                    <div className="max-h-[150px] overflow-y-auto thin-scrollbar py-0.5">
                        {allowEmpty && !hasEmpty && (
                            <button type="button" onClick={() => addChoice(EMPTY_LABEL)} className="w-full text-left px-2 py-1 text-[11px] hover:bg-[#eef5fd]">&lt;{t('editorChrome.emptyValue')}&gt;</button>
                        )}
                        {sortedList.map((v, i) => (
                            <div key={`embedded_${v}`} className="flex items-center gap-1 px-2 py-1 text-[11px] hover:bg-[#eef5fd]">
                                {!isAutoMatch && (
                                    <span className="flex items-center gap-0.5 shrink-0">
                                        <button
                                            type="button"
                                            disabled={i === 0}
                                            onClick={() => moveChoice(i, i - 1)}
                                            className={`w-4 h-4 flex items-center justify-center rounded text-[9px] ${i === 0 ? 'text-[#ccc]' : 'text-[#777] hover:bg-[#e0e0e0]'}`}
                                        >▲</button>
                                        <button
                                            type="button"
                                            disabled={i === sortedList.length - 1}
                                            onClick={() => moveChoice(i, i + 1)}
                                            className={`w-4 h-4 flex items-center justify-center rounded text-[9px] ${i === sortedList.length - 1 ? 'text-[#ccc]' : 'text-[#777] hover:bg-[#e0e0e0]'}`}
                                        >▼</button>
                                    </span>
                                )}
                                <span className="flex-1 truncate">{choiceLabel(v)}</span>
                                {!isAutoMatch && i === 0 && (
                                    <span className="px-1 text-[9px] text-[#4a90d9] border border-[#4a90d9] rounded shrink-0">{t('editorChrome.defaultLabel')}</span>
                                )}
                                <button
                                    type="button"
                                    onClick={() => removeChoice(v)}
                                    className="w-4 text-[12px] text-[#bbb] hover:text-[#e05a5a]"
                                >×</button>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {open && !embedded && createPortal(
                <div
                    id="choice-multi-select-portal"
                    className="fixed bg-white border border-[#c8c8c8] rounded shadow-2xl
                               max-h-[250px] flex flex-col overflow-hidden"
                    style={{
                        left: menuPos.left,
                        top: menuPos.top,
                        width: menuPos.width,
                        zIndex: 200000, // 保证最高层级
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="p-1 border-b border-[#eeeeee] flex-shrink-0 bg-white">
                        <input
                            ref={inputRef}
                            type="text"
                            value={input}
                            onChange={(e) => setInput(e.target.value)}
                            onKeyDown={handleInputKeyDown}
                            placeholder={t('editorChrome.addPlaceholder')}
                            className="w-full px-1.5 py-0.5 text-[11px] font-mono
                                       border border-[#d8d8d8] rounded
                                       focus:outline-none focus:border-[#4a90d9]"
                            spellCheck={false}
                        />
                    </div>

                    <div className="flex-1 overflow-y-auto min-h-0 thin-scrollbar">
                        {allowEmpty && (
                            <button
                                onClick={() => addChoice(EMPTY_LABEL)}
                                disabled={hasEmpty}
                                className={`w-full text-left px-2 py-1.5 text-[11px]
                                           flex items-center gap-1.5 transition-colors ${
                                               hasEmpty
                                                   ? 'text-[#bbbbbb] cursor-not-allowed'
                                                   : 'text-[#333333] hover:bg-[#4a90d9] hover:text-white'
                                           }`}
                            >
                                <span className="w-3 h-3 flex items-center justify-center text-[10px]">
                                    {hasEmpty ? '✓' : '＋'}
                                </span>
                                <span className="italic">&lt;{t('editorChrome.emptyValue')}&gt;</span>
                            </button>
                        )}

                        {sortedList.length > 0 && (
                            <>
                                <div className="px-2 py-0.5 text-[10px] text-[#999999] bg-[#fafafa]">
                                    {isAutoMatch ? t('editorChrome.selectedAuto') : t('editorChrome.selectedDrag')}
                                </div>
                                <div className="relative" style={{ height: sortedList.length * 28 }}>
                                    {sortedList.map((v, i) => (
                                        <div
                                            key={`opt_${v}`}
                                            className="absolute left-0 right-0 px-1.5 text-[11px] font-mono
                                                       text-[#333333] hover:bg-[#eef4fc]
                                                       flex items-center gap-1"
                                            style={{
                                                top: i * 28,
                                                height: 26,
                                                transition: 'top 160ms ease',
                                            }}
                                        >
                                            <span className="flex items-center flex-shrink-0" style={{ gap: 1, display: isAutoMatch ? 'none' : undefined }}>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); moveChoice(i, i - 1); }}
                                                    disabled={i === 0}
                                                    className={`w-4 h-4 flex items-center justify-center rounded text-[10px]
                                                        ${i === 0 ? 'text-[#cccccc]' : 'text-[#666] hover:bg-[#e0e0e0]'}`}
                                                    title={t('editorChrome.moveUp')}
                                                >
                                                    <span style={{ fontSize: 10, lineHeight: 1 }}>▲</span>
                                                </button>
                                                <button
                                                    onClick={(e) => { e.stopPropagation(); moveChoice(i, i + 1); }}
                                                    disabled={i === sortedList.length - 1}
                                                    className={`w-4 h-4 flex items-center justify-center rounded text-[10px]
                                                        ${i === sortedList.length - 1 ? 'text-[#cccccc]' : 'text-[#666] hover:bg-[#e0e0e0]'}`}
                                                    title={t('editorChrome.moveDown')}
                                                >
                                                    <span style={{ fontSize: 10, lineHeight: 1 }}>▼</span>
                                                </button>
                                            </span>
                                            <span className="truncate flex-1 min-w-0">
                                                {choiceLabel(v)}
                                            </span>
                                            {i === defaultIndex && !isAutoMatch && (
                                                <span className="flex-shrink-0 text-[9px] leading-4 px-1 rounded border border-[#4a90d9] text-[#4a90d9] whitespace-nowrap">
                                                    {t('editorChrome.defaultLabel')}
                                                </span>
                                            )}
                                            {isAutoMatch && (
                                                <span className="flex-shrink-0 text-[9px] leading-4 px-1 rounded border border-[#999] text-[#777] whitespace-nowrap">
                                                    {t('editorChrome.auto')}
                                                </span>
                                            )}
                                            <button
                                                onClick={(e) => { e.stopPropagation(); removeChoice(v); }}
                                                disabled={sortedList.length <= 1}
                                                className={`w-4 h-4 flex-shrink-0 flex items-center justify-center rounded text-[10px]
                                                    ${sortedList.length <= 1 ? 'text-[#dddddd]' : 'text-[#999] hover:bg-[#e0e0e0] hover:text-[#333]'}`}
                                                title={sortedList.length <= 1 ? t('editorChrome.atLeastOne') : t('editorChrome.remove')}
                                            >
                                                ✕
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </>
                        )}
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}

export default ChoiceMultiSelect;