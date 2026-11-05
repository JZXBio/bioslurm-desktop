// src/store/aceCodeManager/aceEditorAppearanceStore.js
import { create } from 'zustand';
import { DEFAULT_ACE_THEME, isValidAceTheme } from '../../services/aceService';

const LS_KEY = 'bioslurm_ace_editor_appearance';
const LS_VERSION = 5;   // 🔥 从 4 升到 5（新增 fontBrightness / backgroundBrightness）

const DEFAULT_STATE = {
    preset: DEFAULT_ACE_THEME,
    fontSize: 14,

    // 🔥 新增：动态调色
    fontBrightness: -5,
    backgroundBrightness: 0,

    // 编辑器操作
    wordWrap: false,
    highlightActiveLine: true,   // 高亮当前行（默认开）
    showInvisibles: true,       // 显示隐藏字符（默认开）
};

function loadFromLS() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
            const p = JSON.parse(raw);

            if (p._v !== LS_VERSION) {
                console.log('🎨 ACE 编辑器外观配置版本过期，重置为默认');
                return { ...DEFAULT_STATE };
            }

            const preset = isValidAceTheme(p.preset)
                ? p.preset
                : DEFAULT_STATE.preset;

            return {
                preset,
                fontSize: typeof p.fontSize === 'number'
                    ? p.fontSize
                    : DEFAULT_STATE.fontSize,

                // 🔥 新增
                fontBrightness: typeof p.fontBrightness === 'number'
                    ? p.fontBrightness
                    : DEFAULT_STATE.fontBrightness,
                backgroundBrightness: typeof p.backgroundBrightness === 'number'
                    ? p.backgroundBrightness
                    : DEFAULT_STATE.backgroundBrightness,

                // 编辑器操作
                wordWrap: typeof p.wordWrap === 'boolean'
                    ? p.wordWrap
                    : DEFAULT_STATE.wordWrap,
                highlightActiveLine: typeof p.highlightActiveLine === 'boolean'
                    ? p.highlightActiveLine
                    : DEFAULT_STATE.highlightActiveLine,
                showInvisibles: typeof p.showInvisibles === 'boolean'
                    ? p.showInvisibles
                    : DEFAULT_STATE.showInvisibles,
            };
        }
    } catch (_) {}
    return { ...DEFAULT_STATE };
}

function saveToLS(state) {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify({
            _v: LS_VERSION,
            preset: state.preset,
            fontSize: state.fontSize,

            // 🔥 新增
            fontBrightness: state.fontBrightness,
            backgroundBrightness: state.backgroundBrightness,

            // 编辑器操作
            wordWrap: state.wordWrap,
            highlightActiveLine: state.highlightActiveLine,
            showInvisibles: state.showInvisibles,
        }));
    } catch (_) {}
}

const useAceEditorAppearanceStore = create((set, get) => ({
    ...loadFromLS(),

    setPreset: (preset) => {
        if (!isValidAceTheme(preset)) {
            console.warn('⚠️ [aceEditorAppearanceStore] 非法主题:', preset);
            return;
        }
        set({ preset });
        saveToLS(get());
    },

    setFontSize: (fontSize) => {
        set({ fontSize });
        saveToLS(get());
    },

    // 🔥 新增两个 setter
    setFontBrightness: (fontBrightness) => {
        set({ fontBrightness });
        saveToLS(get());
    },

    setBackgroundBrightness: (backgroundBrightness) => {
        set({ backgroundBrightness });
        saveToLS(get());
    },

    // 编辑器操作
    setWordWrap: (wordWrap) => {
        set({ wordWrap: !!wordWrap });
        saveToLS(get());
    },

    setHighlightActiveLine: (highlightActiveLine) => {
        set({ highlightActiveLine: !!highlightActiveLine });
        saveToLS(get());
    },

    setShowInvisibles: (showInvisibles) => {
        set({ showInvisibles: !!showInvisibles });
        saveToLS(get());
    },

    reset: () => {
        set({ ...DEFAULT_STATE });
        saveToLS(DEFAULT_STATE);
    },
}));

export default useAceEditorAppearanceStore;