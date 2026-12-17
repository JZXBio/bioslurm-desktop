// Unified TextMate highlighting through Shiki + Monaco.
//
// The existing editor themes are preserved by generating one Shiki theme per
// BIOSLURM preset and letting shikiToMonaco own the editor token theme. This is
// required by Monaco: a manual TokensProvider alone does not apply theme colors.
import { createHighlighterCoreSync } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { shikiToMonaco } from '@shikijs/monaco';

import python from '@shikijs/langs/python';
import javascript from '@shikijs/langs/javascript';
import typescript from '@shikijs/langs/typescript';
import json from '@shikijs/langs/json';
import html from '@shikijs/langs/html';
import css from '@shikijs/langs/css';
import scss from '@shikijs/langs/scss';
import less from '@shikijs/langs/less';
import markdown from '@shikijs/langs/markdown';
import java from '@shikijs/langs/java';
import c from '@shikijs/langs/c';
import cpp from '@shikijs/langs/cpp';
import go from '@shikijs/langs/go';
import rust from '@shikijs/langs/rust';
import php from '@shikijs/langs/php';
import ruby from '@shikijs/langs/ruby';
import shellscript from '@shikijs/langs/shellscript';
import yaml from '@shikijs/langs/yaml';
import xml from '@shikijs/langs/xml';
import sql from '@shikijs/langs/sql';
import ini from '@shikijs/langs/ini';
import r from '@shikijs/langs/r';

const THEME_PREFIX = 'bioslurm-shiki-';
const REFERENCE_PRESET = 'vscode-dark';

export const LANGUAGE_MODULES = {
    python, javascript, typescript, json, html, css, scss, less, markdown,
    java, c, cpp, go, rust, php, ruby, shellscript, yaml, xml, sql, ini, r,
};

function tokenRules(tokens) {
    return [
        { scope: ['comment'], settings: { foreground: `#${tokens.comment}` } },
        { scope: ['string.regexp'], settings: { foreground: `#${tokens.regexp}` } },
        // Highlight escape sequences (\n, \r, \xNN, ...) distinctly from the
        // rest of the string, matching ACE's Python mode.
        { scope: ['constant.character.escape', 'constant.other.escape'], settings: { foreground: `#${tokens.constant}` } },
        { scope: ['string'], settings: { foreground: `#${tokens.string}` } },
        { scope: ['constant.numeric'], settings: { foreground: `#${tokens.number}` } },
        { scope: ['number', 'number.hex'], settings: { foreground: `#${tokens.number}` } },
        { scope: ['constant.language', 'constant.character', 'constant'], settings: { foreground: `#${tokens.constant}` } },
        { scope: ['keyword.operator'], settings: { foreground: `#${tokens.operator}` } },
        { scope: ['keyword.control'], settings: { foreground: `#${tokens.keywordControl}` } },
        { scope: ['keyword', 'storage'], settings: { foreground: `#${tokens.keyword}` } },
        { scope: ['entity.name.function', 'support.function'], settings: { foreground: `#${tokens.function}` } },
        { scope: ['entity.name.class', 'entity.name.type', 'support.type', 'support.class', 'type'], settings: { foreground: `#${tokens.type}` } },
        { scope: ['namespace', 'entity.name.namespace'], settings: { foreground: `#${tokens.type}` } },
        { scope: ['module.subprocess'], settings: { foreground: `#${tokens.constant}` } },
        { scope: ['variable.parameter', 'variable.other', 'variable', 'meta.attribute', 'property'], settings: { foreground: `#${tokens.variable}` } },
        { scope: ['punctuation', 'delimiter'], settings: { foreground: `#${tokens.operator}` } },
        { scope: ['invalid'], settings: { foreground: '#FF6B6B' } },
    ];
}

function buildThemes(presets) {
    return Object.entries(presets).map(([id, preset]) => ({
        name: `${THEME_PREFIX}${id}`,
        type: preset.base === 'vs' ? 'light' : 'dark',
        colors: {
            'editor.background': preset.background,
            'editor.foreground': '#D4D4D4',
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

export function shikiThemeName(preset) {
    return `${THEME_PREFIX}${preset}`;
}

let state = null;

export function installShikiHighlighting(monaco, presets, activePreset = REFERENCE_PRESET) {
    if (state) return state;
    const highlighter = createHighlighterCoreSync({
        themes: buildThemes(presets),
        langs: Object.values(LANGUAGE_MODULES).flat(Infinity),
        engine: createJavaScriptRegexEngine(),
    });
    shikiToMonaco(highlighter, monaco);
    for (const model of monaco.editor.getModels()) {
        const languageId = model.getLanguageId();
        if (!highlighter.getLoadedLanguages().includes(languageId)) continue;
        monaco.editor.setModelLanguage(model, 'plaintext');
        monaco.editor.setModelLanguage(model, languageId);
    }
    state = { highlighter, activePreset };
    setShikiTheme(monaco, presets[activePreset] ? activePreset : REFERENCE_PRESET);
    console.info('[Shiki] ready (sync)', { theme: shikiThemeName(activePreset) });
    return state;
}

export function setShikiTheme(monaco, preset) {
    if (!state) return false;
    const name = presetsHasTheme(preset) ? shikiThemeName(preset) : shikiThemeName(REFERENCE_PRESET);
    try {
        monaco.editor.setTheme(name);
        state.activePreset = preset;
        return true;
    } catch (error) {
        console.warn('Shiki theme switch failed:', error);
        return false;
    }
}

function presetsHasTheme(preset) {
    return !!state?.highlighter?.getLoadedThemes().includes(shikiThemeName(preset));
}

export function isShikiReady() {
    return !!state;
}
