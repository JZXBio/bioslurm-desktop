// src/components/Transfer/TransferPanel.jsx
import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import useTransferStore from '../../store/transferStore';
import { TransferDialogRootContext } from './dialogs/DialogRoot';
import { DialogConfirmHost } from './dialogs/DialogConfirm';
import { ConflictChoiceHost } from './dialogs/ConflictChoiceHost';
import TransferToast from './common/TransferToast';
import PanelTitleBar from './PanelTitleBar';
import PanelBody from './PanelBody';
import TransferHistory from '../Navigate/TransferHistory';
import { useConfirm } from './hooks/useConfirm';
import { useToast } from './hooks/useToast';
import { useConflictChoice } from './hooks/useConflictChoice';

const DEFAULT_PANEL_WIDTH = 1000;
const DEFAULT_PANEL_HEIGHT = 700;
const TITLE_BAR_HEIGHT = 40;

const MIN_PANEL_WIDTH = 900;
const MIN_PANEL_HEIGHT = 500;

const DRAG_THRESHOLD = 5;
// Keep this much of the floating panel reachable when it is dragged past a
// viewport edge.
const MIN_VISIBLE_PANEL = 80;

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

const normalizeDirPath = (value) => {
    const path = String(value || '').replace(/[\\/]+$/, '');
    return path || '/';
};

const dirnameOfPath = (value) => {
    const path = String(value || '');
    const index = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
    if (index <= 0) return index === 0 ? path.slice(0, 1) : '';
    return path.slice(0, index);
};

const joinTargetPath = (base, rel) => {
    const basePath = String(base || '');
    const sep = basePath.includes('\\') ? '\\' : '/';
    const cleanBase = basePath.replace(/[\\/]+$/, '');
    const cleanRel = String(rel || '').replace(/^[\\/]+/, '').split(/[\\/]/).join(sep);
    if (!cleanBase) return cleanRel;
    return cleanBase === '/' ? `/${cleanRel}` : `${cleanBase}${sep}${cleanRel}`;
};

const isSameDirectory = (left, right, caseInsensitive = false) => {
    const a = normalizeDirPath(left);
    const b = normalizeDirPath(right);
    return caseInsensitive ? a.toLowerCase() === b.toLowerCase() : a === b;
};

