import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import '../../styles/ace-editor.css';
import { computeAceColors } from '../../services/aceColorService';
import {
    monaco,
    initMonaco,
    extToLanguage,
    fixMonacoAria,
    applyMonacoTheme,
    THEME_PRESET_LIST,
    getEditorThemeName,
    refreshMonacoTheme,
} from '../../services/monacoService';
import {
    ace,
    initAce,
    aceThemeName,
    aceModeName,
    extToAceMode,
    ACE_THEME_LIST,
} from '../../services/aceService';
import useEditorAppearanceStore from '../../store/codeManager/editorAppearanceStore';
import useLocalEditorAppearanceStore from '../../store/localCodeManager/localEditorAppearanceStore';
import useAceEditorAppearanceStore from '../../store/aceCodeManager/aceEditorAppearanceStore';
import useLocalAceEditorAppearanceStore from '../../store/localAceCodeManager/localAceEditorAppearanceStore';

function monacoThemeOptions(appearance) {
    return {
        preset: appearance.preset || 'vscode-dark',
        fontBrightness: appearance.fontBrightness ?? -10,
        backgroundBrightness: appearance.backgroundBrightness ?? 5,
        contrast: appearance.contrast ?? 0,
        hueShift: appearance.hueShift ?? 0,
        backgroundOpacity: appearance.backgroundOpacity ?? 100,
    };
}

function SliderRow({ label, min, max, step = 1, value, suffix = '', onChange }) {
    const pct = max === min ? 0 : ((value - min) / (max - min)) * 100;
    const display = value > 0 && min < 0 ? `+${value}` : String(value);
    return (
        <div>
            <div className="flex items-center justify-between mb-0.5">
                <span className="text-xs text-[#777777]">{label}</span>
                <span className="text-xs text-[#4a90d9] font-medium">{display}{suffix}</span>
            </div>
            <input
                type="range"
                min={min}
                max={max}
                step={step}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
                className="script-editor-slider w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                style={{
                    background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${pct}%, #d0d0d0 ${pct}%, #d0d0d0 100%)`,
                }}
            />
        </div>
    );
}

