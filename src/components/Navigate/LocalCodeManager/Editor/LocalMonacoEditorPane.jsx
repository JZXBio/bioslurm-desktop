// src/components/Navigate/LocalCodeManager/Editor/LocalMonacoEditorPane.jsx
import { useEffect, useRef, memo, useState, useCallback } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import { monaco, initMonaco, fixMonacoAria, getEditorThemeName, refreshMonacoTheme, applyMonacoTheme } from '../../../../services/monacoService';
import { applyPythonTokenizerOverride } from '../../../../services/pythonLanguage';
import useLocalCodeEditorStore from '../../../../store/localCodeManager/localCodeEditorStore';
import useLocalEditorAppearanceStore from '../../../../store/localCodeManager/localEditorAppearanceStore';
import useLocalCodeManagerToastStore from '../../../../store/localCodeManager/localCodeManagerToastStore';
import useEditorClipboardToast from '../../../../hooks/useEditorClipboardToast';
import { planFoldAwareClipboard } from '../../../../services/monacoFoldClipboard';
import {
    CutIcon,
    CopyIcon,
    PasteIcon,
    SelectAllIcon,
    BlockUnfoldIcon,
} from '../../../icons/ContextMenu';

const MIN_FONT = 8;
const MAX_FONT = 40;

function isModelUsable(model) {
    if (!model) return false;
    try {
        if (typeof model.isDisposed === 'function') {
            return !model.isDisposed();
        }
        model.getLanguageId?.();
        return true;
    } catch (e) {
        return false;
    }
}

