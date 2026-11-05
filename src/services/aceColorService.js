// src/services/aceColorService.js

// ============================================================
// 颜色工具：调整 RGB 亮度
// ============================================================
export function adjustBrightness(hex, amount) {
    if (!hex) return hex;
    if (amount === 0) return hex.replace('#', '').toUpperCase();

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

// ============================================================
// 每个 ACE 主题的基准色板
//   色值取自 node_modules/ace-builds/src-noconflict/theme-xxx.css
//   - 外壳：bg / fg / gutterBg / gutterFg / gutterActiveBg / cursor
//   - token：comment / keyword / string / number / constant /
//            function / type / variable / operator / tag /
//            attribute / regexp
// ============================================================
const ACE_THEME_BASE = {
    // ============================================================
    // 深色
    // ============================================================
    monokai: {
        bg: '#272822', fg: '#F8F8F2',
        gutterBg: '#272822', gutterFg: '#75715E', gutterActiveBg: '#1e1e1e', cursor: '#F8F8F2',
        comment: '#75715E', keyword: '#F92672', string: '#E6DB74',
        number: '#AE81FF', constant: '#AE81FF', function: '#A6E22E', type: '#66D9EF',
        variable: '#F8F8F2', operator: '#F92672', tag: '#F92672',
        attribute: '#A6E22E', regexp: '#E6DB74',
    },
    dracula: {
        bg: '#282a36', fg: '#f8f8f2',
        gutterBg: '#282a36', gutterFg: '#6272a4', gutterActiveBg: '#1e1f29', cursor: '#f8f8f2',
        comment: '#6272a4', keyword: '#ff79c6', string: '#f1fa8c',
        number: '#bd93f9', constant: '#bd93f9', function: '#50fa7b', type: '#8be9fd',
        variable: '#f8f8f2', operator: '#ff79c6', tag: '#ff79c6',
        attribute: '#50fa7b', regexp: '#ff5555',
    },
    one_dark: {
        bg: '#282c34', fg: '#abb2bf',
        gutterBg: '#282c34', gutterFg: '#5c6370', gutterActiveBg: '#1e2227', cursor: '#abb2bf',
        comment: '#5c6370', keyword: '#c678dd', string: '#98c379',
        number: '#d19a66', constant: '#d19a66', function: '#61afef', type: '#e5c07b',
        variable: '#e06c75', operator: '#56b6c2', tag: '#e06c75',
        attribute: '#d19a66', regexp: '#56b6c2',
    },
    github_dark: {
        bg: '#0d1117', fg: '#c9d1d9',
        gutterBg: '#0d1117', gutterFg: '#484f58', gutterActiveBg: '#161b22', cursor: '#58a6ff',
        comment: '#8b949e', keyword: '#ff7b72', string: '#a5d6ff',
        number: '#79c0ff', constant: '#79c0ff', function: '#d2a8ff', type: '#ffa657',
        variable: '#ffa657', operator: '#ff7b72', tag: '#7ee787',
        attribute: '#79c0ff', regexp: '#a5d6ff',
    },
    nord_dark: {
        bg: '#2e3440', fg: '#d8dee9',
        gutterBg: '#2e3440', gutterFg: '#4c566a', gutterActiveBg: '#3b4252', cursor: '#d8dee9',
        comment: '#616e88', keyword: '#81a1c1', string: '#a3be8c',
        number: '#b48ead', constant: '#b48ead', function: '#88c0d0', type: '#8fbcbb',
        variable: '#d8dee9', operator: '#81a1c1', tag: '#81a1c1',
        attribute: '#8fbcbb', regexp: '#ebcb8b',
    },
    solarized_dark: {
        bg: '#002b36', fg: '#839496',
        gutterBg: '#002b36', gutterFg: '#586e75', gutterActiveBg: '#073642', cursor: '#839496',
        comment: '#586e75', keyword: '#859900', string: '#2aa198',
        number: '#d33682', constant: '#d33682', function: '#268bd2', type: '#b58900',
        variable: '#839496', operator: '#859900', tag: '#268bd2',
        attribute: '#b58900', regexp: '#2aa198',
    },
    gruvbox: {
        bg: '#282828', fg: '#ebdbb2',
        gutterBg: '#282828', gutterFg: '#928374', gutterActiveBg: '#3c3836', cursor: '#ebdbb2',
        comment: '#928374', keyword: '#fb4934', string: '#b8bb26',
        number: '#d3869b', constant: '#d3869b', function: '#fabd2f', type: '#83a598',
        variable: '#ebdbb2', operator: '#fb4934', tag: '#8ec07c',
        attribute: '#fabd2f', regexp: '#b8bb26',
    },
    tomorrow_night: {
        bg: '#1d1f21', fg: '#c5c8c6',
        gutterBg: '#1d1f21', gutterFg: '#969896', gutterActiveBg: '#282a2e', cursor: '#c5c8c6',
        comment: '#969896', keyword: '#b294bb', string: '#b5bd68',
        number: '#de935f', constant: '#de935f', function: '#81a2be', type: '#f0c674',
        variable: '#c5c8c6', operator: '#b294bb', tag: '#81a2be',
        attribute: '#f0c674', regexp: '#b5bd68',
    },
    tomorrow_night_blue: {
        bg: '#002451', fg: '#ffffff',
        gutterBg: '#002451', gutterFg: '#7285b7', gutterActiveBg: '#00346e', cursor: '#ffffff',
        comment: '#7285b7', keyword: '#ebbbff', string: '#d1f1a9',
        number: '#ffc58f', constant: '#ffc58f', function: '#bbdaff', type: '#ffeead',
        variable: '#ffffff', operator: '#ebbbff', tag: '#bbdaff',
        attribute: '#ffeead', regexp: '#d1f1a9',
    },
    tomorrow_night_eighties: {
        bg: '#2d2d2d', fg: '#cccccc',
        gutterBg: '#2d2d2d', gutterFg: '#999999', gutterActiveBg: '#393939', cursor: '#cccccc',
        comment: '#999999', keyword: '#cc99cc', string: '#99cc99',
        number: '#f99157', constant: '#f99157', function: '#6699cc', type: '#ffcc66',
        variable: '#cccccc', operator: '#cc99cc', tag: '#6699cc',
        attribute: '#ffcc66', regexp: '#99cc99',
    },
    vibrant_ink: {
        bg: '#000000', fg: '#ffffff',
        gutterBg: '#000000', gutterFg: '#888888', gutterActiveBg: '#1a1a1a', cursor: '#ffffff',
        comment: '#9933cc', keyword: '#ff6600', string: '#ccff00',
        number: '#ccff00', constant: '#ccff00', function: '#ffcc00', type: '#ffcc00',
        variable: '#ffffff', operator: '#ff6600', tag: '#ff6600',
        attribute: '#ffcc00', regexp: '#ccff00',
    },
    terminal: {
        bg: '#000000', fg: '#00ff00',
        gutterBg: '#000000', gutterFg: '#00aa00', gutterActiveBg: '#003300', cursor: '#00ff00',
        comment: '#00aa00', keyword: '#00ff00', string: '#00ff00',
        number: '#00ff00', constant: '#00ff00', function: '#00ff00', type: '#00ff00',
        variable: '#00ff00', operator: '#00ff00', tag: '#00ff00',
        attribute: '#00ff00', regexp: '#00ff00',
    },

    // ============================================================
    // 浅色
    // ============================================================
    chrome: {
        bg: '#ffffff', fg: '#000000',
        gutterBg: '#ffffff', gutterFg: '#999999', gutterActiveBg: '#f0f0f0', cursor: '#000000',
        comment: '#999999', keyword: '#0000ff', string: '#a31515',
        number: '#098658', constant: '#0070c1', function: '#795e26', type: '#267f99',
        variable: '#001080', operator: '#000000', tag: '#0000ff',
        attribute: '#795e26', regexp: '#811f3f',
    },
    github: {
        bg: '#ffffff', fg: '#24292e',
        gutterBg: '#ffffff', gutterFg: '#6a737d', gutterActiveBg: '#f6f8fa', cursor: '#24292e',
        comment: '#6a737d', keyword: '#d73a49', string: '#032f62',
        number: '#005cc5', constant: '#005cc5', function: '#6f42c1', type: '#e36209',
        variable: '#24292e', operator: '#d73a49', tag: '#22863a',
        attribute: '#6f42c1', regexp: '#032f62',
    },
    tomorrow: {
        bg: '#ffffff', fg: '#4d4d4c',
        gutterBg: '#ffffff', gutterFg: '#8e908c', gutterActiveBg: '#efefef', cursor: '#4d4d4c',
        comment: '#8e908c', keyword: '#8959a8', string: '#718c00',
        number: '#f5871f', constant: '#f5871f', function: '#4271ae', type: '#eab700',
        variable: '#4d4d4c', operator: '#8959a8', tag: '#4271ae',
        attribute: '#eab700', regexp: '#718c00',
    },
    solarized_light: {
        bg: '#fdf6e3', fg: '#657b83',
        gutterBg: '#fdf6e3', gutterFg: '#93a1a1', gutterActiveBg: '#eee8d5', cursor: '#657b83',
        comment: '#93a1a1', keyword: '#859900', string: '#2aa198',
        number: '#d33682', constant: '#d33682', function: '#268bd2', type: '#b58900',
        variable: '#657b83', operator: '#859900', tag: '#268bd2',
        attribute: '#b58900', regexp: '#2aa198',
    },
    textmate: {
        bg: '#ffffff', fg: '#000000',
        gutterBg: '#ffffff', gutterFg: '#aaaaaa', gutterActiveBg: '#f0f0f0', cursor: '#000000',
        comment: '#006400', keyword: '#0000ff', string: '#d10000',
        number: '#0000ff', constant: '#0000ff', function: '#007575', type: '#007575',
        variable: '#000000', operator: '#000000', tag: '#0000ff',
        attribute: '#007575', regexp: '#d10000',
    },
};

function getBase(preset) {
    return ACE_THEME_BASE[preset] || ACE_THEME_BASE.monokai;
}

// ============================================================
// 主函数：算一套 CSS 变量
// ============================================================
export function computeAceColors({
    preset = 'monokai',
    fontBrightness = -10,
    backgroundBrightness = 5,
} = {}) {
    const base = getBase(preset);

    const fontAmt = fontBrightness / 100;
    const bgAmt = backgroundBrightness / 100;

    const processBg = (hex) => '#' + adjustBrightness(hex, bgAmt);
    const processFg = (hex) => '#' + adjustBrightness(hex, fontAmt);

    const cssVars = {
        // ---------- 外壳 ----------
        '--ace-bg': processBg(base.bg),
        '--ace-fg': processFg(base.fg),
        '--ace-gutter-bg': processBg(base.gutterBg),
        '--ace-gutter-fg': processFg(base.gutterFg),
        '--ace-gutter-active-bg': processBg(base.gutterActiveBg),
        '--ace-cursor': processFg(base.cursor),

        // ---------- token ----------
        '--ace-token-comment': processFg(base.comment),
        '--ace-token-keyword': processFg(base.keyword),
        '--ace-token-string': processFg(base.string),
        '--ace-token-number': processFg(base.number),
        '--ace-token-constant': processFg(base.constant),
        '--ace-token-function': processFg(base.function),
        '--ace-token-type': processFg(base.type),
        '--ace-token-variable': processFg(base.variable),
        '--ace-token-operator': processFg(base.operator),
        '--ace-token-tag': processFg(base.tag),
        '--ace-token-attribute': processFg(base.attribute),
        '--ace-token-regexp': processFg(base.regexp),

        // ---------- 静态值 ----------
        '--ace-selection': 'rgba(255, 255, 255, 0.12)',
        '--ace-selection-inactive': 'rgba(255, 255, 255, 0.07)',
        '--ace-active-line': 'rgba(120, 180, 255, 0.18)',
    };

    // 🔥 浅色主题的选中/当前行要用深色
    const isLight = ['chrome', 'github', 'tomorrow', 'solarized_light', 'textmate'].includes(preset);
    if (isLight) {
        cssVars['--ace-selection'] = 'rgba(0, 0, 0, 0.15)';
        cssVars['--ace-selection-inactive'] = 'rgba(0, 0, 0, 0.08)';
        cssVars['--ace-active-line'] = 'rgba(0, 0, 0, 0.06)';
    }

    return {
        bg: cssVars['--ace-bg'],
        cssVars,
    };
}