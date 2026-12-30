// src/components/MiddlePanel/FileViewer/FileViewerContent.jsx
import {
    useEffect, useMemo, useRef, useState, useCallback,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useTranslation } from 'react-i18next';
import PdfJsViewer from './PdfJsViewer';
import MarkdownViewer from './MarkdownViewer';
import VirtualTextViewer from './VirtualTextViewer';
import ImageViewer from './ImageViewer';
import TextWithLineNumbers from './TextWithLineNumbers';
import EditableTextWithLineNumbers from './EditableTextWithLineNumbers';
import DelimitedTableView from './DelimitedTableView';
import { detectDelimitedTable, findTableSearchMatches } from './delimitedTable';
import { CopyToast } from './ContextMenu';
import SelectionStatsToast from './SelectionStatsToast';
import { CopyIcon, SelectAllIcon, RefreshIcon } from '../../icons/ContextMenu';
import { getCache, setCache, clearCache, getViewerKind, formatSize, formatSpeed } from './utils';
import { useWindowPath } from '../../../store/windowPathStore';
// 🔥 新增：按行跳转
import LineJumpViewer from './LineJumpViewer';


const MAX_SEARCH_MATCHES = 5000;

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeText(value) {
    return String(value ?? '').replace(/\r\n?/g, '\n');
}

