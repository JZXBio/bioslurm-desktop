// src/services/monacoService.js
import * as monaco from 'monaco-editor';
// Register Python eagerly so shikiToMonaco sees it when providers are installed.
import i18n from '../i18n';
import { applyPythonTokenizerOverride } from './pythonLanguage.js';
import { registerPythonFoldingProvider } from './pythonFoldingProvider.js';
import {
    installShikiHighlighting,
    setShikiTheme,
    isShikiReady,
    shikiThemeName,
} from './shikiService.js';

let initialized = false;
let currentThemeOptions = null;
let shikiStarting = false;

// ============================================================
// 主题预设：10 深色 + 5 浅色 + 1 宝塔 monokai
// ============================================================
const THEME_PRESETS = {
    // ============================================================
    // 深色主题
    // ============================================================
    'vscode-dark': {
        name: 'VS Code Dark+',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '7BC96F',
            keyword: '6CB6FF',
            keywordControl: 'D8A0F0',
            string: 'FFB86C',
            number: 'C8E6A0',
            function: 'FFE680',
            type: '6FE3C0',
            variable: 'B8E0FF',
            constant: '6FD8FF',
            regexp: 'FF8A8A',
            operator: 'FFFFFF',
        },
    },
    'dracula': {
        name: 'Dracula',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '6272A4',
            keyword: 'FF79C6',
            keywordControl: 'FF79C6',
            string: 'F1FA8C',
            number: 'BD93F9',
            function: '50FA7B',
            type: '8BE9FD',
            variable: 'F8F8F2',
            constant: 'BD93F9',
            regexp: 'FF5555',
            operator: 'FF79C6',
        },
    },
    'one-dark': {
        name: 'One Dark Pro',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '5C6370',
            keyword: 'C678DD',
            keywordControl: 'C678DD',
            string: '98C379',
            number: 'D19A66',
            function: '61AFEF',
            type: 'E5C07B',
            variable: 'E06C75',
            constant: 'D19A66',
            regexp: '56B6C2',
            operator: '56B6C2',
        },
    },
    'monokai': {
        name: 'Monokai',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '75715E',
            keyword: 'F92672',
            keywordControl: 'F92672',
            string: 'E6DB74',
            number: 'AE81FF',
            function: 'A6E22E',
            type: '66D9EF',
            variable: 'F8F8F2',
            constant: 'AE81FF',
            regexp: 'E6DB74',
            operator: 'F92672',
        },
    },
    'github-dark': {
        name: 'GitHub Dark',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '8B949E',
            keyword: 'FF7B72',
            keywordControl: 'FF7B72',
            string: 'A5D6FF',
            number: '79C0FF',
            function: 'D2A8FF',
            type: 'FFA657',
            variable: 'FFA657',
            constant: '79C0FF',
            regexp: 'A5D6FF',
            operator: 'FF7B72',
        },
    },
    'night-owl': {
        name: 'Night Owl',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '637777',
            keyword: 'C792EA',
            keywordControl: 'C792EA',
            string: 'ECC48D',
            number: 'F78C6C',
            function: '82AAFF',
            type: 'FFCB8B',
            variable: 'D6DEEB',
            constant: 'F78C6C',
            regexp: 'ECC48D',
            operator: '7FDBCA',
        },
    },
    'palenight': {
        name: 'Palenight',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '676E95',
            keyword: 'C792EA',
            keywordControl: 'C792EA',
            string: 'C3E88D',
            number: 'F78C6C',
            function: '82AAFF',
            type: 'FFCB6B',
            variable: 'EEFFFF',
            constant: 'F78C6C',
            regexp: 'C3E88D',
            operator: '89DDFF',
        },
    },
    'nord': {
        name: 'Nord',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '616E88',
            keyword: '81A1C1',
            keywordControl: 'B48EAD',
            string: 'A3BE8C',
            number: 'B48EAD',
            function: '88C0D0',
            type: '8FBCBB',
            variable: 'D8DEE9',
            constant: 'B48EAD',
            regexp: 'EBCB8B',
            operator: '81A1C1',
        },
    },
    'solarized-dark': {
        name: 'Solarized Dark',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '586E75',
            keyword: '859900',
            keywordControl: '859900',
            string: '2AA198',
            number: 'D33682',
            function: '268BD2',
            type: 'B58900',
            variable: '839496',
            constant: 'D33682',
            regexp: '2AA198',
            operator: '859900',
        },
    },
    'gruvbox-dark': {
        name: 'Gruvbox Dark',
        base: 'vs-dark',
        background: '#1e1e1e',
        lineHighlight: '#141414',
        lineNumber: '#6a6a6a',
        lineNumberActive: '#ffffff',
        tokens: {
            comment: '928374',
            keyword: 'FB4934',
            keywordControl: 'FB4934',
            string: 'B8BB26',
            number: 'D3869B',
            function: 'FABD2F',
            type: '83A598',
            variable: 'EBDBB2',
            constant: 'D3869B',
            regexp: 'B8BB26',
            operator: 'FB4934',
        },
    },

    // ============================================================
    // 浅色主题
    // ============================================================
    'vscode-light': {
        name: 'VS Code Light+',
        base: 'vs',
        background: '#ffffff',
        lineHighlight: '#f5f5f5',
        lineNumber: '#237893',
        lineNumberActive: '#0b216f',
        tokens: {
            comment: '008000',
            keyword: '0000FF',
            keywordControl: 'AF00DB',
            string: 'A31515',
            number: '098658',
            function: '795E26',
            type: '267F99',
            variable: '001080',
            constant: '0070C1',
            regexp: '811F3F',
            operator: '000000',
        },
    },
    'github-light': {
        name: 'GitHub Light',
        base: 'vs',
        background: '#ffffff',
        lineHighlight: '#f6f8fa',
        lineNumber: '#8c959f',
        lineNumberActive: '#24292f',
        tokens: {
            comment: '6E7781',
            keyword: 'CF222E',
            keywordControl: 'CF222E',
            string: '0A3069',
            number: '0550AE',
            function: '8250DF',
            type: '953800',
            variable: '24292F',
            constant: '0550AE',
            regexp: '0A3069',
            operator: 'CF222E',
        },
    },
    'one-light': {
        name: 'One Light',
        base: 'vs',
        background: '#fafafa',
        lineHighlight: '#f0f0f0',
        lineNumber: '#9d9d9f',
        lineNumberActive: '#383a42',
        tokens: {
            comment: 'A0A1A7',
            keyword: 'A626A4',
            keywordControl: 'A626A4',
            string: '50A14F',
            number: '986801',
            function: '4078F2',
            type: 'C18401',
            variable: 'E45649',
            constant: '986801',
            regexp: '50A14F',
            operator: '0184BC',
        },
    },
    'solarized-light': {
        name: 'Solarized Light',
        base: 'vs',
        background: '#fdf6e3',
        lineHighlight: '#f5efdc',
        lineNumber: '#93a1a1',
        lineNumberActive: '#586e75',
        tokens: {
            comment: '93A1A1',
            keyword: '859900',
            keywordControl: '859900',
            string: '2AA198',
            number: 'D33682',
            function: '268BD2',
            type: 'B58900',
            variable: '657B83',
            constant: 'D33682',
            regexp: '2AA198',
            operator: '859900',
        },
    },
    'catppuccin-latte': {
        name: 'Catppuccin Latte',
        base: 'vs',
        background: '#eff1f5',
        lineHighlight: '#e6e9ef',
        lineNumber: '#9ca0b0',
        lineNumberActive: '#4c4f69',
        tokens: {
            comment: '8C8FA1',
            keyword: '8839EF',
            keywordControl: '8839EF',
            string: '40A02B',
            number: 'FE640B',
            function: '1E66F5',
            type: 'DF8E1D',
            variable: 'E64553',
            constant: 'FE640B',
            regexp: '40A02B',
            operator: '04A5E5',
        },
    },
};

