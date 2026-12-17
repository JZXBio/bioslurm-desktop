// src/components/MiddlePanel/FileViewer/LineJumpViewer.jsx
import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal, flushSync } from 'react-dom';
import TextWithLineNumbers from './TextWithLineNumbers';
import SelectionStatsToast from './SelectionStatsToast';
import { CopyToast } from './ContextMenu';
import { CopyIcon, SelectAllIcon, RefreshIcon } from '../../icons/ContextMenu';
import { useTranslation } from 'react-i18next';

const JUMP_CHUNK_SIZE = 64 * 1024;
const MAX_CACHE_ENTRIES = 100;

// ============================================================
// 缓存：filePath → Map<startLineNo, page>
// ============================================================
const pageCache = new Map();

function getCacheBucket(filePath) {
    if (!filePath) return null;
    let bucket = pageCache.get(filePath);
    if (!bucket) {
        bucket = new Map();
        pageCache.set(filePath, bucket);
    }
    return bucket;
}
function getCachedPage(filePath, lineNo) {
    const bucket = pageCache.get(filePath);
    return bucket ? bucket.get(lineNo) || null : null;
}
function setCachedPage(filePath, lineNo, data) {
    const bucket = getCacheBucket(filePath);
    if (!bucket) return;
    bucket.set(lineNo, data);
    if (bucket.size > MAX_CACHE_ENTRIES) {
        bucket.delete(bucket.keys().next().value);
    }
}
function clearCacheForFile(filePath) {
    if (filePath) pageCache.delete(filePath);
}

