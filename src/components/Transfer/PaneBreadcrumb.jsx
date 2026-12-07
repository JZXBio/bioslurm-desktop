// src/components/Transfer/PaneBreadcrumb.jsx
import { useMemo, useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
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
} from '../icons/Path';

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

function PaneBreadcrumb({
    currentPath,
    onNavigate,
    disabled,
    onBack,
    onRefresh,
    onNewFolder,
    drives = [],
    shortcuts = [],
    compact = false,
}) {
    const { t } = useTranslation();
    // ============================================================
    // 拆分路径
    // ============================================================
    const parts = useMemo(() => {
        if (!currentPath) return [];

        const isWin = /^[A-Za-z]:/.test(currentPath);

        if (isWin) {
            const normalized = currentPath.replace(/\//g, '\\');
            const segments = normalized.split('\\').filter(Boolean);
            const result = [];
            let acc = '';
            for (let i = 0; i < segments.length; i++) {
                if (i === 0) {
                    acc = segments[i] + '\\';
                    result.push({ name: segments[i], path: acc, isDrive: true });
                } else {
                    acc = acc.endsWith('\\') ? acc + segments[i] : acc + '\\' + segments[i];
                    result.push({ name: segments[i], path: acc, isDrive: false });
                }
            }
            return result;
        } else {
            const segments = currentPath.split('/').filter(Boolean);
            const result = [{ name: '/', path: '/', isDrive: true }];
            let acc = '';
            for (const seg of segments) {
                acc += '/' + seg;
                result.push({ name: seg, path: acc, isDrive: false });
            }
            return result;
        }
    }, [currentPath]);

    const isWindows = /^[A-Za-z]:/.test(currentPath || '');
    const isWindowsPlatform =
        isWindows ||
        (currentPath === '' && drives.some((d) => /^[A-Za-z]:/.test(d.path)));
    const isComputerView = isWindowsPlatform && !currentPath;
    const sep = isWindowsPlatform ? '\\' : '/';

    // ============================================================
    // 键入态
    // ============================================================
    const [isEditing, setIsEditing] = useState(false);
    const [editValue, setEditValue] = useState('');
    const inputRef = useRef(null);
    const scrollRef = useRef(null);

    const enterEditMode = useCallback(() => {
        if (disabled) return;
        if (isEditing) return;
        const base = currentPath || '';
        const withSep = base && !base.endsWith(sep) ? base + sep : base;
        setEditValue(withSep);
        setIsEditing(true);
    }, [currentPath, disabled, sep, isEditing]);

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
        if (trimmed.length > 1 && (trimmed.endsWith('/') || trimmed.endsWith('\\'))) {
            trimmed = trimmed.slice(0, -1);
        }
        setIsEditing(false);
        setEditValue('');
        if (!trimmed) return;
        if (trimmed === currentPath) return;
        onNavigate(trimmed);
    }, [editValue, currentPath, onNavigate]);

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

    // 非编辑态：路径超长时自动滚到最右端
    useEffect(() => {
        if (isEditing) return;
        const el = scrollRef.current;
        if (!el) return;
        const raf = requestAnimationFrame(() => {
            el.scrollLeft = el.scrollWidth - el.clientWidth;
        });
        return () => cancelAnimationFrame(raf);
    }, [isEditing, currentPath, parts.length]);

    // ============================================================
    // 下拉菜单
    // ============================================================
    const [isDropdownOpen, setIsDropdownOpen] = useState(false);
    const dropdownRef = useRef(null);
    const triggerRef = useRef(null);
    const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

    const dropdownItems = useMemo(() => {
        const items = [];
    
        if (isWindowsPlatform) {
            // 🔥 磁盘（在前）
            for (const d of drives) {
                items.push({
                    key: `drive_${d.path}`,
                    name: d.name,
                    Icon: WinDisk,
                    path: d.path,
                });
            }
    
            // 🔥 快捷访问（在后，按固定顺序）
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
        } else {
            // 远端（POSIX）分支，不动
            items.push({
                key: 'root',
                name: t('transferChrome.root'),
                Icon: WinDisk,
                path: '/',
            });
    
            const homeShortcut = shortcuts.find((s) => s.key === 'home');
            if (homeShortcut) {
                items.push({
                    key: 'home',
                    name: t('transferChrome.home'),
                    Icon: WinHome,
                    path: homeShortcut.path,
                });
            }
        }
    
        return items;
    }, [isWindowsPlatform, shortcuts, drives]);

    const updateDropdownPosition = useCallback(() => {
        if (!triggerRef.current) return;
        const rect = triggerRef.current.getBoundingClientRect();
        const dropdownWidth = 240;
        const dropdownMaxHeight = 320;

        let left = rect.right - dropdownWidth;
        let top = rect.bottom + 4;

        if (left < 8) left = 8;
        if (left + dropdownWidth > window.innerWidth - 8) {
            left = window.innerWidth - dropdownWidth - 8;
        }
        if (top + dropdownMaxHeight > window.innerHeight - 8) {
            top = Math.max(8, rect.top - dropdownMaxHeight - 4);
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
        if (disabled) return;
        setIsDropdownOpen((v) => !v);
    };

    const handleSelectDropdownItem = (item) => {
        setIsDropdownOpen(false);
        if (!item?.path) return;
        if (item.path === currentPath) return;
        onNavigate(item.path);
    };

    // ============================================================
    // 向上层级
    // ============================================================
    const handleUp = () => {
        if (disabled) return;

        if (isWindowsPlatform) {
            if (parts.length === 0) return;
            if (parts.length <= 1) {
                onNavigate('');
                return;
            }
            const parent = parts[parts.length - 2].path;
            onNavigate(parent);
            return;
        }

        if (parts.length <= 1) return;
        const parent = parts[parts.length - 2].path;
        onNavigate(parent);
    };

    const upDisabled = isWindowsPlatform
        ? disabled || parts.length === 0
        : disabled || parts.length <= 1;

    // ============================================================
    // 下拉面板（Portal）
    // ============================================================
    const dropdownContent = isDropdownOpen && createPortal(
        <div
            ref={dropdownRef}
            className="fixed z-[999999] bg-[#2a2a2d] border border-[#3d3d3d]
                       rounded shadow-2xl py-0 min-w-[220px] max-h-[320px] overflow-y-auto"
            style={{
                top: `${dropdownPosition.top}px`,
                left: `${dropdownPosition.left}px`,
                boxShadow: '0 10px 40px rgba(0,0,0,0.35)',
                scrollbarWidth: 'thin',
                scrollbarColor: 'rgba(255,255,255,0.15) transparent',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
        >
            {dropdownItems.length === 0 ? (
                <div className="px-3 py-2 text-xs text-gray-500 select-none">
                    {t('transferChrome.noJump')}
                </div>
            ) : (
                dropdownItems.map((item) => {
                    const isActive = item.path === currentPath;
                    const IconComp = item.Icon;
                    return (
                        <button
                            key={item.key}
                            onClick={() => handleSelectDropdownItem(item)}
                            className={`w-full text-left px-3 py-1.5 text-xs
                                       flex items-center gap-2 transition-colors ${
                                isActive
                                    ? 'bg-[#2d3d4d] text-[#4a90d9]'
                                    : 'text-gray-300 hover:bg-[#3d3d3d] hover:text-white'
                            }`}
                            title={item.path}
                        >
                            {/* 🔥 自己的 SVG 图标 */}
                            <span className="flex-shrink-0 w-4 h-4 flex items-center justify-center">
                                {IconComp ? (
                                    <IconComp className="w-3.5 h-3.5" />
                                ) : (
                                    <span className="text-xs">📁</span>
                                )}
                            </span>
                            <span className="flex-1 truncate">{item.name}</span>
                            <span className="flex-shrink-0 text-[10px] text-gray-500 truncate max-w-[100px]">
                                {item.path}
                            </span>
                        </button>
                    );
                })
            )}
        </div>,
        document.body
    );

    // ============================================================
    // 工具栏按钮组
    // ============================================================
    const toolbarButtons = (
        <div className="flex items-center gap-0.5 flex-shrink-0">
            {/* 回退 */}
            <button
                onClick={onBack}
                disabled={disabled}
                className={`w-6 h-6 flex items-center justify-center rounded
                           transition-colors ${
                    disabled
                        ? 'text-[#555555] cursor-not-allowed'
                        : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                }`}
                title={t('transferChrome.back')}
            >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="currentColor">
                    <path d="M10 12.5L5.5 8 10 3.5l.8.8L7.1 8l3.7 3.7-.8.8z" />
                </svg>
            </button>

            {/* 刷新 */}
            <button
                onClick={onRefresh}
                disabled={disabled}
                className={`w-6 h-6 flex items-center justify-center rounded
                           transition-colors ${
                    disabled
                        ? 'text-[#555555] cursor-not-allowed'
                        : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                }`}
                title={t('transferChrome.refresh')}
            >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none"
                     stroke="currentColor" strokeWidth="1.5">
                    <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                    <path d="M13.5 2.5V5.5H10.5" />
                </svg>
            </button>

            {/* 新建文件夹 */}
            <button
                onClick={onNewFolder}
                disabled={disabled}
                className={`w-6 h-6 flex items-center justify-center rounded
                           transition-colors ${
                    disabled
                        ? 'text-[#555555] cursor-not-allowed'
                        : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                }`}
                title={t('transferChrome.newFolder')}
            >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none"
                     stroke="currentColor" strokeWidth="1.5">
                    <path d="M1.5 4.5h5l1.5 2h6.5v7h-13z" />
                    <path d="M8 9v3M6.5 10.5h3" />
                </svg>
            </button>

            {/* 向上层级 */}
            <button
                onClick={handleUp}
                disabled={upDisabled}
                className={`w-6 h-6 flex items-center justify-center rounded
                           transition-colors ${
                    upDisabled
                        ? 'text-[#555555] cursor-not-allowed'
                        : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                }`}
                title={t('transferChrome.up')}
            >
                <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="currentColor">
                    <path d="M8 3l5 5-1 1-4-4-4 4-1-1 5-5z" />
                </svg>
            </button>
        </div>
    );

    // ============================================================
    // 面包屑框
    // ============================================================
    const breadcrumbBox = (
        <div
            className="flex-1 flex items-center gap-0.5 min-w-0
                       px-1 py-0.5 bg-[#232326] rounded border border-[#3d3d3d] relative"
            style={{ scrollbarWidth: 'none' }}
        >
            {isEditing ? (
                <input
                    ref={inputRef}
                    type="text"
                    value={editValue}
                    onChange={(e) => setEditValue(e.target.value)}
                    onKeyDown={handleKeyDown}
                    onBlur={handleBlur}
                    className="select-text flex-1 min-w-0 bg-transparent text-xs text-gray-200
                               focus:outline-none px-1 py-0.5"
                    spellCheck={false}
                />
            ) : (
                <>
                    <div
                        ref={scrollRef}
                        className="flex-1 min-w-0 flex items-center gap-0.5 overflow-x-auto"
                        style={{ scrollbarWidth: 'none' }}
                        onClick={(e) => {
                            if (e.target.closest('button')) return;
                            enterEditMode();
                        }}
                    >
                        {isWindowsPlatform && (
                            <button
                                onClick={() => !disabled && onNavigate('')}
                                disabled={disabled}
                                className={`flex items-center gap-1 px-1.5 py-0.5 text-xs rounded
                                           transition-colors flex-shrink-0 ${
                                    isComputerView
                                        ? 'text-[#4a90d9] bg-[#2d3d4d]'
                                        : disabled
                                            ? 'text-[#555555]'
                                            : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                                }`}
                                title={t('transferChrome.thisPC')}
                            >
                                <span>{t('transferChrome.thisPC')}</span>
                            </button>
                        )}

                        {parts.map((part, idx) => {
                            const isLast = idx === parts.length - 1;
                            const showSep = isWindowsPlatform
                                ? true
                                : idx > 0;
                            return (
                                <div key={idx} className="flex items-center flex-shrink-0">
                                    {showSep && (
                                        <span className="text-[#555555] text-xs mx-0.5">
                                            {sep}
                                        </span>
                                    )}
                                    <button
                                        onClick={() => !disabled && onNavigate(part.path)}
                                        disabled={disabled}
                                        className={`flex items-center gap-1 px-1.5 py-0.5 text-xs rounded
                                                   transition-colors max-w-[160px] truncate ${
                                            isLast
                                                ? 'text-[#4a90d9] bg-[#2d3d4d]'
                                                : disabled
                                                    ? 'text-[#555555]'
                                                    : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                                        }`}
                                        title={part.path}
                                        style={{ width: 'auto', minWidth: 0 }}
                                    >
                                        <span className="truncate">{part.name}</span>
                                    </button>
                                </div>
                            );
                        })}

                        <div
                            className="flex-1 min-w-[8px] h-4 cursor-text"
                            title={t('transferChrome.editPath')}
                        />
                    </div>

                    <div
                        className="flex-shrink-0 w-4 h-4 cursor-text"
                        onClick={enterEditMode}
                        title={t('transferChrome.editPath')}
                    />
                </>
            )}
        </div>
    );

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div className={`flex items-center gap-1 px-2 py-1.5
                        bg-[#2a2a2d] flex-shrink-0 overflow-hidden
                        ${compact ? 'flex-col items-stretch' : 'flex-row'}`}>

            {compact ? (
                <>
                    <div className="flex items-center gap-1 w-full">
                        {toolbarButtons}
                    </div>

                    <div className="flex items-center gap-1 w-full">
                        {breadcrumbBox}
                        <button
                            ref={triggerRef}
                            onClick={handleToggleDropdown}
                            disabled={disabled}
                            className={`w-6 h-6 flex items-center justify-center rounded flex-shrink-0
                                       transition-colors ${
                                disabled
                                    ? 'text-[#555555] cursor-not-allowed'
                                    : isDropdownOpen
                                        ? 'text-[#4a90d9] bg-[#2d3d4d]'
                                        : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                            }`}
                            title={isDropdownOpen ? t('transferChrome.collapseJump') : t('transferChrome.expandJump')}
                        >
                            <svg
                                viewBox="0 0 16 16"
                                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                    isDropdownOpen ? 'rotate-180' : ''
                                }`}
                                fill="currentColor"
                            >
                                <path d="M3.5 5.5l4.5 5 4.5-5z" />
                            </svg>
                        </button>
                    </div>
                </>
            ) : (
                <>
                    {toolbarButtons}
                    {breadcrumbBox}

                    <button
                        ref={triggerRef}
                        onClick={handleToggleDropdown}
                        disabled={disabled}
                        className={`w-6 h-6 flex items-center justify-center rounded flex-shrink-0
                                   transition-colors ${
                            disabled
                                ? 'text-[#555555] cursor-not-allowed'
                                : isDropdownOpen
                                    ? 'text-[#4a90d9] bg-[#2d3d4d]'
                                    : 'text-gray-400 hover:text-white hover:bg-[#3d3d3d]'
                        }`}
                        title={isDropdownOpen ? t('transferChrome.collapseJump') : t('transferChrome.expandJump')}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            className={`w-3.5 h-3.5 transition-transform duration-150 ${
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

export default PaneBreadcrumb;