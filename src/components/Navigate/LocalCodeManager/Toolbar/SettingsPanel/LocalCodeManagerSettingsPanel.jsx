// src/components/Navigate/LocalCodeManager/Toolbar/SettingsPanel/LocalCodeManagerSettingsPanel.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import useLocalFileTreeStore from '../../../../../store/localCodeManager/localFileTreeStore';
import useLocalEditorAppearanceStore from '../../../../../store/localCodeManager/localEditorAppearanceStore';
import useLocalCodeManagerThemeStore from '../../../../../store/localCodeManager/localCodeManagerThemeStore';
import { CM_THEME_LIST } from '../../styles/localCodeManagerThemes';
import { applyMonacoTheme, THEME_PRESET_LIST } from '../../../../../services/monacoService';

const PANEL_WIDTH = 280;

const PRESET_STORAGE_KEY = 'bioslurm_local_editor_presets';

// 🔥 默认外观（含 uiTheme 和 3 个编辑器操作开关）
const DEFAULT_APPEARANCE = {
    uiTheme: 'default',
    preset: 'vscode-dark',
    fontSize: 14,
    fontBrightness: -10,
    backgroundBrightness: 5,
    contrast: 0,
    hueShift: 0,
    wordWrap: false,
    highlightActiveLine: true,
    showInvisibles: false,
};

const THEME_SWATCHES = {
    dark: ['#2d2d30', '#1e1e1e', '#6ab0ff'],
    centos: ['#f0f0f0', '#fafafa', '#4a90d9'],
    'eye-care': ['#ede1c5', '#f5ecd8', '#b8860b'],
};

