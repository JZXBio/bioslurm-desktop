// src/store/localAceCodeManager/localAceCodeManagerThemeStore.js
import { create } from 'zustand';
import {
    DEFAULT_CM_THEME,
    CM_THEMES,
} from '../../components/Navigate/LocalAceCodeManager/styles/localAceCodeManagerThemes';

const LS_KEY = 'bioslurm_localacecodemgr_ui_theme';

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

const useLocalAceCodeManagerThemeStore = create((set, get) => ({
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

export default useLocalAceCodeManagerThemeStore;