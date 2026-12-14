// src/components/Transfer/FilePane.jsx
import { useState, useMemo, useRef, useCallback, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import PaneBreadcrumb from './PaneBreadcrumb';
import FileListItem from './FileListItem';
import EmptyDirectoryIcon from '../icons/FileTypes/EmptyDirectoryIcon';
import { useConfirm } from './hooks/useConfirm';
import {
    RenameIcon,
    DeleteIcon,
    RefreshIcon,
} from '../icons/ContextMenu';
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

const MIN_SIZE_WIDTH = 50;
const MIN_TIME_WIDTH = 70;

const HIDE_TIME_BELOW = 350;
const HIDE_SIZE_BELOW = 350;

const ROW_HEIGHT = 26;

function sortFiles(files, sortConfig) {
    const sorted = [...files];
    const key = sortConfig?.key || 'default';
    const direction = sortConfig?.direction || 'none';

    if (key === 'default' || !key || direction === 'none') {
        sorted.sort((a, b) => {
            if (a.isDirectory && !b.isDirectory) return -1;
            if (!a.isDirectory && b.isDirectory) return 1;
            return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        });
        return sorted;
    }

    const dir = direction === 'asc' ? 1 : -1;
    sorted.sort((a, b) => {
        if (key === 'name') {
            if (a.isDirectory && !b.isDirectory) return -1;
            if (!a.isDirectory && b.isDirectory) return 1;
            return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) * dir;
        }
        if (key === 'size') {
            return ((a.size || 0) - (b.size || 0)) * dir;
        }
        if (key === 'modified') {
            const ta = a.modifyTime || '';
            const tb = b.modifyTime || '';
            return ta.localeCompare(tb) * dir;
        }
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) * dir;
    });
    return sorted;
}

function generateUniqueName(baseName, existingNames) {
    const names = new Set((existingNames || []).map((n) => n.toLowerCase()));
    if (!names.has(baseName.toLowerCase())) return baseName;
    let i = 1;
    while (names.has(`${baseName}(${i})`.toLowerCase())) {
        i++;
    }
    return `${baseName}(${i})`;
}

function shortenPath(p, homeDir) {
    if (!p) return '';
    if (!homeDir) return p;
    if (p === homeDir) return '~';
    if (p.startsWith(homeDir + '/') || p.startsWith(homeDir + '\\')) {
        return '~' + p.slice(homeDir.length);
    }
    return p;
}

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

