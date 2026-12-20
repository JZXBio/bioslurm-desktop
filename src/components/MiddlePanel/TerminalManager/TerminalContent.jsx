// src/components/MiddlePanel/TerminalManager/TerminalContent.jsx
//
// ⚠️ 本组件不要放在 React.StrictMode 下：
//    StrictMode 会双挂载 effect，导致 xterm 的 onData / onShellData
//    订阅被重复注册和清理，终端白屏。
//
import { useState, useEffect, useRef, useCallback, forwardRef, useImperativeHandle } from 'react';
import i18n from '../../../i18n';
import { createPortal } from 'react-dom';
import { Terminal } from 'xterm';
import { FitAddon } from 'xterm-addon-fit';
import { WebLinksAddon } from 'xterm-addon-web-links';
import { WebglAddon } from 'xterm-addon-webgl';
import useShellContextStore from '../../../store/shellContextStore';
import { useWindowPath } from '../../../store/windowPathStore';
import useTerminalThemeStore, {
    TERMINAL_THEME_LIST,
    isLightTheme,
} from '../../../store/terminalThemeStore';
import { CopyIcon, PasteIcon, SelectAllIcon, ClearIcon } from '../../icons/ContextMenu';
import { FileSettingIcon } from '../../icons/Server';
import 'xterm/css/xterm.css';

const DRAG_THRESHOLD = 5;
const MARKER_OFFSET = -1;
const HIGHLIGHT_BG = '#5a7fa8';
const HIGHLIGHT_FG = '#ffffff';

