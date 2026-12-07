// Unified TextMate highlighting through Shiki + Monaco.
//
// The existing editor themes are preserved by generating one Shiki theme per
// BIOSLURM preset and letting shikiToMonaco own the editor token theme. This is
// required by Monaco: a manual TokensProvider alone does not apply theme colors.
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { shikiToMonaco } from '@shikijs/monaco';

const THEME_PREFIX = 'bioslurm-shiki-';
const REFERENCE_PRESET = 'vscode-dark';
const CORE_LANGUAGES = new Set([
    'python', 'shellscript', 'javascript', 'typescript', 'json',
    'yaml', 'markdown', 'r',
]);

export const LANGUAGE_LOADERS = {
    python: () => import('@shikijs/langs/python'),
    javascript: () => import('@shikijs/langs/javascript'),
    typescript: () => import('@shikijs/langs/typescript'),
    json: () => import('@shikijs/langs/json'),
    html: () => import('@shikijs/langs/html'),
    css: () => import('@shikijs/langs/css'),
    scss: () => import('@shikijs/langs/scss'),
    less: () => import('@shikijs/langs/less'),
    markdown: () => import('@shikijs/langs/markdown'),
    java: () => import('@shikijs/langs/java'),
    c: () => import('@shikijs/langs/c'),
    cpp: () => import('@shikijs/langs/cpp'),
    go: () => import('@shikijs/langs/go'),
    rust: () => import('@shikijs/langs/rust'),
    php: () => import('@shikijs/langs/php'),
    ruby: () => import('@shikijs/langs/ruby'),
    shellscript: () => import('@shikijs/langs/shellscript'),
    yaml: () => import('@shikijs/langs/yaml'),
    xml: () => import('@shikijs/langs/xml'),
    sql: () => import('@shikijs/langs/sql'),
    ini: () => import('@shikijs/langs/ini'),
    r: () => import('@shikijs/langs/r'),
};

function tokenRules(tokens) {
    return [
        { scope: ['comment'], settings: { foreground: `#${tokens.comment}` } },
        { scope: ['comment punctuation'], settings: { foreground: `#${tokens.comment}` } },
        { scope: ['comment.doc', 'comment.line', 'comment.block'], settings: { foreground: `#${tokens.comment}` } },

        { scope: ['string.regexp'], settings: { foreground: `#${tokens.regexp}` } },
        { scope: ['string'], settings: { foreground: `#${tokens.string}` } },
        { scope: ['string punctuation', 'string.escape'], settings: { foreground: `#${tokens.string}` } },
        { scope: ['string.quoted.docstring', 'string.quoted.docstring.multi'], settings: { foreground: `#${tokens.string}` } },
        { scope: ['constant.character.escape'], settings: { foreground: `#${tokens.string}` } },

        { scope: ['constant.numeric'], settings: { foreground: `#${tokens.number}` } },
        { scope: ['constant.language', 'constant.character', 'constant'], settings: { foreground: `#${tokens.constant}` } },

        { scope: ['keyword.operator'], settings: { foreground: `#${tokens.operator}` } },
        { scope: ['keyword', 'storage'], settings: { foreground: `#${tokens.keyword}` } },
        { scope: ['storage.type'], settings: { foreground: `#${tokens.keyword}` } },
        { scope: ['keyword.control', 'keyword.import'], settings: { foreground: `#${tokens.keyword}` } },

        { scope: ['entity.name.function', 'support.function'], settings: { foreground: `#${tokens.function}` } },
        { scope: ['entity.name.function.decorator', 'meta.decorator', 'decorator'], settings: { foreground: `#${tokens.function}` } },
        { scope: ['entity.name.class', 'entity.name.type', 'support.type', 'support.class', 'type'], settings: { foreground: `#${tokens.type}` } },
        { scope: ['entity.name.namespace', 'entity.name.scope-resolution'], settings: { foreground: `#${tokens.type}` } },

        { scope: ['variable.parameter', 'variable.other', 'variable', 'meta.attribute', 'property'], settings: { foreground: `#${tokens.variable}` } },
        { scope: ['variable.language', 'variable.language.self', 'variable.language.special'], settings: { foreground: `#${tokens.variable}` } },
        { scope: ['support.variable', 'support.constant'], settings: { foreground: `#${tokens.variable}` } },

        { scope: ['punctuation', 'delimiter'], settings: { foreground: `#${tokens.operator}` } },
        { scope: ['invalid', 'invalid.illegal'], settings: { foreground: '#FF6B6B' } },
    ];
}

