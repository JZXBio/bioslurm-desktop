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
import { CopyToast } from './ContextMenu';
import SelectionStatsToast from './SelectionStatsToast';
import { CopyIcon, SelectAllIcon, RefreshIcon } from '../../icons/ContextMenu';
import { getCache, setCache, clearCache, getViewerKind, formatSize, formatSpeed } from './utils';
import { useWindowPath } from '../../../store/windowPathStore';
// 🔥 新增：按行跳转
import LineJumpViewer from './LineJumpViewer';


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

    const [headTailStats, setHeadTailStats] = useState({
        lines: 0, chars: 0, startLine: 0, endLine: 0,
    });

    const contentRef = useRef(null);
    const currentRequestIdRef = useRef(null);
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

            const contentTd = tr.querySelector('[data-text-content="true"]');
            if (!contentTd) continue;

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
            parts.push(textNodes.join(''));
        }
        return parts.join('\n');
    }, []);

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
        return !!container.querySelector('[data-text-container="true"]');
    }, []);

    // ============================================================
    // 🔥 handleActivateWindow / handleRefresh / handleViewMode / handleBackToChoice
    // ============================================================
    const handleActivateWindow = useCallback(() => {
        if (onWindowClick) onWindowClick();
    }, [onWindowClick]);

    const handleRefresh = useCallback((e) => {
        if (e && e.stopPropagation) e.stopPropagation();
        handleActivateWindow();
        clearCache(fullPath);
        const reqId = currentRequestIdRef.current;
        if (reqId) { try { window.electronAPI.fileViewerCancel?.(reqId); } catch (_) {} currentRequestIdRef.current = null; }
        setViewMode('full'); setTooLarge(null); setHeadSize(0); setStartLineNo(1);
        setUseLineJump(false);   // 🔥 新增
        setReloadKey((k) => k + 1);
    }, [fullPath, handleActivateWindow]);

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
    }, [isTextContainerVisible, handleActivateWindow]);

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
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            if (!range || range.collapsed) return;

            const extracted = extractSelectedText(range);
            if (!extracted) return;

            e.preventDefault();
            e.stopPropagation();

            const ok = await writeToClipboard(extracted);
            if (ok) showCopyToast(t('fileViewer.copied'));
        };
        document.addEventListener('copy', handleCopy);
        return () => document.removeEventListener('copy', handleCopy);
    }, [extractSelectedText, writeToClipboard, showCopyToast]);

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
                const extracted = extractSelectedText(range);
                if (extracted) {
                    const lines = extracted.split('\n').length;
                    const baseLineNo = startLineNo;
                    setHeadTailStats({
                        lines,
                        chars: extracted.length,
                        startLine: baseLineNo,
                        endLine: baseLineNo + lines - 1,
                    });
                }
            });
        };
        document.addEventListener('keydown', handler, true);
        return () => document.removeEventListener('keydown', handler, true);
    }, [selectAllText, extractSelectedText, isTextContainerVisible, startLineNo, handleActivateWindow]);

    // ============================================================
    // 🔥 选区统计
    // ============================================================
    const calcStatsFromSelection = useCallback(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) {
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            return;
        }
        const extracted = extractSelectedText(sel.getRangeAt(0));
        if (!extracted) {
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            return;
        }
        const lines = extracted.split('\n').length;
        const baseLineNo = startLineNo;
        setHeadTailStats({
            lines,
            chars: extracted.length,
            startLine: baseLineNo,
            endLine: baseLineNo + lines - 1,
        });
    }, [extractSelectedText, startLineNo]);

    useEffect(() => {
        const active =
            (!loading && !error && !tooLarge && !useVirtualMode && kind === 'text')
            || (!loading && !error && !tooLarge && !useVirtualMode && kind === null && autoResult);

        if (!active) {
            setHeadTailStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
            return;
        }

        document.addEventListener('selectionchange', calcStatsFromSelection);
        return () => document.removeEventListener('selectionchange', calcStatsFromSelection);
    }, [loading, error, tooLarge, useVirtualMode, kind, autoResult, calcStatsFromSelection]);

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
            setLoading(false); setError(''); setText(''); setBlobUrl(''); setSize(0);
            setAutoResult(null); setTooLarge(null); setStartLineNo(1);
            return;
        }

        if (!kind) {
            let cancelled = false;
            setLoading(true); setError(''); setText(''); setBlobUrl(''); setSize(0);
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

        if (reloadKey === 0 && !tooLargeRef.current) {
            const cached = getCache(fullPath, viewMode);
            if (cached && cached.kind === kind) {
                setLoading(false); setError(''); setText(cached.text || ''); setBlobUrl(cached.blobUrl || '');
                setSize(cached.size || 0); setLoaded(cached.size || 0); setTotal(cached.size || 0);
                if (viewMode !== 'full') { setHeadSize(cached.headSize || 0); setStartLineNo(cached.startLineNo || 1); }
                else { setHeadSize(0); setStartLineNo(1); }
                return;
            }
        }

        let cancelled = false;
        let objectUrlToRevoke = '';
        setLoading(true); setError(''); setText(''); setBlobUrl(''); setSize(0); setLoaded(0);
        setTotal(0); setSpeed(0); setAutoResult(null); setHeadSize(0); setStartLineNo(1);
        progressRef.current = { lastLoaded: 0, lastTime: 0, speed: 0 };
        currentRequestIdRef.current = null;

        (async () => {
            try {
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
                        setViewMode('full'); setStartLineNo(1); setLoading(false); return;
                    }
                    if (!res.success) setError(res.error || t('fileViewer.readFailed'));
                    else {
                        setText(res.text || ''); setSize(res.size || 0); setLoaded(res.size || 0); setTotal(res.size || 0); setTooLarge(null);
                        if (res.mode !== 'full') { setHeadSize(res.headSize || 0); setStartLineNo(res.startLineNo || 1); }
                        else { setHeadSize(0); setStartLineNo(1); }
                        setCache(fullPath, viewMode, { kind: 'text', text: res.text, size: res.size, headSize: res.headSize, startLineNo: res.startLineNo, loadedAt: Date.now() });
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
        const filePath = fullPath; if (!filePath) return;
        const idx = filePath.lastIndexOf('/'); const dirPath = idx > 0 ? filePath.substring(0, idx) : '/';
        const fileName = file?.name || filePath.split('/').pop();
        window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr', { detail: { filePath, fileName, dirPath } }));
        onWindowClose?.();
    }, [fullPath, file, handleActivateWindow, onWindowClose]);

    const handleOpenInAceEditor = useCallback((e) => {
        if (e) e.stopPropagation();
        handleActivateWindow();
        const filePath = fullPath; if (!filePath) return;
        const idx = filePath.lastIndexOf('/'); const dirPath = idx > 0 ? filePath.substring(0, idx) : '/';
        const fileName = file?.name || filePath.split('/').pop();
        window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr2', { detail: { filePath, fileName, dirPath } }));
        onWindowClose?.();
    }, [fullPath, file, handleActivateWindow, onWindowClose]);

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

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa] relative">
            {/* 标题栏 */}
            <div
                className="flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0 cursor-default"
                onMouseDown={handleTitleMouseDown}
                onDoubleClick={handleTitleDoubleClick}
            >
                <div className="flex items-center gap-2 text-sm text-[#333333] min-w-0">
                    <span className="truncate" title={fullPath}>{file?.path || ''}</span>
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
                    {isMarkdown && (
                        <button
                            onClick={() => setMarkdownMode((value) => !value)}
                            className={`h-6 px-2 rounded text-[11px] border transition-colors ${markdownMode ? 'border-[#b8d4ee] bg-[#e8f3ff] text-[#2f6fd0]' : 'border-transparent text-[#666666] hover:bg-[#e5e5e5]'}`}
                            title={markdownMode ? t('fileViewer.markdownSource') : t('fileViewer.markdownPreview')}
                        >
                            {markdownMode ? t('fileViewer.markdownSource') : t('fileViewer.markdownPreview')}
                        </button>
                    )}
                    {canRefresh && (
                        <button onClick={handleRefresh} disabled={loading} className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${loading ? 'text-[#bbbbbb] cursor-not-allowed' : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'}`} title={t('fileViewer.refresh')}>
                            <svg viewBox="0 0 16 16" className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5V5.5H10.5" /></svg>
                        </button>
                    )}
                    <button onClick={(e) => { e.stopPropagation(); handleActivateWindow(); onWindowMinimize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors" title={t('fileViewer.minimize')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleActivateWindow(); onWindowMaximize?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors" title={isWindowMaximized ? t('fileViewer.restore') : t('fileViewer.maximize')}>
                        {isWindowMaximized ? <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg> : <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>}
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); handleActivateWindow(); onWindowClose?.(); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors" title={t('fileViewer.close')}>
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                    </button>
                </div>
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
                            {isMarkdown && markdownMode ? (
                                <MarkdownViewer text={text} />
                            ) : (
                                <TextWithLineNumbers text={text} startLineNo={startLineNo} autoScrollToBottom={viewMode === 'tail'} />
                            )}
                            <SelectionStatsToast
                                lines={headTailStats.lines}
                                chars={headTailStats.chars}
                                startLine={headTailStats.startLine}
                                endLine={headTailStats.endLine}
                                disabled={isMarkdown && markdownMode}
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
            {copyToast.message && <CopyToast message={copyToast.message} type={copyToast.type} />}
        </div>
    );
}

export default FileViewerContent;
