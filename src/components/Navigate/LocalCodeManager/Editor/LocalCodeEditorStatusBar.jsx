// src/components/Navigate/LocalCodeManager/Editor/LocalCodeEditorStatusBar.jsx
import { memo, useState, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useLocalCodeEditorStore from '../../../../store/localCodeManager/localCodeEditorStore';
import { listLocalFileHistory } from '../../../../services/localCodeFileHistory';
import { monaco } from '../../../../services/monacoService';

// ============================================================
// 语言选项列表
// ============================================================
const LANGUAGE_OPTIONS = [
    { value: 'plaintext',    label: 'Plain Text' },
    { value: 'markdown',     label: 'Markdown' },
    { value: 'javascript',   label: 'JavaScript' },
    { value: 'typescript',   label: 'TypeScript' },
    { value: 'jsx',          label: 'JavaScript JSX' },
    { value: 'tsx',          label: 'TypeScript JSX' },
    { value: 'json',         label: 'JSON' },
    { value: 'html',         label: 'HTML' },
    { value: 'css',          label: 'CSS' },
    { value: 'scss',         label: 'SCSS' },
    { value: 'less',         label: 'Less' },
    { value: 'xml',          label: 'XML' },
    { value: 'yaml',         label: 'YAML' },
    { value: 'ini',          label: 'INI' },
    { value: 'python',       label: 'Python' },
    { value: 'java',         label: 'Java' },
    { value: 'c',            label: 'C' },
    { value: 'cpp',          label: 'C++' },
    { value: 'csharp',       label: 'C#' },
    { value: 'go',           label: 'Go' },
    { value: 'rust',         label: 'Rust' },
    { value: 'php',          label: 'PHP' },
    { value: 'ruby',         label: 'Ruby' },
    { value: 'shell',        label: 'Shell' },
    { value: 'powershell',   label: 'PowerShell' },
    { value: 'sql',          label: 'SQL' },
];

const SORTED_LANGUAGE_OPTIONS = [...LANGUAGE_OPTIONS].sort((a, b) =>
    a.label.localeCompare(b.label, 'en', { sensitivity: 'base' })
);

function getLanguageLabel(value) {
    const opt = LANGUAGE_OPTIONS.find((o) => o.value === value);
    return opt ? opt.label : value;
}

// ============================================================
// 菜单布局常量
// ============================================================
const MENU_COLS = 3;
const MENU_ITEM_W = 100;
const MENU_ITEM_H = 26;
const MENU_PADDING = 8;

const MENU_OFFSET_X = -8;
const MENU_OFFSET_Y = 6;

const ROWS_PER_COL = Math.ceil(SORTED_LANGUAGE_OPTIONS.length / MENU_COLS);

const EOL_OPTIONS = [
    { value: 'LF',   label: 'LF（Unix）' },
    { value: 'CRLF', label: 'CRLF（Windows）' },
];

function LocalCodeEditorStatusBar({ onOpenHistory }) {
    const { t } = useTranslation();
    const status = useLocalCodeEditorStore((s) => s.status);
    const tabs = useLocalCodeEditorStore((s) => s.tabs);
    const activeTabId = useLocalCodeEditorStore((s) => s.activeTabId);
    const updateStatusOptions = useLocalCodeEditorStore((s) => s.updateStatusOptions);

    const activeTab = tabs.find((t) => t.id === activeTabId);
    const hasFile = !!activeTab;
    const activePath = activeTab?.path || '';

    const [copied, setCopied] = useState(false);
    const copiedTimerRef = useRef(null);

    const [historyCount, setHistoryCount] = useState(0);
    const mountedRef = useRef(true);

    // ============================================================
    // 语言切换下拉
    // ============================================================
    const [langMenuOpen, setLangMenuOpen] = useState(false);
    const [langMenuPos, setLangMenuPos] = useState({
        top: 0,
        left: 0,
        width: 0,
        maxHeight: 0,
    });
    const [portalNode, setPortalNode] = useState(null);
    const langBtnRef = useRef(null);
    const langMenuRef = useRef(null);

    // ============================================================
    // 🔥 EOL 切换下拉
    // ============================================================
    const [eolMenuOpen, setEolMenuOpen] = useState(false);
    const [eolMenuPos, setEolMenuPos] = useState({ top: 0, left: 0, width: 0 });
    const [eolPortalNode, setEolPortalNode] = useState(null);
    const eolBtnRef = useRef(null);
    const eolMenuRef = useRef(null);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (copiedTimerRef.current) {
                clearTimeout(copiedTimerRef.current);
            }
        };
    }, []);

    // ============================================================
    // 拉历史份数（本地版无 uuid）
    // ============================================================
    const refreshHistoryCount = useCallback(async () => {
        if (!activePath) {
            setHistoryCount(0);
            return;
        }
        try {
            const res = await listLocalFileHistory(activePath);
            if (!mountedRef.current) return;
            if (res?.success) {
                setHistoryCount((res.records || []).length);
            } else {
                setHistoryCount(0);
            }
        } catch (e) {
            if (!mountedRef.current) return;
            setHistoryCount(0);
        }
    }, [activePath]);

    useEffect(() => {
        refreshHistoryCount();
    }, [refreshHistoryCount, activeTabId]);

    useEffect(() => {
        const handler = (e) => {
            if (!e?.detail?.filePath) {
                refreshHistoryCount();
                return;
            }
            if (e.detail.filePath === activePath) {
                refreshHistoryCount();
            }
        };
        window.addEventListener('bioslurm-local-code-history-changed', handler);
        return () => {
            window.removeEventListener('bioslurm-local-code-history-changed', handler);
        };
    }, [activePath, refreshHistoryCount]);

    // ============================================================
    // 复制路径
    // ============================================================
    const handleCopyPath = useCallback(async () => {
        const path = status.path;
        if (!path) return;

        try {
            await navigator.clipboard.writeText(path);
        } catch (e) {
            try {
                const ta = document.createElement('textarea');
                ta.value = path;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                document.body.removeChild(ta);
            } catch (e2) {
                console.warn('复制路径失败:', e2);
                return;
            }
        }

        setCopied(true);
        if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = setTimeout(() => setCopied(false), 1500);
    }, [status.path]);

    // ============================================================
    // Tab 大小 / 空格切换
    // ============================================================
    const handleTabSizeChange = (e) => {
        const size = parseInt(e.target.value, 10);
        const model = activeTab?.model;
        if (model) {
            model.updateOptions({ tabSize: size });
            updateStatusOptions({ tabSize: size });
        }
    };

    const handleInsertSpacesToggle = () => {
        const model = activeTab?.model;
        if (!model) return;
        const next = !status.insertSpaces;
        model.updateOptions({ insertSpaces: next });
        updateStatusOptions({ insertSpaces: next });
    };

    const handleOpenHistory = useCallback((e) => {
        e.stopPropagation();
        if (!hasFile) return;
        if (typeof onOpenHistory === 'function') {
            onOpenHistory();
        }
    }, [hasFile, onOpenHistory]);

    // ============================================================
    // 🔥 语言下拉：位置计算（根 = data-local-code-manager-root）
    // ============================================================
    const updateLangMenuPos = useCallback(() => {
        const btnEl = langBtnRef.current;
        if (!btnEl) return;

        const rootEl = btnEl.closest('[data-local-code-manager-root="true"]');
        if (!rootEl) {
            console.warn('⚠️ [LocalCodeEditorStatusBar] 未找到 data-local-code-manager-root');
            return null;
        }

        const btnRect = btnEl.getBoundingClientRect();
        const rootRect = rootEl.getBoundingClientRect();

        const btnRightInRoot = btnRect.right - rootRect.left;
        const btnTopInRoot = btnRect.top - rootRect.top;
        const btnBottomInRoot = btnRect.bottom - rootRect.top;

        const menuWidth = MENU_COLS * MENU_ITEM_W + MENU_PADDING * 2;
        const menuHeight = ROWS_PER_COL * MENU_ITEM_H + MENU_PADDING * 2;

        let left = btnRightInRoot + MENU_OFFSET_X - menuWidth;
        let top = btnTopInRoot - MENU_OFFSET_Y - menuHeight;

        const rootW = rootRect.width;
        const rootH = rootRect.height;

        if (left < 8) left = 8;
        if (left + menuWidth > rootW - 8) {
            left = Math.max(8, rootW - menuWidth - 8);
        }

        let actualHeight = menuHeight;
        if (top < 8) {
            top = btnBottomInRoot + MENU_OFFSET_Y;
            if (top + menuHeight > rootH - 8) {
                actualHeight = Math.max(120, rootH - top - 8);
            }
        } else if (top + menuHeight > rootH - 8) {
            top = Math.max(8, rootH - menuHeight - 8);
        }

        setLangMenuPos({
            top,
            left,
            width: menuWidth,
            maxHeight: actualHeight,
        });

        return rootEl;
    }, []);

    const handleToggleLangMenu = (e) => {
        e.stopPropagation();
        if (!hasFile) return;

        if (langMenuOpen) {
            setLangMenuOpen(false);
            return;
        }
        const rootEl = updateLangMenuPos();
        setPortalNode(rootEl || null);
        setLangMenuOpen(true);
    };

    const handleSelectLanguage = useCallback((newLang) => {
        const model = activeTab?.model;
        if (!model) return;

        try {
            if (monaco && monaco.editor && typeof monaco.editor.setModelLanguage === 'function') {
                monaco.editor.setModelLanguage(model, newLang);
            } else {
                model.setLanguage?.(newLang);
            }
            updateStatusOptions({ language: newLang });
        } catch (e) {
            console.warn('⚠️ 切换语言失败:', e);
        }
        setLangMenuOpen(false);
    }, [activeTab, updateStatusOptions]);

    // 外部点击 / Esc 关闭
    useEffect(() => {
        if (!langMenuOpen) return;

        const onDown = (e) => {
            if (langBtnRef.current && langBtnRef.current.contains(e.target)) return;
            if (langMenuRef.current && langMenuRef.current.contains(e.target)) return;
            setLangMenuOpen(false);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') setLangMenuOpen(false);
        };
        const onResize = () => {
            const rootEl = updateLangMenuPos();
            if (rootEl) setPortalNode(rootEl);
        };

        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onResize);
        };
    }, [langMenuOpen, updateLangMenuPos]);

    // ============================================================
    // 🔥 EOL 下拉：位置计算
    // ============================================================
    const updateEolMenuPos = useCallback(() => {
        const btnEl = eolBtnRef.current;
        if (!btnEl) return null;

        const rootEl = btnEl.closest('[data-local-code-manager-root="true"]');
        if (!rootEl) {
            console.warn('⚠️ [LocalCodeEditorStatusBar] 未找到 data-local-code-manager-root');
            return null;
        }

        const btnRect = btnEl.getBoundingClientRect();
        const rootRect = rootEl.getBoundingClientRect();

        const btnRightInRoot = btnRect.right - rootRect.left;
        const btnTopInRoot = btnRect.top - rootRect.top;
        const btnBottomInRoot = btnRect.bottom - rootRect.top;

        const menuWidth = 140;
        const menuHeight = EOL_OPTIONS.length * 28 + 8;

        let left = btnRightInRoot - menuWidth;
        let top = btnTopInRoot - 6 - menuHeight;

        const rootW = rootRect.width;
        const rootH = rootRect.height;

        if (left < 8) left = 8;
        if (left + menuWidth > rootW - 8) {
            left = Math.max(8, rootW - menuWidth - 8);
        }

        if (top < 8) {
            top = btnBottomInRoot + 6;
            if (top + menuHeight > rootH - 8) {
                top = Math.max(8, rootH - menuHeight - 8);
            }
        }

        setEolMenuPos({ top, left, width: menuWidth });
        return rootEl;
    }, []);

    const handleToggleEolMenu = (e) => {
        e.stopPropagation();
        if (!hasFile) return;

        if (eolMenuOpen) {
            setEolMenuOpen(false);
            return;
        }
        const rootEl = updateEolMenuPos();
        setEolPortalNode(rootEl || null);
        setEolMenuOpen(true);
    };

    const handleSelectEol = useCallback((newEol) => {
        const model = activeTab?.model;
        if (!model) return;

        try {
            const targetEol = newEol === 'CRLF' ? '\r\n' : '\n';

            const currentEol = model.getEOL();
            if (currentEol === targetEol) {
                setEolMenuOpen(false);
                return;
            }

            const oldValue = model.getValue();
            const normalized = oldValue
                .replace(/\r\n/g, '\n')
                .replace(/\r/g, '\n');
            const newValue = targetEol === '\n'
                ? normalized
                : normalized.replace(/\n/g, '\r\n');

            model.pushEditOperations(
                [],
                [{
                    range: model.getFullModelRange(),
                    text: newValue,
                }],
                () => null
            );

            model.setEOL(
                targetEol === '\r\n'
                    ? monaco.editor.EndOfLineSequence.CRLF
                    : monaco.editor.EndOfLineSequence.LF
            );

            updateStatusOptions({ eol: newEol });
            console.log('📝 [LocalCodeEditorStatusBar] EOL 切换为:', newEol);
        } catch (e) {
            console.warn('⚠️ 切换 EOL 失败:', e);
        }
        setEolMenuOpen(false);
    }, [activeTab, updateStatusOptions]);

    // EOL 外部点击 / Esc 关闭
    useEffect(() => {
        if (!eolMenuOpen) return;

        const onDown = (e) => {
            if (eolBtnRef.current && eolBtnRef.current.contains(e.target)) return;
            if (eolMenuRef.current && eolMenuRef.current.contains(e.target)) return;
            setEolMenuOpen(false);
        };
        const onKey = (e) => {
            if (e.key === 'Escape') setEolMenuOpen(false);
        };
        const onResize = () => {
            const rootEl = updateEolMenuPos();
            if (rootEl) setEolPortalNode(rootEl);
        };

        document.addEventListener('mousedown', onDown, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('resize', onResize);
        return () => {
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onResize);
        };
    }, [eolMenuOpen, updateEolMenuPos]);

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div className="flex items-center h-7 px-3 bg-[#007acc] text-white text-xs flex-shrink-0 select-none gap-4">
            {/* 路径区 */}
            <div className="flex-1 min-w-0">
                {hasFile ? (
                    <button
                        type="button"
                        onClick={handleCopyPath}
                        title={copied ? t('codeEditorStatusBar.copied') : t('codeEditorStatusBar.clickCopyPath', { path: status.path })}
                        className="group flex items-center gap-1 min-w-0 max-w-full
                                   rounded px-1 py-0.5 -mx-1
                                   hover:bg-white/15 transition-colors
                                   cursor-pointer text-left"
                    >
                        <span className="truncate">{status.path}</span>

                        <span
                            className={`flex-shrink-0 text-[10px] whitespace-nowrap transition-opacity
                                        ${copied ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'}`}
                        >
                            {copied ? t('codeEditorStatusBar.copiedShort') : t('codeEditorStatusBar.copyLabel')}
                        </span>
                    </button>
                ) : (
                    <span className="text-white/70">{t('codeEditorStatusBar.noFileOpen')}</span>
                )}
            </div>

            <div className="flex items-center gap-4 flex-shrink-0">
                {/* 历史版本入口 */}
                <button
                    type="button"
                    onClick={handleOpenHistory}
                    disabled={!hasFile}
                    title={hasFile ? t('codeEditorStatusBar.viewHistoryCount', { count: historyCount }) : t('codeEditorStatusBar.noFileOpen')}
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded
                                transition-colors ${
                        hasFile
                            ? 'hover:bg-white/20 cursor-pointer'
                            : 'opacity-60 cursor-not-allowed'
                    }`}
                >
                    {t('codeEditorStatusBar.historyVersions', { count: historyCount })}
                </button>

                <span title={t('codeEditorStatusBar.cursorPosition')}>{t('codeEditorStatusBar.lineCol', { line: status.line, column: status.column })}</span>
                {status.selectedChars > 0 && (
                    <span title={t('codeEditorStatusBar.selectedCharsTitle')}>
                        {t('codeEditorStatusBar.selectedChars', { count: status.selectedChars })}
                    </span>
                )}

                <span className="flex items-center gap-1">
                    <span>{t('codeEditorStatusBar.tabSize')}</span>
                    <select
                        value={status.tabSize}
                        onChange={handleTabSizeChange}
                        disabled={!hasFile}
                        className="bg-transparent text-white text-xs border-none outline-none cursor-pointer disabled:cursor-not-allowed"
                    >
                        {[2, 4, 8].map((n) => (
                            <option key={n} value={n} className="text-black">{n}</option>
                        ))}
                    </select>
                    <button
                        onClick={handleInsertSpacesToggle}
                        disabled={!hasFile}
                        className="hover:bg-white/20 rounded px-1 transition-colors disabled:cursor-not-allowed"
                    >
                        {status.insertSpaces ? t('codeEditorStatusBar.spaces') : t('codeEditorStatusBar.tab')}
                    </button>
                </span>

                <span title={t('codeEditorStatusBar.encoding')}>
                    {status.encoding}
                </span>

                {/* 🔥 EOL 可点按钮 */}
                <button
                    ref={eolBtnRef}
                    type="button"
                    onClick={handleToggleEolMenu}
                    disabled={!hasFile}
                    title={hasFile
                        ? t('codeEditorStatusBar.toggleEol', { eol: status.eol === 'CRLF' ? t('codeEditorStatusBar.crlfWindows') : t('codeEditorStatusBar.lfUnix') })
                        : t('finalUi.noFileOpen')}
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded
                                transition-colors ${
                        hasFile
                            ? 'hover:bg-white/20 cursor-pointer'
                            : 'opacity-60 cursor-not-allowed'
                    } ${eolMenuOpen ? 'bg-white/20' : ''}`}
                >
                    <span>{status.eol}</span>
                </button>

                {/* 语言选择：可点 */}
                <button
                    ref={langBtnRef}
                    type="button"
                    onClick={handleToggleLangMenu}
                    disabled={!hasFile}
                    title={hasFile ? t('codeEditorStatusBar.toggleLanguage', { language: getLanguageLabel(status.language) }) : t('codeEditorStatusBar.noFileOpen')}
                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded
                                transition-colors ${
                        hasFile
                            ? 'hover:bg-white/20 cursor-pointer'
                            : 'opacity-60 cursor-not-allowed'
                    } ${langMenuOpen ? 'bg-white/20' : ''}`}
                >
                    <span>{getLanguageLabel(status.language)}</span>
                </button>
            </div>

            {/* 🔥 语言下拉面板：portal 到 LocalCodeManager 根 */}
            {langMenuOpen && portalNode && createPortal(
                <div
                    ref={langMenuRef}
                    className="absolute z-[100000] bg-[#252526] border border-[#3d3d3d] rounded shadow-2xl
                               overflow-y-auto"
                    style={{
                        top: `${langMenuPos.top}px`,
                        left: `${langMenuPos.left}px`,
                        width: `${langMenuPos.width}px`,
                        maxHeight: `${langMenuPos.maxHeight}px`,
                        padding: `${MENU_PADDING}px`,
                        boxShadow: '0 10px 40px rgba(0,0,0,0.4)',
                        scrollbarWidth: 'thin',
                        scrollbarColor: '#4a4a4a transparent',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div
                        className="grid"
                        style={{
                            gridTemplateRows: `repeat(${ROWS_PER_COL}, ${MENU_ITEM_H - 4}px)`,
                            gridAutoFlow: 'column',
                            columnGap: '2px',
                            rowGap: '2px',
                        }}
                    >
                        {SORTED_LANGUAGE_OPTIONS.map((opt) => {
                            const isActive = opt.value === status.language;
                            return (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => handleSelectLanguage(opt.value)}
                                    title={opt.label}
                                    className={`text-left px-2 text-xs rounded
                                                transition-colors truncate
                                                flex items-center ${
                                        isActive
                                            ? 'bg-[#4a90d9] text-white'
                                            : 'text-gray-300 hover:bg-[#3d3d3d] hover:text-white'
                                    }`}
                                    style={{ lineHeight: 1.3 }}
                                >
                                    {opt.label}
                                </button>
                            );
                        })}
                    </div>
                </div>,
                portalNode
            )}

            {/* 🔥 EOL 下拉面板：portal 到 LocalCodeManager 根 */}
            {eolMenuOpen && eolPortalNode && createPortal(
                <div
                    ref={eolMenuRef}
                    className="absolute z-[100000] bg-[#252526] border border-[#3d3d3d] rounded shadow-2xl py-0"
                    style={{
                        top: `${eolMenuPos.top}px`,
                        left: `${eolMenuPos.left}px`,
                        width: `${eolMenuPos.width}px`,
                        boxShadow: '0 10px 40px rgba(0,0,0,0.4)',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    {EOL_OPTIONS.map((opt) => {
                        const isActive = opt.value === status.eol;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                onClick={() => handleSelectEol(opt.value)}
                                className={`w-full text-left px-3 py-1.5 text-xs transition-colors ${
                                    isActive
                                        ? 'bg-[#4a90d9] text-white'
                                        : 'text-gray-300 hover:bg-[#3d3d3d] hover:text-white'
                                }`}
                            >
                                {opt.label}
                            </button>
                        );
                    })}
                </div>,
                eolPortalNode
            )}
        </div>
    );
}

export default memo(LocalCodeEditorStatusBar);
