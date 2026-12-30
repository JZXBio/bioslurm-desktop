// src/components/MiddlePanel/TaskBar.jsx

import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useShellContextStore from '../../store/shellContextStore';
import useWindowPathStore from '../../store/windowPathStore';
import {
    DndContext,
    DragOverlay,
    PointerSensor,
    KeyboardSensor,
    useSensor,
    useSensors,
    closestCenter,
} from '@dnd-kit/core';
import {
    SortableContext,
    horizontalListSortingStrategy,
    useSortable,
    sortableKeyboardCoordinates,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { restrictToHorizontalAxis } from '@dnd-kit/modifiers';

// Measure monospace path text so the preview popup can shrink to its content
// instead of always reserving a fixed generous width.
let pathMeasureCanvas = null;
function measurePathWidth(text) {
    if (!text) return 0;
    try {
        if (!pathMeasureCanvas) pathMeasureCanvas = document.createElement('canvas');
        const ctx = pathMeasureCanvas.getContext('2d');
        if (!ctx) return text.length * 6.6;
        ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        return ctx.measureText(text).width;
    } catch (_) {
        return text.length * 6.6;
    }
}

function taskbarItemClass(item, extra = '') {
    return `flex items-center gap-1.5 px-3 py-1 rounded text-sm cursor-pointer transition-colors flex-shrink-0 border select-none ${
        item.isActive && !item.isMinimized
            ? 'bg-[#d0d0d0] text-[#1a1a1a] border-[#b0b0b0]'
            : item.isMinimized
                ? 'bg-transparent text-[#888888] border-transparent hover:bg-[#d0d0d0] hover:text-[#333333]'
                : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#d0d0d0] border-transparent'
    } ${extra}`;
}

function TaskbarHoverLabel({ children, align = 'center' }) {
    return (
        <span
            aria-hidden="true"
            data-taskbar-tooltip="true"
            className={`pointer-events-none absolute bottom-full ${
                align === 'right' ? 'right-0' : 'left-1/2 -translate-x-1/2'
            } mb-0.5 whitespace-nowrap rounded bg-[#333333] px-2 py-1 text-xs text-white opacity-0 group-hover:opacity-100 transition-opacity duration-150 z-[100] shadow-lg`}
        >
            {children}
        </span>
    );
}

function TaskbarItemView({
    item,
    displayTitle,
    tooltipTitle,
    renderIcon,
    onClick,
    onContextMenu,
    nodeRef,
    style,
    attributes,
    listeners,
    onHoverStart,
    onHoverEnd,
    overlay = false,
}) {
    return (
        <div
            ref={nodeRef}
            style={style}
            {...attributes}
            {...listeners}
            data-taskbar-item={overlay ? undefined : 'true'}
            data-taskbar-id={overlay ? undefined : item.id}
            aria-label={overlay ? undefined : tooltipTitle}
            className={taskbarItemClass(
                item,
                overlay ? 'shadow-xl ring-1 ring-black/10 cursor-grabbing' : ''
            )}
            onClick={overlay ? undefined : onClick}
            onContextMenu={overlay ? undefined : onContextMenu}
            onMouseEnter={overlay ? undefined : (e) => onHoverStart?.(item, e.currentTarget.getBoundingClientRect())}
            onMouseLeave={overlay ? undefined : () => onHoverEnd?.(item)}
        >
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 select-none">
                {renderIcon(item.icon)}
            </span>
            <span className="max-w-[100px] truncate select-none">
                {displayTitle}
            </span>
        </div>
    );
}

function SortableTaskbarItem(props) {
    const { item } = props;
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id: item.id });

    return (
        <TaskbarItemView
            {...props}
            nodeRef={setNodeRef}
            attributes={attributes}
            listeners={listeners}
            style={{
                transform: CSS.Transform.toString(transform),
                transition,
                zIndex: isDragging ? 20 : undefined,
                opacity: isDragging ? 0 : 1,
            }}
        />
    );
}

const EMPTY_PREVIEW_ITEMS = [];

