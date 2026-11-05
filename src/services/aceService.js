// src/services/aceService.js
import ace from 'ace-builds';

// ============================================================
// 🔥 过滤 ACE 的已知无害报错
// ============================================================
if (typeof window !== 'undefined' && !window.__aceNoiseFilterInstalled) {
    window.__aceNoiseFilterInstalled = true;

    const ACE_NOISE_PATTERNS = [
        'screenToDocumentPosition',
        'getScrollTop',
    ];

    const _matchAceNoise = (text) => {
        const s = String(text || '');
        return ACE_NOISE_PATTERNS.some((p) => s.includes(p));
    };

    const _origOnError = window.onerror;
    window.onerror = function (message, source, lineno, colno, error) {
        if (_matchAceNoise(message) || _matchAceNoise(error?.stack)) {
            return true;
        }
        if (typeof _origOnError === 'function') {
            return _origOnError.apply(this, arguments);
        }
        return false;
    };

    window.addEventListener('unhandledrejection', (e) => {
        const reason = e?.reason;
        if (_matchAceNoise(reason?.message) || _matchAceNoise(reason?.stack)) {
            e.preventDefault();
        }
    });

    const _origConsoleError = console.error;
    console.error = function (...args) {
        const joined = args.map((a) => {
            if (a instanceof Error) return a.message + ' ' + (a.stack || '');
            return String(a);
        }).join(' ');
        if (_matchAceNoise(joined)) {
            return;
        }
        _origConsoleError.apply(console, args);
    };
}

// ============================================================
// 🔥 主题
// ============================================================
import 'ace-builds/src-noconflict/theme-monokai';
import 'ace-builds/src-noconflict/theme-dracula';
import 'ace-builds/src-noconflict/theme-one_dark';
import 'ace-builds/src-noconflict/theme-github_dark';
import 'ace-builds/src-noconflict/theme-nord_dark';
import 'ace-builds/src-noconflict/theme-solarized_dark';
import 'ace-builds/src-noconflict/theme-gruvbox';
import 'ace-builds/src-noconflict/theme-tomorrow_night';
import 'ace-builds/src-noconflict/theme-tomorrow_night_blue';
import 'ace-builds/src-noconflict/theme-tomorrow_night_eighties';
import 'ace-builds/src-noconflict/theme-vibrant_ink';
import 'ace-builds/src-noconflict/theme-terminal';
import 'ace-builds/src-noconflict/theme-chrome';
import 'ace-builds/src-noconflict/theme-github';
import 'ace-builds/src-noconflict/theme-tomorrow';
import 'ace-builds/src-noconflict/theme-solarized_light';
import 'ace-builds/src-noconflict/theme-textmate';

// ============================================================
// 🔥 mode
// ============================================================
import 'ace-builds/src-noconflict/mode-plain_text';
import 'ace-builds/src-noconflict/mode-javascript';
import 'ace-builds/src-noconflict/mode-typescript';
import 'ace-builds/src-noconflict/mode-jsx';
import 'ace-builds/src-noconflict/mode-tsx';
import 'ace-builds/src-noconflict/mode-json';
import 'ace-builds/src-noconflict/mode-html';
import 'ace-builds/src-noconflict/mode-css';
import 'ace-builds/src-noconflict/mode-scss';
import 'ace-builds/src-noconflict/mode-less';
import 'ace-builds/src-noconflict/mode-xml';
import 'ace-builds/src-noconflict/mode-yaml';
import 'ace-builds/src-noconflict/mode-ini';
import 'ace-builds/src-noconflict/mode-markdown';
import 'ace-builds/src-noconflict/mode-python';
import 'ace-builds/src-noconflict/mode-java';
import 'ace-builds/src-noconflict/mode-c_cpp';
import 'ace-builds/src-noconflict/mode-csharp';
import 'ace-builds/src-noconflict/mode-golang';
import 'ace-builds/src-noconflict/mode-rust';
import 'ace-builds/src-noconflict/mode-php';
import 'ace-builds/src-noconflict/mode-ruby';
import 'ace-builds/src-noconflict/mode-sh';
import 'ace-builds/src-noconflict/mode-powershell';
import 'ace-builds/src-noconflict/mode-sql';
import 'ace-builds/src-noconflict/mode-r';
import 'ace-builds/src-noconflict/mode-dockerfile';
import 'ace-builds/src-noconflict/mode-text';

