// src/components/MiddlePanel/FileManager/hooks/useFileManager.js
import { useRef, useCallback, useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { useDirectory } from './useDirectory';
import { useSearch } from './useSearch';
import { useDialogs } from './useDialogs';
import { useTaskQueue } from './useTaskQueue';
import { useKeyboard } from './useKeyboard';
import { enqueueFilePaste, getFilePasteQueueSize, resetFilePasteQueue } from './fileOperationQueue';
import { isArchiveFile } from '../utils/fileHelpers';
import useClipboardStore, { CLIPBOARD_ACTION } from '../../../../store/clipboardStore';
import useTaskStore, { TASK_STATUS, TASK_TYPE } from '../../../../store/taskStore';
import useFileManagerToastStore from '../../../../store/fileManagerToastStore';
import { getCurrentUserUuid, getCurrentConnectId } from '../../../../services/userService';
import {
    createHistoryRecord,
    updateHistoryRecord,
    completeHistoryRecord,
    failHistoryRecord,
    OPERATION_TYPE,
    STATUS
} from '../../../../services/commandHistory';

if (import.meta.hot) {
    import.meta.hot.dispose(() => resetFilePasteQueue());
}

const DEFAULT_VIEW_MODES = ['grid', 'table'];
const PASTE_COMMAND_TIMEOUT_MS = 24 * 60 * 60 * 1000;

function generateUniqueName(name, existingNames) {
    const baseName = name.replace(/\((\d+)\)$/, '').trim();
    const extIndex = baseName.lastIndexOf('.');
    const nameWithoutExt = extIndex > 0 ? baseName.substring(0, extIndex) : baseName;
    const ext = extIndex > 0 ? baseName.substring(extIndex) : '';

    let maxNum = 1;
    const pattern = new RegExp(`^${nameWithoutExt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\((\\d+)\\)${ext.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);

    for (const existing of existingNames) {
        const match = existing.match(pattern);
        if (match) {
            const num = parseInt(match[1]);
            if (num >= maxNum) maxNum = num + 1;
        }
    }
    return `${nameWithoutExt}(${maxNum})${ext}`;
}

async function pathExists(path) {
    const result = await window.electronAPI.sshExec(`test -e "${path}" && echo "exists" || echo "not exists"`);
    return result.success && result.stdout.trim() === 'exists';
}

function getFileParentPath(file) {
    if (file.path) {
        const lastSlash = file.path.lastIndexOf('/');
        if (lastSlash > 0) {
            return file.path.substring(0, lastSlash);
        }
        return '/';
    }
    return '';
}

function normalizeRemotePath(value) {
    let path = String(value || '').replace(/\\/g, '/').replace(/\/+/g, '/');
    if (!path.startsWith('/')) path = `/${path}`;
    if (path.length > 1) path = path.replace(/\/+$/, '');
    return path || '/';
}

function isSameOrInsidePath(childPath, parentPath) {
    const child = normalizeRemotePath(childPath);
    const parent = normalizeRemotePath(parentPath);
    if (child === parent) return true;
    return child.startsWith(parent === '/' ? '/' : `${parent}/`);
}

function remoteDirname(value) {
    const path = normalizeRemotePath(value);
    if (path === '/') return '/';
    const index = path.lastIndexOf('/');
    return index <= 0 ? '/' : path.slice(0, index);
}

function remoteBasename(value) {
    const path = normalizeRemotePath(value);
    return path === '/' ? '/' : path.slice(path.lastIndexOf('/') + 1);
}

function quoteRemote(value) {
    return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function buildMergeUpCommand(srcPath, destPath) {
    const src = quoteRemote(srcPath);
    const dest = quoteRemote(destPath);
    const script = `shopt -s dotglob nullglob; for item in ${src}/*; do [ -e "$item" ] || continue; name="\${item##*/}"; rm -rf ${dest}/"$name"; mv "$item" ${dest}/"$name"; done; rmdir ${src}`;
    return `bash -lc ${quoteRemote(script)}`;
}

// Moving a file named A that lives inside directory A up to A's parent would
// target the directory A itself (the file's own parent). Move the file aside,
// remove that parent directory, then put the file in its place.
function buildHoistFileOutOfParentCommand(srcPath, destPath) {
    const src = quoteRemote(srcPath);
    const dest = quoteRemote(destPath);
    const script = `set -e; tmp=$(mktemp ${dest}.__bioslurm_tmp_XXXXXX) || exit 1; mv -f ${src} "$tmp"; rm -rf ${dest}; mv -f "$tmp" ${dest}`;
    return `bash -lc ${quoteRemote(script)}`;
}

function getUserContext() {
    return {
        userUuid: getCurrentUserUuid() || '',
        connectId: getCurrentConnectId() || '',
    };
}

export function useFileManager({ sshConnected, userUuid , initialCwd = '' }) {
    const { t } = useTranslation();
    const containerRef = useRef(null);

    // ============================================================
    // UI 状态
    // ============================================================
    const [currentView, setCurrentView] = useState('grid');
    const [iconSize, setIconSize] = useState(100);
    const [selectedFiles, setSelectedFiles] = useState([]);
    const [renamingFile, setRenamingFile] = useState(null);
    const [contextMenu, setContextMenu] = useState(null);
    const [selectedViewModes, setSelectedViewModes] = useState(DEFAULT_VIEW_MODES);
    const [sortConfig, setSortConfig] = useState({ key: 'default', direction: 'none' });
    const [visibleColumns, setVisibleColumns] = useState(['name', 'size', 'modified']);
    const [columnMenu, setColumnMenu] = useState(null);
    const isPastingRef = useRef(false);

    // ============================================================
    // 冲突对话框状态
    // ============================================================
    const [conflictDialog, setConflictDialog] = useState(null);
    const conflictResolveRef = useRef(null);
    const conflictDialogQueueRef = useRef(Promise.resolve());

    // ============================================================
    // 权限对话框状态
    // ============================================================
    const [permissionsDialog, setPermissionsDialog] = useState(null);

    // ============================================================
    // 🔥 统一 toast（非阻塞）
    // ============================================================
    const pushToast = useCallback((message, type = 'info') => {
        useFileManagerToastStore.getState().pushToast(message, type);
    }, []);

    const notifyClipboardAction = useCallback((action, count) => {
        if (!count) return;
        pushToast(t(action === 'cut' ? 'clipboardStatus.cutCount' : 'clipboardStatus.copyCount', { count }), 'success');
    }, [pushToast, t]);

    // ============================================================
    // 清空选中
    // ============================================================
    const clearSelection = useCallback(() => {
        setSelectedFiles([]);
    }, []);

    // ============================================================
    // 目录
    // ============================================================
    // 网格视图只取名称/类型（basic），表格/列表及按元数据排序时取完整元数据（full）。
    const listModeRef = useRef('basic');
    const getListMode = useCallback(() => listModeRef.current, []);
    const directory = useDirectory(sshConnected, clearSelection, initialCwd, getListMode);

    const listMode = (
        currentView === 'grid'
        && ['default', 'name', 'type'].includes(sortConfig.key || 'default')
    ) ? 'basic' : 'full';
    const prevListModeRef = useRef(null);
    useEffect(() => {
        listModeRef.current = listMode;
        if (prevListModeRef.current === null) {
            prevListModeRef.current = listMode;
            return;
        }
        if (prevListModeRef.current !== listMode) {
            prevListModeRef.current = listMode;
            if (sshConnected && directory.currentPath) {
                directory.loadDirectory(directory.currentPath, {
                    keepSelection: true,
                    mode: listMode,
                });
            }
        }
    }, [listMode, sshConnected, directory.currentPath, directory.loadDirectory]);

    // ============================================================
    // 搜索
    // ============================================================
    const search = useSearch({
        sshConnected,
        currentPath: directory.currentPath,
        isInitialized: directory.isInitialized,
        showHiddenFiles: directory.showHiddenFiles,
    });

    // ============================================================
    // 全局剪贴板
    // ============================================================
    const clipboard = useClipboardStore();

    // ============================================================
    // 对话框
    // ============================================================
    const dialogs = useDialogs();

    // ============================================================
    // 任务队列
    // ============================================================
    const taskQueue = useTaskQueue();
    const { addTask, updateTask, updateProgress, completeTask } = useTaskStore();

    // ============================================================
    // 打印 userUuid 状态
    // ============================================================
    useEffect(() => {
        console.log('👤 [useFileManager] userUuid:', userUuid);
        console.log('👤 [useFileManager] getCurrentUserUuid():', getCurrentUserUuid());
    }, [userUuid]);

    // ============================================================
    // 辅助：根据 id 查找文件
    // ============================================================
    const getFileById = useCallback((id) => {
        let file = directory.files.find(f => f.id === id);
        if (file) return file;
        file = search.searchResults.find(f => f.id === id);
        return file;
    }, [directory.files, search.searchResults]);

    // ============================================================
    // 辅助：根据 id 列表查找文件
    // ============================================================
    const getFilesByIds = useCallback((ids) => {
        if (!ids || ids.length === 0) return [];
        const allFiles = [...directory.files, ...search.searchResults];
        return ids.map(id => allFiles.find(f => f.id === id)).filter(Boolean);
    }, [directory.files, search.searchResults]);

    // ============================================================
    // 权限对话框函数
    // ============================================================
    const openPermissionsDialog = useCallback((files, path) => {
        setPermissionsDialog({ files, path });
    }, []);

    const closePermissionsDialog = useCallback(() => {
        setPermissionsDialog(null);
    }, []);

    const handlePermissionsConfirm = useCallback(async () => {
        const currentProperties = dialogs.propertiesDialog;
        setPermissionsDialog(null);
        await directory.loadDirectory(directory.currentPath);
        clearSelection();
        if (!currentProperties) return;
        try {
            const result = await window.electronAPI.sshListFiles(directory.currentPath);
            if (!result?.success) return;
            const latestByName = new Map(
                (result.files || []).map((item) => [item.name, item])
            );
            if (currentProperties.mode === 'single' && currentProperties.file) {
                const latest = latestByName.get(currentProperties.file.name);
                if (latest) {
                    dialogs.setPropertiesDialog({
                        ...currentProperties,
                        file: { ...currentProperties.file, ...latest },
                    });
                }
            } else if (currentProperties.mode === 'multiple' && currentProperties.selectedFiles) {
                dialogs.setPropertiesDialog({
                    ...currentProperties,
                    selectedFiles: currentProperties.selectedFiles.map((item) => {
                        const latest = latestByName.get(item.name);
                        return latest ? { ...item, ...latest } : item;
                    }),
                });
            }
        } catch (error) {
            console.warn('刷新属性权限失败:', error);
        }
    }, [directory, clearSelection, dialogs]);

    // ============================================================
    // 冲突对话框处理函数
    // ============================================================
    const showConflictDialog = useCallback((conflicts, targetPath = '') => {
        const show = () => new Promise((resolve) => {
            conflictResolveRef.current = resolve;
            setConflictDialog({ conflicts, targetPath });
        });
        const task = conflictDialogQueueRef.current.then(show);
        conflictDialogQueueRef.current = task.catch(() => {});
        return task;
    }, []);

    const handleConflictConfirm = useCallback((action) => {
        setConflictDialog(null);
        if (conflictResolveRef.current) {
            conflictResolveRef.current(action);
            conflictResolveRef.current = null;
        }
    }, []);

    const handleConflictCancel = useCallback(() => {
        setConflictDialog(null);
        if (conflictResolveRef.current) {
            conflictResolveRef.current(null);
            conflictResolveRef.current = null;
        }
    }, []);

    // ============================================================
    // 🔥 监听「关闭所有 dialog」事件
    //    当桌面右键 / 文件右键 / 其他全局操作时，dialog 应该先关掉
    // ============================================================
    useEffect(() => {
        const handleCloseAllDialogs = () => {
            console.log('🧹 [useFileManager] 收到关闭所有 dialog 事件');

            // 1. 普通 dialog
            dialogs.closeNewItemDialog();
            dialogs.closePropertiesDialog();
            dialogs.closeDeleteDialog();
            dialogs.closeCompressDialog();
            dialogs.closeExtractDialog();
            setPermissionsDialog(null);

            // 2. conflictDialog 特殊：resolve(null) 让挂起的 Promise 走取消分支
            if (conflictResolveRef.current) {
                conflictResolveRef.current(null);
                conflictResolveRef.current = null;
            }
            setConflictDialog(null);

            // 3. 顺带清掉 inline 编辑 / 右键菜单 / 列菜单
            setRenamingFile(null);
            setContextMenu(null);
            setColumnMenu(null);
        };

        window.addEventListener('bioslurm-close-all-dialogs', handleCloseAllDialogs);
        return () => {
            window.removeEventListener('bioslurm-close-all-dialogs', handleCloseAllDialogs);
        };
    }, [dialogs]);

    // ============================================================
    // 🔥 创建历史记录辅助函数
    // ============================================================
    const createHistoryForOperation = useCallback(async (operationType, operationName, sourcePath, targetPath, fileCount = 1, totalSize = 0, command = '') => {
        const { userUuid: uuid, connectId } = getUserContext();
        if (!uuid) {
            console.warn('⚠️ 没有用户 UUID，历史记录将不会关联用户');
        }
        const now = new Date().toISOString();
        const startTime = Date.now();
        try {
            const result = await createHistoryRecord({
                serverUserUuid: uuid,
                serverConnectId: connectId,
                operationType: operationType,
                operationName: operationName,
                sourcePath: sourcePath || '',
                targetPath: targetPath || '',
                fileCount: fileCount,
                totalSize: totalSize,
                status: STATUS.RUNNING,
                message: t('fileManagerActions.executing'),
                startedAt: now,
                durationMs: 0,
                pid: null,
                execId: null,
                command: command,
            });
            if (result.success) {
                return { historyId: result.id, startTime };
            }
        } catch (error) {
            console.error('创建历史记录失败:', error);
        }
        return { historyId: null, startTime };
    }, []);

    // ============================================================
    // 🔥 完成历史记录（自动计算耗时）
    // ============================================================
    const completeHistoryForOperation = useCallback(async (historyId, message, success = true, startTime = null) => {
        if (!historyId) return;
        try {
            let durationMs = null;
            if (startTime) {
                durationMs = Date.now() - startTime;
            }
            await updateHistoryRecord(historyId, {
                status: success ? STATUS.SUCCESS : STATUS.FAILED,
                message: message,
                completed_at: new Date().toISOString(),
                duration_ms: durationMs,
            });
        } catch (error) {
            console.error('更新历史记录失败:', error);
        }
    }, []);

    // ============================================================
    // 执行粘贴核心逻辑
    // ============================================================
    const executePaste = useCallback(async (files, targetPath, sourcePath, action, conflictAction = 'overwrite') => {
        if (!files || files.length === 0) {
            return { success: false, error: t('fileManagerActions.noPasteFiles') };
        }

        const CMD_SEPARATOR = '@2j0z2x6fqq;';

        const taskId = addTask({
            type: action === CLIPBOARD_ACTION.COPY ? TASK_TYPE.COPY : TASK_TYPE.MOVE,
            name: action === CLIPBOARD_ACTION.COPY ? t('fileManagerActions.copyN', { count: files.length }) : t('fileManagerActions.moveN', { count: files.length }),
            source: sourcePath,
            target: targetPath,
            total: files.length,
        });

        const opType = action === CLIPBOARD_ACTION.COPY ? OPERATION_TYPE.COPY : OPERATION_TYPE.MOVE;
        const totalSize = files.reduce((sum, f) => sum + (f.size || 0), 0);

        const { historyId, startTime } = await createHistoryForOperation(
            opType,
            action === CLIPBOARD_ACTION.COPY ? t('fileManagerActions.copyN', { count: files.length }) : t('fileManagerActions.moveN', { count: files.length }),
            sourcePath,
            targetPath,
            files.length,
            totalSize,
            t('fileManagerActions.executing')
        );

        updateTask(taskId, { status: TASK_STATUS.RUNNING });

        const warnings = [];
        let skippedCount = 0;
        let notFoundCount = 0;
        const allCommands = [];

        try {
            const resolvedFiles = [];

            const existingNames = [];
            try {
                const listResult = await window.electronAPI.sshListFiles(targetPath);
                if (listResult && listResult.success) {
                    const fileList = Array.isArray(listResult.files) ? listResult.files : [];
                    for (const f of fileList) {
                        existingNames.push(f.name);
                    }
                    console.log(`📂 目标目录已有 ${existingNames.length} 个文件`);
                }
            } catch (error) {
                console.warn('⚠️ 获取目标目录文件列表失败:', error);
            }

            const generatedNames = [];

            for (const file of files) {
                const srcPath = file.path || (sourcePath === '/' ? `/${file.name}` : `${sourcePath}/${file.name}`);
                const fileParentPath = getFileParentPath(file);
                console.log(`📂 源文件: ${file.name}, 父目录: ${fileParentPath}, 目标: ${targetPath}`);

                if (action === CLIPBOARD_ACTION.CUT && fileParentPath === targetPath) {
                    console.log(`⛔ 跳过: ${file.name} 已在目标目录中`);
                    warnings.push(t('fileManagerActions.alreadyInDest', { name: file.name }));
                    skippedCount++;
                    continue;
                }

                const srcExists = await pathExists(srcPath);
                if (!srcExists) {
                    const warnMsg = t('fileManagerActions.sourceMissing', { path: srcPath });
                    console.warn(warnMsg);
                    warnings.push(t('fileManagerActions.sourceMissingName', { name: file.name, path: srcPath }));
                    notFoundCount++;
                    continue;
                }

                let destName = file.name;
                let destPath = targetPath === '/' ? `/${destName}` : `${targetPath}/${destName}`;

                // 特例：/root/A/A 剪切到 /root，目标 /root/A 正好是源目录的父目录。
                // Windows 资源管理器会把 A/A 的内容合并到 A，再删除多余的空 A/A。
                const mergeUp = action === CLIPBOARD_ACTION.CUT
                    && file.isDirectory
                    && normalizeRemotePath(destPath) === remoteDirname(srcPath)
                    && remoteBasename(destPath) === remoteBasename(srcPath);
                if (mergeUp) {
                    if (conflictAction === 'skip') {
                        warnings.push(t('fileManagerActions.skipped', { name: file.name }));
                        skippedCount++;
                        continue;
                    }
                    if (conflictAction === 'overwrite') {
                        generatedNames.push(destName);
                        resolvedFiles.push({ ...file, srcPath, destName, destPath, mergeUp: true });
                        continue;
                    }
                }

                // 特例：/root/A/A 是文件（不是目录），剪切到 /root 时目标
                // /root/A 正是它的父目录。结果应是文件 A 留在 /root/A，
                // 原目录 A 消失；而不是报"不能覆盖自身"。
                const hoistFileOutOfParent = action === CLIPBOARD_ACTION.CUT
                    && !file.isDirectory
                    && !file.isLink
                    && normalizeRemotePath(destPath) === remoteDirname(srcPath)
                    && remoteBasename(destPath) === remoteBasename(srcPath);
                if (hoistFileOutOfParent) {
                    if (conflictAction === 'skip') {
                        warnings.push(t('fileManagerActions.skipped', { name: file.name }));
                        skippedCount++;
                        continue;
                    }
                    if (conflictAction === 'overwrite') {
                        generatedNames.push(destName);
                        resolvedFiles.push({
                            ...file,
                            srcPath,
                            destName,
                            destPath,
                            hoistFileOutOfParent: true,
                        });
                        continue;
                    }
                }

                const allExistingNames = [...existingNames, ...generatedNames];
                let exists = allExistingNames.includes(destName) || await pathExists(destPath);

                if (exists) {
                    if (action === CLIPBOARD_ACTION.CUT && fileParentPath === targetPath) {
                        continue;
                    }

                    if (conflictAction === 'skip') {
                        console.log(`⏭️ 跳过: ${file.name}`);
                        warnings.push(t('fileManagerActions.existsSkipped', { name: file.name }));
                        skippedCount++;
                        continue;
                    } else if (conflictAction === 'rename') {
                        const uniqueName = generateUniqueName(file.name, allExistingNames);
                        destName = uniqueName;
                        destPath = targetPath === '/' ? `/${destName}` : `${targetPath}/${destName}`;
                        console.log(`📝 重命名为: ${destName}`);
                        warnings.push(t('fileManagerActions.renamedTo', { name: file.name, dest: destName }));
                    } else {
                        // 覆盖前必须确认目标不是源目录本身或它的祖先，否则会先删掉源。
                        if (isSameOrInsidePath(srcPath, destPath) || isSameOrInsidePath(destPath, srcPath)) {
                            warnings.push(t('fileManagerActions.cannotOverwriteSelf', { name: file.name }));
                            skippedCount++;
                            continue;
                        }
                        // 🔥 覆盖时用 rm -f（软链接直接删链接本身；-rf 也行，防止目标是目录）
                        await window.electronAPI.sshExec(`rm -rf "${destPath}"`);
                        console.log(`🔄 覆盖: ${destPath}`);
                        warnings.push(t('fileManagerActions.overwritten', { name: file.name }));
                    }
                }

                // 复制到自身子目录、或在重命名后仍然形成自嵌套时，直接跳过。
                if (isSameOrInsidePath(srcPath, destPath) || isSameOrInsidePath(destPath, srcPath)) {
                    warnings.push(t('fileManagerActions.cannotMoveSelf', { name: file.name }));
                    skippedCount++;
                    continue;
                }

                generatedNames.push(destName);
                resolvedFiles.push({ ...file, srcPath, destName, destPath });
            }

            let warningMessage = '';
            if (notFoundCount > 0) {
                warningMessage += t('fileManagerActions.notFoundCount', { count: notFoundCount });
            }
            if (skippedCount > 0) {
                warningMessage += t('fileManagerActions.skippedCount', { count: skippedCount });
            }

            if (resolvedFiles.length === 0) {
                const finalMessage = warningMessage || t('fileManagerActions.allSkipped');
                completeTask(taskId, false, finalMessage);
                await completeHistoryForOperation(historyId, finalMessage, false, startTime);
                return {
                    success: false,
                    message: finalMessage,
                    results: [],
                    warnings,
                    notFoundCount,
                    skippedCount,
                };
            }

            const results = [];
            let errorCount = 0;

            for (let i = 0; i < resolvedFiles.length; i++) {
                const file = resolvedFiles[i];
                let cmd;
                if (file.mergeUp) {
                    cmd = buildMergeUpCommand(file.srcPath, file.destPath);
                } else if (file.hoistFileOutOfParent) {
                    cmd = buildHoistFileOutOfParentCommand(file.srcPath, file.destPath);
                } else if (action === CLIPBOARD_ACTION.COPY) {
                    if (file.isLink) {
                        // 🔥 软链接：cp -P 不解引用，复制链接本身
                        cmd = `cp -P "${file.srcPath}" "${file.destPath}"`;
                    } else if (file.isDirectory) {
                        cmd = `cp -r "${file.srcPath}" "${file.destPath}"`;
                    } else {
                        cmd = `cp "${file.srcPath}" "${file.destPath}"`;
                    }
                } else {
                    // mv 移动的就是目录项本身，软链接不会解引用
                    cmd = file.isDirectory
                        ? `mv "${file.srcPath}" "${file.destPath}"`
                        : `mv "${file.srcPath}" "${file.destPath}"`;
                }

                allCommands.push(cmd);
                console.log(`📝 执行命令 ${i + 1}/${resolvedFiles.length}: ${cmd}`);

                const result = await window.electronAPI.sshExec(cmd, undefined, { timeout: PASTE_COMMAND_TIMEOUT_MS });

                // 🔥 修复：用 exit code + stderr 判断，不用 result.success
                //    （SSHCommandExecutor 的 success 永远是 true，退出码在 result.code）
                const exitCode = typeof result.code === 'number' ? result.code : 0;
                const stderrText = (result.stderr || '').trim();
                const ok = exitCode === 0;
                if (stderrText) console.warn(`[paste] ${file.name} stderr: ${stderrText}`);

                if (!ok) {
                    errorCount++;
                    warnings.push(t('fileManagerActions.opFailed', { name: file.name, error: stderrText || t('fileManagerActions.exitCode', { code: exitCode }) }));
                }

                results.push({
                    name: file.name,
                    destName: file.destName,
                    success: ok,
                    error: ok ? null : (stderrText || t('fileManagerActions.exitCode', { code: exitCode })),
                });
                updateProgress(taskId, i + 1, resolvedFiles.length);
            }

            const allCommandsStr = allCommands.join(CMD_SEPARATOR);
            if (historyId) {
                try {
                    await updateHistoryRecord(historyId, {
                        command: allCommandsStr
                    });
                } catch (error) {
                    console.error('更新历史记录命令字段失败:', error);
                }
            }

            const failed = results.filter(r => !r.success);
            const successCount = results.filter(r => r.success).length;

            if (action === CLIPBOARD_ACTION.CUT && failed.length === 0) {
                const current = useClipboardStore.getState();
                const usedPaths = files
                    .map((file) => String(file.path || (sourcePath === '/' ? `/${file.name}` : `${sourcePath}/${file.name}`)))
                    .sort();
                const currentPaths = (current.files || []).map((file) => String(file.path || '')).sort();
                const sameClipboard = current.action === CLIPBOARD_ACTION.CUT
                    && current.sourcePath === sourcePath
                    && JSON.stringify(currentPaths) === JSON.stringify(usedPaths);
                if (sameClipboard) clipboard.clear();
            }

            const hasWarnings = notFoundCount > 0 || skippedCount > 0;
            const hasErrors = failed.length > 0;
            const hasSuccess = successCount > 0;

            let finalMessage = '';
            let isSuccess = false;

            if (hasErrors) {
                finalMessage = t('fileManagerActions.failedAndSuccess', { failed: failed.length, ok: successCount });
                if (warningMessage) finalMessage += ` (${warningMessage})`;
                isSuccess = false;
            } else if (hasWarnings) {
                finalMessage = t('fileManagerActions.partialDone', { ok: successCount, action: action === CLIPBOARD_ACTION.COPY ? t('fileManagerActions.actionCopy') : t('fileManagerActions.actionMove') });
                if (warningMessage) finalMessage += ` (${warningMessage})`;
                isSuccess = false;
            } else if (hasSuccess) {
                finalMessage = t('fileManagerActions.actionDone', { action: action === CLIPBOARD_ACTION.COPY ? t('fileManagerActions.actionCopy') : t('fileManagerActions.actionMove'), ok: successCount });
                isSuccess = true;
            } else {
                finalMessage = t('fileManagerActions.noFilesOp');
                isSuccess = false;
            }

            completeTask(taskId, isSuccess, finalMessage);
            await completeHistoryForOperation(historyId, finalMessage, isSuccess, startTime);

            await directory.loadDirectory(targetPath);

            return {
                success: isSuccess,
                results,
                failed,
                successCount,
                resolvedFiles,
                warnings,
                notFoundCount,
                skippedCount,
                errorCount,
                message: finalMessage,
                commands: allCommands,
            };
        } catch (error) {
            completeTask(taskId, false, `❌ ${t('fileTaskQueue.failed')}: ${error.message}`);
            await completeHistoryForOperation(historyId, `❌ ${t('fileTaskQueue.failed')}: ${error.message}`, false, startTime);
            return { success: false, error: error.message };
        }
    }, [addTask, updateTask, updateProgress, completeTask, clipboard, directory, createHistoryForOperation, completeHistoryForOperation, updateHistoryRecord]);

﻿    // ============================================================
    // 粘贴入口
    // ============================================================
    const detectPasteConflicts = useCallback(async (files, targetPath, sourcePath) => {
        console.log('📥 检查粘贴冲突, targetPath:', targetPath);
        let targetFiles = [];
        try {
            const listRes = await window.electronAPI.sshListFiles(targetPath);
            targetFiles = listRes?.success ? (listRes.files || []) : [];
        } catch { /* 获取目标大小时失败不影响冲突检测 */ }
        const targetSizeByName = new Map(targetFiles.map((item) => [item.name, item.size]));

        let sourceFiles = [];
        try {
            const sourceListRes = await window.electronAPI.sshListFiles(sourcePath);
            sourceFiles = sourceListRes?.success ? (sourceListRes.files || []) : [];
        } catch { /* 源文件大小获取失败时回退到剪贴板中的旧值 */ }
        const sourceSizeByName = new Map(sourceFiles.map((item) => [item.name, item.size]));

        const conflicts = [];
        for (const file of files) {
            const destPath = targetPath === '/' ? `/${file.name}` : `${targetPath}/${file.name}`;
            const exists = await pathExists(destPath);
            if (exists) {
                const freshSourceSize = sourceSizeByName.has(file.name) ? sourceSizeByName.get(file.name) : null;
                const fallbackSourceSize = Number.isFinite(Number(file.size)) ? Number(file.size) : null;
                conflicts.push({
                    name: file.name,
                    oldSize: targetSizeByName.has(file.name) ? targetSizeByName.get(file.name) : null,
                    newSize: freshSourceSize ?? fallbackSourceSize,
                });
            }
        }
        return conflicts;
    }, []);

    const conflictNamesKey = (conflicts) => conflicts
        .map((item) => item.name)
        .sort()
        .join('\u0000');

    const validatePasteSnapshot = useCallback((targetPath, snapshot) => {
        console.log('📥 handlePaste 被调用, targetPath:', targetPath);
        console.log('📥 clipboard 状态:', {
            files: snapshot.files,
            action: snapshot.action,
            sourcePath: snapshot.sourcePath,
        });

        if (!snapshot.files || snapshot.files.length === 0 || !snapshot.action) {
            console.log('📭 剪贴板为空');
            pushToast(t('fileManagerActions.clipboardEmpty'), 'warning');
            return { success: false, error: t('fileManagerActions.clipboardEmpty') };
        }

        if (snapshot.action === CLIPBOARD_ACTION.CUT) {
            const sameDirFiles = snapshot.files.filter((file) => getFileParentPath(file) === targetPath);
            if (sameDirFiles.length > 0) {
                const names = sameDirFiles.map((f) => f.name).join('、');
                const displayNames = sameDirFiles.length > 3
                    ? t('fileManagerActions.sameDirNames', { names: sameDirFiles.slice(0, 3).map((f) => f.name).join(', '), count: sameDirFiles.length })
                    : names;
                pushToast(t('fileManagerActions.sameDirWarning', { names: displayNames }), 'warning');
                console.log('⛔ 禁止同一目录剪切，文件:', sameDirFiles.map((f) => f.name));
                return { success: false, error: t('fileManagerActions.forbidSameDirCut'), cancelled: true };
            }
        }
        return null;
    }, [pushToast, t]);

    // 请求时先检查冲突并弹出选择窗口，这样排队中的粘贴也能立刻让用户选择。
    const preparePasteRequest = useCallback(async (targetPath, snapshot) => {
        const validation = validatePasteSnapshot(targetPath, snapshot);
        if (validation) return validation;

        const { files, action, sourcePath } = snapshot;
        const allInTarget = action === CLIPBOARD_ACTION.COPY
            && files.length > 0
            && files.every((file) => getFileParentPath(file) === targetPath);
        if (allInTarget) {
            console.log('📋 同目录复制，自动重命名');
            return { allInTarget: true, conflictKey: '', selectedAction: 'rename' };
        }

        const conflicts = await detectPasteConflicts(files, targetPath, sourcePath);
        if (conflicts.length === 0) {
            return { allInTarget: false, conflictKey: '', selectedAction: 'overwrite' };
        }

        const selectedAction = await showConflictDialog(conflicts, targetPath);
        if (selectedAction === null) {
            console.log('⏹️ 用户取消了粘贴操作');
            return { success: false, cancelled: true };
        }

        console.log(`📥 用户选择: ${selectedAction}`);
        return {
            allInTarget: false,
            conflictKey: conflictNamesKey(conflicts),
            selectedAction,
        };
    }, [validatePasteSnapshot, detectPasteConflicts, showConflictDialog]);

    const handlePasteNow = useCallback(async (targetPath, snapshot, prepared) => {
        const { files, action, sourcePath } = snapshot;

        const refreshCutSource = (result) => {
            if (
                action === CLIPBOARD_ACTION.CUT
                && sourcePath
                && result
                && (result.success || result.successCount > 0)
            ) {
                window.dispatchEvent(new CustomEvent('bioslurm-refresh-filemanager', {
                    detail: { path: sourcePath },
                }));
            }
        };

        if (prepared?.allInTarget) {
            try {
                const result = await executePaste(files, targetPath, sourcePath, action, 'rename');
                if (result.success) {
                    await directory.loadDirectory(targetPath);
                    if (result.results) {
                        const newIds = result.results
                            .map((r) => {
                                const f = directory.files.find((item) => item.name === r.destName);
                                return f?.id;
                            })
                            .filter(Boolean);
                        setSelectedFiles(newIds);
                    }
                } else if (result.error) {
                    pushToast(t('fileManagerActions.pasteFailed', { error: result.error }), 'error');
                }
                return result;
            } catch (error) {
                console.error('❌ 粘贴异常:', error);
                pushToast(t('fileManagerActions.pasteError', { error: error.message }), 'error');
                return { success: false, error: error.message };
            }
        }

        isPastingRef.current = true;
        try {
            // 排队等待期间目标目录可能发生变化，执行前重新检查冲突。
            const conflicts = await detectPasteConflicts(files, targetPath, sourcePath);
            let selectedAction = 'overwrite';
            if (conflicts.length > 0) {
                const currentKey = conflictNamesKey(conflicts);
                if (prepared && prepared.conflictKey === currentKey && prepared.selectedAction) {
                    selectedAction = prepared.selectedAction;
                } else {
                    const choice = await showConflictDialog(conflicts, targetPath);
                    if (choice === null) {
                        console.log('⏹️ 用户取消了粘贴操作');
                        return { success: false, cancelled: true };
                    }
                    selectedAction = choice;
                    console.log(`📥 用户选择: ${selectedAction}`);
                }
            }

            const result = await executePaste(files, targetPath, sourcePath, action, selectedAction);
            if (result.success) {
                await directory.loadDirectory(targetPath);
                if (result.results) {
                    const newIds = result.results
                        .map((r) => {
                            const f = directory.files.find((item) => item.name === r.destName);
                            return f?.id;
                        })
                        .filter(Boolean);
                    setSelectedFiles(newIds);
                }
            } else if (result.error) {
                pushToast(t('fileManagerActions.pasteFailed', { error: result.error }), 'error');
            }
            refreshCutSource(result);
            return result;
        } catch (error) {
            console.error('❌ 粘贴异常:', error);
            pushToast(t('fileManagerActions.pasteError', { error: error.message }), 'error');
            return { success: false, error: error.message };
        } finally {
            isPastingRef.current = false;
        }
    }, [executePaste, directory, setSelectedFiles, detectPasteConflicts, showConflictDialog, pushToast, t]);

    // ============================================================
    // 🔥 用 ref 保存最新的 directory / sshConnected
    // ============================================================
    // 所有文件管理器共享粘贴队列：允许继续复制/剪切，后续粘贴自动排队执行，
    // 不再提示“请稍候再重新操作”。
    const handlePaste = useCallback(async (targetPath) => {
        const snapshot = useClipboardStore.getState();

        let prepared;
        try {
            prepared = await preparePasteRequest(targetPath, snapshot);
        } catch (error) {
            console.error('❌ 粘贴检查异常:', error);
            pushToast(t('fileManagerActions.pasteError', { error: error.message }), 'error');
            return { success: false, error: error.message };
        }
        if (prepared?.cancelled || prepared?.error) return prepared;

        const queued = getFilePasteQueueSize() > 0;
        if (queued) {
            pushToast(t('fileManagerActions.pasteQueued'), 'info');
        }

        return enqueueFilePaste(async () => {
            isPastingRef.current = true;
            try {
                return await handlePasteNow(targetPath, snapshot, prepared);
            } finally {
                isPastingRef.current = false;
            }
        });
    }, [preparePasteRequest, handlePasteNow, pushToast, t]);

    const directoryRef = useRef(directory);
    useEffect(() => {
        directoryRef.current = directory;
    }, [directory]);

    const sshConnectedRef = useRef(sshConnected);
    useEffect(() => {
        sshConnectedRef.current = sshConnected;
    }, [sshConnected]);

    // ============================================================
    // 🔥 监听全局刷新事件
    // ============================================================
    useEffect(() => {
        const handleRefresh = (event) => {
            const scopedPath = event?.detail?.path || '';
            const dir = directoryRef.current;
            const connected = sshConnectedRef.current;

            console.log('🔄 [useFileManager] 收到刷新事件', scopedPath || '(全部)');
            console.log('🔄 [useFileManager] sshConnected =', connected);
            console.log('🔄 [useFileManager] directory.currentPath =', dir.currentPath);

            if (scopedPath && dir.currentPath !== scopedPath) return;
            if (!scopedPath) {
                useClipboardStore.getState().clearCut();
            }
            if (!connected) {
                console.warn('⚠️ [useFileManager] sshConnected 为 false，跳过刷新');
                return;
            }
            if (scopedPath) {
                setSelectedFiles([]);
            }
            const path = dir.currentPath;
            if (path) {
                console.log(`🔄 [useFileManager] 开始刷新: ${path}`);
                dir.loadDirectory(path);
            } else {
                console.warn('⚠️ [useFileManager] currentPath 为空，跳过刷新');
            }
        };
        window.addEventListener('bioslurm-refresh-filemanager', handleRefresh);
        console.log('✅ [useFileManager] 刷新监听已挂载（只挂一次）');
        return () => {
            console.log('❌ [useFileManager] 刷新监听已卸载（组件卸载）');
            window.removeEventListener('bioslurm-refresh-filemanager', handleRefresh);
        };
    }, []);

    // ============================================================
    // 🔥 监听"关闭文件右键菜单"事件
    // ============================================================
    useEffect(() => {
        const handleCloseFileContextMenu = () => {
            setContextMenu(null);
        };
        window.addEventListener('bioslurm-close-file-contextmenu', handleCloseFileContextMenu);
        return () => {
            window.removeEventListener('bioslurm-close-file-contextmenu', handleCloseFileContextMenu);
        };
    }, []);

    // ============================================================
    // 重命名开始
    // ============================================================
    const handleRenameStart = useCallback((file) => {
        if (selectedFiles.length > 1) {
            pushToast(t('fileManagerActions.selectOneRename'), 'warning');
            return;
        }
        if (!selectedFiles.includes(file.id)) {
            setSelectedFiles([file.id]);
        }
        setRenamingFile(file.id);
    }, [selectedFiles, pushToast]);

    // ============================================================
    // 🔥 重命名确认
    // ============================================================
    const handleRenameConfirm = useCallback(async (newName) => {
        const oldId = renamingFile;
        setRenamingFile(null);
        if (newName === null || !newName) return;

        const file = getFileById(oldId);
        if (!file) return;
        if (newName === file.name) return;

        if (newName.includes('/')) {
            pushToast(t('fileManagerActions.nameSlash'), 'warning');
            return;
        }

        const oldPath = file.path || (directory.currentPath === '/' ? `/${file.name}` : `${directory.currentPath}/${file.name}`);
        const newPath = directory.currentPath === '/' ? `/${newName}` : `${directory.currentPath}/${newName}`;

        const checkResult = await window.electronAPI.sshExec(`test -e "${newPath}" && echo "exists" || echo "not exists"`);
        if (checkResult.success && checkResult.stdout.trim() === 'exists') {
            pushToast(t('fileManagerActions.nameExistsFile', { name: newName }), 'warning');
            return;
        }

        const taskId = addTask({
            type: TASK_TYPE.RENAME,
            name: t('fileManagerActions.renameTask', { from: file.name, to: newName }),
            source: oldPath,
            target: newPath,
            total: 1,
        });

        const command = `mv "${oldPath}" "${newPath}"`;
        const { historyId, startTime } = await createHistoryForOperation(
            OPERATION_TYPE.RENAME,
            t('fileManagerActions.renameTask', { from: file.name, to: newName }),
            oldPath,
            newPath,
            1,
            file.size || 0,
            command
        );

        updateTask(taskId, { status: TASK_STATUS.RUNNING });

        try {
            const result = await window.electronAPI.sshExec(command);
            const exitCode = typeof result.code === 'number' ? result.code : 0;
            const stderrText = (result.stderr || '').trim();

            if (exitCode === 0 && !stderrText) {
                console.log('✅ 重命名成功:', oldPath, '→', newPath);
                await directory.loadDirectory(directory.currentPath);
                setSelectedFiles([]);
                completeTask(taskId, true, t('fileManagerActions.renamedOk', { name: newName }));
                await completeHistoryForOperation(historyId, t('fileManagerActions.renamedOk', { name: newName }), true, startTime);
            } else {
                const errorMsg = stderrText || t('fileManagerActions.exitCode', { code: exitCode });
                console.error('重命名失败:', errorMsg);
                completeTask(taskId, false, t('fileManagerActions.renameFailed', { error: errorMsg }));
                await completeHistoryForOperation(historyId, t('fileManagerActions.renameFailed', { error: errorMsg }), false, startTime);
                pushToast(t('fileManagerActions.renameFailed', { error: errorMsg }), 'error');
            }
        } catch (error) {
            console.error('重命名异常:', error);
            completeTask(taskId, false, t('fileManagerActions.renameFailed', { error: error.message }));
            await completeHistoryForOperation(historyId, t('fileManagerActions.renameFailed', { error: error.message }), false, startTime);
            pushToast(t('fileManagerActions.renameFailed', { error: error.message }), 'error');
        }
    }, [renamingFile, directory, getFileById, addTask, updateTask, completeTask, createHistoryForOperation, completeHistoryForOperation, pushToast]);

    // ============================================================
    // 🔥 新建确认
    // ============================================================
    const confirmNewItem = useCallback(async (name, type) => {
        if (!name || !name.trim()) {
            pushToast(t('fileManagerActions.nameEmpty'), 'warning');
            return;
        }
        const trimmedName = name.trim();
        if (trimmedName.includes('/')) {
            pushToast(t('fileManagerActions.nameSlashNew'), 'warning');
            return;
        }
        if (trimmedName.includes('\\')) {
            pushToast(t('fileManagerActions.nameBackslash'), 'warning');
            return;
        }

        const targetPath = directory.currentPath === '/' ? `/${trimmedName}` : `${directory.currentPath}/${trimmedName}`;

        const checkResult = await window.electronAPI.sshExec(`test -e "${targetPath}" && echo "exists" || echo "not exists"`);
        if (checkResult.success && checkResult.stdout.trim() === 'exists') {
            pushToast(t('fileManagerActions.nameExists', { name: trimmedName }), 'warning');
            return;
        }

        const isFolder = type === 'folder';
        const opType = isFolder ? OPERATION_TYPE.NEW_FOLDER : OPERATION_TYPE.NEW_FILE;
        const opLabel = isFolder ? t('fileManagerActions.newFolder') : t('fileManagerActions.newFile');
        const command = isFolder ? `mkdir "${targetPath}"` : `touch "${targetPath}"`;

        const taskId = addTask({
            type: TASK_TYPE.RENAME,
            name: `${opLabel} ${trimmedName}`,
            source: directory.currentPath,
            target: targetPath,
            total: 1,
        });

        const { historyId, startTime } = await createHistoryForOperation(
            opType,
            `${opLabel} ${trimmedName}`,
            directory.currentPath,
            targetPath,
            1,
            0,
            command
        );

        updateTask(taskId, { status: TASK_STATUS.RUNNING });

        try {
            let result;
            if (isFolder) {
                result = await window.electronAPI.sshExec(`mkdir "${targetPath}"`);
            } else {
                result = await window.electronAPI.sshExec(`touch "${targetPath}"`);
            }

            const exitCode = typeof result.code === 'number' ? result.code : 0;
            const stderrText = (result.stderr || '').trim();

            if (exitCode === 0 && !stderrText) {
                console.log(`✅ ${opLabel}成功:`, targetPath);
                await directory.loadDirectory(directory.currentPath);
                const newFile = directory.files.find(f => f.name === trimmedName);
                if (newFile) {
                    setSelectedFiles([newFile.id]);
                }
                completeTask(taskId, true, t('fileManagerActions.createdOk', { action: opLabel, name: trimmedName }));
                await completeHistoryForOperation(historyId, t('fileManagerActions.createdOk', { action: opLabel, name: trimmedName }), true, startTime);
            } else {
                const errorMsg = stderrText || t('fileManagerActions.exitCode', { code: exitCode });
                console.error(`${opLabel}失败:`, errorMsg);
                completeTask(taskId, false, t('fileManagerActions.createFailed', { error: errorMsg }));
                await completeHistoryForOperation(historyId, t('fileManagerActions.createFailed', { error: errorMsg }), false, startTime);
                pushToast(t('fileManagerActions.createFailed', { error: errorMsg }), 'error');
            }
        } catch (error) {
            console.error(`${opLabel}异常:`, error);
            completeTask(taskId, false, t('fileManagerActions.createFailed', { error: error.message }));
            await completeHistoryForOperation(historyId, t('fileManagerActions.createFailed', { error: error.message }), false, startTime);
            pushToast(t('fileManagerActions.createFailed', { error: error.message }), 'error');
        }
    }, [directory, addTask, updateTask, completeTask, createHistoryForOperation, completeHistoryForOperation, pushToast]);

    // ============================================================
    // 计算大小
    // ============================================================
    const calculateSize = useCallback(async (paths, includeSubDir = true, calcCount = false) => {
        if (!paths) return { size: 0, count: 0 };
        const pathArray = Array.isArray(paths) ? paths : [paths];
        if (pathArray.length === 0) return { size: 0, count: 0 };

        try {
            let totalSize = 0;
            let totalCount = 0;
            const escapedPaths = pathArray.map(p => `'${p.replace(/'/g, "'\\''")}'`).join(' ');
            const sizeCmd = `du -sb ${escapedPaths} 2>/dev/null | awk '{sum+=$1} END {print sum}'`;
            const sizeResult = await window.electronAPI.sshExec(sizeCmd);
            if (sizeResult.success && sizeResult.stdout) {
                totalSize = parseInt(sizeResult.stdout.trim()) || 0;
            }
            if (calcCount) {
                const countCmd = pathArray
                    .map(p => `find '${p.replace(/'/g, "'\\''")}' -maxdepth 1 2>/dev/null | tail -n +2 | wc -l`)
                    .join('; ');
                const countResult = await window.electronAPI.sshExec(countCmd);
                if (countResult.success && countResult.stdout) {
                    totalCount = countResult.stdout
                        .split('\n')
                        .reduce((sum, line) => sum + (parseInt(line.trim()) || 0), 0);
                }
            }
            return { size: totalSize, count: totalCount };
        } catch (error) {
            console.error('计算大小失败:', error);
            return { size: 0, count: 0 };
        }
    }, []);

    // ============================================================
    // 删除
    // ============================================================
    const handleDelete = useCallback(async (filesToDelete) => {
        if (!filesToDelete || filesToDelete.length === 0) return;

        setSelectedFiles([]);
        dialogs.setDeleteDialog(null);

        try {
            const result = await taskQueue.deleteFiles(
                filesToDelete,
                directory.currentPath,
                (progress, total) => {
                    console.log(`删除进度: ${progress}/${total}`);
                }
            );

            if (result.success) {
                await directory.loadDirectory(directory.currentPath);
                clearSelection();
            } else {
                console.error('删除失败:', result.error);
                pushToast(t('fileManagerActions.deleteFailed', { error: result.error }), 'error');
            }
        } catch (error) {
            console.error('删除异常:', error);
            pushToast(t('fileManagerActions.deleteFailed', { error: error.message }), 'error');
        }
    }, [directory, dialogs, taskQueue, clearSelection, pushToast]);

    // ============================================================
    // 压缩
    // ============================================================
    const handleCompress = useCallback(async (data) => {
        const filesToCompress = dialogs.compressDialog?.files || [];
        if (filesToCompress.length === 0) {
            dialogs.setCompressDialog(null);
            return;
        }

        dialogs.setCompressDialog(null);
        setSelectedFiles([]);

        try {
            const result = await taskQueue.compressFiles(
                filesToCompress,
                directory.currentPath,
                data.name,
                data.format,
                (progress, total) => {
                    console.log(`压缩进度: ${progress}/${total}`);
                },
                data.conflictAction || 'overwrite'
            );

            if (result.success) {
                await directory.loadDirectory(directory.currentPath);
                clearSelection();
            } else {
                console.error('压缩失败:', result.error);
                pushToast(t('fileManagerActions.compressFailed', { error: result.error }), 'error');
            }
        } catch (error) {
            console.error('压缩异常:', error);
            pushToast(t('fileManagerActions.compressFailed', { error: error.message }), 'error');
        }
    }, [directory, dialogs, taskQueue, clearSelection, pushToast]);

    // ============================================================
    // 解压
    // ============================================================
    const handleExtract = useCallback(async (data) => {
        const file = dialogs.extractDialog?.file;
        if (!file) {
            dialogs.setExtractDialog(null);
            return;
        }

        dialogs.setExtractDialog(null);
        setSelectedFiles([]);

        try {
            const targetPath = data.targetDir || directory.currentPath;
            const result = await taskQueue.extractFiles(
                file,
                directory.currentPath,
                targetPath,
                (progress, total) => {
                    console.log(`解压进度: ${progress}/${total}`);
                },
                data.conflictAction || 'overwrite'
            );

            if (result.success) {
                await directory.loadDirectory(directory.currentPath);
                clearSelection();
            } else {
                console.error('解压失败:', result.error);
                pushToast(t('fileManagerActions.extractFailed', { error: result.error }), 'error');
            }
        } catch (error) {
            console.error('解压异常:', error);
            pushToast(t('fileManagerActions.extractFailed', { error: error.message }), 'error');
        }
    }, [directory, dialogs, taskQueue, clearSelection, pushToast]);

    // ============================================================
    // 打开属性对话框
    // ============================================================
    // 静默 full 加载可能被并发的窗口自动刷新（basic）抢成非最新请求而返回
    // null；属性和解压依赖完整元数据，失败时短延迟重试一次再退回 basic。
    const loadFullDirectoryForMetadata = useCallback(async () => {
        for (let attempt = 0; attempt < 2; attempt += 1) {
            const fullFiles = await directory.loadDirectory(directory.currentPath, {
                keepSelection: true,
                mode: 'full',
                forceAgent: true,
                silent: true,
            });
            if (Array.isArray(fullFiles)) return fullFiles;
            await new Promise((resolve) => setTimeout(resolve, 80));
        }
        return null;
    }, [directory.currentPath, directory.loadDirectory]);

    const openPropertiesDialog = useCallback(async (file) => {
        const menuType = contextMenu?.menuType || 'file';

        if (menuType === 'find' || menuType === 'findBlank') {
            const selectedResults = search.searchResults.filter(f =>
                selectedFiles.includes(f.id)
            );
            if (selectedResults.length > 1) {
                dialogs.openPropertiesDialog({ mode: 'searchMultiple', selectedFiles: selectedResults });
            } else if (selectedResults.length === 1) {
                dialogs.openPropertiesDialog({ mode: 'searchSingle', file: selectedResults[0] });
            } else {
                dialogs.openPropertiesDialog({ mode: 'searchBlank', searchResults: search.searchResults });
            }
            return;
        }

        // 网格 VIEW 使用轻量列表（没有 size/权限/属主等）；
        // 真正打开属性时再取一次完整元数据，避免为了属性拖慢整个网格首屏。
        const selectedFileObjects = selectedFiles
            .map(id => directory.files.find(f => f.id === id))
            .filter(Boolean);
        const candidateFiles = file
            ? (selectedFiles.length > 1 ? selectedFileObjects : [file])
            : directory.files;
        let fullFiles = null;
        if (candidateFiles.some(f => f?.__basic)) {
            fullFiles = await loadFullDirectoryForMetadata();
        }
        const resolveFile = (item) => {
            if (!item || !Array.isArray(fullFiles)) return item;
            return fullFiles.find(f => f.id === item.id) || item;
        };

        if (file) {
            if (selectedFiles.length > 1) {
                dialogs.openPropertiesDialog({
                    mode: 'multiple',
                    selectedFiles: selectedFileObjects.map(resolveFile).filter(Boolean),
                });
            } else {
                dialogs.openPropertiesDialog({ mode: 'single', file: resolveFile(file) });
            }
        } else {
            dialogs.openPropertiesDialog({ mode: 'blank', files: fullFiles || directory.files });
        }
    }, [
        contextMenu,
        search.searchResults,
        selectedFiles,
        directory.files,
        loadFullDirectoryForMetadata,
        dialogs,
    ]);

    // 网格 basic 条目缺少 size/权限/属主等；解压等需要这些字段的操作前，
    // 先按完整元数据重新加载当前目录，再用完整条目执行后续操作。
    const ensureFullFile = useCallback(async (file) => {
        if (!file || !file.__basic) return file;
        const fullFiles = await loadFullDirectoryForMetadata();
        if (!Array.isArray(fullFiles)) return file;
        return fullFiles.find(f => f.id === file.id)
            || fullFiles.find(f => f.name === file.name && f.path === file.path)
            || file;
    }, [loadFullDirectoryForMetadata]);

    // ============================================================
    // 🔥 双击处理
    // ============================================================
        // ============================================================
    // 🔥 双击处理
    // ============================================================
    const handleDoubleClick = useCallback(async (file) => {
        if (!file) return;

        if (file.isSearchResult && file.isDirectory) {
            search.setSearchResults([]);
            search.setSearchQuery('');
            const targetPath = file.isLink && file.realTargetPath ? file.realTargetPath : file.path;
            if (file.isLink) useFileManagerToastStore.getState().pushToast(`${t('propertiesDialog.linkTarget')}: ${file.linkTarget || targetPath}`, 'info');
            directory.navigateTo(targetPath);
            return;
        }

        if (file.isSearchResult) {
            // 🔥 搜索结果里的文件 → 直接开查看器窗口
            const viewPath = file.path || file.id;
            console.log('👁️ 打开搜索结果文件查看器:', viewPath);

            window.dispatchEvent(new CustomEvent('bioslurm-open-file-viewer', {
                detail: {
                    name: file.name,
                    path: viewPath,
                    isLink: !!file.isLink,
                },
            }));
            return;
        }

        if (file.isDirectory) {
            const newPath = directory.currentPath === '/' ? `/${file.name}` : `${directory.currentPath}/${file.name}`;
            const targetPath = file.isLink && file.realTargetPath ? file.realTargetPath : newPath;
            if (file.isLink) {
                useFileManagerToastStore.getState().pushToast(`${t('propertiesDialog.linkTarget')}: ${file.linkTarget || targetPath}`, 'info');
            }
            directory.navigateTo(targetPath);
            return;
        }

        if (isArchiveFile(file)) {
            console.log('📦 双击压缩包，打开解压对话框:', file.name);
            dialogs.openExtractDialog({ file: await ensureFullFile(file) });
            return;
        }

        // 🔥 双击普通文件 → 打开文件查看器窗口
        const viewPath = file.path || (
            directory.currentPath === '/'
                ? `/${file.name}`
                : `${directory.currentPath}/${file.name}`
        );

        console.log('👁️ 打开文件查看器:', viewPath);

        window.dispatchEvent(new CustomEvent('bioslurm-open-file-viewer', {
            detail: {
                name: file.name,
                path: viewPath,
                isLink: !!file.isLink,
            },
        }));
    }, [directory, search, dialogs, ensureFullFile]);

    // ============================================================
    // 右键菜单
    // ============================================================
    const handleContextMenu = useCallback((e, file, menuType = 'file', customSelected = null) => {
        e.preventDefault();

        if (columnMenu) {
            setColumnMenu(null);
        }

        window.dispatchEvent(new CustomEvent('bioslurm-close-desktop-contextmenu'));
        // 🔥 新增：文件右键时，关掉所有 dialog
        window.dispatchEvent(new CustomEvent('bioslurm-close-all-dialogs'));

        if (file === null && selectedFiles.length > 0) {
            console.log('🧹 空白右键：清空已选中的', selectedFiles.length, '项');
            setSelectedFiles([]);
        }

        let relX = e.clientX;
        let relY = e.clientY;
        let containerRect = null;

        if (containerRef.current) {
            const rect = containerRef.current.getBoundingClientRect();
            containerRect = { left: rect.left, top: rect.top };
            relX = e.clientX - rect.left;
            relY = e.clientY - rect.top;
        }

        let type = menuType;
        if (search.searchResults.length > 0 && menuType !== 'findBlank') {
            type = 'find';
        }
        const selected = customSelected !== null ? customSelected : selectedFiles;
        setContextMenu({
            x: relX,
            y: relY,
            file: file || null,
            menuType: type,
            selectedFiles: selected,
            containerRect: containerRect,
        });
    }, [search.searchResults, selectedFiles, columnMenu, setColumnMenu]);

    // ============================================================
    // 获取选中的文件列表
    // ============================================================
    const getSelectedFilesList = useCallback((file) => {
        const menuType = contextMenu?.menuType || 'file';
        let filesToOperate = [];

        if (menuType === 'find' || menuType === 'findBlank') {
            filesToOperate = search.searchResults.filter(f =>
                selectedFiles.includes(f.id)
            );
        } else if (file) {
            if (selectedFiles.length > 1) {
                filesToOperate = selectedFiles
                    .map(id => directory.files.find(f => f.id === id))
                    .filter(Boolean);
            } else {
                filesToOperate = [file];
            }
        }
        return filesToOperate;
    }, [contextMenu, search.searchResults, selectedFiles, directory.files]);

    // ============================================================
    // 🔥 计算"在终端打开"的目标路径
    // ============================================================
    const resolveTerminalCwd = useCallback((file) => {
        if (!file) {
            return directory.currentPath || '/';
        }

        if (file.isDirectory) {
            if (file.path && file.path.startsWith('/')) {
                return file.path;
            }
            const name = file.name;
            if (!name) return directory.currentPath || '/';
            return directory.currentPath === '/'
                ? `/${name}`
                : `${directory.currentPath}/${name}`;
        }

        if (file.path) {
            const lastSlash = file.path.lastIndexOf('/');
            if (lastSlash > 0) return file.path.substring(0, lastSlash);
            if (lastSlash === 0) return '/';
        }
        return directory.currentPath || '/';
    }, [directory.currentPath]);

    // ============================================================
    // 右键菜单动作 - 实际执行
    // ============================================================
    const handleContextMenuAction = useCallback(async (action, file) => {
        setContextMenu(null);
        console.log('右键操作执行:', action, file?.name);

        switch (action) {
            case 'refresh':
                clipboard.clearCut();
                if (search.searchResults.length > 0 || search.isSearching) {
                    search.setSearchQuery(search.searchQuery + ' ');
                    setTimeout(() => search.setSearchQuery(search.searchQuery.trim()), 10);
                } else {
                    // 手动刷新强制走终端服务，绕开可能滞后的 SFTP 旧视图。
                    directory.loadDirectory(directory.currentPath, {
                        forceAgent: true,
                        keepSelection: true,
                    });
                }
                return;

            case 'rename':
                if (file) {
                    handleRenameStart(file);
                }
                return;

            case 'open':
                if (file) {
                    // 与双击走同一套逻辑：目录进入、压缩包解压、普通文件/PDF 打开查看器。
                    await handleDoubleClick(file);
                }
                return;

            case 'newFolder': {
                const folders = directory.files
                    .filter(f => f.isDirectory)
                    .map(f => f.name);
                const files = directory.files
                    .filter(f => !f.isDirectory)
                    .map(f => f.name);
                dialogs.openNewItemDialog({
                    type: 'folder',
                    existingNames: { folders, files }
                });
                return;
            }

            case 'newFile': {
                const folders = directory.files
                    .filter(f => f.isDirectory)
                    .map(f => f.name);
                const files = directory.files
                    .filter(f => !f.isDirectory)
                    .map(f => f.name);
                dialogs.openNewItemDialog({
                    type: 'file',
                    existingNames: { folders, files }
                });
                return;
            }

            case 'copy': {
                const filesToCopy = getSelectedFilesList(file);
                if (filesToCopy.length > 0) {
                    clipboard.copy(filesToCopy, directory.currentPath);
                    console.log('📋 已复制:', filesToCopy.length, '项');
                    notifyClipboardAction('copy', filesToCopy.length);
                }
                return;
            }
            
            case 'downloadToLocal': {
                const filesToDownload = getSelectedFilesList(file);
                if (filesToDownload.length === 0) {
                    pushToast(t('fileManagerActions.selectDownload'), 'warning');
                    return;
                }

                // 普通浏览页选中项必在同一目录，路径可直接拼
                const paths = filesToDownload.map((f) => {
                    if (f.path && f.path.startsWith('/')) return f.path;
                    return directory.currentPath === '/'
                        ? `/${f.name}`
                        : `${directory.currentPath}/${f.name}`;
                });

                // 文件夹 / 文件都跳到父目录
                const firstPath = paths[0];
                const idx = firstPath.lastIndexOf('/');
                const remoteDir = idx > 0 ? firstPath.substring(0, idx) : '/';

                console.log('⬇️ 下载到本地:', { remoteDir, paths });

                window.dispatchEvent(new CustomEvent('bioslurm-open-transfer', {
                    detail: {
                        mode: 'download',
                        remoteDir,
                        remotePaths: paths,
                    },
                }));
                return;
            }
            
            case 'cut': {
                const filesToCut = getSelectedFilesList(file);
                if (filesToCut.length > 0) {
                    clipboard.cut(filesToCut, directory.currentPath);
                    console.log('✂️ 已剪切:', filesToCut.length, '项');
                    notifyClipboardAction('cut', filesToCut.length);
                }
                return;
            }

            case 'paste': {
                console.log('📥 执行粘贴, 当前路径:', directory.currentPath);
                handlePaste(directory.currentPath).then(result => {
                    if (result.success) {
                        console.log('✅ 粘贴成功:', result.message);
                    } else if (result.error) {
                        console.error('❌ 粘贴失败:', result.error);
                    }
                });
                return;
            }

            case 'delete': {
                const filesToDelete = getSelectedFilesList(file);
                if (filesToDelete.length > 0) {
                    dialogs.openDeleteDialog({ files: filesToDelete });
                }
                return;
            }

            case 'compress': {
                const filesToCompress = getSelectedFilesList(file);
                if (filesToCompress.length > 0) {
                    dialogs.openCompressDialog({ files: filesToCompress });
                }
                return;
            }

            case 'extract':
                if (file && !file.isDirectory) {
                    dialogs.openExtractDialog({ file: await ensureFullFile(file) });
                }
                return;

            case 'properties':
                openPropertiesDialog(file);
                return;

            case 'openTerminal': {
                const cwd = resolveTerminalCwd(file);
                console.log('📟 在终端中打开:', cwd);
                if (cwd) {
                    window.dispatchEvent(new CustomEvent('bioslurm-open-terminal', {
                        detail: { cwd }
                    }));
                }
                return;
            }
            case 'openNewFileManager': {
                const cwd = resolveTerminalCwd(file);
                console.log('📂 打开新目录:', cwd);
                if (cwd) {
                    window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
                        detail: { cwd }
                    }));
                }
                return;
            }
            case 'openCodeManager': {
                if (!file) return;
            
                const filePath = file.path || (directory.currentPath === '/'
                    ? `/${file.name}`
                    : `${directory.currentPath}/${file.name}`);
            
                const dirPath = (() => {
                    const idx = filePath.lastIndexOf('/');
                    if (idx > 0) return filePath.substring(0, idx);
                    if (idx === 0) return '/';
                    return directory.currentPath || '/';
                })();
            
                console.log('📝 在代码管理器中打开:', filePath, ' 目录:', dirPath);
            
                window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr', {
                    detail: {
                        filePath,
                        fileName: file.name,
                        dirPath,
                    },
                }));
                return;
            }
            
            case 'openAceCodeManager': {
                if (!file) return;
            
                const filePath = file.path || (directory.currentPath === '/'
                    ? `/${file.name}`
                    : `${directory.currentPath}/${file.name}`);
            
                const dirPath = (() => {
                    const idx = filePath.lastIndexOf('/');
                    if (idx > 0) return filePath.substring(0, idx);
                    if (idx === 0) return '/';
                    return directory.currentPath || '/';
                })();
            
                console.log('📝 在代码管理器 2（ACE）中打开:', filePath, ' 目录:', dirPath);
            
                window.dispatchEvent(new CustomEvent('bioslurm-open-in-codemgr2', {
                    detail: {
                        filePath,
                        fileName: file.name,
                        dirPath,
                    },
                }));
                return;
            }
            default:
                console.warn('⚠️ 未知操作:', action);
        }
    }, [
        directory,
        search,
        dialogs,
        clipboard,
        handleRenameStart,
        openPropertiesDialog,
        handlePaste,
        getSelectedFilesList,
        resolveTerminalCwd,
        ensureFullFile,
        notifyClipboardAction,
        handleDoubleClick,
    ]);

    // ============================================================
    // 键盘快捷键
    // ============================================================
    useKeyboard({
        containerRef,
        files: directory.files,
        currentPath: directory.currentPath,
        selectedFiles,
        setSelectedFiles,
        searchQuery: search.searchQuery,
        setSearchQuery: search.setSearchQuery,
        searchResults: search.searchResults,
        setSearchResults: search.setSearchResults,
        isSearching: search.isSearching,
        loadDirectory: directory.loadDirectory,
        renamingFile,
        setRenamingFile,
        clipboard: clipboard.getContent(),
        newItemDialog: dialogs.newItemDialog,
        closeNewItemDialog: dialogs.closeNewItemDialog,
        propertiesDialog: dialogs.propertiesDialog,
        closePropertiesDialog: dialogs.closePropertiesDialog,
        deleteDialog: dialogs.deleteDialog,
        setDeleteDialog: dialogs.setDeleteDialog,
        compressDialog: dialogs.compressDialog,
        setCompressDialog: dialogs.setCompressDialog,
        extractDialog: dialogs.extractDialog,
        setExtractDialog: dialogs.setExtractDialog,
        handleRenameStart,
        handleDoubleClick,
        handlePaste,
        notifyClipboardAction,
    });

    return {
        directory: {
            currentPath: directory.currentPath,
            files: directory.files,
            setFiles: directory.setFiles,
            loading: directory.loading,
            homeDir: directory.homeDir,
            isInitialized: directory.isInitialized,
            showHiddenFiles: directory.showHiddenFiles,
            history: directory.history,
            historyIndex: directory.historyIndex,
        },
        navigation: {
            navigateTo: directory.navigateTo,
            goBack: directory.goBack,
            goForward: directory.goForward,
            loadDirectory: directory.loadDirectory,
            setShowHiddenFiles: directory.setShowHiddenFiles,
        },
        search: {
            searchQuery: search.searchQuery,
            setSearchQuery: search.setSearchQuery,
            searchResults: search.searchResults,
            setSearchResults: search.setSearchResults,
            isSearching: search.isSearching,
        },
        ui: {
            currentView,
            setCurrentView,
            iconSize,
            setIconSize,
            selectedFiles,
            setSelectedFiles,
            renamingFile,
            setRenamingFile,
            contextMenu,
            setContextMenu,
            selectedViewModes,
            setSelectedViewModes,
            sortConfig,
            setSortConfig,
            visibleColumns,
            setVisibleColumns,
            columnMenu,
            setColumnMenu,
        },
        operations: {
            handleRenameConfirm,
            confirmNewItem,
            calculateSize,
            handleContextMenuAction,
            setDeleteDialog: dialogs.setDeleteDialog,
            setCompressDialog: dialogs.setCompressDialog,
            setExtractDialog: dialogs.setExtractDialog,
            openNewItemDialog: dialogs.openNewItemDialog,
            openPropertiesDialog: dialogs.openPropertiesDialog,
            openDeleteDialog: dialogs.openDeleteDialog,
            openCompressDialog: dialogs.openCompressDialog,
            openExtractDialog: dialogs.openExtractDialog,
            closeNewItemDialog: dialogs.closeNewItemDialog,
            closePropertiesDialog: dialogs.closePropertiesDialog,
            closeDeleteDialog: dialogs.closeDeleteDialog,
            closeCompressDialog: dialogs.closeCompressDialog,
            closeExtractDialog: dialogs.closeExtractDialog,
            clearSelection,
            handleDelete,
            handleCompress,
            handleExtract,
        },
        dialogs: {
            newItemDialog: dialogs.newItemDialog,
            propertiesDialog: dialogs.propertiesDialog,
            deleteDialog: dialogs.deleteDialog,
            compressDialog: dialogs.compressDialog,
            extractDialog: dialogs.extractDialog,
            conflictDialog,
            handleConflictConfirm,
            handleConflictCancel,
        },
        permissions: {
            permissionsDialog,
            openPermissionsDialog,
            closePermissionsDialog,
            handlePermissionsConfirm,
        },
        handlers: {
            handleContextMenu,
            handleDoubleClick,
            clearContextMenu: directory.clearContextMenu,
        },
        refs: {
            containerRef,
        },
        clipboard: {
            hasContent: clipboard.hasContent(),
            files: clipboard.files,
            action: clipboard.action,
            sourcePath: clipboard.sourcePath,
        },
        paste: {
            handlePaste,
            isPasting: isPastingRef.current,
        },
    };
}