function TaskBar({
    items = [],
    onItemClick,
    sshConnected,
    onCloseWindow,
    onDuplicateWindow,
    quickApps = [],
    previewExtraItems = EMPTY_PREVIEW_ITEMS,
    onOpenApp,
    onHideApp,
    onMinimizeWindow,
    // 🔥 新增：空位置右键菜单动作
    onCloseAll,
    onMinimizeAll,
    onRestoreAll,
    onOpenDesktopConfig,
    showDesktopMode = false,
    onToggleShowDesktop,
    onReorder,
}) {
    const { t } = useTranslation();
    const windowPaths = useWindowPathStore((s) => s.paths);
    const windowInfos = useWindowPathStore((s) => s.infos);
    const shellContexts = useShellContextStore((s) => s.contexts);
    const [isExpanded, setIsExpanded] = useState(false);
    const [contextMenu, setContextMenu] = useState(null);
    const [itemTooltip, setItemTooltip] = useState(null);
    const menuRef = useRef(null);
    const itemTooltipRef = useRef(null);
    const buttonRef = useRef(null);
    const taskbarRef = useRef(null);
    const taskbarItemsScrollRef = useRef(null);
    const [thumbnailPosition, setThumbnailPosition] = useState({ top: 0, left: 0, width: 0 });
    const [activeId, setActiveId] = useState(null);
    const dragEndedAtRef = useRef(0);
    const sensors = useSensors(
        useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
        useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
    );
    const activeItem = activeId != null
        ? items.find((item) => item.id === activeId) || null
        : null;
    const activeTaskbarId = items.find((item) => item.isActive && !item.isMinimized)?.id ?? null;

    // 窗口项太多时：鼠标滚轮/触控板横向滚动，保留右下角快捷图标固定。
    useEffect(() => {
        const el = taskbarItemsScrollRef.current;
        if (!el) return undefined;
        const handleWheel = (e) => {
            if (el.scrollWidth <= el.clientWidth) return;
            const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (!delta) return;
            e.preventDefault();
            el.scrollLeft += delta;
        };
        el.addEventListener('wheel', handleWheel, { passive: false });
        return () => el.removeEventListener('wheel', handleWheel);
    }, []);

    // 新打开或激活的窗口如果不在可视区域，自动横向滚到可见位置。
    useEffect(() => {
        if (activeTaskbarId == null) return undefined;
        const el = taskbarItemsScrollRef.current;
        if (!el) return undefined;
        const raf = requestAnimationFrame(() => {
            const target = Array.from(el.querySelectorAll('[data-taskbar-id]'))
                .find((node) => node.dataset.taskbarId === String(activeTaskbarId));
            if (!target) return;
            const elRect = el.getBoundingClientRect();
            const targetRect = target.getBoundingClientRect();
            const padding = 12;
            if (targetRect.left < elRect.left + padding) {
                el.scrollLeft += targetRect.left - elRect.left - padding;
            } else if (targetRect.right > elRect.right - padding) {
                el.scrollLeft += targetRect.right - elRect.right + padding;
            }
        });
        return () => cancelAnimationFrame(raf);
    }, [activeTaskbarId, items.length]);

    useEffect(() => {
        const previewItems = items.concat(previewExtraItems);
        if (isExpanded && previewItems.length > 0 && taskbarRef.current) {
            const rect = taskbarRef.current.getBoundingClientRect();
            const maxPopupWidth = Math.min(1100, window.innerWidth - 20);
            const rowItems = previewItems.filter(isPreviewRowItem);
            const squareCount = previewItems.length - rowItems.length;
            let maxPathWidth = 0;
            for (const item of rowItems) {
                const isCode = isCodeEditorItem(item);
                const info = isCode ? windowInfos?.[item.id] : null;
                const rowPath = isCode
                    ? (info?.activePath || getEffectivePath(item))
                    : getEffectivePath(item);
                if (rowPath) {
                    maxPathWidth = Math.max(maxPathWidth, measurePathWidth(rowPath));
                }
            }
            // 210 + 64 (fixed columns) + paddings/gaps/borders in the row + popup.
            const frontWidth = 210 + 64 + 16 + 16 + 12 + 2 + 8;
            const squareWidth = squareCount > 0
                ? Math.min(squareCount, 4) * 88 + 20
                : 0;
            const desiredWidth = Math.max(340, frontWidth + maxPathWidth, squareWidth);
            const thumbWidth = Math.max(
                Math.min(340, maxPopupWidth),
                Math.min(maxPopupWidth, Math.ceil(desiredWidth))
            );
            let left = rect.left + 8;
            if (left + thumbWidth > window.innerWidth - 10) {
                left = window.innerWidth - thumbWidth - 10;
            }
            if (left < 10) left = 10;

            setThumbnailPosition({
                bottom: window.innerHeight - rect.top + 4,
                left: left,
                width: thumbWidth,
            });
        }
    }, [isExpanded, items, previewExtraItems, windowPaths, windowInfos, shellContexts]);

    useEffect(() => {
        if (!isExpanded) return;
        const handleClickOutside = (e) => {
            if (buttonRef.current && buttonRef.current.contains(e.target)) {
                return;
            }
            const popup = document.querySelector('.taskbar-thumbnail-popup');
            if (popup && popup.contains(e.target)) {
                return;
            }
            setIsExpanded(false);
        };
        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleClickOutside);
        }, 50);
        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isExpanded]);

    useEffect(() => {
        const handleOutside = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) {
                setContextMenu(null);
            }
        };
        // Capture phase: close the taskbar menu even when another component
        // (file manager, terminal, titlebar, ...) stops the contextmenu event
        // or when the user starts dragging a tab instead of clicking.
        document.addEventListener('pointerdown', handleOutside, true);
        document.addEventListener('contextmenu', handleOutside, true);
        document.addEventListener('click', handleOutside, true);
        return () => {
            document.removeEventListener('pointerdown', handleOutside, true);
            document.removeEventListener('contextmenu', handleOutside, true);
            document.removeEventListener('click', handleOutside, true);
        };
    }, []);

    // Anchor the menu to the actual cursor point using its measured size.
    // Fixed-size height estimates left a gap above the pointer (especially in
    // the taskbar), so the menu appeared detached from the mouse.
    useLayoutEffect(() => {
        if (!contextMenu || !menuRef.current) return;
        const rect = menuRef.current.getBoundingClientRect();
        const pad = 4;
        let x = contextMenu.anchorX ?? contextMenu.x;
        let y = contextMenu.anchorY ?? contextMenu.y;
        if (x + rect.width > window.innerWidth - pad) x = Math.max(pad, x - rect.width);
        if (y + rect.height > window.innerHeight - pad) y = Math.max(pad, y - rect.height);
        if (x !== contextMenu.x || y !== contextMenu.y) {
            setContextMenu((prev) => (prev === contextMenu ? { ...prev, x, y } : prev));
        }
    }, [contextMenu]);

    // Window-item hover labels are portalled to body (the scrolling taskbar
    // strip would otherwise clip an absolutely positioned tooltip). Keep the
    // label left-aligned with the item, but pull it left if it would overflow
    // the right edge of the window.
    useLayoutEffect(() => {
        if (!itemTooltip || !itemTooltipRef.current) return;
        const rect = itemTooltipRef.current.getBoundingClientRect();
        const pad = 8;
        let left = itemTooltip.left;
        if (left + rect.width > window.innerWidth - pad) {
            left = Math.max(pad, window.innerWidth - pad - rect.width);
        }
        if (left < pad) left = pad;
        if (left !== itemTooltip.left) {
            setItemTooltip((prev) => (
                prev && prev.left === itemTooltip.left ? { ...prev, left } : prev
            ));
        }
    }, [itemTooltip]);

    // ============================================================
    // 🔥 窗口项右键（原有）
    // ============================================================
    const handleContextMenu = (e, item) => {
        e.preventDefault();
        e.stopPropagation();
        setItemTooltip(null);

        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            anchorX: e.clientX,
            anchorY: e.clientY,
            item,
            type: 'item',
        });
    };

    const handleQuickAppContextMenu = (e, app) => {
        e.preventDefault();
        e.stopPropagation();

        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            anchorX: e.clientX,
            anchorY: e.clientY,
            item: app,
            type: 'quickApp',
        });
    };

    // ============================================================
    // 🔥 任务栏空位置右键
    //   - 只在空白背景区域（不是窗口项、不是按钮、不是分隔线）触发
    // ============================================================
    const handleTaskbarContextMenu = (e) => {
        // 点在窗口项 / 按钮 / 缩略图 / 分隔线 → 不弹
        const t = e.target;
        if (t && typeof t.closest === 'function') {
            if (
                t.closest('[data-taskbar-item="true"]') ||
                t.closest('button') ||
                t.closest('.taskbar-thumbnail-popup') ||
                t.closest('[data-divider="true"]')
            ) {
                return;
            }
        }

        e.preventDefault();
        e.stopPropagation();

        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            anchorX: e.clientX,
            anchorY: e.clientY,
            item: null,
            type: 'blank',
        });
    };

    const handleMenuAction = (action, item) => {
        setContextMenu(null);
        if (action === 'openApp') {
            onOpenApp?.(item.id);
            return;
        }
        if (action === 'hideApp') {
            onHideApp?.(item.id);
            return;
        }
        if (action === 'closeApp') {
            if (item?.windowId != null) onCloseWindow?.(item.windowId);
            return;
        }
        if (action === 'minimizeApp') {
            if (item?.windowId != null) onMinimizeWindow?.(item.windowId);
            return;
        }
        if (action === 'openDesktopConfig') {
            onOpenDesktopConfig?.();
            return;
        }
        if (action === 'close') {
            onCloseWindow?.(item.id);
        } else if (action === 'duplicate') {
            onDuplicateWindow?.(item.id);
        } else if (action === 'toggle') {
            onMinimizeWindow?.(item.id);
        } else if (action === 'closeAll') {
            onCloseAll?.();
        } else if (action === 'minimizeAll') {
            onMinimizeAll?.();
        } else if (action === 'restoreAll') {
            onRestoreAll?.();
        }
    };

    const getEffectivePath = (item) => {
        // A stored empty path is meaningful for SSH-fallback terminals: their
        // cwd is frozen, so fall back to the title instead of showing stale cwd.
        if (windowPaths && Object.prototype.hasOwnProperty.call(windowPaths, item.id)) {
            return windowPaths[item.id] || '';
        }
        if (item.type === 'terminal') return shellContexts?.[item.id]?.cwd || '';
        return item.path || '';
    };

    const getBasename = (path) => {
        if (!path) return '';
        if (path === '/') return '/';
        return path.split('/').filter(Boolean).pop() || path;
    };

    const getDisplayTitle = (item) => {
        if (item.type === 'file' || item.type === 'terminal') {
            const path = getEffectivePath(item);
            return path ? getBasename(path) : item.title;
        }
        return item.title;
    };

    // Square preview cards are compact: brand names only, without suffixes
    // like "environment", "packages", "module", "image" etc.
    const getSquareCardTitle = (item) => {
        switch (item.type) {
            case 'conda': return 'Conda';
            case 'python': return 'Python';
            case 'r': return 'R';
            case 'module': return 'Module';
            case 'sif': return 'Apptainer';
            case 'docker': return 'Docker';
            default: return getDisplayTitle(item);
        }
    };

    const getTooltipTitle = (item) => {
        const path = getEffectivePath(item);
        if (item.type === 'file' || item.type === 'terminal') {
            // Keep the window title together with the absolute path. SSH-fallback
            // terminals have no trustworthy cwd, so only the title is shown.
            return path ? `${item.title}\n${path}` : item.title;
        }
        if (path) return path;
        return getDisplayTitle(item);
    };

    // 🔥 渲染 icon（兼容 React 元素 / 字符串）
    const getStatusInfo = (item) => {
        if (item.isMinimized) {
            return { text: t('appShell.minimized'), cls: 'text-[#888888] bg-[#ececec]' };
        }
        if (item.isActive) {
            return { text: t('appShell.active'), cls: 'text-[#2f6fd0] bg-[#e8f2ff]' };
        }
        return { text: t('appShell.inactive'), cls: 'text-[#777777] bg-[#ececec]' };
    };

    const PREVIEW_ROW_TYPES = new Set(['file', 'terminal', 'fileView', 'code', 'aceCode']);
    const isPreviewRowItem = (item) => PREVIEW_ROW_TYPES.has(item.type);
    const isCodeEditorItem = (item) => item.type === 'code' || item.type === 'aceCode';

    const renderIcon = (icon, size = 'w-4 h-4') => {
        if (!icon) return null;
        if (typeof icon === 'string') {
            return <span className="text-sm leading-none">{icon}</span>;
        }
        return icon;
    };

    const renderThumbnails = () => {
        const previewItems = items.concat(previewExtraItems);
        if (!isExpanded || previewItems.length === 0) return null;

        const { bottom, left, width } = thumbnailPosition;
        const primaryItems = previewItems.filter(isPreviewRowItem);
        const secondaryItems = previewItems.filter((item) => !isPreviewRowItem(item));

        const renderStatus = (item) => {
            const status = getStatusInfo(item);
            return (
                <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] leading-none ${status.cls}`}>
                    {status.text}
                </span>
            );
        };

        const getWindowTypeLabel = (item) => {
            if (item.type === 'file' || item.type === 'terminal') {
                return item.title.replace(/\s*\d+\s*$/, '').trim() || item.title;
            }
            return getDisplayTitle(item);
        };

        const renderRow = (item, index) => {
            const isFileOrTerminal = item.type === 'file' || item.type === 'terminal';
            const isCode = isCodeEditorItem(item);
            const path = getEffectivePath(item);
            const info = isCode ? windowInfos?.[item.id] : null;
            const tabCount = Number(info?.tabCount) || 0;
            const activePath = info?.activePath || '';
            const rowPath = isCode ? (activePath || path) : path;
            const typeLabel = getWindowTypeLabel(item);
            const status = getStatusInfo(item);
            const tailIndex = rowPath ? rowPath.replace(/\/+$/, '').lastIndexOf('/') : -1;
            const pathPrefix = tailIndex >= 0 ? rowPath.slice(0, tailIndex + 1) : '';
            const pathName = tailIndex >= 0 ? rowPath.slice(tailIndex + 1) : rowPath;
            const rowTitle = isFileOrTerminal
                ? `${typeLabel}${item.displayNumber != null ? ` #${item.displayNumber}` : ''}`
                : (isCode ? `${item.title} ${t('codeToolbar.filesCount', { count: tabCount })}` : typeLabel);

            return (
                <div
                    key={item.id}
                    data-taskbar-preview-row="true"
                    className={`w-full min-w-0 grid items-center gap-x-2 px-2 py-1 rounded border cursor-pointer transition-colors ${
                        item.isActive && !item.isMinimized
                            ? 'bg-[#e8f2ff] border-[#b8d4ee]'
                            : 'bg-[#fafafa] border-[#e0e0e0] hover:bg-[#efefef]'
                    }`}
                    style={{
                        gridTemplateColumns: '210px 64px minmax(0, 1fr)',
                        marginTop: index > 0 ? -1 : undefined,
                    }}
                    title={getTooltipTitle(item)}
                    onClick={() => {
                        onItemClick?.(item.id);
                        setIsExpanded(false);
                    }}
                    onContextMenu={(e) => handleContextMenu(e, item)}
                >
                    <span className="min-w-0 flex items-center gap-1.5">
                        <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                            {renderIcon(item.icon, 'w-4 h-4')}
                        </span>
                        <span className="min-w-0 truncate text-xs font-medium text-[#333333]">
                            {rowTitle}
                        </span>
                    </span>
                    <span className={`w-full truncate rounded px-1.5 py-0.5 text-center text-[10px] leading-none ${status.cls}`}>
                        {status.text}
                    </span>
                    <span
                        className="min-w-0 whitespace-normal break-all text-left font-mono text-[11px] leading-4"
                        title={rowPath || undefined}
                    >
                        {rowPath ? (
                            <>
                                <span className="text-[#888888]">{pathPrefix}</span>
                                <span className="font-semibold text-[#333333]">{pathName || '/'}</span>
                            </>
                        ) : '\u2014'}
                    </span>
                </div>
            );
        };

        const renderSquareCard = (item) => {
            const displayTitle = getSquareCardTitle(item);
            const status = getStatusInfo(item);
            return (
                <div
                    key={item.id}
                    className="flex flex-col items-center justify-center p-2 bg-[#fafafa] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors w-[84px] h-[84px] flex-shrink-0 border border-[#d0d0d0] select-none"
                    title={getTooltipTitle(item)}
                    onClick={() => {
                        onItemClick?.(item.id);
                        setIsExpanded(false);
                    }}
                    onContextMenu={(e) => handleContextMenu(e, item)}
                >
                    <div className="w-7 h-7 flex items-center justify-center select-none">
                        {renderIcon(item.icon, 'w-6 h-6')}
                    </div>
                    <div className="text-xs text-[#333333] truncate w-full text-center max-w-[76px] select-none">
                        {displayTitle}
                    </div>
                    <div className={`mt-0.5 rounded px-1.5 py-0.5 text-[10px] leading-none select-none ${status.cls}`}>
                        {status.text}
                    </div>
                </div>
            );
        };

        return createPortal(
            <div
                className="taskbar-thumbnail-popup bg-[#f5f5f5] border border-[#d0d0d0] rounded-lg p-1.5 flex flex-col gap-1 overflow-y-auto shadow-2xl select-none"
                data-portal="true"
                style={{
                    position: 'fixed',
                    bottom: `${bottom}px`,
                    left: `${left}px`,
                    width: `${width || 'auto'}px`,
                    maxWidth: '1100px',
                    minWidth: '260px',
                    maxHeight: '360px',
                    zIndex: 999999998,
                    boxShadow: '0 10px 50px rgba(0,0,0,0.35)',
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                }}
            >
                <div className="flex items-center justify-end">
                    <button
                        type="button"
                        data-taskbar-preview-close-all="true"
                        onClick={(e) => {
                            e.stopPropagation();
                            onCloseAll?.();
                            setIsExpanded(false);
                        }}
                        className="rounded px-1.5 py-0.5 text-[11px] leading-none text-[#b03a3a] hover:bg-[#f7e4e4] transition-colors"
                    >
                        {t('appShell.closeAll')}
                    </button>
                </div>
                {primaryItems.length > 0 && (
                    <div className="flex flex-col">
                        {primaryItems.map((item, index) => renderRow(item, index))}
                    </div>
                )}
                {secondaryItems.length > 0 && (
                    <div className="flex gap-1.5 flex-wrap">
                        {secondaryItems.map(renderSquareCard)}
                    </div>
                )}
            </div>,
            document.body
        );
    };

    const renderContextMenu = () => {
        if (!contextMenu) return null;

        const isBlank = contextMenu.type === 'blank';
        const isQuickApp = contextMenu.type === 'quickApp';

        return createPortal(
            <div
                ref={menuRef}
                className="fixed bg-[#f0f0f0] border border-[#d0d0d0] rounded shadow-lg py-0 min-w-[100px] select-none"
                style={{
                    left: contextMenu.x,
                    top: contextMenu.y,
                    zIndex: 999999999,
                    boxShadow: '0 10px 40px rgba(0,0,0,0.3)',
                }}
                onMouseDown={(e) => e.stopPropagation()}
            >
                {isBlank ? (
                    <>
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('restoreAll')}
                        >
                            {t('appShell.showAll')}
                        </div>
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('minimizeAll')}
                        >
                            {t('appShell.minimizeAll')}
                        </div>
                        <div className="border-t border-[#d0d0d0] my-0" />
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('openDesktopConfig')}
                        >
                            {t('desktopManager.configureDesktop')}
                        </div>
                        <div className="border-t border-[#d0d0d0] my-0" />
                        <div
                            className="px-4 py-1.5 text-sm text-red-600 hover:bg-red-600 hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('closeAll')}
                        >
                            {t('appShell.closeAll')}
                        </div>
                    </>
                ) : isQuickApp ? (
                    <>
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('openApp', contextMenu.item)}
                        >
                            {t('appShell.openEntry')}
                        </div>
                        <div
                            className={`px-4 py-1.5 text-sm select-none transition-colors ${
                                contextMenu.item.windowId != null
                                    ? 'text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer'
                                    : 'text-[#aaaaaa] cursor-not-allowed'
                            }`}
                            onClick={() => {
                                if (contextMenu.item.windowId != null) {
                                    handleMenuAction('minimizeApp', contextMenu.item);
                                }
                            }}
                        >
                            {contextMenu.item.isMinimized ? t('appShell.restoreWindow') : t('appShell.minimizeWindow')}
                        </div>
                        <div
                            className={`px-4 py-1.5 text-sm select-none transition-colors ${
                                contextMenu.item.windowId != null
                                    ? 'text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer'
                                    : 'text-[#aaaaaa] cursor-not-allowed'
                            }`}
                            onClick={() => {
                                if (contextMenu.item.windowId != null) {
                                    handleMenuAction('closeApp', contextMenu.item);
                                }
                            }}
                        >
                            {t('appShell.close')}
                        </div>
                        {!contextMenu.item.pinnedOnly && (
                            <div
                                className="px-4 py-1 text-[11px] text-[#777777] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none border-t border-[#d0d0d0]"
                                onClick={() => handleMenuAction('hideApp', contextMenu.item)}
                            >
                                {t('appShell.hideEntry')}
                            </div>
                        )}
                    </>
                ) : (
                    <>
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('toggle', contextMenu.item)}
                        >
                            {contextMenu.item.isMinimized ? t('appShell.restoreWindow') : t('appShell.minimizeWindow')}
                        </div>
                        {(contextMenu.item.type === 'file' || contextMenu.item.type === 'terminal') && (
                            <div
                                className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none border-t border-[#d0d0d0]"
                                onClick={() => handleMenuAction('duplicate', contextMenu.item)}
                            >
                                {t('appShell.duplicateWindow')}
                            </div>
                        )}
                        <div
                            className="px-4 py-1.5 text-sm text-red-600 hover:bg-red-600 hover:text-white cursor-pointer transition-colors select-none border-t border-[#d0d0d0]"
                            onClick={() => handleMenuAction('close', contextMenu.item)}
                        >
                            {t('appShell.closeWindow')}
                        </div>
                    </>
                )}
            </div>,
            document.body
        );
    };

    const renderTaskBar = () => (
        <div
            ref={taskbarRef}
            className="w-full h-12 bg-[#e8e8e8] border-t border-[#d0d0d0] flex items-center px-2 gap-1 flex-shrink-0 relative select-none"
            onContextMenu={handleTaskbarContextMenu}
        >
            <button
                ref={buttonRef}
                onClick={() => setIsExpanded(!isExpanded)}
                className={`w-8 h-8 flex items-center justify-center rounded transition-colors flex-shrink-0 ${
                    isExpanded
                        ? 'bg-[#4a90d9] text-white'
                        : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#d0d0d0]'
                }`}
                title={t('appShell.expandPreview')}
            >
                <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
                    <rect x="2" y="2" width="12" height="12" rx="1" stroke="currentColor" strokeWidth="1" fill="none" />
                    <line x1="4" y1="8" x2="12" y2="8" stroke="currentColor" strokeWidth="1.5" />
                    <line x1="8" y1="4" x2="8" y2="12" stroke="currentColor" strokeWidth="1.5" />
                </svg>
            </button>

            {items.length > 0 && (
                <div className="w-px h-6 bg-[#d0d0d0] flex-shrink-0" data-divider="true" />
            )}

            <div
                ref={taskbarItemsScrollRef}
                className="taskbar-items-scroll flex-1 min-w-0 h-full flex items-center overflow-x-auto overflow-y-hidden"
                data-taskbar-items-scroll="true"
                onScroll={() => setItemTooltip(null)}
            >
            <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                modifiers={[restrictToHorizontalAxis]}
                onDragStart={(event) => {
                    setActiveId(event.active.id);
                    dragEndedAtRef.current = 0;
                    setIsExpanded(false);
                    setContextMenu(null);
                    setItemTooltip(null);
                }}
                onDragEnd={(event) => {
                    const { active, over } = event;
                    setActiveId(null);
                    dragEndedAtRef.current = performance.now();
                    if (over && active.id !== over.id) {
                        onReorder?.(active.id, over.id);
                    }
                }}
                onDragCancel={() => setActiveId(null)}
            >
                <SortableContext
                    items={items.map((item) => item.id)}
                    strategy={horizontalListSortingStrategy}
                >
                    {items.map((item) => (
                        <SortableTaskbarItem
                            key={item.id}
                            item={item}
                            displayTitle={getDisplayTitle(item)}
                            tooltipTitle={getTooltipTitle(item)}
                            renderIcon={renderIcon}
                            onClick={() => {
                                setItemTooltip(null);
                                if (performance.now() - dragEndedAtRef.current < 250) return;
                                onItemClick?.(item.id);
                            }}
                            onContextMenu={(e) => handleContextMenu(e, item)}
                            onHoverStart={(hoveredItem, rect) => {
                                if (activeId != null) return;
                                const text = getTooltipTitle(hoveredItem);
                                if (!text) return;
                                setItemTooltip({
                                    text,
                                    left: Math.max(8, rect.left),
                                    bottom: window.innerHeight - rect.top + 4,
                                });
                            }}
                            onHoverEnd={() => setItemTooltip(null)}
                        />
                    ))}
                </SortableContext>
                <DragOverlay
                    dropAnimation={{
                        duration: 150,
                        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
                    }}
                >
                    {activeItem ? (
                        <TaskbarItemView
                            item={activeItem}
                            displayTitle={getDisplayTitle(activeItem)}
                            tooltipTitle={getTooltipTitle(activeItem)}
                            renderIcon={renderIcon}
                            overlay
                        />
                    ) : null}
                </DragOverlay>
            </DndContext>
            </div>

            <div className="flex items-center gap-0.5 flex-shrink-0">
                {quickApps.length > 0 && (
                    <div className="flex items-center gap-0.5" data-taskbar-quick-apps="true">
                        {quickApps.map((app) => {
                            const AppIcon = app.Icon;
                            return (
                                <div key={app.id} className="relative group">
                                    <button
                                        type="button"
                                        aria-label={app.hoverLabel || app.label}
                                        onClick={() => onOpenApp?.(app.id)}
                                        onContextMenu={(e) => handleQuickAppContextMenu(e, app)}
                                        className={`relative w-9 h-9 flex items-center justify-center rounded transition-colors ${
                                            app.isActive ? 'bg-[#d0d0d0]' : 'hover:bg-[#d0d0d0]'
                                        }`}
                                    >
                                        {AppIcon && <AppIcon className="w-5 h-5" />}
                                        {app.isOpen && (
                                            <span
                                                className={`absolute bottom-0.5 left-1/2 -translate-x-1/2 w-5 h-[3px] rounded-full ${
                                                    app.isMinimized ? 'bg-[#888888]' : 'bg-[#4a90d9]'
                                                }`}
                                            />
                                        )}
                                    </button>
                                    <TaskbarHoverLabel>
                                        {app.hoverLabel || app.label}
                                    </TaskbarHoverLabel>
                                </div>
                            );
                        })}
                    </div>
                )}
                <div className="relative group flex-shrink-0">
                    <button
                        type="button"
                        onClick={onToggleShowDesktop}
                        aria-pressed={showDesktopMode}
                        aria-label={showDesktopMode ? t('appShell.showWindows') : t('appShell.showDesktop')}
                        className={`w-9 h-9 rounded flex items-center justify-center flex-shrink-0 select-none transition-colors ${
                            showDesktopMode
                                ? 'bg-[#4a90d9] text-white'
                                : 'text-[#555555] hover:bg-[#d0d0d0] hover:text-[#1a1a1a]'
                        }`}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            className="w-4 h-4"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.3"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                        >
                            <rect x="1.8" y="2.2" width="12.4" height="8.6" rx="1.2" />
                            <path d="M5.5 14h5" />
                            <path d="M8 10.8V14" />
                        </svg>
                    </button>
                    <TaskbarHoverLabel align="right">
                        {showDesktopMode ? t('appShell.showWindows') : t('appShell.showDesktop')}
                    </TaskbarHoverLabel>
                </div>
            </div>
        </div>
    );

    return (
        <>
            <style>{`
                .taskbar-items-scroll {
                    scrollbar-width: thin;
                    scrollbar-color: #b0b0b0 transparent;
                }
                .taskbar-items-scroll::-webkit-scrollbar {
                    height: 8px;
                }
                .taskbar-items-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .taskbar-items-scroll::-webkit-scrollbar-thumb {
                    background: #b0b0b0;
                    border-radius: 4px;
                }
                .taskbar-items-scroll::-webkit-scrollbar-thumb:hover {
                    background: #8a8a8a;
                }
                .taskbar-items-scroll::-webkit-scrollbar-corner {
                    background: transparent;
                }
            `}</style>
            {renderTaskBar()}
            {itemTooltip && createPortal(
                <div
                    ref={itemTooltipRef}
                    data-taskbar-tooltip="true"
                    aria-hidden="true"
                    className="pointer-events-none fixed z-[999999999] max-w-[420px] whitespace-pre-line break-words rounded bg-[#333333] px-2 py-1 text-left text-xs leading-snug text-white shadow-lg"
                    style={{
                        left: `${itemTooltip.left}px`,
                        bottom: `${itemTooltip.bottom}px`,
                        maxWidth: 'min(420px, calc(100vw - 16px))',
                    }}
                >
                    {itemTooltip.text}
                </div>,
                document.body
            )}
            {renderThumbnails()}
            {renderContextMenu()}
        </>
    );
}

export default TaskBar;
