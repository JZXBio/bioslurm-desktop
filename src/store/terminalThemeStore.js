// src/store/terminalThemeStore.js
import { create } from 'zustand';
import i18n from '../i18n';

const LS_KEY = 'bioslurm_terminal_theme';
const LS_VERSION = 1;

// ============================================================
// 主题预设（每套都包含 16 个 ANSI 色 + 基础色）
// ============================================================
export const TERMINAL_THEME_LIST = [
    { value: 'dark',           get label() { return i18n.t('miscUi.terminalDark'); },        swatches: ['#1e1e1e', '#d4d4d4', '#4a90d9'] },
    { value: 'vscode-light',   get label() { return i18n.t('miscUi.terminalVsCodeLight'); },  swatches: ['#ffffff', '#333333', '#0451a5'] },
    { value: 'solarized-light',label: 'Solarized',   swatches: ['#fdf6e3', '#657b83', '#268bd2'] },
    { value: 'github-light',   get label() { return i18n.t('miscUi.terminalGitHubLight'); },   swatches: ['#ffffff', '#24292f', '#0969da'] },
];

export const TERMINAL_THEMES = {
    // ---------- 深色（你原来的） ----------
    dark: {
        foreground: '#d4d4d4',
        background: '#1e1e1e',
        cursor: '#d4d4d4',
        cursorAccent: '#1e1e1e',
        selectionBackground: '#264f78',
        selectionForeground: '#ffffff',

        black:   '#000000',
        red:     '#cd3131',
        green:   '#0dbc79',
        yellow:  '#e5e510',
        blue:    '#2472c8',
        magenta: '#bc3fbc',
        cyan:    '#11a8cd',
        white:   '#e5e5e5',

        brightBlack:   '#666666',
        brightRed:     '#f14c4c',
        brightGreen:   '#23d18b',
        brightYellow:  '#f5f543',
        brightBlue:    '#3b8eea',
        brightMagenta: '#d670d6',
        brightCyan:    '#29b8db',
        brightWhite:   '#e5e5e5',
    },

    // ---------- VS Code Light+ ----------
    'vscode-light': {
        foreground: '#333333',
        background: '#ffffff',
        cursor: '#000000',
        cursorAccent: '#ffffff',
        selectionBackground: '#add6ff',
        selectionForeground: '#000000',

        black:   '#000000',
        red:     '#cd3131',
        green:   '#00bc00',
        yellow:  '#949800',
        blue:    '#0451a5',
        magenta: '#bc05bc',
        cyan:    '#0598bc',
        white:   '#555555',

        brightBlack:   '#666666',
        brightRed:     '#cd3131',
        brightGreen:   '#14ce14',
        brightYellow:  '#b5ba00',
        brightBlue:    '#0451a5',
        brightMagenta: '#bc05bc',
        brightCyan:    '#0598bc',
        brightWhite:   '#a5a5a5',
    },

    // ---------- Solarized Light ----------
    'solarized-light': {
        foreground: '#657b83',
        background: '#fdf6e3',
        cursor: '#586e75',
        cursorAccent: '#fdf6e3',
        selectionBackground: '#eee8d5',
        selectionForeground: '#586e75',

        black:   '#073642',
        red:     '#dc322f',
        green:   '#859900',
        yellow:  '#b58900',
        blue:    '#268bd2',
        magenta: '#d33682',
        cyan:    '#2aa198',
        white:   '#eee8d5',

        brightBlack:   '#002b36',
        brightRed:     '#cb4b16',
        brightGreen:   '#586e75',
        brightYellow:  '#657b83',
        brightBlue:    '#839496',
        brightMagenta: '#6c71c4',
        brightCyan:    '#93a1a1',
        brightWhite:   '#fdf6e3',
    },

    // ---------- GitHub Light ----------
    'github-light': {
        foreground: '#24292f',
        background: '#ffffff',
        cursor: '#24292f',
        cursorAccent: '#ffffff',
        selectionBackground: '#b4d8fe',
        selectionForeground: '#24292f',

        black:   '#24292f',
        red:     '#cf222e',
        green:   '#116329',
        yellow:  '#4d2d00',
        blue:    '#0969da',
        magenta: '#8250df',
        cyan:    '#1b7c83',
        white:   '#6e7781',

        brightBlack:   '#57606a',
        brightRed:     '#a40e26',
        brightGreen:   '#1a7f37',
        brightYellow:  '#633c01',
        brightBlue:    '#218bff',
        brightMagenta: '#a475f9',
        brightCyan:    '#3192aa',
        brightWhite:   '#8c959f',
    },
};

// 判断某主题是不是"浅色"（用来切换标题栏等外壳颜色）
export function isLightTheme(name) {
    return name !== 'dark';
}

// ============================================================
// 读写 localStorage
// ============================================================
function loadFromLS() {
    try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) {
            const p = JSON.parse(raw);
            if (p._v !== LS_VERSION) {
                return { preset: 'dark', fontSize: 14 };
            }
            const preset = TERMINAL_THEMES[p.preset] ? p.preset : 'dark';
            const fontSize = typeof p.fontSize === 'number' ? p.fontSize : 14;
            return { preset, fontSize };
        }
    } catch (_) {}
    return { preset: 'dark', fontSize: 14 };
}

function saveToLS(state) {
    try {
        localStorage.setItem(LS_KEY, JSON.stringify({
            _v: LS_VERSION,
            preset: state.preset,
            fontSize: state.fontSize,
        }));
    } catch (_) {}
}

// ============================================================
// Store
// ============================================================
const useTerminalThemeStore = create((set, get) => ({
    ...loadFromLS(),

    setPreset: (preset) => {
        if (!TERMINAL_THEMES[preset]) return;
        set({ preset });
        saveToLS(get());
    },

    setFontSize: (fontSize) => {
        set({ fontSize });
        saveToLS(get());
    },

    reset: () => {
        const next = { preset: 'dark', fontSize: 14 };
        set(next);
        saveToLS(next);
    },

    getThemeVars: () => {
        const name = get().preset;
        return TERMINAL_THEMES[name] || TERMINAL_THEMES.dark;
    },
}));

export default useTerminalThemeStore;