function buildThemes(presets) {
    return Object.entries(presets).map(([id, preset]) => ({
        name: `${THEME_PREFIX}${id}`,
        type: preset.base === 'vs' ? 'light' : 'dark',
        colors: {
            'editor.background': preset.background,
            'editor.foreground': preset.base === 'vs' ? `#${preset.tokens.variable}` : '#D4D4D4',
            'editor.lineHighlightBackground': preset.lineHighlight,
            'editorLineNumber.foreground': preset.lineNumber,
            'editorLineNumber.activeForeground': preset.lineNumberActive,
            'editorCursor.foreground': preset.base === 'vs' ? '#24292f' : '#ffffff',
            'editor.selectionBackground': preset.base === 'vs' ? '#b3d4fc' : '#5a5d61',
            'editor.inactiveSelectionBackground': preset.base === 'vs' ? '#d6e4f7' : '#3a3d41',
            'editorBracketMatch.background': preset.base === 'vs' ? '#dbeafe' : '#0d3a58',
            'editorBracketMatch.border': preset.base === 'vs' ? '#93c5fd' : '#888888',
        },
        settings: tokenRules(preset.tokens),
    }));
}

// Monaco theme rules use the same scope names as the Shiki provider output.
// Keeping this separate from the raw Shiki theme lets appearance sliders
// (brightness/hue/contrast/opacity) change Monaco colors without changing the
// grammar's reference color map.
function buildMonacoTheme({ base, tokens, foreground, background, lineHighlight, lineNumber, lineNumberActive }) {
    return {
        base: base || 'vs-dark',
        inherit: false,
        colors: {
            'editor.background': `#${background}`,
            'editor.foreground': `#${foreground || (base === 'vs' ? '24292F' : 'D4D4D4')}`,
            'editor.lineHighlightBackground': `#${lineHighlight}`,
            'editor.lineHighlightBorder': '#00000000',
            'editorLineNumber.foreground': `#${lineNumber}`,
            'editorLineNumber.activeForeground': `#${lineNumberActive}`,
            'editorCursor.foreground': base === 'vs' ? '#24292f' : '#ffffff',
            'editor.selectionBackground': base === 'vs' ? '#b3d4fc' : '#5a5d61',
            'editor.inactiveSelectionBackground': base === 'vs' ? '#d6e4f7' : '#3a3d41',
            'editor.selectionHighlightBackground': base === 'vs' ? '#cfe2f7' : '#3a3d4160',
            'editor.findMatchBackground': base === 'vs' ? '#ffe066' : '#515C6A',
            'editor.findMatchHighlightBackground': base === 'vs' ? '#ffe06688' : '#EA5C0055',
            'editor.wordHighlightBackground': base === 'vs' ? '#57575740' : '#57575740',
            'editor.wordHighlightStrongBackground': base === 'vs' ? '#00497240' : '#00497240',

            'editorWhitespace.foreground': base === 'vs' ? '#d3d3d3' : '#3b3b3b',
            'editorIndentGuide.background1': base === 'vs' ? '#d3d3d3' : '#404040',
            'editorIndentGuide.activeBackground1': base === 'vs' ? '#939393' : '#707070',
            'editorRuler.foreground': base === 'vs' ? '#d3d3d3' : '#5a5a5a',
            'editorBracketMatch.background': base === 'vs' ? '#dbeafe' : '#0d3a58',
            'editorBracketMatch.border': base === 'vs' ? '#93c5fd' : '#888888',

            'editorWidget.background': `#${background}`,
            'editorWidget.border': base === 'vs' ? '#c8c8c8' : '#454545',
            'editorWidget.foreground': `#${foreground || (base === 'vs' ? '24292F' : 'D4D4D4')}`,
            'editorSuggestWidget.background': `#${background}`,
            'editorSuggestWidget.border': base === 'vs' ? '#c8c8c8' : '#454545',
            'editorSuggestWidget.selectedBackground': base === 'vs' ? '#e8f0fe' : '#264f78',
            'editorSuggestWidget.highlightForeground': base === 'vs' ? '#0066bf' : '#6cb6ff',
            'editorHoverWidget.background': `#${background}`,
            'editorHoverWidget.border': base === 'vs' ? '#c8c8c8' : '#454545',

            'scrollbarSlider.background': base === 'vs' ? '#00000020' : '#4a4a4a80',
            'scrollbarSlider.hoverBackground': base === 'vs' ? '#00000040' : '#5a5a5aaa',
            'scrollbarSlider.activeBackground': base === 'vs' ? '#00000060' : '#5a5a5acc',
            'minimapSlider.background': base === 'vs' ? '#4a90d920' : '#4a90d940',
            'minimapSlider.hoverBackground': base === 'vs' ? '#4a90d940' : '#4a90d9b3',
            'minimapSlider.activeBackground': base === 'vs' ? '#4a90d960' : '#4a90d9cc',

            'diffEditor.insertedTextBackground': base === 'vs' ? '#34d05830' : '#28a74530',
            'diffEditor.removedTextBackground': base === 'vs' ? '#d73a4930' : '#dc354530',
            'diffEditor.insertedLineBackground': base === 'vs' ? '#34d05810' : '#28a74510',
            'diffEditor.removedLineBackground': base === 'vs' ? '#d73a4910' : '#dc354510',
        },
        rules: [
            { token: 'comment', foreground: tokens.comment },
            { token: 'comment punctuation', foreground: tokens.comment },
            { token: 'comment.doc', foreground: tokens.comment },
            { token: 'comment.line', foreground: tokens.comment },
            { token: 'comment.block', foreground: tokens.comment },

            { token: 'string', foreground: tokens.string },
            { token: 'string punctuation', foreground: tokens.string },
            { token: 'string.escape', foreground: tokens.string },
            { token: 'string.regexp', foreground: tokens.regexp },
            { token: 'string.quoted.docstring', foreground: tokens.string },
            { token: 'constant.character.escape', foreground: tokens.string },

            { token: 'constant.numeric', foreground: tokens.number },
            { token: 'constant.language', foreground: tokens.constant },
            { token: 'constant', foreground: tokens.constant },

            { token: 'keyword.operator', foreground: tokens.operator },
            { token: 'keyword', foreground: tokens.keyword },
            { token: 'keyword.control', foreground: tokens.keyword },
            { token: 'keyword.import', foreground: tokens.keyword },
            { token: 'storage', foreground: tokens.keyword },
            { token: 'storage.type', foreground: tokens.keyword },

            { token: 'entity.name.function', foreground: tokens.function },
            { token: 'entity.name.function.decorator', foreground: tokens.function },
            { token: 'meta.decorator', foreground: tokens.function },
            { token: 'support.function', foreground: tokens.function },
            { token: 'entity.name.class', foreground: tokens.type },
            { token: 'entity.name.type', foreground: tokens.type },
            { token: 'entity.name.namespace', foreground: tokens.type },
            { token: 'support.type', foreground: tokens.type },
            { token: 'support.class', foreground: tokens.type },
            { token: 'type', foreground: tokens.type },

            { token: 'variable', foreground: tokens.variable },
            { token: 'variable.parameter', foreground: tokens.variable },
            { token: 'variable.other.property', foreground: tokens.variable },
            { token: 'variable.language', foreground: tokens.variable },
            { token: 'support.variable', foreground: tokens.variable },
            { token: 'support.constant', foreground: tokens.variable },
            { token: 'meta.attribute', foreground: tokens.variable },
            { token: 'property', foreground: tokens.variable },

            { token: 'punctuation', foreground: tokens.operator },
            { token: 'delimiter', foreground: tokens.operator },
            { token: 'invalid', foreground: 'FF6B6B' },
            { token: 'invalid.illegal', foreground: 'FF6B6B' },
        ],
    };
}