// ============================================================
// 🔥 插件
// ============================================================
import 'ace-builds/src-noconflict/ext-searchbox';
import 'ace-builds/src-noconflict/ext-language_tools';
import 'ace-builds/src-noconflict/ext-keybinding_menu';

// ============================================================
// 🔥 worker 路径
// ============================================================
ace.config.set('basePath', '/node_modules/ace-builds/src-noconflict');
ace.config.set('modePath', '/node_modules/ace-builds/src-noconflict');
ace.config.set('themePath', '/node_modules/ace-builds/src-noconflict');
ace.config.set('workerPath', '/node_modules/ace-builds/src-noconflict');

// ============================================================
// 🔥 ACE 内置主题列表
// ============================================================
export const ACE_THEME_LIST = [
    { value: 'monokai',                 label: 'Monokai' },
    { value: 'dracula',                 label: 'Dracula' },
    { value: 'one_dark',                label: 'One Dark' },
    { value: 'github_dark',             label: 'GitHub Dark' },
    { value: 'nord_dark',               label: 'Nord Dark' },
    { value: 'solarized_dark',          label: 'Solarized Dark' },
    { value: 'gruvbox',                 label: 'Gruvbox' },
    { value: 'tomorrow_night',          label: 'Tomorrow Night' },
    { value: 'tomorrow_night_blue',     label: 'Tomorrow Night Blue' },
    { value: 'tomorrow_night_eighties', label: 'Tomorrow Night 80s' },
    { value: 'vibrant_ink',             label: 'Vibrant Ink' },
    { value: 'terminal',                label: 'Terminal' },
    { value: 'chrome',                  label: 'Chrome' },
    { value: 'github',                  label: 'GitHub' },
    { value: 'tomorrow',                label: 'Tomorrow' },
    { value: 'solarized_light',         label: 'Solarized Light' },
    { value: 'textmate',                label: 'TextMate' },
];

export const DEFAULT_ACE_THEME = 'monokai';

const ACE_THEME_SET = new Set(ACE_THEME_LIST.map((t) => t.value));

export function isValidAceTheme(name) {
    return ACE_THEME_SET.has(name);
}

export function aceThemeName(themeName) {
    const name = isValidAceTheme(themeName) ? themeName : DEFAULT_ACE_THEME;
    return `ace/theme/${name}`;
}

// ============================================================
// 🔥 扩展名 → ACE mode 名
// ============================================================
const EXT_TO_ACE_MODE = {
    txt: 'text', text: 'text', log: 'text', out: 'text', err: 'text',
    js: 'javascript', mjs: 'javascript', cjs: 'javascript',
    jsx: 'javascript',
    ts: 'typescript',
    tsx: 'typescript',
    json: 'json',
    xml: 'xml',
    yaml: 'yaml', yml: 'yaml',
    toml: 'ini', ini: 'ini', conf: 'ini', env: 'ini', cfg: 'ini',
    html: 'html', htm: 'html', xhtml: 'html',
    css: 'css', scss: 'scss', sass: 'scss', less: 'less',
    md: 'markdown', markdown: 'markdown', mdx: 'markdown',
    py: 'python', pyw: 'python',
    java: 'java',
    c: 'c_cpp', h: 'c_cpp', cpp: 'c_cpp', hpp: 'c_cpp', cc: 'c_cpp', cxx: 'c_cpp',
    cs: 'csharp',
    go: 'golang',
    rs: 'rust',
    php: 'php', phtml: 'php',
    rb: 'ruby', erb: 'ruby',
    sh: 'sh', bash: 'sh', zsh: 'sh', fish: 'sh',
    ps1: 'powershell', psm1: 'powershell',
    sql: 'sql',
    r: 'r',
    dockerfile: 'dockerfile',
};

