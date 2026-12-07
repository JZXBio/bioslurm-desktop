// src/components/Navigate/LocalCodeManager/FileTree/LocalPathBar.jsx
import { useState, useEffect, useRef, useCallback } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import {
    WinDisk,
    WinDesktop,
    WinHome,
    WinDocument,
    WinDownload,
    WinPicture,
    WinMusic,
    WinVideo,
} from '../../../icons/Path';

// ============================================================
// 快捷方式 key → SVG 图标
// ============================================================
const SHORTCUT_SVG = {
    home: WinHome,
    desktop: WinDesktop,
    documents: WinDocument,
    downloads: WinDownload,
    pictures: WinPicture,
    music: WinMusic,
    videos: WinVideo,
    root: WinDisk,
};

// 快捷方式固定顺序
const SHORTCUT_ORDER = [
    'home',
    'desktop',
    'documents',
    'downloads',
    'pictures',
    'music',
    'videos',
];

function LocalPathBar({ rootPath, onNavigate }) {
    const [isEditing, setIsEditing] = useState(false);
    const [editValue, setEditValue] = useState('');
    const inputRef = useRef(null);
    const scrollRef = useRef(null);

    // ============================================================
    // 下拉快捷跳转
    // ============================================================
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);
    const triggerRef = useRef(null);
    const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

    const [drives, setDrives] = useState([]);
    const [shortcuts, setShortcuts] = useState([]);

    // 拉一次驱动器和快捷路径
    useEffect(() => {
        let cancelled = false;
        window.electronAPI.localFsDrivesAndShortcuts().then((res) => {
            if (cancelled) return;
            if (res && res.success) {
                setDrives(res.drives || []);
                setShortcuts(res.shortcuts || []);
            }
        }).catch((e) => {
            console.warn('⚠️ [LocalPathBar] 获取磁盘/快捷路径失败:', e.message);
        });
        return () => { cancelled = true; };
    }, []);

    // 路径超长时自动滚到最右端
    useEffect(() => {
        if (isEditing) return;
        const el = scrollRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.scrollLeft = el.scrollWidth - el.clientWidth;
        });
        return () => cancelAnimationFrame(raf);
    }, [isEditing, rootPath]);

    const enterEditMode = useCallback(() => {
        if (!rootPath) return;
        if (isEditing) return;
        setEditValue(rootPath);
        setIsEditing(true);
    }, [rootPath, isEditing]);

    useEffect(() => {
        if (!isEditing) return;
        const el = inputRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.focus();
            const len = el.value.length;
            try {
                el.setSelectionRange(len, len);
            } catch (e) {}
        });
        return () => cancelAnimationFrame(raf);
    }, [isEditing]);

    const cancelEdit = useCallback(() => {
        setIsEditing(false);
        setEditValue('');
    }, []);

    const commitEdit = useCallback(() => {
        let trimmed = editValue.trim();
        setIsEditing(false);
        setEditValue('');
        if (!trimmed) return;
        if (trimmed === rootPath) return;
        onNavigate(trimmed);
    }, [editValue, rootPath, onNavigate]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            commitEdit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            cancelEdit();
        }
    };

    const handleBlur = () => {
        cancelEdit();
    };

    // ============================================================
    // 下拉菜单项（顺序：磁盘 → 快捷访问）
    // ============================================================
    const dropdownItems = (() => {
        const items = [];

        // 磁盘
        for (const d of drives) {
            items.push({
                key: `drive_${d.path}`,
                name: d.name,
                Icon: WinDisk,
                path: d.path,
            });
        }

        // 快捷访问（按固定顺序）
        for (const key of SHORTCUT_ORDER) {
            const sc = shortcuts.find((s) => s.key === key);
            if (sc) {
                items.push({
                    key,
                    name: sc.name,
                    Icon: SHORTCUT_SVG[key],
                    path: sc.path,
                });
            }
        }

        return items;
    })();

    const updateDropdownPosition = useCallback(() => {
        const triggerEl = triggerRef.current;
        if (!triggerEl) return;

        const rect = triggerEl.getBoundingClientRect();
        const dropdownWidth = 260;
        const dropdownMaxHeight = 360;
        const GAP = 4;

        // 🔥 左边界：向上找 data-local-filetree-panel
        //    找不到就退化为视口左边界
        let minLeft = 8;
        const panelEl = triggerEl.closest('[data-local-filetree-panel="true"]');
        if (panelEl) {
            const panelRect = panelEl.getBoundingClientRect();
            minLeft = Math.max(8, panelRect.left);
        }

        // 右边界：视口
        const maxRight = window.innerWidth - 8;

        // 默认：右对齐 trigger
        let left = rect.right - dropdownWidth;

        // 不允许超出右边界
        if (left + dropdownWidth > maxRight) {
            left = maxRight - dropdownWidth;
        }

        // 🔥 不允许超出左边界
        if (left < minLeft) {
            left = minLeft;
        }

        // 竖直方向
        let top = rect.bottom + GAP;
        if (top + dropdownMaxHeight > window.innerHeight - 8) {
            top = Math.max(8, rect.top - dropdownMaxHeight - GAP);
        }

        setDropdownPosition({ top, left });
    }, []);

    useEffect(() => {
        if (!isDropdownOpen) return;

        updateDropdownPosition();

        const handleClickOutside = (e) => {
            if (triggerRef.current && triggerRef.current.contains(e.target)) return;
            if (dropdownRef.current && dropdownRef.current.contains(e.target)) return;
            setIsDropdownOpen(false);
        };

        const handleKey = (e) => {
            if (e.key === 'Escape') setIsDropdownOpen(false);
        };

        const handleResize = () => updateDropdownPosition();

        document.addEventListener('mousedown', handleClickOutside, true);
        document.addEventListener('keydown', handleKey);
        window.addEventListener('resize', handleResize);

        return () => {
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey);
            window.removeEventListener('resize', handleResize);
        };
    }, [isDropdownOpen, updateDropdownPosition]);

    const handleToggleDropdown = (e) => {
        e.stopPropagation();
        setIsDropdownOpen((v) => !v);
    };

    const handleSelectDropdownItem = (item) => {
        setIsDropdownOpen(false);
        if (!item?.path) return;
        if (item.path === rootPath) return;
        onNavigate(item.path);
    };

    // ============================================================
    // 下拉面板（Portal）
    // ============================================================
    const dropdownContent = isDropdownOpen && createPortal(
        <div
            ref={dropdownRef}
            className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0]
                       rounded shadow-2xl py-0 min-w-[240px] max-h-[360px] overflow-y-auto"
            style={{
                top: `${dropdownPosition.top}px`,
                left: `${dropdownPosition.left}px`,
                boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
                scrollbarWidth: 'thin',
                scrollbarColor: '#c0c0c0 transparent',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
        >
            {dropdownItems.length === 0 ? (
                <div className="px-3 py-2 text-xs text-[#888888] select-none">
                    {i18n.t('codeManagerMisc.noJumpTarget')}
                </div>
            ) : (
                dropdownItems.map((item) => {
                    const isActive = item.path === rootPath;
                    const IconComp = item.Icon;
                    return (
                        <button
                            key={item.key}
                            onClick={() => handleSelectDropdownItem(item)}
                            className={`w-full text-left px-3 py-1.5 text-xs
                                       flex items-center gap-2 transition-colors ${
                                isActive
                                    ? 'bg-[#e5f0fa] text-[#4a90d9]'
                                    : 'text-[#333333] hover:bg-[#4a90d9] hover:text-white'
                            }`}
                            title={item.path}
                        >
                            <span className="flex-shrink-0 w-4 h-4 flex items-center justify-center">
                                {IconComp ? (
                                    <IconComp className="w-3.5 h-3.5" />
                                ) : (
                                    <span className="text-xs">📁</span>
                                )}
                            </span>
                            <span className="flex-1 truncate">{item.name}</span>
                            <span className="flex-shrink-0 text-[10px] text-[#999999] truncate max-w-[110px]">
                                {item.path}
                            </span>
                        </button>
                    );
                })
            )}
        </div>,
        document.body
    );

    return (
        <div
            className="flex items-center px-2 py-1 border-b border-[var(--cm-panel-border)] bg-[var(--cm-pathbar-bg)] flex-shrink-0
                       w-full min-w-0 overflow-hidden transition-colors"
        >
            {isEditing ? (
                <input
                    ref={inputRef}
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    className="flex-1 min-w-0 bg-[var(--cm-pathbar-input-bg)] text-[var(--cm-pathbar-input-text)] text-xs
                               border border-[var(--cm-accent)] rounded
                               px-1.5 py-0.5 focus:outline-none"
                    spellCheck={false}
                    autoComplete="off"
                />
            ) : (
                <>
                    <div
                        ref={scrollRef}
                        onClick={enterEditMode}
                        className="flex-1 min-w-0 text-xs text-[var(--cm-pathbar-text)] font-mono
                                   cursor-text whitespace-nowrap overflow-hidden
                                   hover:text-[var(--cm-node-text)] transition-colors
                                   px-1 py-0.5"
                        title={rootPath || i18n.t('codeManagerMisc.noRootPath')}
                    >
                        {rootPath || i18n.t('codeManagerMisc.noRootPath')}
                    </div>

                    {/* 🔥 下拉箭头 */}
                    <button
                        ref={triggerRef}
                        onClick={handleToggleDropdown}
                        className={`flex-shrink-0 w-5 h-5 flex items-center justify-center rounded
                                   transition-colors ${
                            isDropdownOpen
                                ? 'text-[var(--cm-accent)] bg-[var(--cm-accent)]/15'
                                : 'text-[var(--cm-pathbar-text)] hover:text-[var(--cm-node-text)] hover:bg-black/10'
                        }`}
                        title={isDropdownOpen ? i18n.t('finalUi.collapseJump') : i18n.t('finalUi.expandJump')}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            className={`w-3 h-3 transition-transform duration-150 ${
                                isDropdownOpen ? 'rotate-180' : ''
                            }`}
                            fill="currentColor"
                        >
                            <path d="M3.5 5.5l4.5 5 4.5-5z" />
                        </svg>
                    </button>
                </>
            )}

            {dropdownContent}
        </div>
    );
}

export default LocalPathBar;