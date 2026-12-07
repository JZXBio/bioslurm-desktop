// src/components/MiddlePanel/CodeManager/FileTree/FileTreeToolbar.jsx
import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useFileTreeStore from '../../../../store/codeManager/fileTreeStore';

// ============================================================
// 通用下拉按钮
// ============================================================
function DropdownBtn({
    icon,
    label,
    disabled,
    children,
}) {
    const [open, setOpen] = useState(false);
    const btnRef = useRef(null);
    const menuRef = useRef(null);
    const [pos, setPos] = useState({ top: 0, left: 0 });

    const updatePos = useCallback(() => {
        if (!btnRef.current) return null;
        const rect = btnRef.current.getBoundingClientRect();
        const menuWidth = 180;
        let left = rect.left;
        let top = rect.bottom + 4;
        if (left + menuWidth > window.innerWidth - 8) {
            left = window.innerWidth - menuWidth - 8;
        }
        if (left < 8) left = 8;
        return { top, left };
    }, []);

    const handleToggle = (e) => {
        e.stopPropagation();
        if (disabled) return;

        if (open) {
            setOpen(false);
            return;
        }

        const next = updatePos();
        if (next) setPos(next);
        setOpen(true);
    };

    useEffect(() => {
        if (!open) return;

        const handleClickOutside = (e) => {
            if (btnRef.current && btnRef.current.contains(e.target)) return;
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            setOpen(false);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setOpen(false);
        };
        const handleResize = () => {
            const next = updatePos();
            if (next) setPos(next);
        };

        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('keydown', handleKey, true);
        window.addEventListener('resize', handleResize);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [open, updatePos]);

    // 🔥 hover 统一：open 或 hover 都用 #3d3d3d 底 + 白字
    const btnClass = disabled
        ? 'text-[var(--cm-tree-toolbar-btn-disabled)] cursor-not-allowed bg-[var(--cm-tree-toolbar-bg)]'
        : open
            ? 'text-white bg-[#3d3d3d]'
            : 'text-[var(--cm-tree-toolbar-btn-text)] bg-[var(--cm-tree-toolbar-bg)] hover:text-white hover:bg-[#3d3d3d]';

    return (
        <>
            <button
                ref={btnRef}
                onClick={handleToggle}
                onMouseDown={(e) => e.stopPropagation()}
                disabled={disabled}
                className={`h-full px-2 flex items-center gap-1 text-xs transition-colors
                            whitespace-nowrap flex-shrink-0 ${btnClass}`}
            >
                <span className="relative top-[1px] flex items-center">
                    {icon}
                </span>
                {label && <span className="whitespace-nowrap">{label}</span>}
            </button>

            {open && createPortal(
                <div
                    ref={menuRef}
                    className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0"
                    style={{ top: pos.top, left: pos.left, minWidth: 180 }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                >
                    {children(() => setOpen(false))}
                </div>,
                document.body
            )}
        </>
    );
}

// ============================================================
// 菜单项
// ============================================================
function MenuItem({ onClick, children, disabled }) {
    return (
        <button
            onClick={(e) => {
                if (disabled) return;
                onClick?.(e);
            }}
            disabled={disabled}
            className={`w-full text-left px-3 py-1.5 text-xs flex items-center gap-2 transition-colors
                        whitespace-nowrap ${
                disabled
                    ? 'text-[#bbbbbb] cursor-not-allowed'
                    : 'text-[#333333] hover:bg-[#4a90d9] hover:text-white'
            }`}
        >
            {children}
        </button>
    );
}

// ============================================================
// 主工具栏
// ============================================================
function FileTreeToolbar({ onNewFile, onNewFolder, onRefresh }) {
    const { t } = useTranslation();
    const rootPath = useFileTreeStore((s) => s.rootPath);
    const goToParent = useFileTreeStore((s) => s.goToParent);
    const expandAll = useFileTreeStore((s) => s.expandAll);
    const collapseAll = useFileTreeStore((s) => s.collapseAll);

    const canGoUp = !!rootPath && rootPath !== '/';
    const hasRoot = !!rootPath;

    const btnBase = 'h-full px-2 flex items-center gap-1 text-xs transition-colors whitespace-nowrap flex-shrink-0';
    // 🔥 hover 统一：hover 用 #3d3d3d 底 + 白字
    const btnEnabled = 'text-[var(--cm-tree-toolbar-btn-text)] bg-[var(--cm-tree-toolbar-bg)] hover:text-white hover:bg-[#3d3d3d]';
    const btnDisabled = 'text-[var(--cm-tree-toolbar-btn-disabled)] cursor-not-allowed bg-[var(--cm-tree-toolbar-bg)]';

    return (
        <div className="flex items-stretch border-b border-[var(--cm-panel-border)] bg-[var(--cm-tree-toolbar-bg)] flex-shrink-0
                        w-full min-w-0 overflow-hidden transition-colors"
             style={{ height: '28px' }}>
            {/* 上一级 */}
            <button
                onClick={goToParent}
                onMouseDown={(e) => e.stopPropagation()}
                disabled={!canGoUp}
                className={`${btnBase} ${canGoUp ? btnEnabled : btnDisabled}`}
            >
                <span className="relative top-[1px] flex items-center whitespace-nowrap">↑</span>
                <span className="whitespace-nowrap">{t('codeFileTree.parentDir')}</span>
            </button>

            {/* 刷新 */}
            <button
                onClick={onRefresh}
                onMouseDown={(e) => e.stopPropagation()}
                disabled={!hasRoot}
                className={`${btnBase} ${hasRoot ? btnEnabled : btnDisabled}`}
            >
                <span className="relative top-[1px] flex items-center whitespace-nowrap">↻</span>
                <span className="whitespace-nowrap">{t('codeFileTree.refresh')}</span>
            </button>

            {/* 新建 */}
            <DropdownBtn
                icon={<span className="whitespace-nowrap">＋</span>}
                label={t('codeFileTree.new')}
                disabled={!hasRoot}
            >
                {(close) => (
                    <>
                        <MenuItem
                            onClick={() => { close(); onNewFile?.(); }}
                        >
                            <span className="whitespace-nowrap">📄</span>
                            <span className="whitespace-nowrap">{t('codeFileTree.newFile')}</span>
                        </MenuItem>
                        <MenuItem
                            onClick={() => { close(); onNewFolder?.(); }}
                        >
                            <span className="whitespace-nowrap">📁</span>
                            <span className="whitespace-nowrap">{t('codeFileTree.newFolder')}</span>
                        </MenuItem>
                    </>
                )}
            </DropdownBtn>

            {/* 视图 */}
            <DropdownBtn
                icon={
                    <svg
                        viewBox="0 0 24 24"
                        className="w-3.5 h-3.5 flex-shrink-0"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="2"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        xmlns="http://www.w3.org/2000/svg"
                    >
                        <path d="M4 4 C4 8, 6 10, 10 10 L18 10" />
                        <polyline points="15 7 18 10 15 13" />
                    </svg>
                }
                label={t('codeFileTree.view')}
                disabled={!hasRoot}
            >
                {(close) => (
                    <>
                        <MenuItem
                            onClick={() => { close(); expandAll(); }}
                        >
                            <span className="whitespace-nowrap">{t('codeFileTree.expandAll')}</span>
                        </MenuItem>
                        <MenuItem
                            onClick={() => { close(); collapseAll(); }}
                        >
                            <span className="whitespace-nowrap">{t('codeFileTree.collapseAll')}</span>
                        </MenuItem>
                    </>
                )}
            </DropdownBtn>
        </div>
    );
}

export default FileTreeToolbar;