// src/components/Navigate/LocalCodeManager/Toolbar/LocalCodeManagerToolbar.jsx
import { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { FileSettingIcon } from '../../../icons/Server';
import ToolbarTextBtn from './ToolbarTextBtn';
import LocalCodeManagerSettingsPanel from './SettingsPanel/LocalCodeManagerSettingsPanel';
import { KeyboardIcon } from '../../../icons/System';

function LocalCodeManagerToolbar({
    tabsCount = 0,
    hasFile = false,
    onSave,
    onSaveAll,
    onReload,
    onFind,
    onReplace,
    onGotoLine,
    onOpenShortcuts,
    onMinimize,
    onClose,
}) {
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
    // 🔥 折叠 / 展开 全部（本地）
    // ============================================================
    const handleFoldAll = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-localcodemgr-fold-all'));
    }, []);

    const handleUnfoldAll = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-localcodemgr-unfold-all'));
    }, []);

    return (
        <>
            <div
                className="flex items-center justify-between h-9 px-3 bg-[var(--cm-toolbar-bg)] border-b border-[var(--cm-border)] flex-shrink-0 select-none cursor-default transition-colors"
            >
                {/* 左侧：标题 */}
                <div className="flex items-center gap-2 text-sm text-[var(--cm-toolbar-text)] min-w-0 flex-shrink-0">
                    <span>本地代码编辑器（Monaco）</span>
                    {tabsCount > 0 && (
                        <span className="text-[var(--cm-toolbar-text-dim)] text-xs">
                            · {tabsCount} 个文件
                        </span>
                    )}
                </div>

                {/* 中间：功能按钮 */}
                {showActionButtons ? (
                    <div className="flex items-center gap-0.5 flex-1 justify-center min-w-0 overflow-hidden">
                        <ToolbarTextBtn label="保存" title="保存 (Ctrl+S)" onClick={onSave} />
                        <ToolbarTextBtn label="全部保存" title="全部保存 (Ctrl+Shift+S)" onClick={onSaveAll} />
                        <ToolbarTextBtn
                            label="刷新"
                            title="重新加载当前文件"
                            disabled={!hasFile}
                            onClick={onReload}
                        />

                        {/* 分隔线 1 */}
                        <div className="w-px h-4 bg-[var(--cm-border)] mx-1 flex-shrink-0 no-drag" />

                        <ToolbarTextBtn label="搜索" title="查找 (Ctrl+F)" disabled={!hasFile} onClick={onFind} />
                        <ToolbarTextBtn label="替换" title="替换 (Ctrl+H)" disabled={!hasFile} onClick={onReplace} />
                        <ToolbarTextBtn label="跳转" title="跳转行 (Ctrl+G)" disabled={!hasFile} onClick={onGotoLine} />

                        {/* 🔥 分隔线 2 */}
                        <div className="w-px h-4 bg-[var(--cm-border)] mx-1 flex-shrink-0 no-drag" />

                        {/* 🔥 收起 / 展开全部 */}
                        <ToolbarTextBtn
                            label="收起"
                            title="收起全部折叠块"
                            disabled={!hasFile}
                            onClick={handleFoldAll}
                        />
                        <ToolbarTextBtn
                            label="展开"
                            title="展开全部折叠块"
                            disabled={!hasFile}
                            onClick={handleUnfoldAll}
                        />
                    </div>
                ) : (
                    <div className="flex-1 min-w-0" />
                )}

                {/* 右侧：快捷键 + 设置 + 最小化 + 关闭 */}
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
                        title="快捷键"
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
                        title="设置"
                    >
                        <FileSettingIcon className="w-4 h-4" />
                    </button>

                    <button
                        onClick={(e) => { e.stopPropagation(); onMinimize?.(); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   hover:bg-[var(--cm-toolbar-btn-hover-bg)]
                                   text-[var(--cm-toolbar-btn-text)]
                                   hover:text-[var(--cm-toolbar-btn-hover-text)]
                                   transition-colors"
                        title="最小化"
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                            <rect width="10" height="1" y="4.5" />
                        </svg>
                    </button>

                    <button
                        onClick={(e) => { e.stopPropagation(); onClose?.(); }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   hover:bg-red-600 text-[var(--cm-toolbar-btn-text)]
                                   hover:text-white transition-colors"
                        title="关闭"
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
                    <LocalCodeManagerSettingsPanel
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

export default LocalCodeManagerToolbar;