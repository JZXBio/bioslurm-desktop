// src/components/MiddlePanel/FileManager/hooks/useDirectory.js
import { useState, useCallback, useRef, useEffect } from 'react';

export function useDirectory(sshConnected, onBeforeLoad, initialCwd = '', getListMode = null) {
    const [currentPath, setCurrentPath] = useState('/');
    const [files, setFiles] = useState([]);
    const [loading, setLoading] = useState(false);
    const [history, setHistory] = useState([]);
    const [historyIndex, setHistoryIndex] = useState(-1);
    const [homeDir, setHomeDir] = useState('');
    const homeDirRef = useRef('');
    useEffect(() => {
        homeDirRef.current = homeDir;
    }, [homeDir]);
    const [isInitialized, setIsInitialized] = useState(false);
    const [showHiddenFiles, setShowHiddenFilesState] = useState(false);
    const isInitializingRef = useRef(false);
    const loadRequestIdRef = useRef(0);

    // 🔥 保存 initialCwd 到 ref，初始化时读取最新值（避免依赖数组变动导致 effect 重跑）
    const initialCwdRef = useRef(initialCwd);
    useEffect(() => {
        initialCwdRef.current = initialCwd;
    }, [initialCwd]);

    const getHomeDirectory = useCallback(async () => {
        if (!sshConnected) return '/home';
        try {
            const result = await window.electronAPI.sshExec('echo $HOME');
            if (result.success && result.stdout) {
                const home = result.stdout.trim();
                if (home) return home;
            }
            const result2 = await window.electronAPI.sshExec('cd && pwd');
            if (result2.success && result2.stdout) {
                return result2.stdout.trim();
            }
            return '/home';
        } catch (error) {
            console.error('获取家目录失败:', error);
            return '/home';
        }
    }, [sshConnected]);

    const showHiddenFilesRef = useRef(showHiddenFiles);
    useEffect(() => {
        showHiddenFilesRef.current = showHiddenFiles;
    }, [showHiddenFiles]);

    // 🔥 只通知 FileView 关闭右键菜单，不派发 DOM mousedown
    //    （DOM mousedown 会误关闭 PaneBreadcrumb 的下拉菜单）
    const clearContextMenu = useCallback(() => {
        const event = new CustomEvent('bioslurm-clear-contextmenu', {});
        window.dispatchEvent(event);
    }, []);

    const loadDirectory = useCallback(async (path, options = {}) => {
        // 同一目录可能被刷新、窗口激活、快捷键同时触发；只允许最后一次
        // 请求写回界面，避免旧请求晚返回时覆盖新列表。
        const requestId = ++loadRequestIdRef.current;
        const isLatest = () => requestId === loadRequestIdRef.current;

        if (!sshConnected) {
            console.warn('⚠️ SSH 未连接');
            return;
        }
        if (isInitializingRef.current) {
            console.log('⏳ 正在初始化，跳过加载:', path);
            return;
        }
        if (onBeforeLoad && !options.keepSelection) {
            onBeforeLoad();
        }

        // 🔥 加载目录前清除右键菜单
        clearContextMenu();

        const silent = !!options.silent;
        if (!silent) setLoading(true);
        const mode = (options.mode === 'basic' || options.mode === 'full')
            ? options.mode
            : (typeof getListMode === 'function' ? getListMode() : 'full');
        const listOptions = {
            mode,
            forceAgent: !!options.forceAgent,
            // FileManager 需要快速反馈；其它 sshListFiles 调用方默认用完整 120s。
            agentTimeoutMs: 20000,
        };
        try {
            let targetPath = path;
            let result = await window.electronAPI.sshListFiles(targetPath, listOptions);
            if (!isLatest()) return;
            if (!result?.success && /no such file/i.test(String(result?.message || result?.error || ''))) {
                const fallback = homeDirRef.current || await getHomeDirectory();
                if (!isLatest()) return;
                if (fallback && fallback !== targetPath) {
                    console.warn('⚠️ 目录不存在，回退到 home:', targetPath);
                    targetPath = fallback;
                    setCurrentPath(fallback);
                    setHistory([fallback]);
                    setHistoryIndex(0);
                    result = await window.electronAPI.sshListFiles(fallback, listOptions);
                    if (!isLatest()) return;
                }
            }
            if (result && result.success) {
                const fileList = Array.isArray(result.files) ? result.files : [];
                let filtered = fileList;
                if (!showHiddenFilesRef.current) {
                    filtered = fileList.filter(f => !f.name.startsWith('.'));
                }
                console.log(
                    '📂 原始文件数:', fileList.length,
                    '过滤后:', filtered.length,
                    '路径:', targetPath,
                    '来源:', result.source || 'unknown',
                    '模式:', mode,
                    '强制刷新:', options.forceAgent ? 'yes' : 'no'
                );
                const sorted = filtered
                    .map(f => ({
                        ...f,
                        id: f.path || (targetPath === '/' ? `/${f.name}` : `${targetPath}/${f.name}`),
                    }))
                    .sort((a, b) => {
                        if (a.isDirectory && !b.isDirectory) return -1;
                        if (!a.isDirectory && b.isDirectory) return 1;
                        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
                    });
                if (!isLatest()) return;
                setFiles(sorted);
                return sorted;
            } else {
                console.error('❌ 加载失败:', result?.message || result?.error);
                if (isLatest() && !silent) setFiles([]);
                return null;
            }
        } catch (error) {
            console.error('❌ 异常:', error);
            if (isLatest() && !silent) setFiles([]);
            return null;
        } finally {
            // 即使这次是静默加载，只要它是最新请求，就必须收掉可能由
            // 更早非静默请求留下的 loading，否则 spinner 会一直卡住。
            if (isLatest()) setLoading(false);
        }
    }, [sshConnected, onBeforeLoad, clearContextMenu, getHomeDirectory, getListMode]);

    const navigateTo = useCallback((path) => {
        if (onBeforeLoad) {
            onBeforeLoad();
        }
        // 🔥 导航前清除右键菜单
        clearContextMenu();

        setFiles([]);
        const newHistory = history.slice(0, historyIndex + 1);
        newHistory.push(path);
        setHistory(newHistory);
        setHistoryIndex(newHistory.length - 1);
        setCurrentPath(path);
        loadDirectory(path);
    }, [history, historyIndex, loadDirectory, onBeforeLoad, clearContextMenu]);

    const goBack = useCallback(() => {
        if (historyIndex > 0) {
            // 🔥 后退前清除右键菜单
            clearContextMenu();

            const newIndex = historyIndex - 1;
            setHistoryIndex(newIndex);
            const path = history[newIndex];
            setCurrentPath(path);
            loadDirectory(path);
        }
    }, [history, historyIndex, loadDirectory, clearContextMenu]);

    const goForward = useCallback(() => {
        if (historyIndex < history.length - 1) {
            // 🔥 前进前清除右键菜单
            clearContextMenu();

            const newIndex = historyIndex + 1;
            setHistoryIndex(newIndex);
            const path = history[newIndex];
            setCurrentPath(path);
            loadDirectory(path);
        }
    }, [history, historyIndex, loadDirectory, clearContextMenu]);

    const setShowHiddenFiles = useCallback((newValue) => {
        console.log('🔄 setShowHiddenFiles 被调用:', newValue);
        setShowHiddenFilesState(newValue);
        if (sshConnected && currentPath && isInitialized) {
            // 🔥 切换隐藏文件显示时也清除右键菜单
            clearContextMenu();
            setTimeout(() => {
                loadDirectory(currentPath);
            }, 50);
        }
    }, [sshConnected, currentPath, isInitialized, loadDirectory, clearContextMenu]);

    // ============================================================
    // 🔥 初始化
    //   - 如果有 initialCwd 且是合法路径（/ 开头）→ 直接跳到该目录
    //   - 否则走原来的逻辑：获取 homeDir → 跳到 homeDir
    // ============================================================
    useEffect(() => {
        if (sshConnected && !isInitialized && !isInitializingRef.current) {
            isInitializingRef.current = true;
            setLoading(true);
            const init = async () => {
                const home = await getHomeDirectory();
                setHomeDir(home);

                // 🔥 优先使用 initialCwd
                const explicitCwd = initialCwdRef.current;
                const startPath = (explicitCwd && typeof explicitCwd === 'string' && explicitCwd.trim().startsWith('/'))
                    ? explicitCwd.trim()
                    : home;

                console.log('📂 [useDirectory] 初始化 startPath =', startPath, ', initialCwd =', explicitCwd);

                setCurrentPath(startPath);
                setHistory([startPath]);
                setHistoryIndex(0);
                setIsInitialized(true);
                isInitializingRef.current = false;
                loadDirectory(startPath);
            };
            init();
        }
    }, [sshConnected, getHomeDirectory, isInitialized, loadDirectory]);

    useEffect(() => {
        if (!sshConnected) {
            setIsInitialized(false);
            setCurrentPath('');
            setHistory([]);
            setHistoryIndex(-1);
            setFiles([]);
            setHomeDir('');
            isInitializingRef.current = false;
        }
    }, [sshConnected]);

    useEffect(() => {
        if (sshConnected && currentPath && isInitialized) {
            console.log('📂 showHiddenFiles 变化 (useEffect)，重新加载目录:', showHiddenFiles);
            loadDirectory(currentPath);
        }
    }, [showHiddenFiles]);

    return {
        currentPath,
        setCurrentPath,
        files,
        setFiles,
        loading,
        setLoading,
        history,
        historyIndex,
        homeDir,
        isInitialized,
        showHiddenFiles,
        setShowHiddenFiles,
        loadDirectory,
        navigateTo,
        goBack,
        goForward,
        // 🔥 暴露清除菜单方法
        clearContextMenu,
    };
}
