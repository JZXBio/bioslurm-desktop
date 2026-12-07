// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/PlaceholderRow.jsx
import { useCallback, useMemo, memo, useState, useRef, useEffect } from 'react';
import i18n from '../../../../../../../i18n';
import { normalizeColor, colorToCss, randomSaturatedColor } from '../../utils';
import {
    PLACEHOLDER_MODE,
    PLACEHOLDER_MODE_OPTIONS,
    normalizePlaceholderMode,
    isChoiceMode,
} from '../../utils/placeholderMode';
import ColorPickerPopover from './ColorPickerPopover';
import ColorSwatch from './ColorSwatch';
import ChoiceMultiSelect from './ChoiceMultiSelect';

const PlaceholderRow = memo(function PlaceholderRow({
    item,
    onUpdatePlaceholderMode,
    onUpdatePlaceholderChoices,
    onUpdatePlaceholderDisplay,
    onRemovePlaceholder,
    onSetPlaceholderColor,
    onCommitPlaceholderColor,
    embeddedMenus = false,
}) {
    const [picker, setPicker] = useState(null);
    
    const rowRef = useRef(null);
    const [sizeMode, setSizeMode] = useState('normal'); // 'compact' | 'normal' | 'wide'

    useEffect(() => {
        if (!rowRef.current) return;
        const observer = new ResizeObserver((entries) => {
            for (const entry of entries) {
                const w = entry.contentRect.width;
                if (w < 240) {
                    setSizeMode('compact');
                } else if (w > 320) {
                    setSizeMode('wide');
                } else {
                    setSizeMode('normal');
                }
            }
        });
        observer.observe(rowRef.current);
        return () => observer.disconnect();
    }, []);

    // 🔥 动态计算下拉框的宽度类，并设置最小宽度（min-w-[100px]）
    const selectWidthClass = useMemo(() => {
        if (sizeMode === 'compact') return 'w-[70px] min-w-[100px]'; // 即使压缩，最小也要 100px
        if (sizeMode === 'wide') return 'w-[135px] min-w-[120px]';
        return 'w-[115px] min-w-[100px]';
    }, [sizeMode]);

    const color = useMemo(() => normalizeColor(item.color), [item.color]);
    const colorCss = useMemo(() => colorToCss(color), [color]);

    const mode = normalizePlaceholderMode(item.mode);
    const showChoices = isChoiceMode(mode);
    const choices = Array.isArray(item.choices) ? item.choices : [];

    const handleRandom = useCallback(() => {
        onCommitPlaceholderColor?.(item.id, randomSaturatedColor(), color);
    }, [item.id, color, onCommitPlaceholderColor]);

    const handleOpenPicker = useCallback((rect) => {
        setPicker({ anchor: rect, openColor: color });
    }, [color]);

    const handleChangeColor = useCallback((next) => {
        onSetPlaceholderColor?.(item.id, next);
    }, [item.id, onSetPlaceholderColor]);

    const handleClosePicker = useCallback((latest) => {
        if (!picker) return;
        const openColor = picker.openColor;
        setPicker(null);
        onCommitPlaceholderColor?.(item.id, latest ?? item.color, openColor);
    }, [picker, item.id, item.color, onCommitPlaceholderColor]);

    const displayText = item.name || '...';
    const valueLabel = mode === PLACEHOLDER_MODE.FREE
        ? i18n.t('paramVarList.hintContent')
        : (mode === PLACEHOLDER_MODE.PRE_SELECT ? i18n.t('paramVarList.optionalContent') : i18n.t('paramVarList.autoMatch'));

    const tagTitle = item.name
        ? (showChoices
            ? `${item.name} ∈ {${choices.map(v => v === '' ? i18n.t('paramVarList.empty') : v).join(', ')}}`
            : `${item.name}`)
        : i18n.t('paramVarList.pendingAssignShort');

    return (
        <>
            <div ref={rowRef} className={`flex items-center gap-1 text-xs w-full ${embeddedMenus ? 'flex-wrap' : ''}`}>
                {/* 左侧颜色标签 */}
                <span
                    className="flex-shrink-0 inline-flex items-center justify-center
                               h-[16px] px-[4px] font-mono text-[10px] font-bold
                               text-white select-none"
                    style={{
                        background: colorCss,
                        borderRadius: 0,
                        whiteSpace: 'nowrap',
                        minWidth: 26, // 稍微压缩一下最左侧名的宽度极限
                        maxWidth: 80, 
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        fontStyle: 'normal',
                    }}
                    title={tagTitle}
                >
                    {displayText}
                </span>

                <ColorSwatch
                    colorCss={colorCss}
                    onRandomColor={handleRandom}
                    onOpenPicker={handleOpenPicker}
                />

                {/* 下拉框 */}
                <select
                    value={mode}
                    onChange={(e) => onUpdatePlaceholderMode?.(item.id, e.target.value)}
                    className={`flex-shrink-0 ${selectWidthClass} bg-white border border-[#d8d8d8] rounded
                               px-0.5 py-0.5 text-[10px] text-[#333333] truncate
                               focus:outline-none focus:border-[#4a90d9] transition-colors duration-200`}
                    title={i18n.t('paramVarList.placeholderMode')}
                >
                    {PLACEHOLDER_MODE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                </select>

                {mode === PLACEHOLDER_MODE.FREE && (
                    embeddedMenus ? (
                        <div className="order-2 w-full mt-0.5 flex items-center gap-1">
                            <span className="text-[10px] text-[#666] shrink-0">{valueLabel}</span>
                            <input
                                value={item.display || ''}
                                onChange={(e) => onUpdatePlaceholderDisplay?.(item.id, e.target.value)}
                                placeholder={i18n.t('paramVarList.displayContent')}
                                className="flex-1 h-[22px] px-1.5 text-[11px] bg-white border border-[#d8d8d8] rounded focus:outline-none focus:border-[#4a90d9]"
                            />
                        </div>
                    ) : (
                        <input
                            value={item.display || ''}
                            onChange={(e) => onUpdatePlaceholderDisplay?.(item.id, e.target.value)}
                            placeholder={i18n.t('paramVarList.displayContent')}
                            className="flex-1 min-w-[60px] h-[22px] px-1.5 text-[11px] bg-white border border-[#d8d8d8] rounded focus:outline-none focus:border-[#4a90d9]"
                        />
                    )
                )}

                {/* 选择模式下的候选值 */}
                {showChoices && (
                    embeddedMenus ? (
                        <div className="order-2 w-full mt-0.5">
                            <div className="flex items-center gap-1">
                                <span className="text-[10px] text-[#666] shrink-0">{valueLabel}</span>
                                <div className="flex-1 min-w-0">
                                    <ChoiceMultiSelect
                                        choices={choices}
                                        onChange={(next) => onUpdatePlaceholderChoices?.(item.id, next)}
                                        placeholder={i18n.t('paramVarList.chooseCandidate')}
                                        allowEmpty={true}
                                        mode={mode}
                                        embedded={embeddedMenus}
                                    />
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="flex-1 min-w-[50px]">
                            <ChoiceMultiSelect
                                choices={choices}
                                onChange={(next) => onUpdatePlaceholderChoices?.(item.id, next)}
                                placeholder={i18n.t('paramVarList.chooseCandidate')}
                                allowEmpty={true}
                                mode={mode}
                                embedded={embeddedMenus}
                            />
                        </div>
                    )
                )}

                <button
                    onClick={() => onRemovePlaceholder?.(item.id)}
                    className={`flex-shrink-0 text-red-400 hover:text-red-600 text-[10px] w-4 h-4 flex items-center justify-center ${embeddedMenus ? 'order-1 ml-auto' : ''}`}
                    title={i18n.t('paramVarList.delete')}
                >
                    ✕
                </button>
            </div>

            {picker && (
                <ColorPickerPopover
                    anchorRect={picker.anchor}
                    color={color}
                    onChange={handleChangeColor}
                    onClose={handleClosePicker}
                />
            )}
        </>
    );
}, (prev, next) =>
    prev.item === next.item &&
    prev.onUpdatePlaceholderMode === next.onUpdatePlaceholderMode &&
    prev.onUpdatePlaceholderChoices === next.onUpdatePlaceholderChoices &&
    prev.onRemovePlaceholder === next.onRemovePlaceholder &&
    prev.onSetPlaceholderColor === next.onSetPlaceholderColor &&
    prev.onCommitPlaceholderColor === next.onCommitPlaceholderColor
);

export default PlaceholderRow;