// ============================================================
// 颜色工具
// ============================================================
function adjustBrightness(hex, amount) {
    if (!hex) return hex;
    const h = hex.replace('#', '');
    let r = parseInt(h.substring(0, 2), 16);
    let g = parseInt(h.substring(2, 4), 16);
    let b = parseInt(h.substring(4, 6), 16);

    const adjust = (c) => {
        if (amount >= 0) {
            return Math.round(c + (255 - c) * amount);
        }
        return Math.round(c * (1 + amount));
    };

    r = Math.max(0, Math.min(255, adjust(r)));
    g = Math.max(0, Math.min(255, adjust(g)));
    b = Math.max(0, Math.min(255, adjust(b)));

    return (
        r.toString(16).padStart(2, '0') +
        g.toString(16).padStart(2, '0') +
        b.toString(16).padStart(2, '0')
    ).toUpperCase();
}

function adjustContrast(hex, amount) {
    if (!hex || amount === 0) return hex;
    const h = hex.replace('#', '');
    let r = parseInt(h.substring(0, 2), 16);
    let g = parseInt(h.substring(2, 4), 16);
    let b = parseInt(h.substring(4, 6), 16);

    const factor = 1 + amount;
    const apply = (c) => Math.max(0, Math.min(255, Math.round(128 + (c - 128) * factor)));

    r = apply(r);
    g = apply(g);
    b = apply(b);

    return (
        r.toString(16).padStart(2, '0') +
        g.toString(16).padStart(2, '0') +
        b.toString(16).padStart(2, '0')
    ).toUpperCase();
}