function LocalMonacoEditorPane() {
    const containerRef = useRef(null);
    const editorRef = useRef(null);

    const pushToast = useCallback((message, type = 'success') => {
        useLocalCodeManagerToastStore.getState().pushToast(message, type);
    }, []);
    const getSelectedText = useCallback(() => {
        const editor = editorRef.current;
        const sel = editor?.getSelection?.();
        const model = editor?.getModel?.();
        return (sel && model) ? model.getValueInRange(sel) : '';
    }, []);
    const { notifyCopy, notifyCut } = useEditorClipboardToast({ containerRef, getSelectedText, pushToast });

    const activeTabId = useLocalCodeEditorStore((s) => s.activeTabId);
    const tabs = useLocalCodeEditorStore((s) => s.tabs);
    const updateCursor = useLocalCodeEditorStore((s) => s.updateCursor);
    const updateSelectedChars = useLocalCodeEditorStore((s) => s.updateSelectedChars);
    const updateStatusOptions = useLocalCodeEditorStore((s) => s.updateStatusOptions);
    const setEditorInstance = useLocalCodeEditorStore((s) => s.setEditorInstance);

    // ============================================================
    // 折叠块复制 / 剪切、选中字符数
    // ============================================================
    const getFoldClipboardPlan = useCallback((editor, { forceLineSelections = false } = {}) => {
        if (!editor) return null;
        const model = editor.getModel?.();
        if (!model) return null;
        const hiddenAreas = (() => {
            try {
                return editor._getViewModel?.()?.getHiddenAreas?.() || [];
            } catch {
                return [];
            }
        })();
        try {
            return planFoldAwareClipboard({
                selections: editor.getSelections?.() || [],
                hiddenAreas,
                model,
                forceLineSelections,
            });
        } catch (e) {
            console.warn('⚠️ [LocalMonacoEditorPane] 计算折叠块复制范围失败:', e);
            return null;
        }
    }, []);

    const syncSelectedChars = useCallback(() => {
        const editor = editorRef.current;
        const model = editor?.getModel?.();
        if (!editor || !model) {
            updateSelectedChars(0);
            return;
        }
        let total = 0;
        try {
            const selections = editor.getSelections?.() || [];
            for (const sel of selections) {
                if (!sel) continue;
                if (sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn) continue;
                total += model.getValueLengthInRange(sel);
            }
        } catch (e) {
            total = 0;
        }
        updateSelectedChars(total);
    }, [updateSelectedChars]);

    const writeClipboardText = useCallback(async (text) => {
        try {
            if (window.electronAPI?.clipboardWriteText) {
                await window.electronAPI.clipboardWriteText(text);
                return true;
            }
        } catch (e) {
            console.warn('⚠️ [LocalMonacoEditorPane] 写入剪贴板失败:', e);
        }
        try {
            await navigator.clipboard.writeText(text);
            return true;
        } catch {
            return false;
        }
    }, []);

    const isEditorReadOnly = useCallback((editor) => {
        try {
            return !!editor?.getOption?.(monaco.editor.EditorOption.readOnly);
        } catch {
            return false;
        }
    }, []);

    const toMonacoRange = useCallback((range) => new monaco.Range(
        range.startLineNumber,
        range.startColumn,
        range.endLineNumber,
        range.endColumn,
    ), []);

    const applyFoldCutEdit = useCallback((editor, deleteRanges) => {
        if (!editor || !deleteRanges?.length) return false;
        try {
            editor.pushUndoStop();
            editor.executeEdits(
                'fold-cut',
                deleteRanges.map((range) => ({
                    range: toMonacoRange(range),
                    text: '',
                    forceMoveMarkers: true,
                })),
            );
            editor.pushUndoStop();
            return true;
        } catch (e) {
            console.warn('⚠️ [LocalMonacoEditorPane] 剪切折叠块失败:', e);
            return false;
        }
    }, [toMonacoRange]);

    const preset = useLocalEditorAppearanceStore((s) => s.preset);
    const fontBrightness = useLocalEditorAppearanceStore((s) => s.fontBrightness);
    const backgroundBrightness = useLocalEditorAppearanceStore((s) => s.backgroundBrightness);
    const contrast = useLocalEditorAppearanceStore((s) => s.contrast);
    const hueShift = useLocalEditorAppearanceStore((s) => s.hueShift);
    const fontSize = useLocalEditorAppearanceStore((s) => s.fontSize);
    const wordWrap = useLocalEditorAppearanceStore((s) => s.wordWrap);
    const highlightActiveLine = useLocalEditorAppearanceStore((s) => s.highlightActiveLine);
    const showInvisibles = useLocalEditorAppearanceStore((s) => s.showInvisibles);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const isLoading = !!activeTab?.loading;

    // ============================================================
    // 🔥 自定义右键菜单
    // ============================================================
    const [contextMenu, setContextMenu] = useState(null);
    const menuRef = useRef(null);
    const [hasClipboardText, setHasClipboardText] = useState(false);
    const [hasSelection, setHasSelection] = useState(false);
    const [editorReadOnly, setEditorReadOnly] = useState(false);

    useEffect(() => {
        if (!contextMenu) return;

        const handleDown = (e) => {
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            setContextMenu(null);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setContextMenu(null);
        };
        const handleScroll = () => setContextMenu(null);
        const handleResize = () => setContextMenu(null);

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleDown, true);
            document.addEventListener('keydown', handleKey, true);
            window.addEventListener('scroll', handleScroll, true);
            window.addEventListener('resize', handleResize);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleDown, true);
            document.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [contextMenu]);

    const handleContextMenu = useCallback(async (e) => {
        e.preventDefault();
        e.stopPropagation();

        const editor = editorRef.current;
        const sel = editor?.getSelection?.();
        const model = editor?.getModel?.();
        setEditorReadOnly(isEditorReadOnly(editor));
        let copyable = false;
        try {
            const plan = getFoldClipboardPlan(editor, { forceLineSelections: true });
            if (plan && plan.copyText.length > 0) copyable = true;
        } catch {
            copyable = false;
        }
        if (!copyable) {
            const selText = (sel && model) ? model.getValueInRange(sel) : '';
            copyable = !!selText;
        }
        setHasSelection(copyable);

        let has = false;
        try {
            const res = await window.electronAPI?.clipboardHasText?.();
            has = !!res?.hasText;
        } catch (err) {
            has = false;
        }
        setHasClipboardText(has);

        setContextMenu({ x: e.clientX, y: e.clientY });
    }, [getFoldClipboardPlan, isEditorReadOnly]);

    const handleCopy = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor) return;

        const model = editor.getModel();
        let text;
        const plan = getFoldClipboardPlan(editor, { forceLineSelections: true });
        if (plan) {
            text = plan.copyText;
        } else {
            const sel = editor.getSelection();
            text = (sel && model) ? model.getValueInRange(sel) : '';
        }

        if (text) {
            const ok = await writeClipboardText(text);
            if (ok) {
                notifyCopy();
            }
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, [getFoldClipboardPlan, notifyCopy, writeClipboardText]);

    const handleCut = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor) return;
        const model = editor.getModel();
        if (!model) {
            setContextMenu(null);
            return;
        }

        if (isEditorReadOnly(editor)) {
            setContextMenu(null);
            try { editor.focus(); } catch (e) {}
            return;
        }

        let text = '';
        let deleteRanges = [];
        const plan = getFoldClipboardPlan(editor, { forceLineSelections: true });
        if (plan) {
            text = plan.copyText;
            deleteRanges = plan.deleteRanges;
        } else {
            const sel = editor.getSelection();
            if (sel) {
                text = model.getValueInRange(sel);
                deleteRanges = [sel];
            }
        }

        if (text && deleteRanges.length > 0) {
            const ok = await writeClipboardText(text);
            if (ok && applyFoldCutEdit(editor, deleteRanges)) {
                notifyCut();
            }
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, [applyFoldCutEdit, getFoldClipboardPlan, isEditorReadOnly, notifyCut, writeClipboardText]);

    const handlePaste = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor) return;

        try {
            const res = await window.electronAPI?.clipboardReadText?.();
            const text = res?.text || '';
            if (text) {
                const sel = editor.getSelection();
                editor.executeEdits('paste', [{
                    range: sel,
                    text,
                    forceMoveMarkers: true,
                }]);
            }
        } catch (e) {
            console.warn('粘贴失败:', e);
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

    const handleSelectAll = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            const model = editor.getModel();
            if (model) {
                editor.setSelection(model.getFullModelRange());
            }
        } catch (e) {}
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

    // ============================================================
    // 🔥 {i18n.t('codeManagerMisc.unfoldBlock')}（含所有子级）
    // ============================================================
    const handleUnfoldFully = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;

        try {
            editor.getAction('editor.unfoldRecursively')?.run();
        } catch (e) {
            console.warn('⚠️ [LocalMonacoEditorPane] unfoldRecursively 失败:', e.message);
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

    // ============================================================
    // 创建编辑器（只跑一次）
    // ============================================================
    useEffect(() => {
        applyMonacoTheme({
            preset,
            fontBrightness,
            backgroundBrightness,
            contrast,
            hueShift,
        });
    }, [preset, fontBrightness, backgroundBrightness, contrast, hueShift]);

    useEffect(() => {
        initMonaco();
        // Apply local editor appearance before first paint; the settings panel
        // is not mounted until the wrench is clicked.
        {
            const appearance = useLocalEditorAppearanceStore.getState();
            applyMonacoTheme({
                preset: appearance.preset,
                fontBrightness: appearance.fontBrightness,
                backgroundBrightness: appearance.backgroundBrightness,
                contrast: appearance.contrast,
                hueShift: appearance.hueShift,
            });
        }
        if (!containerRef.current) return;

        const editor = monaco.editor.create(containerRef.current, {
            theme: getEditorThemeName(),
            automaticLayout: false,
            fontSize,
            fontFamily: 'Consolas, "Courier New", monospace',
            minimap: { enabled: true },
            scrollBeyondLastLine: false,

            // 🔥 关闭 Monaco 自带右键菜单
            contextmenu: false,

            wordWrap: wordWrap ? 'on' : 'off',
            renderWhitespace: showInvisibles ? 'all' : 'none',
            renderLineHighlight: highlightActiveLine ? 'line' : 'none',

            tabSize: 4,
            insertSpaces: true,
            smoothScrolling: true,
            cursorBlinking: 'smooth',
            'semanticHighlighting.enabled': true,
            scrollbar: {
                verticalScrollbarSize: 10,
                horizontalScrollbarSize: 10,
                useShadows: false,
            },
        });
        editorRef.current = editor;
        setEditorInstance(editor);
        setTimeout(() => refreshMonacoTheme(), 0);
        setTimeout(() => refreshMonacoTheme(), 150);
        const ariaObserver = fixMonacoAria(containerRef.current);

        // 折叠箭头样式改由 index.css 的 .bioslurm-monaco-root 作用域 CSS 控制，
        // 这里不再用 MutationObserver 监听整个控件树并逐项写 inline style。

        editor.addCommand(
            monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS,
            () => {
                const { activeTabId, saveTab } = useLocalCodeEditorStore.getState();
                if (activeTabId) saveTab(activeTabId);
            }
        );

        editor.addCommand(
            monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS,
            () => {
                useLocalCodeEditorStore.getState().saveAll();
            }
        );

        const cursorSub = editor.onDidChangeCursorPosition((e) => {
            updateCursor(e.position.lineNumber, e.position.column);
        });
        const selectionSub = editor.onDidChangeCursorSelection(() => {
            syncSelectedChars();
        });
        const contentSub = editor.onDidChangeModelContent(() => {
            syncSelectedChars();
        });
        syncSelectedChars();
        const optSub = editor.onDidChangeConfiguration(() => {
            const model = editor.getModel();
            if (model) {
                const opts = model.getOptions();
                updateStatusOptions({
                    tabSize: opts.tabSize,
                    insertSpaces: !!opts.insertSpaces,
                });
            }
        });

        let rafId = null;
        const ro = new ResizeObserver(() => {
            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                rafId = null;
                if (!editorRef.current) return;
                try { editorRef.current.layout(); } catch (e) {}
            });
        });
        ro.observe(containerRef.current);

        // ============================================================
        // 🔥 Ctrl/⌘ + 滚轮 调整字号
        // ============================================================
        const handleWheelCapture = (e) => {
            if (!e.ctrlKey && !e.metaKey) return;

            const container = containerRef.current;
            if (!container) return;

            const target = e.target;
            if (!(target instanceof Node) || !container.contains(target)) return;

            e.preventDefault();
            e.stopPropagation();

            if (e.__bioslurmFontHandled) return;
            e.__bioslurmFontHandled = true;

            const { fontSize: cur, setFontSize } = useLocalEditorAppearanceStore.getState();
            const delta = e.deltaY > 0 ? -1 : 1;
            const next = Math.min(MAX_FONT, Math.max(MIN_FONT, cur + delta));

            if (next !== cur) {
                setFontSize(next);
            }
        };

        window.addEventListener('wheel', handleWheelCapture, {
            capture: true,
            passive: false,
        });

        return () => {
            ro.disconnect();
            if (rafId) cancelAnimationFrame(rafId);

            window.removeEventListener('wheel', handleWheelCapture, {
                capture: true,
            });

            if (ariaObserver) ariaObserver.disconnect();

            cursorSub.dispose();
            selectionSub.dispose();
            contentSub.dispose();
            optSub.dispose();

            if (editorRef.current === editor) {
                setEditorInstance(null);
            }

            editor.dispose();
            editorRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try { editor.updateOptions({ fontSize }); } catch (e) {}
    }, [fontSize]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.updateOptions({ wordWrap: wordWrap ? 'on' : 'off' });
            editor.layout();
        } catch (e) {}
    }, [wordWrap]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.updateOptions({
                renderLineHighlight: highlightActiveLine ? 'line' : 'none',
            });
        } catch (e) {}
    }, [highlightActiveLine]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.updateOptions({
                renderWhitespace: showInvisibles ? 'all' : 'none',
            });
        } catch (e) {}
    }, [showInvisibles]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;

        try {
            if (typeof editor.getModel !== 'function') return;
        } catch (e) {
            return;
        }

        const nextModel = activeTab?.model || null;

        let currentModel = null;
        try {
            currentModel = editor.getModel();
        } catch (e) {
            return;
        }

        if (currentModel !== nextModel) {
            if (nextModel && !isModelUsable(nextModel)) {
                console.warn('⚠️ [LocalPane] nextModel 已 dispose，跳过 setModel');
                return;
            }

            try {
                editor.setModel(nextModel);
                // 切换模型后选区会重置；重新统计选中字符数。
                setTimeout(() => {
                    if (editorRef.current === editor) syncSelectedChars();
                }, 0);
                if (nextModel.getLanguageId?.() === 'python') {
                    const applyPy = () => { try { applyPythonTokenizerOverride(monaco); } catch (_) {} };
                    setTimeout(applyPy, 0);
                    setTimeout(applyPy, 300);
                    setTimeout(applyPy, 1200);
                }
                // Re-apply theme after the deferred model is attached.
                setTimeout(() => refreshMonacoTheme(), 0);
                setTimeout(() => refreshMonacoTheme(), 120);
            } catch (e) {
                console.warn('⚠️ [LocalPane] setModel 失败:', e.message);
                return;
            }

            try {
                const state = useLocalEditorAppearanceStore.getState();
                editor.updateOptions({
                    wordWrap: state.wordWrap ? 'on' : 'off',
                    renderLineHighlight: state.highlightActiveLine ? 'line' : 'none',
                    renderWhitespace: state.showInvisibles ? 'all' : 'none',
                });
            } catch (e) {}
        }

        if (nextModel && !isLoading) {
            const t = setTimeout(() => {
                try { editor.focus(); } catch (e) {}
            }, 0);
            return () => clearTimeout(t);
        }
    }, [activeTabId, activeTab?.model, isLoading, syncSelectedChars]);

    // ============================================================
    // 🔥 监听工具栏「收起全部 / 展开全部」（本地事件名）
    // ============================================================
    useEffect(() => {
        const handleFoldAll = () => {
            const editor = editorRef.current;
            if (!editor || !editor.getModel?.()) return;
            try {
                const result = editor.getAction('editor.foldAll')?.run();
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (e) {}
        };

        const handleUnfoldAll = () => {
            const editor = editorRef.current;
            if (!editor || !editor.getModel?.()) return;
            try {
                const result = editor.getAction('editor.unfoldAll')?.run();
                if (result && typeof result.catch === 'function') result.catch(() => {});
            } catch (e) {}
        };

        window.addEventListener('bioslurm-localcodemgr-fold-all', handleFoldAll);
        window.addEventListener('bioslurm-localcodemgr-unfold-all', handleUnfoldAll);

        return () => {
            window.removeEventListener('bioslurm-localcodemgr-fold-all', handleFoldAll);
            window.removeEventListener('bioslurm-localcodemgr-unfold-all', handleUnfoldAll);
        };
    }, []);

    // ============================================================
    // 折叠块复制 / 剪切：本地事件监听与远程一致
    // ============================================================
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return undefined;

        const handleKeyDown = (e) => {
            if (e.altKey || e.shiftKey) return;
            if (!(e.ctrlKey || e.metaKey)) return;
            const key = String(e.key || '').toLowerCase();
            if (key !== 'c' && key !== 'x') return;

            const editor = editorRef.current;
            if (!editor || typeof editor.hasTextFocus !== 'function' || !editor.hasTextFocus()) return;

            const plan = getFoldClipboardPlan(editor);
            if (!plan || !plan.expanded) return;

            if (key === 'x' && isEditorReadOnly(editor)) return;

            e.preventDefault();
            e.stopImmediatePropagation();

            if (key === 'c') {
                writeClipboardText(plan.copyText).then((ok) => {
                    if (ok) notifyCopy();
                });
            } else {
                writeClipboardText(plan.copyText).then((ok) => {
                    if (!ok) return;
                    if (applyFoldCutEdit(editor, plan.deleteRanges)) {
                        notifyCut();
                    }
                });
            }
        };

        el.addEventListener('keydown', handleKeyDown, true);
        return () => el.removeEventListener('keydown', handleKeyDown, true);
    }, [applyFoldCutEdit, getFoldClipboardPlan, isEditorReadOnly, notifyCopy, notifyCut, writeClipboardText]);

    return (
        <div
            className="relative flex-1 min-h-0 w-full transition-colors"
            style={{ background: 'var(--cm-tab-bg-active)' }}
            onContextMenu={handleContextMenu}
        >
            <div ref={containerRef} className="absolute inset-0 bioslurm-monaco-root" />

            {isLoading && (
                <div
                    className="absolute inset-0 flex items-center justify-center z-10 select-none transition-colors"
                    style={{ background: 'var(--cm-tab-bg-active)' }}
                >
                    <div className="flex flex-col items-center gap-3">
                        <svg className="animate-spin h-6 w-6 text-blue-400" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                        </svg>
                        <span className="text-sm text-gray-400">{i18n.t('codeManagerMisc.loadingFile')}</span>
                    </div>
                </div>
            )}

            {/* 🔥 自定义右键菜单 */}
            {contextMenu && createPortal(
                <div
                    ref={menuRef}
                    data-portal="true"
                    className="fixed z-[999999] bg-[#2d2d30] border border-[#3d3d3d]
                               rounded shadow-2xl py-0 select-none"
                    style={{
                        left: Math.min(contextMenu.x, window.innerWidth - 190),
                        top: Math.min(contextMenu.y, window.innerHeight - 150),
                        minWidth: '180px',
                        boxShadow: '0 0 40px rgba(0,0,0,0.45)',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <ContextItem
                        Icon={CopyIcon}
                        onClick={handleCopy}
                        disabled={!hasSelection}
                        hint={hasSelection ? '' : i18n.t('codeManagerMisc.noSelection')}
                    >
                        {i18n.t('finalUi.copy')}
                    </ContextItem>
                    <ContextItem
                        Icon={CutIcon}
                        onClick={handleCut}
                        disabled={!hasSelection || editorReadOnly}
                        hint={hasSelection ? '' : i18n.t('codeManagerMisc.noSelection')}
                    >
                        {i18n.t('finalUi.cut')}
                    </ContextItem>
                    <ContextItem
                        Icon={PasteIcon}
                        onClick={handlePaste}
                        disabled={!hasClipboardText}
                        hint={hasClipboardText ? '' : i18n.t('codeManagerMisc.clipboardEmpty')}
                    >
                        {i18n.t('finalUi.paste')}
                    </ContextItem>
                    <div className="border-t border-[#3d3d3d] my-0" />
                    <ContextItem Icon={SelectAllIcon} onClick={handleSelectAll}>
                        {i18n.t('finalUi.selectAll')}
                    </ContextItem>
                    <div className="border-t border-[#3d3d3d] my-0" />
                    <ContextItem Icon={BlockUnfoldIcon} onClick={handleUnfoldFully}>
                        {i18n.t('codeManagerMisc.unfoldBlock')}
                    </ContextItem>
                </div>,
                document.body
            )}
        </div>
    );
}

function ContextItem({ Icon, onClick, disabled = false, hint = '', children }) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className={`w-full text-left px-3 py-1.5 text-sm transition-colors
                        flex items-center gap-2 ${
                disabled
                    ? 'text-gray-600 cursor-not-allowed'
                    : 'text-gray-200 hover:bg-[#4a90d9] hover:text-white'
            }`}
        >
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                <Icon className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 min-w-0">
                {children}
                {hint && <span className="ml-1 opacity-70">{hint}</span>}
            </span>
        </button>
    );
}

export default memo(LocalMonacoEditorPane);
