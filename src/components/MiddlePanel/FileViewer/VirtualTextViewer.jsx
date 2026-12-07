// src/components/MiddlePanel/FileViewer/VirtualTextViewer.jsx
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import SelectionStatsToast from './SelectionStatsToast';
import { CopyToast } from './ContextMenu';
import { CopyIcon, SelectAllIcon } from '../../icons/ContextMenu';
import { useTranslation } from 'react-i18next';

const MAX_LINE_LENGTH = 5000;
const CHUNK_SIZE = 512 * 1024;

function findTextPosition(el, targetOffset) {
    if (!el) return null;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let acc = 0;
    let node = walker.nextNode();
    let lastNode = null;
    while (node) {
        const len = node.length;
        if (acc + len >= targetOffset) {
            return { node, offset: targetOffset - acc };
        }
        acc += len;
        lastNode = node;
        node = walker.nextNode();
    }
    if (lastNode) return { node: lastNode, offset: lastNode.length };
    return null;
}

export default function VirtualTextViewer({ filePath, totalSize }) {
    const { t } = useTranslation();
    const [blocks, setBlocks] = useState(new Map());
    const [totalLines, setTotalLines] = useState(0);
    const [isLoading, setIsLoading] = useState(false);

    const containerRef = useRef(null);
    const parentRef = useRef(null);

    const fetchingBlocksRef = useRef(new Set());
    const blocksRef = useRef(new Map());

    const [logicalSelection, setLogicalSelection] = useState(null);
    const [stats, setStats] = useState({
        lines: 0, chars: 0, isPartial: false, startLine: 0, endLine: 0,
    });
    const lastClickedRef = useRef(null);

    const [nativeActive, setNativeActive] = useState(null);

    // 自定义右键菜单
    const [contextMenu, setContextMenu] = useState(null);

    // 已复制浮窗
    const [copyToast, setCopyToast] = useState({ message: '', type: 'success' });
    const copyToastTimerRef = useRef(null);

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

    // 1. 总行数
    useEffect(() => {
        let mounted = true;
        const init = async () => {
            try {
                const countRes = await window.electronAPI.fileViewerCountLines(filePath);
                if (mounted && countRes.success) setTotalLines(countRes.lines);
            } catch (e) {}
        };
        init();
        return () => { mounted = false; };
    }, [filePath]);

    // 2. 读取块
    const fetchBlock = async (blockIndex) => {
        if (fetchingBlocksRef.current.has(blockIndex) || blocksRef.current.has(blockIndex)) return;
        fetchingBlocksRef.current.add(blockIndex);
        setIsLoading(true);
        const startByte = blockIndex * CHUNK_SIZE;
        try {
            const res = await window.electronAPI.fileViewerReadRange(filePath, startByte, CHUNK_SIZE);
            if (res.success) {
                const newLines = res.text.split('\n').map(line => {
                    if (line.length > MAX_LINE_LENGTH) return t('fileViewerMore.truncatedLine', { text: line.slice(0, MAX_LINE_LENGTH) });
                    return line;
                });
                if (newLines[newLines.length - 1] === '') newLines.pop();
                setBlocks(prev => {
                    const next = new Map(prev);
                    next.set(blockIndex, { startLineNo: res.startLineNo, lines: newLines });
                    blocksRef.current = next;
                    return next;
                });
            }
        } catch (e) {} finally {
            fetchingBlocksRef.current.delete(blockIndex);
            if (fetchingBlocksRef.current.size === 0) setIsLoading(false);
        }
    };

    const rowVirtualizer = useVirtualizer({
        count: totalLines || 1,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 24,
        overscan: 50,
    });

    const virtualItems = rowVirtualizer.getVirtualItems();
    const firstIndex = virtualItems.length > 0 ? virtualItems[0].index : -1;
    const lastIndex = virtualItems.length > 0 ? virtualItems[virtualItems.length - 1].index : -1;

    const visibleLineNoWidth = useMemo(() => {
        const visibleMaxLineNo = Math.max(1, lastIndex + 1);
        const digits = String(visibleMaxLineNo).length;
        return Math.max(40, digits * 8 + 24);
    }, [lastIndex]);

    // 3. 滚动触发加载
    useEffect(() => {
        if (totalLines === 0 || firstIndex === -1) return;
        const estFirstBlock = Math.floor(((firstIndex / totalLines) * totalSize) / CHUNK_SIZE);
        const estLastBlock = Math.floor(((lastIndex / totalLines) * totalSize) / CHUNK_SIZE);
        for (let b = Math.max(0, estFirstBlock - 2); b <= estLastBlock + 2; b++) {
            if (!blocksRef.current.has(b) && !fetchingBlocksRef.current.has(b)) fetchBlock(b);
        }
    }, [firstIndex, lastIndex, totalLines, totalSize]);

    // 4. 光标偏移
    const getCharOffset = (e) => {
        let range = null;
        if (document.caretRangeFromPoint) {
            range = document.caretRangeFromPoint(e.clientX, e.clientY);
        } else if (e.rangeParent) {
            range = document.createRange();
            range.setStart(e.rangeParent, e.rangeOffset);
        }
        return range ? range.startOffset : 0;
    };

    // 5. 找虚拟行号
    const findLineIndexFromNode = useCallback((node) => {
        let cur = node;
        while (cur && cur !== parentRef.current) {
            if (cur.nodeType === 1 && cur.hasAttribute && cur.hasAttribute('data-line-index')) {
                const idx = parseInt(cur.getAttribute('data-line-index'), 10);
                if (!isNaN(idx)) return idx;
            }
            cur = cur.parentNode;
        }
        return -1;
    }, []);

    // 6. Range → 行列
    const rangeToLineChar = useCallback((range) => {
        if (!range) return null;
        const startLine = findLineIndexFromNode(range.startContainer);
        if (startLine < 0) return null;
        let startChar = 0;
        if (range.startContainer.nodeType === 3) startChar = range.startOffset;
        const endLine = findLineIndexFromNode(range.endContainer);
        if (endLine < 0) return null;
        let endChar = 0;
        if (range.endContainer.nodeType === 3) endChar = range.endOffset;
        else endChar = Number.MAX_SAFE_INTEGER;
        return {
            start: { line: startLine, char: startChar },
            end: { line: endLine, char: endChar },
        };
    }, [findLineIndexFromNode]);

    // 7. 全覆盖判断
    const isRangeFullyLoaded = useCallback((sLine, eLine) => {
        let covered = 0;
        const need = eLine - sLine + 1;
        const seen = new Set();
        for (const [, bd] of blocksRef.current) {
            const bStart = bd.startLineNo - 1;
            const bEnd = bStart + bd.lines.length - 1;
            const from = Math.max(sLine, bStart);
            const to = Math.min(eLine, bEnd);
            for (let i = from; i <= to; i++) {
                if (!seen.has(i)) { seen.add(i); covered++; }
            }
        }
        return covered >= need;
    }, []);

    // 8. 统计
    const calcStatsFromRange = useCallback((start, end) => {
        let s = start, e = end;
        if (s.line > e.line || (s.line === e.line && s.char > e.char)) [s, e] = [e, s];

        const linesCount = e.line - s.line + 1;
        const startLine = s.line + 1;
        const endLine = e.line + 1;
        const isPartial = !isRangeFullyLoaded(s.line, e.line);

        if (isPartial) {
            return { lines: linesCount, chars: 0, isPartial: true, startLine, endLine };
        }

        let totalChars = 0;
        for (const [, blockData] of blocksRef.current) {
            const bStart = blockData.startLineNo - 1;
            const bEnd = bStart + blockData.lines.length - 1;
            if (e.line >= bStart && s.line <= bEnd) {
                const overlapStart = Math.max(s.line, bStart);
                const overlapEnd = Math.min(e.line, bEnd);
                for (let i = overlapStart; i <= overlapEnd; i++) {
                    const lineStr = blockData.lines[i - bStart];
                    let sChar = (i === s.line) ? s.char : 0;
                    let eChar = (i === e.line) ? e.char : lineStr.length;
                    sChar = Math.min(Math.max(0, sChar), lineStr.length);
                    eChar = Math.min(Math.max(0, eChar), lineStr.length);
                    if (eChar > sChar || (i > s.line && i < e.line)) {
                        totalChars += Math.max(0, eChar - sChar);
                        if (i < e.line) totalChars += 1;
                    }
                }
            }
        }
        return { lines: linesCount, chars: totalChars, isPartial: false, startLine, endLine };
    }, [isRangeFullyLoaded]);

    // ============================================================
    // 🔥 extractLogicalSelectionText：从 blocks 拼纯文本（剔除行号）
    // ============================================================
    const extractLogicalSelectionText = useCallback((start, end) => {
        let s = start, e = end;
        if (s.line > e.line || (s.line === e.line && s.char > e.char)) [s, e] = [e, s];
        const parts = [];
        for (const [, blockData] of blocksRef.current) {
            const bStart = blockData.startLineNo - 1;
            const bEnd = bStart + blockData.lines.length - 1;
            if (e.line >= bStart && s.line <= bEnd) {
                const overlapStart = Math.max(s.line, bStart);
                const overlapEnd = Math.min(e.line, bEnd);
                for (let i = overlapStart; i <= overlapEnd; i++) {
                    const lineStr = blockData.lines[i - bStart];
                    const sChar = (i === s.line) ? Math.max(0, Math.min(s.char, lineStr.length)) : 0;
                    const eChar = (i === e.line) ? Math.max(0, Math.min(e.char === Number.MAX_SAFE_INTEGER ? lineStr.length : e.char, lineStr.length)) : lineStr.length;
                    if (i === s.line && i === e.line) parts.push(lineStr.slice(sChar, eChar));
                    else if (i === s.line) parts.push(lineStr.slice(sChar));
                    else if (i === e.line) parts.push(lineStr.slice(0, eChar));
                    else parts.push(lineStr);
                }
            }
        }
        return parts.join('\n');
    }, []);

    // ============================================================
    // 🔥 extractNativeSelectionText：从原生 selection 剔除行号
    // ============================================================
    const extractNativeSelectionText = useCallback(() => {
        const sel = window.getSelection();
        if (!sel || sel.rangeCount === 0) return '';
        const range = sel.getRangeAt(0);
        if (!range || range.collapsed) return '';

        const lc = rangeToLineChar(range);
        if (!lc) return '';

        return extractLogicalSelectionText(lc.start, lc.end);
    }, [rangeToLineChar, extractLogicalSelectionText]);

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
    // 🔥 selectAllText：全选（逻辑选区优先）
    // ============================================================
    const selectAllText = useCallback(() => {
        // 如果存在逻辑选区（Shift 选），全选覆盖为「从第一行到当前最后一行」
        // 但更简单：全选整个 native selection 范围（若存在）
        const sel = window.getSelection();
        if (!sel) return;
        const parent = parentRef.current;
        if (!parent) return;

        sel.removeAllRanges();
        const range = document.createRange();
        range.selectNodeContents(parent);
        sel.addRange(range);
    }, []);

    // ============================================================
    // 🔥 逻辑选区 → 原生 DOM Range
    // ============================================================
    const applyNativeSelection = useCallback((start, end) => {
        const parent = parentRef.current;
        if (!parent) return false;

        let s = start, e = end;
        if (s.line > e.line || (s.line === e.line && s.char > e.char)) [s, e] = [e, s];

        for (let i = s.line; i <= e.line; i++) {
            if (!parent.querySelector(`[data-line-index="${i}"]`)) return false;
        }

        const startRow = parent.querySelector(`[data-line-index="${s.line}"]`);
        const endRow = parent.querySelector(`[data-line-index="${e.line}"]`);
        if (!startRow || !endRow) return false;

        const startTextEl = startRow.querySelector('.whitespace-pre');
        const endTextEl = endRow.querySelector('.whitespace-pre');
        if (!startTextEl || !endTextEl) return false;

        let startNode = null, startOff = 0;
        if (s.char === 0) {
            startNode = startRow;
            startOff = 0;
        } else {
            const pos = findTextPosition(startTextEl, s.char);
            if (pos) { startNode = pos.node; startOff = pos.offset; }
        }
        if (!startNode) { startNode = startRow; startOff = 0; }

        let endNode = null, endOff = 0;
        if (e.char === Number.MAX_SAFE_INTEGER) {
            endNode = endRow;
            endOff = endRow.childNodes.length;
        } else {
            const pos = findTextPosition(endTextEl, e.char);
            if (pos) { endNode = pos.node; endOff = pos.offset; }
        }
        if (!endNode) { endNode = endRow; endOff = endRow.childNodes.length; }

        try {
            const range = document.createRange();
            range.setStart(startNode, startOff);
            range.setEnd(endNode, endOff);

            const sel = window.getSelection();
            if (!sel) return false;
            sel.removeAllRanges();
            sel.addRange(range);
            return true;
        } catch (err) {
            console.warn('⚠️ applyNativeSelection 失败:', err);
            return false;
        }
    }, []);

    // ============================================================
    // 🔥 原生选区监听（拉选）
    // ============================================================
    useEffect(() => {
        const handleSelectionChange = () => {
            if (logicalSelection) return;
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) {
                setStats({ lines: 0, chars: 0, isPartial: false, startLine: 0, endLine: 0 });
                return;
            }
            const range = sel.getRangeAt(0);
            const lc = rangeToLineChar(range);
            if (!lc) {
                setStats({ lines: 0, chars: 0, isPartial: false, startLine: 0, endLine: 0 });
                return;
            }
            const result = calcStatsFromRange(lc.start, lc.end);
            setStats(result);
        };
        document.addEventListener('selectionchange', handleSelectionChange);
        return () => document.removeEventListener('selectionchange', handleSelectionChange);
    }, [logicalSelection, rangeToLineChar, calcStatsFromRange]);

    // ============================================================
    // 🔥 Ctrl+C 拦截：剔除行号 + 弹「已复制」
    // ============================================================
    useEffect(() => {
        const handleCopy = async (e) => {
            // 优先逻辑选区
            if (logicalSelection) {
                if (stats.isPartial) return;
                const text = extractLogicalSelectionText(logicalSelection.start, logicalSelection.end);
                if (!text) return;
                e.preventDefault();
                e.stopPropagation();
                const ok = await writeToClipboard(text);
                if (ok) showCopyToast(t('fileViewerMore.copied'));
                return;
            }

            // 原生选区
            const text = extractNativeSelectionText();
            if (!text) return;
            e.preventDefault();
            e.stopPropagation();
            const ok = await writeToClipboard(text);
            if (ok) showCopyToast(t('fileViewerMore.copied'));
        };
        document.addEventListener('copy', handleCopy);
        return () => document.removeEventListener('copy', handleCopy);
    }, [
        logicalSelection, stats.isPartial,
        extractLogicalSelectionText, extractNativeSelectionText,
        writeToClipboard, showCopyToast,
    ]);

    // ============================================================
    // 🔥 自定义右键菜单
    // ============================================================
    const handleContentContextMenu = useCallback((e) => {
        e.preventDefault();
        e.stopPropagation();

        const hasLogical = !!logicalSelection;
        const hasNative = (() => {
            const sel = window.getSelection();
            return !!(sel && sel.rangeCount > 0 && !sel.isCollapsed);
        })();

        if (!hasLogical && !hasNative) return;

        const menuWidth = 140;
        const menuHeight = 100;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 8) x = window.innerWidth - menuWidth - 8;
        if (y + menuHeight > window.innerHeight - 8) y = window.innerHeight - menuHeight - 8;
        if (x < 8) x = 8;
        if (y < 8) y = 8;

        flushSync(() => {
            setContextMenu({ x, y });
        });
    }, [logicalSelection]);

    const handleMenuCopy = async () => {
        setContextMenu(null);
        if (logicalSelection) {
            if (stats.isPartial) {
                showCopyToast(t('fileViewerMore.outOfView'), 'warning');
                return;
            }
            const text = extractLogicalSelectionText(logicalSelection.start, logicalSelection.end);
            if (!text) {
                showCopyToast(t('fileViewerMore.noSelection'), 'warning');
                return;
            }
            const ok = await writeToClipboard(text);
            if (ok) showCopyToast(t('fileViewerMore.copied'));
            return;
        }
        const text = extractNativeSelectionText();
        if (!text) {
            showCopyToast(t('fileViewerMore.noSelection'), 'warning');
            return;
        }
        const ok = await writeToClipboard(text);
        if (ok) showCopyToast(t('fileViewerMore.copied'));
    };

    const handleMenuSelectAll = () => {
        setContextMenu(null);
        selectAllText();
    };

    useEffect(() => {
        if (!contextMenu) return;
        const handleDown = (e) => {
            const menu = document.querySelector('[data-viwer-contextmenu="true"]');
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

    // ============================================================
    // 🔥 Shift 点击
    // ============================================================
    const handleMouseDown = (e, lineIndex) => {
        if (e.button !== 0) return;

        if (e.shiftKey && lastClickedRef.current !== null) {
            e.preventDefault();
            window.getSelection().removeAllRanges();

            const charOffset = getCharOffset(e);
            const anchor = lastClickedRef.current;
            const current = { line: lineIndex, char: charOffset };

            const isReverse = current.line < anchor.line || (current.line === anchor.line && current.char < anchor.char);
            const start = isReverse ? current : anchor;
            const end = isReverse ? anchor : current;

            const result = calcStatsFromRange(start, end);
            setStats(result);
            setLogicalSelection({ start, end });
            setNativeActive(null);

            requestAnimationFrame(() => {
                const ok = applyNativeSelection(start, end);
                setNativeActive(ok);
            });
        } else {
            setLogicalSelection(null);
            setNativeActive(null);
            setStats({ lines: 0, chars: 0, isPartial: false, startLine: 0, endLine: 0 });
            lastClickedRef.current = { line: lineIndex, char: getCharOffset(e) };
        }
    };

    const copyDisabled = stats.lines > 0 && (nativeActive === false || stats.isPartial);

    return (
        <div
            ref={containerRef}
            className="w-full h-full flex flex-col bg-white overflow-hidden outline-none relative"
            tabIndex={0}
        >
            <style>{`
                .native-selection ::selection {
                    background-color: #2563eb !important;
                    color: #ffffff !important;
                }
                .native-selection .line-number::selection {
                    background-color: transparent !important;
                    color: inherit !important;
                }
                .virtual-line:hover .line-number:not(.is-selected):not(.is-fixed):not(.is-pressed) {
                    color: #9333ea;
                }
                .line-number.is-fixed {
                    color: #9333ea;
                }
                .line-number.is-pressed {
                    background-color: rgba(0, 0, 0, 0.06) !important;
                }
            `}</style>

            <div
                ref={parentRef}
                className="native-selection flex-1 overflow-auto relative"
                onContextMenu={handleContentContextMenu}
            >
                <div style={{ height: `${rowVirtualizer.getTotalSize()}px`, width: '100%', position: 'relative' }}>
                    {virtualItems.map((virtualItem) => {
                        const lineIndex = virtualItem.index;
                        let lineText = null;
                        for (const [, blockData] of blocks) {
                            const localIndex = lineIndex - (blockData.startLineNo - 1);
                            if (localIndex >= 0 && localIndex < blockData.lines.length) {
                                lineText = blockData.lines[localIndex];
                                break;
                            }
                        }

                        let isInLogicalSelection = logicalSelection && lineIndex >= logicalSelection.start.line && lineIndex <= logicalSelection.end.line;
                        let sChar = 0, eChar = 0;
                        if (isInLogicalSelection && lineText) {
                            sChar = (lineIndex === logicalSelection.start.line) ? logicalSelection.start.char : 0;
                            eChar = (lineIndex === logicalSelection.end.line) ? logicalSelection.end.char : lineText.length;
                        }

                        return (
                            <div
                                key={virtualItem.key}
                                data-virtual-line="true"
                                data-line-index={lineIndex}
                                className="virtual-line hover:bg-black/[0.02]"
                                onMouseDown={(e) => handleMouseDown(e, lineIndex)}
                                style={{
                                    position: 'absolute', top: 0, left: 0, width: '100%', height: `${virtualItem.size}px`,
                                    transform: `translateY(${virtualItem.start}px)`, display: 'flex',
                                    fontFamily: 'Consolas, monospace', fontSize: '13px', lineHeight: '24px',
                                }}
                            >
                                <div
                                    className={`line-number text-right pr-3 shrink-0 border-r border-[#e0e0e0] mr-3 select-none
                                        ${isInLogicalSelection
                                            ? 'bg-[#f3f4f6] text-[#2563eb] is-selected'
                                            : 'text-[#4a90d9]'
                                        }`}
                                    style={{
                                        width: `${visibleLineNoWidth}px`,
                                        minWidth: `${visibleLineNoWidth}px`,
                                    }}
                                >
                                    {lineIndex + 1}
                                </div>
                                <div className="flex-1 whitespace-pre pr-4 cursor-text select-text">
                                    {lineText !== null ? (
                                        <>
                                            {isInLogicalSelection ? (
                                                <>
                                                    <span>{lineText.slice(0, sChar)}</span>
                                                    <span className="bg-[#f3f4f6] text-[#2563eb]">
                                                        {lineText.slice(sChar, eChar)}
                                                    </span>
                                                    <span>{lineText.slice(eChar)}</span>
                                                </>
                                            ) : (
                                                lineText
                                            )}
                                        </>
                                    ) : (
                                        <span className="text-[#aaa] italic text-xs select-none">{t('fileViewerMore.reading')}</span>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            <SelectionStatsToast
                lines={stats.lines}
                chars={stats.chars}
                startLine={stats.startLine}
                endLine={stats.endLine}
                disabled={copyDisabled}
            />

            {/* 🔥 自定义右键菜单 */}
            {contextMenu && createPortal(
                <div
                    data-viwer-contextmenu="true"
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
                        <span>{t('fileViewerMore.copy')}</span>
                    </button>
                    <button
                        onClick={handleMenuSelectAll}
                        className="w-full flex items-center gap-2 text-left px-3 py-1.5 text-[13px] text-[#333333] hover:bg-[#4a90d9] hover:text-white transition-colors"
                    >
                        <SelectAllIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('fileViewerMore.selectAll')}</span>
                    </button>
                </div>,
                document.body
            )}

            {/* 🔥 已复制浮窗 */}
            {copyToast.message && <CopyToast message={copyToast.message} type={copyToast.type} />}
        </div>
    );
}