export function shikiThemeName(preset) {
    return `${THEME_PREFIX}${preset}`;
}

let state = null;

async function loadLanguages(highlighter, ids) {
    const entries = ids.map((id) => [id, LANGUAGE_LOADERS[id]]);
    const failed = [];
    await Promise.all(entries.map(async ([id, loader]) => {
        try {
            const module = await loader();
            await highlighter.loadLanguage(module.default || module);
        } catch (error) {
            failed.push(id);
            console.warn(`Shiki grammar skipped: ${id}`, error?.message || error);
        }
    }));
    return failed;
}

function registerWithMonaco(monaco, highlighter) {
    // shikiToMonaco patches editor.create/setTheme. Restore them after every
    // registration so repeated lazy grammar batches do not stack wrappers.
    const originalSetTheme = monaco.editor.setTheme.bind(monaco.editor);
    const originalCreate = monaco.editor.create.bind(monaco.editor);
    shikiToMonaco(highlighter, monaco);
    monaco.editor.setTheme = originalSetTheme;
    monaco.editor.create = originalCreate;
}

function refreshShikiModels(monaco, highlighter) {
    const loaded = highlighter.getLoadedLanguages();
    for (const model of monaco.editor.getModels()) {
        const languageId = model.getLanguageId();
        if (!loaded.includes(languageId)) continue;
        monaco.editor.setModelLanguage(model, 'plaintext');
        monaco.editor.setModelLanguage(model, languageId);
    }
}

