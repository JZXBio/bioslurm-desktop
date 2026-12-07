// src/components/MiddlePanel/TaskBar.jsx

import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useShellContextStore from '../../store/shellContextStore';
import { TerminalIcon } from '../icons/system';

function TaskBar({
    items = [],
    onItemClick,
    onNewTerminal,
    sshConnected,
    onCloseWindow,
    onMinimizeWindow,
    // 🔥 新增：空位置右键菜单动作
    onCloseAll,
    onMinimizeAll,
    onRestoreAll,
}) {
    const { t } = useTranslation();
    const [isExpanded, setIsExpanded] = useState(false);
    const [contextMenu, setContextMenu] = useState(null);
    const menuRef = useRef(null);
    const buttonRef = useRef(null);
    const taskbarRef = useRef(null);
    const [thumbnailPosition, setThumbnailPosition] = useState({ top: 0, left: 0, width: 0 });

    useEffect(() => {
        if (isExpanded && items.length > 0 && taskbarRef.current) {
            const rect = taskbarRef.current.getBoundingClientRect();
            const thumbWidth = Math.min(items.length * 110 + 30, window.innerWidth - 20, 600);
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
    }, [isExpanded, items]);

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
        const handleClickOutside = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) {
                setContextMenu(null);
            }
        };
        document.addEventListener('click', handleClickOutside);
        document.addEventListener('contextmenu', handleClickOutside);
        return () => {
            document.removeEventListener('click', handleClickOutside);
            document.removeEventListener('contextmenu', handleClickOutside);
        };
    }, []);

    // ============================================================
    // 🔥 窗口项右键（原有）
    // ============================================================
    const handleContextMenu = (e, item) => {
        e.preventDefault();
        e.stopPropagation();

        let x = e.clientX;
        let y = e.clientY;

        const menuWidth = 120;
        const menuHeight = 70;
        if (x + menuWidth > window.innerWidth) x = x - menuWidth;
        if (y + menuHeight > window.innerHeight) y = y - menuHeight;

        setContextMenu({ x, y, item, type: 'item' });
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

        let x = e.clientX;
        let y = e.clientY;

        const menuWidth = 140;
        const menuHeight = 100;
        if (x + menuWidth > window.innerWidth) x = x - menuWidth;
        if (y + menuHeight > window.innerHeight) y = y - menuHeight;

        setContextMenu({ x, y, item: null, type: 'blank' });
    };

    const handleMenuAction = (action, item) => {
        setContextMenu(null);
        if (action === 'close') {
            onCloseWindow?.(item.id);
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

    const getDisplayTitle = (item) => {
        if (item.type !== 'terminal') return item.title;
        const ctx = useShellContextStore.getState().contexts[item.id];
        const cwd = ctx?.cwd;
        if (!cwd) return item.title;
        const short = cwd === '/' ? '/' : cwd.split('/').filter(Boolean).pop() || cwd;
        return `${item.title} · ${short}`;
    };

    // 🔥 渲染 icon（兼容 React 元素 / 字符串）
    const renderIcon = (icon, size = 'w-4 h-4') => {
        if (!icon) return null;
        if (typeof icon === 'string') {
            return <span className="text-sm leading-none">{icon}</span>;
        }
        return icon;
    };

    const renderThumbnails = () => {
        if (!isExpanded || items.length === 0) return null;

        const { bottom, left, width } = thumbnailPosition;

        return createPortal(
            <div
                className="taskbar-thumbnail-popup bg-[#f5f5f5] border border-[#d0d0d0] rounded-lg p-3 flex gap-3 flex-wrap overflow-y-auto shadow-2xl select-none"
                style={{
                    position: 'fixed',
                    bottom: `${bottom}px`,
                    left: `${left}px`,
                    width: `${width || 'auto'}px`,
                    maxWidth: '600px',
                    maxHeight: '300px',
                    zIndex: 999999998,
                    minWidth: '200px',
                    boxShadow: '0 10px 50px rgba(0,0,0,0.35)',
                }}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
            >
                {items.map((item) => {
                    const displayTitle = getDisplayTitle(item);
                    return (
                        <div
                            key={item.id}
                            className="flex flex-col items-center p-2 bg-[#fafafa] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors min-w-[80px] border border-[#d0d0d0] select-none"
                            onClick={() => {
                                onItemClick?.(item.id);
                                setIsExpanded(false);
                            }}
                        >
                            <div className="w-7 h-7 flex items-center justify-center select-none">
                                {renderIcon(item.icon, 'w-6 h-6')}
                            </div>
                            <div
                                className="text-xs text-[#333333] truncate w-full text-center max-w-[70px] select-none"
                                title={displayTitle}
                            >
                                {displayTitle}
                            </div>
                            <div className="text-[10px] text-[#666666] select-none">
                                {item.isMinimized ? t('appShell.minimized') : t('appShell.active')}
                            </div>
                        </div>
                    );
                })}
            </div>,
            document.body
        );
    };

    const renderContextMenu = () => {
        if (!contextMenu) return null;

        const isBlank = contextMenu.type === 'blank';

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
                            className="px-4 py-1.5 text-sm text-red-600 hover:bg-red-600 hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('closeAll')}
                        >
                            {t('appShell.closeAll')}
                        </div>
                    </>
                ) : (
                    <>
                        <div
                            className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none"
                            onClick={() => handleMenuAction('toggle', contextMenu.item)}
                        >
                            {contextMenu.item.isMinimized ? t('appShell.restoreWindow') : t('appShell.minimizeWindow')}
                        </div>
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

            <div className="w-px h-6 bg-[#d0d0d0] flex-shrink-0" data-divider="true" />

            {items.map((item) => {
                const displayTitle = getDisplayTitle(item);
                return (
                    <div
                        key={item.id}
                        data-taskbar-item="true"
                        className={`flex items-center gap-1.5 px-3 py-1 rounded text-sm cursor-pointer transition-colors flex-shrink-0 border select-none ${
                            item.isActive && !item.isMinimized
                                ? 'bg-[#d0d0d0] text-[#1a1a1a] border-[#b0b0b0]'
                                : item.isMinimized
                                    ? 'bg-transparent text-[#888888] border-transparent hover:bg-[#d0d0d0] hover:text-[#333333]'
                                    : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#d0d0d0] border-transparent'
                        }`}
                        onClick={() => onItemClick?.(item.id)}
                        onContextMenu={(e) => handleContextMenu(e, item)}
                    >
                        <span className="w-4 h-4 flex items-center justify-center flex-shrink-0 select-none">
                            {renderIcon(item.icon)}
                        </span>
                        <span
                            className="max-w-[100px] truncate select-none"
                            title={displayTitle}
                        >
                            {displayTitle}
                        </span>
                    </div>
                );
            })}

            {items.length === 0 && (
                <div className="text-sm text-[#666666] ml-2 select-none">{t('appShell.ready')}</div>
            )}

            <div className="flex-1" />

            <div className="flex items-center gap-2">
                <button
                    onClick={onNewTerminal}
                    className="px-3 py-1.5 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-sm transition-colors flex-shrink-0 select-none flex items-center gap-1.5"
                >
                    <TerminalIcon className="w-4 h-4" />
                    <span>{t('appShell.newTerminal')}</span>
                </button>
            </div>
        </div>
    );

    return (
        <>
            {renderTaskBar()}
            {renderThumbnails()}
            {renderContextMenu()}
        </>
    );
}

export default TaskBar;