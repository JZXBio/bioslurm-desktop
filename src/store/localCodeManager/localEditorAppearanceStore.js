// src/store/localCodeManager/localEditorAppearanceStore.js
import { create } from 'zustand';

const LS_KEY = 'bioslurm_local_editor_appearance';
const LS_VERSION = 2;   // 🔥 从 1 升到 2

const DEFAULT_STATE = {
    preset: 'vscode-dark',
    fontSize: 14,
    fontBrightness: 0,
    backgroundBrightness: 0,
    contrast: 0,
    hueShift: 0,
    backgroundOpacity: 100,

    // 🔥 新增 3 个编辑器操作开关
    wordWrap: false,
    highlightActiveLine: true,
    showInvisibles: false,
};

function loadFromLS() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
            const p = JSON.parse(raw);

            if (p._v !== LS_VERSION) {
                console.log('🎨 本地编辑器外观配置版本过期，重置为默认');
                return { ...DEFAULT_STATE };
            }

            return {
                preset: p.preset || DEFAULT_STATE.preset,
                fontSize: typeof p.fontSize === 'number' ? p.fontSize : DEFAULT_STATE.fontSize,
                fontBrightness: legacyBrightnessDefaults ? 0 : (typeof p.fontBrightness === 'number' ? p.fontBrightness : DEFAULT_STATE.fontBrightness),
                backgroundBrightness: legacyBrightnessDefaults ? 0 : (typeof p.backgroundBrightness === 'number' ? p.backgroundBrightness : DEFAULT_STATE.backgroundBrightness),
                contrast: typeof p.contrast === 'number' ? p.contrast : DEFAULT_STATE.contrast,
                hueShift: typeof p.hueShift === 'number' ? p.hueShift : DEFAULT_STATE.hueShift,
                backgroundOpacity: typeof p.backgroundOpacity === 'number' ? p.backgroundOpacity : DEFAULT_STATE.backgroundOpacity,

                // 🔥 3 个开关
                wordWrap: typeof p.wordWrap === 'boolean' ? p.wordWrap : DEFAULT_STATE.wordWrap,
                highlightActiveLine: typeof p.highlightActiveLine === 'boolean' ? p.highlightActiveLine : DEFAULT_STATE.highlightActiveLine,
                showInvisibles: typeof p.showInvisibles === 'boolean' ? p.showInvisibles : DEFAULT_STATE.showInvisibles,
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
            fontBrightness: state.fontBrightness,
            backgroundBrightness: state.backgroundBrightness,
            contrast: state.contrast,
            hueShift: state.hueShift,
            backgroundOpacity: state.backgroundOpacity,

            // 🔥 3 个开关
            wordWrap: state.wordWrap,
            highlightActiveLine: state.highlightActiveLine,
            showInvisibles: state.showInvisibles,
        }));
    } catch (_) {}
}

const useLocalEditorAppearanceStore = create((set, get) => ({
    ...loadFromLS(),

    setPreset: (preset) => { set({ preset }); saveToLS(get()); },
    setFontSize: (fontSize) => { set({ fontSize }); saveToLS(get()); },
    setFontBrightness: (fontBrightness) => { set({ fontBrightness }); saveToLS(get()); },
    setBackgroundBrightness: (backgroundBrightness) => { set({ backgroundBrightness }); saveToLS(get()); },
    setContrast: (contrast) => { set({ contrast }); saveToLS(get()); },
    setHueShift: (hueShift) => { set({ hueShift }); saveToLS(get()); },
    setBackgroundOpacity: (backgroundOpacity) => { set({ backgroundOpacity }); saveToLS(get()); },

    // 🔥 3 个开关 setter
    setWordWrap: (wordWrap) => { set({ wordWrap: !!wordWrap }); saveToLS(get()); },
    setHighlightActiveLine: (highlightActiveLine) => { set({ highlightActiveLine: !!highlightActiveLine }); saveToLS(get()); },
    setShowInvisibles: (showInvisibles) => { set({ showInvisibles: !!showInvisibles }); saveToLS(get()); },

    reset: () => {
        set({ ...DEFAULT_STATE });
        saveToLS(DEFAULT_STATE);
    },
}));

export default useLocalEditorAppearanceStore;