function TransferPanel({
    visible,
    server,
    sshConnected,
    openIntent,
    onIntentConsumed,
}) {
    const { t } = useTranslation();
    // ---------- 本地 ----------
    const [localPath, setLocalPath] = useState('');
    const [localFiles, setLocalFiles] = useState([]);
    const [localLoading, setLocalLoading] = useState(false);
    const [localSelected, setLocalSelected] = useState([]);
    const [localDrives, setLocalDrives] = useState([]);
    const [localShortcuts, setLocalShortcuts] = useState([]);
    const [localHistory, setLocalHistory] = useState([]);
    const [localHistoryIndex, setLocalHistoryIndex] = useState(-1);
    const [localEditingNew, setLocalEditingNew] = useState(false);
    const [renamingLocalId, setRenamingLocalId] = useState(null);

    // ---------- 远程 ----------
    const [remotePath, setRemotePath] = useState('');
    const [remoteFiles, setRemoteFiles] = useState([]);
    const [remoteLoading, setRemoteLoading] = useState(false);
    const [remoteSelected, setRemoteSelected] = useState([]);
    const [remoteHomeDir, setRemoteHomeDir] = useState('');
    const [remoteHistory, setRemoteHistory] = useState([]);
    const [remoteHistoryIndex, setRemoteHistoryIndex] = useState(-1);
    const [remoteEditingNew, setRemoteEditingNew] = useState(false);
    const [renamingRemoteId, setRenamingRemoteId] = useState(null);

    const localPathRef = useRef(localPath);
    const remotePathRef = useRef(remotePath);
    useEffect(() => { localPathRef.current = localPath; }, [localPath]);
    useEffect(() => { remotePathRef.current = remotePath; }, [remotePath]);

    // ---------- 面板 ----------
    const [queueOpen, setQueueOpen] = useState(true);
    const [historyOpen, setHistoryOpen] = useState(false);
    const [historyNonce, setHistoryNonce] = useState(0);

    useEffect(() => {
        if (!visible) setHistoryOpen(false);
    }, [visible]);
    const [panesCollapsed, setPanesCollapsed] = useState(false);
    const [isMaximized, setIsMaximized] = useState(false);
    const [focusedPane, setFocusedPane] = useState(null);

    const [panelPosition, setPanelPosition] = useState(() => {
        const w = typeof window !== 'undefined' ? window.innerWidth : 1920;
        const h = typeof window !== 'undefined' ? window.innerHeight : 1080;
        return {
            x: Math.max(0, Math.round((w - DEFAULT_PANEL_WIDTH) / 2)),
            y: Math.max(TITLE_BAR_HEIGHT, Math.round((h - DEFAULT_PANEL_HEIGHT) / 2)),
        };
    });
    const [panelSize, setPanelSize] = useState({
        width: DEFAULT_PANEL_WIDTH,
        height: DEFAULT_PANEL_HEIGHT,
    });

    const hasCenteredOnceRef = useRef(false);
    const loadedRemotePathRef = useRef(null);
    const recoveredOnceRef = useRef(false);
    const prevServerIdRef = useRef(null);

    const pendingIntentRef = useRef(null);
    const pendingLocalIntentRef = useRef(null);
    const handledLocalIntentRef = useRef(null);
    const [localIntentVersion, setLocalIntentVersion] = useState(0);
    const [remoteIntentVersion, setRemoteIntentVersion] = useState(0);

    const localInitializedRef = useRef(false);

    // 拖拽
    const [isDraggingPanel, setIsDraggingPanel] = useState(false);
    const dragStartRef = useRef({ mouseX: 0, mouseY: 0, panelX: 0, panelY: 0 });
    const pendingPosRef = useRef(null);
    const rafRef = useRef(null);
    const maximizedMouseDownRef = useRef({ x: 0, y: 0 });
    const isMaximizedAtMouseDownRef = useRef(false);

    // 缩放
    const [isResizingPanel, setIsResizingPanel] = useState(false);
    const resizeStartRef = useRef({
        mouseX: 0, mouseY: 0,
        width: DEFAULT_PANEL_WIDTH, height: DEFAULT_PANEL_HEIGHT,
    });
    const pendingSizeRef = useRef(null);
    const resizeRafRef = useRef(null);

    const panelRef = useRef(null);
    const dialogRootRef = useRef(null);
    const localPaneRef = useRef(null);
    const remotePaneRef = useRef(null);

    const confirm = useConfirm();
    const toast = useToast();
    const conflictChoice = useConflictChoice();

    const confirmLargeTransfer = useCallback(async (plan) => {
        const totalFiles = Number(plan?.totalFiles) || 0;
        if (totalFiles <= 1000) return true;
        return confirm({
            title: t('transferPanel.tooManyTitle'),
            message: t('transferPanel.tooManyMessage', { total: totalFiles }),
            confirmText: t('transferPanel.keepGoing'),
            cancelText: t('transferPanel.cancelAndPack'),
            danger: false,
        });
    }, [confirm]);

    const addTaskWithId = useTransferStore((s) => s.addTaskWithId);
    const addTaskFromRecovery = useTransferStore((s) => s.addTaskFromRecovery);
    const updateProgress = useTransferStore((s) => s.updateProgress);
    const updateFileStatus = useTransferStore((s) => s.updateFileStatus);
    const completeTask = useTransferStore((s) => s.completeTask);
    const transferTasks = useTransferStore((s) => s.tasks);

    const totalTaskCount = transferTasks.length;
    const activeTaskCount = useMemo(() => {
        return transferTasks.filter(
            (t) => t.status === 'running' || t.status === 'pending' || t.status === 'paused'
        ).length;
    }, [transferTasks]);

    // ============================================================
    // 切换服务器：重置远端
    // ============================================================
    useEffect(() => {
        const currentServerId = server?.id || null;
        if (prevServerIdRef.current === null) {
            prevServerIdRef.current = currentServerId;
            return;
        }
        if (prevServerIdRef.current === currentServerId) return;

        prevServerIdRef.current = currentServerId;

        setRemotePath('');
        setRemoteFiles([]);
        setRemoteHomeDir('');
        setRemoteSelected([]);
        setRemoteHistory([]);
        setRemoteHistoryIndex(-1);
        setRemoteEditingNew(false);
        setRenamingRemoteId(null);

        loadedRemotePathRef.current = null;
        recoveredOnceRef.current = false;
        pendingIntentRef.current = null;
    }, [server?.id]);

    const closePanel = useCallback(() => {
        window.dispatchEvent(new CustomEvent('bioslurm-toggle-transfer'));
    }, []);

    const toggleMaximize = useCallback(() => {
        isMaximizedAtMouseDownRef.current = false;
        setIsMaximized((v) => !v);
    }, []);

    const togglePanesCollapsed = useCallback(() => {
        setPanesCollapsed((v) => !v);
    }, []);

    // ============================================================
    // 首次可见居中
    // ============================================================
    useEffect(() => {
        if (!visible) return;
        if (hasCenteredOnceRef.current) return;
        hasCenteredOnceRef.current = true;

        const w = window.innerWidth;
        const availableH = window.innerHeight - TITLE_BAR_HEIGHT;

        if (panelSize.width > w || panelSize.height > availableH) {
            setIsMaximized(true);
            return;
        }

        const x = Math.max(0, Math.round((w - panelSize.width) / 2));
        const y = Math.max(
            TITLE_BAR_HEIGHT,
            Math.round((window.innerHeight - panelSize.height) / 2)
        );
        setPanelPosition({ x, y });
    }, [visible, panelSize.width, panelSize.height]);

    // Keep the floating transfer window reachable when the app window is
    // resized smaller: if any edge of the panel would be clipped by the window,
    // maximize it once. Resizing back up does not undo the maximize.
    useEffect(() => {
        if (!visible || isMaximized) return undefined;

        let rafId = null;
        const checkAfterResize = () => {
            rafId = null;
            if (isMaximized) return;
            const winW = window.innerWidth;
            const winH = window.innerHeight;
            const x = panelPosition.x;
            const y = panelPosition.y;
            const w = panelSize.width;
            const h = panelSize.height;
            const clipped = x + w < MIN_VISIBLE_PANEL || y < 0
                || x + w > winW + 1
                || y + h > winH + 1;
            if (clipped) {
                isMaximizedAtMouseDownRef.current = false;
                setIsMaximized(true);
            }
        };

        const handleResize = () => {
            if (rafId === null) {
                rafId = requestAnimationFrame(checkAfterResize);
            }
        };

        window.addEventListener('resize', handleResize);
        return () => {
            window.removeEventListener('resize', handleResize);
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, [visible, isMaximized, panelPosition.x, panelPosition.y, panelSize.width, panelSize.height]);

    // ============================================================
    // 点击面板外部隐藏
    // ============================================================
    useEffect(() => {
        if (!visible) return;

        const isFloatingLayer = (el) => {
            let node = el;
            let depth = 0;
            while (node && node !== document.body && depth < 30) {
                if (node.nodeType === 1) {
                    if (node.hasAttribute && node.hasAttribute('data-portal')) return true;
                    const role = node.getAttribute && node.getAttribute('role');
                    if (role === 'menu' || role === 'dialog') return true;
                    try {
                        const style = window.getComputedStyle(node);
                        if (style.position === 'fixed') {
                            const z = parseInt(style.zIndex, 10);
                            if (!isNaN(z) && z >= 100) return true;
                            if (style.zIndex === 'auto') return true;
                        }
                    } catch (e) {}
                }
                node = node.parentNode;
                depth++;
            }
            return false;
        };

        const handleMouseDownOutside = (e) => {
            if (isDraggingPanel || isResizingPanel) return;
            const panel = panelRef.current;
            if (!panel) return;
            const target = e.target;
            if (!target) { closePanel(); return; }
            if (target instanceof Element && target.closest('[data-toggle-target="transfer"]')) return;
            // Title bar interactions (maximize / minimize / settings / drag)
            // are app chrome, not a click on the desktop; they must not close
            // the transfer panel.
            if (target instanceof Element && target.closest('[data-app-titlebar="true"]')) return;
            if (typeof panel.contains === 'function' && target instanceof Node) {
                if (panel.contains(target)) return;
            }
            if (target instanceof Element && isFloatingLayer(target)) return;
            closePanel();
        };

        const timer = setTimeout(() => {
            document.addEventListener('mousedown', handleMouseDownOutside, true);
        }, 100);

        return () => {
            clearTimeout(timer);
            document.removeEventListener('mousedown', handleMouseDownOutside, true);
        };
    }, [visible, isDraggingPanel, isResizingPanel, closePanel]);

    // ============================================================
    // 点击非可交互区域 → 清空选中
    // ============================================================
    useEffect(() => {
        if (!visible) return;

        const handleMouseDown = (e) => {
            if (isDraggingPanel || isResizingPanel) return;
            const panel = panelRef.current;
            if (!panel) return;
            const target = e.target;
            if (!(target instanceof Node)) return;
            if (!panel.contains(target)) return;
            if (!(target instanceof Element)) return;

            if (target.closest('[data-file-item="true"]')) return;
            if (target.closest('[data-transfer-list="true"]')) return;
            if (target.closest('button')) return;
            if (target.closest('input')) return;
            if (target.closest('textarea')) return;
            if (target.closest('select')) return;
            if (target.closest('a')) return;
            if (target.closest('[data-portal="true"]')) return;
            if (target.closest('[role="menu"]')) return;
            if (target.closest('[role="dialog"]')) return;
            if (target.closest('[data-resize-handle="true"]')) return;

            if (localEditingNew || remoteEditingNew) return;
            if (renamingLocalId || renamingRemoteId) return;
            if (localSelected.length === 0 && remoteSelected.length === 0) return;

            setLocalSelected([]);
            setRemoteSelected([]);
        };

        document.addEventListener('mousedown', handleMouseDown, true);
        return () => document.removeEventListener('mousedown', handleMouseDown, true);
    }, [
        visible, isDraggingPanel, isResizingPanel,
        localEditingNew, remoteEditingNew,
        renamingLocalId, renamingRemoteId,
        localSelected.length, remoteSelected.length,
    ]);

    // ============================================================
    // F2 / Delete / Escape
    // ============================================================
    useEffect(() => {
        if (!visible) return;

        const handleKeyDown = (e) => {
            const panel = panelRef.current;
            if (!panel) return;
            const activeElement = document.activeElement;
            if (!activeElement) return;
            if (!panel.contains(activeElement)) return;

            if (
                activeElement.tagName === 'INPUT' ||
                activeElement.tagName === 'TEXTAREA' ||
                activeElement.tagName === 'SELECT' ||
                activeElement.isContentEditable
            ) return;

            if (e.key === 'F2') {
                e.preventDefault();
                e.stopPropagation();
                if (focusedPane === 'local') {
                    if (localSelected.length === 1) setRenamingLocalId(localSelected[0]);
                } else if (focusedPane === 'remote') {
                    if (remoteSelected.length === 1) setRenamingRemoteId(remoteSelected[0]);
                }
                return;
            }

            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (focusedPane === 'local') {
                    if (localSelected.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const filesToDelete = localFiles.filter(f => localSelected.includes(f.id));
                    if (filesToDelete.length === 0) return;

                    (async () => {
                        const names = filesToDelete.map(f => f.name).join('、');
                        const ok = await confirm({
                            title: t('transferPanel.deleteLocalTitle'),
                            message: filesToDelete.length === 1
                                ? t('transferPanel.deleteLocalOne', { name: filesToDelete[0].name })
                                : t('transferPanel.deleteLocalMany', { count: filesToDelete.length, names }),
                            confirmText: t('transferPanel.delete'),
                            cancelText: t('transferPanel.cancel'),
                            danger: true,
                        });
                        if (!ok) return;
                        for (const file of filesToDelete) await handleLocalDelete(file);
                    })();
                } else if (focusedPane === 'remote') {
                    if (remoteSelected.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const filesToDelete = remoteFiles.filter(f => remoteSelected.includes(f.id));
                    if (filesToDelete.length === 0) return;

                    (async () => {
                        const names = filesToDelete.map(f => f.name).join('、');
                        const ok = await confirm({
                            title: t('transferPanel.deleteRemoteTitle'),
                            message: filesToDelete.length === 1
                                ? t('transferPanel.deleteRemoteOne', { name: filesToDelete[0].name })
                                : t('transferPanel.deleteRemoteMany', { count: filesToDelete.length, names }),
                            confirmText: t('transferPanel.delete'),
                            cancelText: t('transferPanel.cancel'),
                            danger: true,
                        });
                        if (!ok) return;
                        for (const file of filesToDelete) await handleRemoteDelete(file);
                    })();
                }
                return;
            }

            if (e.key === 'Escape') {
                if (renamingLocalId) { setRenamingLocalId(null); return; }
                if (renamingRemoteId) { setRenamingRemoteId(null); return; }
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [
        visible, focusedPane, localSelected, remoteSelected,
        localFiles, remoteFiles, renamingLocalId, renamingRemoteId, confirm,
    ]);

    // ============================================================
    // 拖拽
    // ============================================================
    const exitMaximizeAndStartDrag = useCallback((e) => {
        const restoreWidth = panelSize.width || DEFAULT_PANEL_WIDTH;
        const restoreHeight = panelSize.height || DEFAULT_PANEL_HEIGHT;
        const winW = window.innerWidth;
        const winH = window.innerHeight;

        let newX = e.clientX - restoreWidth / 2;
        let newY = e.clientY - TITLE_BAR_HEIGHT / 2;
        // Allow the panel to extend past the left edge too, keeping a strip
        // visible so it can still be dragged back.
        newX = Math.max(MIN_VISIBLE_PANEL - restoreWidth, Math.min(winW - MIN_VISIBLE_PANEL, newX));
        newY = Math.max(TITLE_BAR_HEIGHT, Math.min(winH - 40, newY));

        setIsMaximized(false);
        setPanelPosition({ x: newX, y: newY });

        setIsDraggingPanel(true);
        dragStartRef.current = {
            mouseX: e.clientX, mouseY: e.clientY,
            panelX: newX, panelY: newY,
        };
        pendingPosRef.current = null;
        const el = panelRef.current;
        if (el) el.style.willChange = 'transform';
    }, [panelSize.width, panelSize.height]);

    const handleTitleBarMouseDown = useCallback((e) => {
        if (e.button !== 0) return;
        const t = e.target;
        if (t && typeof t.closest === 'function') {
            if (
                t.closest('button') || t.closest('input') ||
                t.closest('select') || t.closest('a') || t.closest('.no-drag')
            ) return;
        }
        e.preventDefault();
        e.stopPropagation();

        if (isMaximized) {
            maximizedMouseDownRef.current = { x: e.clientX, y: e.clientY };
            isMaximizedAtMouseDownRef.current = true;
            return;
        }

        setIsDraggingPanel(true);
        const startX = panelPosition.x;
        const startY = Math.max(TITLE_BAR_HEIGHT, panelPosition.y);
        if (startY !== panelPosition.y) {
            setPanelPosition({ x: startX, y: startY });
        }
        dragStartRef.current = {
            mouseX: e.clientX, mouseY: e.clientY,
            panelX: startX, panelY: startY,
        };
        pendingPosRef.current = null;
        const el = panelRef.current;
        if (el) el.style.willChange = 'transform';
    }, [panelPosition, isMaximized]);

    const handleTitleBarDoubleClick = useCallback((e) => {
        const t = e.target;
        if (t && typeof t.closest === 'function') {
            if (
                t.closest('button') || t.closest('input') ||
                t.closest('select') || t.closest('a') || t.closest('.no-drag')
            ) return;
        }
        toggleMaximize();
    }, [toggleMaximize]);

    useEffect(() => {
        const handleMouseMove = (e) => {
            if (isMaximizedAtMouseDownRef.current) {
                const dx = e.clientX - maximizedMouseDownRef.current.x;
                const dy = e.clientY - maximizedMouseDownRef.current.y;
                if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
                    isMaximizedAtMouseDownRef.current = false;
                    exitMaximizeAndStartDrag(e);
                }
                return;
            }
            if (!isDraggingPanel) return;

            const dx = e.clientX - dragStartRef.current.mouseX;
            const dy = e.clientY - dragStartRef.current.mouseY;

            let newX = dragStartRef.current.panelX + dx;
            let newY = dragStartRef.current.panelY + dy;

            const winW = window.innerWidth;
            const winH = window.innerHeight;
            // Allow the panel to extend past the app's left edge (and above
            // the left rail) while keeping a reachable strip visible.
            const minX = MIN_VISIBLE_PANEL - panelSize.width;
            const maxX = winW - MIN_VISIBLE_PANEL;
            newX = Math.max(minX, Math.min(maxX, newX));

            const minY = TITLE_BAR_HEIGHT;
            const maxY = winH - 40;
            newY = Math.max(minY, Math.min(maxY, newY));

            pendingPosRef.current = { x: newX, y: newY };

            if (!rafRef.current) {
                rafRef.current = requestAnimationFrame(() => {
                    rafRef.current = null;
                    const pos = pendingPosRef.current;
                    if (!pos) return;
                    const el = panelRef.current;
                    if (!el) return;
                    el.style.transform = `translate3d(${pos.x - panelPosition.x}px, ${pos.y - panelPosition.y}px, 0)`;
                });
            }
        };

        const handleMouseUp = () => {
            isMaximizedAtMouseDownRef.current = false;
            if (!isDraggingPanel) return;
            setIsDraggingPanel(false);

            const pos = pendingPosRef.current;
            const el = panelRef.current;
            if (pos && el) {
                el.style.transform = '';
                el.style.willChange = '';
                setPanelPosition(pos);
            } else if (el) {
                el.style.willChange = '';
            }
            pendingPosRef.current = null;
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [
        isDraggingPanel, panelSize.width,
        panelPosition.x, panelPosition.y,
        exitMaximizeAndStartDrag,
    ]);

    // ============================================================
    // 缩放
    // ============================================================
    const handleResizeMouseDown = useCallback((e) => {
        if (e.button !== 0) return;
        if (isMaximized) return;
        e.preventDefault();
        e.stopPropagation();

        setIsResizingPanel(true);
        resizeStartRef.current = {
            mouseX: e.clientX, mouseY: e.clientY,
            width: panelSize.width, height: panelSize.height,
        };
        pendingSizeRef.current = null;
        document.body.style.cursor = 'nwse-resize';
        document.body.style.userSelect = 'none';
        const el = panelRef.current;
        if (el) el.style.willChange = 'width, height';
    }, [isMaximized, panelSize.width, panelSize.height]);

    useEffect(() => {
        if (!isResizingPanel) return;

        const handleMouseMove = (e) => {
            const dx = e.clientX - resizeStartRef.current.mouseX;
            const dy = e.clientY - resizeStartRef.current.mouseY;
            const nextWidth = Math.max(MIN_PANEL_WIDTH, resizeStartRef.current.width + dx);
            const nextHeight = Math.max(MIN_PANEL_HEIGHT, resizeStartRef.current.height + dy);

            pendingSizeRef.current = { width: nextWidth, height: nextHeight };

            if (!resizeRafRef.current) {
                resizeRafRef.current = requestAnimationFrame(() => {
                    resizeRafRef.current = null;
                    const size = pendingSizeRef.current;
                    if (!size) return;
                    const el = panelRef.current;
                    if (!el) return;
                    el.style.width = `${size.width}px`;
                    el.style.height = `${size.height}px`;
                });
            }
        };

        const handleMouseUp = () => {
            setIsResizingPanel(false);
            const size = pendingSizeRef.current;
            const el = panelRef.current;
            if (size && el) {
                el.style.width = '';
                el.style.height = '';
                el.style.willChange = '';
                setPanelSize(size);
            } else if (el) {
                el.style.willChange = '';
            }
            pendingSizeRef.current = null;
            if (resizeRafRef.current) {
                cancelAnimationFrame(resizeRafRef.current);
                resizeRafRef.current = null;
            }
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);

        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            document.removeEventListener('mouseup', handleMouseUp);
            if (resizeRafRef.current) {
                cancelAnimationFrame(resizeRafRef.current);
                resizeRafRef.current = null;
            }
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };
    }, [isResizingPanel]);

    // ============================================================
    // 选择
    // ============================================================
    const handleLocalSelect = useCallback((ids) => {
        setLocalSelected(ids);
        if (ids.length > 0) { setRemoteSelected([]); setFocusedPane('local'); }
    }, []);

    const handleRemoteSelect = useCallback((ids) => {
        setRemoteSelected(ids);
        if (ids.length > 0) { setLocalSelected([]); setFocusedPane('remote'); }
    }, []);

    // ============================================================
    // 🔥 点击本地磁盘 / 快捷访问
    //   - 只更新本地选中
    //   - 不清远程选中
    //   - 切 focusedPane（让 F2/Delete 作用在本地）
    // ============================================================
    const handleLocalPickDrive = useCallback((drive) => {
        setLocalSelected([drive.path]);
        setFocusedPane('local');
    }, []);

    const handleRemotePickDrive = useCallback((drive) => {
        setRemoteSelected([drive.path]);
        setFocusedPane('remote');
    }, []);

    // ============================================================
    // 静态路径
    // ============================================================
    useEffect(() => {
        if (!visible) return;
        if (localDrives.length > 0 || localShortcuts.length > 0) return;
        window.electronAPI.localFsDrivesAndShortcuts().then((res) => {
            if (res.success) {
                setLocalDrives(res.drives || []);
                setLocalShortcuts(res.shortcuts || []);
            }
        });
    }, [visible, localDrives.length, localShortcuts.length]);

    useEffect(() => {
        if (!visible || !sshConnected) return;
        if (remoteHomeDir) return;
        window.electronAPI.sshExec('echo $HOME').then((res) => {
            if (res.success && res.stdout) {
                const home = res.stdout.trim();
                if (!home) return;
                setRemoteHomeDir(home);
            }
        });
    }, [visible, sshConnected, remoteHomeDir]);

    // ============================================================
    // 目录加载 / 导航
    // ============================================================
    const loadLocal = useCallback(async (path) => {
        if (!path) { setLocalFiles([]); setLocalPath(''); return; }
        setLocalLoading(true);
        try {
            const res = await window.electronAPI.localFsList(path);
            if (res.success) {
                setLocalFiles(res.files);
                setLocalPath(res.currentPath);

                const intent = pendingLocalIntentRef.current;
                if (
                    intent &&
                    intent.localDir === path &&
                    Array.isArray(intent.localPaths)
                ) {
                    const wanted = new Set(intent.localPaths);
                    const ids = (res.files || [])
                        .filter((f) => wanted.has(f.id) || wanted.has(f.path))
                        .map((f) => f.id);

                    if (ids.length > 0) {
                        setLocalSelected(ids);
                        setFocusedPane('local');
                        pendingLocalIntentRef.current = null;
                        onIntentConsumed?.();
                    }
                }
            } else setLocalFiles([]);
        } finally {
            setLocalLoading(false);
        }
    }, [onIntentConsumed]);

    const loadRemote = useCallback(async (path) => {
        if (!path || !sshConnected) return;
        setRemoteLoading(true);
        try {
            const res = await window.electronAPI.sshListFiles(path);
            if (res.success) {
                const files = (res.files || []).map((f) => ({
                    ...f,
                    id: f.path || (path === '/' ? `/${f.name}` : `${path}/${f.name}`),
                    path: f.path || (path === '/' ? `/${f.name}` : `${path}/${f.name}`),
                }));
                setRemoteFiles(files);
                setRemotePath(path);
                loadedRemotePathRef.current = path;

                const intent = pendingIntentRef.current;
                if (
                    intent &&
                    intent.remoteDir === path &&
                    Array.isArray(intent.remotePaths)
                ) {
                    const wanted = new Set(intent.remotePaths);
                    const ids = files
                        .filter((f) => wanted.has(f.path))
                        .map((f) => f.id);

                    if (ids.length > 0) {
                        setRemoteSelected(ids);
                        setFocusedPane('remote');
                        pendingIntentRef.current = null;
                        onIntentConsumed?.();
                    }
                }
            } else setRemoteFiles([]);
        } catch (e) {
            setRemoteFiles([]);
        } finally {
            setRemoteLoading(false);
        }
    }, [sshConnected, onIntentConsumed]);

    const navigateLocal = useCallback((path, pushHistory = true) => {
        if (pushHistory) {
            setLocalHistory((prev) => {
                const newHistory = prev.slice(0, localHistoryIndex + 1);
                newHistory.push(path);
                setLocalHistoryIndex(newHistory.length - 1);
                return newHistory;
            });
        }
        setLocalEditingNew(false);
        setRenamingLocalId(null);
        loadLocal(path);
        setLocalSelected([]);
    }, [localHistoryIndex, loadLocal]);

    const navigateRemote = useCallback((path, pushHistory = true) => {
        if (pushHistory) {
            setRemoteHistory((prev) => {
                const newHistory = prev.slice(0, remoteHistoryIndex + 1);
                newHistory.push(path);
                setRemoteHistoryIndex(newHistory.length - 1);
                return newHistory;
            });
        }
        setRemoteEditingNew(false);
        setRenamingRemoteId(null);
        loadRemote(path);
        setRemoteSelected([]);
    }, [remoteHistoryIndex, loadRemote]);

    useEffect(() => {
        const handleNavigatePath = (event) => {
            const { side, path } = event?.detail || {};
            if (!path) return;
            if (side === 'local') {
                navigateLocal(path);
                setFocusedPane('local');
            } else if (side === 'remote') {
                navigateRemote(path);
                setFocusedPane('remote');
            }
        };
        window.addEventListener('bioslurm-transfer-navigate-path', handleNavigatePath);
        return () => window.removeEventListener('bioslurm-transfer-navigate-path', handleNavigatePath);
    }, [navigateLocal, navigateRemote]);

    // ============================================================
    // 合并 effect：本地初始化 + local-drop intent
    // ============================================================
    useEffect(() => {
        if (!visible) return;
        if (localDrives.length === 0 && localShortcuts.length === 0) return;

        const intent = pendingLocalIntentRef.current;
        if (intent && intent.localDir) {
            localInitializedRef.current = true;

            if (handledLocalIntentRef.current !== intent) {
                handledLocalIntentRef.current = intent;
                if (intent.localDir !== localPath) {
                    navigateLocal(intent.localDir);
                } else {
                    loadLocal(intent.localDir);
                }
            }
            return;
        }

        handledLocalIntentRef.current = null;
        if (localInitializedRef.current) return;

        const isWindows = localDrives.some((d) => /^[A-Za-z]:/.test(d.path));

        if (isWindows) {
            localInitializedRef.current = true;
            setLocalPath('');
            setLocalHistory(['']);
            setLocalHistoryIndex(0);
            return;
        }

        const home = localShortcuts.find((s) => s.key === 'home');
        localInitializedRef.current = true;
        if (home) navigateLocal(home.path, true);
        else if (localDrives.length > 0) navigateLocal(localDrives[0].path, true);
    }, [
        visible,
        localDrives,
        localShortcuts,
        localPath,
        openIntent,
        localIntentVersion,
        navigateLocal,
        loadLocal,
    ]);

    // ============================================================
    // 合并 effect：远程初始化 + download intent
    // ============================================================
    useEffect(() => {
        if (!visible || !sshConnected) return;
        if (!remoteHomeDir) return;

        const intent = pendingIntentRef.current;
        if (intent && intent.remoteDir) {
            if (intent.remoteDir !== remotePath) {
                navigateRemote(intent.remoteDir);
                if (!Array.isArray(intent.remotePaths)) {
                    pendingIntentRef.current = null;
                }
            } else {
                loadRemote(intent.remoteDir);
                if (!Array.isArray(intent.remotePaths)) {
                    pendingIntentRef.current = null;
                }
            }
            return;
        }

        if (loadedRemotePathRef.current) return;
        if (remotePath) return;
        navigateRemote(remoteHomeDir);
    }, [
        visible,
        sshConnected,
        remoteHomeDir,
        remotePath,
        openIntent,
        remoteIntentVersion,
        navigateRemote,
        loadRemote,
    ]);

    // ============================================================
    // openIntent 处理
    // ============================================================
    useEffect(() => {
        if (!visible) return;
        if (!openIntent) return;

        if (openIntent.mode === 'download') {
            pendingIntentRef.current = {
                remoteDir: openIntent.remoteDir,
                remotePaths: openIntent.remotePaths,
            };
            setQueueOpen(true);
            // Trigger the remote-init effect again after the pending intent is
            // stored. Without this, the first click only opens the panel and
            // the second click is needed to navigate/select the file.
            setRemoteIntentVersion((version) => version + 1);
            return;
        }

        if (openIntent.mode === 'local-drop') {
            pendingLocalIntentRef.current = {
                localDir: openIntent.localDir,
                localPaths: openIntent.localPaths,
            };
            setLocalIntentVersion((version) => version + 1);
            if (openIntent.remoteDir) {
                pendingIntentRef.current = { remoteDir: openIntent.remoteDir };
                setRemoteIntentVersion((version) => version + 1);
            } else {
                pendingIntentRef.current = null;
            }
            setQueueOpen(true);
            return;
        }
    }, [visible, openIntent]);

    // 把刚完成的文件增量加入当前正在显示的目标目录，避免整目录重载
    const appendCompletedFileToList = useCallback((data) => {
        if (!data || data.status !== 'success') return;
        const task = useTransferStore.getState().tasks.find((item) => item.id === data.taskId);
        if (!task) return;

        const relPath = data.relPath || data.fileName;
        if (!relPath) return;
        const fullPath = joinTargetPath(task.targetPath, relPath);
        if (!fullPath) return;
        const targetDir = dirnameOfPath(fullPath);
        const isUpload = task.direction === 'upload';

        if (isUpload) {
            if (!isSameDirectory(targetDir, remotePathRef.current, false)) return;
        } else if (!isSameDirectory(targetDir, localPathRef.current, true)) {
            return;
        }

        const item = {
            id: fullPath,
            name: data.fileName || String(relPath).split(/[\\/]/).pop(),
            path: fullPath,
            isDirectory: !!data.isDirectory,
            size: data.size || 0,
            modifyTime: new Date().toISOString(),
        };
        const upsert = (prev) => {
            const index = prev.findIndex((f) => f.id === item.id || f.path === item.path);
            if (index < 0) return [...prev, item];
            const next = [...prev];
            next[index] = { ...next[index], ...item };
            return next;
        };
        if (isUpload) setRemoteFiles(upsert);
        else setLocalFiles(upsert);
    }, []);

    // ============================================================
    // 传输 IPC
    // ============================================================
    useEffect(() => {
        let pendingProgress = null;
        let progressRaf = null;

        const progressHandler = (data) => {
            pendingProgress = data;
            if (progressRaf) return;
            progressRaf = requestAnimationFrame(() => {
                progressRaf = null;
                const p = pendingProgress;
                pendingProgress = null;
                if (!p) return;
                updateProgress(p.taskId, {
                    transferredBytes: p.transferredBytes,
                    totalBytes: p.totalBytes,
                    currentFile: p.currentFile,
                    currentFileRelPath: p.currentFileRelPath,
                    fileTransferred: p.fileTransferred,
                    fileTotal: p.fileTotal,
                });
            });
        };
        window.electronAPI.onTransferProgress(progressHandler);

        const fileStatusHandler = (data) => {
            updateFileStatus(data.taskId, data.fileName, data.status, data.error, data.relPath);
            appendCompletedFileToList(data);
        };
        window.electronAPI.onTransferFileStatus(fileStatusHandler);

        const taskCompleteHandler = (data) => {
            completeTask(data.taskId, { status: data.status });
        };
        window.electronAPI.onTransferTaskComplete(taskCompleteHandler);

        return () => {
            if (progressRaf) { cancelAnimationFrame(progressRaf); progressRaf = null; }
            pendingProgress = null;
            window.electronAPI.offTransferProgress();
            window.electronAPI.offTransferFileStatus();
            window.electronAPI.offTransferTaskComplete();
        };
    }, [updateProgress, updateFileStatus, completeTask, appendCompletedFileToList]);

    useEffect(() => {
        if (!visible || !sshConnected) return;
        if (recoveredOnceRef.current) return;
        recoveredOnceRef.current = true;

        window.electronAPI.transferGetAllTasks().then((res) => {
            if (res.success && res.tasks && res.tasks.length > 0) {
                for (const t of res.tasks) {
                    addTaskFromRecovery({
                        id: t.id,
                        direction: t.direction,
                        sourcePath: t.sourcePath,
                        targetPath: t.targetPath,
                        status: t.status,
                        totalFiles: t.totalFiles,
                        totalSize: t.totalSize,
                        transferredSize: t.transferredSize,
                        entries: t.entries,
                        createdAt: t.createdAt,
                        updatedAt: t.updatedAt,
                        completedAt: t.completedAt,
                    });
                }
            }
        }).catch((err) => {
            console.error('❌ [TransferPanel] getAllTasks 失败:', err);
        });
    }, [visible, sshConnected, addTaskFromRecovery]);

    // ============================================================
    // 本地 back
    // ============================================================
    const handleLocalBack = useCallback(() => {
        if (localHistoryIndex > 0) {
            const newIndex = localHistoryIndex - 1;
            setLocalHistoryIndex(newIndex);
            setLocalEditingNew(false);
            setRenamingLocalId(null);
            loadLocal(localHistory[newIndex]);
            setLocalSelected([]);
        }
    }, [localHistoryIndex, localHistory, loadLocal]);

    const handleRemoteBack = useCallback(() => {
        if (remoteHistoryIndex > 0) {
            const newIndex = remoteHistoryIndex - 1;
            setRemoteHistoryIndex(newIndex);
            setRemoteEditingNew(false);
            setRenamingRemoteId(null);
            loadRemote(remoteHistory[newIndex]);
            setRemoteSelected([]);
        }
    }, [remoteHistoryIndex, remoteHistory, loadRemote]);

    // ============================================================
    // 新建文件夹
    // ============================================================
    const handleLocalNewFolder = useCallback(() => {
        if (!localPath) { toast.warning(t('transferPanel.enterDisk')); return; }
        setLocalSelected([]);
        setLocalEditingNew(true);
    }, [localPath, toast]);

    const handleRemoteNewFolder = useCallback(() => {
        if (!remotePath) return;
        setRemoteSelected([]);
        setRemoteEditingNew(true);
    }, [remotePath]);

    const handleCommitLocalNew = useCallback(async (name) => {
        setLocalEditingNew(false);
        if (!name) return;

        let fullPath;
        if (localPath.endsWith('\\') || localPath.endsWith('/')) fullPath = localPath + name;
        else {
            const sep = localPath.includes('\\') ? '\\' : '/';
            fullPath = localPath + sep + name;
        }

        try {
            const listRes = await window.electronAPI.localFsList(localPath);
            if (listRes.success) {
                const exists = (listRes.files || []).some((f) => f.name === name);
                if (exists) {
                    toast.warning(t('transferPanel.exists', { name }));
                    loadLocal(localPath);
                    return;
                }
            }
        } catch (e) {}

        const res = await window.electronAPI.localFsMkdir(fullPath);
        if (res.success) {
            const listRes = await window.electronAPI.localFsList(localPath);
            if (listRes.success) {
                setLocalFiles(listRes.files);
                const created = listRes.files.find((f) => f.name === name);
                if (created) setLocalSelected([created.id]);
            }
        } else {
            toast.error(t('transferPanel.newFolderFailed', { error: res.error || t('transferPanel.unknownError') }));
            loadLocal(localPath);
        }
    }, [localPath, loadLocal, toast]);

    const handleCommitRemoteNew = useCallback(async (name) => {
        setRemoteEditingNew(false);
        if (!name) return;

        const fullPath = remotePath === '/' ? `/${name}` : `${remotePath}/${name}`;

        try {
            const checkRes = await window.electronAPI.sshExec(
                `test -e ${shellQuote(fullPath)} && echo "exists" || echo "not exists"`
            );
            if ((checkRes.stdout || '').trim() === 'exists') {
                toast.warning(t('transferPanel.exists', { name }));
                loadRemote(remotePath);
                return;
            }
        } catch (e) {}

        const res = await window.electronAPI.sshExec(`mkdir ${shellQuote(fullPath)}`);
        const exitCode = typeof res.code === 'number' ? res.code : 0;
        const stderrText = (res.stderr || '').trim();

        if (exitCode === 0) {
            const listRes = await window.electronAPI.sshListFiles(remotePath);
            if (listRes.success) {
                const files = (listRes.files || []).map((f) => ({
                    ...f,
                    id: f.path || (remotePath === '/' ? `/${f.name}` : `${remotePath}/${f.name}`),
                    path: f.path || (remotePath === '/' ? `/${f.name}` : `${remotePath}/${f.name}`),
                }));
                setRemoteFiles(files);
                const created = files.find((f) => f.name === name);
                if (created) setRemoteSelected([created.id]);
            }
        } else {
            toast.error(t('transferPanel.newFolderFailed', { error: stderrText || t('transferPanel.unknownError') }));
            loadRemote(remotePath);
        }
    }, [remotePath, loadRemote, toast]);

    // ============================================================
    // 重命名
    // ============================================================
    const handleLocalRename = useCallback(async (file, newName) => {
        setRenamingLocalId(null);
        const oldPath = file.path;
        if (!oldPath || !newName || newName === file.name) return;

        const sep = oldPath.includes('\\') ? '\\' : '/';
        const parent = oldPath.substring(0, oldPath.lastIndexOf(sep));
        const newPath = parent + sep + newName;

        try {
            const listRes = await window.electronAPI.localFsList(parent);
            if (listRes.success) {
                const exists = (listRes.files || []).some((f) => f.name === newName);
                if (exists) { toast.warning(t('transferPanel.exists', { name: newName })); return; }
            }
        } catch (e) {}

        const res = await window.electronAPI.localFsRename(oldPath, newPath);
        if (res.success) {
            await loadLocal(localPath);
            setLocalSelected([newPath]);
        } else {
            toast.error(t('transferPanel.renameFailed', { error: res.error || t('transferPanel.unknownError') }));
        }
    }, [localPath, loadLocal, toast]);

    const handleRemoteRename = useCallback(async (file, newName) => {
        setRenamingRemoteId(null);
        const oldPath = file.path;
        if (!oldPath || !newName || newName === file.name) return;

        const parent = oldPath.substring(0, oldPath.lastIndexOf('/'));
        const newPath = parent + '/' + newName;

        try {
            const checkRes = await window.electronAPI.sshExec(
                `test -e ${shellQuote(newPath)} && echo "exists" || echo "not exists"`
            );
            if ((checkRes.stdout || '').trim() === 'exists') {
                toast.warning(t('transferPanel.exists', { name: newName }));
                return;
            }
        } catch (e) {}

        const cmd = `mv ${shellQuote(oldPath)} ${shellQuote(newPath)}`;
        const res = await window.electronAPI.sshExec(cmd);
        const exitCode = typeof res.code === 'number' ? res.code : 0;
        const stderrText = (res.stderr || '').trim();

        if (exitCode === 0) {
            await loadRemote(remotePath);
            setRemoteSelected([newPath]);
        } else {
            toast.error(t('transferPanel.renameFailed', { error: stderrText || t('transferPanel.unknownError') }));
        }
    }, [remotePath, loadRemote, toast]);

    // ============================================================
    // 删除
    // ============================================================
    const handleLocalDelete = useCallback(async (file) => {
        if (!file?.path) return;
        const res = await window.electronAPI.localFsDelete([file.path]);
        if (res.success) {
            await loadLocal(localPath);
            setLocalSelected([]);
        } else {
            const firstErr = res.results?.find((r) => !r.success)?.error;
            toast.error(t('transferPanel.deleteFailed', { error: firstErr || res.error || t('transferPanel.unknownError') }));
        }
    }, [localPath, loadLocal, toast]);

    const handleRemoteDelete = useCallback(async (file) => {
        if (!file?.path) return;
        const cmd = file.isDirectory
            ? `rm -rf ${shellQuote(file.path)}`
            : `rm -f ${shellQuote(file.path)}`;
        const res = await window.electronAPI.sshExec(cmd);
        const exitCode = typeof res.code === 'number' ? res.code : 0;
        const stderrText = (res.stderr || '').trim();

        if (exitCode === 0) {
            await loadRemote(remotePath);
            setRemoteSelected([]);
        } else {
            toast.error(t('transferPanel.deleteFailed', { error: stderrText || t('transferPanel.unknownError') }));
        }
    }, [remotePath, loadRemote, toast]);

    // ============================================================
    // 上传 / 下载
    // ============================================================
    const checkRemoteConflicts = useCallback(async (filesToUpload, remoteDir) => {
        const conflicts = [];
        for (const f of filesToUpload) {
            const target = remoteDir === '/' ? `/${f.name}` : `${remoteDir}/${f.name}`;
            try {
                const res = await window.electronAPI.sshExec(
                    `if [ -e ${shellQuote(target)} ]; then stat -c %s ${shellQuote(target)} 2>/dev/null || echo "?"; else echo "__bioslurm_missing__"; fi`
                );
                const output = (res.stdout || '').trim();
                if (output && output !== '__bioslurm_missing__') {
                    const oldSize = /^\d+$/.test(output) ? Number(output) : null;
                    const newSize = f.size != null && Number.isFinite(Number(f.size))
                        ? Number(f.size)
                        : null;
                    conflicts.push({ name: f.name, newSize, oldSize });
                }
            } catch (e) {}
        }
        return conflicts;
    }, []);

    const handleUpload = useCallback(async () => {
        if (localSelected.length === 0) { toast.warning(t('transferPanel.selectUpload')); return; }
        if (!localPath) { toast.warning(t('transferPanel.enterLocalDir')); return; }
        if (!sshConnected) { toast.error(t('transferPanel.notConnected')); return; }

        const filesToUpload = localFiles.filter((f) => localSelected.includes(f.id));

        const activeStatuses = new Set(['pending', 'running', 'verifying', 'paused']);
        const joinRemotePath = (dir, rel) => {
            const base = String(dir || '').replace(/\/+$/, '');
            const cleanRel = String(rel || '').replace(/^\/+/, '');
            if (!base || base === '/') return `/${cleanRel}`;
            return `${base}/${cleanRel}`;
        };
        const inFlightTargets = new Set();
        for (const task of transferTasks || []) {
            if (task.direction !== 'upload') continue;
            if (!['pending', 'running', 'paused'].includes(task.status)) continue;
            for (const entry of task.entries || []) {
                const entryRel = entry.relPath || entry.name;
                if (!entry?.name) continue;
                if (entry.isDirectory) {
                    if (activeStatuses.has(entry.status)) {
                        inFlightTargets.add(joinRemotePath(task.targetPath, entryRel));
                    }
                    for (const child of entry.children || []) {
                        if (child.isDirectory) continue;
                        if (!activeStatuses.has(child.status)) continue;
                        inFlightTargets.add(joinRemotePath(task.targetPath, child.relPath || child.name));
                    }
                } else if (activeStatuses.has(entry.status)) {
                    inFlightTargets.add(joinRemotePath(task.targetPath, entryRel));
                }
            }
        }

        const skippedFiles = [];
        let uploadFiles = [];
        for (const file of filesToUpload) {
            const target = joinRemotePath(remotePath, file.name);
            const prefix = target.endsWith('/') ? target : `${target}/`;
            const occupied = file.isDirectory
                ? [...inFlightTargets].some((path) => path === target || path.startsWith(prefix))
                : inFlightTargets.has(target);
            if (occupied) skippedFiles.push(file);
            else uploadFiles.push(file);
        }
        if (skippedFiles.length > 0) {
            const first = skippedFiles[0].name;
            const suffix = skippedFiles.length > 1 ? t('transferPanel.skippedSuffix', { count: skippedFiles.length }) : '';
            toast.warning(t('transferPanel.skippedBusy', { first, suffix }));
        }
        if (uploadFiles.length === 0) return;

        const conflicts = await checkRemoteConflicts(uploadFiles, remotePath);

        let conflictAction = 'overwrite';
        if (conflicts.length > 0) {
            const choice = await conflictChoice({
                conflicts,
                action: 'upload',
                targetPath: remotePath,
            });
            if (choice === null) return;
            conflictAction = choice;
        }

        if (conflictAction === 'skip' && conflicts.length > 0) {
            const conflictNames = new Set(conflicts.map((item) => (
                typeof item === 'string' ? item : item.name
            )));
            uploadFiles = uploadFiles.filter((file) => !conflictNames.has(file.name));
            if (uploadFiles.length === 0) {
                toast.info(t('transferPanel.skippedAllSame'));
                return;
            }
        }

        const taskId = `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const plan = await window.electronAPI.transferPlanUpload({
            taskId,
            localPaths: uploadFiles.map((f) => f.path),
            remoteDir: remotePath,
            conflictAction,
            verify: true,
        });

        if (!plan.success) { toast.error(t('transferPanel.planFailed', { error: plan.error })); return; }
        if (!(await confirmLargeTransfer(plan))) return;

        addTaskWithId(taskId, {
            direction: 'upload',
            entries: plan.entries,
            sourcePath: localPath,
            targetPath: remotePath,
            totalFiles: plan.totalFiles,
            totalSize: plan.totalSize,
        });

        window.electronAPI.transferExecute({ taskId });
        setLocalSelected([]);
    }, [
        localSelected, localPath, sshConnected, localFiles, remotePath,
        transferTasks, addTaskWithId, toast, checkRemoteConflicts, conflictChoice,
        confirmLargeTransfer,
    ]);

    const handleDownload = useCallback(async () => {
        if (remoteSelected.length === 0) { toast.warning(t('transferPanel.selectDownload')); return; }
        if (!sshConnected) { toast.error(t('transferPanel.notConnected')); return; }
        if (!localPath) { toast.warning(t('transferPanel.enterLocalDir')); return; }

        const filesToDownload = remoteFiles.filter((f) => remoteSelected.includes(f.id));
        const conflicts = [];
        try {
            const listRes = await window.electronAPI.localFsList(localPath);
            if (listRes.success) {
                const existingByName = new Map((listRes.files || []).map((x) => [x.name, x]));
                for (const f of filesToDownload) {
                    const existing = existingByName.get(f.name);
                    if (existing) {
                        const newSize = f.size != null && Number.isFinite(Number(f.size))
                            ? Number(f.size)
                            : null;
                        const oldSize = existing.size != null && Number.isFinite(Number(existing.size))
                            ? Number(existing.size)
                            : null;
                        conflicts.push({ name: f.name, newSize, oldSize });
                    }
                }
            }
        } catch (e) {}

        let conflictAction = 'overwrite';
        if (conflicts.length > 0) {
            const choice = await conflictChoice({
                conflicts,
                action: 'download',
                targetPath: localPath,
            });
            if (choice === null) return;
            conflictAction = choice;
        }

        const taskId = `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const plan = await window.electronAPI.transferPlanDownload({
            taskId,
            remotePaths: filesToDownload.map((f) => f.path),
            localDir: localPath,
            conflictAction,
            verify: true,
        });

        if (!plan.success) { toast.error(t('transferPanel.planFailed', { error: plan.error })); return; }
        if (!(await confirmLargeTransfer(plan))) return;

        addTaskWithId(taskId, {
            direction: 'download',
            entries: plan.entries,
            sourcePath: remotePath,
            targetPath: localPath,
            totalFiles: plan.totalFiles,
            totalSize: plan.totalSize,
        });

        window.electronAPI.transferExecute({ taskId });
        setRemoteSelected([]);
    }, [
        remoteSelected, sshConnected, localPath, remoteFiles, remotePath,
        addTaskWithId, toast, conflictChoice, confirmLargeTransfer,
    ]);

    // ============================================================
    // pane 点击
    // ============================================================
    const handleLocalPaneMouseDown = useCallback((e) => {
        if (localPaneRef.current && document.activeElement !== localPaneRef.current) {
            const t = e.target;
            if (t && typeof t.closest === 'function') {
                if (t.closest('input') || t.closest('textarea') ||
                    t.closest('select') || t.closest('button')) return;
            }
            localPaneRef.current.focus({ preventScroll: true });
        }
        setFocusedPane('local');
    }, []);

    const handleRemotePaneMouseDown = useCallback((e) => {
        if (remotePaneRef.current && document.activeElement !== remotePaneRef.current) {
            const t = e.target;
            if (t && typeof t.closest === 'function') {
                if (t.closest('input') || t.closest('textarea') ||
                    t.closest('select') || t.closest('button')) return;
            }
            remotePaneRef.current.focus({ preventScroll: true });
        }
        setFocusedPane('remote');
    }, []);

    const remoteShortcuts = remoteHomeDir
        ? [
            { key: 'home', name: t('transferPanel.home'), icon: '🏠', path: remoteHomeDir },
            { key: 'root', name: t('transferPanel.root'), icon: '📁', path: '/' },
            { key: 'tmp', name: t('transferPanel.tmp'), icon: '🗂️', path: '/tmp' },
        ]
        : [];

    const panelStyle = isMaximized
        ? { left: 'var(--bioslurm-rail-width, 0px)' }
        : {
            left: `${panelPosition.x}px`,
            top: `${panelPosition.y}px`,
            width: `${panelSize.width}px`,
            height: `${panelSize.height}px`,
        };

    const panelClassName = isMaximized
        ? 'fixed inset-0 top-10 z-[10001] bg-[#1e1e1e] flex flex-col overflow-hidden border-t border-[#3d3d3d]'
        : 'fixed z-[10001] bg-[#1e1e1e] rounded-lg shadow-2xl flex flex-col overflow-hidden border border-[#3d3d3d] transition-opacity duration-200';

    return (
        <TransferDialogRootContext.Provider value={dialogRootRef}>
            <div
                ref={(el) => {
                    dialogRootRef.current = el;
                    panelRef.current = el;
                }}
                data-transfer-panel="true"
                className={`select-none ${panelClassName} ${
                    visible ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
                }`}
                style={panelStyle}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <PanelTitleBar
                    isMaximized={isMaximized}
                    queueOpen={queueOpen}
                    panesCollapsed={panesCollapsed}
                    activeTaskCount={activeTaskCount}
                    titleBarHeight={TITLE_BAR_HEIGHT}
                    onTitleBarMouseDown={handleTitleBarMouseDown}
                    onTitleBarDoubleClick={handleTitleBarDoubleClick}
                    onToggleMaximize={toggleMaximize}
                    onToggleQueue={() => setQueueOpen((v) => !v)}
                    onTogglePanesCollapsed={togglePanesCollapsed}
                    onOpenHistory={() => {
                        if (!historyOpen) setHistoryNonce((value) => value + 1);
                        setHistoryOpen((value) => !value);
                    }}
                    historyOpen={historyOpen}
                    onClose={closePanel}
                />

                <PanelBody
                    // 本地
                    localPath={localPath}
                    localFiles={localFiles}
                    localLoading={localLoading}
                    localSelected={localSelected}
                    localDrives={localDrives}
                    localShortcuts={localShortcuts}
                    localEditingNew={localEditingNew}
                    renamingLocalId={renamingLocalId}
                    setRenamingLocalId={setRenamingLocalId}
                    localPaneRef={localPaneRef}
                    onLocalSelect={handleLocalSelect}
                    onLocalPickDrive={handleLocalPickDrive}  
                    onLocalNavigate={navigateLocal}
                    onLocalBack={handleLocalBack}
                    onLocalRefresh={() => loadLocal(localPath)}
                    onLocalNewFolder={handleLocalNewFolder}
                    onLocalCommitNew={handleCommitLocalNew}
                    onLocalCancelNew={() => setLocalEditingNew(false)}
                    onLocalRename={handleLocalRename}
                    onLocalDelete={handleLocalDelete}
                    onUpload={handleUpload}
                    onLocalPaneMouseDown={handleLocalPaneMouseDown}
                    onActivateLocalPane={() => setFocusedPane('local')}
                    // 远程
                    remotePath={remotePath}
                    remoteFiles={remoteFiles}
                    remoteLoading={remoteLoading}
                    remoteSelected={remoteSelected}
                    remoteHomeDir={remoteHomeDir}
                    remoteShortcuts={remoteShortcuts}
                    remoteEditingNew={remoteEditingNew}
                    renamingRemoteId={renamingRemoteId}
                    setRenamingRemoteId={setRenamingRemoteId}
                    remotePaneRef={remotePaneRef}
                    onRemoteSelect={handleRemoteSelect}
                    onRemotePickDrive={handleRemotePickDrive}
                    onRemoteNavigate={navigateRemote}
                    onRemoteBack={handleRemoteBack}
                    onRemoteRefresh={() => loadRemote(remotePath)}
                    onRemoteNewFolder={handleRemoteNewFolder}
                    onRemoteCommitNew={handleCommitRemoteNew}
                    onRemoteCancelNew={() => setRemoteEditingNew(false)}
                    onRemoteRename={handleRemoteRename}
                    onRemoteDelete={handleRemoteDelete}
                    onDownload={handleDownload}
                    onRemotePaneMouseDown={handleRemotePaneMouseDown}
                    onActivateRemotePane={() => setFocusedPane('remote')}
                    sshConnected={sshConnected}
                    server={server}
                    // 队列
                    queueOpen={queueOpen}
                    panesCollapsed={panesCollapsed}
                    totalTaskCount={totalTaskCount}
                    activeTaskCount={activeTaskCount}
                    onCloseQueue={() => setQueueOpen(false)}
                />

                {historyOpen && (
                    <div
                        className="absolute left-0 right-0 bottom-0 z-30 bg-[#fafafa] overflow-hidden"
                        style={{ top: `${TITLE_BAR_HEIGHT}px` }}
                    >
                        <TransferHistory
                            key={historyNonce}
                            visible={visible}
                            active
                            server={server}
                            onClose={() => setHistoryOpen(false)}
                        />
                    </div>
                )}

                {!isMaximized && (
                    <div
                        data-resize-handle="true"
                        onMouseDown={handleResizeMouseDown}
                        className="absolute bottom-0 right-0 w-4 h-4 z-10"
                        style={{ cursor: 'nwse-resize', borderBottomRightRadius: '8px' }}
                        title={t('transferPanel.resize')}
                    >
                        <svg
                            viewBox="0 0 16 16"
                            className="absolute bottom-0 right-0 w-4 h-4 text-gray-500 hover:text-gray-300 transition-colors"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.2"
                            strokeLinecap="round"
                        >
                            <line x1="11" y1="15" x2="15" y2="11" />
                            <line x1="8" y1="15" x2="15" y2="8" />
                            <line x1="5" y1="15" x2="15" y2="5" />
                        </svg>
                    </div>
                )}

                <DialogConfirmHost />
                <ConflictChoiceHost />
                <TransferToast />
            </div>
        </TransferDialogRootContext.Provider>
    );
}

export default TransferPanel;
