// src/components/Navigate/LocalCodeManager/Editor/LocalMonacoEditorPane.jsx
import { useEffect, useRef, memo, useState, useCallback } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import { monaco, initMonaco, fixMonacoAria, getEditorThemeName, refreshMonacoTheme, applyMonacoTheme } from '../../../../services/monacoService';
import { applyPythonTokenizerOverride } from '../../../../services/pythonLanguage';
import useLocalCodeEditorStore from '../../../../store/localCodeManager/localCodeEditorStore';
import useLocalEditorAppearanceStore from '../../../../store/localCodeManager/localEditorAppearanceStore';
import {
    CopyIcon,
    PasteIcon,
    SelectAllIcon,
    BlockUnfoldIcon,
} from '../../../icons/ContextMenu';

const MIN_FONT = 8;
const MAX_FONT = 40;

// 折叠箭头（展开状态）的透明度
const FOLD_ARROW_OPACITY = '0.25';   // 平时
const FOLD_ARROW_HOVER_OPACITY = '1'; // hover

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

    const activeTabId = useLocalCodeEditorStore((s) => s.activeTabId);
    const tabs = useLocalCodeEditorStore((s) => s.tabs);
    const updateCursor = useLocalCodeEditorStore((s) => s.updateCursor);
    const updateStatusOptions = useLocalCodeEditorStore((s) => s.updateStatusOptions);
    const setEditorInstance = useLocalCodeEditorStore((s) => s.setEditorInstance);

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
        const selText = (sel && model) ? model.getValueInRange(sel) : '';
        setHasSelection(!!selText);

        let has = false;
        try {
            const res = await window.electronAPI?.clipboardHasText?.();
            has = !!res?.hasText;
        } catch (err) {
            has = false;
        }
        setHasClipboardText(has);

        setContextMenu({ x: e.clientX, y: e.clientY });
    }, []);

    const handleCopy = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor) return;

        const sel = editor.getSelection();
        const model = editor.getModel();
        const text = (sel && model) ? model.getValueInRange(sel) : '';

        if (text) {
            try {
                await window.electronAPI?.clipboardWriteText?.(text);
            } catch (e) {
                console.warn('复制失败:', e);
            }
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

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

        // ============================================================
        // 🔥 折叠箭头（展开状态）平时隐约可见
        //   直接用 inline style + important 强制覆盖 Monaco 的 opacity: 0
        // ============================================================
        const root = containerRef.current;
        let foldArrowObserver = null;
        let onFoldArrowMouseMove = null;

        if (root) {
            const applyFoldArrowOpacity = () => {
                root.querySelectorAll('.codicon-folding-expanded').forEach((el) => {
                    const parent = el.parentElement;
                    const isHover = parent && parent.matches(':hover');
                    const target = isHover
                        ? FOLD_ARROW_HOVER_OPACITY
                        : FOLD_ARROW_OPACITY;

                    // 🔥 关掉 Monaco 自带的过渡动画（写一次）
                    if (el.style.getPropertyValue('transition') !== 'none') {
                        el.style.setProperty('transition', 'none', 'important');
                    }

                    // 改透明度（瞬时）
                    if (el.style.getPropertyValue('opacity') !== target) {
                        el.style.setProperty('opacity', target, 'important');
                    }
                });
            };

            // 首次
            applyFoldArrowOpacity();

            // DOM 变化（滚动 / 渲染）后重跑
            foldArrowObserver = new MutationObserver(() => {
                applyFoldArrowOpacity();
            });
            foldArrowObserver.observe(root, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['style', 'class'],
            });

            // hover 判断不走 MutationObserver，靠 mousemove 触发
            onFoldArrowMouseMove = () => applyFoldArrowOpacity();
            root.addEventListener('mousemove', onFoldArrowMouseMove);
        }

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
            if (foldArrowObserver) foldArrowObserver.disconnect();
            if (root && onFoldArrowMouseMove) {
                root.removeEventListener('mousemove', onFoldArrowMouseMove);
            }

            cursorSub.dispose();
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
            if (nextModel.getLanguageId?.() === 'python') {
                const applyPy = () => { try { applyPythonTokenizerOverride(monaco); } catch (_) {} };
                setTimeout(applyPy, 0);
                setTimeout(applyPy, 300);
                setTimeout(applyPy, 1200);
            }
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
    }, [activeTabId, activeTab?.model, isLoading]);

    // ============================================================
    // 🔥 监听工具栏「收起全部 / 展开全部」（本地事件名）
    // ============================================================
    useEffect(() => {
        const handleFoldAll = () => {
            const editor = editorRef.current;
            if (!editor) return;
            try { editor.getAction('editor.foldAll')?.run(); } catch (e) {}
        };

        const handleUnfoldAll = () => {
            const editor = editorRef.current;
            if (!editor) return;
            try { editor.getAction('editor.unfoldAll')?.run(); } catch (e) {}
        };

        window.addEventListener('bioslurm-localcodemgr-fold-all', handleFoldAll);
        window.addEventListener('bioslurm-localcodemgr-unfold-all', handleUnfoldAll);

        return () => {
            window.removeEventListener('bioslurm-localcodemgr-fold-all', handleFoldAll);
            window.removeEventListener('bioslurm-localcodemgr-unfold-all', handleUnfoldAll);
        };
    }, []);

    return (
        <div
            className="relative flex-1 min-h-0 w-full transition-colors"
            style={{ background: 'var(--cm-tab-bg-active)' }}
            onContextMenu={handleContextMenu}
        >
            <div ref={containerRef} className="absolute inset-0" />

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