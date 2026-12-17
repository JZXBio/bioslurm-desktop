// src/components/MiddlePanel/DesktopManager.jsx
import { useState, useCallback, useEffect, useRef, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import DesktopWindow from './DesktopWindow';
import TaskBar from './TaskBar';
import FileManager from './FileManager/FileManager';
import CommandHistory from './CommandHistory';
import FileViewerContent from './FileViewer';
import { getFileIcon } from '../icons/FileTypes';
import { RefreshIcon } from '../icons/ContextMenu';
import { TerminalContent } from './TerminalManager';
import {
    FileManagerIcon,
    TerminalIcon,
    CodeManagerIcon,
    CodeManagerIcon2,
    CommandHistoryIcon,
    DesktopWindowConfigIcon,
} from '../icons/system';

import {
    CondaIcon,
    PythonIcon,
    RIcon,
    SifIcon,
    ModuleIcon,
    DockerIcon
} from '../icons/System/software_scanner';

import {
    CondaWindow,
    PythonWindow,
    RWindow,
    SifWindow,
    ModuleWindow,
    DockerWindow
} from './SoftwareManager';

import useDesktopConfigStore, { PRESET_WALLPAPERS } from '../../store/desktopConfigStore';
import useServerUserSoftwareStore from '../../store/serverUserSoftwareStore';
import useClipboardStore from '../../store/clipboardStore';
import DesktopConfigContent from './DesktopConfig/DesktopConfigContent';

// ============================================================
// 🔥 CodeManager 动态加载
// ============================================================
let codeManagerPromise = null;

function loadCodeManager() {
    if (!codeManagerPromise) {
        console.log('📦 开始加载 CodeManager（含 Monaco）');
        codeManagerPromise = import('./CodeManager')
            .then((mod) => {
                console.log('✅ CodeManager 加载完成');
                return mod.default;
            })
            .catch((err) => {
                console.error('❌ CodeManager 加载失败:', err);
                codeManagerPromise = null;
                throw err;
            });
    }
    return codeManagerPromise;
}

// ============================================================
// 🔥 AceCodeManager 动态加载
// ============================================================
let aceCodeManagerPromise = null;

function loadAceCodeManager() {
    if (!aceCodeManagerPromise) {
        console.log('📦 开始加载 AceCodeManager（含 ACE）');
        aceCodeManagerPromise = import('./AceCodeManager')
            .then((mod) => {
                console.log('✅ AceCodeManager 加载完成');
                return mod.default;
            })
            .catch((err) => {
                console.error('❌ AceCodeManager 加载失败:', err);
                aceCodeManagerPromise = null;
                throw err;
            });
    }
    return aceCodeManagerPromise;
}

let codeEditorStorePromise = null;

function getCodeEditorStore() {
    if (!codeEditorStorePromise) {
        codeEditorStorePromise = import('../../store/codeManager/codeEditorStore')
            .then((mod) => mod.default)
            .catch((err) => {
                codeEditorStorePromise = null;
                throw err;
            });
    }
    return codeEditorStorePromise;
}

const MAX_TERMINALS = 20;
const MAX_FILE_MANAGERS = 50;
const MAX_FILE_VIEWERS = 50;

const SOFTWARE_ICON_MAP = {
    conda: CondaIcon,
    python: PythonIcon,
    r: RIcon,
    sif: SifIcon,
    module: ModuleIcon,
    docker: DockerIcon,
};

const SOFTWARE_ORDER = ['conda', 'python', 'r',  'module', 'sif','docker'];

const SOFTWARE_LABELS = {
    conda: 'Conda',
    python: 'Python',
    r: 'R',
    module: 'Module',    
    sif: 'Apptainer',
    docker: 'Docker',
};

function DesktopManager({ sshConnected, onDisconnect, server, userUuid }) {
    const { t } = useTranslation();
    const [windows, setWindows] = useState([]);
    const [nextWindowId, setNextWindowId] = useState(1);
    const [fileCounter, setFileCounter] = useState(1);
    const [terminalCounter, setTerminalCounter] = useState(1);
    const [windowOrder, setWindowOrder] = useState([]);

    const [activeWindowId, setActiveWindowId] = useState(null);
    const [showDesktopMode, setShowDesktopMode] = useState(false);

    const [CodeManagerComp, setCodeManagerComp] = useState(null);
    const [AceCodeManagerComp, setAceCodeManagerComp] = useState(null);

    const [desktopContextMenu, setDesktopContextMenu] = useState(null);
    const desktopContextMenuRef = useRef(null);

    const windowsRef = useRef(windows);
    const showDesktopModeRef = useRef(false);
    const desktopSnapshotRef = useRef(null);
    const windowRefs = useRef({});
    const isInitializedRef = useRef(false);
    const scanServerIdRef = useRef(undefined);

    const [showDesktopText, setShowDesktopText] = useState(true);

    // 🔥 取出 _isLoaded，以及 setWallpaper
    const { 
        wallpaperId, fontColors, customWallpapers, visibleApps, desktopBlur, _isLoaded,
        setWallpaper 
    } = useDesktopConfigStore();

    const currentFontColor = fontColors[wallpaperId] || '#1a1a1a';

    const bgStyle = useMemo(() => {
        const custom = customWallpapers.find(w => w.id === wallpaperId);
        if (custom) {
            return {
                backgroundImage: `url(${custom.url})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
            };
        }

        const preset = PRESET_WALLPAPERS.find(p => p.id === wallpaperId);
        if (!preset) return { backgroundColor: '#fafafa' };

        if (preset.type === 'color') {
            return { backgroundColor: preset.value };
        }
        if (preset.type === 'gradient') {
            return { background: preset.value };
        }
        if (preset.type === 'image') {
            return {
                backgroundImage: `url(${preset.value})`,
                backgroundSize: 'cover',
                backgroundPosition: 'center',
            };
        }
        return { backgroundColor: '#fafafa' };
    }, [wallpaperId, customWallpapers]);

    useEffect(() => {
        windowsRef.current = windows;
    }, [windows]);

    useEffect(() => {
        if (sshConnected) {
            setShowDesktopText(true);
            const timer = setTimeout(() => {
                setShowDesktopText(false);
            }, 5000);
            return () => clearTimeout(timer);
        }
    }, [sshConnected]);

    useEffect(() => {
        let cancelled = false;

        const preload = () => {
            console.log('🔥 空闲预加载 CodeManager');
            loadCodeManager()
                .then((Comp) => {
                    if (cancelled) return;
                    setCodeManagerComp(() => Comp);
                })
                .catch((err) => {
                    console.error('❌ 预加载 CodeManager 失败:', err);
                });
        };

        let handle = null;
        const idleSupported =
            typeof window !== 'undefined' && 'requestIdleCallback' in window;

        if (idleSupported) {
            handle = window.requestIdleCallback(preload, { timeout: 3000 });
        } else {
            handle = setTimeout(preload, 2000);
        }

        return () => {
            cancelled = true;
            if (handle === null) return;
            if (idleSupported) {
                window.cancelIdleCallback(handle);
            } else {
                clearTimeout(handle);
            }
        };
    }, []);

    useEffect(() => {
        let cancelled = false;

        const preload = () => {
            console.log('🔥 空闲预加载 AceCodeManager');
            loadAceCodeManager()
                .then((Comp) => {
                    if (cancelled) return;
                    setAceCodeManagerComp(() => Comp);
                })
                .catch((err) => {
                    console.error('❌ 预加载 AceCodeManager 失败:', err);
                });
        };

        let handle = null;
        const idleSupported =
            typeof window !== 'undefined' && 'requestIdleCallback' in window;

        if (idleSupported) {
            handle = window.requestIdleCallback(preload, { timeout: 3000 });
        } else {
            handle = setTimeout(preload, 2000);
        }

        return () => {
            cancelled = true;
            if (handle === null) return;
            if (idleSupported) {
                window.cancelIdleCallback(handle);
            } else {
                clearTimeout(handle);
            }
        };
    }, []);

    const ensureCodeManagerLoaded = useCallback(() => {
        if (CodeManagerComp) return;
        loadCodeManager()
            .then((Comp) => {
                setCodeManagerComp(() => Comp);
            })
            .catch((err) => {
                console.error('❌ 加载 CodeManager 失败:', err);
            });
    }, [CodeManagerComp]);

    const ensureAceCodeManagerLoaded = useCallback(() => {
        if (AceCodeManagerComp) return;
        loadAceCodeManager()
            .then((Comp) => {
                setAceCodeManagerComp(() => Comp);
            })
            .catch((err) => {
                console.error('❌ 加载 AceCodeManager 失败:', err);
            });
    }, [AceCodeManagerComp]);

    const activateWindow = useCallback((id) => {
        // Activating any window (new window, taskbar item, quick launch, ...)
        // ends "show desktop" mode; previously visible windows stay minimized
        // and are not unexpectedly restored later.
        if (showDesktopModeRef.current) {
            showDesktopModeRef.current = false;
            desktopSnapshotRef.current = null;
            setShowDesktopMode(false);
        }
        setActiveWindowId(id);
        setWindowOrder(prev => {
            const filtered = prev.filter(wid => wid !== id);
            return [...filtered, id];
        });
    }, []);

    const bringToFront = useCallback((id) => {
        if (activeWindowId === null) {
            activateWindow(id);
            return;
        }
        setWindowOrder(prev => {
            const filtered = prev.filter(wid => wid !== id);
            return [...filtered, id];
        });
    }, [activeWindowId, activateWindow]);

    const getWindowByType = useCallback((type) => {
        return windowsRef.current.find(w => w.type === type);
    }, []);

    const getTerminalCount = useCallback(() => {
        return windowsRef.current.filter(w => w.type === 'terminal').length;
    }, []);

    const getFileManagerCount = useCallback(() => {
        return windowsRef.current.filter(w => w.type === 'file').length;
    }, []);

    const getFileViewerCount = useCallback(() => {
        return windowsRef.current.filter(w => w.type === 'fileView').length;
    }, []);

    const findFileViewerByPath = useCallback((path) => {
        return windowsRef.current.find(w => w.type === 'fileView' && w.filePath === path);
    }, []);

    const openWindow = useCallback((type, customProps = {}) => {
        if (type === 'desktopConfig') {
            const existing = getWindowByType(type);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }
            const id = -4;
            const newWindow = {
                id,
                type: 'desktopConfig',
                title: t('desktopManager.desktopConfig'),
                icon: <span className="text-sm">⚙️</span>,
                isMinimized: false,
                defaultWidth: 850,
                defaultHeight: 650,
                defaultX: 120,
                defaultY: 80,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (['conda', 'python', 'r', 'sif', 'module', 'docker'].includes(type)) {
            const existing = getWindowByType(type);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }

            const id = nextWindowId;
            setNextWindowId(prev => prev + 1);

            const configMap = {
                conda: { title: t('desktopManager.conda'), icon: <CondaIcon className="w-4 h-4" /> },
                python: { title: t('desktopManager.python'), icon: <PythonIcon className="w-4 h-4" /> },
                r: { title: t('desktopManager.r'), icon: <RIcon className="w-4 h-4" /> },
                sif: { title: 'Apptainer (.sif)', icon: <SifIcon className="w-4 h-4" /> },
                module: { title: t('desktopManager.module'), icon: <ModuleIcon className="w-4 h-4" /> },
                docker: { title: t('desktopManager.docker'), icon: <DockerIcon className="w-4 h-4" /> },
            };

            const config = configMap[type];
            const newWindow = {
                id,
                type,
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: 700,
                defaultHeight: 500,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'file') {
            const fileCount = getFileManagerCount();
            if (fileCount >= MAX_FILE_MANAGERS) {
                alert(t('desktopManager.fileManagerLimit', { count: MAX_FILE_MANAGERS }));
                return null;
            }
            const id = nextWindowId;
            const displayNumber = fileCounter;
            setNextWindowId(prev => prev + 1);
            setFileCounter(prev => prev + 1);

            const config = {
                title: t('desktopManager.fileManagerTitle', { id: displayNumber }),
                icon: <FileManagerIcon className="w-4 h-4" />,
                width: 800,
                height: 500,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
            };
            const newWindow = {
                id,
                type: 'file',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: config.defaultX,
                defaultY: config.defaultY,
                displayNumber,
                initialCwd: customProps.initialCwd || '',
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'fileView') {
            const file = customProps.file;
            if (!file || !file.path) {
                console.warn('⚠️ [DesktopManager] fileView 缺少 file 信息');
                return null;
            }

            const existing = findFileViewerByPath(file.path);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }

            const viewCount = getFileViewerCount();
            if (viewCount >= MAX_FILE_VIEWERS) {
                alert(t('desktopManager.viewerLimit', { count: MAX_FILE_VIEWERS }));
                return null;
            }

            const id = nextWindowId;
            setNextWindowId(prev => prev + 1);

            const FileIconComp = getFileIcon({
                name: file.name,
                isDirectory: false,
                isLink: file.isLink,
            });

            const config = {
                title: file.name || t('desktopManager.fileTitle'),
                icon: <FileIconComp className="w-4 h-4" />,
                width: 720,
                height: 520,
            };
            const newWindow = {
                id,
                type: 'fileView',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
                file: {
                    name: file.name,
                    path: file.path,
                    isLink: file.isLink,
                    isDirectory: file.isDirectory,
                    size: file.size || 0,
                },
                filePath: file.path,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'code') {
            ensureCodeManagerLoaded();

            const existing = getWindowByType(type);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }
            const id = -1;
            const config = {
                title: t('desktopManager.monacoEditor'),
                icon: <CodeManagerIcon className="w-4 h-4" />,
                width: 900,
                height: 560,
            };
            const newWindow = {
                id,
                type: 'code',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'aceCode') {
            ensureAceCodeManagerLoaded();

            const existing = getWindowByType(type);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }
            const id = -3;
            const config = {
                title: t('desktopManager.aceEditor'),
                icon: <CodeManagerIcon2 className="w-4 h-4" />,
                width: 900,
                height: 560,
            };
            const newWindow = {
                id,
                type: 'aceCode',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'commandHistory') {
            const existing = getWindowByType(type);
            if (existing) {
                if (existing.isMinimized) {
                    setWindows(prev => prev.map(w =>
                        w.id === existing.id ? { ...w, isMinimized: false } : w
                    ));
                }
                activateWindow(existing.id);
                return existing.id;
            }
            const id = -2;
            const config = {
                title: t('desktopManager.commandHistory'),
                icon: <CommandHistoryIcon className="w-4 h-4" />,
                width: 700,
                height: 500,
            };
            const newWindow = {
                id,
                type: 'commandHistory',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        if (type === 'terminal') {
            const currentCount = getTerminalCount();
            if (currentCount >= MAX_TERMINALS) {
                alert(t('desktopManager.terminalLimit', { count: MAX_TERMINALS }));
                return null;
            }
            const id = nextWindowId;
            const displayNumber = terminalCounter;
            setNextWindowId(prev => prev + 1);
            setTerminalCounter(prev => prev + 1);

            const config = {
                title: t('desktopManager.terminalTitle', { id: displayNumber }),
                icon: <TerminalIcon className="w-4 h-4" />,
                width: 700,
                height: 400,
            };
            const newWindow = {
                id,
                type: 'terminal',
                title: config.title,
                icon: config.icon,
                isMinimized: false,
                defaultWidth: config.width,
                defaultHeight: config.height,
                defaultX: 60 + (windowsRef.current.length % 5) * 30,
                defaultY: 40 + (windowsRef.current.length % 5) * 30,
                terminalId: id,
                displayNumber,
                initialCwd: customProps.initialCwd || '',
                initialCommand: customProps.initialCommand || '',
                initialExecute: !!customProps.initialExecute,
            };
            setWindows(prev => [...prev, newWindow]);
            setWindowOrder(prev => [...prev, id]);
            setActiveWindowId(id);
            return id;
        }

        return null;
    }, [
        nextWindowId, fileCounter, terminalCounter,
        getWindowByType, getTerminalCount, getFileManagerCount,
        getFileViewerCount, findFileViewerByPath,
        activateWindow, ensureCodeManagerLoaded,
        ensureAceCodeManagerLoaded,
    ]);

    const closeWindow = useCallback((id) => {
        const target = windowsRef.current.find(w => w.id === id);

        if (target && target.type === 'terminal' && target.terminalId != null) {
            console.log(`📟 关闭终端窗口 ${id}，同时关闭 shell ${target.terminalId}`);
            window.electronAPI?.sshCloseShell?.(target.terminalId);
        }

        if (target && target.type === 'code') {
            getCodeEditorStore().then((useCodeEditorStore) => {
                try {
                    const editorStore = useCodeEditorStore.getState();
                    if (editorStore.tabs.length > 0) {
                        console.log('🧹 [DesktopManager] 兜底清理 code tabs');
                        editorStore.closeAllTabs();
                    }
                } catch (e) {
                    console.warn('⚠️ [closeWindow] 清理 code tabs 失败:', e);
                }
            }).catch((e) => {
                console.warn('⚠️ [closeWindow] 加载 codeEditorStore 失败:', e);
            });
        }

        if (target && target.type === 'aceCode') {
            import('../../store/aceCodeManager/aceCodeEditorStore').then((mod) => {
                try {
                    const aceEditorStore = mod.default.getState();
                    if (aceEditorStore.tabs.length > 0) {
                        console.log('🧹 [DesktopManager] 兜底清理 ace code tabs');
                        aceEditorStore.closeAllTabs();
                    }
                } catch (e) {
                    console.warn('⚠️ [closeWindow] 清理 ace code tabs 失败:', e);
                }
            }).catch((e) => {
                console.warn('⚠️ [closeWindow] 加载 aceCodeEditorStore 失败:', e);
            });
        }

        setWindows(prev => prev.filter(w => w.id !== id));
        setWindowOrder(prev => prev.filter(wid => wid !== id));

        if (activeWindowId === id) {
            setActiveWindowId(null);
        }
        delete windowRefs.current[id];
    }, [activeWindowId]); 

    const toggleMinimize = useCallback((id) => {
        const targetWindow = windowsRef.current.find(w => w.id === id);
        if (!targetWindow) return;

        const newMinimized = !targetWindow.isMinimized;

        setWindows(prev => prev.map(w => {
            if (w.id === id) {
                return { ...w, isMinimized: newMinimized };
            }
            return w;
        }));

        if (newMinimized && activeWindowId === id) {
            setActiveWindowId(null);
        } else if (!newMinimized) {
            activateWindow(id);
        } else {
            bringToFront(id);
        }
    }, [activeWindowId, activateWindow, bringToFront]);

    const handleCloseAllWindows = useCallback(() => {
        showDesktopModeRef.current = false;
        desktopSnapshotRef.current = null;
        setShowDesktopMode(false);
        const ids = windowsRef.current.map(w => w.id);
        for (const id of ids) {
            closeWindow(id);
        }
    }, [closeWindow]);

    const handleMinimizeAllWindows = useCallback(() => {
        if (showDesktopModeRef.current) {
            setWindows(prev => prev.map(w => ({ ...w, isMinimized: true })));
            setActiveWindowId(null);
            return;
        }
        const visibleIds = windowsRef.current
            .filter((w) => !w.isMinimized)
            .map((w) => w.id);
        if (visibleIds.length === 0) return;
        desktopSnapshotRef.current = {
            visibleIds,
            activeId: visibleIds.includes(activeWindowId) ? activeWindowId : null,
        };
        setWindows(prev => prev.map(w => ({ ...w, isMinimized: true })));
        setActiveWindowId(null);
        showDesktopModeRef.current = true;
        setShowDesktopMode(true);
    }, [activeWindowId]);

    const handleRestoreAllWindows = useCallback(() => {
        showDesktopModeRef.current = false;
        desktopSnapshotRef.current = null;
        setShowDesktopMode(false);
        setWindows(prev => prev.map(w => ({ ...w, isMinimized: false })));
    }, []);

    // Windows-style "Show desktop": minimize all currently visible windows and
    // remember which ones were visible + active. Clicking again restores only
    // those windows; windows that were already minimized stay minimized.
    const handleToggleShowDesktop = useCallback(() => {
        if (!showDesktopModeRef.current) {
            const visibleIds = windowsRef.current
                .filter((w) => !w.isMinimized)
                .map((w) => w.id);
            desktopSnapshotRef.current = {
                visibleIds,
                activeId: visibleIds.includes(activeWindowId) ? activeWindowId : null,
            };
            setWindows(prev => prev.map(w => ({ ...w, isMinimized: true })));
            setActiveWindowId(null);
            showDesktopModeRef.current = true;
            setShowDesktopMode(true);
            return;
        }

        const snapshot = desktopSnapshotRef.current || { visibleIds: [], activeId: null };
        const existingIds = new Set(windowsRef.current.map(w => w.id));
        const restoreIds = new Set(
            (snapshot.visibleIds || []).filter((id) => existingIds.has(id))
        );

        setWindows(prev => prev.map(w => (
            restoreIds.has(w.id) ? { ...w, isMinimized: false } : w
        )));

        const nextActive = snapshot.activeId != null && restoreIds.has(snapshot.activeId)
            ? snapshot.activeId
            : ([...restoreIds].pop() ?? null);
        if (nextActive != null) {
            setActiveWindowId(nextActive);
            setWindowOrder(prev => [...prev.filter(id => id !== nextActive), nextActive]);
        } else {
            setActiveWindowId(null);
        }

        desktopSnapshotRef.current = null;
        showDesktopModeRef.current = false;
        setShowDesktopMode(false);
    }, [activeWindowId]);

    useEffect(() => {
        if (!showDesktopModeRef.current) return;
        // A new window (or any external restore) ends "show desktop"; do not
        // keep a stale snapshot that would later restore unrelated windows.
        if (windows.length === 0 || windows.some((w) => !w.isMinimized)) {
            desktopSnapshotRef.current = null;
            showDesktopModeRef.current = false;
            setShowDesktopMode(false);
        }
    }, [windows]);

    const handleWindowMinimize = useCallback((windowId) => {
        toggleMinimize(windowId);
    }, [toggleMinimize]);

    const handleWindowClose = useCallback((windowId) => {
        closeWindow(windowId);
    }, [closeWindow]);

    const fileManagerCache = useRef(new Map());

    useEffect(() => {
        const currentIds = new Set(windows.map(w => w.id));
        const cache = fileManagerCache.current;
        const keysToDelete = [];
        for (const [id] of cache) {
            if (!currentIds.has(id)) {
                keysToDelete.push(id);
            }
        }
        for (const id of keysToDelete) {
            cache.delete(id);
        }
    }, [windows]);

    const callbacksRef = useRef({});
    callbacksRef.current.handleWindowMinimize = handleWindowMinimize;
    callbacksRef.current.handleWindowClose = handleWindowClose;

    const windowContentMap = useMemo(() => {
        const map = new Map();

        for (const window of windows) {
            let node = null;

            switch (window.type) {
                case 'file': {
                    const cache = fileManagerCache.current;
                    if (cache.has(window.id)) {
                        node = cache.get(window.id);
                    } else {
                        node = (
                            <FileManager
                                sshConnected={sshConnected}
                                onDisconnect={onDisconnect}
                                server={server}
                                userUuid={userUuid}
                                isDesktopMode={true}
                                initialCwd={window.initialCwd || ''}
                                onWindowMinimize={() =>
                                    callbacksRef.current.handleWindowMinimize(window.id)
                                }
                                onWindowClose={() =>
                                    callbacksRef.current.handleWindowClose(window.id)
                                }
                            />
                        );
                        cache.set(window.id, node);
                    }
                    break;
                }

                case 'terminal':
                    node = (
                        <TerminalContent
                            terminalId={window.terminalId}
                            displayNumber={window.displayNumber}
                            sshConnected={sshConnected}
                            initialCwd={window.initialCwd || ''}
                            initialCommand={window.initialCommand || ''}
                            initialExecute={!!window.initialExecute}
                        />
                    );
                    break;

                case 'fileView':
                    node = (
                        <FileViewerContent
                            file={window.file}
                        />
                    );
                    break;

                case 'code': {
                    if (!CodeManagerComp) {
                        node = (
                            <div className="flex-1 flex items-center justify-center bg-[#1e1e1e] text-gray-500 text-sm">
                                <div className="flex flex-col items-center gap-3">
                                    <svg className="animate-spin h-6 w-6 text-blue-400" viewBox="0 0 24 24" fill="none">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                    </svg>
                                    <span>{t('desktopManager.loadingMonaco')}</span>
                                </div>
                            </div>
                        );
                    } else {
                        node = (
                            <CodeManagerComp
                                sshConnected={sshConnected}
                                onDisconnect={onDisconnect}
                            />
                        );
                    }
                    break;
                }

                case 'aceCode': {
                    if (!AceCodeManagerComp) {
                        node = (
                            <div className="flex-1 flex items-center justify-center bg-[#1e1e1e] text-gray-500 text-sm">
                                <div className="flex flex-col items-center gap-3">
                                    <svg className="animate-spin h-6 w-6 text-blue-400" viewBox="0 0 24 24" fill="none">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                                    </svg>
                                    <span>{t('desktopManager.loadingAce')}</span>
                                </div>
                            </div>
                        );
                    } else {
                        node = (
                            <AceCodeManagerComp
                                sshConnected={sshConnected}
                                onDisconnect={onDisconnect}
                            />
                        );
                    }
                    break;
                }

                case 'commandHistory':
                    node = (
                        <CommandHistory
                            onClose={() =>
                                callbacksRef.current.handleWindowClose(window.id)
                            }
                        />
                    );
                    break;

                case 'conda':
                    node = <CondaWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;
                case 'python':
                    node = <PythonWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;
                case 'r':
                    node = <RWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;
                case 'sif':
                    node = <SifWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;
                case 'module':
                    node = <ModuleWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;
                case 'docker':
                    node = <DockerWindow active={activeWindowId === window.id && !window.isMinimized} onClose={() => callbacksRef.current.handleWindowClose(window.id)} onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)} />;
                    break;

                case 'desktopConfig':
                    node = (
                        <DesktopConfigContent
                            onClose={() => callbacksRef.current.handleWindowClose(window.id)}
                            onMinimize={() => callbacksRef.current.handleWindowMinimize(window.id)}
                        />
                    );
                    break;

                default:
                    node = (
                        <div className="flex-1 flex items-center justify-center text-[#888888] bg-[#fafafa]">
                            <div className="text-center">
                                <div className="text-4xl mb-2">📄</div>
                                <p className="text-lg">{t('desktopManager.unknownWindow')}</p>
                            </div>
                        </div>
                    );
            }

            map.set(window.id, node);
        }

        return map;
    }, [
        windows,
        activeWindowId,
        sshConnected,
        onDisconnect,
        server,
        userUuid,
        CodeManagerComp,
        AceCodeManagerComp,
    ]);

    useEffect(() => {
        if (sshConnected && windows.length === 0 && !isInitializedRef.current) {
            isInitializedRef.current = true;
            openWindow('file', { title: t('desktopManager.fileManagerDefault') });
        }
    }, [sshConnected, windows.length, openWindow]);

    useEffect(() => {
        if (!sshConnected) {
            isInitializedRef.current = false;
            window.electronAPI?.sshCloseAllShells?.();
        }
    }, [sshConnected]);

    useEffect(() => {
        if (!sshConnected) return;
        const serverId = server?.id || '';
        if (scanServerIdRef.current === serverId) return;
        scanServerIdRef.current = serverId;
        useServerUserSoftwareStore.getState().resetScanData();
    }, [sshConnected, server?.id]);

    useEffect(() => {
        const handleOpenTerminal = (e) => {
            const { cwd, command, execute } = e.detail || {};
            if (!cwd && !command) return;
            console.log('📟 [DesktopManager] 收到打开终端事件, cwd =', cwd);
            openWindow('terminal', {
                initialCwd: cwd || '',
                initialCommand: command || '',
                initialExecute: !!execute,
            });
        };

        window.addEventListener('bioslurm-open-terminal', handleOpenTerminal);
        return () => {
            window.removeEventListener('bioslurm-open-terminal', handleOpenTerminal);
        };
    }, [openWindow]);

    useEffect(() => {
        const handleOpenNewFileManager = (e) => {
            const { cwd } = e.detail || {};
            console.log('📂 [DesktopManager] 收到打开新目录事件, cwd =', cwd);
            openWindow('file', { initialCwd: cwd || '' });
        };

        window.addEventListener('bioslurm-open-new-filemanager', handleOpenNewFileManager);
        return () => {
            window.removeEventListener('bioslurm-open-new-filemanager', handleOpenNewFileManager);
        };
    }, [openWindow]);

    useEffect(() => {
        const handleOpenInCodeMgr = (e) => {
            const { filePath, fileName, dirPath } = e.detail || {};
            if (!filePath || !dirPath) return;

            ensureCodeManagerLoaded();
            openWindow('code');

            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-codemgr-goto', {
                    detail: { filePath, dirPath },
                }));
            }, 300);

            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-filetree-open-file', {
                    detail: { path: filePath, name: fileName || filePath.split('/').pop() },
                }));
            }, 600);
        };

        window.addEventListener('bioslurm-open-in-codemgr', handleOpenInCodeMgr);
        return () => {
            window.removeEventListener('bioslurm-open-in-codemgr', handleOpenInCodeMgr);
        };
    }, [openWindow, ensureCodeManagerLoaded]);

    useEffect(() => {
        const handleOpenInAceCodeMgr = (e) => {
            const { filePath, fileName, dirPath } = e.detail || {};
            if (!filePath || !dirPath) return;

            ensureAceCodeManagerLoaded();
            openWindow('aceCode');

            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-acecodemgr-goto', {
                    detail: { filePath, dirPath },
                }));
            }, 300);

            setTimeout(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-acefiletree-open-file', {
                    detail: { path: filePath, name: fileName || filePath.split('/').pop() },
                }));
            }, 600);
        };

        window.addEventListener('bioslurm-open-in-codemgr2', handleOpenInAceCodeMgr);
        return () => {
            window.removeEventListener('bioslurm-open-in-codemgr2', handleOpenInAceCodeMgr);
        };
    }, [openWindow, ensureAceCodeManagerLoaded]);

    useEffect(() => {
        const handleOpenFileViewer = (e) => {
            const { name, path, isLink, isDirectory, size } = e.detail || {};
            if (!path) return;

            if (isDirectory) {
                openWindow('file', { initialCwd: path });
                return;
            }

            openWindow('fileView', {
                file: {
                    name: name || path.split('/').pop() || t('desktopManager.fileNameFallback'),
                    path,
                    isLink: !!isLink,
                    isDirectory: !!isDirectory,
                    size: size || 0,
                },
            });
        };

        window.addEventListener('bioslurm-open-file-viewer', handleOpenFileViewer);
        return () => {
            window.removeEventListener('bioslurm-open-file-viewer', handleOpenFileViewer);
        };
    }, [openWindow]);

    useEffect(() => {
        const handleCloseDesktopMenu = () => {
            setDesktopContextMenu(null);
        };
        window.addEventListener('bioslurm-close-desktop-contextmenu', handleCloseDesktopMenu);
        return () => {
            window.removeEventListener('bioslurm-close-desktop-contextmenu', handleCloseDesktopMenu);
        };
    }, []);

    // Ctrl+D on the virtual desktop clears the copy/cut state, even when no
    // file manager window has focus. Leave editors/terminals and the file
    // manager's own shortcut handling (which has the same behavior) alone.
    useEffect(() => {
        const handleDesktopCancelClipboard = (e) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
            if (String(e.key || '').toLowerCase() !== 'd') return;

            const target = e.target instanceof Element ? e.target : document.activeElement;
            if (target) {
                if (target.closest('input, textarea, select, [contenteditable="true"], .monaco-editor, .ace_editor, .xterm, [data-terminal]')) {
                    return;
                }
                if (target.closest('[data-filemanager-path]')) {
                    return;
                }
            }

            const clipboard = useClipboardStore.getState();
            if (!clipboard.hasContent()) return;

            e.preventDefault();
            clipboard.clear();
            console.log('🧹 [DesktopManager] Ctrl+D 取消复制/剪切状态');
        };

        window.addEventListener('keydown', handleDesktopCancelClipboard);
        return () => {
            window.removeEventListener('keydown', handleDesktopCancelClipboard);
        };
    }, []);

    useEffect(() => {
        if (!desktopContextMenu) return;

        const handleClickOutside = (e) => {
            if (desktopContextMenuRef.current && desktopContextMenuRef.current.contains(e.target)) {
                return;
            }
            setDesktopContextMenu(null);
        };
        const handleKey = (e) => {
            if (e.key === 'Escape') setDesktopContextMenu(null);
        };

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleClickOutside, true);
            document.addEventListener('keydown', handleKey, true);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleClickOutside, true);
            document.removeEventListener('keydown', handleKey, true);
        };
    }, [desktopContextMenu]);

    const handleDesktopContextMenu = useCallback((e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;

        if (target.closest('[data-desktop-window="true"]')) return;
        if (target.closest('[data-taskbar="true"]')) return;
        if (target.closest('[data-quick-launch="true"]')) return;
        if (target.closest('[data-portal="true"]') ||
            target.closest('[role="menu"]') ||
            target.closest('[role="dialog"]')) return;

        e.preventDefault();
        e.stopPropagation();

        window.dispatchEvent(new CustomEvent('bioslurm-close-file-contextmenu'));
        window.dispatchEvent(new CustomEvent('bioslurm-close-all-dialogs'));

        setDesktopContextMenu({
            x: e.clientX,
            y: e.clientY,
        });
    }, []);

    const handleRefreshAllFileManagers = useCallback(() => {
        setDesktopContextMenu(null);
        useClipboardStore.getState().clearCut();
        console.log('🔄 [DesktopManager] 刷新所有文件管理器');
        window.dispatchEvent(new CustomEvent('bioslurm-refresh-filemanager'));
    }, []);

    const taskbarItems = windows.map(w => ({
        id: w.id,
        type: w.type,
        title: w.title,
        path: w.filePath || w.initialCwd || '',
        displayNumber: w.displayNumber ?? null,
        icon: w.icon,
        isMinimized: w.isMinimized,
        isActive: activeWindowId === w.id,
    }));

    const handleReorderTaskbarItems = useCallback((activeId, overId) => {
        if (activeId == null || overId == null || activeId === overId) return;
        setWindows(prev => {
            const fromIndex = prev.findIndex(w => w.id === activeId);
            const toIndex = prev.findIndex(w => w.id === overId);
            if (fromIndex < 0 || toIndex < 0) return prev;
            const next = [...prev];
            const [moved] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, moved);
            return next;
        });
    }, []);

    const handleTaskbarClick = useCallback((id) => {
        const window = windowsRef.current.find(w => w.id === id);
        if (!window) return;

        if (window.isMinimized) {
            setWindows(prev => prev.map(w =>
                w.id === id ? { ...w, isMinimized: false } : w
            ));
            activateWindow(id);
            return;
        }

        if (activeWindowId === id) {
            setWindows(prev => prev.map(w =>
                w.id === id ? { ...w, isMinimized: true } : w
            ));
            setActiveWindowId(null);
            return;
        }

        activateWindow(id);
    }, [activeWindowId, activateWindow]);

    const handleNewTerminal = useCallback(() => {
        openWindow('terminal');
    }, [openWindow]);

    const handleOpenFileManager = useCallback(() => {
        openWindow('file');
    }, [openWindow]);

    const handleOpenCodeManager = useCallback(() => {
        ensureCodeManagerLoaded();
        openWindow('code');
    }, [openWindow, ensureCodeManagerLoaded]);

    const handleOpenAceCodeManager = useCallback(() => {
        ensureAceCodeManagerLoaded();
        openWindow('aceCode');
    }, [openWindow, ensureAceCodeManagerLoaded]);

    const handleOpenCommandHistory = useCallback(() => {
        openWindow('commandHistory');
    }, [openWindow]);

    const orderedWindows = windows;

    const windowZIndexMap = useMemo(() => {
        const map = new Map();
        windowOrder.forEach((id, index) => {
            map.set(id, index);
        });
        return map;
    }, [windowOrder]);

    const orderedVisibleApps = SOFTWARE_ORDER.filter(id => visibleApps.includes(id));

    // 🔥 图片加载失败时，回退到默认（空白）壁纸
    const handleBgError = useCallback(() => {
        if (wallpaperId !== 'blank') {
            console.warn('⚠️ 找不到壁纸图片，回退到 blank');
            setWallpaper('blank');
        }
    }, [wallpaperId, setWallpaper]);

    return (
        <div
            className="flex-1 flex flex-col overflow-hidden relative min-h-0"
            data-desktop-root="true"
            onScroll={(e) => {
                const el = e.currentTarget;
                if (el.scrollTop !== 0) el.scrollTop = 0;
                if (el.scrollLeft !== 0) el.scrollLeft = 0;
            }}
            onContextMenu={handleDesktopContextMenu}
        >
            {/* 🔥 加载盾：配置未加载完时遮挡一下，避免闪烁 */}
            {!_isLoaded && (
                <div className="absolute inset-0 bg-[#fafafa] z-50 flex items-center justify-center" />
            )}

            {/* 🔥 壁纸背景层（支持虚化；底部留出任务栏高度，避免被任务栏挡住） */}
            <div
                className="absolute inset-x-0 top-0 bottom-12 pointer-events-none"
                style={{
                    ...bgStyle,
                    filter: desktopBlur > 0 ? `blur(${desktopBlur}px)` : 'none',
                    transform: desktopBlur > 0 ? 'scale(1.05)' : 'none',
                    // 只在确实有虚化时才做过渡；窗口缩放不需要动画，避免参与重绘
                    transition: desktopBlur > 0 ? 'filter 300ms ease, transform 300ms ease' : 'none',
                }}
            >
                {/* 🔥 专门放一个隐藏的 img 标签去触发图片加载测试 */}
                {bgStyle.backgroundImage && (
                    <img 
                        src={bgStyle.backgroundImage.replace(/^url\(['"]?/, '').replace(/['"]?\)$/, '')} 
                        style={{ display: 'none' }} 
                        onError={handleBgError} 
                        alt=""
                    />
                )}
            </div>

            {/* 🔥 内容层，必须 relative + z-10，确保在背景上方 */}
            <div className="relative z-10 flex-1 flex flex-col overflow-hidden min-h-0">

                {/* 🔥 桌面中央文字（带 5 秒渐隐） */}
                <div
                    className="absolute inset-0 flex items-center justify-center pointer-events-none transition-opacity duration-1000 ease-in-out"
                    style={{ opacity: showDesktopText ? 1 : 0 }}
                >
                    <div className="text-center select-none" style={{ textShadow: '0 2px 10px rgba(0,0,0,0.3)' }}>
                        <div className="text-7xl mb-5 select-none opacity-60" style={{ color: currentFontColor }}>🖥️</div>
                        <div
                            className="text-4xl font-light tracking-wider select-none opacity-99"
                            style={{ color: currentFontColor }}
                        >
                            {t('desktopManager.desktopTitle')}
                        </div>
                    </div>
                </div>

                {/* 🔥 第一行：基础图标 + 配置按钮 */}
                <div className="absolute top-4 left-4 flex gap-3 z-10 flex-wrap max-w-[calc(100%-2rem)]">
                    <QuickLaunchIcon
                        Icon={FileManagerIcon}
                        label={t('desktopManager.fileManagerLabel')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            handleOpenFileManager();
                        }}
                    />
                    <QuickLaunchIcon
                        Icon={TerminalIcon}
                        label={t('desktopManager.terminalLabel')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            handleNewTerminal();
                        }}
                    />
                    <QuickLaunchIcon
                        Icon={CodeManagerIcon}
                        label={t('desktopManager.codeMonacoLabel')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            handleOpenCodeManager();
                        }}
                    />
                    <QuickLaunchIcon
                        Icon={CodeManagerIcon2}
                        label={t('desktopManager.codeAceLabel')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            handleOpenAceCodeManager();
                        }}
                    />
                    <QuickLaunchIcon
                        Icon={CommandHistoryIcon}
                        label={t('desktopManager.commandHistoryLabel')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            handleOpenCommandHistory();
                        }}
                    />
                    <QuickLaunchIcon
                        Icon={DesktopWindowConfigIcon}
                        label={t('desktopManager.configureDesktop')}
                        fontColor={currentFontColor}
                        onClick={(e) => {
                            e.stopPropagation();
                            openWindow('desktopConfig');
                        }}
                    />
                </div>

                {/* 🔥 第二行：软件管理图标（按固定顺序渲染） */}
                <div className="absolute top-32 left-4 flex gap-3 z-10 flex-wrap max-w-[calc(100%-2rem)]">
                    {orderedVisibleApps.map((appId) => {
                        const Icon = SOFTWARE_ICON_MAP[appId];
                        if (!Icon) return null;
                        return (
                            <QuickLaunchIcon
                                key={appId}
                                Icon={Icon}
                                label={SOFTWARE_LABELS[appId]}
                                fontColor={currentFontColor}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    openWindow(appId);
                                }}
                            />
                        );
                    })}
                </div>

                {orderedWindows.map((window) => (
                    <DesktopWindow
                        key={window.id}
                        ref={(el) => {
                            if (el) {
                                windowRefs.current[window.id] = el;
                            }
                        }}
                        id={window.id}
                        title={window.title}
                        icon={window.icon}
                        isActive={activeWindowId === window.id}
                        isMinimized={window.isMinimized}
                        windowOrderIndex={windowZIndexMap.get(window.id) ?? 0}
                        onFocus={() => activateWindow(window.id)}
                        onClose={() => closeWindow(window.id)}
                        onMinimize={() => toggleMinimize(window.id)}
                        defaultWidth={window.defaultWidth}
                        defaultHeight={window.defaultHeight}
                        defaultX={window.defaultX}
                        defaultY={window.defaultY}
                    >
                        {windowContentMap.get(window.id)}
                    </DesktopWindow>
                ))}

                <div
                    className="absolute bottom-0 left-0 right-0 z-[2000] h-12"
                    data-taskbar="true"
                >
                    <TaskBar
                        items={taskbarItems}
                        onItemClick={handleTaskbarClick}
                        onNewTerminal={handleNewTerminal}
                        sshConnected={sshConnected}
                        onCloseWindow={closeWindow}
                        onMinimizeWindow={toggleMinimize}
                        onCloseAll={handleCloseAllWindows}
                        onMinimizeAll={handleMinimizeAllWindows}
                        onRestoreAll={handleRestoreAllWindows}
                        showDesktopMode={showDesktopMode}
                        onToggleShowDesktop={handleToggleShowDesktop}
                        onReorder={handleReorderTaskbarItems}
                    />
                </div>
            </div>

            {desktopContextMenu && createPortal(
                <div
                    ref={desktopContextMenuRef}
                    data-portal="true"
                    className="fixed bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-xl min-w-[160px] select-none overflow-hidden"
                    style={{
                        left: desktopContextMenu.x,
                        top: desktopContextMenu.y,
                        zIndex: 99999,
                        boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                    onClick={(e) => e.stopPropagation()}
                >
                    <div
                        className="px-4 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none flex items-center gap-2"
                        onClick={handleRefreshAllFileManagers}
                    >
                        <RefreshIcon className="w-4 h-4 flex-shrink-0" />
                        <span>{t('desktopManager.refresh')}</span>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}

// 🔥 扩展 QuickLaunchIcon，出现瞬间，隐藏缓动
function QuickLaunchIcon({ Icon, label, onClick, className = '', fontColor = '#555555' }) {
    return (
        <div
            data-quick-launch="true"
            className={`flex flex-col items-center justify-start p-3 rounded-lg cursor-pointer 
                       bg-transparent border-1 border-transparent
                       shadow-[0_4px_12px_rgba(0,0,0,0)]
                       transition-all duration-200 
                       hover:bg-white/10 hover:border-white/30 
                       hover:shadow-[0_4px_12px_rgba(0,0,0,0.1)]
                       hover:transition-none
                       w-[88px] flex-shrink-0 select-none ${className}`}
            onDoubleClick={onClick}
        >
            <Icon className="w-10 h-10" />
            <div
                className="text-sm mt-1 text-center leading-tight whitespace-pre-line w-full"
                style={{ color: fontColor }}
            >
                {label}
            </div>
        </div>
    );
}

export default memo(DesktopManager, (prev, next) => {
    return (
        prev.sshConnected === next.sshConnected &&
        prev.onDisconnect === next.onDisconnect &&
        prev.server === next.server &&
        prev.userUuid === next.userUuid
    );
});