const MONACO_LANG_TO_ACE_MODE = {
    plaintext: 'text', markdown: 'markdown',
    javascript: 'javascript', typescript: 'typescript',
    jsx: 'jsx', tsx: 'tsx',
    json: 'json', html: 'html', css: 'css', scss: 'scss', less: 'less',
    xml: 'xml', yaml: 'yaml', ini: 'ini',
    python: 'python', java: 'java',
    c: 'c_cpp', cpp: 'c_cpp', csharp: 'csharp',
    go: 'golang', rust: 'rust',
    php: 'php', ruby: 'ruby',
    shell: 'sh', powershell: 'powershell',
    sql: 'sql', r: 'r', dockerfile: 'dockerfile',
};

// ============================================================
// 🔥 对外 API
// ============================================================
export function extToAceMode(filename) {
    if (!filename) return 'text';
    const lower = String(filename).toLowerCase();
    if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) {
        return 'dockerfile';
    }
    const dot = lower.lastIndexOf('.');
    if (dot < 0) return 'text';
    const ext = lower.slice(dot + 1);
    return EXT_TO_ACE_MODE[ext] || 'text';
}

export function monacoLangToAceMode(monacoLang) {
    return MONACO_LANG_TO_ACE_MODE[monacoLang] || 'text';
}

let initialized = false;
export function initAce() {
    if (initialized) return;
    initialized = true;

    ace.config.set('loadWorkerFromBlob', false);
    ace.config.set('useStrictCSP', false);

    console.log('✅ ACE 初始化完成');
}

export function aceModeName(mode) {
    return `ace/mode/${mode || 'text'}`;
}