export default function ScriptCodeEditor({
    engine = 'monaco',
    scope = 'remote',
    scoped = false,
    fileName = 'script.py',
    value = '',
    onChange,
    onComplete,
    onCancel,
}) {
    const { t } = useTranslation();
    const hostRef = useRef(null);
    const editorRef = useRef(null);
    const panelRef = useRef(null);
    const [content, setContent] = useState(value || '');
    const [panel, setPanel] = useState(null);
    const [maximized, setMaximized] = useState(false);

    const remoteMonacoAppearance = useEditorAppearanceStore();
    const localMonacoAppearance = useLocalEditorAppearanceStore();
    const remoteAceAppearance = useAceEditorAppearanceStore();
    const localAceAppearance = useLocalAceEditorAppearanceStore();

    const appearance = engine === 'ace'
        ? (scope === 'local' ? localAceAppearance : remoteAceAppearance)
        : (scope === 'local' ? localMonacoAppearance : remoteMonacoAppearance);

    const appearanceStore = engine === 'ace'
        ? (scope === 'local' ? useLocalAceEditorAppearanceStore : useAceEditorAppearanceStore)
        : (scope === 'local' ? useLocalEditorAppearanceStore : useEditorAppearanceStore);
    const updateAppearance = (method, next) => {
        appearanceStore.getState()[method]?.(next);
    };
    const themeOptions = engine === 'ace' ? ACE_THEME_LIST : THEME_PRESET_LIST;
    const aceColors = useMemo(() => computeAceColors({
        preset: appearance.preset || 'monokai',
        fontBrightness: appearance.fontBrightness ?? -5,
        backgroundBrightness: appearance.backgroundBrightness ?? 0,
    }), [
        appearance.preset,
        appearance.fontBrightness,
        appearance.backgroundBrightness,
    ]);

    useEffect(() => {
        const host = hostRef.current;
        if (!host) return undefined;

        const fontSize = appearance.fontSize || 14;
        const language = extToLanguage(fileName);
        let cleanup = () => {};

        if (engine === 'ace') {
            initAce();
            const editor = ace.edit(host);
            editorRef.current = editor;
            editor.session.setMode(aceModeName(extToAceMode(fileName)));
            editor.setTheme(aceThemeName(appearance.preset || 'monokai'));
            editor.setFontSize(fontSize);
            editor.setValue(value || '', -1);
            editor.setOptions({
                showPrintMargin: false,
                useSoftTabs: true,
                tabSize: 4,
                wrap: !!appearance.wordWrap,
                highlightActiveLine: appearance.highlightActiveLine !== false,
                showInvisibles: appearance.showInvisibles === true,
            });
            editor.session.setUseWrapMode(!!appearance.wordWrap);
            editor.session.setTabSize(4);
            editor.session.setUseSoftTabs(true);
            editor.on('change', () => {
                const next = editor.getValue();
                setContent(next);
                onChange?.(next);
            });
            const resize = () => {
                try { editor.resize(true); } catch { /* ignore */ }
            };
            const observer = new ResizeObserver(resize);
            observer.observe(host);
            requestAnimationFrame(resize);
            cleanup = () => {
                observer.disconnect();
                try { editor.destroy(); } catch { /* ignore */ }
                editorRef.current = null;
            };
        } else {
            initMonaco();
            applyMonacoTheme(monacoThemeOptions(appearance));
            const editor = monaco.editor.create(host, {
                value: value || '',
                language,
                theme: getEditorThemeName(),
                automaticLayout: true,
                minimap: { enabled: false },
                fontSize,
                fontFamily: 'Consolas, "Courier New", monospace',
                scrollBeyondLastLine: false,
                contextmenu: false,
                tabSize: 4,
                insertSpaces: true,
                wordWrap: appearance.wordWrap ? 'on' : 'off',
                renderLineHighlight: appearance.highlightActiveLine === false ? 'none' : 'line',
                renderWhitespace: appearance.showInvisibles ? 'all' : 'selection',
            });
            editorRef.current = editor;
            setTimeout(() => refreshMonacoTheme(), 0);
            setTimeout(() => refreshMonacoTheme(), 150);
            const ariaObserver = fixMonacoAria(host);
            const sub = editor.onDidChangeModelContent(() => {
                const next = editor.getValue();
                setContent(next);
                onChange?.(next);
            });
            cleanup = () => {
                sub.dispose();
                ariaObserver?.disconnect();
                try { editor.dispose(); } catch { /* ignore */ }
                editorRef.current = null;
            };
        }

        return cleanup;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [engine, fileName]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;

        if (engine === 'ace') {
            try {
                editor.setTheme(aceThemeName(appearance.preset || 'monokai'));
                editor.setFontSize(appearance.fontSize || 14);
                editor.session.setUseWrapMode(!!appearance.wordWrap);
                editor.setOptions({
                    wrap: !!appearance.wordWrap,
                    highlightActiveLine: appearance.highlightActiveLine !== false,
                    showInvisibles: appearance.showInvisibles === true,
                });
                editor.renderer.updateFull(true);
                editor.resize(true);
            } catch { /* ignore */ }
            return;
        }

        try {
            applyMonacoTheme(monacoThemeOptions(appearance));
            editor.updateOptions({
                fontSize: appearance.fontSize || 14,
                wordWrap: appearance.wordWrap ? 'on' : 'off',
                renderLineHighlight: appearance.highlightActiveLine === false ? 'none' : 'line',
                renderWhitespace: appearance.showInvisibles ? 'all' : 'selection',
            });
        } catch { /* ignore */ }
    }, [
        engine,
        appearance.preset,
        appearance.fontSize,
        appearance.wordWrap,
        appearance.highlightActiveLine,
        appearance.showInvisibles,
        appearance.fontBrightness,
        appearance.backgroundBrightness,
        appearance.contrast,
        appearance.hueShift,
        appearance.backgroundOpacity,
    ]);

    useEffect(() => {
        const handler = (event) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onCancel?.();
            } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
                event.preventDefault();
                event.stopPropagation();
                onComplete?.(content);
            }
        };
        window.addEventListener('keydown', handler, true);
        return () => window.removeEventListener('keydown', handler, true);
    }, [content, onCancel, onComplete]);

    useEffect(() => {
        if (!panel) return undefined;
        const closeOnOutside = (event) => {
            if (panelRef.current?.contains(event.target)) return;
            if (event.target?.closest?.('[data-script-editor-panel-trigger]')) return;
            setPanel(null);
        };
        document.addEventListener('mousedown', closeOnOutside, true);
        return () => document.removeEventListener('mousedown', closeOnOutside, true);
    }, [panel]);

    const resetAppearance = () => {
        if (engine === 'ace') {
            updateAppearance('setPreset', 'monokai');
            updateAppearance('setFontSize', 14);
            updateAppearance('setFontBrightness', -5);
            updateAppearance('setBackgroundBrightness', 0);
            updateAppearance('setWordWrap', false);
            updateAppearance('setHighlightActiveLine', true);
            updateAppearance('setShowInvisibles', true);
            return;
        }
        updateAppearance('setPreset', 'vscode-dark');
        updateAppearance('setFontSize', 14);
        updateAppearance('setFontBrightness', -10);
        updateAppearance('setBackgroundBrightness', 5);
        updateAppearance('setContrast', 0);
        updateAppearance('setHueShift', 0);
        updateAppearance('setWordWrap', false);
        updateAppearance('setHighlightActiveLine', true);
        updateAppearance('setShowInvisibles', false);
    };

    return (
        <div className={`${scoped ? 'absolute' : 'fixed'} inset-0 z-[2000002] bg-black/45 flex items-center justify-center`}>
            <div className={`relative bg-[#fafafa] shadow-2xl overflow-hidden flex flex-col border border-[#c8c8c8] ${maximized ? 'w-full h-full rounded-none' : (scoped ? 'w-[92%] h-[88%] max-w-[1200px] rounded-lg' : 'w-[86vw] h-[78vh] max-w-[1200px] rounded-lg')}`}>
                <div className="h-9 px-3 flex items-center gap-2 border-b border-[#d0d0d0] bg-[#f0f0f0] flex-shrink-0">
                    <span className="text-[11px] font-semibold text-[#4a90d9]">
                        {engine === 'ace' ? 'ACE' : 'Monaco'}
                    </span>
                    <span className="text-[12px] text-[#555] font-mono truncate">{fileName}</span>
                    <span className="text-[10px] text-[#999]">{t('scriptCodeEditor.chars', { count: content.length })}</span>
                    <span className="flex-1" />
                    <button
                        type="button"
                        onClick={() => setPanel((prev) => (prev === 'shortcuts' ? null : 'shortcuts'))}
                        className={`w-6 h-6 flex items-center justify-center rounded text-[12px] ${panel === 'shortcuts' ? 'bg-[#dbe9f8] text-[#4a90d9]' : 'text-[#666] hover:bg-[#d0d0d0]'}`}
                        data-script-editor-panel-trigger="shortcuts"
                        title={t('scriptCodeEditor.shortcuts')}
                    >⌨</button>
                    <button
                        type="button"
                        onClick={() => setPanel((prev) => (prev === 'settings' ? null : 'settings'))}
                        className={`w-6 h-6 flex items-center justify-center rounded text-[13px] ${panel === 'settings' ? 'bg-[#dbe9f8] text-[#4a90d9]' : 'text-[#666] hover:bg-[#d0d0d0]'}`}
                        data-script-editor-panel-trigger="settings"
                        title={t('scriptCodeEditor.editorSettings')}
                    >⚙</button>
                    <button
                        type="button"
                        onClick={() => setMaximized((prev) => !prev)}
                        className="w-6 h-6 flex items-center justify-center rounded text-[#666] hover:bg-[#d0d0d0]"
                        title={maximized ? t('scriptCodeEditor.restore') : t('scriptCodeEditor.maximize')}
                    >
                        {maximized ? '❐' : '□'}
                    </button>
                    <button
                        type="button"
                        onClick={() => onCancel?.()}
                        className="w-6 h-6 flex items-center justify-center rounded text-[#666] hover:bg-[#d0d0d0]"
                        title={t('scriptCodeEditor.closeEsc')}
                    >
                        ✕
                    </button>
                </div>

                {panel === 'shortcuts' && (
                    <div ref={panelRef} className="absolute right-2 top-9 z-30 w-[310px] rounded-md border border-[#c8c8c8] bg-white shadow-xl p-2">
                        <div className="text-[12px] font-semibold text-[#555] mb-1.5">{t('scriptCodeEditor.shortcuts')}</div>
                        <div className="flex flex-col gap-1">
                            {[
                                [t('scriptCodeEditor.scSave'), 'Ctrl+S / Cmd+S'],
                                [t('scriptCodeEditor.scClose'), 'Esc'],
                                [t('scriptCodeEditor.scFind'), 'Ctrl+F'],
                                [t('scriptCodeEditor.scReplace'), 'Ctrl+H'],
                                [t('scriptCodeEditor.scUndo'), 'Ctrl+Z / Ctrl+Y'],
                                [t('scriptCodeEditor.scComment'), 'Ctrl+/'],
                                [t('scriptCodeEditor.scMoveLine'), 'Alt+↑ / Alt+↓'],
                                [t('scriptCodeEditor.scCopyLine'), 'Shift+Alt+↑ / ↓'],
                            ].map(([label, key]) => (
                                <div key={label} className="flex items-center justify-between text-[12px] text-[#555]">
                                    <span>{label}</span>
                                    <span className="font-mono text-[#4a90d9]">{key}</span>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {panel === 'settings' && (
                    <div ref={panelRef} className="absolute right-2 top-9 z-30 w-[280px] max-h-[calc(78vh-100px)] overflow-y-auto rounded-md border border-[#c8c8c8] bg-white shadow-xl p-3 flex flex-col gap-1.5">
                        <div className="text-[12px] font-semibold text-[#555]">{t('scriptCodeEditor.editorSettings')}</div>
                        <label className="flex items-center justify-between gap-2 text-[12px] text-[#555]">
                            <span className="shrink-0">{t('scriptCodeEditor.theme')}</span>
                            <select
                                value={appearance.preset || ''}
                                onChange={(e) => updateAppearance('setPreset', e.target.value)}
                                className="h-[28px] min-w-0 flex-1 rounded border border-[#d0d0d0] bg-white px-1.5 text-[12px]"
                            >
                                {themeOptions.map((item) => (
                                    <option key={item.value} value={item.value}>{item.label}</option>
                                ))}
                            </select>
                        </label>
                        <SliderRow
                            label={t('scriptCodeEditor.fontSize')}
                            min={8}
                            max={32}
                            value={appearance.fontSize || 14}
                            suffix="px"
                            onChange={(value) => updateAppearance('setFontSize', Math.max(8, Math.min(32, value)))}
                        />
                        {engine === 'monaco' && (
                            <>
                                <SliderRow
                                    label={t('scriptCodeEditor.fontBrightness')}
                                    min={-30}
                                    max={30}
                                    step={5}
                                    value={appearance.fontBrightness ?? -10}
                                    suffix="%"
                                    onChange={(value) => updateAppearance('setFontBrightness', value)}
                                />
                                <SliderRow
                                    label={t('scriptCodeEditor.bgBrightness')}
                                    min={-50}
                                    max={50}
                                    value={appearance.backgroundBrightness ?? 5}
                                    suffix="%"
                                    onChange={(value) => updateAppearance('setBackgroundBrightness', value)}
                                />
                                <SliderRow
                                    label={t('scriptCodeEditor.contrast')}
                                    min={-50}
                                    max={50}
                                    step={5}
                                    value={appearance.contrast ?? 0}
                                    suffix="%"
                                    onChange={(value) => updateAppearance('setContrast', value)}
                                />
                                <SliderRow
                                    label={t('scriptCodeEditor.hueShift')}
                                    min={-180}
                                    max={180}
                                    step={15}
                                    value={appearance.hueShift ?? 0}
                                    suffix="°"
                                    onChange={(value) => updateAppearance('setHueShift', value)}
                                />
                            </>
                        )}
                        {engine === 'ace' && (
                            <>
                                <SliderRow
                                    label={t('scriptCodeEditor.fontBrightness')}
                                    min={-50}
                                    max={50}
                                    value={appearance.fontBrightness ?? -5}
                                    suffix="%"
                                    onChange={(value) => updateAppearance('setFontBrightness', value)}
                                />
                                <SliderRow
                                    label={t('scriptCodeEditor.bgBrightness')}
                                    min={-50}
                                    max={50}
                                    value={appearance.backgroundBrightness ?? 0}
                                    suffix="%"
                                    onChange={(value) => updateAppearance('setBackgroundBrightness', value)}
                                />
                            </>
                        )}
                        <label className="flex items-center gap-1.5 text-[12px] text-[#555]">
                            <input type="checkbox" checked={!!appearance.wordWrap} onChange={(e) => updateAppearance('setWordWrap', e.target.checked)} />
                            {t('scriptCodeEditor.wordWrap')}
                        </label>
                        <label className="flex items-center gap-1.5 text-[12px] text-[#555]">
                            <input type="checkbox" checked={appearance.highlightActiveLine !== false} onChange={(e) => updateAppearance('setHighlightActiveLine', e.target.checked)} />
                            {t('scriptCodeEditor.highlightLine')}
                        </label>
                        <label className="flex items-center gap-1.5 text-[12px] text-[#555]">
                            <input type="checkbox" checked={appearance.showInvisibles === true} onChange={(e) => updateAppearance('setShowInvisibles', e.target.checked)} />
                            {t('scriptCodeEditor.showInvisible')}
                        </label>
                        <button
                            type="button"
                            onClick={resetAppearance}
                            className="mt-1 w-full px-2 py-1 text-xs text-[#555555] bg-[#e8e8e8] hover:bg-[#d8d8d8] rounded transition-colors"
                            title={t('scriptCodeEditor.resetAppearance')}
                        >
                            {t('scriptCodeEditor.backToDefault')}
                        </button>
                    </div>
                )}

                <div
                    className={`flex-1 min-h-0 w-full ${engine === 'ace' ? 'ace-editor-scope' : 'bg-white'}`}
                    style={engine === 'ace'
                        ? { ...aceColors.cssVars, background: 'var(--ace-bg)' }
                        : undefined}
                >
                    <div ref={hostRef} className="w-full h-full" />
                </div>

                <div className="h-10 px-3 flex items-center justify-end gap-2 border-t border-[#d0d0d0] bg-[#f0f0f0] flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => onCancel?.()}
                        className="px-3 py-1 text-[12px] bg-white border border-[#d0d0d0] rounded hover:bg-[#f5f5f5]"
                    >
                        {t('scriptCodeEditor.cancel')}
                    </button>
                    <button
                        type="button"
                        onClick={() => onComplete?.(content)}
                        className="px-3 py-1 text-[12px] text-white bg-[#4a90d9] rounded hover:bg-[#3a7bc8]"
                    >
                        {t('scriptCodeEditor.done')}
                    </button>
                </div>
            </div>
        </div>
    );
}