function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;

    if (max === min) {
        h = s = 0;
    } else {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        switch (max) {
            case r: h = ((g - b) / d + (g < b ? 6 : 0)) / 6; break;
            case g: h = ((b - r) / d + 2) / 6; break;
            case b: h = ((r - g) / d + 4) / 6; break;
        }
    }
    return [h * 360, s * 100, l * 100];
}

function hslToRgb(h, s, l) {
    h /= 360; s /= 100; l /= 100;
    let r, g, b;

    if (s === 0) {
        r = g = b = l;
    } else {
        const hue2rgb = (p, q, t) => {
            if (t < 0) t += 1;
            if (t > 1) t -= 1;
            if (t < 1 / 6) return p + (q - p) * 6 * t;
            if (t < 1 / 2) return q;
            if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
            return p;
        };
        const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
        const p = 2 * l - q;
        r = hue2rgb(p, q, h + 1 / 3);
        g = hue2rgb(p, q, h);
        b = hue2rgb(p, q, h - 1 / 3);
    }

    return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function adjustHue(hex, shift) {
    if (!hex || shift === 0) return hex;
    const h = hex.replace('#', '');
    const r = parseInt(h.substring(0, 2), 16);
    const g = parseInt(h.substring(2, 4), 16);
    const b = parseInt(h.substring(4, 6), 16);

    let [hh, ss, ll] = rgbToHsl(r, g, b);
    hh = (hh + shift + 360) % 360;
    const [rr, gg, bb] = hslToRgb(hh, ss, ll);

    return (
        rr.toString(16).padStart(2, '0') +
        gg.toString(16).padStart(2, '0') +
        bb.toString(16).padStart(2, '0')
    ).toUpperCase();
}

function hexWithAlpha(hex, alphaPercent) {
    if (alphaPercent >= 100) return hex.replace('#', '');
    const a = Math.round((alphaPercent / 100) * 255);
    const aHex = a.toString(16).padStart(2, '0').toUpperCase();
    return hex.replace('#', '') + aHex;
}

// ============================================================
// 🔥 动态应用 Monaco 主题
// ============================================================
export function applyMonacoTheme(options = {}) {
    const {
        preset = 'vscode-dark',
        fontBrightness = 0,
        backgroundBrightness = 0,
        contrast = 0,
        hueShift = 0,
        backgroundOpacity = 100,
    } = options;
    currentThemeOptions = {
        preset, fontBrightness, backgroundBrightness, contrast, hueShift, backgroundOpacity,
    };
    const p = THEME_PRESETS[preset] || THEME_PRESETS['vscode-dark'];
    const t = p.tokens;
    const base = p.base || 'vs-dark';

    const fontAmt = fontBrightness / 100;
    const bgAmt = backgroundBrightness / 100;
    const contrastAmt = contrast / 100;

    const processColor = (hex, { skipHue = false, skipOpacity = false } = {}) => {
        let c = hex.replace('#', '');
        if (!skipHue && hueShift !== 0) c = adjustHue(c, hueShift);
        if (contrastAmt !== 0) c = adjustContrast(c, contrastAmt);
        c = adjustBrightness(c, bgAmt);
        if (!skipOpacity && backgroundOpacity < 100) {
            c = hexWithAlpha(c, backgroundOpacity);
        }
        return c;
    };

    const bg = processColor(p.background);
    const line = processColor(p.lineHighlight, { skipOpacity: true });
    const ln = adjustBrightness(p.lineNumber.replace('#', ''), fontAmt * 0.6);
    const lnActive = adjustBrightness(p.lineNumberActive.replace('#', ''), fontAmt * 0.4);

    // 单个 token 色值处理（给 rules 和 semanticTokenColors 共用）
    const processToken = (hex) => {
        let c = hex.replace('#', '');
        if (hueShift !== 0) c = adjustHue(c, hueShift);
        if (contrastAmt !== 0) c = adjustContrast(c, contrastAmt);
        c = adjustBrightness(c, fontAmt);
        return c;
    };

    // ============================================================
    // rules（Monarch 词法 token）
    // ============================================================
    const rules = [
        { token: 'comment', foreground: processToken(t.comment) },
        { token: 'comment.doc', foreground: processToken(t.comment) },

        { token: 'keyword', foreground: processToken(t.keyword) },
        { token: 'keyword.control', foreground: processToken(t.keywordControl) },

        { token: 'keyword.operator', foreground: processToken(t.operator) },
        { token: 'operator', foreground: processToken(t.operator) },
        { token: 'punctuation', foreground: processToken(t.operator) },
        { token: 'punctuation.definition', foreground: processToken(t.operator) },

        { token: 'delimiter', foreground: processToken(t.operator) },
        { token: 'delimiter.bracket', foreground: processToken(t.operator) },
        { token: 'delimiter.parenthesis', foreground: processToken(t.operator) },
        { token: 'delimiter.square', foreground: processToken(t.operator) },

        // Escape sequences (\n, \r, \t, \xNN, ...) use the theme's constant
        // color instead of blending into the surrounding string, matching ACE.
        { token: 'constant.character.escape', foreground: processToken(t.constant) },
        { token: 'string', foreground: processToken(t.string) },
        { token: 'string.escape', foreground: processToken(t.string) },

        { token: 'number', foreground: processToken(t.number) },
        { token: 'number.hex', foreground: processToken(t.number) },
        { token: 'constant.numeric', foreground: processToken(t.number) },

        { token: 'constant', foreground: processToken(t.constant) },
        { token: 'constant.language', foreground: processToken(t.constant) },

        { token: 'entity.name.function', foreground: processToken(t.function) },
        { token: 'support.function', foreground: processToken(t.function) },

        { token: 'entity.name.type', foreground: processToken(t.type) },
        { token: 'entity.name.class', foreground: processToken(t.type) },
        { token: 'support.class', foreground: processToken(t.type) },
        { token: 'type', foreground: processToken(t.type) },

        { token: 'variable', foreground: processToken(t.variable) },
        { token: 'identifier', foreground: processToken(t.variable) },
        { token: 'variable.parameter', foreground: processToken(t.variable) },
        { token: 'variable.name', foreground: processToken(t.variable) },
        { token: 'variable.other.property', foreground: processToken(t.variable) },
        { token: 'property', foreground: processToken(t.variable) },

        { token: 'tag', foreground: processToken(t.keyword) },
        { token: 'tag.id', foreground: processToken(t.variable) },
        { token: 'tag.class', foreground: processToken(t.variable) },
        { token: 'attribute.name', foreground: processToken(t.variable) },
        { token: 'attribute.value', foreground: processToken(t.string) },

        { token: 'regexp', foreground: processToken(t.regexp) },
        { token: 'namespace', foreground: processToken(t.type) },
        { token: 'module.subprocess', foreground: processToken(t.constant) },

        { token: 'invalid', foreground: 'FF6B6B' },
        { token: 'invalid.deprecated', foreground: 'FFFFFF', fontStyle: 'strikethrough' },
    ];

    // ============================================================
    // colors（编辑器外壳）
    // ============================================================
    const colors = {
        'editor.background': '#' + bg,
        'editor.foreground': base === 'vs' ? '#24292f' : adjustBrightness('FFFFFF', fontAmt * 0.2),
        'editor.lineHighlightBackground': '#' + line,
        'editor.lineHighlightBorder': '#00000000',
        'editorCursor.foreground': base === 'vs' ? '#24292f' : '#ffffff',
        'editorLineNumber.foreground': '#' + ln,
        'editorLineNumber.activeForeground': '#' + lnActive,
        'editor.selectionBackground': base === 'vs' ? '#b3d4fc' : '#5a5d61',
        'editor.inactiveSelectionBackground': base === 'vs' ? '#d6e4f7' : '#3a3d41',
        'editor.selectionHighlightBackground': base === 'vs' ? '#cfe2f7' : '#3a3d4160',
        'editor.selectionHighlightBorder': base === 'vs' ? '#b3d4fc' : '#3a3d41',
        'editor.findMatchBackground': base === 'vs' ? '#ffe066' : '#515C6A',
        'editor.findMatchHighlightBackground': base === 'vs' ? '#ffe06688' : '#EA5C0055',
        'editorBracketMatch.background': base === 'vs' ? '#dbeafe' : '#0d3a58',
        'editorBracketMatch.border': base === 'vs' ? '#93c5fd' : '#888888',
        'scrollbar.shadow': '#00000000',
        'scrollbarSlider.background': base === 'vs' ? '#00000020' : '#4a4a4a80',
        'scrollbarSlider.hoverBackground': base === 'vs' ? '#00000040' : '#5a5a5aaa',
        'scrollbarSlider.activeBackground': base === 'vs' ? '#00000060' : '#5a5a5acc',
        'minimapSlider.background': base === 'vs' ? '#4a90d920' : '#4a90d940',
        'minimapSlider.hoverBackground': base === 'vs' ? '#4a90d940' : '#4a90d9b3',
        'minimapSlider.activeBackground': base === 'vs' ? '#4a90d960' : '#4a90d9cc',
        'minimap.selectionHighlight': base === 'vs' ? '#4a90d940' : '#4a90d9b3',
    };

    // ============================================================
    // 🔥 semanticTokenColors（语义 token）
    //   由 TS/JS language service 提供，比 Monarch 精确
    // ============================================================
    const semanticTokenColors = {
        // 类型 / 类 / 接口 / 枚举 / 命名空间
        'namespace': processToken(t.type),
        'class': processToken(t.type),
        'interface': processToken(t.type),
        'enum': processToken(t.type),
        'type': processToken(t.type),
        'typeParameter': processToken(t.type),

        // 函数 / 方法 / 宏
        'function': processToken(t.function),
        'method': processToken(t.function),
        'macro': processToken(t.function),
        'decorator': processToken(t.function),

        // 变量 / 参数 / 属性 / 枚举成员
        'variable': processToken(t.variable),
        'parameter': processToken(t.variable),
        'property': processToken(t.variable),
        'enumMember': processToken(t.variable),

        // 关键字 / 修饰符
        'keyword': processToken(t.keyword),
        'modifier': processToken(t.keyword),

        // 字面量
        'string': processToken(t.string),
        'number': processToken(t.number),
        'regexp': processToken(t.regexp),
        'operator': processToken(t.operator),
        'comment': processToken(t.comment),
    };

    const themeName = isShikiReady() ? shikiThemeName(THEME_PRESETS[preset] ? preset : 'vscode-dark') : 'editor-current';
    monaco.editor.defineTheme(themeName, {
        base,
        inherit: true,
        rules,
        colors,
        semanticHighlighting: true,        // 🔥 主题级别也开一次
        semanticTokenColors,
    });

    monaco.editor.setTheme(themeName);
    requestAnimationFrame(refreshMonacoEditors);

    console.log('🎨 Monaco 主题已应用:', {
        preset, fontBrightness, backgroundBrightness,
        contrast, hueShift, backgroundOpacity,
        semanticTokenColors: Object.keys(semanticTokenColors).length,
    });
}

// ============================================================
// 当前编辑器主题名（Shiki 接管后使用生成主题）
// ============================================================
export function getEditorThemeName(preset = currentThemeOptions?.preset || 'vscode-dark') {
    return isShikiReady() ? shikiThemeName(preset) : 'editor-current';
}

// ============================================================
// 刷新已有编辑器（主题异步加载完成后触发重绘）
// ============================================================
function scheduleMonacoRepaint() {
    for (const delay of [0, 120, 500, 1200, 2500]) {
        setTimeout(() => {
            try {
                if (currentThemeOptions) applyMonacoTheme(currentThemeOptions);
            } catch (_) {}
            try { refreshMonacoEditors(); } catch (_) {}
        }, delay);
    }
}

function refreshMonacoEditors() {
    try {
        for (const editor of monaco.editor.getEditors()) {
            try { editor.layout(); } catch (_) {}
            try { editor.render(true); } catch (_) {}
        }
    } catch (_) {}
}

// ============================================================
// 重新应用当前主题（等价于打开设置面板时触发的那次刷新）
// ============================================================
export function refreshMonacoTheme() {
    if (currentThemeOptions) applyMonacoTheme(currentThemeOptions);
    scheduleMonacoRepaint();
}

// ============================================================
// 初始化
// ============================================================
export function initMonaco() {
    let saved = null;
    try {
        const raw = localStorage.getItem('bioslurm_editor_appearance');
        if (raw) saved = JSON.parse(raw);
    } catch (_) {}

    // Re-apply the theme on every call. The first editor can mount before
    // Monaco's standalone theme service has produced token colors; if we only
    // define it once, all tokens stay at the default foreground.
    applyMonacoTheme({
        preset: saved?.preset || 'vscode-dark',
        fontBrightness: (saved?.fontBrightness === -10 && saved?.backgroundBrightness === 5) ? 0 : (saved?.fontBrightness ?? 0),
        backgroundBrightness: (saved?.fontBrightness === -10 && saved?.backgroundBrightness === 5) ? 0 : (saved?.backgroundBrightness ?? 0),
        contrast: saved?.contrast ?? 0,
        hueShift: saved?.hueShift ?? 0,
        backgroundOpacity: saved?.backgroundOpacity ?? 100,
    });

    if (initialized) return;
    initialized = true;
    applyPythonTokenizerOverride(monaco);
    registerPythonFoldingProvider(monaco);
    if (!shikiStarting) {
        shikiStarting = true;
        try {
            // Shiki is initialized synchronously here so the first editor does
            // not briefly render with Monarch/default theme colors.
            installShikiHighlighting(monaco, THEME_PRESETS, currentThemeOptions?.preset || 'vscode-dark');
            if (currentThemeOptions) applyMonacoTheme(currentThemeOptions);
            scheduleMonacoRepaint();
        } catch (error) {
            console.warn('Shiki highlighting unavailable, keeping Monarch fallback:', error);
            if (currentThemeOptions) applyMonacoTheme(currentThemeOptions);
            scheduleMonacoRepaint();
        }
    }

    // Apply the theme once after every Monaco editor is created. This mirrors
    // opening the settings panel and fixes first-open editors that were mounted
    // before Monaco's theme style was ready.
    try {
        const refreshedModels = new WeakSet();
        monaco.editor.onDidCreateModel((model) => {
            const refreshOnce = () => {
                if (refreshedModels.has(model)) return;
                refreshedModels.add(model);
                setTimeout(() => refreshMonacoTheme(), 0);
            };
            model.onDidChangeContent(refreshOnce);
            model.onDidChangeModelLanguage?.(refreshOnce);
            if (model.getValue && model.getValue().length > 0) refreshOnce();
            if (model.getLanguageId && model.getLanguageId() === 'python') {
                const reapplyPython = () => { try { applyPythonTokenizerOverride(monaco); } catch (_) {} };
                setTimeout(reapplyPython, 0);
                setTimeout(reapplyPython, 300);
                setTimeout(reapplyPython, 1200);
            }
        });
    } catch (_) {}

    try {
        monaco.editor.onDidCreateEditor(() => {
            setTimeout(() => refreshMonacoTheme(), 0);
            setTimeout(() => refreshMonacoTheme(), 120);
        });
    } catch (_) {}

    try {
        if (monaco.languages?.typescript?.typescriptDefaults) {
            monaco.languages.typescript.typescriptDefaults.setCompilerOptions({
                target: monaco.languages.typescript.ScriptTarget.ES2020,
                module: monaco.languages.typescript.ModuleKind.ESNext,
                moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
                allowNonTsExtensions: true,
                esModuleInterop: true,
                jsx: monaco.languages.typescript.JsxEmit.React,
                strict: false,
            });
        }
        if (monaco.languages?.json?.jsonDefaults) {
            monaco.languages.json.jsonDefaults.setDiagnosticsOptions({
                validate: true,
                allowComments: true,
            });
        }
    } catch (e) {
        console.warn('⚠️ Monaco 语言配置失败:', e);
    }

    console.log('✅ Monaco 全局初始化完成');
}

// ============================================================
// 导出
// ============================================================
export const THEME_PRESET_LIST = Object.entries(THEME_PRESETS).map(
    ([value, cfg]) => ({ value, label: cfg.name })
);

export function extToLanguage(filename) {
    const lower = (filename || '').toLowerCase();
    if (lower === 'dockerfile') return 'dockerfile';
    const ext = lower.split('.').pop() || '';
    const map = {
        js: 'javascript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript',
        ts: 'typescript', tsx: 'typescript',
        json: 'json',
        html: 'html', htm: 'html',
        css: 'css', scss: 'scss', less: 'less',
        md: 'markdown', markdown: 'markdown',
        py: 'python',
        java: 'java',
        c: 'c', h: 'c',
        cpp: 'cpp', hpp: 'cpp', cc: 'cpp',
        go: 'go',
        rs: 'rust',
        php: 'php',
        rb: 'ruby',
        sh: 'shell', bash: 'shell', zsh: 'shell',
        yaml: 'yaml', yml: 'yaml',
        xml: 'xml',
        sql: 'sql',
        toml: 'ini', ini: 'ini', conf: 'ini',
        r: 'r',
    };
    return map[ext] || 'plaintext';
}

export function makeModelUri(filePath) {
    return monaco.Uri.file(filePath);
}

export { monaco };

// Monaco 的 IME 隐藏 textarea 默认带 aria-hidden，但聚焦时会触发 Chrome 的
// “aria-hidden on focused element” 警告。移除该属性并补上可访问名称。
export function fixMonacoAria(container) {
    if (!container?.querySelectorAll) return null;
    let rafId = null;
    const apply = () => {
        container.querySelectorAll('.ime-text-area, textarea[aria-hidden="true"]').forEach((el) => {
            el.removeAttribute('aria-hidden');
            el.setAttribute('aria-label', i18n.t('miscUi.codeEditorInput'));
        });
    };
    apply();
    // 折叠 / 滚动时 Monaco 会产生大量 DOM 变化；按帧合并处理，避免每个
    // 变更批次都同步遍历一次控件树。
    const schedule = () => {
        if (rafId !== null) return;
        if (typeof requestAnimationFrame !== 'function') {
            apply();
            return;
        }
        rafId = requestAnimationFrame(() => {
            rafId = null;
            apply();
        });
    };
    const observer = new MutationObserver(schedule);
    observer.observe(container, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['aria-hidden'],
    });
    return {
        disconnect() {
            if (rafId !== null) {
                try { cancelAnimationFrame(rafId); } catch (_) {}
                rafId = null;
            }
            observer.disconnect();
        },
    };
}