// ============================================================
// 🔥 完全展开光标当前所属的「最内层」折叠块（含其内部所有子折叠）
//
//   基于 session.foldWidgets + session.$foldData + session.$foldCache
//   以及 session.$resetRowCache 让行高正确重算
// ============================================================
export function unfoldFullyAtCursor(editor) {
    if (!editor) {
        console.log('🪜 [unfold] no editor');
        return;
    }
    const session = editor.session;
    if (!session) {
        console.log('🪜 [unfold] no session');
        return;
    }

    const pos = editor.getCursorPosition();
    const cursorRow = pos.row;

    const widgets = session.foldWidgets;

    console.log('🪜 [unfold] ===== unfoldFullyAtCursor =====');
    console.log('🪜 [unfold] cursorRow =', cursorRow);
    console.log('🪜 [unfold] foldWidgets 存在 =', Array.isArray(widgets));

    if (!Array.isArray(widgets)) {
        console.log('🪜 [unfold] foldWidgets 不可用，直接返回');
        return;
    }

    // ---------- 1. 找覆盖光标行的最内层 fold start ----------
    let innerStart = -1;

    for (let r = cursorRow; r >= 0; r--) {
        if (widgets[r] !== 'start') continue;

        const rng = session.getFoldWidgetRange?.(r, false, r);
        if (!rng) continue;

        const s = rng.start?.row ?? rng.start;
        const e = rng.end?.row ?? rng.end;
        if (typeof s === 'number' && typeof e === 'number'
            && s <= cursorRow && e >= cursorRow) {
            innerStart = r;
            break;
        }
    }

    console.log('🪜 [unfold] innerStart =', innerStart);

    if (innerStart < 0) {
        console.log('🪜 [unfold] 光标不在任何折叠块内，直接返回');
        return;
    }

    // ---------- 2. 拿最内层块的范围 ----------
    const innerRange = session.getFoldWidgetRange(innerStart, false, innerStart);
    if (!innerRange) {
        console.log('🪜 [unfold] 拿不到 innerRange，直接返回');
        return;
    }

    const innerStartRow = innerRange.start?.row ?? innerRange.start;
    const innerEndRow = innerRange.end?.row ?? innerRange.end;

    console.log('🪜 [unfold] innerRange =', {
        start: innerStartRow,
        end: innerEndRow,
    });

    if (typeof innerStartRow !== 'number' || typeof innerEndRow !== 'number') {
        console.log('🪜 [unfold] innerRange 行号非数字，直接返回');
        return;
    }

    // ---------- 3. 清 foldWidgets ----------
    let cleared = 0;
    for (let r = innerStartRow; r <= innerEndRow; r++) {
        const w = widgets[r];
        if (w === 'start' || w === 'end') {
            widgets[r] = null;
            cleared++;
        }
    }
    console.log('🪜 [unfold] 已清除 foldWidgets 标记数 =', cleared);

    // ---------- 4. 清 session.$foldData ----------
    try {
        if (Array.isArray(session.$foldData)) {
            const before = session.$foldData.length;
            session.$foldData = session.$foldData.filter((fold) => {
                const rng = fold?.range || fold;
                const s = rng?.start?.row ?? rng?.start;
                const e = rng?.end?.row ?? rng?.end;
                if (typeof s !== 'number' || typeof e !== 'number') return true;
                const inside = s >= innerStartRow && e <= innerEndRow;
                return !inside;
            });
            console.log(
                '🪜 [unfold] $foldData 清理:', before, '→',
                session.$foldData.length
            );
        }
    } catch (e) {
        console.warn('🪜 [unfold] $foldData 清理失败:', e.message);
    }

    // ---------- 5. 清 session.$foldCache ----------
    try {
        if (session.$foldCache) {
            if (Array.isArray(session.$foldCache)) {
                for (let r = innerStartRow; r <= innerEndRow; r++) {
                    session.$foldCache[r] = null;
                }
            } else if (typeof session.$foldCache === 'object') {
                for (let r = innerStartRow; r <= innerEndRow; r++) {
                    delete session.$foldCache[r];
                }
            }
            console.log('🪜 [unfold] $foldCache 已清');
        }
    } catch (e) {}

    // ---------- 6. 清 session.$rowLengthCache（让行高重算） ----------
    try {
        if (Array.isArray(session.$rowLengthCache)) {
            for (let r = innerStartRow; r < session.$rowLengthCache.length; r++) {
                session.$rowLengthCache[r] = null;
            }
            console.log('🪜 [unfold] $rowLengthCache 已清（从行', innerStartRow, '起）');
        }
    } catch (e) {}

    // ---------- 7. 调 session.$resetRowCache ----------
    try {
        if (typeof session.$resetRowCache === 'function') {
            session.$resetRowCache(innerStartRow);
            console.log('🪜 [unfold] session.$resetRowCache(', innerStartRow, ') 已调用');
        }
    } catch (e) {
        console.warn('🪜 [unfold] $resetRowCache 失败:', e.message);
    }

    // ---------- 8. 清 renderer 折叠行缓存 ----------
    try {
        const r = editor.renderer;
        if (r) {
            if (typeof r.updateFoldWidgets === 'function') {
                r.updateFoldWidgets();
                console.log('🪜 [unfold] renderer.updateFoldWidgets() 已调用');
            }
            if (r.$gutter && typeof r.$gutter.update === 'function') {
                r.$gutter.update();
                console.log('🪜 [unfold] renderer.$gutter.update() 已调用');
            }
        }
    } catch (e) {
        console.warn('🪜 [unfold] renderer 缓存清理失败:', e.message);
    }

    // ---------- 9. 强制全量重绘 ----------
    try {
        editor.renderer?.updateFull?.(true);
        console.log('🪜 [unfold] renderer.updateFull(true) 已调用');
    } catch (e) {}

    // ---------- 10. resize + 光标可见 ----------
    try {
        editor.resize(true);
        console.log('🪜 [unfold] editor.resize(true) 已调用');
    } catch (e) {}

    try {
        editor.scrollCursorIntoView?.();
    } catch (e) {}

    console.log('🪜 [unfold] ===== 结束 =====');
}

// 🔥 方便调试：挂到 window 上
if (typeof window !== 'undefined') {
    window.__unfoldFullyAtCursor = unfoldFullyAtCursor;
}

export { ace };
export default ace;