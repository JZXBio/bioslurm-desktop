// src/store/aceCodeManager/aceCodeManagerThemeStore.js
import { create } from 'zustand';
import {
    DEFAULT_CM_THEME,
    CM_THEMES,
} from '../../components/MiddlePanel/AceCodeManager/styles/aceCodeManagerThemes';

const LS_KEY = 'bioslurm_acecodemgr_ui_theme';

function loadFromLS() {
    try {
        const saved = localStorage.getItem(LS_KEY);
        if (saved && CM_THEMES[saved]) return saved;
    } catch (_) {}
    return DEFAULT_CM_THEME;
}

function saveToLS(theme) {
    try {
        localStorage.setItem(LS_KEY, theme);
    } catch (_) {}
}

const useAceCodeManagerThemeStore = create((set, get) => ({
    uiTheme: loadFromLS(),

    setUiTheme: (uiTheme) => {
        if (!CM_THEMES[uiTheme]) return;
        set({ uiTheme });
        saveToLS(uiTheme);
    },

    getThemeVars: () => {
        const name = get().uiTheme;
        return CM_THEMES[name] || CM_THEMES[DEFAULT_CM_THEME];
    },
}));

export default useAceCodeManagerThemeStore;