function FilePane({
    files = [],
    currentPath = '',
    loading = false,
    selectedFiles = [],
    onSelectFiles,
    onPickDrive,             // 🔥 新增：点击磁盘 / 快捷访问时的回调
    onNavigate,
    transferLabel = '',
    transferDisabled = false,
    onTransfer,
    buttonAlign = 'end',
    disabled = false,
    onBack,
    onRefresh,
    onNewFolder,
    drives = [],
    shortcuts = [],
    homeDir = '',
    editingNew = false,
    onCommitNew,
    onCancelNew,
    onRenameRequest,
    onDeleteRequest,
    renamingId = null,
    setRenamingId = null,
    compact = false,
    onActivatePane,
}) {
    const { t } = useTranslation();
    const selectedSet = useMemo(() => new Set(selectedFiles), [selectedFiles]);
    const confirm = useConfirm();

    const isComputerView = currentPath === '' && drives.length > 0;

    const rootRef = useRef(null);
    const [paneWidth, setPaneWidth] = useState(0);

    useEffect(() => {
        const el = rootRef.current;
        if (!el) return;

        const update = () => {
            const w = el.getBoundingClientRect().width;
            setPaneWidth((prev) => (Math.abs(prev - w) > 1 ? w : prev));
        };

        update();

        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(() => update());
            ro.observe(el);
        } else {
            window.addEventListener('resize', update);
        }

        return () => {
            if (ro) ro.disconnect();
            else window.removeEventListener('resize', update);
        };
    }, []);

    const showTime = compact ? false : (paneWidth === 0 ? true : paneWidth >= HIDE_TIME_BELOW);
    const showSize = compact ? false : (paneWidth === 0 ? true : paneWidth >= HIDE_SIZE_BELOW);

    const [sortConfig, setSortConfig] = useState({ key: 'default', direction: 'none' });

    const [searchQuery, setSearchQuery] = useState('');
    const [showHiddenFiles, setShowHiddenFiles] = useState(false);

    useEffect(() => {
        setSearchQuery('');
    }, [currentPath]);

    const handleSortClick = useCallback((key) => {
        setSortConfig((prev) => {
            if (prev.key !== key) return { key, direction: 'asc' };
            if (prev.direction === 'asc') return { key, direction: 'desc' };
            if (prev.direction === 'desc') return { key: 'default', direction: 'none' };
            return { key, direction: 'asc' };
        });
    }, []);

    const getSortIcon = (key) => {
        if (sortConfig.key !== key || sortConfig.direction === 'none') {
            return <span className="text-[#555555] ml-1 text-[10px]">⇅</span>;
        }
        return (
            <span className="text-[#4a90d9] ml-1 text-[10px]">
                {sortConfig.direction === 'asc' ? '↑' : '↓'}
            </span>
        );
    };

    const [sizeWidth, setSizeWidth] = useState(80);
    const [timeWidth, setTimeWidth] = useState(96);
    const resizingRef = useRef(null);

    const handleResizeStart = (which, e) => {
        if (compact) return;
        if (which === 'size' && !showSize) return;
        if (which === 'time' && !showTime) return;
        e.preventDefault();
        e.stopPropagation();
        const startWidth = which === 'size' ? sizeWidth : timeWidth;
        resizingRef.current = { which, startX: e.clientX, startWidth };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    };

    useEffect(() => {
        const onMove = (e) => {
            const r = resizingRef.current;
            if (!r) return;
            const delta = r.startX - e.clientX;
            if (r.which === 'size') {
                setSizeWidth(Math.max(MIN_SIZE_WIDTH, r.startWidth + delta));
            } else {
                setTimeWidth(Math.max(MIN_TIME_WIDTH, r.startWidth + delta));
            }
        };
        const onUp = () => {
            if (!resizingRef.current) return;
            resizingRef.current = null;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
    }, []);

    const existingNames = useMemo(() => {
        if (isComputerView) {
            return [
                ...drives.map((d) => d.name),
                ...shortcuts.map((s) => s.name),
            ];
        }
        return files.map((f) => f.name);
    }, [files, isComputerView, drives, shortcuts]);

    const fakeNewItem = useMemo(() => {
        if (!editingNew) return null;
        const baseName = t('transferFilePane.newFolder');
        const name = generateUniqueName(baseName, existingNames);
        return {
            id: '__new_folder__',
            name,
            path: '',
            isDirectory: true,
            isNewPlaceholder: true,
            size: 0,
            modifyTime: '',
        };
    }, [editingNew, existingNames]);

    const filteredFiles = useMemo(() => {
        let list = files;

        if (!showHiddenFiles) {
            list = list.filter((f) => !f.name.startsWith('.'));
        }

        const kw = searchQuery.trim().toLowerCase();
        if (kw) {
            list = list.filter((f) =>
                f.name.toLowerCase().includes(kw)
            );
        }

        return list;
    }, [files, showHiddenFiles, searchQuery]);

    const displayFiles = useMemo(() => {
        if (!fakeNewItem) return sortFiles(filteredFiles, sortConfig);
        const merged = [...filteredFiles, fakeNewItem];
        return sortFiles(merged, sortConfig);
    }, [filteredFiles, fakeNewItem, sortConfig]);

    const listContainerRef = useRef(null);
    const scrollMemoryRef = useRef(new Map());

    const virtualizer = useVirtualizer({
        count: displayFiles.length,
        getScrollElement: () => listContainerRef.current,
        estimateSize: () => ROW_HEIGHT,
        overscan: 10,
        getItemKey: (index) => displayFiles[index]?.id ?? index,
    });

    useEffect(() => {
        if (loading) return undefined;
        const el = listContainerRef.current;
        if (!el) return undefined;

        const key = [
            currentPath || '',
            sortConfig.key || 'default',
            sortConfig.direction || 'none',
            searchQuery || '',
            showHiddenFiles ? 'hidden' : 'visible',
        ].join('|');

        const save = () => {
            if (!el.isConnected) return;
            scrollMemoryRef.current.set(key, el.scrollTop);
        };
        const restore = () => {
            if (!el.isConnected) return;
            const saved = scrollMemoryRef.current.get(key);
            const target = typeof saved === 'number' ? saved : 0;
            if (Math.abs(el.scrollTop - target) > 1) {
                el.scrollTop = target;
            }
        };
        el.addEventListener('scroll', save, { passive: true });
        const raf = requestAnimationFrame(restore);
        let resizeRaf = 0;
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                cancelAnimationFrame(resizeRaf);
                resizeRaf = requestAnimationFrame(restore);
            })
            : null;
        resizeObserver?.observe(el);
        return () => {
            save();
            cancelAnimationFrame(raf);
            cancelAnimationFrame(resizeRaf);
            resizeObserver?.disconnect();
            el.removeEventListener('scroll', save);
        };
    }, [currentPath, sortConfig.key, sortConfig.direction, searchQuery, showHiddenFiles, loading, displayFiles.length]);

    const firstSelectedId = selectedFiles[0];
    useEffect(() => {
        if (loading || !firstSelectedId) return;
        const index = displayFiles.findIndex((file) => file.id === firstSelectedId);
        const scrollEl = listContainerRef.current;
        if (index < 0 || !scrollEl) return;

        const itemTop = index * ROW_HEIGHT;
        const itemBottom = itemTop + ROW_HEIGHT;
        const viewTop = scrollEl.scrollTop;
        const viewBottom = viewTop + scrollEl.clientHeight;
        if (itemTop >= viewTop && itemBottom <= viewBottom) return;

        const raf = requestAnimationFrame(() => {
            virtualizer.scrollToIndex(index, { align: 'start' });
        });
        return () => cancelAnimationFrame(raf);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [firstSelectedId, displayFiles, loading]);

    const [contextMenu, setContextMenu] = useState(null);

    useEffect(() => {
        if (!contextMenu) return;

        const onDown = (e) => {
            const target = e.target;
            if (!target) return;
            const menu = document.querySelector('.file-pane-context-menu');
            if (menu && menu.contains(target)) return;
            setContextMenu(null);
        };

        const onKey = (e) => {
            if (e.key === 'Escape') setContextMenu(null);
        };

        const onForceClose = () => setContextMenu(null);

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
            document.addEventListener('keydown', onKey, true);
            window.addEventListener('bioslurm-close-file-contextmenu', onForceClose);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
            window.removeEventListener('bioslurm-close-file-contextmenu', onForceClose);
        };
    }, [contextMenu]);

    // ============================================================
    // 右键：只弹菜单，不改选中
    // ============================================================
    const handleFileContextMenu = (file, e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;

        onActivatePane?.();

        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            file,
        });
    };

    const handleBlankContextMenu = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled) return;

        onActivatePane?.();

        setContextMenu({
            x: e.clientX,
            y: e.clientY,
            file: null,
        });
    };

    const handleContextAction = async (action) => {
        const file = contextMenu?.file;
        setContextMenu(null);

        if (action === 'refresh') {
            onRefresh?.();
            return;
        }

        if (!file) return;

        if (action === 'rename') {
            if (setRenamingId) setRenamingId(file.id);
            return;
        }

        if (action === 'delete') {
            let targets = displayFiles.filter((f) => selectedSet.has(f.id));
            if (targets.length === 0) targets = [file];
            targets = targets.filter((t) => !t.isNewPlaceholder);
            if (targets.length === 0) return;

            const namesPreview = targets.slice(0, 5).map((t) => t.name).join('、');
            const more = targets.length > 5 ? t('transferFilePane.moreSuffix', { count: targets.length }) : '';

            const ok = await confirm({
                title: t('transferFilePane.deleteTitle'),
                message: targets.length === 1
                    ? (targets[0].isDirectory
                        ? t('transferFilePane.deleteFolderOne', { name: targets[0].name })
                        : t('transferFilePane.deleteOne', { name: targets[0].name }))
                    : t('transferFilePane.deleteMany', { count: targets.length, names: `${namesPreview}${more}` }),
                confirmText: t('transferFilePane.deleteTitle'),
                cancelText: t('transferFilePane.cancel'),
                danger: true,
            });
            if (!ok) return;

            for (const t of targets) {
                onDeleteRequest?.(t);
            }
        }
    };

    const handleRenameCommit = (newName) => {
        const id = renamingId;
        if (setRenamingId) setRenamingId(null);
        if (!newName) return;
        const file = displayFiles.find((f) => f.id === id);
        if (!file) return;
        if (newName === file.name) return;
        onRenameRequest?.(file, newName);
    };

    const handleRenameCancel = () => {
        if (setRenamingId) setRenamingId(null);
    };

    // ============================================================
    // 行点击
    //   - 文件行：无修饰键 → 选中；Ctrl/Shift → 多选
    //   - 文件夹行：无修饰键 → 只激活面板；Ctrl/Shift → 多选
    // ============================================================
    const handleFileClick = (file, e) => {
        if (disabled) return;
        if (file.isNewPlaceholder) return;
        if (renamingId === file.id) return;

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        const id = file.id;

        if (file.isDirectory && !isCtrl && !isShift) {
            onActivatePane?.();
            return;
        }

        if (isCtrl) {
            if (selectedSet.has(id)) {
                onSelectFiles(selectedFiles.filter((x) => x !== id));
            } else {
                onSelectFiles([...selectedFiles, id]);
            }
        } else if (isShift && selectedFiles.length > 0) {
            const ids = displayFiles.map((f) => f.id);
            const lastSelected = selectedFiles[selectedFiles.length - 1];
            const fromIndex = ids.indexOf(lastSelected);
            const toIndex = ids.indexOf(id);
            if (fromIndex !== -1 && toIndex !== -1) {
                const start = Math.min(fromIndex, toIndex);
                const end = Math.max(fromIndex, toIndex);
                const range = ids.slice(start, end + 1);
                onSelectFiles([...new Set([...selectedFiles, ...range])]);
            }
        } else {
            onSelectFiles([id]);
        }

        onActivatePane?.();
    };

    // ============================================================
    // 复选框切换（文件 / 文件夹通用）
    // ============================================================
    const handleToggleSelect = (id) => {
        if (disabled) return;
        if (selectedSet.has(id)) {
            onSelectFiles(selectedFiles.filter((x) => x !== id));
        } else {
            onSelectFiles([...selectedFiles, id]);
        }
    };

    const handleFileDoubleClick = (file) => {
        if (disabled) return;
        if (file.isNewPlaceholder) return;
        if (renamingId === file.id) return;
        if (file.isDirectory) onNavigate(file.path);
    };

    // ============================================================
    // 🔥 磁盘 / 快捷访问点击
    //   - 走 onPickDrive 回调（如果有）
    //   - 不参与"选文件"逻辑，所以不会触发对面板的清理
    // ============================================================
    const handleDriveClick = (drive) => {
        if (disabled) return;
        if (typeof onPickDrive === 'function') {
            onPickDrive(drive);
        } else {
            // 兜底：没有新回调时走原逻辑（兼容旧调用）
            onSelectFiles([drive.path]);
        }
    };

    const handleDriveDoubleClick = (drive) => {
        if (disabled) return;
        onNavigate(drive.path);
    };

    const handleCommitEdit = (name) => {
        if (!fakeNewItem) return;
        onCommitNew?.(name, fakeNewItem);
    };

    const columnWidths = { size: sizeWidth, time: timeWidth };

    // ============================================================
    // 全选复选框
    // ============================================================
    const selectableItems = useMemo(
        () => displayFiles.filter((f) => !f.isNewPlaceholder),
        [displayFiles]
    );

    const selectedCountInView = useMemo(
        () => selectableItems.filter((f) => selectedSet.has(f.id)).length,
        [selectableItems, selectedSet]
    );

    const allSelected =
        selectableItems.length > 0 &&
        selectedCountInView === selectableItems.length;

    const someSelected =
        selectedCountInView > 0 && selectedCountInView < selectableItems.length;

    const selectAllRef = useRef(null);
    useEffect(() => {
        if (selectAllRef.current) {
            selectAllRef.current.indeterminate = someSelected;
        }
    }, [someSelected]);

    const handleSelectAllToggle = () => {
        if (disabled) return;

        if (allSelected) {
            const viewIds = new Set(selectableItems.map((f) => f.id));
            onSelectFiles(selectedFiles.filter((id) => !viewIds.has(id)));
        } else {
            const merged = new Set(selectedFiles);
            for (const f of selectableItems) merged.add(f.id);
            onSelectFiles(Array.from(merged));
        }
    };

    const renderContextMenu = () => {
        if (!contextMenu) return null;
        const { x, y, file } = contextMenu;

        const menuWidth = 190;
        const isOnFile = !!file;
        const itemHeight = 28;
        const itemsCount = isOnFile ? 3 : 1;
        const menuHeight = itemsCount * itemHeight + 8;
        const left = Math.min(x, window.innerWidth - menuWidth - 10);
        const top = Math.min(y, window.innerHeight - menuHeight - 10);

        return createPortal(
            <div
                data-portal="true"
                className="file-pane-context-menu fixed z-[999999] bg-[#f5f5f5]
                           border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
                style={{ left, top, minWidth: `${menuWidth}px` }}
                onMouseDown={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.preventDefault()}
            >
                {isOnFile && (
                    <>
                        <MenuItem
                            Icon={RenameIcon}
                            onClick={() => handleContextAction('rename')}
                        >
                            {t('transferFilePane.rename')}
                        </MenuItem>
                        <MenuItem
                            Icon={DeleteIcon}
                            onClick={() => handleContextAction('delete')}
                        >
                            {t('transferFilePane.deleteTitle')}
                        </MenuItem>
                        <div className="border-t border-[#d0d0d0] my-0" />
                    </>
                )}

                <MenuItem
                    Icon={RefreshIcon}
                    onClick={() => handleContextAction('refresh')}
                >
                    {t('transferFilePane.refresh')}
                </MenuItem>
            </div>,
            document.body
        );
    };

    return (
        <div
            ref={rootRef}
            className="flex-1 flex flex-col overflow-hidden min-w-0 gap-1.5"
        >
            <div className="flex-1 flex flex-col overflow-hidden min-h-0
                            rounded-lg border border-[#3d3d3d] bg-[#232326]">

                <div className="flex-shrink-0 bg-[#2a2a2d] border-b border-[#3d3d3d]">
                    <PaneBreadcrumb
                        currentPath={currentPath}
                        onNavigate={onNavigate}
                        disabled={disabled}
                        onBack={onBack}
                        onRefresh={onRefresh}
                        onNewFolder={onNewFolder}
                        drives={drives}
                        shortcuts={shortcuts}
                        compact={compact}
                    />
                </div>

                {!isComputerView && (
                    <div className="flex items-center gap-2 px-3 py-1.5 select-none
                                    text-xs text-gray-400 flex-shrink-0 border-b border-[#3d3d3d]">
                        <span
                            className="flex-shrink-0 flex items-center justify-center"
                            style={{ width: 16, height: 16 }}
                        >
                            <input
                                ref={selectAllRef}
                                type="checkbox"
                                checked={allSelected}
                                disabled={disabled || selectableItems.length === 0}
                                onChange={handleSelectAllToggle}
                                onMouseDown={(e) => e.stopPropagation()}
                                className="w-3.5 h-3.5 accent-[#4a90d9] cursor-pointer
                                           disabled:cursor-not-allowed [color-scheme:dark]"
                                title={
                                    allSelected
                                        ? t('transferFilePane.deselectAll')
                                        : t('transferFilePane.selectAll')
                                }
                            />
                        </span>

                        <span className="w-5 flex-shrink-0" />
                        <button
                            type="button"
                            onClick={() => handleSortClick('name')}
                            className="flex items-center flex-shrink-0
                                       hover:text-gray-200 transition-colors"
                            title={t('transferFilePane.sortByName')}
                        >
                            <span>{t('transferFilePane.name')}</span>
                            {getSortIcon('name')}
                        </button>

                        <div className="flex-1 min-w-0 flex items-center gap-1">
                            <div className="relative flex-1 min-w-0">
                                <input
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder={t('transferFilePane.search')}
                                    className="w-full pl-6 pr-6 py-0.5 bg-[#232326] text-gray-300 text-xs
                                               border border-[#3d3d3d] rounded
                                               focus:outline-none focus:border-[#4a90d9]
                                               placeholder:text-gray-600"
                                    spellCheck={false}
                                />
                                <span className="absolute left-1.5 top-1/2 -translate-y-1/2
                                                 text-gray-500 text-[10px] pointer-events-none">
                                    🔍
                                </span>
                                {searchQuery && (
                                    <button
                                        onClick={() => setSearchQuery('')}
                                        className="absolute right-1 top-1/2 -translate-y-1/2
                                                   w-4 h-4 flex items-center justify-center rounded
                                                   text-gray-500 hover:text-gray-300 hover:bg-[#3d3d3d]
                                                   transition-colors text-[10px]"
                                        title={t('transferFilePane.clearSearch')}
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>

                            <button
                                onClick={() => setShowHiddenFiles((v) => !v)}
                                className={`flex-shrink-0 w-5 h-5 flex items-center justify-center rounded
                                           transition-colors text-[11px]
                                           ${showHiddenFiles
                                               ? 'bg-[#4a90d9] text-white'
                                               : 'text-gray-500 hover:text-gray-300 hover:bg-[#3d3d3d]'}`}
                                title={showHiddenFiles ? t('transferFilePane.hideHidden') : t('transferFilePane.showHidden')}
                            >
                                {showHiddenFiles ? '👁' : '👁‍🗨'}
                            </button>
                        </div>

                        {!compact && showSize && (
                            <div className="flex items-center flex-shrink-0 justify-end relative"
                                 style={{ width: `${sizeWidth}px` }}>
                                <button
                                    className="hover:text-gray-200 transition-colors
                                               flex items-center justify-end w-full"
                                    onClick={() => handleSortClick('size')}
                                >
                                    <span>{t('transferFilePane.size')}</span>
                                    {getSortIcon('size')}
                                </button>
                                <div
                                    className="absolute -right-1 top-0 bottom-0 w-2 cursor-col-resize
                                               flex items-center justify-center group"
                                    onMouseDown={(e) => handleResizeStart('size', e)}
                                >
                                    <div className="w-px h-3 bg-transparent group-hover:bg-[#4a90d9] transition-colors" />
                                </div>
                            </div>
                        )}

                        {!compact && showTime && (
                            <div className="flex items-center flex-shrink-0 justify-end relative"
                                 style={{ width: `${timeWidth}px` }}>
                                <button
                                    className="hover:text-gray-200 transition-colors
                                               flex items-center justify-end w-full"
                                    onClick={() => handleSortClick('modified')}
                                >
                                    <span>{t('transferFilePane.modifiedTime')}</span>
                                    {getSortIcon('modified')}
                                </button>
                                <div
                                    className="absolute -right-1 top-0 bottom-0 w-2 cursor-col-resize
                                               flex items-center justify-center group"
                                    onMouseDown={(e) => handleResizeStart('time', e)}
                                >
                                    <div className="w-px h-3 bg-transparent group-hover:bg-[#4a90d9] transition-colors" />
                                </div>
                            </div>
                        )}
                    </div>
                )}

                <div
                    ref={listContainerRef}
                    data-transfer-list="true"
                    className="flex-1 overflow-y-auto overflow-x-hidden min-h-0 bg-[#232326]
                               [&::-webkit-scrollbar]:w-2
                               [&::-webkit-scrollbar-track]:bg-transparent
                               [&::-webkit-scrollbar-thumb]:bg-white/15
                               [&::-webkit-scrollbar-thumb]:rounded-full
                               [&::-webkit-scrollbar-thumb:hover]:bg-white/30
                               [scrollbar-width:thin]
                               [scrollbar-color:rgba(255,255,255,0.15)_transparent]"
                    onContextMenu={(e) => {
                        handleBlankContextMenu(e);
                    }}
                >
                    {loading ? (
                        <div className="flex items-center justify-center h-full text-gray-500 text-sm">
                            <svg className="animate-spin h-5 w-5 mr-2 text-blue-400" viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                            {t('transferFilePane.loading')}
                        </div>
                    ) : disabled ? (
                        <div className="flex items-center justify-center h-full text-gray-600 text-sm">
                            {t('transferFilePane.disconnected')}
                        </div>
                    ) : isComputerView ? (
                        <div className="p-3">
                            <div className="mb-4">
                                <div className="text-xs text-gray-500 mb-2 px-1">{t('transferFilePane.disks')}</div>
                                <div className="grid grid-cols-2 gap-2">
                                    {drives.map((drive) => (
                                        <button
                                            key={drive.path}
                                            onClick={() => handleDriveClick(drive)}
                                            onDoubleClick={() => handleDriveDoubleClick(drive)}
                                            className={`flex items-center gap-2 px-3 py-2 rounded-lg
                                                       bg-[#252528] hover:bg-[#2d3d4d]
                                                       border transition-colors text-left min-w-0 ${
                                                selectedSet.has(drive.path)
                                                    ? 'border-[#4a90d9] bg-[#2d3d4d]'
                                                    : 'border-[#3d3d3d] hover:border-[#4a90d9]'
                                            }`}
                                        >
                                            <span className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                                                <WinDisk className="w-5 h-5" />
                                            </span>
                                            <span className="text-sm text-gray-300 font-medium truncate flex-shrink-0 min-w-[2.5rem]">
                                                {drive.name}
                                            </span>
                                            {!compact && (
                                                <span className="flex-1 text-xs text-gray-500 truncate text-left">
                                                    {drive.path}
                                                </span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {shortcuts.length > 0 && (
                                <div>
                                    <div className="text-xs text-gray-500 mb-2 px-1">{t('transferFilePane.quickAccess')}</div>
                                    <div className="grid grid-cols-2 gap-2">
                                        {shortcuts.map((sc) => {
                                            const IconComp = SHORTCUT_SVG[sc.key];
                                            return (
                                                <button
                                                    key={sc.path}
                                                    onClick={() => handleDriveClick(sc)}
                                                    onDoubleClick={() => handleDriveDoubleClick(sc)}
                                                    title={sc.path}
                                                    className={`flex items-center gap-2 px-3 py-2 rounded-lg
                                                               bg-[#252528] hover:bg-[#2d3d4d]
                                                               border transition-colors text-left min-w-0 ${
                                                        selectedSet.has(sc.path)
                                                            ? 'border-[#4a90d9] bg-[#2d3d4d]'
                                                            : 'border-[#3d3d3d] hover:border-[#4a90d9]'
                                                    }`}
                                                >
                                                    <span className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                                                        {IconComp ? (
                                                            <IconComp className="w-5 h-5" />
                                                        ) : (
                                                            <span className="text-base">{sc.icon || '📁'}</span>
                                                        )}
                                                    </span>
                                                    <span className="text-sm text-gray-300 font-medium truncate flex-shrink-0 min-w-[2.5rem]">
                                                        {sc.name}
                                                    </span>
                                                    {!compact && (
                                                        <span className="flex-1 text-xs text-gray-500 truncate text-left">
                                                            {shortenPath(sc.path, homeDir)}
                                                        </span>
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}
                        </div>
                    ) : displayFiles.length === 0 ? (
                        <div
                            className="flex items-center justify-center h-full text-gray-600 text-sm"
                            onContextMenu={handleBlankContextMenu}
                        >
                            <div className="text-center">
                                <EmptyDirectoryIcon className="w-10 h-10 mx-auto mb-2" />
                                <div>
                                    {searchQuery.trim()
                                        ? t('transferFilePane.noMatch', { query: searchQuery.trim() })
                                        : t('transferFilePane.emptyDir')}
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div
                            style={{
                                height: `${virtualizer.getTotalSize()}px`,
                                width: '100%',
                                position: 'relative',
                            }}
                        >
                            {virtualizer.getVirtualItems().map((virtualRow) => {
                                const file = displayFiles[virtualRow.index];
                                if (!file) return null;

                                const isNewEditing = file.isNewPlaceholder === true;
                                const isRenameEditing = renamingId === file.id;
                                const isEditing = isNewEditing || isRenameEditing;
                                const isSelected = isEditing ? true : selectedSet.has(file.id);

                                return (
                                    <div
                                        key={file.id}
                                        style={{
                                            position: 'absolute',
                                            top: 0,
                                            left: 0,
                                            width: '100%',
                                            height: `${virtualRow.size}px`,
                                            transform: `translateY(${virtualRow.start}px)`,
                                        }}
                                    >
                                        <FileListItem
                                            file={file}
                                            selected={isSelected}
                                            onClick={(e) => handleFileClick(file, e)}
                                            onDoubleClick={() => handleFileDoubleClick(file)}
                                            onContextMenu={
                                                isNewEditing
                                                    ? undefined
                                                    : (e) => handleFileContextMenu(file, e)
                                            }
                                            onToggleSelect={handleToggleSelect}
                                            isEditing={isEditing}
                                            onCommitEdit={
                                                isNewEditing
                                                    ? handleCommitEdit
                                                    : handleRenameCommit
                                            }
                                            onCancelEdit={
                                                isNewEditing
                                                    ? onCancelNew
                                                    : handleRenameCancel
                                            }
                                            columnWidths={columnWidths}
                                            compact={compact}
                                            showSize={!compact && showSize}
                                            showTime={!compact && showTime}
                                        />
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>

            <div
                className={`flex flex-shrink-0 ${
                    buttonAlign === 'start' ? 'justify-start' : 'justify-end'
                }`}
            >
                <button
                    onClick={onTransfer}
                    disabled={transferDisabled || disabled}
                    className={`px-4 py-1.5 rounded text-sm font-medium transition-colors ${
                        transferDisabled || disabled
                            ? 'bg-[#3d3d3d] text-[#777777] cursor-not-allowed'
                            : 'bg-[#4a90d9] hover:bg-[#3a7bc8] text-white'
                    }`}
                >
                    {transferLabel}
                    {selectedFiles.length > 0 && ` (${selectedFiles.length})`}
                </button>
            </div>

            {renderContextMenu()}
        </div>
    );
}

function MenuItem({ Icon, onClick, children }) {
    return (
        <button
            onClick={onClick}
            className="w-full text-left px-3 py-1 text-[13px] leading-5 transition-colors
                       flex items-center gap-2
                       text-[#333333] hover:bg-[#4a90d9] hover:text-white"
        >
            <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                <Icon className="w-4 h-4" />
            </span>
            <span className="flex-1 min-w-0 truncate">{children}</span>
        </button>
    );
}

export default FilePane;