// ============================================================
export default function LineJumpViewer({ filePath, totalLines }) {
    const { t } = useTranslation();
    const [targetLine, setTargetLine] = useState(1);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [data, setData] = useState(null);

    const [stats, setStats] = useState({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
    const [contextMenu, setContextMenu] = useState(null);
    const [copyToast, setCopyToast] = useState({ message: '', type: 'success' });
    const copyToastTimerRef = useRef(null);

    const containerRef = useRef(null);
    const parentRef = useRef(null);
    const generationRef = useRef(0);

    const showCopyToast = useCallback((message, type = 'success') => {
        setCopyToast({ message, type });
        if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current);
        copyToastTimerRef.current = setTimeout(() => {
            setCopyToast({ message: '', type: 'success' });
            copyToastTimerRef.current = null;
        }, 1500);
    }, []);

    useEffect(() => () => {
        if (copyToastTimerRef.current) clearTimeout(copyToastTimerRef.current);
    }, []);

    // ============================================================
    // 核心跳转
    // ============================================================
    const jumpTo = useCallback(async (lineNo) => {
        if (!filePath) return;

        let clamped = parseInt(lineNo, 10);
        if (isNaN(clamped) || clamped < 1) clamped = 1;
        if (totalLines && clamped > totalLines) clamped = totalLines;

        setTargetLine(clamped);

        const cached = getCachedPage(filePath, clamped);
        if (cached) {
            generationRef.current++;
            setLoading(false);
            setError('');
            setData(cached);
            return;
        }

        const myGen = ++generationRef.current;
        setLoading(true);
        setError('');
        setData(null);

        try {
            const res = await window.electronAPI.fileViewerReadRangeByLine(
                filePath, clamped, JUMP_CHUNK_SIZE
            );
            if (myGen !== generationRef.current) return;

            if (!res || !res.success) {
                setError(res?.error || t('fileViewerMore.readFailed'));
                return;
            }

            const page = {
                text: res.text || '',
                startLineNo: res.startLineNo || clamped,
                truncated: !!res.truncated,
                size: res.size || 0,
                shownBytes: res.shownBytes || 0,
            };
            setCachedPage(filePath, clamped, page);
            if (myGen !== generationRef.current) return;
            setData(page);
        } catch (e) {
            if (myGen !== generationRef.current) return;
            setError(e.message || t('fileViewerMore.unknownError'));
        } finally {
            if (myGen === generationRef.current) setLoading(false);
        }
    }, [filePath, totalLines]);

    // 首次 / 切换文件
    useEffect(() => {
        setTargetLine(1);
        setData(null);
        setError('');
        generationRef.current++;
        jumpTo(1);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filePath]);

    // ============================================================
    // 输入框：键入只改 state
    // ============================================================
    const handleInputChange = (e) => {
        const v = e.target.value.replace(/[^\d]/g, '');
        setTargetLine(v);
    };

    const commitJump = () => {
        const n = parseInt(targetLine, 10);
        if (isNaN(n) || n < 1) {
            showCopyToast(t('fileViewerMore.positiveLine'), 'warning');
            return;
        }
        jumpTo(n);
    };

    const handleInputKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            commitJump();
        }
    };

    // 🔥 UI 上下按钮 → 直接跳
    const handleUpClick = () => {
        const cur = parseInt(targetLine, 10) || 1;
        jumpTo(cur - 1);
    };
    const handleDownClick = () => {
        const cur = parseInt(targetLine, 10) || 1;
        jumpTo(cur + 1);
    };

    // ============================================================
    // 选区统计
    // ============================================================
    useEffect(() => {
        const handler = () => {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) {
                setStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
                return;
            }
            const range = sel.getRangeAt(0);
            if (!range || range.collapsed) {
                setStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
                return;
            }
            const parent = parentRef.current;
            if (!parent || !parent.contains(range.commonAncestorContainer)) {
                setStats({ lines: 0, chars: 0, startLine: 0, endLine: 0 });
                return;
            }
            const text = sel.toString();
            const lines = text.split('\n').length;
            const start = data?.startLineNo || 1;
            setStats({ lines, chars: text.length, startLine: start, endLine: start + lines - 1 });
        };
        document.addEventListener('selectionchange', handler);
        return () => document.removeEventListener('selectionchange', handler);
    }, [data]);

    // 复制
    const extractNativeSelectionText = useCallback(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return '';
        const range = sel.getRangeAt(0);
        if (!range || range.collapsed) return '';
        const parent = parentRef.current;
        if (!parent) return '';
        if (!parent.contains(range.commonAncestorContainer)) return '';
        return sel.toString();
    }, []);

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
        } catch { return false; }
    }, []);

    const selectAllText = useCallback(() => {
        const parent = parentRef.current;
        if (!parent) return;
        const sel = window.getSelection();
        if (!sel) return;
        sel.removeAllRanges();
        const range = document.createRange();
        range.selectNodeContents(parent);
        sel.addRange(range);
    }, []);

    useEffect(() => {
        const handleCopy = async (e) => {
            const text = extractNativeSelectionText();
            if (!text) return;
            e.preventDefault();
            e.stopPropagation();
            const ok = await writeToClipboard(text);
            if (ok) showCopyToast(t('fileViewerMore.copied'));
        };
        document.addEventListener('copy', handleCopy);
        return () => document.removeEventListener('copy', handleCopy);
    }, [extractNativeSelectionText, writeToClipboard, showCopyToast]);

    // 右键菜单
    const handleContentContextMenu = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return;

        const menuWidth = 140;
        const menuHeight = 100;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 8) x = window.innerWidth - menuWidth - 8;
        if (y + menuHeight > window.innerHeight - 8) y = window.innerHeight - menuHeight - 8;
        if (x < 8) x = 8;
        if (y < 8) y = 8;

        flushSync(() => setContextMenu({ x, y }));
    }, []);

    useEffect(() => {
        if (!contextMenu) return;
        const handleDown = (e) => {
            const menu = document.querySelector('[data-linejump-contextmenu="true"]');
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
        const text = extractNativeSelectionText();
        if (!text) { showCopyToast(t('fileViewerMore.noSelection'), 'warning'); return; }
        const ok = await writeToClipboard(text);
        if (ok) showCopyToast(t('fileViewerMore.copied'));
    };
    const handleMenuSelectAll = () => { setContextMenu(null); selectAllText(); };
    const handleMenuRefresh = () => {
        setContextMenu(null);
        clearCacheForFile(filePath);
        jumpTo(parseInt(targetLine, 10) || 1);
    };

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div
            ref={containerRef}
            className="w-full h-full flex flex-col bg-white overflow-hidden outline-none relative"
            tabIndex={0}
        >
            {/* 工具栏 */}
            <div className="flex items-center gap-2 px-3 py-1.5 bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0 text-xs">
                <span className="text-gray-500">{t('fileViewerMore.jumpTo')}</span>

                {/* 🔥 输入框 + 自绘上下箭头 */}
                <div className="relative flex items-stretch">
                    <input
                        type="text"
                        inputMode="numeric"
                        value={targetLine}
                        onChange={handleInputChange}
                        onKeyDown={handleInputKeyDown}
                        className="w-24 pl-2 pr-2 py-0.5 bg-white border border-[#c0c0c0] rounded-l
                                   text-right font-mono focus:outline-none focus:border-[#4a90d9]"
                        placeholder={t('fileViewerMore.lineNumber')}
                    />
                    <div className="flex flex-col w-5 border border-l-0 border-[#c0c0c0] rounded-r overflow-hidden bg-white">
                        <button
                            type="button"
                            onClick={handleUpClick}
                            disabled={loading}
                            tabIndex={-1}
                            title={t('fileViewerMore.prevLine')}
                            className="flex-1 flex items-center justify-center text-[8px]
                                       text-[#666] hover:bg-[#e6e6e6] active:bg-[#d0d0d0]
                                       disabled:opacity-40 disabled:cursor-not-allowed
                                       border-b border-[#e0e0e0] transition-colors"
                        >
                            ▲
                        </button>
                        <button
                            type="button"
                            onClick={handleDownClick}
                            disabled={loading}
                            tabIndex={-1}
                            title={t('fileViewerMore.nextLine')}
                            className="flex-1 flex items-center justify-center text-[8px]
                                       text-[#666] hover:bg-[#e6e6e6] active:bg-[#d0d0d0]
                                       disabled:opacity-40 disabled:cursor-not-allowed
                                       transition-colors"
                        >
                            ▼
                        </button>
                    </div>
                </div>

                <span className="text-gray-500">{t('fileViewerMore.lineUnit')}</span>
                <button
                    onClick={commitJump}
                    disabled={loading}
                    className="px-3 py-0.5 rounded bg-[#4a90d9] hover:bg-[#3a7bc8]
                               disabled:bg-gray-400 text-white transition-colors"
                >
                    {loading ? t('fileViewerMore.readingShort') : t('fileViewerMore.jump')}
                </button>

                {data && (
                    <span className="ml-2 text-gray-500">
                        {t('fileViewerMore.startLine')}
                        <span className="text-[#4a90d9] font-mono">{data.startLineNo}</span>
                        {' · '}
                        {data.truncated ? t('fileViewerMore.truncated') : t('fileViewerMore.fullRead')}
                        {totalLines ? (
                            <span className="text-gray-400">
                                {t('fileViewerMore.totalLines', { count: totalLines })}
                                {totalLines.toLocaleString()} {t('fileViewerMore.lineUnit')}
                            </span>
                        ) : null}
                    </span>
                )}
            </div>

            {/* 内容 */}
            <div
                ref={parentRef}
                className="fv-scrollbar-cursor flex-1 min-h-0 overflow-auto bg-white relative
                           [&::-webkit-scrollbar]:w-3
                           [&::-webkit-scrollbar]:h-3
                           [&::-webkit-scrollbar-track]:bg-transparent
                           [&::-webkit-scrollbar-thumb]:bg-[#b8b8b8]
                           [&::-webkit-scrollbar-thumb]:rounded-none
                           [&::-webkit-scrollbar-thumb:hover]:bg-[#989898]
                           [&::-webkit-scrollbar-corner]:bg-transparent"
                onContextMenu={handleContentContextMenu}
            >
                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-white z-10">
                        <div className="flex flex-col items-center gap-2">
                            <svg className="animate-spin h-6 w-6 text-blue-500" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                            <span className="text-sm text-gray-500">{t('fileViewerMore.readingLine', { line: targetLine })}</span>
                        </div>
                    </div>
                )}

                {error && !loading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-white z-10">
                        <div className="text-center max-w-[420px] px-6">
                            <div className="text-3xl mb-2">⚠️</div>
                            <p className="text-sm text-red-500 break-words">{error}</p>
                        </div>
                    </div>
                )}

                {!loading && !error && data && (
                    <TextWithLineNumbers
                        text={data.text}
                        startLineNo={data.startLineNo}
                        autoScrollToBottom={false}
                    />
                )}
            </div>

            <SelectionStatsToast
                lines={stats.lines}
                chars={stats.chars}
                startLine={stats.startLine}
                endLine={stats.endLine}
                disabled={false}
            />

            {contextMenu && createPortal(
                <div
                    data-linejump-contextmenu="true"
                    className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 min-w-[140px] select-none"
                    style={{ left: contextMenu.x, top: contextMenu.y, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    <button onClick={handleMenuCopy}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors">
                        <CopyIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewerMore.copy')}</span>
                    </button>
                    <button onClick={handleMenuSelectAll}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors">
                        <SelectAllIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewerMore.selectAll')}</span>
                    </button>
                    <div className="border-t border-[#d0d0d0] my-0" />
                    <button onClick={handleMenuRefresh}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors">
                        <RefreshIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewerMore.refresh')}</span>
                    </button>
                </div>,
                document.body
            )}

            {copyToast.message && (
                <CopyToast message={copyToast.message} type={copyToast.type} />
            )}
        </div>
    );
}
