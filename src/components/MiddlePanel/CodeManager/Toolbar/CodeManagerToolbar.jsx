// src/components/MiddlePanel/CodeManager/Toolbar/CodeManagerToolbar.jsx
import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { FileSettingIcon } from '../../../icons/Server';
import ToolbarTextBtn from './ToolbarTextBtn';
import CodeManagerSettingsPanel from './SettingsPanel/CodeManagerSettingsPanel';
import { KeyboardIcon } from '../../../icons/System';

function CodeManagerToolbar({
    tabsCount = 0,
    hasFile = false,
    onTitleMouseDown,
    onTitleDoubleClick,
    onWindowMinimize,
    onWindowMaximize,
    onWindowClose,
    isWindowMaximized,
    onSave,
    onSaveAll,
    onReload,
    onFind,
    onReplace,
    onGotoLine,
    onOpenShortcuts,
}) {
    const { t } = useTranslation();
    const [settingsOpen, setSettingsOpen] = useState(false);
    const btnRef = useRef(null);
    const panelRef = useRef(null);
    const [panelPos, setPanelPos] = useState({ top: 0, left: 0 });

    const PANEL_WIDTH = 280;
    const PANEL_HEIGHT = 480;

    const computePanelPos = useCallback(() => {
        if (!btnRef.current) return null;
        const rect = btnRef.current.getBoundingClientRect();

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

    const updatePanelPos = useCallback(() => {
        const pos = computePanelPos();
        if (pos) setPanelPos(pos);
    }, [computePanelPos]);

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
            if (btnRef.current && btnRef.current.contains(e.target)) return;
            if (panelRef.current && panelRef.current.contains(e.target)) return;
            setSettingsOpen(false);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setSettingsOpen(false);
        };
        const handleResize = () => updatePanelPos();

        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('keydown', handleKey, true);
        window.addEventListener('resize', handleResize);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [settingsOpen, updatePanelPos]);

    const showActionButtons = tabsCount > 0;

    // ============================================================
    // 🔥 折叠 / 展开 全部
    // ============================================================
    const handleFoldAll = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-codemgr-fold-all'));
    }, []);

    const handleUnfoldAll = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-codemgr-unfold-all'));
    }, []);

    return (
        <>
            <div
                className="flex items-center justify-between h-9 px-3 bg-[var(--cm-toolbar-bg)] border-b border-[var(--cm-border)] flex-shrink-0 select-none cursor-default transition-colors" data-window-titlebar="true"
                onMouseDown={onTitleMouseDown}
                onDoubleClick={onTitleDoubleClick}
            >
                {/* 左侧：标题 */}
                <div className="flex items-center gap-2 text-sm text-[var(--cm-toolbar-text)] min-w-0 flex-shrink-0">
                    <span>{t('codeToolbar.titleRemote')}</span>
                    {tabsCount > 0 && (
                        <span className="text-[var(--cm-toolbar-text-dim)] text-xs">
                            · {t('codeToolbar.filesCount', { count: tabsCount })}
                        </span>
                    )}
                </div>

                {/* 中间：功能按钮 */}
                {showActionButtons ? (
                    <div className="flex items-center gap-0.5 flex-1 justify-center min-w-0 overflow-hidden">
                        <ToolbarTextBtn label={t('codeToolbar.save')} title={t('codeToolbar.saveTitle')} onClick={onSave} />
                        <ToolbarTextBtn label={t('codeToolbar.saveAll')} title={t('codeToolbar.saveAllTitle')} onClick={onSaveAll} />
                        <ToolbarTextBtn
                            label={t('codeToolbar.refresh')}
                            title={t('codeToolbar.refreshTitle')}
                            disabled={!hasFile}
                            onClick={onReload}
                        />

                        {/* 分隔线 1 */}
                        <div className="w-px h-4 bg-[var(--cm-border)] mx-1 flex-shrink-0 no-drag" />

                        <ToolbarTextBtn label={t('codeToolbar.search')} title={t('codeToolbar.searchTitle')} disabled={!hasFile} onClick={onFind} />
                        <ToolbarTextBtn label={t('codeToolbar.replace')} title={t('codeToolbar.replaceTitle')} disabled={!hasFile} onClick={onReplace} />
                        <ToolbarTextBtn label={t('codeToolbar.goto')} title={t('codeToolbar.gotoTitle')} disabled={!hasFile} onClick={onGotoLine} />

                        {/* 🔥 分隔线 2：跳转 与 收起 之间 */}
                        <div className="w-px h-4 bg-[var(--cm-border)] mx-1 flex-shrink-0 no-drag" />

                        {/* 🔥 收起 / 展开全部 */}
                        <ToolbarTextBtn
                            label={t('codeToolbar.collapse')}
                            title={t('codeToolbar.collapseTitle')}
                            disabled={!hasFile}
                            onClick={handleFoldAll}
                        />
                        <ToolbarTextBtn
                            label={t('codeToolbar.expand')}
                            title={t('codeToolbar.expandTitle')}
                            disabled={!hasFile}
                            onClick={handleUnfoldAll}
                        />
                    </div>
                ) : (
                    <div className="flex-1 min-w-0" />
                )}

                {/* 右侧：快捷键 + 设置 + 窗口控制 */}
                <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                    <button
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpenShortcuts?.();
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   text-[var(--cm-toolbar-btn-text)]
                                   hover:text-[var(--cm-toolbar-btn-hover-text)]
                                   hover:bg-[var(--cm-toolbar-btn-hover-bg)]
                                   transition-colors
                                   focus:outline-none focus-visible:outline-none"
                        title={t('codeToolbar.shortcuts')}
                    >
                        <KeyboardIcon className="w-4 h-4" />
                    </button>

                    <button
                        ref={btnRef}
                        onClick={handleToggleSettings}
                        onMouseDown={(e) => e.stopPropagation()}
                        className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${
                            settingsOpen
                                ? 'bg-[var(--cm-accent)] text-white'
                                : 'text-[var(--cm-toolbar-btn-text)] hover:text-[var(--cm-toolbar-btn-hover-text)] hover:bg-[var(--cm-toolbar-btn-hover-bg)]'
                        }`}
                        title={t('codeToolbar.settings')}
                    >
                        <FileSettingIcon className="w-4 h-4" />
                    </button>

                    <button
                        onClick={(e) => { e.stopPropagation(); onWindowMinimize?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   hover:bg-[var(--cm-toolbar-btn-hover-bg)]
                                   text-[var(--cm-toolbar-btn-text)]
                                   hover:text-[var(--cm-toolbar-btn-hover-text)]
                                   transition-colors"
                        title={t('codeToolbar.minimize')}
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                            <rect width="10" height="1" y="4.5" />
                        </svg>
                    </button>

                    <button
                        onClick={(e) => { e.stopPropagation(); onWindowMaximize?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   hover:bg-[var(--cm-toolbar-btn-hover-bg)]
                                   text-[var(--cm-toolbar-btn-text)]
                                   hover:text-[var(--cm-toolbar-btn-hover-text)]
                                   transition-colors"
                        title={isWindowMaximized ? t('codeToolbar.restore') : t('codeToolbar.maximize')}
                    >
                        {isWindowMaximized ? (
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                <rect x="1" y="1" width="8" height="8" />
                                <rect x="0.5" y="0.5" width="6" height="6" />
                            </svg>
                        ) : (
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                                <rect x="0.5" y="0.5" width="9" height="9" />
                            </svg>
                        )}
                    </button>

                    <button
                        onClick={(e) => { e.stopPropagation(); onWindowClose?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   hover:bg-red-600 text-[var(--cm-toolbar-btn-text)]
                                   hover:text-white transition-colors"
                        title={t('codeToolbar.close')}
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
                            <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                            <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                        </svg>
                    </button>
                </div>
            </div>

            {settingsOpen && createPortal(
                <div ref={panelRef}>
                    <CodeManagerSettingsPanel
                        onClose={() => setSettingsOpen(false)}
                        style={{
                            position: 'fixed',
                            top: panelPos.top,
                            left: panelPos.left,
                            zIndex: 9999999,
                        }}
                    />
                </div>,
                document.body
            )}
        </>
    );
}

export default CodeManagerToolbar;