// 把粘贴内容拆成“可一次发送的 shell 命令组”，避免逐字符等待
function splitPasteGroups(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    const groups = [];
    let i = 0;
    while (i < lines.length) {
        if (!lines[i].trim()) { i += 1; continue; }
        let end = i;
        const first = lines[i];
        const heredoc = first.match(/<<-?\s*(['"]?)([A-Za-z_][\w.-]*)\1/);
        if (heredoc) {
            const delimiter = heredoc[2];
            let j = i + 1;
            while (j < lines.length && lines[j].trim() !== delimiter) j += 1;
            end = Math.min(j, lines.length - 1);
        } else {
            const opener = /^\s*(for|while|until|if|case|select)\b/.test(first)
                ? first.trim().split(/\s+/)[0]
                : (/^\s*[A-Za-z_]\w*\s*\(\s*\)\s*\{/.test(first) || /\{\s*$/.test(first) ? '{' : '');
            if (opener) {
                const closer = opener === 'for' || opener === 'while' || opener === 'until' || opener === 'select'
                    ? 'done'
                    : (opener === 'if' ? 'fi' : (opener === 'case' ? 'esac' : '}'));
                let depth = 1;
                let j = i + 1;
                for (; j < lines.length; j += 1) {
                    const t = lines[j].trim();
                    if (new RegExp(`\\b${opener}\\b`).test(t)) depth += 1;
                    if (new RegExp(`\\b${closer}\\b`).test(t) || (closer === '}' && t === '}')) {
                        depth -= 1;
                        if (depth <= 0) break;
                    }
                }
                end = Math.min(j, lines.length - 1);
            } else if (/\\$/.test(first)) {
                let j = i + 1;
                while (j < lines.length && /\\$/.test(lines[j - 1])) j += 1;
                end = Math.min(j, lines.length - 1);
            }
        }
        groups.push(lines.slice(i, end + 1));
        i = end + 1;
    }
    return groups;
}

function isInteractivePasteGroup(group) {
    const first = String(group?.[0] || '').trim();
    if (!first) return false;
    if (/^(sudo|su|ssh|vim?|nano|less|more|top|htop|watch|read|passwd|screen|tmux)\b/i.test(first)) return true;
    if (/^cat\s*>>?/.test(first)) return true;
    if (/^(python3?|ipython|R|julia)\s*$/i.test(first)) return true;
    if (/^(python3?|ipython|R|julia)\s+-i\b/i.test(first)) return true;
    if (/^tail\s+-f\b/i.test(first)) return true;
    if (/^docker\s+exec\s+-it\b/i.test(first)) return true;
    return false;
}
const HIGHLIGHT_DURATION = 5000;

const INPUT_LINE_LAYER = 'bottom';

// ============================================================
// alt buffer 相关常量
// ============================================================
const ALT_ENTER_CODES = [1049, 47, 1047];
const ALT_EXIT_CODES = [1049, 47, 1047];

// ============================================================
// 兼容新旧 xterm：设置 option
// ============================================================
function applyTermOption(term, key, value) {
    if (!term) return;
    try {
        if (typeof term.setOption === 'function') {
            term.setOption(key, value);
        } else if (term.options) {
            term.options[key] = value;
        }
    } catch (e) {
        console.warn(`⚠️ applyTermOption(${key}) 失败:`, e.message);
    }
}

// ============================================================
// 强制重绘整个可视区
// ============================================================
function forceRedrawTerm(term) {
    if (!term) return;
    try { term.refresh(0, term.rows - 1); } catch (_) {}
    try { term.renderer?.clear?.(); } catch (_) {}
    try {
        term.clearTextureAtlas?.();
        term.refresh(0, term.rows - 1);
    } catch (_) {}
}

// ============================================================
// WebGL 渲染器清理 / 回退
//   - 正常销毁：只释放 addon，不再触发重绘
//   - WebGL 不可用 / 初始化失败 / context lost：释放 addon，
//     xterm 会通过 addon.dispose() 自动切回默认 DOM 渲染器
// ============================================================
function disposeWebglRenderer(term, redraw = false) {
    if (!term) return;

    const addon = term.__bioslurmWebglAddon || null;
    const lossSub = term.__bioslurmWebglContextLossSub || null;
    term.__bioslurmWebglAddon = null;
    term.__bioslurmWebglContextLossSub = null;

    try { lossSub?.dispose?.(); } catch (_) {}
    if (!addon) return;

    try {
        // xterm-addon-webgl 的 dispose 会把 renderer 切回默认渲染器
        addon.dispose();
    } catch (e) {
        console.warn('⚠️ WebGL addon 释放失败:', e?.message || e);
    }

    if (redraw) {
        try { term.refresh(0, Math.max(0, term.rows - 1)); } catch (_) {}
    }
}

// ============================================================
// 深色 / 浅色 输入行底纹
// ============================================================
function getInputLineStyle(isLight) {
    if (isLight) {
        return { bg: '#dbeafe', fg: '#1e3a8a' };
    }
    return { bg: '#39424e', fg: '#ffffff' };
}

function isMarkerAlive(mark) {
    if (!mark || !mark.marker) return false;
    const line = mark.marker.line;
    return typeof line === 'number' && line >= 0;
}

const TerminalContent = forwardRef(({
    terminalId,
    displayNumber,
    sshConnected,
    isActive = true,
    initialCwd = '',
    initialCommand = '',
    initialExecute = false,
    onWindowDragStart,
    onWindowMinimize,
    onWindowMaximize,
    onWindowClose,
    isWindowActive,
    isWindowMaximized,
    onWindowDoubleClick,
    onWindowClick,
    className: _className,
    windowId,
    ...restProps
}, ref) => {
    const terminalRef = useRef(null);
    const term = useRef(null);
    const fitAddon = useRef(null);
    const [isTerminalReady, setIsTerminalReady] = useState(false);
    const [shellReady, setShellReady] = useState(false);
    const [shellError, setShellError] = useState(null);   // 🔥 坑 4：错误态
    const shellCreatedRef = useRef(false);
    const isClosingRef = useRef(false);
    const initialCommandSentRef = useRef(false);

    // 当前 shell 类型 / 来源
    const [shellType, setShellType] = useState('bash');
    const [shellSource, setShellSource] = useState('');
    const [agentMode, setAgentMode] = useState('unknown');
    const [shellRetryKey, setShellRetryKey] = useState(0);
    const [shellTimeoutMs, setShellTimeoutMs] = useState(120000);
    const [forceExecShell, setForceExecShell] = useState(false);
    const [agentSlowPrompt, setAgentSlowPrompt] = useState(false);
    const [agentInitMessage, setAgentInitMessage] = useState('');

    const isDraggingWindowRef = useRef(false);
    const mouseDownPosRef = useRef({ x: 0, y: 0 });

    const cwd = useShellContextStore((s) => s.contexts[terminalId]?.cwd);
    // SSH fallback/exec shells have no OSC shell integration, so cwd would stay
    // stale after the user runs `cd`. Do not expose a misleading path then.
    const isSshFallback = shellSource === 'ssh-fallback';
    useWindowPath(windowId, isSshFallback ? '' : (cwd || ''));

    const [contextMenu, setContextMenu] = useState(null);
    const [hasClipboardText, setHasClipboardText] = useState(false);
    const contextClipboardTextRef = useRef('');
    const menuRef = useRef(null);

    // ============================================================
    // 主题 store
    // ============================================================
    const preset = useTerminalThemeStore((s) => s.preset);
    const fontSize = useTerminalThemeStore((s) => s.fontSize);
    const setPreset = useTerminalThemeStore((s) => s.setPreset);
    const setFontSize = useTerminalThemeStore((s) => s.setFontSize);
    const resetTheme = useTerminalThemeStore((s) => s.reset);
    const getThemeVars = useTerminalThemeStore((s) => s.getThemeVars);

    const isLight = isLightTheme(preset);

    // ============================================================
    // 设置面板开关
    // ============================================================
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [showExecConfirm, setShowExecConfirm] = useState(false);
    const settingsBtnRef = useRef(null);
    const settingsPanelRef = useRef(null);
    const [panelPos, setPanelPos] = useState({ top: 0, left: 0 });

    const PANEL_WIDTH = 260;
    const PANEL_HEIGHT = 320;

    const computePanelPos = useCallback(() => {
        if (!settingsBtnRef.current) return null;
        const rect = settingsBtnRef.current.getBoundingClientRect();

        let left = rect.right - PANEL_WIDTH;
        let top = rect.bottom + 4;

        if (left < 8) left = 8;
        if (left + PANEL_WIDTH > window.innerWidth - 8) {
            left = window.innerWidth - PANEL_WIDTH - 8;
        }
        if (top + PANEL_HEIGHT > window.innerHeight - 8) {
            top = Math.max(8, rect.top - PANEL_HEIGHT - 4);
        }

        return { top, left };
    }, []);

    const handleToggleSettings = (e) => {
        e.stopPropagation();
        if (settingsOpen) {
            setSettingsOpen(false);
            return;
        }
        const pos = computePanelPos();
        if (pos) setPanelPos(pos);
        setSettingsOpen(true);
    };

    useEffect(() => {
        if (!settingsOpen) return;

        const handleClickOutside = (e) => {
            if (settingsBtnRef.current && settingsBtnRef.current.contains(e.target)) return;
            if (settingsPanelRef.current && settingsPanelRef.current.contains(e.target)) return;
            setSettingsOpen(false);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setSettingsOpen(false);
        };
        const handleResize = () => {
            const pos = computePanelPos();
            if (pos) setPanelPos(pos);
        };

        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('keydown', handleKey, true);
        window.addEventListener('resize', handleResize);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [settingsOpen, computePanelPos]);

    // ============================================================
    // alt buffer 状态（零轮询，纯事件驱动）
    // ============================================================
    const altDepthRef = useRef(0);
    const inAltBufferRef = useRef(false);
    const [inAltBuffer, setInAltBuffer] = useState(false);

    const applyAltState = useCallback(() => {
        const alt = altDepthRef.current > 0;
        if (alt !== inAltBufferRef.current) {
            inAltBufferRef.current = alt;
            setInAltBuffer(alt);
        }
    }, []);

    // ============================================================
    // 命令跳转：marker + decoration
    // ============================================================
    const commandMarksRef = useRef([]);
    const currentMarkIndexRef = useRef(-1);
    const currentDecorationRef = useRef(null);
    const highlightTimerRef = useRef(null);
    const lastScrollTopRef = useRef(0);
    const scrollEndTimerRef = useRef(null);
    const lastJumpLineRef = useRef(null);
    const lastPasteRef = useRef({ text: '', at: 0 });
    const pasteQueueRef = useRef([]);
    const pasteWaitingRef = useRef(false);

    const hasJumpedRef = useRef(false);
    const isBrowsingHistoryRef = useRef(false);

    const [activeCommand, setActiveCommand] = useState('');

    const lastSentSizeRef = useRef({ cols: 0, rows: 0 });

    const inputLineDecorationsRef = useRef(new Map());

    useImperativeHandle(ref, () => ({
        focus: () => term.current?.focus(),
        fit: () => fitAddon.current?.fit(),
        write: (data) => term.current?.write(data),
        getTerminalId: () => terminalId,
    }));

    const handleActivateWindow = useCallback(() => {
        if (onWindowClick) onWindowClick();
    }, [onWindowClick]);

    // ============================================================
    // 把 xterm 当前 cols / rows 同步给远端 pty
    // ============================================================
    const syncSizeToRemote = useCallback((force = false) => {
        const t = term.current;
        if (!t) return;

        const cols = t.cols || 0;
        const rows = t.rows || 0;
        if (cols <= 0 || rows <= 0) return;

        const last = lastSentSizeRef.current;
        if (!force && last.cols === cols && last.rows === rows) return;

        lastSentSizeRef.current = { cols, rows };

        try {
            window.electronAPI?.sshResizeShell?.(terminalId, cols, rows);
        } catch (e) {
            console.warn(`⚠️ [TerminalContent ${terminalId}] sshResizeShell 失败:`, e.message);
        }
    }, [terminalId]);

    const clearHighlight = useCallback(() => {
        if (highlightTimerRef.current) {
            clearTimeout(highlightTimerRef.current);
            highlightTimerRef.current = null;
        }
        if (currentDecorationRef.current) {
            try { currentDecorationRef.current.dispose(); } catch (_) {}
            currentDecorationRef.current = null;
        }
    }, []);

    // ============================================================
    // 输入行底纹
    // ============================================================
    const applyInputLineDecoration = useCallback((mark) => {
        const t = term.current;
        if (!t || !mark || !mark.marker) return;
        if (!isMarkerAlive(mark)) return;
        if (inputLineDecorationsRef.current.has(mark.marker)) return;

        const { bg, fg } = getInputLineStyle(isLightTheme(useTerminalThemeStore.getState().preset));

        try {
            const decoration = t.registerDecoration({
                marker: mark.marker,
                x: 0,
                width: t.cols + 1,
                height: 1,
                backgroundColor: bg,
                foregroundColor: fg,
                layer: INPUT_LINE_LAYER,
            });
            inputLineDecorationsRef.current.set(mark.marker, decoration);
        } catch (err) {}
    }, []);

    const pruneInputLineDecorations = useCallback(() => {
        for (const [marker, decoration] of inputLineDecorationsRef.current) {
            if (!isMarkerAlive({ marker })) {
                try { decoration.dispose(); } catch (_) {}
                inputLineDecorationsRef.current.delete(marker);
            }
        }
    }, []);

    const redrawInputLineDecorations = useCallback(() => {
        const t = term.current;
        if (!t) return;
        for (const [marker, decoration] of inputLineDecorationsRef.current) {
            if (!isMarkerAlive({ marker })) {
                try { decoration.dispose(); } catch (_) {}
                inputLineDecorationsRef.current.delete(marker);
                continue;
            }
            try {
                if (typeof decoration.setWidth === 'function') {
                    decoration.setWidth(t.cols + 1);
                }
            } catch (_) {}
        }
    }, []);

    // 进入 vim/less 等备用屏幕时，隐藏 shell 输入行底纹和跳转高亮，
    // 否则这些 decoration 会映射到备用屏幕的行上，出现错位高亮。
    useEffect(() => {
        if (!inAltBuffer) return;
        clearHighlight();
        for (const [, decoration] of inputLineDecorationsRef.current) {
            try { decoration.dispose(); } catch (_) {}
        }
        inputLineDecorationsRef.current.clear();
    }, [inAltBuffer, clearHighlight]);

    // ============================================================
    // 冻结命令标记（防御性）
    // ============================================================
    const getAliveMarks = useCallback(() => {
        return commandMarksRef.current.filter(
            (m) => !m._frozen && isMarkerAlive(m)
        );
    }, []);

    const syncMarkIndexToViewport = useCallback(() => {
        const aliveMarks = getAliveMarks();
        const t = term.current;
        if (!t) {
            currentMarkIndexRef.current = aliveMarks.length;
            return;
        }
        let viewportTop = 0;
        try { viewportTop = t.buffer?.active?.viewportY || 0; } catch (_) {}
        let idx = 0;
        for (let i = 0; i < aliveMarks.length; i += 1) {
            const line = aliveMarks[i]?.marker?.line;
            if (typeof line === 'number' && line <= viewportTop) idx = i + 1;
            else break;
        }
        currentMarkIndexRef.current = idx;
    }, [getAliveMarks]);

    const scrollToMark = useCallback((mark) => {
        const t = term.current;
        if (!t || !mark) return;

        clearHighlight();
        if (!isMarkerAlive(mark)) return;

        try {
            t.scrollToLine(mark.marker.line);
            const decoration = t.registerDecoration({
                marker: mark.marker,
                x: 0,
                width: t.cols + 1,
                height: 1,
                backgroundColor: HIGHLIGHT_BG,
                foregroundColor: HIGHLIGHT_FG,
                layer: 'top',
            });
            currentDecorationRef.current = decoration;
            highlightTimerRef.current = setTimeout(() => {
                clearHighlight();
            }, HIGHLIGHT_DURATION);
            setActiveCommand(mark.command || '');
        } catch (err) {
            console.warn('⚠️ scrollToLine / registerDecoration 失败:', err.message);
        }
    }, [clearHighlight]);

    const jumpToBottom = useCallback(() => {
        if (inAltBufferRef.current) return;
        const t = term.current;
        if (!t) return;
        try { t.scrollToBottom(); } catch (_) {}
        currentMarkIndexRef.current = getAliveMarks().length;
        isBrowsingHistoryRef.current = false;
        hasJumpedRef.current = false;
        lastJumpLineRef.current = null;
        clearHighlight();
        setActiveCommand('');
        t.focus();
    }, [clearHighlight, getAliveMarks]);

    const getViewportTop = useCallback(() => {
        const t = term.current;
        try {
            if (t?.buffer?.active) return t.buffer.active.viewportY || 0;
        } catch (_) {}
        return lastScrollTopRef.current || 0;
    }, []);

    const jumpToRememberedPosition = useCallback(() => {
        if (inAltBufferRef.current) return;
        const t = term.current;
        if (!t) return;
        try {
            const active = t.buffer?.active;
            const target = Math.min(lastScrollTopRef.current || 0, active?.baseY || 0);
            t.scrollToLine(target);
        } catch (_) {}
        isBrowsingHistoryRef.current = true;
        hasJumpedRef.current = false;
        lastJumpLineRef.current = null;
        clearHighlight();
        setActiveCommand('');
        t.focus();
    }, [clearHighlight]);

    const isViewportAtBottom = useCallback(() => {
        const t = term.current;
        try {
            const active = t?.buffer?.active;
            if (!active) return false;
            return active.viewportY >= active.baseY;
        } catch (_) {
            return false;
        }
    }, []);

    const jumpToPrevCommand = useCallback(() => {
        if (inAltBufferRef.current) return;
        const aliveMarks = getAliveMarks();
        const top = getViewportTop();
        const atBottom = isViewportAtBottom();

        // 连续点击时以上一次跳转到的命令为锚点，避免 scrollToLine 不移动视口导致卡住
        const anchor = isBrowsingHistoryRef.current ? lastJumpLineRef.current : null;
        let target = null;
        if (typeof anchor === 'number') {
            for (let i = aliveMarks.length - 1; i >= 0; i -= 1) {
                const line = aliveMarks[i]?.marker?.line;
                if (typeof line === 'number' && line < anchor) {
                    target = aliveMarks[i];
                    break;
                }
            }
        } else if (atBottom && aliveMarks.length > 0) {
            target = aliveMarks[aliveMarks.length - 1];
        } else {
            for (let i = aliveMarks.length - 1; i >= 0; i -= 1) {
                const line = aliveMarks[i]?.marker?.line;
                if (typeof line === 'number' && line <= top) {
                    target = aliveMarks[i];
                    break;
                }
            }
        }
        if (!target) {
            // 已经在最顶部、第一个命令之上：上一条应保持不动，
            // 不能回退到“上次滚动位置”而跳到最后。
            const firstLine = aliveMarks[0]?.marker?.line;
            if ((typeof anchor === 'number' && anchor <= firstLine) || (aliveMarks.length > 0 && typeof firstLine === 'number' && top <= firstLine)) {
                term.current?.focus();
                return;
            }
            jumpToRememberedPosition();
            return;
        }

        isBrowsingHistoryRef.current = true;
        hasJumpedRef.current = true;
        const idx = aliveMarks.indexOf(target);
        currentMarkIndexRef.current = idx >= 0 ? idx : currentMarkIndexRef.current;
        lastJumpLineRef.current = target.marker.line;
        scrollToMark(target);
        term.current?.focus();
    }, [getAliveMarks, getViewportTop, scrollToMark, jumpToRememberedPosition]);

    const jumpToNextCommand = useCallback(() => {
        if (inAltBufferRef.current) return;
        const aliveMarks = getAliveMarks();
        const top = getViewportTop();

        const anchor = isBrowsingHistoryRef.current ? lastJumpLineRef.current : null;
        let target = null;
        if (typeof anchor === 'number') {
            for (let i = 0; i < aliveMarks.length; i += 1) {
                const line = aliveMarks[i]?.marker?.line;
                if (typeof line === 'number' && line > anchor) {
                    target = aliveMarks[i];
                    break;
                }
            }
        } else if (isViewportAtBottom()) {
            // 已经在底部：下一条就是空命令输入处
            lastJumpLineRef.current = null;
            hasJumpedRef.current = false;
            jumpToBottom();
            return;
        } else {
            for (let i = 0; i < aliveMarks.length; i += 1) {
                const line = aliveMarks[i]?.marker?.line;
                if (typeof line === 'number' && line >= top) {
                    target = aliveMarks[i];
                    break;
                }
            }
        }
        if (!target) {
            // 最后一条之后就是空命令输入处
            lastJumpLineRef.current = null;
            hasJumpedRef.current = false;
            jumpToBottom();
            return;
        }

        isBrowsingHistoryRef.current = true;
        hasJumpedRef.current = true;
        const idx = aliveMarks.indexOf(target);
        currentMarkIndexRef.current = idx >= 0 ? idx : currentMarkIndexRef.current;
        lastJumpLineRef.current = target.marker.line;
        scrollToMark(target);
        term.current?.focus();
    }, [getAliveMarks, getViewportTop, scrollToMark, jumpToBottom, isViewportAtBottom]);

    // ============================================================
    // 订阅命令开始事件
    // ============================================================
    useEffect(() => {
        const api = window.electronAPI;
        if (!api) return;

        const handleStart = (data) => {
            if (data?.terminalId !== terminalId) return;
            const t = term.current;
            if (!t) return;
            const cmd = (data?.command || '').trim();
            if (!cmd) return;

            if (inAltBufferRef.current) return;

            const markObj = {
                command: data.command || '',
                cwd: data.cwd || '',
                startedAt: data.startedAt || '',
                marker: null,
                _frozen: false,
            };
            commandMarksRef.current.push(markObj);

            // 立即定位命令第一行：不能依赖固定延迟，否则多行粘贴仍会落到 EOF
            const placeMarker = () => {
                if (term.current !== t) return;
                let offset = MARKER_OFFSET;
                try {
                    const firstLine = String(data?.command || '').split(/\r?\n/)[0].trim();
                    const firstToken = firstLine.split(/\s+/)[0];
                    const active = t.buffer?.active;
                    if (firstLine && active) {
                        const cursorAbs = active.baseY + active.cursorY;
                        let matchedY = -1;
                        for (let y = active.length - 1; y >= 0; y -= 1) {
                            const text = (active.getLine(y)?.translateToString(true) || '').trim();
                            if (!text) continue;
                            if (text === firstLine || text.endsWith(firstLine) || text.includes(firstLine)) {
                                matchedY = y;
                                break;
                            }
                        }
                        // 某些 shell/prompt 会把命令行拆开，退化为按首 token 找提示行
                        if (matchedY < 0 && firstToken) {
                            for (let y = active.length - 1; y >= 0; y -= 1) {
                                const text = (active.getLine(y)?.translateToString(true) || '').trim();
                                if (!text) continue;
                                if (
                                    (text.includes(`$ ${firstToken}`) || text.includes(`# ${firstToken}`))
                                    && /\s/.test(text)
                                ) {
                                    matchedY = y;
                                    break;
                                }
                            }
                        }
                        // 最后兜底：找最近一条带提示符的命令行，绝不落到 EOF/输出行
                        if (matchedY < 0) {
                            for (let y = active.length - 1; y >= 0; y -= 1) {
                                const text = (active.getLine(y)?.translateToString(true) || '').trim();
                                if (/\$\s+\S/.test(text) || /#\s+\S/.test(text)) {
                                    matchedY = y;
                                    break;
                                }
                            }
                        }
                        if (matchedY >= 0) offset = matchedY - cursorAbs;
                    }
                    markObj.marker = t.registerMarker(offset);
                    applyInputLineDecoration(markObj);
                } catch (err) {
                    console.warn('⚠️ registerMarker 失败:', err.message);
                }

                if (!isBrowsingHistoryRef.current) {
                    const aliveMarks = commandMarksRef.current.filter(
                        (m) => !m._frozen && isMarkerAlive(m)
                    );
                    currentMarkIndexRef.current = aliveMarks.length;
                }
            };
            placeMarker();
        };

        // 🔥 坑 2：用返回的取消函数
        const unsubscribe = api.onShellCommandStart?.(handleStart);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            else api.offShellCommandStart?.();
        };
    }, [terminalId, applyInputLineDecoration]);

    // ============================================================
    // 订阅 shell 类型事件
    // ============================================================
    useEffect(() => {
        const api = window.electronAPI;
        if (!api?.onShellReadyWithType) return;
        const handler = (data) => {
            if (data?.terminalId !== terminalId) return;
            if (data.shell) setShellType(data.shell);
        };
        const unsubscribe = api.onShellReadyWithType(handler);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            else api.offShellReadyWithType?.();
        };
    }, [terminalId]);

    // ============================================================
    // alt buffer 冻结/恢复（防御性）
    // ============================================================
    useEffect(() => {
        if (inAltBuffer) {
            commandMarksRef.current.forEach((m) => { m._frozen = true; });
            clearHighlight();
            setActiveCommand('');
            isBrowsingHistoryRef.current = false;
            hasJumpedRef.current = false;
        } else {
            commandMarksRef.current.forEach((m) => { m._frozen = false; });
        }
    }, [inAltBuffer, clearHighlight]);

    // ============================================================
    // 卸载清理
    // ============================================================
    useEffect(() => {
        return () => {
            clearHighlight();
            for (const mark of commandMarksRef.current) {
                try { mark.marker?.dispose?.(); } catch (_) {}
            }
            commandMarksRef.current = [];
            currentMarkIndexRef.current = -1;
            hasJumpedRef.current = false;
            isBrowsingHistoryRef.current = false;
            setActiveCommand('');

            for (const [, decoration] of inputLineDecorationsRef.current) {
                try { decoration.dispose(); } catch (_) {}
            }
            inputLineDecorationsRef.current.clear();
        };
    }, [terminalId, clearHighlight]);

    // ============================================================
    // 点击 / 键盘 / 滚动
    // ============================================================
    useEffect(() => {
        const t = term.current;
        if (!t) return;

        const handleMouseDown = () => {
            if (inAltBufferRef.current) return;
            clearHighlight();
            setActiveCommand('');
            isBrowsingHistoryRef.current = false;
            hasJumpedRef.current = false;
            syncMarkIndexToViewport();
        };
        const handleKey = () => {
            if (inAltBufferRef.current) return;
            clearHighlight();
            setActiveCommand('');
            isBrowsingHistoryRef.current = false;
            hasJumpedRef.current = false;
            syncMarkIndexToViewport();
            // 回车/输入后终端可能自动回到底部，记录这次自动滚动后的位置
            setTimeout(() => {
                try { lastScrollTopRef.current = t.buffer?.active?.viewportY || 0; } catch (_) {}
            }, 0);
        };

        const el = t.element;
        if (el) el.addEventListener('mousedown', handleMouseDown);

        let keyDisposable = null;
        try { keyDisposable = t.onKey(handleKey); } catch (_) {}

        let scrollDisposable = null;
        try {
            scrollDisposable = t.onScroll(() => {
                if (inAltBufferRef.current) return;
                // 手动滚动、上一条/下一条跳转、回车/输入导致的自动滚动都记录，
                // 后一次滚动位置覆盖前一次，保证兜底位置始终是最新可见位置。
                if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
                scrollEndTimerRef.current = setTimeout(() => {
                    try {
                        lastScrollTopRef.current = t.buffer?.active?.viewportY || 0;
                    } catch (_) {}
                }, 120);
                if (isBrowsingHistoryRef.current) return;
                lastJumpLineRef.current = null;
                syncMarkIndexToViewport();
                pruneInputLineDecorations();
            });
        } catch (_) {}

        return () => {
            if (el) el.removeEventListener('mousedown', handleMouseDown);
            try { keyDisposable?.dispose?.(); } catch (_) {}
            try { scrollDisposable?.dispose?.(); } catch (_) {}
            if (scrollEndTimerRef.current) clearTimeout(scrollEndTimerRef.current);
        };
    }, [isTerminalReady, clearHighlight, syncMarkIndexToViewport, pruneInputLineDecorations]);

    // ============================================================
    // 标题栏拖拽
    // ============================================================
    const handleTitleMouseDown = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('select') ||
            e.target.closest('textarea') ||
            e.target.closest('.no-drag')) return;

        handleActivateWindow();
        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
        isDraggingWindowRef.current = false;

        const handleGlobalMouseMove = (moveEvent) => {
            const dx = moveEvent.clientX - mouseDownPosRef.current.x;
            const dy = moveEvent.clientY - mouseDownPosRef.current.y;
            if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
                if (!isDraggingWindowRef.current && onWindowDragStart) {
                    isDraggingWindowRef.current = true;
                    onWindowDragStart(e);
                }
            }
        };
        const handleGlobalMouseUp = () => {
            isDraggingWindowRef.current = false;
            document.removeEventListener('mousemove', handleGlobalMouseMove);
            document.removeEventListener('mouseup', handleGlobalMouseUp);
        };
        document.addEventListener('mousemove', handleGlobalMouseMove);
        document.addEventListener('mouseup', handleGlobalMouseUp);
    }, [onWindowDragStart, handleActivateWindow]);

    const handleTitleDoubleClick = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('.no-drag')) return;
        if (onWindowDoubleClick) onWindowDoubleClick(e);
        else if (onWindowMaximize) onWindowMaximize();
    }, [onWindowDoubleClick, onWindowMaximize]);

    const handleContentDoubleClick = useCallback((e) => {
        e.stopPropagation();
    }, []);

    // 🔥 坑 2：onShellReady 用返回的取消函数
    useEffect(() => {
        const api = window.electronAPI;
        if (!api) return;
        const handleReady = (data) => {
            if (data?.terminalId !== terminalId) return;
            setShellReady(true);
        };
        const unsubscribe = api.onShellReady?.(handleReady);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            else api.offShellReady?.();
        };
    }, [terminalId]);

    // 当前 agent 模式（超时时用于显示“重试 60 秒 / 换至 exec”）
    useEffect(() => {
        let cancelled = false;
        const api = window.electronAPI;
        const handler = (data) => {
            if (data?.mode) setAgentMode(data.mode);
        };
        const unsubscribe = api?.onAgentModeChanged?.(handler);
        api?.sshGetAgentMode?.().then((res) => {
            if (!cancelled && res?.success && res.mode) setAgentMode(res.mode);
        }).catch(() => {});
        return () => {
            cancelled = true;
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, [terminalId]);

    // Agent 在后台初始化时，把当前阶段显示在终端“正在初始化…”下方，
    // 与连接弹窗右侧的阶段提示保持同步。
    useEffect(() => {
        const off = window.electronAPI?.onNodePrepProgress?.((data) => {
            if (!data) return;
            if (data.stage === 'done' || data.stage === 'failed') {
                setAgentInitMessage('');
                return;
            }
            if (data.message) setAgentInitMessage(data.message);
        });
        return () => {
            if (typeof off === 'function') off();
        };
    }, []);

    useEffect(() => {
        if (shellReady) setAgentInitMessage('');
    }, [shellReady]);

    const retryShell = (timeoutMs, toExec) => {
        try { window.electronAPI?.sshCloseShell?.(terminalId); } catch (_) {}
        setShellError(null);
        setShellReady(false);
        setAgentSlowPrompt(false);
        shellCreatedRef.current = false;
        setShellTimeoutMs(timeoutMs);
        setForceExecShell(!!toExec);
        setShellRetryKey((k) => k + 1);
    };

    const confirmExecFallback = () => {
        setShowExecConfirm(false);
        setSettingsOpen(false);
        // 仅当前终端窗口降级，不改变全局 Agent/EXEC 模式
        retryShell(120000, true);
    };

    // 🔥 坑 4：超时不再"强制显示空白"，而是显示错误
    useEffect(() => {
        if (shellReady) return;
        const timer = setTimeout(() => {
            console.warn(`⚠️ [终端 ${terminalId}] shell ready 超时`);
            setShellError((prev) => prev || `SHELL_INIT_TIMEOUT:${Math.round(shellTimeoutMs / 1000)}`);
            setShellReady(true);
        }, shellTimeoutMs);
        return () => clearTimeout(timer);
    }, [shellReady, terminalId, shellTimeoutMs]);

    // Agent 启动超过 20 秒时，允许用户主动放弃并切到 EXEC
    useEffect(() => {
        if (shellReady || shellError || agentMode !== 'agent') {
            setAgentSlowPrompt(false);
            return;
        }
        const timer = setTimeout(() => setAgentSlowPrompt(true), 20000);
        return () => clearTimeout(timer);
    }, [shellReady, shellError, agentMode, terminalId, shellRetryKey]);

    useEffect(() => {
        if (!shellReady) return;
        const timer = setTimeout(() => {
            try { term.current?.focus(); } catch (_) {}
        }, 50);
        return () => clearTimeout(timer);
    }, [shellReady]);

    useEffect(() => {
        if (!shellReady || !sshConnected || !initialCommand || initialCommandSentRef.current) return;
        initialCommandSentRef.current = true;
        const timer = setTimeout(() => {
            window.electronAPI?.sshSendData?.(
                terminalId,
                initialCommand + (initialExecute ? '\r' : '')
            );
        }, 180);
        return () => clearTimeout(timer);
    }, [shellReady, sshConnected, initialCommand, initialExecute, terminalId]);

    useEffect(() => {
        if (!contextMenu) return;
        const handleClickOutside = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) {
                setContextMenu(null);
            }
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setContextMenu(null);
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleClickOutside, true);
            document.addEventListener('keydown', handleKey, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey, true);
        };
    }, [contextMenu]);

    const handleTerminalContextMenu = useCallback(async (e) => {
        e.preventDefault();
        e.stopPropagation();
        let text = '';
        try {
            text = window.electronAPI?.clipboardReadTextSync?.() || '';
            if (!text) {
                const res = await window.electronAPI?.clipboardReadText?.();
                text = res?.text || '';
            }
        } catch (err) {
            text = '';
        }
        contextClipboardTextRef.current = text;
        setHasClipboardText(Boolean(text));
        setContextMenu({ x: e.clientX, y: e.clientY });
    }, []);

    const handleCopy = useCallback(async () => {
        const sel = term.current?.getSelection?.() || '';
        if (sel) {
            try {
                await window.electronAPI?.clipboardWriteText?.(sel);
            } catch (e) {
                console.warn('复制失败:', e);
            }
        }
        setContextMenu(null);
        term.current?.focus?.();
    }, []);

    const isDuplicatePaste = useCallback((text) => {
        const normalized = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        if (!/[\r\n]/.test(normalized)) return false;
        const now = Date.now();
        const prev = lastPasteRef.current;
        if (prev.text === normalized && now - prev.at < 300) return true;
        lastPasteRef.current = { text: normalized, at: now };
        return false;
    }, []);

    const sendNextPasteGroup = useCallback(() => {
        if (pasteWaitingRef.current) return;
        const group = pasteQueueRef.current.shift();
        if (!group || group.length === 0) return;
        pasteWaitingRef.current = true;
        window.electronAPI?.sshSendData?.(terminalId, `${group.join('\r')}\r`);
    }, [terminalId]);

    const enqueuePaste = useCallback((text) => {
        const groups = splitPasteGroups(text);
        if (groups.length === 0) return;

        // 普通多行命令直接一次性发送，不等待 shell integration。
        // 只有包含 sudo/ssh/read 等交互式命令时，才需要排队等待命令结束。
        const interactive = groups.some(isInteractivePasteGroup);
        if (!interactive) {
            const payload = groups.map((lines) => `${lines.join('\r')}\r`).join('');
            window.electronAPI?.sshSendData?.(terminalId, payload);
            return;
        }

        pasteQueueRef.current = groups;
        pasteWaitingRef.current = false;
        sendNextPasteGroup();
    }, [sendNextPasteGroup, terminalId]);

    const cancelPasteQueue = useCallback(() => {
        pasteQueueRef.current = [];
        pasteWaitingRef.current = false;
    }, []);

    // 逐条粘贴：等待上一条真正执行完再发下一条
    useEffect(() => {
        const api = window.electronAPI;
        if (!api?.onShellCommandEnd) return undefined;
        const handler = (data) => {
            if (data?.terminalId !== terminalId) return;
            if (!pasteWaitingRef.current) return;
            pasteWaitingRef.current = false;
            setTimeout(() => sendNextPasteGroup(), 0);
        };
        const unsubscribe = api.onShellCommandEnd(handler);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            else api.offShellCommandEnd?.();
        };
    }, [terminalId, sendNextPasteGroup]);

    const handleClear = useCallback(() => {
        const t = term.current;
        if (!t) return;
        clearHighlight();
        for (const mark of commandMarksRef.current) {
            try { mark.marker?.dispose?.(); } catch (_) {}
        }
        commandMarksRef.current = [];
        currentMarkIndexRef.current = 0;
        lastJumpLineRef.current = null;
        lastScrollTopRef.current = 0;
        hasJumpedRef.current = false;
        isBrowsingHistoryRef.current = false;
        for (const [, decoration] of inputLineDecorationsRef.current) {
            try { decoration.dispose(); } catch (_) {}
        }
        inputLineDecorationsRef.current.clear();
        setActiveCommand('');
        try {
            t.clear();
        } catch (_) {
            try { t.write('\x1b[2J\x1b[H'); } catch (_) {}
        }
        setContextMenu(null);
        t.focus();
    }, [clearHighlight]);

    const handlePaste = useCallback(async () => {
        try {
            let text = contextClipboardTextRef.current;
            contextClipboardTextRef.current = '';
            if (!text) {
                text = window.electronAPI?.clipboardReadTextSync?.() || '';
            }
            if (!text) {
                const res = await window.electronAPI?.clipboardReadText?.();
                text = res?.text || '';
            }
            if (text) {
                // 先恢复终端焦点，再写入，避免右键菜单关闭后输入框尚未获得焦点
                term.current?.focus?.();
                // 统一交给 xterm 的 onData 处理，避免自定义通道和原生 paste 双发
                if (typeof term.current?.paste === 'function') {
                    term.current.paste(text);
                } else {
                    window.electronAPI?.sshSendData?.(terminalId, text);
                }
            }
        } catch (e) {
            console.warn('粘贴失败:', e);
        }
        setContextMenu(null);
        term.current?.focus?.();
    }, [terminalId]);

    // ============================================================
    // 初始化 xterm
    // ============================================================
    useEffect(() => {
        if (!terminalRef.current) return;

        let cancelled = false;
        let rafId = null;
        let t = null;
        let fit = null;
        let tries = 0;

        const initFontSize = useTerminalThemeStore.getState().fontSize;
        const initTheme = useTerminalThemeStore.getState().getThemeVars();

        const tryInit = () => {
            if (cancelled) return;
            tries++;
            if (tries > 120) {
                console.warn(`⚠️ [TerminalContent ${terminalId}] 等待容器尺寸超时`);
                return;
            }

            const el = terminalRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) {
                rafId = requestAnimationFrame(tryInit);
                return;
            }

            try {
                t = new Terminal({
                    cursorBlink: true,
                    fontSize: initFontSize,
                    fontFamily: 'Consolas, "Courier New", monospace',
                    theme: initTheme,
                    scrollback: 10000,
                    allowProposedApi: true,
                    smoothScrollDuration: 150,
                    scrollSensitivity: 1,
                    scrollPastEnd: 0.5,
                });

                fit = new FitAddon();
                t.loadAddon(fit);
                t.loadAddon(new WebLinksAddon());
                t.open(el);

                // ============================================================
                // WebGL 渲染：大量输出时显著降低 CPU / 重排开销
                //   - xterm-addon-webgl 需要 WebGL2；低配机 / 远程桌面 /
                //     GPU 被禁用 / 初始化失败时，必须无损回退默认 DOM 渲染
                //   - 运行中 WebGL context 丢失（驱动重置等）同样回退
                // ============================================================
                let webglAddon = null;
                try {
                    webglAddon = new WebglAddon();
                    t.loadAddon(webglAddon);
                    const lossSub = webglAddon.onContextLoss(() => {
                        if (t.__bioslurmWebglAddon !== webglAddon) return;
                        console.warn(
                            `⚠️ [TerminalContent ${terminalId}] WebGL 上下文丢失，回退默认渲染`
                        );
                        // 延迟到当前事件回调结束后再释放，避免在 xterm 事件派发中重入
                        setTimeout(() => {
                            if (t.__bioslurmWebglAddon === webglAddon) {
                                disposeWebglRenderer(t, true);
                            }
                        }, 0);
                    });
                    t.__bioslurmWebglAddon = webglAddon;
                    t.__bioslurmWebglContextLossSub = lossSub;
                } catch (webglErr) {
                    console.warn(
                        `⚠️ [TerminalContent ${terminalId}] WebGL 渲染不可用，回退默认渲染:`,
                        webglErr?.message || webglErr
                    );
                    if (webglAddon) {
                        // 释放可能已部分注册的 addon（其 dispose 已被 xterm 包装）
                        try { webglAddon.dispose(); } catch (_) {}
                    }
                }

                // xterm 的隐藏输入 textarea 默认带 aria-hidden，但它需要获得焦点，
                // Chrome 会因此报 aria-hidden 焦点警告；移除并补上可访问名称。
                const helperTextarea = el.querySelector('.xterm-helper-textarea');
                if (helperTextarea) {
                    helperTextarea.removeAttribute('aria-hidden');
                    helperTextarea.setAttribute('aria-label', i18n.t('terminalContent.terminal', { id: terminalId }));
                }
            } catch (err) {
                console.error(`❌ [TerminalContent ${terminalId}] xterm 初始化失败:`, err);
                disposeWebglRenderer(t, false);
                try { t?.dispose(); } catch (e) {}
                t = null;
                return;
            }

            if (cancelled) {
                disposeWebglRenderer(t, false);
                try { t.dispose(); } catch (e) {}
                t = null;
                return;
            }

            term.current = t;
            fitAddon.current = fit;

            // ============================================================
            // 🔥 坑 1：Ctrl+C / Ctrl+V 按键处理
            //   - Ctrl+C 有选中 → 复制到剪贴板，不发 \x03
            //   - Ctrl+C 无选中 → 发 \x03（SIGINT，中断当前命令/vim 插入模式）
            //   - Ctrl+V → 不拦截，交给浏览器 paste，xterm onData 会拿到
            //   - Ctrl+Shift+C / Ctrl+Shift+V → 强制复制/粘贴
            // ============================================================
            t.attachCustomKeyEventHandler((e) => {
                if (e.type !== 'keydown') return true;

                const ctrl = e.ctrlKey && !e.altKey && !e.metaKey;
                if (!ctrl) return true;

                const key = (e.key || '').toLowerCase();

                // Ctrl+C
                if (key === 'c') {
                    const sel = t.getSelection();
                    if (sel && sel.length > 0) {
                        // 有选中：复制，不发 SIGINT
                        try {
                            window.electronAPI?.clipboardWriteText?.(sel);
                        } catch (_) {}
                        e.preventDefault();
                        return false;
                    }
                    // 无选中：让 xterm 发 \x03（默认行为）
                    return true;
                }

                // Ctrl+V：shell 模式下走剪贴板粘贴；vim/less 等全屏程序保留原生 ^V
                if (ctrl && !e.shiftKey && key === 'v') {
                    if (inAltBufferRef.current) return true;
                    e.preventDefault();
                    const syncText = window.electronAPI?.clipboardReadTextSync?.() || '';
                    if (syncText) {
                        t.focus();
                        if (typeof t.paste === 'function') t.paste(syncText);
                        else window.electronAPI?.sshSendData?.(terminalId, syncText);
                    } else {
                        window.electronAPI?.clipboardReadText?.().then((res) => {
                            const text = res?.text || '';
                            if (text) {
                                t.focus();
                                if (typeof t.paste === 'function') t.paste(text);
                                else window.electronAPI?.sshSendData?.(terminalId, text);
                            }
                        }).catch(() => {});
                    }
                    return false;
                }

                // Ctrl+Shift+C：强制复制
                if (e.shiftKey && key === 'c') {
                    const sel = t.getSelection();
                    if (sel && sel.length > 0) {
                        try {
                            window.electronAPI?.clipboardWriteText?.(sel);
                        } catch (_) {}
                    }
                    e.preventDefault();
                    return false;
                }

                // Ctrl+Shift+V：强制粘贴（绕过浏览器默认，直接读剪贴板发远端）
                if (e.shiftKey && key === 'v') {
                    e.preventDefault();
                    const syncText = window.electronAPI?.clipboardReadTextSync?.() || '';
                    if (syncText) {
                        t.focus();
                        if (typeof t.paste === 'function') t.paste(syncText);
                        else window.electronAPI?.sshSendData?.(terminalId, syncText);
                    } else {
                        window.electronAPI?.clipboardReadText?.().then((res) => {
                            const text = res?.text || '';
                            if (text) {
                                t.focus();
                                if (typeof t.paste === 'function') t.paste(text);
                                else window.electronAPI?.sshSendData?.(terminalId, text);
                            }
                        }).catch(() => {});
                    }
                    return false;
                }

                return true;
            });

            requestAnimationFrame(() => {
                rafId = null;
                if (cancelled) return;
                if (!term.current || !fitAddon.current) return;
                try { fit.fit(); } catch (e) {}
            });

            // ============================================================
            // 注册 CSI parser handler（alt buffer 事件驱动，零轮询）
            // ============================================================
            try {
                const onAltEnter = (params) => {
                    if (params.some((p) => ALT_ENTER_CODES.includes(p))) {
                        altDepthRef.current += 1;
                        applyAltState();
                    }
                    return false;
                };
                const onAltExit = (params) => {
                    if (params.some((p) => ALT_EXIT_CODES.includes(p))) {
                        altDepthRef.current = Math.max(0, altDepthRef.current - 1);
                        applyAltState();
                    }
                    return false;
                };

                const subH = t.parser.registerCsiHandler({ prefix: '?', final: 'h' }, onAltEnter);
                const subL = t.parser.registerCsiHandler({ prefix: '?', final: 'l' }, onAltExit);
                t.__bioslurmAltSubs = [subH, subL];
            } catch (e) {
                console.warn(`⚠️ [TerminalContent ${terminalId}] 注册 alt parser handler 失败:`, e.message);
            }

            // ============================================================
            // onWriteParsed 兜底（事件驱动，非轮询）
            // ============================================================
            try {
                if (typeof t.onWriteParsed === 'function') {
                    t.__bioslurmWriteParsedSub = t.onWriteParsed(() => {
                        try {
                            const actualAlt = t.buffer?.active?.type === 'alternate';
                            const expectedAlt = altDepthRef.current > 0;
                            if (actualAlt !== expectedAlt) {
                                altDepthRef.current = actualAlt ? 1 : 0;
                                applyAltState();
                            }
                        } catch (_) {}
                    });
                }
            } catch (e) {
                console.warn(`⚠️ [TerminalContent ${terminalId}] onWriteParsed 注册失败:`, e.message);
            }

            const handleWheelCapture = (e) => {
                const container = terminalRef.current;
                if (!container) return;
                const target = e.target;
                if (!(target instanceof Node) || !container.contains(target)) return;

                if (inAltBufferRef.current) return;

                if (e.ctrlKey || e.metaKey) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (e.__bioslurmTerminalWheelHandled) return;
                    e.__bioslurmTerminalWheelHandled = true;
                    if (e.deltaY < 0) jumpToPrevCommand();
                    else if (e.deltaY > 0) jumpToNextCommand();
                    return;
                }

                if (isBrowsingHistoryRef.current) {
                    isBrowsingHistoryRef.current = false;
                    hasJumpedRef.current = false;
                    clearHighlight();
                    setActiveCommand('');
                }
                requestAnimationFrame(() => {
                    syncMarkIndexToViewport();
                });
            };

            window.addEventListener('wheel', handleWheelCapture, {
                capture: true,
                passive: false,
            });
            t.__bioslurmWheelHandler = handleWheelCapture;

            // ============================================================
            // 坑 5：isClosingRef 在 effect 开头重置
            // ============================================================
            isClosingRef.current = false;

            if (sshConnected && !shellCreatedRef.current) {
                shellCreatedRef.current = 'pending';

                let stableCount = 0;
                let lastFitCols = -1;
                let lastFitRows = -1;
                let createSent = false;
                let cancelled2 = false;
                let ro2 = null;

                const doFit = () => {
                    if (cancelled2) return;
                    if (!term.current || !fitAddon.current) return;

                    const containerEl = terminalRef.current;
                    if (!containerEl) return;
                    const r = containerEl.getBoundingClientRect();
                    if (r.width === 0 || r.height === 0) return;

                    try { fitAddon.current.fit(); } catch (_) {}

                    const cols = term.current.cols;
                    const rows = term.current.rows;

                    if (cols === lastFitCols && rows === lastFitRows) {
                        stableCount++;
                    } else {
                        lastFitCols = cols;
                        lastFitRows = rows;
                        stableCount = 1;
                    }

                    if (stableCount >= 3 && !createSent && cols >= 20 && rows >= 5) {
                        createSent = true;
                        lastSentSizeRef.current = { cols, rows };

                        window.electronAPI?.sshCreateShell?.(
                            terminalId, initialCwd, displayNumber, cols, rows,
                            { forceExec: forceExecShell }
                        ).then((result) => {
                            if (!result?.success) {
                                const errMsg = result?.error || i18n.t('terminalContent.unknownError');
                                term.current?.writeln(
                                    `\r\n\x1b[31m❌ ${i18n.t('terminalContent.shellCreateFailed', { error: errMsg })}\x1b[0m\r\n`
                                );
                                setShellError(errMsg);
                                setShellReady(true);
                                createSent = false;
                                return;
                            }

                            if (result.shellType) setShellType(result.shellType);
                            if (result.shellSource) setShellSource(result.shellSource);
                            if (result.mode === 'ssh') setShellReady(true);

                            const forceSync = (delay) => {
                                setTimeout(() => {
                                    if (cancelled2) return;
                                    if (!term.current || !fitAddon.current) return;
                                    try { fitAddon.current.fit(); } catch (_) {}
                                    syncSizeToRemote(true);
                                    redrawInputLineDecorations();
                                }, delay);
                            };
                            forceSync(100);
                            forceSync(400);
                            forceSync(1000);
                        }).catch((err) => {
                            console.error(
                                `❌ [TerminalContent ${terminalId}] createShell 异常:`, err
                            );
                            const errMsg = err.message || i18n.t('terminalContent.shellCreateError', { error: '' });
                            term.current?.writeln(
                                `\r\n\x1b[31m❌ ${i18n.t('terminalContent.shellCreateError', { error: errMsg })}\x1b[0m\r\n`
                            );
                            setShellError(errMsg);
                            setShellReady(true);
                            createSent = false;
                        });
                    }
                };

                const fitDelays = [0, 30, 80, 150, 300, 600, 1000];
                for (const d of fitDelays) {
                    setTimeout(() => doFit(), d);
                }

                if (typeof ResizeObserver !== 'undefined' && terminalRef.current) {
                    ro2 = new ResizeObserver(() => doFit());
                    ro2.observe(terminalRef.current);
                }

                setTimeout(() => {
                    cancelled2 = true;
                    if (ro2) {
                        try { ro2.disconnect(); } catch (_) {}
                    }
                }, 5000);

                t.__bioslurmShellDetector = () => {
                    cancelled2 = true;
                    if (ro2) {
                        try { ro2.disconnect(); } catch (_) {}
                    }
                };
            }

            setIsTerminalReady(true);

            if (!sshConnected) {
                t.writeln(`\x1b[31m⚠️ ${i18n.t('terminalContent.notConnected')}\x1b[0m`);
            }

            t.focus();
        };

        tryInit();

        return () => {
            cancelled = true;
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
            isClosingRef.current = true;

            if (t && t.__bioslurmShellDetector) {
                try { t.__bioslurmShellDetector(); } catch (_) {}
                t.__bioslurmShellDetector = null;
            }
            if (t && t.__bioslurmWheelHandler) {
                window.removeEventListener('wheel', t.__bioslurmWheelHandler, { capture: true });
                t.__bioslurmWheelHandler = null;
            }
            if (t && t.__bioslurmAltSubs) {
                for (const sub of t.__bioslurmAltSubs) {
                    try { sub?.dispose?.(); } catch (_) {}
                }
                t.__bioslurmAltSubs = null;
            }
            if (t && t.__bioslurmWriteParsedSub) {
                try { t.__bioslurmWriteParsedSub?.dispose?.(); } catch (_) {}
                t.__bioslurmWriteParsedSub = null;
            }

            clearHighlight();
            for (const mark of commandMarksRef.current) {
                try { mark.marker?.dispose?.(); } catch (_) {}
            }
            commandMarksRef.current = [];
            currentMarkIndexRef.current = -1;
            hasJumpedRef.current = false;
            isBrowsingHistoryRef.current = false;
            setActiveCommand('');

            for (const [, decoration] of inputLineDecorationsRef.current) {
                try { decoration.dispose(); } catch (_) {}
            }
            inputLineDecorationsRef.current.clear();

            if (t) {
                disposeWebglRenderer(t, false);
                try { t.dispose(); } catch (e) {}
            }
            if (term.current === t) term.current = null;
            if (fitAddon.current === fit) fitAddon.current = null;

            altDepthRef.current = 0;
            inAltBufferRef.current = false;

            setIsTerminalReady(false);
        };
    }, [terminalId, shellRetryKey]);

    // ============================================================
    // 主题变化：实时切换 + 强制重绘
    // ============================================================
    useEffect(() => {
        const t = term.current;
        if (!t) return;

        applyTermOption(t, 'theme', getThemeVars());
        forceRedrawTerm(t);

        const aliveMarks = commandMarksRef.current.filter(isMarkerAlive);
        for (const [, decoration] of inputLineDecorationsRef.current) {
            try { decoration.dispose(); } catch (_) {}
        }
        inputLineDecorationsRef.current.clear();
        for (const mark of aliveMarks) {
            if (!mark._frozen) applyInputLineDecoration(mark);
        }
    }, [preset, getThemeVars, applyInputLineDecoration]);

    // ============================================================
    // 字号变化
    // ============================================================
    useEffect(() => {
        const t = term.current;
        if (!t) return;

        applyTermOption(t, 'fontSize', fontSize);

        try { fitAddon.current?.fit(); } catch (_) {}

        forceRedrawTerm(t);

        syncSizeToRemote(true);
        redrawInputLineDecorations();
    }, [fontSize, syncSizeToRemote, redrawInputLineDecorations]);

    // ============================================================
    // 尺寸变化
    // ============================================================
    useEffect(() => {
        if (!isTerminalReady) return;
        const el = terminalRef.current;
        if (!el) return;

        let cancelled = false;
        let fitRaf = null;

        const doFit = () => {
            if (cancelled) return;
            if (isClosingRef.current) return;
            if (!term.current || !fitAddon.current) return;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) return;
            try { fitAddon.current.fit(); } catch (e) {}
            syncSizeToRemote(false);
            redrawInputLineDecorations();
        };

        const ro = new ResizeObserver(() => {
            if (cancelled) return;
            if (fitRaf) cancelAnimationFrame(fitRaf);
            fitRaf = requestAnimationFrame(() => {
                fitRaf = null;
                doFit();
            });
        });
        ro.observe(el);

        const handleWindowResize = () => {
            if (cancelled) return;
            doFit();
        };
        window.addEventListener('resize', handleWindowResize);

        const initialTimer = setTimeout(() => {
            if (cancelled) return;
            syncSizeToRemote(false);
            redrawInputLineDecorations();
        }, 600);

        return () => {
            cancelled = true;
            if (fitRaf) {
                cancelAnimationFrame(fitRaf);
                fitRaf = null;
            }
            clearTimeout(initialTimer);
            ro.disconnect();
            window.removeEventListener('resize', handleWindowResize);
        };
    }, [isTerminalReady, syncSizeToRemote, redrawInputLineDecorations]);

    // ============================================================
    // SSH 输出（坑 2：用返回的取消函数）
    // ============================================================
    useEffect(() => {
        if (!sshConnected) return;
        const handleData = (data) => {
            if (term.current && !isClosingRef.current) {
                term.current.write(data);
            }
        };
        const unsubscribe = window.electronAPI?.onShellData?.(terminalId, handleData);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
            else window.electronAPI?.offShellData?.(terminalId);
        };
    }, [sshConnected, terminalId, isTerminalReady]);

    // ============================================================
    // 用户输入（坑 3：多行粘贴走 bracketed paste）
    // ============================================================
    useEffect(() => {
        if (!sshConnected) return;
        const t = term.current;
        if (!t) return;
        const onData = t.onData((data) => {
            if (data.length > 1 && /[\r\n]/.test(data)) {
                if (isDuplicatePaste(data)) return;
                cancelPasteQueue();
                enqueuePaste(data);
                return;
            }
            cancelPasteQueue();
            window.electronAPI?.sshSendData?.(terminalId, data);
        });
        return () => {
            try { onData.dispose(); } catch (e) {}
        };
    }, [sshConnected, terminalId, isTerminalReady, shellRetryKey, enqueuePaste, cancelPasteQueue]);

    const handleTerminalClick = () => {
        term.current?.focus();
        handleActivateWindow();
    };

    const cwdShort = cwd
        ? (cwd === '/' ? '/' : cwd.split('/').filter(Boolean).pop() || cwd)
        : '';
    const showCwd = !isSshFallback && !!cwdShort;
    const showShellType = !!shellType && shellType !== 'bash';
    const hasShellSourceBadge =
        shellSource === 'forced'
        || shellSource === 'forced-fallback'
        || shellSource === 'bashrc-exec'
        || shellSource === 'ssh-fallback';
    const showShellStatus = showShellType || hasShellSourceBadge;

    // ============================================================
    // 右键菜单
    // ============================================================
    const renderContextMenu = () => {
        if (!contextMenu) return null;
        const menuWidth = 180;
        const menuHeight = 96;
        let left = contextMenu.x;
        let top = contextMenu.y;
        if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
        if (top + menuHeight > window.innerHeight - 8) top = window.innerHeight - menuHeight - 8;

        const hasSelection = !!term.current?.getSelection?.();

        return createPortal(
            <div
                ref={menuRef}
                data-portal="true"
                className="fixed z-[999999] bg-[#2d2d30] border border-[#3d3d3d]
                           rounded shadow-2xl py-0 select-none"
                style={{
                    left,
                    top,
                    minWidth: `${menuWidth}px`,
                    boxShadow: '0 0 40px rgba(0,0,0,0.45)',
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
            >
                <ContextMenuItem Icon={CopyIcon} onClick={handleCopy} disabled={!hasSelection} hint={hasSelection ? '' : i18n.t('terminalContent.noSelection')}>
                    {i18n.t('terminalContent.copy')}
                </ContextMenuItem>
                <ContextMenuItem Icon={PasteIcon} onClick={handlePaste} disabled={!hasClipboardText} hint={hasClipboardText ? '' : i18n.t('terminalContent.clipboardEmpty')}>
                    {i18n.t('terminalContent.paste')}
                </ContextMenuItem>
                <div className="border-t border-[#3d3d3d] my-0" />
                <ContextMenuItem Icon={SelectAllIcon} onClick={() => { term.current?.selectAll?.(); setContextMenu(null); }}>
                    {i18n.t('terminalContent.selectAll')}
                </ContextMenuItem>
                <div className="border-t border-[#3d3d3d] my-0" />
                <ContextMenuItem Icon={ClearIcon} onClick={handleClear}>
                    {i18n.t('terminalContent.clear')}
                </ContextMenuItem>
            </div>,
            document.body
        );
    };

    const showLoading = sshConnected && !shellReady;
    const isAgentShellTimeout =
        agentMode === 'agent' &&
        typeof shellError === 'string' &&
        shellError.startsWith('SHELL_INIT_TIMEOUT:');

    // ============================================================
    // 外壳配色
    // ============================================================
    const ui = isLight
        ? {
            outerBg: '#f3f3f3',
            titleBg: '#f0f0f0',
            titleBorder: '#d0d0d0',
            titleText: '#333333',
            titleSubText: '#888888',
            btnText: '#555555',
            btnHoverBg: '#d0d0d0',
            btnHoverText: '#1a1a1a',
            divider: '#d0d0d0',
            terminalBg: getThemeVars().background || '#ffffff',
            scrollThumb: 'rgba(0,0,0,0.34)',
            scrollThumbHover: 'rgba(0,0,0,0.54)',
            scrollTrack: 'rgba(0,0,0,0.05)',
        }
        : {
            outerBg: '#1e1e1e',
            titleBg: '#2d2d30',
            titleBorder: '#3d3d3d',
            titleText: '#d4d4d4',
            titleSubText: '#888888',
            btnText: '#a0a0a0',
            btnHoverBg: '#3d3d3d',
            btnHoverText: '#ffffff',
            divider: '#3d3d3d',
            terminalBg: getThemeVars().background || '#1e1e1e',
            scrollThumb: 'rgba(255,255,255,0.38)',
            scrollThumbHover: 'rgba(255,255,255,0.58)',
            scrollTrack: 'rgba(255,255,255,0.06)',
        };

    return (
        <div
            className="flex-1 flex flex-col overflow-hidden h-full"
            style={{ background: ui.outerBg }}
        >
            <div
                className="flex items-center justify-between h-9 px-3 select-none flex-shrink-0 cursor-default" data-window-titlebar="true"
                style={{
                    background: ui.titleBg,
                    borderBottom: `1px solid ${ui.titleBorder}`,
                    color: ui.titleText,
                }}
                onMouseDown={handleTitleMouseDown}
                onDoubleClick={handleTitleDoubleClick}
            >
                <div className="flex items-center gap-2 text-sm min-w-0">
                    <span className="truncate">
                        {i18n.t('terminalContent.terminal', { id: displayNumber ?? terminalId })}
                        {showCwd && (
                            <button
                                type="button"
                                className="ml-2 inline-flex items-center gap-0.5 rounded px-1 py-0.5 -my-0.5
                                           no-drag align-middle hover:bg-white/10 transition-colors"
                                style={{ color: ui.titleSubText }}
                                title={cwd}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    handleActivateWindow();
                                    if (cwd) {
                                        window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
                                            detail: { cwd },
                                        }));
                                    }
                                }}
                            >
                                <svg
                                    viewBox="0 0 16 16"
                                    className="w-3.5 h-3.5 flex-shrink-0"
                                    fill="none"
                                    stroke="currentColor"
                                    strokeWidth="1.25"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    aria-hidden="true"
                                >
                                    <path d="M1.8 4.1h4.2l1.2 1.4h7v6.8c0 .5-.4.9-.9.9H2.7c-.5 0-.9-.4-.9-.9V4.1z" />
                                </svg>
                                <span className="truncate">{cwdShort}</span>
                            </button>
                        )}
                        {showShellStatus && (
                            <span className="ml-2 text-xs" style={{ color: ui.titleSubText }}>
                                {showShellType && shellType}
                                {shellSource === 'forced' && i18n.t('terminalContent.forced')}
                                {shellSource === 'forced-fallback' && i18n.t('terminalContent.fallback')}
                                {shellSource === 'bashrc-exec' && i18n.t('terminalContent.fromBashrc')}
                                {shellSource === 'ssh-fallback' && i18n.t('terminalContent.sshFallback')}
                            </span>
                        )}
                        {inAltBuffer && (
                            <span
                                className="ml-2 text-xs cursor-help"
                                style={{ color: ui.titleSubText }}
                                title={i18n.t('terminalContent.fullscreenTitle')}
                            >
                                · {i18n.t('terminalContent.fullscreen')}
                            </span>
                        )}
                    </span>
                    {activeCommand && !inAltBuffer && (
                        <span
                            className="text-xs ml-2 truncate max-w-[220px]"
                            style={{ color: isLight ? '#1e5b9e' : '#93c5fd' }}
                            title={activeCommand}
                        >
                            ← {activeCommand}
                        </span>
                    )}
                </div>

                <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                    {/* 🔥 全屏程序（vim/less/man/tmux）中，命令跳转按钮 + 分隔线整体隐藏 */}
                    {!inAltBuffer && (
                        <>
                            {[{ key: 'prev', label: i18n.t('terminalContent.prevCmd'), title: i18n.t('terminalContent.prevCmdTitle') }, { key: 'next', label: i18n.t('terminalContent.nextCmd'), title: i18n.t('terminalContent.nextCmdTitle') }, { key: 'latest', label: i18n.t('terminalContent.latest'), title: i18n.t('terminalContent.latestTitle') }]
                                .filter((item) => !(shellSource === 'ssh-fallback' && item.key !== 'latest'))
                                .map((item) => (
                                <button
                                    key={item.key}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleActivateWindow();
                                        if (item.key === 'prev') jumpToPrevCommand();
                                        else if (item.key === 'next') jumpToNextCommand();
                                        else jumpToBottom();
                                    }}
                                    className="px-2 h-6 flex items-center justify-center rounded
                                               text-xs transition-colors whitespace-nowrap"
                                    style={{ color: ui.btnText }}
                                    onMouseEnter={(e) => {
                                        e.currentTarget.style.background = ui.btnHoverBg;
                                        e.currentTarget.style.color = ui.btnHoverText;
                                    }}
                                    onMouseLeave={(e) => {
                                        e.currentTarget.style.background = 'transparent';
                                        e.currentTarget.style.color = ui.btnText;
                                    }}
                                    title={item.title}
                                >
                                    {item.label}
                                </button>
                            ))}

                            <div className="w-px h-4 mx-1" style={{ background: ui.divider }} />
                        </>
                    )}

                    <button
                        ref={settingsBtnRef}
                        onClick={handleToggleSettings}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="w-6 h-6 flex items-center justify-center rounded transition-colors"
                        style={{
                            background: settingsOpen ? '#4a90d9' : 'transparent',
                            color: settingsOpen ? '#ffffff' : ui.btnText,
                        }}
                        onMouseEnter={(e) => {
                            if (settingsOpen) return;
                            e.currentTarget.style.background = ui.btnHoverBg;
                            e.currentTarget.style.color = ui.btnHoverText;
                        }}
                        onMouseLeave={(e) => {
                            if (settingsOpen) return;
                            e.currentTarget.style.background = 'transparent';
                            e.currentTarget.style.color = ui.btnText;
                        }}
                        title={i18n.t('terminalContent.settings')}
                    >
                        <FileSettingIcon className="w-4 h-4" />
                    </button>

                    {[
                        {
                            key: 'min',
                            title: i18n.t('terminalContent.minimize'),
                            onClick: () => onWindowMinimize?.(),
                            icon: (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                                    <rect width="10" height="1" y="4.5" />
                                </svg>
                            ),
                        },
                        {
                            key: 'max',
                            title: isWindowMaximized ? i18n.t('terminalContent.restore') : i18n.t('terminalContent.maximize'),
                            onClick: () => onWindowMaximize?.(),
                            icon: isWindowMaximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="1" y="1" width="8" height="8" />
                                    <rect x="0.5" y="0.5" width="6" height="6" />
                                </svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                    <rect x="0.5" y="0.5" width="9" height="9" />
                                </svg>
                            ),
                        },
                        {
                            key: 'close',
                            title: i18n.t('terminalContent.close'),
                            onClick: () => onWindowClose?.(),
                            icon: (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
                                    <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                                    <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                                </svg>
                            ),
                            isClose: true,
                        },
                    ].map((btn) => (
                        <button
                            key={btn.key}
                            onClick={(e) => {
                                e.stopPropagation();
                                handleActivateWindow();
                                btn.onClick();
                            }}
                            className="w-6 h-6 flex items-center justify-center rounded transition-colors"
                            style={{ color: ui.btnText }}
                            onMouseEnter={(e) => {
                                if (btn.isClose) {
                                    e.currentTarget.style.background = '#dc2626';
                                    e.currentTarget.style.color = '#ffffff';
                                } else {
                                    e.currentTarget.style.background = ui.btnHoverBg;
                                    e.currentTarget.style.color = ui.btnHoverText;
                                }
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'transparent';
                                e.currentTarget.style.color = ui.btnText;
                            }}
                            title={btn.title}
                        >
                            {btn.icon}
                        </button>
                    ))}
                </div>
            </div>

            <div
                className="flex-1 relative overflow-hidden"
                onDoubleClick={handleContentDoubleClick}
            >
                <div
                    ref={terminalRef}
                    className={`w-full h-full overflow-hidden
                               pl-1 pr-1 pt-1 pb-2
                               transition-opacity duration-150
                               ${shellReady ? 'opacity-100' : 'opacity-0'}`}
                    style={{
                        minHeight: 100,
                        background: ui.terminalBg,
                        '--xterm-thumb': ui.scrollThumb,
                        '--xterm-thumb-hover': ui.scrollThumbHover,
                        '--xterm-track': ui.scrollTrack,
                    }}
                    onClick={handleTerminalClick}
                    onContextMenu={handleTerminalContextMenu}
                />

                <style>{`
                    .xterm-viewport::-webkit-scrollbar { width: 16px; height: 16px; }
                    .xterm-viewport::-webkit-scrollbar-track { background: var(--xterm-track); }
                    .xterm-viewport::-webkit-scrollbar-thumb {
                        background: var(--xterm-thumb);
                        border-radius: 0;
                    }
                    .xterm-viewport::-webkit-scrollbar-thumb:hover {
                        background: var(--xterm-thumb-hover);
                    }
                    .xterm-viewport::-webkit-scrollbar-corner { background: var(--xterm-track); }
                `}</style>

                {showLoading && (
                    <div
                        className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none select-none"
                        style={{ background: ui.terminalBg }}
                    >
                        <div className="flex flex-col items-center gap-3">
                            <svg className="animate-spin h-6 w-6 text-blue-400" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                            <span className="text-sm" style={{ color: ui.titleSubText }}>
                                {i18n.t('terminalContent.initializing')}
                            </span>
                            {agentInitMessage && (
                                <span className="text-xs" style={{ color: ui.titleSubText }}>
                                    {agentInitMessage}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {showLoading && agentSlowPrompt && !shellError && (
                    <div className="absolute inset-x-3 top-3 z-20 flex justify-center">
                        <div className="flex items-center gap-3 px-3 py-2 rounded-lg
                                        bg-[#2d2d30]/95 border border-[#4a4a4a]
                                        shadow-lg text-xs text-gray-300">
                            <span>{i18n.t('terminalContent.agentSlow')}</span>
                            <button
                                onClick={() => retryShell(120000, true)}
                                className="px-2 py-1 rounded bg-[#3d6b4a] hover:bg-[#4d8058]
                                           text-white transition-colors"
                            >
                                {i18n.t('terminalContent.backToExec')}
                            </button>
                        </div>
                    </div>
                )}

                {/* 🔥 坑 4：shell 错误提示（覆盖在终端上方，带重试） */}
                {shellError && (
                    <div
                        className="absolute inset-0 flex items-center justify-center z-20 select-none"
                        style={{ background: ui.terminalBg }}
                    >
                        <div className="text-center max-w-[80%]">
                            <div className="text-red-400 text-sm mb-3 break-all">
                                ❌ {shellError.startsWith('SHELL_INIT_TIMEOUT:') ? i18n.t('statusCodes.shellInitTimeout', { seconds: shellError.split(':')[1] }) : shellError}
                            </div>
                            <div className="flex items-center justify-center gap-2">
                                {isAgentShellTimeout ? (
                                    <>
                                        <button
                                            onClick={() => retryShell(120000, false)}
                                            className="px-3 py-1 text-xs bg-[#4a90d9] hover:bg-[#3a7bc8]
                                                       text-white rounded transition-colors"
                                        >
                                            {i18n.t('terminalContent.retry120')}
                                        </button>
                                        <button
                                            onClick={() => retryShell(120000, true)}
                                            className="px-3 py-1 text-xs bg-[#3d6b4a] hover:bg-[#4d8058]
                                                       text-white rounded transition-colors"
                                        >
                                            {i18n.t('terminalContent.switchToExec')}
                                        </button>
                                    </>
                                ) : (
                                    <button
                                        onClick={() => retryShell(120000, false)}
                                        className="px-3 py-1 text-xs bg-[#4a90d9] hover:bg-[#3a7bc8]
                                                   text-white rounded transition-colors"
                                    >
                                        {i18n.t('terminalContent.retry')}
                                    </button>
                                )}
                                <button
                                    onClick={() => {
                                        setShellError(null);
                                        term.current?.focus();
                                    }}
                                    className="px-3 py-1 text-xs bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                               text-gray-300 rounded transition-colors"
                                >
                                    {i18n.t('terminalContent.close')}
                                </button>
                            </div>
                            <div className="text-xs text-gray-500 mt-3">
                                {i18n.t('terminalContent.retryHint')}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {renderContextMenu()}

            {settingsOpen && createPortal(
                <div
                    ref={settingsPanelRef}
                    className="fixed bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl select-none"
                    style={{
                        top: panelPos.top,
                        left: panelPos.left,
                        width: PANEL_WIDTH,
                        boxShadow: '0 10px 50px rgba(0,0,0,0.3)',
                        zIndex: 9999999,
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => { e.stopPropagation(); e.preventDefault(); }}
                >
                    <div className="px-3 py-2">
                        <div className="flex items-center justify-between mb-1.5">
                            <span className="text-xs text-[#777777]">{i18n.t('terminalContent.theme')}</span>
                        </div>
                        <div className="grid grid-cols-2 gap-1.5">
                            {TERMINAL_THEME_LIST.map((t) => {
                                const active = preset === t.value;
                                return (
                                    <button
                                        key={t.value}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setPreset(t.value);
                                        }}
                                        onMouseDown={(e) => e.stopPropagation()}
                                        className={`flex items-center gap-2 px-2 py-1.5 rounded border transition-colors text-left ${
                                            active
                                                ? 'border-[#4a90d9] bg-[#e8f0fe]'
                                                : 'border-[#d0d0d0] bg-white hover:bg-[#f0f0f0]'
                                        }`}
                                        title={t.label}
                                    >
                                        <div className="flex items-center gap-[2px] flex-shrink-0">
                                            {t.swatches.map((c, i) => (
                                                <span
                                                    key={i}
                                                    className="block w-3 h-3 rounded-sm border border-black/10"
                                                    style={{ backgroundColor: c }}
                                                />
                                            ))}
                                        </div>
                                        <span
                                            className={`text-[11px] leading-none truncate ${
                                                active ? 'text-[#4a90d9] font-medium' : 'text-[#666666]'
                                            }`}
                                        >
                                            {t.label}
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    <div className="border-t border-[#d0d0d0]" />

                    <div className="px-3 py-2">
                        <div className="flex items-center justify-between mb-0.5">
                            <span className="text-xs text-[#777777]">{i18n.t('terminalContent.fontSize')}</span>
                            <span className="text-xs text-[#4a90d9] font-medium">{fontSize}px</span>
                        </div>
                        <input
                            type="range"
                            min="8"
                            max="32"
                            step="1"
                            value={fontSize}
                            onChange={(e) => setFontSize(parseInt(e.target.value, 10))}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                            className="w-full h-1 rounded-lg appearance-none cursor-pointer accent-[#4a90d9]"
                            style={{
                                background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(fontSize - 8) / 24 * 100}%, #d0d0d0 ${(fontSize - 8) / 24 * 100}%, #d0d0d0 100%)`,
                            }}
                        />
                    </div>

                    <div className="border-t border-[#d0d0d0]" />

                    <div className="px-3 py-2">
                        <button
                            onClick={resetTheme}
                            onMouseDown={(e) => e.stopPropagation()}
                            className="w-full px-2 py-1.5 text-xs text-[#555555]
                                       bg-[#e8e8e8] hover:bg-[#d8d8d8] rounded transition-colors"
                        >
                            {i18n.t('terminalContent.resetDefault')}
                        </button>
                    </div>

                    {agentMode === 'agent' && !forceExecShell && shellSource !== 'ssh-fallback' && (
                        <>
                            <div className="border-t border-[#d0d0d0]" />
                            <div className="px-3 py-2">
                                <button
                                    onClick={() => setShowExecConfirm(true)}
                                    onMouseDown={(e) => e.stopPropagation()}
                                    className="w-full px-2 py-1.5 text-xs text-[#9d4a4a]
                                               bg-[#f5e8e8] hover:bg-[#ebd4d4] rounded transition-colors"
                                >
                                    {i18n.t('terminalContent.sshDegrade')}
                                </button>
                            </div>
                        </>
                    )}
                </div>,
                document.body
            )}

            {showExecConfirm && createPortal(
                <div className="absolute inset-0 z-[10000000] bg-black/60 flex items-center justify-center">
                    <div className="w-[380px] rounded-lg bg-[#2d2d30] p-5 shadow-2xl">
                        <h3 className="text-sm font-semibold text-gray-200 mb-2">
                            {i18n.t('terminalContent.switchExecTitle')}
                        </h3>
                        <p className="text-xs text-gray-400 leading-relaxed mb-5">
                            {i18n.t('terminalContent.switchMessage')}
                        </p>
                        <div className="flex justify-end gap-2">
                            <button
                                onClick={() => setShowExecConfirm(false)}
                                className="px-3 py-1.5 text-xs rounded bg-[#3d3d3d]
                                           hover:bg-[#4d4d4d] text-gray-300 transition-colors"
                            >
                                {i18n.t('terminalContent.cancel')}
                            </button>
                            <button
                                onClick={confirmExecFallback}
                                className="px-3 py-1.5 text-xs rounded bg-[#9d4a4a]
                                           hover:bg-[#b85555] text-white transition-colors"
                            >
                                {i18n.t('terminalContent.confirmSwitch')}
                            </button>
                        </div>
                    </div>
                </div>,
                document.querySelector('[data-desktop-root="true"]') || document.body
            )}
        </div>
    );
});

TerminalContent.displayName = 'TerminalContent';

function ContextMenuItem({ Icon, onClick, disabled = false, hint = '', children }) {
    return (
        <button
            onClick={onClick}
            disabled={disabled}
            className={`w-full text-left px-3 py-1.5 text-sm transition-colors
                        flex items-center gap-2 ${
                disabled
                    ? 'text-gray-600 cursor-default'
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

export default TerminalContent;
