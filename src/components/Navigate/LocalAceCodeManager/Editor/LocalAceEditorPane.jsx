// src/components/Navigate/LocalAceCodeManager/Editor/LocalAceEditorPane.jsx
import { useEffect, useRef, memo, useState, useCallback, useMemo } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import {
    ace,
    initAce,
    aceThemeName,
    unfoldFullyAtCursor,
} from '../../../../services/aceService';
import useLocalAceCodeEditorStore from '../../../../store/localAceCodeManager/localAceCodeEditorStore';
import useLocalAceEditorAppearanceStore from '../../../../store/localAceCodeManager/localAceEditorAppearanceStore';
import useLocalAceCodeManagerToastStore from '../../../../store/localAceCodeManager/localAceCodeManagerToastStore';
import useEditorClipboardToast from '../../../../hooks/useEditorClipboardToast';
import { computeAceColors } from '../../../../services/aceColorService';
import LocalAceGotoLineDialog from './LocalAceGotoLineDialog.jsx';
import {
    CopyIcon,
    PasteIcon,
    SelectAllIcon,
    BlockUnfoldIcon,
} from '../../../icons/ContextMenu';
import '../../../../styles/ace-editor.css';

const MIN_FONT = 8;
const MAX_FONT = 40;

function LocalAceEditorPane() {
    const containerRef = useRef(null);
    const editorRef = useRef(null);

    const pushToast = useCallback((message, type = 'success') => {
        useLocalAceCodeManagerToastStore.getState().pushToast(message, type);
    }, []);
    const getSelectedText = useCallback(() => editorRef.current?.getSelectedText?.() || '', []);
    const { notifyCopy } = useEditorClipboardToast({ containerRef, getSelectedText, pushToast });

    const activeTabId = useLocalAceCodeEditorStore((s) => s.activeTabId);
    const tabs = useLocalAceCodeEditorStore((s) => s.tabs);
    const updateCursor = useLocalAceCodeEditorStore((s) => s.updateCursor);
    const updateStatusOptions = useLocalAceCodeEditorStore((s) => s.updateStatusOptions);
    const setEditorInstance = useLocalAceCodeEditorStore((s) => s.setEditorInstance);

    const fontSize = useLocalAceEditorAppearanceStore((s) => s.fontSize);
    const preset = useLocalAceEditorAppearanceStore((s) => s.preset);
    const wordWrap = useLocalAceEditorAppearanceStore((s) => s.wordWrap);
    const highlightActiveLine = useLocalAceEditorAppearanceStore((s) => s.highlightActiveLine);
    const showInvisibles = useLocalAceEditorAppearanceStore((s) => s.showInvisibles);

    const fontBrightness = useLocalAceEditorAppearanceStore((s) => s.fontBrightness);
    const backgroundBrightness = useLocalAceEditorAppearanceStore((s) => s.backgroundBrightness);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const isLoading = !!activeTab?.loading;

    const aceColors = useMemo(() => {
        return computeAceColors({
            preset,
            fontBrightness,
            backgroundBrightness,
        });
    }, [preset, fontBrightness, backgroundBrightness]);

    // ============================================================
    // 跳转行模态框
    // ============================================================
    const [gotoOpen, setGotoOpen] = useState(false);
    const [gotoDefaultLine, setGotoDefaultLine] = useState(1);
    const [gotoTotalLines, setGotoTotalLines] = useState(0);

    const openGoto = useCallback(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            const pos = editor.getCursorPosition();
            setGotoDefaultLine((pos?.row || 0) + 1);
            const total = editor.session?.getLength?.() || 0;
            setGotoTotalLines(total);
        } catch (e) {
            setGotoDefaultLine(1);
            setGotoTotalLines(0);
        }
        setGotoOpen(true);
    }, []);

    const closeGoto = useCallback(() => {
        setGotoOpen(false);
        const editor = editorRef.current;
        if (editor) {
            try { editor.focus(); } catch (e) {}
        }
    }, []);

    const handleGotoSubmit = useCallback((line) => {
        const editor = editorRef.current;
        if (editor) {
            try {
                editor.gotoLine(line, 0, true);
                editor.focus();
            } catch (e) {
                console.warn('⚠️ [LocalAceEditorPane] gotoLine 失败:', e.message);
            }
        }
        setGotoOpen(false);
    }, []);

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
        const sel = editor?.getSelectedText?.() || '';
        setHasSelection(!!sel);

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
        const sel = editor.getSelectedText?.() || '';
        if (sel) {
            try {
                await window.electronAPI?.clipboardWriteText?.(sel);
                notifyCopy();
            } catch (e) {
                console.warn('复制失败:', e);
            }
        }
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, [notifyCopy]);

    const handlePaste = useCallback(async () => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            const res = await window.electronAPI?.clipboardReadText?.();
            const text = res?.text || '';
            if (text) {
                editor.session.insert(editor.getCursorPosition(), text);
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
        try { editor.selectAll(); } catch (e) {}
        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

    // ============================================================
    // 🔥 {i18n.t('codeManagerMisc.unfoldBlock')}
    // ============================================================
    const handleUnfoldFully = useCallback(() => {
        console.log('🪜 [LocalAceEditorPane] handleUnfoldFully 被调用');

        const editor = editorRef.current;
        console.log('🪜 [LocalAceEditorPane] editorRef.current =', editor);

        if (!editor) {
            console.warn('🪜 [LocalAceEditorPane] editorRef.current 为空，直接 return');
            return;
        }

        try {
            console.log('🪜 [LocalAceEditorPane] 即将调用 unfoldFullyAtCursor');
            unfoldFullyAtCursor(editor);
            console.log('🪜 [LocalAceEditorPane] unfoldFullyAtCursor 返回');
        } catch (e) {
            console.warn(
                '⚠️ [LocalAceEditorPane] unfoldFullyAtCursor 失败:',
                e.message,
                e.stack
            );
        }

        setContextMenu(null);
        try { editor.focus(); } catch (e) {}
    }, []);

    // ============================================================
    // 创建 ACE editor（只跑一次）
    // ============================================================
    useEffect(() => {
        initAce();
        if (!containerRef.current) return;

        const editor = ace.edit(containerRef.current);
        editorRef.current = editor;

        // 🔥 临时调试用，测完删
        window.__aceEditor = editor;

        editor.setTheme(aceThemeName(preset));
        editor.setFontSize(fontSize);

        editor.setOptions({
            enableBasicAutocompletion: false,
            enableLiveAutocompletion: false,
            enableSnippets: false,
            showPrintMargin: false,

            highlightActiveLine: highlightActiveLine,
            highlightSelectedWord: true,

            showInvisibles: showInvisibles,

            displayIndentGuides: true,
            showFoldWidgets: true,
            fadeFoldWidgets: false,
            behavioursEnabled: true,
            wrapBehavioursEnabled: true,
            useSoftTabs: true,
            tabSize: 4,
            scrollPastEnd: 0.5,
            animatedScroll: false,

            wrap: wordWrap,
        });

        setEditorInstance(editor);

        editor.commands.addCommand({
            name: 'save',
            bindKey: { win: 'Ctrl-S', mac: 'Command-S' },
            exec: () => {
                const { activeTabId, saveTab } = useLocalAceCodeEditorStore.getState();
                if (activeTabId) saveTab(activeTabId);
            },
            readOnly: false,
        });

        editor.commands.addCommand({
            name: 'saveAll',
            bindKey: { win: 'Ctrl-Shift-S', mac: 'Command-Shift-S' },
            exec: () => {
                useLocalAceCodeEditorStore.getState().saveAll();
            },
            readOnly: false,
        });

        editor.commands.addCommand({
            name: 'findAllMatches',
            bindKey: { win: 'Ctrl-F2', mac: 'Command-F2' },
            exec: (ed) => {
                try {
                    ed.findAll();
                } catch (e) {
                    console.warn('⚠️ [LocalAceEditorPane] findAll 失败:', e.message);
                }
            },
            readOnly: false,
        });

        const onSelectionChange = () => {
            const pos = editor.getCursorPosition();
            updateCursor(pos.row + 1, pos.column + 1);
        };

        let selectionRef = null;
        try {
            selectionRef = editor.selection;
            if (selectionRef) {
                selectionRef.on('changeCursor', onSelectionChange);
            }
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] 绑定 changeCursor 失败:', e.message);
        }

        const onSessionChange = () => {
            const session = editor.getSession();
            if (!session) return;
            updateStatusOptions({
                tabSize: session.getTabSize(),
                insertSpaces: session.getUseSoftTabs(),
            });
        };
        try {
            editor.on('changeSession', onSessionChange);
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] 绑定 changeSession 失败:', e.message);
        }

        let rafId = null;
        const ro = new ResizeObserver(() => {
            if (rafId) cancelAnimationFrame(rafId);
            rafId = requestAnimationFrame(() => {
                rafId = null;
                if (!editorRef.current) return;
                try {
                    editorRef.current.resize(true);
                    editorRef.current.renderer.updateFull(true);
                } catch (e) {}
            });
        });
        ro.observe(containerRef.current);

        const t1 = setTimeout(() => {
            try {
                editor.resize(true);
                editor.renderer.updateFull(true);
            } catch (e) {}
        }, 0);
        const t2 = setTimeout(() => {
            try {
                editor.resize(true);
                editor.renderer.updateFull(true);
            } catch (e) {}
        }, 100);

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

            const { fontSize: cur, setFontSize } = useLocalAceEditorAppearanceStore.getState();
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
            clearTimeout(t1);
            clearTimeout(t2);
            try { ro.disconnect(); } catch (e) {}
            if (rafId) cancelAnimationFrame(rafId);

            window.removeEventListener('wheel', handleWheelCapture, { capture: true });

            try {
                if (selectionRef) {
                    selectionRef.off('changeCursor', onSelectionChange);
                }
            } catch (e) {}

            try {
                editor.off('changeSession', onSessionChange);
            } catch (e) {}

            if (editorRef.current === editor) {
                setEditorInstance(null);
            }

            if (window.__aceEditor === editor) {
                delete window.__aceEditor;
            }

            try { editor.destroy(); } catch (e) {}
            editorRef.current = null;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.setFontSize(fontSize);
            editor.resize(true);
            editor.renderer.updateFull(true);
        } catch (e) {}
    }, [fontSize]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.setOption('wrap', wordWrap);
            editor.resize(true);
            editor.renderer.updateFull(true);
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] setOption(wrap) 失败:', e.message);
        }
    }, [wordWrap]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.setOption('highlightActiveLine', highlightActiveLine);
            editor.renderer.updateFull(true);
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] setOption(highlightActiveLine) 失败:', e.message);
        }
    }, [highlightActiveLine]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.setOption('showInvisibles', showInvisibles);
            editor.renderer.updateFull(true);
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] setOption(showInvisibles) 失败:', e.message);
        }
    }, [showInvisibles]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.setTheme(aceThemeName(preset));
            editor.renderer.updateFull(true);
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] setTheme 失败:', e.message);
        }
    }, [preset]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;
        try {
            editor.renderer.updateFull(true);
        } catch (e) {}
    }, [fontBrightness, backgroundBrightness, aceColors]);

    useEffect(() => {
        const editor = editorRef.current;
        if (!editor) return;

        const nextSession = activeTab?.session || null;

        let currentSession = null;
        try {
            currentSession = editor.getSession();
        } catch (e) {
            console.warn('⚠️ [LocalAceEditorPane] getSession 失败:', e.message);
            return;
        }

        if (currentSession !== nextSession) {
            try {
                if (currentSession) {
                    currentSession.clearMarkers?.();
                }
            } catch (e) {
                console.warn('⚠️ [LocalAceEditorPane] clearMarkers 失败:', e.message);
            }

            try {
                editor.setSession(nextSession);
            } catch (e) {
                console.warn('⚠️ [LocalAceEditorPane] setSession 失败:', e.message);
                return;
            }

            if (!nextSession) {
                try {
                    editor.session?.clearMarkers?.();
                    editor.setValue('', -1);
                    editor.clearSelection();

                    const el = containerRef.current;
                    if (el) {
                        el.querySelectorAll('.ace_marker-layer').forEach((layer) => {
                            layer.innerHTML = '';
                        });
                        const content = el.querySelector('.ace_content');
                        if (content) content.innerHTML = '';
                        const gutter = el.querySelector('.ace_gutter');
                        if (gutter) gutter.innerHTML = '';
                    }

                    editor.resize(true);
                    editor.renderer.updateFull(true);
                } catch (e) {
                    console.warn('⚠️ [LocalAceEditorPane] 清空 editor 失败:', e.message);
                }
            }
        }

        const refresh = () => {
            try {
                editor.resize(true);
                editor.renderer.updateFull(true);
            } catch (e) {}
        };

        refresh();
        const t1 = setTimeout(refresh, 0);
        const t2 = setTimeout(refresh, 50);
        const t3 = setTimeout(refresh, 150);

        if (nextSession && !isLoading) {
            const t4 = setTimeout(() => {
                try { editor.focus(); } catch (e) {}
            }, 0);
            return () => {
                clearTimeout(t1);
                clearTimeout(t2);
                clearTimeout(t3);
                clearTimeout(t4);
            };
        }

        return () => {
            clearTimeout(t1);
            clearTimeout(t2);
            clearTimeout(t3);
        };
    }, [activeTabId, activeTab?.session, isLoading]);

    useEffect(() => {
        const handleFoldAll = () => {
            const editor = editorRef.current;
            if (!editor) return;
            try { editor.session?.foldAll(); } catch (e) {}
        };

        const handleUnfoldAll = () => {
            const editor = editorRef.current;
            if (!editor) return;
            try { editor.session?.unfold(); } catch (e) {}
        };

        window.addEventListener('bioslurm-localace-codemgr-fold-all', handleFoldAll);
        window.addEventListener('bioslurm-localace-codemgr-unfold-all', handleUnfoldAll);

        return () => {
            window.removeEventListener('bioslurm-localace-codemgr-fold-all', handleFoldAll);
            window.removeEventListener('bioslurm-localace-codemgr-unfold-all', handleUnfoldAll);
        };
    }, []);

    return (
        <div
            className="ace-editor-scope relative flex-1 min-h-0 w-full transition-colors"
            style={{
                background: 'var(--ace-bg)',
                height: '100%',
                minHeight: 0,
                ...aceColors.cssVars,
            }}
            onContextMenu={handleContextMenu}
        >
            <div
                ref={containerRef}
                style={{
                    width: '100%',
                    height: '100%',
                    position: 'relative',
                    pointerEvents: activeTab ? 'auto' : 'none',
                }}
            />

            {isLoading && (
                <div
                    className="absolute inset-0 flex items-center justify-center z-10 select-none transition-colors"
                    style={{ background: 'var(--ace-bg)' }}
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

            <LocalAceGotoLineDialog
                open={gotoOpen}
                totalLines={gotoTotalLines}
                defaultLine={gotoDefaultLine}
                onClose={closeGoto}
                onSubmit={handleGotoSubmit}
            />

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
                    <ContextItem
                        Icon={BlockUnfoldIcon}
                        onClick={() => {
                            console.log('🪜 [LocalAceEditorPane] 点击了「完全展开当前块」菜单项');
                            handleUnfoldFully();
                        }}
                    >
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

export default memo(LocalAceEditorPane);