function ensureLanguage(monacoLanguageId) {
    if (!state) return Promise.resolve(false);
    const shikiLanguageId = monacoLanguageId === 'shell' ? 'shellscript' : monacoLanguageId;
    if (!LANGUAGE_LOADERS[shikiLanguageId]) return Promise.resolve(false);
    if (state.loadedIds.has(shikiLanguageId)) return Promise.resolve(true);
    if (state.loading.has(shikiLanguageId)) return state.loading.get(shikiLanguageId);
    const promise = (async () => {
        const failed = await loadLanguages(state.highlighter, [shikiLanguageId]);
        state.loading.delete(shikiLanguageId);
        if (failed.length > 0) return false;
        state.loadedIds.add(shikiLanguageId);
        registerWithMonaco(state.monaco, state.highlighter);
        refreshShikiModels(state.monaco, state.highlighter);
        if (state.currentOptions) applyShikiThemeOptions(state.monaco, state.currentOptions);
        return true;
    })().catch((error) => {
        state.loading.delete(shikiLanguageId);
        console.warn('Shiki lazy grammar loading failed:', error);
        return false;
    });
    state.loading.set(shikiLanguageId, promise);
    return promise;
}

export async function installShikiHighlighting(monaco, presets, activePreset = REFERENCE_PRESET) {
    if (state) return state;
    const highlighter = await createHighlighterCore({
        themes: buildThemes(presets),
        langs: [],
        engine: createJavaScriptRegexEngine(),
    });
    const coreIds = Object.keys(LANGUAGE_LOADERS).filter((id) => CORE_LANGUAGES.has(id));
    const failed = await loadLanguages(highlighter, coreIds);
    if (failed.length > 0) {
        console.warn('Shiki grammars unavailable:', failed.join(', '));
    }
    registerWithMonaco(monaco, highlighter);
    state = {
        highlighter,
        failed,
        activePreset,
        presets,
        monaco,
        loadedIds: new Set(coreIds),
        loading: new Map(),
        currentOptions: { preset: presets[activePreset] ? activePreset : REFERENCE_PRESET },
    };
    refreshShikiModels(monaco, highlighter);
    applyShikiThemeOptions(monaco, state.currentOptions);

    // Load grammars only when Monaco actually encounters the language.
    for (const shikiLanguageId of Object.keys(LANGUAGE_LOADERS)) {
        const monacoLanguageId = shikiLanguageId === 'shellscript' ? 'shell' : shikiLanguageId;
        monaco.languages.onLanguage(monacoLanguageId, () => {
            ensureLanguage(monacoLanguageId);
        });
    }
    // Models already open before Shiki finished initializing.
    for (const model of monaco.editor.getModels()) {
        ensureLanguage(model.getLanguageId());
    }
    return state;
}

export function applyShikiThemeOptions(monaco, options) {
    if (!state) return false;
    const preset = options.preset || REFERENCE_PRESET;
    const name = shikiThemeName(preset);
    if (!state.highlighter.getLoadedThemes().includes(name)) return false;
    const presetData = state.presets[preset] || state.presets[REFERENCE_PRESET];
    const base = options.base || presetData.base || 'vs-dark';
    const tokens = options.tokens || presetData.tokens;
    const theme = buildMonacoTheme({
        base,
        tokens,
        foreground: options.foreground || (base === 'vs' ? '24292F' : 'D4D4D4'),
        background: options.background || presetData.background.replace('#', ''),
        lineHighlight: options.lineHighlight || presetData.lineHighlight.replace('#', ''),
        lineNumber: options.lineNumber || presetData.lineNumber.replace('#', ''),
        lineNumberActive: options.lineNumberActive || presetData.lineNumberActive.replace('#', ''),
    });
    // Shiki's patched setTheme updates the provider color map. defineTheme
    // after shikiToMonaco keeps Monaco's appearance options authoritative.
    monaco.editor.defineTheme(name, theme);
    monaco.editor.setTheme(name);
    state.activePreset = preset;
    state.currentOptions = options;
    return true;
}

export function isShikiReady() {
    return !!state;
}