function LocalCodeManagerSettingsPanel({ onClose, style }) {
    const { t } = useTranslation();
    const showHiddenFiles = useLocalFileTreeStore((s) => s.showHiddenFiles);
    const setShowHiddenFiles = useLocalFileTreeStore((s) => s.setShowHiddenFiles);

    const preset = useLocalEditorAppearanceStore((s) => s.preset);
    const fontSize = useLocalEditorAppearanceStore((s) => s.fontSize);
    const fontBrightness = useLocalEditorAppearanceStore((s) => s.fontBrightness);
    const backgroundBrightness = useLocalEditorAppearanceStore((s) => s.backgroundBrightness);
    const contrast = useLocalEditorAppearanceStore((s) => s.contrast);
    const hueShift = useLocalEditorAppearanceStore((s) => s.hueShift);

    // 🔥 3 个新开关
    const wordWrap = useLocalEditorAppearanceStore((s) => s.wordWrap);
    const highlightActiveLine = useLocalEditorAppearanceStore((s) => s.highlightActiveLine);
    const showInvisibles = useLocalEditorAppearanceStore((s) => s.showInvisibles);

    const setPreset = useLocalEditorAppearanceStore((s) => s.setPreset);
    const setFontSize = useLocalEditorAppearanceStore((s) => s.setFontSize);
    const setFontBrightness = useLocalEditorAppearanceStore((s) => s.setFontBrightness);
    const setBackgroundBrightness = useLocalEditorAppearanceStore((s) => s.setBackgroundBrightness);
    const setContrast = useLocalEditorAppearanceStore((s) => s.setContrast);
    const setHueShift = useLocalEditorAppearanceStore((s) => s.setHueShift);

    // 🔥 3 个 setter
    const setWordWrap = useLocalEditorAppearanceStore((s) => s.setWordWrap);
    const setHighlightActiveLine = useLocalEditorAppearanceStore((s) => s.setHighlightActiveLine);
    const setShowInvisibles = useLocalEditorAppearanceStore((s) => s.setShowInvisibles);

    const uiTheme = useLocalCodeManagerThemeStore((s) => s.uiTheme);
    const setUiTheme = useLocalCodeManagerThemeStore((s) => s.setUiTheme);

    const [presets, setPresets] = useState(() => {
        try {
            const raw = localStorage.getItem(PRESET_STORAGE_KEY);
            if (raw) {
                const p = JSON.parse(raw);
                return {
                    preset1: p.preset1 || null,
                    preset2: p.preset2 || null,
                };
            }
        } catch (_) {}
        return { preset1: null, preset2: null };
    });

    const [activeSlot, setActiveSlot] = useState(null);
    const wrapperRef = useRef(null);

    const savePresetsToLS = (next) => {
        try {
            localStorage.setItem(PRESET_STORAGE_KEY, JSON.stringify(next));
        } catch (_) {}
    };

    // 🔥 快照里包含 uiTheme + 3 个开关
    const getCurrentAppearance = () => ({
        uiTheme,
        preset,
        fontSize,
        fontBrightness,
        backgroundBrightness,
        contrast,
        hueShift,
        wordWrap,
        highlightActiveLine,
        showInvisibles,
    });

    // 🔥 应用时也恢复 uiTheme + 3 个开关
    const applyAppearance = (appearance) => {
        if (appearance.uiTheme) {
            setUiTheme(appearance.uiTheme);
        }
        setPreset(appearance.preset);
        setFontSize(appearance.fontSize);
        setFontBrightness(appearance.fontBrightness);
        setBackgroundBrightness(appearance.backgroundBrightness);
        setContrast(appearance.contrast);
        setHueShift(appearance.hueShift);
        setWordWrap(!!appearance.wordWrap);
        setHighlightActiveLine(
            typeof appearance.highlightActiveLine === 'boolean'
                ? appearance.highlightActiveLine
                : true
        );
        setShowInvisibles(!!appearance.showInvisibles);
    };

    const handleSavePreset = (slot) => {
        const snapshot = getCurrentAppearance();
        const next = { ...presets, [slot]: snapshot };
        setPresets(next);
        savePresetsToLS(next);
        setActiveSlot(null);
    };

    const handleLoadPreset = (slot) => {
        const snapshot = presets[slot];
        if (!snapshot) return;
        applyAppearance(snapshot);
        setActiveSlot(null);
    };

    const handleClearPreset = (slot) => {
        const next = { ...presets, [slot]: null };
        setPresets(next);
        savePresetsToLS(next);
        setActiveSlot(null);
    };

    const handleResetToDefault = () => {
        applyAppearance(DEFAULT_APPEARANCE);
        setActiveSlot(null);
    };

    useEffect(() => {
        if (!activeSlot) return;
        const onDown = (e) => {
            if (wrapperRef.current && !wrapperRef.current.contains(e.target)) {
                setActiveSlot(null);
            }
        };
        const onKey = (e) => {
            if (e.key === 'Escape') setActiveSlot(null);
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
            document.addEventListener('keydown', onKey, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [activeSlot]);

    useEffect(() => {
        applyMonacoTheme({
            preset,
            fontBrightness,
            backgroundBrightness,
            contrast,
            hueShift,
        });
    }, [preset, fontBrightness, backgroundBrightness, contrast, hueShift]);

    const themeSelectRef = useRef(null);

    useEffect(() => {
        const el = themeSelectRef.current;
        if (!el) return;

        const handleWheel = (e) => {
            e.preventDefault();
            e.stopPropagation();
            const list = THEME_PRESET_LIST;
            const curIdx = list.findIndex((p) => p.value === preset);
            if (curIdx < 0) return;
            const dir = e.deltaY > 0 ? 1 : -1;
            const nextIdx = (curIdx + dir + list.length) % list.length;
            setPreset(list[nextIdx].value);
        };

        el.addEventListener('wheel', handleWheel, { passive: false });
        return () => el.removeEventListener('wheel', handleWheel);
    }, [preset, setPreset]);

    return (
        <div
            ref={wrapperRef}
            className="bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl select-none"
            style={{ width: `${PANEL_WIDTH}px`, boxShadow: '0 10px 50px rgba(0,0,0,0.3)', ...style }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => { e.stopPropagation(); e.preventDefault(); }}
        >
            {/* ============================================================ */}
            {/* 界面主题 */}
            {/* ============================================================ */}
            <div className="px-3 py-2">
                <div className="flex items-center justify-between mb-1.5">
                    <span className="text-xs text-[#777777]">{t('codeSettings.uiTheme')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                    {CM_THEME_LIST.map((t) => {
                        const active = uiTheme === t.value;
                        const swatches = THEME_SWATCHES[t.value] || ['#ccc', '#ddd', '#eee'];
                        return (
                            <button
                                key={t.value}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setUiTheme(t.value);
                                }}
                                onMouseDown={(e) => e.stopPropagation()}
                                className={`flex-1 flex flex-col items-center gap-1 px-1.5 py-1.5 rounded
                                            border transition-colors ${
                                    active
                                        ? 'border-[#4a90d9] bg-[#e8f0fe]'
                                        : 'border-[#d0d0d0] bg-white hover:bg-[#f0f0f0]'
                                }`}
                                title={t.label}
                            >
                                <div className="flex items-center gap-[2px]">
                                    {swatches.map((c, i) => (
                                        <span
                                            key={i}
                                            className="block w-3 h-3 rounded-sm border border-black/10"
                                            style={{ backgroundColor: c }}
                                        />
                                    ))}
                                </div>
                                <span
                                    className={`text-[10px] leading-none ${
                                        active ? 'text-[#4a90d9] font-medium' : 'text-[#666666]'
                                    }`}
                                >
                                    {t.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* 显示隐藏文件夹 */}
            <div className="px-3 py-2">
                <label
                    className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#333333] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <input
                        type="checkbox"
                        checked={showHiddenFiles}
                        onChange={(e) => setShowHiddenFiles(e.target.checked)}
                        className="accent-[#4a90d9] cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                    />
                    <span>{t('codeSettings.showHiddenFolders')}</span>
                </label>
            </div>

            <div className="border-t border-[#d0d0d0]" />

            {/* 编辑器主题 */}
            <div className="px-3 py-2">
                <div className="flex items-center justify-between mb-1">
                    <span className="text-xs text-[#777777]">{t('codeSettings.editorTheme')}</span>
                    <span className="text-[10px] text-[#aaaaaa]">{t('codeSettings.wheelHint')}</span>
                </div>
                <select
                    ref={themeSelectRef}
                    value={preset}
                    onChange={(e) => setPreset(e.target.value)}
                    className="w-full px-2 py-1.5 bg-white text-[#333333] text-xs border border-[#d0d0d0] rounded focus:outline-none focus:border-[#4a90d9] cursor-pointer"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    {THEME_PRESET_LIST.map((p) => (
                        <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                </select>
            </div>

            {/* 风格化 */}
            <div className="px-3 py-2 space-y-1.5">
                {/* 字体大小 */}
                <div>
                    <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-[#777777]">{t('codeSettings.fontSize')}</span>
                        <span className="text-xs text-[#4a90d9] font-medium">{fontSize}px</span>
                    </div>
                    <input
                        type="range" min="8" max="32" step="1" value={fontSize}
                        onChange={(e) => setFontSize(parseInt(e.target.value, 10))}
                        className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                        style={{ background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(fontSize - 8) / 24 * 100}%, #d0d0d0 ${(fontSize - 8) / 24 * 100}%, #d0d0d0 100%)` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>

                {/* 字体亮度 */}
                <div>
                    <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-[#777777]">{t('codeSettings.fontBrightness')}</span>
                        <span className="text-xs text-[#4a90d9] font-medium">{fontBrightness > 0 ? '+' : ''}{fontBrightness}%</span>
                    </div>
                    <input
                        type="range" min="-30" max="30" step="5" value={fontBrightness}
                        onChange={(e) => setFontBrightness(parseInt(e.target.value, 10))}
                        className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                        style={{ background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(fontBrightness + 30) / 60 * 100}%, #d0d0d0 ${(fontBrightness + 30) / 60 * 100}%, #d0d0d0 100%)` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>

                {/* 背景亮度 */}
                <div>
                    <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-[#777777]">{t('codeSettings.bgBrightness')}</span>
                        <span className="text-xs text-[#4a90d9] font-medium">{backgroundBrightness > 0 ? '+' : ''}{backgroundBrightness}%</span>
                    </div>
                    <input
                        type="range" min="-50" max="50" step="1" value={backgroundBrightness}
                        onChange={(e) => setBackgroundBrightness(parseInt(e.target.value, 10))}
                        className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                        style={{ background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(backgroundBrightness + 50) / 100 * 100}%, #d0d0d0 ${(backgroundBrightness + 50) / 100 * 100}%, #d0d0d0 100%)` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>

                {/* 对比度 */}
                <div>
                    <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-[#777777]">{t('codeSettings.contrast')}</span>
                        <span className="text-xs text-[#4a90d9] font-medium">{contrast > 0 ? '+' : ''}{contrast}%</span>
                    </div>
                    <input
                        type="range" min="-50" max="50" step="5" value={contrast}
                        onChange={(e) => setContrast(parseInt(e.target.value, 10))}
                        className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                        style={{ background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(contrast + 50) / 100 * 100}%, #d0d0d0 ${(contrast + 50) / 100 * 100}%, #d0d0d0 100%)` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>

                {/* 色相偏移 */}
                <div>
                    <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs text-[#777777]">{t('codeSettings.hueShift')}</span>
                        <span className="text-xs text-[#4a90d9] font-medium">{hueShift > 0 ? '+' : ''}{hueShift}°</span>
                    </div>
                    <input
                        type="range" min="-180" max="180" step="15" value={hueShift}
                        onChange={(e) => setHueShift(parseInt(e.target.value, 10))}
                        className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                        style={{ background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(hueShift + 180) / 360 * 100}%, #d0d0d0 ${(hueShift + 180) / 360 * 100}%, #d0d0d0 100%)` }}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            </div>

            {/* 🔥 自动换行 —— 无 py，间距由 label 的 py-1.5 撑开 */}
            <div className="px-3">
                <label
                    className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#333333] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <input
                        type="checkbox"
                        checked={wordWrap}
                        onChange={(e) => setWordWrap(e.target.checked)}
                        className="accent-[#4a90d9] cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                    />
                    <span>{t('codeSettings.wordWrap')}</span>
                </label>
            </div>

            {/* 🔥 高亮当前行 */}
            <div className="px-3">
                <label
                    className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#333333] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <input
                        type="checkbox"
                        checked={highlightActiveLine}
                        onChange={(e) => setHighlightActiveLine(e.target.checked)}
                        className="accent-[#4a90d9] cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                    />
                    <span>{t('codeSettings.highlightCurrentLine')}</span>
                </label>
            </div>

            {/* 🔥 显示隐藏字符 */}
            <div className="px-3 pb-2">
                <label
                    className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#333333] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <input
                        type="checkbox"
                        checked={showInvisibles}
                        onChange={(e) => setShowInvisibles(e.target.checked)}
                        className="accent-[#4a90d9] cursor-pointer"
                        onClick={(e) => e.stopPropagation()}
                    />
                    <span>{t('codeSettings.showHiddenChars')}</span>
                </label>
            </div>

            {/* 预设栏 —— 上方有分割线 */}
            <div className="px-2 pt-2 pb-1.5 flex items-center gap-1 relative border-t border-[#d0d0d0]">
                <CompactPresetButton
                    label={t('codeSettings.preset1')}
                    hasContent={!!presets.preset1}
                    isOpen={activeSlot === 'preset1'}
                    onToggle={() => setActiveSlot(activeSlot === 'preset1' ? null : 'preset1')}
                    onSave={() => handleSavePreset('preset1')}
                    onLoad={() => handleLoadPreset('preset1')}
                    onClear={() => handleClearPreset('preset1')}
                />

                <CompactPresetButton
                    label={t('codeSettings.preset2')}
                    hasContent={!!presets.preset2}
                    isOpen={activeSlot === 'preset2'}
                    onToggle={() => setActiveSlot(activeSlot === 'preset2' ? null : 'preset2')}
                    onSave={() => handleSavePreset('preset2')}
                    onLoad={() => handleLoadPreset('preset2')}
                    onClear={() => handleClearPreset('preset2')}
                />

                <button
                    onClick={handleResetToDefault}
                    onMouseDown={(e) => e.stopPropagation()}
                    className="flex-1 px-2 py-1 text-xs text-[#555555]
                               bg-[#e8e8e8] hover:bg-[#d8d8d8] rounded transition-colors
                               whitespace-nowrap"
                    title={t('codeSettings.restoreDefaultTitle')}
                >
                    {t('codeSettings.resetDefault')}
                </button>
            </div>
        </div>
    );
}

function CompactPresetButton({ label, hasContent, isOpen, onToggle, onSave, onLoad, onClear }) {
    const { t } = useTranslation();
    return (
        <div className="relative flex-1">
            <button
                onClick={onToggle}
                onMouseDown={(e) => e.stopPropagation()}
                className={`w-full px-2 py-1 text-xs rounded transition-colors whitespace-nowrap flex items-center justify-center gap-1
                    ${hasContent
                        ? isOpen
                            ? 'bg-[#4a90d9] text-white'
                            : 'bg-[#e8f0fe] text-[#4a90d9] hover:bg-[#d6e6fc]'
                        : isOpen
                            ? 'bg-[#d0d0d0] text-[#333333]'
                            : 'bg-[#e8e8e8] text-[#555555] hover:bg-[#d8d8d8]'
                    }`}
                title={hasContent ? t('codeSettings.hasContent', { label }) : t('codeSettings.empty', { label })}
            >
                <span>{label}</span>
                {hasContent && <span className="text-[8px] leading-none">●</span>}
            </button>

            {isOpen && (
                <div
                    className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 z-50
                               bg-white border border-[#d0d0d0] rounded shadow-xl
                               py-1 min-w-[88px]"
                    style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.15)' }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {hasContent && (
                        <MenuItem onClick={onLoad} color="text-[#2d7a2d] hover:bg-[#e6f4e6]">
                            {t('codeSettings.load')}
                        </MenuItem>
                    )}
                    <MenuItem onClick={onSave} color="text-[#4a90d9] hover:bg-[#e8f0fe]">
                        {hasContent ? t('codeSettings.overwrite') : t('codeSettings.store')}
                    </MenuItem>
                    {hasContent && (
                        <MenuItem onClick={onClear} color="text-[#b03030] hover:bg-[#f7e6e6]">
                            {t('codeSettings.clear')}
                        </MenuItem>
                    )}
                </div>
            )}
        </div>
    );
}

function MenuItem({ onClick, color, children }) {
    return (
        <button
            onClick={onClick}
            onMouseDown={(e) => e.stopPropagation()}
            className={`w-full text-left px-4 py-1 text-xs transition-colors ${color}`}
        >
            {children}
        </button>
    );
}

export default LocalCodeManagerSettingsPanel;