function FileViewerContent({
    file,
    windowId,
    isWindowActive,
    onWindowDragStart,
    onWindowMinimize,
    onWindowMaximize,
    onWindowClose,
    isWindowMaximized,
    onWindowDoubleClick,
    onWindowClick,
}) {
    const { t } = useTranslation();
    // ============================================================
    // 基础 state / ref
    // ============================================================
    const onWindowClickRef = useRef(onWindowClick);
    useEffect(() => { onWindowClickRef.current = onWindowClick; });

    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [text, setText] = useState('');
    const [blobUrl, setBlobUrl] = useState('');
    const [size, setSize] = useState(0);

    const [tooLarge, setTooLarge] = useState(null);
    const [viewMode, setViewMode] = useState('full');
    const [headSize, setHeadSize] = useState(0);
    const [startLineNo, setStartLineNo] = useState(1);
    const [autoResult, setAutoResult] = useState(null);

    const [totalLines, setTotalLines] = useState(null);
    const [countingLines, setCountingLines] = useState(false);
    const [useVirtualMode, setUseVirtualMode] = useState(false);
    // 🔥 新增：按行跳转模式
    const [useLineJump, setUseLineJump] = useState(false);
    const [markdownMode, setMarkdownMode] = useState(true);

    const [loaded, setLoaded] = useState(0);
    const [total, setTotal] = useState(0);
    const [speed, setSpeed] = useState(0);
    const [reloadKey, setReloadKey] = useState(0);

    const [contextMenu, setContextMenu] = useState(null);
    const [copyToast, setCopyToast] = useState({ message: '', type: 'success' });
    const copyToastTimerRef = useRef(null);

    // Direct text editing and in-file search.
    const [isEditing, setIsEditing] = useState(true);
    const [tableMode, setTableMode] = useState(false);
    const [tableDelimiter, setTableDelimiter] = useState('auto');
    const [baselineText, setBaselineText] = useState('');
    const [saving, setSaving] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeMatchIndex, setActiveMatchIndex] = useState(0);
    const [unsavedConfirm, setUnsavedConfirm] = useState(null);
    const dirty = useMemo(
        () => text.length !== baselineText.length || text !== baselineText,
        [text, baselineText]
    );

    const [headTailStats, setHeadTailStats] = useState({
        lines: 0, chars: 0, startLine: 0, endLine: 0,
    });

    const contentRef = useRef(null);
    const searchWrapRef = useRef(null);
    const searchPopoverRef = useRef(null);
    const searchInputRef = useRef(null);
    const editorRef = useRef(null);
    const pendingConfirmActionRef = useRef(null);
    const currentRequestIdRef = useRef(null);
    const knownSizeRef = useRef(0);
    const tooLargeRef = useRef(null);
    const lastReqKeyRef = useRef('');
    const progressRef = useRef({ lastLoaded: 0, lastTime: 0, speed: 0 });

    useEffect(() => { tooLargeRef.current = tooLarge; }, [tooLarge]);

    const kind = useMemo(() => {
        if (!file) return null;
        if (file.isDirectory) return 'folder';
        return getViewerKind(file.name);
    }, [file]);

    const fullPath = file?.path || '';
    const isMarkdown = kind === 'text' && /\.(md|markdown)$/i.test(String(file?.name || ''));
    const textViewAvailable = kind === 'text'
        && !loading && !error && !tooLarge && !useVirtualMode && !useLineJump;
    const canTableText = textViewAvailable && viewMode === 'full' && !isMarkdown;
    const canSearchText = textViewAvailable;
    const canEditText = textViewAvailable && viewMode === 'full' && !tableMode;
    const canSaveText = canEditText || tableMode;
    const markdownPreviewVisible = isMarkdown && markdownMode;
    const editing = isEditing && canEditText && !markdownPreviewVisible;

    const searchMatches = useMemo(() => {
        if (!searchQuery || !text) return [];
        const regex = new RegExp(escapeRegExp(searchQuery), 'gi');
        const matches = [];
        let match;
        while ((match = regex.exec(text)) !== null) {
            if (match[0].length === 0) {
                regex.lastIndex += 1;
                continue;
            }
            matches.push({ start: match.index, end: match.index + match[0].length });
            if (matches.length >= MAX_SEARCH_MATCHES) break;
            if (match.index === regex.lastIndex) regex.lastIndex += 1;
        }
        return matches;
    }, [text, searchQuery]);

    const tableSnapshot = useMemo(() => {
        if (!tableMode || !text || isMarkdown || viewMode !== 'full' || !textViewAvailable) return null;
        return detectDelimitedTable(text, startLineNo, tableDelimiter);
    }, [tableMode, text, isMarkdown, viewMode, textViewAvailable, startLineNo, tableDelimiter]);

    const tableSearchMatches = useMemo(() => {
        if (!tableSnapshot || !searchQuery) return [];
        return findTableSearchMatches(tableSnapshot, searchQuery, MAX_SEARCH_MATCHES);
    }, [tableSnapshot, searchQuery]);

    const activeSearchMatches = tableMode ? tableSearchMatches : searchMatches;

    useWindowPath(windowId, fullPath);

    useEffect(() => {
        if (isMarkdown) setMarkdownMode(true);
    }, [fullPath, isMarkdown]);

    // ============================================================
    // 🔥 showCopyToast
    // ============================================================
    const showCopyToast = useCallback((message, type = 'success') => {
        setCopyToast({ message, type });
        if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current);
        copyToastTimerRef.current = setTimeout(() => {
            setCopyToast({ message: '', type: 'success' });
            copyToastTimerRef.current = null;
        }, 1500);
    }, []);

    useEffect(() => {
        return () => { if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current); };
    }, []);

    // ============================================================
    // 🔥 extractSelectedText
    // ============================================================
    const extractSelectedText = useCallback((range) => {
        if (!range || range.collapsed) return '';
        const container = contentRef.current;
        if (!container) return '';

        const findTextContainer = (node) => {
            let cur = node;
            while (cur && cur !== container) {
                if (cur.nodeType === 1 && cur.hasAttribute && cur.hasAttribute('data-text-container')) return cur;
                cur = cur.parentNode;
            }
            return null;
        };

        const startEl = findTextContainer(range.startContainer);
        const endEl = findTextContainer(range.endContainer);
        if (!startEl || startEl !== endEl) return '';

        const textContainer = startEl;
        const trs = Array.from(textContainer.querySelectorAll('tr'));
        if (trs.length === 0) {
            // Markdown preview is a normal text container without line-number rows.
            try {
                return String(range.toString()).trim();
            } catch {
                return '';
            }
        }

        const parts = [];
        for (const tr of trs) {
            let rowSelected = false;
            try { rowSelected = range.intersectsNode(tr); } catch (_) {}
            if (!rowSelected) continue;

            const contentCells = Array.from(tr.querySelectorAll('[data-text-content="true"]'));
            if (contentCells.length === 0) continue;

            const cellTexts = [];
            const cellIntersects = [];
            for (const contentTd of contentCells) {
                const textNodes = [];
                const walker = document.createTreeWalker(contentTd, NodeFilter.SHOW_TEXT);
                let n;
                while ((n = walker.nextNode())) {
                    let intersects = false;
                    try { intersects = range.intersectsNode(n); } catch (_) {}
                    if (!intersects) continue;

                    let start = 0, end = n.length;
                    if (n === range.startContainer) start = range.startOffset;
                    if (n === range.endContainer) end = range.endOffset;
                    if (start < end) textNodes.push(n.textContent.slice(start, end));
                }
                cellTexts.push(textNodes.join(''));
                let intersectsCell = false;
                try { intersectsCell = range.intersectsNode(contentTd); } catch (_) {}
                cellIntersects.push(intersectsCell);
            }
            const firstCell = cellIntersects.indexOf(true);
            const lastCell = cellIntersects.lastIndexOf(true);
            if (firstCell >= 0) {
                parts.push(cellTexts.slice(firstCell, lastCell + 1).join('\t'));
            }
        }
        return parts.join('\n');
    }, []);

    // Selection stats for the read-only view: row-based so the displayed line
    // range matches the lines the user actually selected (including head/tail
    // or line-jump offsets via startLineNo).
    const statsFromRange = useCallback((range) => {
        const extracted = extractSelectedText(range);
        if (!extracted) return null;
        const lines = extracted.split('\n').length;
        let startLine = startLineNo;
        let endLine = startLineNo + lines - 1;
        const textContainer = contentRef.current?.querySelector('[data-text-container="true"]');
        if (textContainer) {
            const rows = Array.from(textContainer.querySelectorAll('tr'));
            let firstRow = -1;
            for (let i = 0; i < rows.length; i += 1) {
                try {
                    if (range.intersectsNode(rows[i])) {
                        firstRow = i;
                        break;
                    }
                } catch (_) { /* ignore */ }
            }
            if (firstRow >= 0) {
                const rowEl = rows[firstRow];
                const rowLineNo = rowEl?.getAttribute?.('data-line-no');
                const parsedLineNo = rowLineNo != null && rowLineNo !== '' ? Number(rowLineNo) : NaN;
                startLine = Number.isFinite(parsedLineNo) ? parsedLineNo : startLineNo + firstRow;
                endLine = startLine + lines - 1;
            }
        }
        return {
            lines,
            chars: extracted.length,
            startLine,
            endLine,
        };
    }, [extractSelectedText, startLineNo]);

    // Selection stats for the editable textarea (window.getSelection() does
    // not expose textarea selections, so derive them from selectionStart/End).
    const calcStatsFromTextarea = useCallback(() => {
        const el = editorRef.current;
        if (!el) return;
        const { selectionStart, selectionEnd, value } = el;
        if (selectionEnd <= selectionStart) {
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            return;
        }
        const selected = value.slice(selectionStart, selectionEnd);
        const before = value.slice(0, selectionStart);
        const lines = selected.split('\n').length;
        const startLine = startLineNo + (before.match(/\n/g)?.length || 0);
        setHeadTailStats({
            lines,
            chars: selected.length,
            startLine,
            endLine: startLine + lines - 1,
        });
    }, [startLineNo]);

    // ============================================================
    // 🔥 writeToClipboard
    // ============================================================
    const writeToClipboard = useCallback(async (textValue) => {
        if (!textValue) return false;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(textValue);
            } else {
                const ta = document.createElement('textarea');
                ta.value = textValue;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                ta.style.pointerEvents = 'none';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            }
            return true;
        } catch (err) {
            console.warn('⚠️ 写剪贴板失败:', err);
            return false;
        }
    }, []);

    // ============================================================
    // 🔥 selectAllText / isTextContainerVisible
    // ============================================================
    const selectAllText = useCallback(() => {
        const container = contentRef.current;
        if (!container) return null;
        const selection = window.getSelection();
        if (!selection) return null;
        const textContainer = container.querySelector('[data-text-container="true"]');
        if (!textContainer) return null;
        try {
            textContainer.focus({ preventScroll: true });
        } catch { /* ignore */ }
        selection.removeAllRanges();
        const range = document.createRange();
        const cells = textContainer.querySelectorAll('[data-text-content="true"]');
        if (cells.length > 0) {
            const first = cells[0];
            const last = cells[cells.length - 1];
            range.setStart(first, 0);
            range.setEnd(last, last.childNodes.length);
        } else {
            range.selectNodeContents(textContainer);
        }
        selection.addRange(range);
        return range;
    }, []);

    const isTextContainerVisible = useCallback(() => {
        const container = contentRef.current;
        if (!container) return false;
        return !!container.querySelector('[data-text-container="true"]')
            || !!container.querySelector('[data-editable-text="true"] textarea');
    }, []);

    // ============================================================
    // 🔥 handleActivateWindow / handleRefresh / handleViewMode / handleBackToChoice
    // ============================================================
    const handleActivateWindow = useCallback(() => {
        if (onWindowClick) onWindowClick();
    }, [onWindowClick]);

    const askUnsavedConfirm = useCallback((message, onConfirm) => {
        pendingConfirmActionRef.current = onConfirm;
        setUnsavedConfirm({ message });
    }, []);

    const cancelUnsavedConfirm = useCallback(() => {
        pendingConfirmActionRef.current = null;
        setUnsavedConfirm(null);
    }, []);

    const confirmUnsaved = useCallback(() => {
        const action = pendingConfirmActionRef.current;
        pendingConfirmActionRef.current = null;
        setUnsavedConfirm(null);
        action?.();
    }, []);

    const applyRefresh = useCallback(() => {
        setIsEditing(true);
        setTableMode(false);
        setTableDelimiter('auto');
        setText('');
        setBaselineText('');
        setSearchOpen(false);
        setSearchQuery('');
        setActiveMatchIndex(0);
        clearCache(fullPath);
        const reqId = currentRequestIdRef.current;
        if (reqId) { try { window.electronAPI.fileViewerCancel?.(reqId); } catch (_) {} currentRequestIdRef.current = null; }
        setViewMode('full'); setTooLarge(null); setHeadSize(0); setStartLineNo(1);
        setUseLineJump(false);
        setReloadKey((k) => k + 1);
    }, [fullPath]);

    const handleRefresh = useCallback((e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        handleActivateWindow();
        if (saving) return;
        if (dirty) {
            askUnsavedConfirm(t('fileViewer.unsavedRefreshConfirm'), applyRefresh);
            return;
        }
        applyRefresh();
    }, [handleActivateWindow, dirty, saving, t, askUnsavedConfirm, applyRefresh]);
    const handleViewMode = useCallback((mode) => {
        setTooLarge(null); setViewMode(mode); setHeadSize(0); setStartLineNo(1);
    }, []);

    const handleBackToChoice = useCallback(() => {
        setViewMode('full'); setHeadSize(0); setStartLineNo(1); setUseVirtualMode(false);
        setUseLineJump(false);   // 🔥 新增
        clearCache(fullPath); setReloadKey((k) => k + 1);
    }, [fullPath]);

    // 🔥 新增：进入按行跳转模式
    const handleUseLineJump = useCallback(() => {
        setUseVirtualMode(false);
        setUseLineJump(true);
    }, []);

    // ============================================================
    // In-file search
    // ============================================================
    const focusSearchInput = useCallback(() => {
        requestAnimationFrame(() => {
            const input = searchInputRef.current;
            if (!input) return;
            input.focus();
            input.select();
        });
    }, []);

    const closeSearch = useCallback(() => {
        setSearchOpen(false);
        setSearchQuery('');
        setActiveMatchIndex(0);
    }, []);

    const openSearch = useCallback(() => {
        if (!canSearchText) return;
        if (isMarkdown && markdownMode) {
            setMarkdownMode(false);
            setIsEditing(true);
        }
        if (searchOpen) {
            focusSearchInput();
            return;
        }
        setSearchOpen(true);
    }, [canSearchText, isMarkdown, markdownMode, searchOpen, focusSearchInput]);

    const handleToggleSearch = useCallback((e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        handleActivateWindow();
        if (searchOpen) closeSearch();
        else openSearch();
    }, [handleActivateWindow, searchOpen, closeSearch, openSearch]);

    const handleSearchInputChange = useCallback((e) => {
        setSearchQuery(e.target.value);
        setActiveMatchIndex(0);
    }, []);

    const goToMatch = useCallback((delta) => {
        if (!activeSearchMatches.length) return;
        setActiveMatchIndex((prev) => {
            const current = prev >= activeSearchMatches.length ? 0 : prev;
            return (current + delta + activeSearchMatches.length) % activeSearchMatches.length;
        });
    }, [activeSearchMatches.length]);

    const handleSearchInputKeyDown = useCallback((e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            goToMatch(e.shiftKey ? -1 : 1);
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            closeSearch();
        }
    }, [closeSearch, goToMatch]);

    // ============================================================
    // Direct text editing / saving
    // ============================================================
    const handleTextChange = useCallback((value) => {
        setText(value);
    }, []);

    const handleSave = useCallback(async (e) => {
        if (e) {
            if (e.preventDefault) e.preventDefault();
            if (e.stopPropagation) e.stopPropagation();
        }
        handleActivateWindow();
        if (!canSaveText || saving || !dirty) return;

        const contentToSave = text;
        setSaving(true);
        try {
            const b64 = btoa(unescape(encodeURIComponent(contentToSave)));
            const escapedPath = fullPath.replace(/'/g, `'\\''`);
            const cmd = `base64 -d > '${escapedPath}'`;
            const res = await window.electronAPI.sshExec(cmd, b64);
            const exitCode = typeof res?.code === 'number' ? res.code : 0;
            const stderrText = (res?.stderr || '').trim();
            if (exitCode !== 0) {
                showCopyToast(t('fileViewer.saveFailed', {
                    error: stderrText || t('fileViewer.unknownError'),
                }), 'error');
                return;
            }

            const byteSize = new TextEncoder().encode(contentToSave).length;
            setSize(byteSize);
            setLoaded(byteSize);
            setTotal(byteSize);
            knownSizeRef.current = byteSize;
            setBaselineText(contentToSave);

            clearCache(fullPath);
            setCache(fullPath, viewMode, {
                kind: 'text',
                text: contentToSave,
                size: byteSize,
                headSize,
                startLineNo,
                loadedAt: Date.now(),
            });

            const idx = fullPath.lastIndexOf('/');
            const dirPath = idx > 0 ? fullPath.substring(0, idx) : '/';
            window.dispatchEvent(new CustomEvent('bioslurm-refresh-filemanager', {
                detail: { path: dirPath },
            }));

            showCopyToast(t('fileViewer.saved'));
        } catch (error) {
            showCopyToast(t('fileViewer.saveFailed', {
                error: error?.message || t('fileViewer.unknownError'),
            }), 'error');
        } finally {
            setSaving(false);
        }
    }, [
        canSaveText, saving, dirty, text, fullPath, viewMode, headSize, startLineNo,
        handleActivateWindow, showCopyToast, t,
    ]);

    const handleToggleTable = useCallback(() => {
        if (!canTableText) return;
        handleActivateWindow();
        if (tableMode) {
            setTableMode(false);
            setMarkdownMode(false);
            setIsEditing(true);
            if (!searchOpen) {
                requestAnimationFrame(() => {
                    editorRef.current?.focus({ preventScroll: true });
                });
            }
        } else {
            setMarkdownMode(false);
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            setTableMode(true);
            setIsEditing(false);
        }
    }, [canTableText, tableMode, handleActivateWindow, searchOpen]);

    const handleToggleMarkdownMode = useCallback(() => {
        const next = !markdownMode;
        setMarkdownMode(next);
        if (next) {
            closeSearch();
            setIsEditing(false);
        } else {
            setIsEditing(true);
            requestAnimationFrame(() => {
                editorRef.current?.focus({ preventScroll: true });
            });
        }
    }, [markdownMode, closeSearch]);

    const handleCloseWindow = useCallback((e) => {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
        }
        handleActivateWindow();
        if (dirty) {
            askUnsavedConfirm(t('fileViewer.unsavedCloseConfirm'), () => onWindowClose?.());
            return;
        }
        onWindowClose?.();
    }, [dirty, handleActivateWindow, onWindowClose, t, askUnsavedConfirm]);

    useEffect(() => {
        setText('');
        setBaselineText('');
        knownSizeRef.current = 0;
        setIsEditing(true);
        setTableMode(false);
        setSaving(false);
        setSearchOpen(false);
        setSearchQuery('');
        setActiveMatchIndex(0);
        setUnsavedConfirm(null);
        setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
        pendingConfirmActionRef.current = null;
    }, [fullPath]);

    // Text files open directly in editing mode by default (selection stats are
    // also shown from the editor). Markdown still opens in its preview; the
    // table mode is a read-only aligned view on top of the same text.
    useEffect(() => {
        if (!canEditText && isEditing && !loading) {
            setIsEditing(false);
        }
    }, [canEditText, isEditing, loading]);

    useEffect(() => {
        if (tableMode && !canTableText) {
            setTableMode(false);
        }
    }, [tableMode, canTableText]);

    useEffect(() => {
        if (searchOpen) focusSearchInput();
    }, [searchOpen, focusSearchInput]);

    useEffect(() => {
        if (!searchOpen) return undefined;
        const handleDown = (e) => {
            if (searchWrapRef.current?.contains(e.target)) return;
            if (searchPopoverRef.current?.contains(e.target)) return;
            closeSearch();
        };
        document.addEventListener('mousedown', handleDown);
        return () => document.removeEventListener('mousedown', handleDown);
    }, [searchOpen, closeSearch]);

    useEffect(() => {
        if (activeMatchIndex >= activeSearchMatches.length) {
            setActiveMatchIndex(0);
        }
    }, [activeMatchIndex, activeSearchMatches.length]);

    useEffect(() => {
        if (!editing || loading || searchOpen) return;
        const raf = requestAnimationFrame(() => {
            editorRef.current?.focus({ preventScroll: true });
        });
        return () => cancelAnimationFrame(raf);
    }, [editing, loading, searchOpen]);

    useEffect(() => {
        if (!editing || !searchOpen) return;
        const textarea = editorRef.current;
        const match = searchMatches[activeMatchIndex];
        if (!textarea || !match) return;
        // Do not steal/jump the caret while the user is typing in the editor.
        if (document.activeElement === textarea) return;

        textarea.setSelectionRange(match.start, match.end);
        const lineIndex = text.slice(0, match.start).split('\n').length - 1;
        textarea.scrollTop = Math.max(0, lineIndex * 24 - textarea.clientHeight / 3);
    }, [editing, searchOpen, searchMatches, activeMatchIndex, text]);

    useEffect(() => {
        if (!isWindowActive) return undefined;
        const handleKeyDown = (e) => {
            if (unsavedConfirm) {
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    cancelUnsavedConfirm();
                }
                return;
            }
            if (e.key === 'Escape' && searchOpen) {
                e.preventDefault();
                e.stopPropagation();
                closeSearch();
                return;
            }
            if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
            const key = String(e.key || '').toLowerCase();
            const isFind = key === 'f' || e.code === 'KeyF';
            const isSave = key === 's' || e.code === 'KeyS';
            if (isFind && canSearchText) {
                e.preventDefault();
                e.stopPropagation();
                openSearch();
            } else if (isSave && canSaveText) {
                e.preventDefault();
                e.stopPropagation();
                handleSave();
            }
        };
        document.addEventListener('keydown', handleKeyDown, true);
        return () => document.removeEventListener('keydown', handleKeyDown, true);
    }, [
        isWindowActive, unsavedConfirm, cancelUnsavedConfirm,
        canSearchText, canEditText, canSaveText, tableMode, searchOpen, openSearch, closeSearch, handleSave,
    ]);

    // ============================================================
    // 🔥 自定义右键菜单
    // ============================================================
    const handleContentContextMenu = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        handleActivateWindow();

        if (!isTextContainerVisible()) return;

        const menuWidth = 140;
        const menuHeight = 110;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 8) x = window.innerWidth - menuWidth - 8;
        if (y + menuHeight > window.innerHeight - 8) y = window.innerHeight - menuHeight - 8;
        if (x < 8) x = 8;
        if (y < 8) y = 8;

        flushSync(() => {
            setContextMenu({ x, y });
        });
    }, [isTextContainerVisible, handleActivateWindow, editing]);

    const closeContextMenu = useCallback(() => setContextMenu(null), []);

    useEffect(() => {
        if (!contextMenu) return;
        const handleDown = (e) => {
            const menu = document.querySelector('[data-file-viewer-contextmenu="true"]');
            if (menu && menu.contains(e.target)) return;
            setContextMenu(null);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setContextMenu(null);
        };
        const handleScroll = () => setContextMenu(null);
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleDown, true);
            document.addEventListener('keydown', handleKey, true);
            document.addEventListener('scroll', handleScroll, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleDown, true);
            document.removeEventListener('keydown', handleKey, true);
            document.removeEventListener('scroll', handleScroll, true);
        };
    }, [contextMenu]);

    const handleMenuCopy = async () => {
        setContextMenu(null);
        // In edit mode the selection lives in the textarea, not in window.getSelection().
        if (editing && !tableMode) {
            const editor = contentRef.current?.querySelector('[data-editable-text="true"] textarea');
            if (editor) {
                const selected = editor.value.slice(editor.selectionStart ?? 0, editor.selectionEnd ?? 0);
                if (!selected) {
                    showCopyToast(t('fileViewer.noSelection'), 'warning');
                    return;
                }
                const ok = await writeToClipboard(selected);
                if (ok) showCopyToast(t('fileViewer.copied'));
                return;
            }
        }
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) {
            showCopyToast(t('fileViewer.noSelection'), 'warning');
            return;
        }
        const extracted = extractSelectedText(sel.getRangeAt(0));
        if (!extracted) {
            showCopyToast(t('fileViewer.noSelection'), 'warning');
            return;
        }
        const ok = await writeToClipboard(extracted);
        if (ok) showCopyToast(t('fileViewer.copied'));
    };

    const handleMenuSelectAll = () => {
        setContextMenu(null);
        if (editing && !tableMode) {
            const editor = contentRef.current?.querySelector('[data-editable-text="true"] textarea');
            if (editor) {
                editor.focus({ preventScroll: true });
                editor.select();
                return;
            }
        }
        selectAllText();
    };

    const handleMenuRefresh = () => {
        setContextMenu(null);
        handleRefresh();
    };

    // ============================================================
    // 🔥 copy 事件拦截（Ctrl+C）
    // ============================================================
    useEffect(() => {
        const handleCopy = async (e) => {
            const active = document.activeElement;
            const editor = editorRef.current;
            let selectedText = '';

            if (editing && !tableMode && editor && active === editor) {
                // Default text-edit mode: the selection lives in the textarea,
                // not in window.getSelection().
                const start = editor.selectionStart ?? 0;
                const end = editor.selectionEnd ?? 0;
                if (end > start) selectedText = editor.value.slice(start, end);
            } else if (active && active !== editor && (
                active.tagName === 'INPUT'
                || active.tagName === 'TEXTAREA'
                || active.isContentEditable
            )) {
                // Search box / other inputs keep their native copy behaviour.
                return;
            } else {
                const sel = window.getSelection();
                if (sel && sel.rangeCount > 0 && !sel.isCollapsed) {
                    const range = sel.getRangeAt(0);
                    selectedText = extractSelectedText(range) || String(range.toString()).trim();
                }
            }

            if (!selectedText) return;

            e.preventDefault();
            e.stopPropagation();

            let ok = false;
            try {
                if (e.clipboardData) {
                    e.clipboardData.setData('text/plain', selectedText);
                    ok = true;
                }
            } catch { /* fall back to clipboard API below */ }
            if (!ok) ok = await writeToClipboard(selectedText);
            if (ok) showCopyToast(t('fileViewer.copied'));
        };
        document.addEventListener('copy', handleCopy);
        return () => document.removeEventListener('copy', handleCopy);
    }, [editing, tableMode, extractSelectedText, writeToClipboard, showCopyToast, t]);

    // ============================================================
    // 🔥 Ctrl+A 拦截
    // ============================================================
    useEffect(() => {
        const handler = (e) => {
            if (!(e.ctrlKey || e.metaKey) || (e.key !== 'a' && e.key !== 'A')) return;
            const active = document.activeElement;
            if (active && (['INPUT', 'TEXTAREA'].includes(active.tagName) || active.isContentEditable)) return;
            if (!contentRef.current) return;
            if (!isTextContainerVisible()) return;
            e.preventDefault();
            e.stopPropagation();
            handleActivateWindow();
            const range = selectAllText();
            if (!range) return;
            requestAnimationFrame(() => {
                const stats = statsFromRange(range);
                if (stats) setHeadTailStats(stats);
            });
        };
        document.addEventListener('keydown', handler, true);
        return () => document.removeEventListener('keydown', handler, true);
    }, [selectAllText, statsFromRange, isTextContainerVisible, handleActivateWindow]);

    // ============================================================
    // 🔥 选区统计
    // ============================================================
    const calcStatsFromSelection = useCallback(() => {
        const sel = window.getSelection();
        const stats = (sel && sel.rangeCount > 0) ? statsFromRange(sel.getRangeAt(0)) : null;
        setHeadTailStats(stats || { lines: 0, chars: 0, startLine: 0, endLine: 0 });
    }, [statsFromRange]);

    useEffect(() => {
        const active =
            (!loading && !error && !tooLarge && !useVirtualMode && !editing && kind === 'text')
            || (!loading && !error && !tooLarge && !useVirtualMode && kind === null && autoResult);

        if (!active) {
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            return;
        }

        document.addEventListener('selectionchange', calcStatsFromSelection);
        return () => document.removeEventListener('selectionchange', calcStatsFromSelection);
    }, [loading, error, tooLarge, useVirtualMode, editing, kind, autoResult, calcStatsFromSelection]);

    // Textarea selections do not fire window selectionchange; recalculate the
    // toast from the editor's selectionStart/End whenever it changes.
    useEffect(() => {
        if (!editing) return;
        calcStatsFromTextarea();
    }, [editing, text, startLineNo, calcStatsFromTextarea]);

    // ============================================================
    // 🔥 总行数统计
    // ============================================================
    useEffect(() => {
        if (!tooLarge || !fullPath) {
            setTotalLines(null);
            return;
        }
        let cancelled = false;
        setCountingLines(true);
        window.electronAPI.fileViewerCountLines(fullPath)
            .then((res) => { if (!cancelled && res?.success) setTotalLines(res.lines); })
            .catch(() => {})
            .finally(() => { if (!cancelled) setCountingLines(false); });
        return () => { cancelled = true; };
    }, [tooLarge, fullPath]);

    // ============================================================
    // 🔥 进度订阅
    // ============================================================
    useEffect(() => {
        const handler = (data) => {
            if (!data) return;
            if (currentRequestIdRef.current && data.requestId !== currentRequestIdRef.current) return;
            const { loaded: l, total: t } = data;
            if (typeof t === 'number' && t > 0) setTotal(t);
            if (typeof l === 'number') {
                setLoaded(l);
                const now = Date.now(); const ref = progressRef.current;
                const dt = (now - ref.lastTime) / 1000;
                if (dt >= 0.3 && ref.lastTime > 0) {
                    const dBytes = l - ref.lastLoaded;
                    const sp = dt > 0 ? Math.max(0, Math.round(dBytes / dt)) : 0;
                    ref.speed = sp; ref.lastLoaded = l; ref.lastTime = now;
                    setSpeed(sp);
                } else if (ref.lastTime === 0) {
                    ref.lastLoaded = l; ref.lastTime = now;
                }
            }
        };
        window.electronAPI?.onFileViewerProgress?.(handler);
        return () => window.electronAPI?.offFileViewerProgress?.();
    }, []);

    // ============================================================
    // 🔥 加载内容
    // ============================================================
    useEffect(() => {
        if (!file || !fullPath) return;
        const reqKey = `${fullPath}::${kind}::${viewMode}::${reloadKey}`;
        if (lastReqKeyRef.current === reqKey) return;
        lastReqKeyRef.current = reqKey;

        if (kind === 'folder') {
            knownSizeRef.current = 0;
            setLoading(false); setError(''); setText(''); setBaselineText(''); setBlobUrl(''); setSize(0);
            setAutoResult(null); setTooLarge(null); setStartLineNo(1);
            return;
        }

        if (!kind) {
            let cancelled = false;
            knownSizeRef.current = 0;
            setLoading(true); setError(''); setText(''); setBaselineText(''); setBlobUrl(''); setSize(0);
            setAutoResult(null); setTooLarge(null); setStartLineNo(1);
            (async () => {
                try {
                    const res = await window.electronAPI.fileViewerReadAuto(fullPath);
                    if (res?.requestId) currentRequestIdRef.current = res.requestId;
                    if (cancelled) { if (res?.requestId) window.electronAPI.fileViewerCancel?.(res.requestId); return; }
                    if (!res.success) setError(res.error || t('fileViewer.readFailed'));
                    else {
                        setAutoResult({ mode: res.mode, text: res.text || '', size: res.size || 0, headSize: res.headSize || 0 });
                        setSize(res.size || 0);
                        knownSizeRef.current = Number(res.size) || 0;
                    }
                } catch (e) { if (!cancelled) setError(e.message || t('fileViewer.unknownError')); }
                finally { if (!cancelled) setLoading(false); }
            })();
            return () => {
                cancelled = true;
                const reqId = currentRequestIdRef.current;
                if (reqId) { try { window.electronAPI.fileViewerCancel?.(reqId); } catch (_) {} currentRequestIdRef.current = null; }
            };
        }

        let cancelled = false;
        let objectUrlToRevoke = '';
        knownSizeRef.current = 0;
        setLoading(true); setError(''); setText(''); setBaselineText(''); setBlobUrl(''); setSize(0); setLoaded(0);
        setTotal(0); setSpeed(0); setAutoResult(null); setHeadSize(0); setStartLineNo(1);
        progressRef.current = { lastLoaded: 0, lastTime: 0, speed: 0 };
        currentRequestIdRef.current = null;

        (async () => {
            try {
                if (reloadKey === 0 && !tooLargeRef.current) {
                    const cached = getCache(fullPath, viewMode);
                    if (cached && cached.kind === kind) {
                        let cacheValid = true;
                        try {
                            const statRes = await window.electronAPI.fileViewerStat?.(fullPath);
                            if (statRes?.success && Number.isFinite(Number(statRes.size))) {
                                if (Number(statRes.size) !== Number(cached.size || 0)) {
                                    cacheValid = false;
                                    console.log(`[FileViewer] 文件大小已变化，重新载入: ${fullPath} (${cached.size || 0} -> ${statRes.size})`);
                                }
                            }
                        } catch (_) {}
                        if (cancelled) return;
                        if (cacheValid) {
                            const cachedText = normalizeText(cached.text || '');
                            setLoading(false); setError(''); setText(cachedText); setBaselineText(cachedText); setBlobUrl(cached.blobUrl || '');
                            setSize(cached.size || 0); setLoaded(cached.size || 0); setTotal(cached.size || 0);
                            knownSizeRef.current = Number(cached.size) || 0;
                            if (viewMode !== 'full') { setHeadSize(cached.headSize || 0); setStartLineNo(cached.startLineNo || 1); }
                            else { setHeadSize(0); setStartLineNo(1); }
                            return;
                        }
                        clearCache(fullPath);
                    }
                }
                if (kind === 'text') {
                    const res = await window.electronAPI.fileViewerReadText(fullPath, viewMode);
                    if (res?.requestId) currentRequestIdRef.current = res.requestId;
                    if (cancelled || res.cancelled) return;
                    if (res.tooLarge) {
                        const next = { size: res.size || 0, maxSize: res.maxSize || 0, headSize: res.headSize || 0 };
                        const cur = tooLargeRef.current;
                        if (!cur || cur.size !== next.size || cur.maxSize !== next.maxSize || cur.headSize !== next.headSize) {
                            setTooLarge(next);
                        }
                        setSize(res.size || 0);
                        knownSizeRef.current = Number(res.size) || 0;
                        setViewMode('full'); setStartLineNo(1); setLoading(false); return;
                    }
                    if (!res.success) setError(res.error || t('fileViewer.readFailed'));
                    else {
                        const loadedText = normalizeText(res.text || '');
                        setText(loadedText); setBaselineText(loadedText); setSize(res.size || 0); setLoaded(res.size || 0); setTotal(res.size || 0); setTooLarge(null);
                        knownSizeRef.current = Number(res.size) || 0;
                        if (res.mode !== 'full') { setHeadSize(res.headSize || 0); setStartLineNo(res.startLineNo || 1); }
                        else { setHeadSize(0); setStartLineNo(1); }
                        setCache(fullPath, viewMode, { kind: 'text', text: loadedText, size: res.size, headSize: res.headSize, startLineNo: res.startLineNo, loadedAt: Date.now() });
                    }
                } else {
                    const res = await window.electronAPI.fileViewerReadBinary(fullPath);
                    if (res?.requestId) currentRequestIdRef.current = res.requestId;
                    if (cancelled || res.cancelled) return;
                    if (!res.success) setError(res.error || t('fileViewer.readFailed'));
                    else {
                        const binary = atob(res.base64);
                        const bytes = new Uint8Array(binary.length);
                        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
                        if (kind === 'pdf') {
                            const head = String.fromCharCode(bytes[0] || 0, bytes[1] || 0, bytes[2] || 0, bytes[3] || 0, bytes[4] || 0);
                            if (head !== '%PDF-') { setError(t('fileViewer.invalidPdf')); setLoading(false); return; }
                        }
                        const blob = new Blob([bytes], { type: res.mime });
                        const url = URL.createObjectURL(blob); objectUrlToRevoke = url;
                        setBlobUrl(url); setSize(res.size || 0); setLoaded(res.size || 0); setTotal(res.size || 0);
                        knownSizeRef.current = Number(res.size) || 0;
                        setCache(fullPath, 'full', { kind, blobUrl: url, size: res.size || 0, loadedAt: Date.now() });
                    }
                }
            } catch (e) { if (!cancelled) setError(e.message || t('fileViewer.unknownError')); }
            finally { if (!cancelled) setLoading(false); }
        })();

        return () => {
            cancelled = true;
            const reqId = currentRequestIdRef.current;
            if (reqId) { try { window.electronAPI.fileViewerCancel?.(reqId); } catch (_) {} currentRequestIdRef.current = null; }
            if (objectUrlToRevoke) {
                const cached = getCache(fullPath, 'full');
                if (!cached || cached.blobUrl !== objectUrlToRevoke) {
                    setTimeout(() => { try { URL.revokeObjectURL(objectUrlToRevoke); } catch (_) {} }, 100);
                }
            }
        };
    }, [file, kind, fullPath, reloadKey, viewMode]);

    // Re-opening the same file from the file manager focuses the existing
    // viewer window instead of creating a new one. Check the remote size and
    // reload when it changed on disk.
    useEffect(() => {
        if (!fullPath || kind === 'folder') return undefined;
        const handleOpenExisting = (event) => {
            const detail = event?.detail || {};
            if (detail.path && detail.path !== fullPath) return;
            if (detail.windowId != null && windowId != null
                && String(detail.windowId) !== String(windowId)) return;
            (async () => {
                try {
                    if (loading) return;
                    const res = await window.electronAPI.fileViewerStat?.(fullPath);
                    if (!res?.success || !Number.isFinite(Number(res.size))) return;
                    const remoteSize = Number(res.size);
                    if (knownSizeRef.current === remoteSize) return;
                    const reload = () => {
                        clearCache(fullPath);
                        setReloadKey((key) => key + 1);
                    };
                    if (dirty) {
                        askUnsavedConfirm(t('fileViewer.unsavedReloadConfirm'), reload);
                    } else {
                        reload();
                    }
                } catch (_) {}
            })();
        };
        window.addEventListener('bioslurm-fileviewer-open-existing', handleOpenExisting);
        return () => window.removeEventListener('bioslurm-fileviewer-open-existing', handleOpenExisting);
    }, [fullPath, kind, loading, dirty, windowId, askUnsavedConfirm, t]);

    // ============================================================
    // 🔥 标题栏拖拽 / 双击
    // ============================================================
    const handleTitleMouseDown = useCallback((e) => {
        if (e.target.closest('button') || e.target.closest('input') || e.target.closest('select') || e.target.closest('textarea') || e.target.closest('.no-drag')) return;
        handleActivateWindow();
        // Start the window drag immediately with the mousedown coordinates.
        // A movement threshold here makes the window feel stuck for the first
        // few pixels before it starts following the pointer.
        onWindowDragStart?.(e);
    }, [onWindowDragStart, handleActivateWindow]);

    const handleTitleDoubleClick = useCallback((e) => {
        if (e.target.closest('button') || e.target.closest('input') || e.target.closest('.no-drag')) return;
        // The file viewer title bar lives inside the window content, so the
        // desktop window's own double-click handler would ignore it. Maximize
        // through the explicit handler passed down by DesktopWindow.
        if (onWindowMaximize) onWindowMaximize(e);
        else if (onWindowDoubleClick) onWindowDoubleClick(e);
    }, [onWindowDoubleClick, onWindowMaximize]);

    // ============================================================
    // 🔥 编辑器打开
    // ============================================================
    const handleOpenInEditor = useCallback((e) => {
        if (e) e.stopPropagation();
        handleActivateWindow();
        const openNow = () => {
            const filePath = fullPath; if (!filePath) return;
            const idx = filePath.lastIndexOf('/'); const dirPath = idx > 0 ? filePath.substring(0, idx) : '/';
            const fileName = file?.name || filePath.split('/').pop();
            window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr', { detail: { filePath, fileName, dirPath } }));
            onWindowClose?.();
        };
        if (dirty) {
            askUnsavedConfirm(t('fileViewer.unsavedCloseConfirm'), openNow);
            return;
        }
        openNow();
    }, [fullPath, file, handleActivateWindow, onWindowClose, dirty, t, askUnsavedConfirm]);

    const handleOpenInAceEditor = useCallback((e) => {
        if (e) e.stopPropagation();
        handleActivateWindow();
        const openNow = () => {
            const filePath = fullPath; if (!filePath) return;
            const idx = filePath.lastIndexOf('/'); const dirPath = idx > 0 ? filePath.substring(0, idx) : '/';
            const fileName = file?.name || filePath.split('/').pop();
            window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr2', { detail: { filePath, fileName, dirPath } }));
            onWindowClose?.();
        };
        if (dirty) {
            askUnsavedConfirm(t('fileViewer.unsavedCloseConfirm'), openNow);
            return;
        }
        openNow();
    }, [fullPath, file, handleActivateWindow, onWindowClose, dirty, t, askUnsavedConfirm]);

    // 在文件管理器中打开当前文件所在目录
    const handleOpenContainingFolder = useCallback((e) => {
        if (e) e.stopPropagation();
        if (!fullPath) return;
        handleActivateWindow();
        const idx = fullPath.lastIndexOf('/');
        const dirPath = idx > 0 ? fullPath.substring(0, idx) : '/';
        window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
            detail: { cwd: dirPath },
        }));
    }, [fullPath, handleActivateWindow]);

    // ============================================================
    // 🔥 复制图片
    // ============================================================
    const copyImageToClipboard = useCallback(async (blob) => {
        if (!blob) throw new Error(t('fileViewer.noImageData'));
        let pngBlob = blob;
        if (blob.type !== 'image/png') {
            const url = URL.createObjectURL(blob);
            try {
                const img = new Image(); img.src = url;
                await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error(t('fileViewer.imageLoadFailed'))); });
                const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth || img.width; canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d'); if (!ctx) throw new Error(t('fileViewer.noCanvas'));
                ctx.drawImage(img, 0, 0);
                pngBlob = await new Promise((resolve, reject) => { canvas.toBlob((b) => (b ? resolve(b) : reject(new Error(t('fileViewer.pngFailed')))), 'image/png'); });
            } finally { URL.revokeObjectURL(url); }
        }
        if (typeof ClipboardItem === 'undefined') throw new Error(t('fileViewer.clipboardUnsupported'));
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    }, []);

    const stopDblClick = (e) => e.stopPropagation();

    const isImage = kind === 'image';
    const canRefresh = kind && kind !== 'folder';
    const canEdit = kind === 'text' || kind === null;
    const percent = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    const displayName = file?.name || fullPath.split('/').filter(Boolean).pop() || fullPath;
    const containingDir = (() => {
        const idx = fullPath.lastIndexOf('/');
        return idx > 0 ? fullPath.substring(0, idx) : '/';
    })();

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa] relative">
            {/* 标题栏 */}
            <div
                className="relative z-40 flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0 cursor-default" data-window-titlebar="true"
                onMouseDown={handleTitleMouseDown}
                onDoubleClick={handleTitleDoubleClick}
            >
                <div className="flex items-center gap-2 text-sm text-[#333333] min-w-0">
                    <span className="truncate" title={fullPath}>{displayName}</span>
                    {fullPath && (
                        <button
                            type="button"
                            onClick={handleOpenContainingFolder}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="no-drag w-6 h-6 flex items-center justify-center rounded text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0] transition-colors flex-shrink-0"
                            title={`${t('codeEditorStatusBar.openFolder')}\n${containingDir}`}
                            aria-label={t('codeEditorStatusBar.openFolder')}
                        >
                            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <path d="M3.5 7.2a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v7.6a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7.2z" />
                                <path d="M3.5 9.2h17" />
                            </svg>
                        </button>
                    )}
                    {dirty && <span className="w-1.5 h-1.5 rounded-full bg-[#e6a23c] flex-shrink-0" title={t('fileViewer.unsaved')} />}
                    {size > 0 && <span className="text-xs text-[#888888] flex-shrink-0">{formatSize(size)}</span>}
                </div>

                <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                    {canEdit && (
                        <button onClick={handleOpenInEditor} className="w-6 h-6 flex items-center justify-center rounded text-[#368EE0] hover:bg-[#368EE0]/15 hover:text-[#1d6fc0] transition-colors" title={t('fileViewer.openMonaco')}>
                            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                        </button>
                    )}
                    {canEdit && (
                        <button onClick={handleOpenInAceEditor} className="w-6 h-6 flex items-center justify-center rounded text-[#5FC4FA] hover:bg-[#5FC4FA]/15 hover:text-[#2b9fe0] transition-colors" title={t('fileViewer.openAce')}>
                            <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                        </button>
                    )}
                    {canTableText && (
                        <button
                            type="button"
                            onClick={handleToggleTable}
                            className={`w-6 h-6 flex items-center justify-center rounded transition-colors flex-shrink-0 ${
                                tableMode
                                    ? 'bg-[#4a90d9] text-white hover:bg-[#3a7bc8]'
                                    : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'
                            }`}
                            title={t('fileViewer.tableMode')}
                            aria-label={t('fileViewer.tableMode')}
                        >
                            <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                <rect x="2.2" y="2.6" width="11.6" height="10.8" rx="1" />
                                <path d="M2.2 6.2h11.6M2.2 9.8h11.6M6.1 2.6v10.8M9.9 2.6v10.8" />
                            </svg>
                        </button>
                    )}
                    {isMarkdown && !tableMode && (
                        <button
                            type="button"
                            onClick={handleToggleMarkdownMode}
                            className={`w-6 h-6 flex items-center justify-center rounded transition-colors flex-shrink-0 ${
                                markdownMode
                                    ? 'bg-[#4a90d9] text-white hover:bg-[#3a7bc8]'
                                    : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'
                            }`}
                            title={markdownMode ? t('fileViewer.markdownPreview') : t('fileViewer.markdownSource')}
                            aria-label={markdownMode ? t('fileViewer.markdownPreview') : t('fileViewer.markdownSource')}
                            aria-pressed={markdownMode}
                        >
                            {markdownMode ? (
                                <span className="text-[13px] font-bold leading-none select-none" aria-hidden="true">M</span>
                            ) : (
                                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                    <path d="M5.5 4L2 8l3.5 4M10.5 4L14 8l-3.5 4M9.2 2.8L6.8 13.2" />
                                </svg>
                            )}
                        </button>
                    )}
                    {canSearchText && (
                        <div ref={searchWrapRef} className="relative flex items-center no-drag">
                            <button
                                type="button"
                                onClick={handleToggleSearch}
                                className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${
                                    searchOpen
                                        ? 'bg-[#4a90d9]/15 text-[#2f6fd0]'
                                        : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'
                                }`}
                                title={searchOpen
                                    ? t('fileViewer.closeSearch')
                                    : `${t('fileViewer.search')} (Ctrl+F)`}
                            >
                                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                                    <circle cx="7" cy="7" r="4.3" />
                                    <path d="M10.3 10.3L14 14" />
                                </svg>
                            </button>
                        </div>
                    )}
                    {canRefresh && (
                        <button onClick={handleRefresh} disabled={loading} className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${loading ? 'text-[#bbbbbb] cursor-not-allowed' : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'}`} title={t('fileViewer.refresh')}>
                            <svg viewBox="0 0 16 16" className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5V5.5H10.5" /></svg>
                        </button>
                    )}
                    {canSaveText && (
                        <button
                            type="button"
                            onClick={handleSave}
                            disabled={!dirty || saving}
                            className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${
                                !dirty || saving
                                    ? 'text-[#bbbbbb] cursor-not-allowed'
                                    : 'text-[#2f9e44] hover:bg-[#2f9e44]/15'
                            }`}
                            title={saving
                                ? t('fileViewer.saving')
                                : `${t('fileViewer.save')} (Ctrl+S)`}
                        >
                            {saving ? (
                                <svg className="w-3.5 h-3.5 animate-spin" viewBox="0 0 16 16" fill="none">
                                    <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.6" opacity="0.25" />
                                    <path d="M8 2.5a5.5 5.5 0 015.2 3.7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                                    <path d="M2.5 2.5h8.4l2.6 2.6v8.4h-11v-11z" />
                                    <path d="M4.8 2.5v4h5v-4" />
                                    <rect x="5" y="9.2" width="6" height="3.3" />
                                </svg>
                            )}
                        </button>
                    )}
                    <button onClick={(e) => { e.stopPropagation(); handleActivateWindow(); onWindowMinimize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors" title={t('fileViewer.minimize')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleActivateWindow(); onWindowMaximize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors" title={isWindowMaximized ? t('fileViewer.restore') : t('fileViewer.maximize')}>
                        {isWindowMaximized ? <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg> : <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>}
                    </button>
                    <button onClick={handleCloseWindow} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors" title={t('fileViewer.close')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                    </button>
                </div>
                {searchOpen && canSearchText && (
                    <div
                        ref={searchPopoverRef}
                        className="absolute right-1 top-full mt-1 w-[212px] rounded-md border border-[#c8c8c8] bg-[#f7f7f7] shadow-lg p-1 z-[100] no-drag"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center gap-0.5">
                            <input
                                ref={searchInputRef}
                                type="text"
                                value={searchQuery}
                                onChange={handleSearchInputChange}
                                onKeyDown={handleSearchInputKeyDown}
                                placeholder={t('fileViewer.searchPlaceholder')}
                                className="flex-1 min-w-0 h-6 px-1.5 text-[11px] text-[#333333] bg-white border border-[#c8c8c8] rounded outline-none focus:border-[#4a90d9]"
                            />
                            <span className="text-[10px] text-[#666666] flex-shrink-0 min-w-[26px] text-center tabular-nums">
                                {searchQuery
                                    ? ((activeMatchIndex < activeSearchMatches.length ? activeMatchIndex + 1 : 0) + '/' + activeSearchMatches.length)
                                    : '0/0'}
                            </span>
                            <button
                                type="button"
                                onClick={() => goToMatch(-1)}
                                disabled={!activeSearchMatches.length}
                                title={t('fileViewer.previousMatch')}
                                className="w-5 h-5 flex-shrink-0 flex items-center justify-center rounded text-[#555555] hover:bg-[#d0d0d0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                            >
                                <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 10l4-4 4 4" /></svg>
                            </button>
                            <button
                                type="button"
                                onClick={() => goToMatch(1)}
                                disabled={!activeSearchMatches.length}
                                title={t('fileViewer.nextMatch')}
                                className="w-5 h-5 flex-shrink-0 flex items-center justify-center rounded text-[#555555] hover:bg-[#d0d0d0] disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                            >
                                <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
                            </button>
                            <button
                                type="button"
                                onClick={closeSearch}
                                title={t('fileViewer.closeSearch')}
                                className="w-5 h-5 flex-shrink-0 flex items-center justify-center rounded text-[#555555] hover:bg-[#d0d0d0] transition-colors"
                            >
                                <svg viewBox="0 0 16 16" className="w-3 h-3" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
                            </button>
                        </div>
                        {searchQuery && activeSearchMatches.length === 0 && (
                            <div className="mt-0.5 px-1 text-[10px] text-[#999999]">{t('fileViewer.noMatches')}</div>
                        )}
                    </div>
                )}
            </div>

            {/* 内容区 */}
            <div ref={contentRef} className="flex-1 min-h-0 relative overflow-hidden bg-[#fafafa]" onDoubleClick={stopDblClick} onContextMenu={handleContentContextMenu}>
                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa] z-30">
                        <div className="flex flex-col items-center gap-3 w-[280px]">
                            <svg className="animate-spin h-8 w-8 text-blue-500" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" /></svg>
                            <span className="text-sm text-[#555555]">{t('fileViewer.loading')}</span>
                            {total > 0 && <div className="w-full"><div className="w-full h-1.5 bg-[#e0e0e0] rounded-full overflow-hidden"><div className="h-full bg-[#4a90d9] rounded-full transition-all duration-150" style={{ width: `${percent}%` }} /></div></div>}
                            <div className="flex items-center justify-between w-full text-xs text-[#888888]"><span>{total > 0 ? `${formatSize(loaded)} / ${formatSize(total)}` : t('fileViewer.fetchingInfo')}</span>{speed > 0 && <span className="text-[#4a90d9] font-medium">{formatSpeed(speed)}</span>}</div>
                        </div>
                    </div>
                )}

                {!loading && tooLarge && !useVirtualMode && !useLineJump && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa] z-30">
                        <div className="text-center max-w-[600px] px-6">
                            <div className="text-5xl mb-4">📄</div>
                            <h3 className="text-base font-semibold text-[#333333] mb-4">{t('fileViewer.tooLarge')}</h3>
                            <div className="inline-flex items-center gap-4 px-4 py-2 mb-6 rounded-lg bg-[#f0f2f5] text-[13px] text-[#666666]">
                                <span className="flex items-center gap-1.5">
                                    <span className="text-[#888888]">{t('fileViewer.size')}</span>
                                    <span className="font-mono text-[#333333]">{formatSize(tooLarge.size)}</span>
                                </span>
                                <span className="w-px h-3.5 bg-[#d0d0d0]" />
                                <span className="flex items-center gap-1.5">
                                    <span className="text-[#888888]">{t('fileViewer.lines')}</span>
                                    <span className="font-mono text-[#333333]">
                                        {countingLines ? t('fileViewer.counting') : totalLines !== null ? totalLines.toLocaleString() : t('fileViewer.unknown')}
                                    </span>
                                </span>
                            </div>
                            <div className="flex items-center justify-center gap-3 flex-wrap">
                                <button onClick={() => handleViewMode('head')} className="px-5 py-2.5 text-sm rounded text-white bg-[#4a90d9] hover:bg-[#3a7bc8] transition-colors leading-tight text-center">
                                    {t('fileViewer.viewHead')}<br />{t('fileViewer.headHint')}
                                </button>
                                <button onClick={() => handleViewMode('tail')} className="px-5 py-2.5 text-sm rounded text-white bg-[#4a90d9] hover:bg-[#3a7bc8] transition-colors leading-tight text-center">
                                    {t('fileViewer.viewTail')}<br />{t('fileViewer.tailHint')}
                                </button>
                                <button onClick={handleUseLineJump} className="px-5 py-2.5 text-sm rounded text-white bg-[#8e44ad] hover:bg-[#732d91] transition-colors leading-tight text-center">
                                    {t('fileViewer.viewLine')}<br />{t('fileViewer.lineHint')}
                                </button>
                                <button onClick={() => setUseVirtualMode(true)} className="px-5 py-2.5 text-sm rounded text-white bg-[#e67e22] hover:bg-[#d35400] transition-colors leading-tight text-center">
                                    {t('fileViewer.viewAll')}<br />{t('fileViewer.allHint')}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {!loading && !error && useVirtualMode && size > 0 && (
                    <div className="absolute inset-0 z-20 flex flex-col">
                        <div className="flex items-center gap-2 px-3 py-1.5 bg-[#fff8e0] border-b border-[#e6c34a] text-[11px] text-[#8a6d1a]">
                            <span>⚠️</span><span>{t('fileViewer.fullMode', { size: formatSize(size) })}</span>
                            <button onClick={handleBackToChoice} className="ml-auto px-2 py-0.5 rounded border border-[#e6c34a] hover:bg-[#e6c34a] hover:text-white transition-colors">{t('fileViewer.backToChoice')}</button>
                        </div>
                        <div className="flex-1 min-h-0">
                            <VirtualTextViewer key={fullPath} filePath={fullPath} totalSize={size} />
                        </div>
                    </div>
                )}

                {/* 🔥 新增：按行跳转模式 */}
                {!loading && !error && useLineJump && size > 0 && (
                    <div className="absolute inset-0 z-20 flex flex-col">
                        <div className="flex items-center gap-2 px-3 py-1.5 bg-[#f3e8ff] border-b border-[#c9a3e8]
                                        text-[11px] text-[#6b2d8a] flex-shrink-0">
                            <span>🎯</span>
                            <span>{t('fileViewer.lineJumpMode')}</span>
                            <button
                                onClick={handleBackToChoice}
                                className="ml-auto px-2 py-0.5 rounded border border-[#c9a3e8]
                                           hover:bg-[#c9a3e8] hover:text-white transition-colors"
                            >
                                {t('fileViewer.backToChoice')}
                            </button>
                        </div>
                        <div className="flex-1 min-h-0">
                            <LineJumpViewer
                                key={fullPath}
                                filePath={fullPath}
                                totalLines={totalLines}
                            />
                        </div>
                    </div>
                )}

                {error && !tooLarge && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa] z-30">
                        <div className="text-center max-w-[420px] px-6"><div className="text-3xl mb-2">⚠️</div><p className="text-sm text-red-500 break-words">{error}</p><p className="text-xs text-[#888888] mt-3 break-all">{file?.name || ''}</p></div>
                    </div>
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === 'folder' && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa] z-30"><div className="text-center"><div className="text-6xl mb-3 text-[#d0d0d0]">📁</div><p className="text-sm text-[#666666]">{t('fileViewer.folder')}</p></div></div>
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === 'text' && (
                    <div className="absolute inset-0 z-20 flex flex-col">
                        {viewMode !== 'full' && (
                            <div className={`flex-shrink-0 px-3 py-1.5 border-b text-[11px] flex items-center gap-2 ${viewMode === 'head' ? 'bg-[#e8f0fa] border-[#b8d4ee] text-[#2d6a9e]' : 'bg-[#fdf0e0] border-[#e6c34a] text-[#8a6d1a]'}`}>
                                <span>⚠️</span>
                                <span>
                                    {(viewMode === 'head' ? t('fileViewer.onlyShowHead', { size: formatSize(headSize) }) : t('fileViewer.onlyShowTail', { size: formatSize(headSize) }))}
                                    {viewMode === 'tail' && startLineNo > 1 && <> {t('fileViewer.startLineHint', { line: startLineNo })}</>}
                                </span>
                                <button onClick={handleBackToChoice} className={`ml-auto flex-shrink-0 px-2 h-5 text-[11px] rounded border transition-colors ${viewMode === 'head' ? 'border-[#b8d4ee] text-[#4a7fae] hover:bg-[#2d6a9e] hover:border-[#2d6a9e] hover:text-white' : 'border-[#e6c34a] text-[#a08322] hover:bg-[#8a6d1a] hover:border-[#8a6d1a] hover:text-white'}`}>{t('fileViewer.backToChoice')}</button>
                                <button onClick={() => handleViewMode(viewMode === 'head' ? 'tail' : 'head')} className={`flex-shrink-0 px-2 h-5 text-[11px] rounded border transition-colors ${viewMode === 'head' ? 'border-[#b8d4ee] text-[#4a7fae] hover:bg-[#2d6a9e] hover:border-[#2d6a9e] hover:text-white' : 'border-[#e6c34a] text-[#a08322] hover:bg-[#8a6d1a] hover:border-[#8a6d1a] hover:text-white'}`}>{viewMode === 'head' ? t('fileViewer.viewTailBtn') : t('fileViewer.viewHeadBtn')}</button>
                            </div>
                        )}
                        <div className="flex-1 min-h-0 relative">
                            {!markdownPreviewVisible && (
                                <div
                                    className={tableMode && canTableText
                                        ? 'absolute inset-0 opacity-0 pointer-events-none'
                                        : 'w-full h-full'}
                                    aria-hidden={tableMode && canTableText ? 'true' : undefined}
                                    inert={tableMode && canTableText ? true : undefined}
                                >
                                    {(editing || (tableMode && canTableText)) ? (
                                        <EditableTextWithLineNumbers
                                            value={text}
                                            onChange={handleTextChange}
                                            startLineNo={startLineNo}
                                            textareaRef={editorRef}
                                            searchMatches={searchOpen && !tableMode ? searchMatches : []}
                                            activeMatchIndex={searchOpen && !tableMode ? activeMatchIndex : -1}
                                            onSelectionChange={calcStatsFromTextarea}
                                            suspended={tableMode && canTableText}
                                        />
                                    ) : (
                                        <TextWithLineNumbers
                                            text={text}
                                            startLineNo={startLineNo}
                                            autoScrollToBottom={viewMode === 'tail'}
                                            searchMatches={searchOpen ? searchMatches : []}
                                            activeMatchIndex={searchOpen ? activeMatchIndex : -1}
                                        />
                                    )}
                                </div>
                            )}
                            {markdownPreviewVisible && (
                                <MarkdownViewer text={text} />
                            )}
                            {tableMode && canTableText && (
                                <div className="absolute inset-0 z-10 bg-white">
                                    <DelimitedTableView
                                        key={fullPath}
                                        text={text}
                                        startLineNo={startLineNo}
                                        table={tableSnapshot}
                                        delimiter={tableDelimiter}
                                        onDelimiterChange={setTableDelimiter}
                                        searchMatches={searchOpen ? tableSearchMatches : []}
                                        activeMatchIndex={searchOpen ? activeMatchIndex : -1}
                                    />
                                </div>
                            )}
                            <SelectionStatsToast
                                lines={headTailStats.lines}
                                chars={headTailStats.chars}
                                startLine={headTailStats.startLine}
                                endLine={headTailStats.endLine}
                                disabled={markdownPreviewVisible && !tableMode}
                            />
                        </div>
                    </div>
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === 'image' && blobUrl && (
                    <ImageViewer blobUrl={blobUrl} fileName={file.name} />
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === 'pdf' && blobUrl && (
                    <div className="absolute inset-0 z-20 bg-[#f0f0f0]"><PdfJsViewer blobUrl={blobUrl} /></div>
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === null && autoResult && (
                    <div className="absolute inset-0 z-20 flex flex-col">
                        {autoResult.mode === 'head' && (
                            <div className="flex-shrink-0 px-3 py-1.5 bg-[#fff8e0] border-b border-[#e6c34a] text-[11px] text-[#8a6d1a] flex items-center gap-2">
                                <span>⚠️</span><span>{t('fileViewer.tooLargeHeadOnly', { size: formatSize(autoResult.size), headSize: formatSize(autoResult.headSize) })}</span>
                            </div>
                        )}
                        <div className="flex-1 min-h-0 relative">
                            <TextWithLineNumbers text={autoResult.text} startLineNo={1} />
                            <SelectionStatsToast
                                lines={headTailStats.lines}
                                chars={headTailStats.chars}
                                startLine={headTailStats.startLine}
                                endLine={headTailStats.endLine}
                                disabled={false}
                            />
                        </div>
                    </div>
                )}

                {!loading && !error && !tooLarge && !useVirtualMode && !useLineJump && kind === null && !autoResult && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa] z-30"><div className="text-center"><div className="text-5xl mb-3 text-[#cccccc]">📄</div><p className="text-sm text-[#666666]">{t('fileViewer.unsupportedPreview')}</p><p className="text-xs text-[#aaaaaa] mt-1">{file?.name || ''}</p></div></div>
                )}
            </div>

            {/* 自定义右键菜单 */}
            {contextMenu && createPortal(
                <div
                    data-file-viewer-contextmenu="true"
                    className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 min-w-[140px] select-none"
                    style={{
                        left: contextMenu.x,
                        top: contextMenu.y,
                        boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <button
                        onClick={handleMenuCopy}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors"
                    >
                        <CopyIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewer.copy')}</span>
                    </button>
                    <button
                        onClick={handleMenuSelectAll}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors"
                    >
                        <SelectAllIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewer.selectAll')}</span>
                    </button>
                    <div className="border-t border-[#d0d0d0] my-0" />
                    <button
                        onClick={handleMenuRefresh}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors"
                    >
                        <RefreshIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewer.refresh')}</span>
                    </button>
                </div>,
                document.body
            )}

            {/* 已复制浮窗：相对 FileView 组件居中 */}
            {unsavedConfirm && (
                <div
                    className="absolute inset-0 z-[300] bg-black/30 flex items-center justify-center select-none"
                    onMouseDown={(e) => {
                        e.stopPropagation();
                        if (e.target === e.currentTarget) cancelUnsavedConfirm();
                    }}
                    onContextMenu={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                    }}
                >
                    <div
                        role="dialog"
                        aria-modal="true"
                        aria-label={t('fileViewer.unsaved')}
                        className="w-[400px] max-w-[calc(100%-32px)] rounded-lg bg-[#f7f7f7] border border-[#d0d0d0] shadow-2xl overflow-hidden"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="px-5 pt-4 pb-3 flex items-start gap-2.5">
                            <svg viewBox="0 0 20 20" className="w-5 h-5 mt-0.5 flex-shrink-0 text-[#e6a23c]" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                                <path d="M10 2.6l7.4 12.8H2.6L10 2.6z" strokeLinejoin="round" />
                                <path d="M10 7.5v3.8" strokeLinecap="round" />
                                <circle cx="10" cy="13.5" r="0.7" fill="currentColor" stroke="none" />
                            </svg>
                            <div className="min-w-0">
                                <h3 className="text-sm font-semibold text-[#1a1a1a]">{t('fileViewer.unsaved')}</h3>
                                <p className="mt-1.5 text-sm leading-5 text-[#555555] break-words">{unsavedConfirm.message}</p>
                            </div>
                        </div>
                        <div className="px-5 py-3 bg-[#eeeeee] border-t border-[#dddddd] flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={cancelUnsavedConfirm}
                                className="px-4 h-8 rounded text-sm bg-white border border-[#c8c8c8] hover:bg-[#e8e8e8] text-[#333333] transition-colors"
                            >
                                {t('fileViewer.cancel')}
                            </button>
                            <button
                                type="button"
                                autoFocus
                                onClick={confirmUnsaved}
                                className="px-4 h-8 rounded text-sm bg-[#4a90d9] hover:bg-[#3a7bc8] text-white transition-colors"
                            >
                                {t('fileViewer.confirm')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {copyToast.message && <CopyToast message={copyToast.message} type={copyToast.type} />}
        </div>
    );
}

export default FileViewerContent;
