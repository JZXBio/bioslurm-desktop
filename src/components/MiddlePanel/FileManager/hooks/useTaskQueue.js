// src/components/MiddlePanel/FileManager/hooks/useTaskQueue.js

import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import useTaskStore, { TASK_STATUS, TASK_TYPE } from '../../../../store/taskStore';
import {
    createHistoryRecord,
    updateHistoryRecord,
    completeHistoryRecord,
    failHistoryRecord,
    cancelHistoryRecord,
    partialHistoryRecord,
    OPERATION_TYPE,
    STATUS,
} from '../../../../services/commandHistory';
import { getCurrentUserUuid, getCurrentConnectId } from '../../../../services/userService';

// 🔥 自定义命令分隔符
const CMD_SEPARATOR = '@2j0z2x6fqq;';

// ============================================================
// 🔥 shell 安全引用：单引号包裹，内部单引号用 '\'' 转义
//    这样任何字符（换行、$、`、\、"、'）都不会被 shell 解释
// ============================================================
const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

const OPERATION_TYPE_MAP = {
    [TASK_TYPE.COPY]: OPERATION_TYPE.COPY,
    [TASK_TYPE.MOVE]: OPERATION_TYPE.MOVE,
    [TASK_TYPE.DELETE]: OPERATION_TYPE.DELETE,
    [TASK_TYPE.RENAME]: OPERATION_TYPE.RENAME,
    [TASK_TYPE.COMPRESS]: OPERATION_TYPE.COMPRESS,
    [TASK_TYPE.EXTRACT]: OPERATION_TYPE.EXTRACT,
    [TASK_TYPE.CHANGE_PERMISSION]: OPERATION_TYPE.CHANGE_PERMISSION,
    [TASK_TYPE.UPLOAD]: OPERATION_TYPE.UPLOAD,
    [TASK_TYPE.DOWNLOAD]: OPERATION_TYPE.DOWNLOAD,
};

export function useTaskQueue() {
    const { t } = useTranslation();
    const taskStore = useTaskStore();
    const {
        addTask, updateTask, updateProgress,
        completeTask, partialTask,
        requestCancel, isCancelled, cancelAndRemove, updatePid
    } = taskStore;

    const runningTasks = useRef(new Set());
    const processCheckIntervals = useRef({});
    const historyIds = useRef({});

    // ================================================================
    // 🔥 创建历史记录
    // ================================================================
    const createHistory = useCallback(async (taskId, taskConfig, extra = {}) => {
        const opType = OPERATION_TYPE_MAP[taskConfig.type] || taskConfig.type;
        const now = new Date().toISOString();

        const userUuid = getCurrentUserUuid() || extra.serverUserUuid || '';
        const connectId = getCurrentConnectId() || extra.serverConnectId || '';

        if (!userUuid) {
            console.warn('⚠️ 创建历史记录时没有用户 UUID，操作将不会被记录');
        }

        const historyData = {
            serverUserUuid: userUuid,
            serverConnectId: connectId,
            operationType: opType,
            operationName: taskConfig.name || taskConfig.type,
            sourcePath: taskConfig.source || '',
            targetPath: taskConfig.target || '',
            fileCount: taskConfig.total || 0,
            totalSize: extra.totalSize || 0,
            status: STATUS.PENDING,
            message: t('fileTaskQueue.waitingStart'),
            startedAt: now,
            pid: null,
            execId: null,
            command: extra.command || '',
        };

        try {
            const result = await createHistoryRecord(historyData);
            if (result.success) {
                historyIds.current[taskId] = result.id;
                console.log(`📝 历史记录已创建: ${result.id} (${opType})`);
                return result.id;
            } else {
                console.error('📝 创建历史记录失败:', result.error);
            }
        } catch (error) {
            console.error('创建历史记录失败:', error);
        }
        return null;
    }, []);

    // ================================================================
    // 更新历史记录状态（支持命令追加）
    // ================================================================
    const updateHistory = useCallback(async (taskId, updates) => {
        const historyId = historyIds.current[taskId];
        if (!historyId) return;
        try {
            const dbUpdates = {};
            for (const [key, value] of Object.entries(updates)) {
                if (key === 'execId') {
                    dbUpdates.exec_id = value;
                } else if (key === 'durationMs') {
                    dbUpdates.duration_ms = value;
                } else if (key === 'appendCommand' && value) {
                    const currentRecord = await window.electronAPI.commandHistoryGet(historyId);
                    if (currentRecord?.success && currentRecord.record) {
                        const existingCmd = currentRecord.record.command || '';
                        const newCmd = existingCmd ? existingCmd + CMD_SEPARATOR + value : value;
                        dbUpdates.command = newCmd;
                    } else {
                        dbUpdates.command = value;
                    }
                } else {
                    dbUpdates[key] = value;
                }
            }
            await updateHistoryRecord(historyId, dbUpdates);
        } catch (error) {
            console.error('更新历史记录失败:', error);
        }
    }, []);

    // ================================================================
    // 完成历史记录
    // ================================================================
    const completeHistory = useCallback(async (taskId, message) => {
        const historyId = historyIds.current[taskId];
        if (!historyId) return;
        try {
            await completeHistoryRecord(historyId, message);
        } catch (error) {
            console.error('完成历史记录失败:', error);
        }
        delete historyIds.current[taskId];
    }, []);

    // 🔥 部分完成历史记录
    const partialHistory = useCallback(async (taskId, message) => {
        const historyId = historyIds.current[taskId];
        if (!historyId) return;
        try {
            await partialHistoryRecord(historyId, message);
        } catch (error) {
            console.error('部分完成历史记录失败:', error);
        }
        delete historyIds.current[taskId];
    }, []);

    const failHistory = useCallback(async (taskId, error) => {
        const historyId = historyIds.current[taskId];
        if (!historyId) return;
        try {
            await failHistoryRecord(historyId, error);
        } catch (err) {
            console.error('失败历史记录失败:', err);
        }
        delete historyIds.current[taskId];
    }, []);

    const cancelHistory = useCallback(async (taskId, message) => {
        const historyId = historyIds.current[taskId];
        if (!historyId) return;
        try {
            await cancelHistoryRecord(historyId, message);
        } catch (error) {
            console.error('取消历史记录失败:', error);
        }
        delete historyIds.current[taskId];
    }, []);

    // ================================================================
    // 🔥 核心：统一的任务执行器（支持 success / partial / failed / cancelled）
    // ================================================================
    const executeBackgroundTask = useCallback(async (taskConfig, asyncFn, extra = {}) => {
        const taskId = addTask(taskConfig);

        await createHistory(taskId, taskConfig, extra);

        try {
            updateTask(taskId, { status: TASK_STATUS.RUNNING });
            await updateHistory(taskId, {
                status: STATUS.RUNNING,
                message: t('fileTaskQueue.executing')
            });

            runningTasks.current.add(taskId);

            const result = await asyncFn(
                async (progress, total) => {
                    if (isCancelled(taskId)) {
                        throw new Error('CANCELLED');
                    }
                    updateProgress(taskId, progress, total);
                },
                taskId
            );

            if (isCancelled(taskId)) {
                throw new Error('CANCELLED');
            }

            if (result && result.partial) {
                const partialMessage = result.message || t('fileTaskQueue.partialDone');
                partialTask(taskId, partialMessage);
                await partialHistory(taskId, partialMessage);
                runningTasks.current.delete(taskId);
                return { success: false, taskId, partial: true, result };
            }

            const successMessage = result?.message || t('fileTaskQueue.done');
            completeTask(taskId, true, successMessage);
            await completeHistory(taskId, successMessage);

            runningTasks.current.delete(taskId);
            return { success: true, taskId, result };
        } catch (error) {
            runningTasks.current.delete(taskId);
            if (error.message === 'CANCELLED') {
                const cancelMsg = t('fileTaskQueue.canceled');
                cancelAndRemove(taskId, cancelMsg);
                await cancelHistory(taskId, cancelMsg);
                return { success: false, taskId, cancelled: true, error: t('fileTaskQueue.canceled') };
            }
            const errorMsg = error.message || t('fileTaskQueue.failed');
            completeTask(taskId, false, errorMsg);
            await failHistory(taskId, errorMsg);
            return { success: false, taskId, error: errorMsg };
        }
    }, [
        addTask, updateTask, updateProgress,
        completeTask, partialTask,
        isCancelled, cancelAndRemove,
        createHistory, updateHistory,
        completeHistory, partialHistory,
        failHistory, cancelHistory
    ]);

    // ================================================================
    // 执行后台命令并等待完成
    // ================================================================
    const executeBackgroundCommand = useCallback(async (command, taskId, onComplete, isAppend = false) => {
        console.log(`📟 任务 ${taskId} 执行后台命令: ${command.substring(0, 100)}...`);

        if (isAppend) {
            await updateHistory(taskId, {
                status: STATUS.RUNNING,
                message: t('fileTaskQueue.commandExecuting'),
                appendCommand: command,
            });
        } else {
            await updateHistory(taskId, {
                status: STATUS.RUNNING,
                message: t('fileTaskQueue.commandExecuting'),
                command: command,
            });
        }

        const result = await window.electronAPI.sshExecBackground(command);

        if (result.success) {
            const { pid, execId, code } = result;
            if (pid) {
                updatePid(taskId, pid, execId);
                await updateHistory(taskId, { pid, exec_id: execId });
                await waitForProcess(taskId, pid, execId, command);
            } else {
                if (execId) {
                    await updateHistory(taskId, { exec_id: execId });
                }
                if (code !== undefined && code !== 0) {
                    let errorMsg = t('fileTaskQueue.cmdFailedExit', { code });
                    try {
                        const stderrResult = await window.electronAPI.sshGetProcessStderr(execId);
                        if (stderrResult?.success && stderrResult.stderr) {
                            const stderr = stderrResult.stderr.trim();
                            if (stderr) errorMsg = stderr;
                        }
                    } catch (e) {}
                    throw new Error(errorMsg);
                }
                await new Promise(resolve => setTimeout(resolve, 500));
            }
        } else {
            throw new Error(result.error || t('fileTaskQueue.bgCmdFailed'));
        }

        if (onComplete) await onComplete();
    }, [updatePid, updateHistory]);

    // ================================================================
    // 监控进程
    // ================================================================
    const waitForProcess = useCallback((taskId, pid, execId, command) => {
        return new Promise((resolve, reject) => {
            let attempts = 0;
            const maxAttempts = 1800;

            if (processCheckIntervals.current[taskId]) {
                clearInterval(processCheckIntervals.current[taskId]);
                delete processCheckIntervals.current[taskId];
            }

            const checkProcess = async () => {
                attempts++;

                if (isCancelled(taskId)) {
                    await window.electronAPI.sshKillProcess(pid);
                    if (processCheckIntervals.current[taskId]) {
                        clearInterval(processCheckIntervals.current[taskId]);
                        delete processCheckIntervals.current[taskId];
                    }
                    reject(new Error('CANCELLED'));
                    return;
                }

                try {
                    const checkResult = await window.electronAPI.sshCheckProcess(pid);
                    if (!checkResult.exists) {
                        if (processCheckIntervals.current[taskId]) {
                            clearInterval(processCheckIntervals.current[taskId]);
                            delete processCheckIntervals.current[taskId];
                        }

                        let exitCode = null;
                        let errorMsg = null;

                        try {
                            const exitCodeResult = await window.electronAPI.sshGetProcessExitCode(execId);
                            if (exitCodeResult?.success) exitCode = exitCodeResult.exitCode;
                        } catch (e) {}

                        try {
                            const stderrResult = await window.electronAPI.sshGetProcessStderr(execId);
                            if (stderrResult?.success && stderrResult.stderr) {
                                const stderr = stderrResult.stderr.trim();
                                if (stderr) errorMsg = stderr;
                            }
                        } catch (e) {}

                        if (exitCode !== null && exitCode !== 0) {
                            reject(new Error(errorMsg || t('fileTaskQueue.cmdFailedExit', { code: exitCode })));
                            return;
                        }
                        if (errorMsg) {
                            reject(new Error(errorMsg));
                            return;
                        }
                        resolve();
                        return;
                    }
                } catch (error) {}

                if (attempts >= maxAttempts) {
                    await window.electronAPI.sshKillProcess(pid);
                    if (processCheckIntervals.current[taskId]) {
                        clearInterval(processCheckIntervals.current[taskId]);
                        delete processCheckIntervals.current[taskId];
                    }
                    reject(new Error(t('fileTaskQueue.execTimeout')));
                }
            };

            checkProcess();
            processCheckIntervals.current[taskId] = setInterval(checkProcess, 2000);
        });
    }, [isCancelled]);

    // ================================================================
    // 删除文件
    // ================================================================
    const deleteFiles = useCallback(async (files, path, onProgress) => {
        if (!files || files.length === 0) {
            return { success: false, error: t('fileTaskQueue.noFilesDelete') };
        }

        return executeBackgroundTask({
            type: TASK_TYPE.DELETE,
            name: t('fileTaskQueue.deleteN', { count: files.length }),
            source: path,
            total: files.length,
        }, async (updateProgress, taskId) => {
            const results = [];
            const errors = [];
            const allCommands = [];

            for (let i = 0; i < files.length; i++) {
                if (isCancelled(taskId)) throw new Error('CANCELLED');

                const file = files[i];
                const fileName = typeof file === 'string' ? file : file.name;
                const isDir = typeof file === 'object' ? file.isDirectory : false;
                const targetPath = path === '/' ? `/${fileName}` : `${path}/${fileName}`;

                // 🔥 shellQuote 安全引用
                const cmd = isDir
                    ? `rm -rf ${shellQuote(targetPath)}`
                    : `rm -f ${shellQuote(targetPath)}`;
                allCommands.push(cmd);

                try {
                    await executeBackgroundCommand(cmd, taskId, undefined, true);
                    results.push({ file: fileName, success: true });
                } catch (error) {
                    if (error.message === 'CANCELLED') throw error;
                    const errorMsg = error.message || t('fileTaskQueue.deleteFailed');
                    errors.push({ file: fileName, error: errorMsg });
                    await updateHistory(taskId, { message: t('fileTaskQueue.deleteFileFailed', { name: fileName, error: errorMsg }) });
                }

                updateProgress(i + 1, files.length);
                if (onProgress) onProgress(i + 1, files.length);
            }

            if (allCommands.length > 0) {
                await updateHistory(taskId, { command: allCommands.join(CMD_SEPARATOR) });
            }

            if (errors.length > 0) {
                const errorSummary = errors.map(e => `${e.file}: ${e.error}`).join('; ');
                if (results.length > 0) {
                    return {
                        partial: true,
                        message: t('fileTaskQueue.partialSuccess', { ok: results.length, failed: errors.length, summary: errorSummary }),
                        results, errors,
                    };
                } else {
                    throw new Error(t('fileTaskQueue.allFailed', { summary: errorSummary }));
                }
            }

            return { message: t('fileTaskQueue.deletedN', { count: results.length }) };
        });
    }, [executeBackgroundTask, executeBackgroundCommand, isCancelled, updateHistory]);

    // ================================================================
    // 压缩文件
    // ================================================================
    const compressFiles = useCallback(async (files, sourcePath, archiveName, format, onProgress, conflictAction = 'overwrite') => {
        if (!files || files.length === 0) {
            return { success: false, error: t('fileTaskQueue.noFilesCompress') };
        }

        const fullPaths = files.map(f => f.path || (sourcePath === '/' ? `/${f.name}` : `${sourcePath}/${f.name}`));

        const commonParent = (() => {
            if (fullPaths.length === 0) return '/';
            if (fullPaths.length === 1) {
                const p = fullPaths[0];
                const lastSlash = p.lastIndexOf('/');
                return lastSlash > 0 ? p.substring(0, lastSlash) : '/';
            }
            const splitPaths = fullPaths.map(p => p.split('/').filter(Boolean));
            const minLen = Math.min(...splitPaths.map(p => p.length));
            const commonParts = [];
            for (let i = 0; i < minLen; i++) {
                const part = splitPaths[0][i];
                if (splitPaths.every(p => p[i] === part)) commonParts.push(part);
                else break;
            }
            return commonParts.length === 0 ? '/' : '/' + commonParts.join('/');
        })();

        const relPaths = fullPaths.map(p => {
            if (commonParent === '/') return p.startsWith('/') ? p.substring(1) : p;
            if (p.startsWith(commonParent + '/')) return p.substring(commonParent.length + 1);
            const lastSlash = p.lastIndexOf('/');
            return lastSlash > 0 ? p.substring(lastSlash + 1) : p;
        });

        // 🔥 shellQuote 安全引用
        const fileNames = relPaths.map(shellQuote).join(' ');

        const ext = format || 'tar.gz';
        const targetPath = `${sourcePath}/${archiveName}.${ext}`;

        // 🔥 shellQuote 安全引用
        const checkResult = await window.electronAPI.sshExec(
            `test -f ${shellQuote(targetPath)} && echo "exists" || echo "not exists"`
        );
        const targetExists = checkResult.success && checkResult.stdout.trim() === 'exists';

        if (targetExists) {
            if (conflictAction === 'skip' || conflictAction === 'cancel') {
                return { success: false, message: t('fileTaskQueue.skippedArchive', { name: archiveName, ext }) };
            }
            if (conflictAction === 'rename') {
                const now = new Date();
                const ts = `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}_${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}${String(now.getSeconds()).padStart(2,'0')}`;
                const newName = `${archiveName}_${ts}`;
                return compressFiles(files, sourcePath, newName, format, onProgress, 'overwrite');
            }
            // 🔥 shellQuote 安全引用
            await window.electronAPI.sshExec(`rm -f ${shellQuote(targetPath)}`);
        }

        for (const path of fullPaths) {
            // 🔥 shellQuote 安全引用
            const check = await window.electronAPI.sshExec(
                `test -e ${shellQuote(path)} && echo "exists" || echo "not exists"`
            );
            if (!check.success || check.stdout.trim() !== 'exists') {
                return { success: false, error: t('fileTaskQueue.fileMissing', { path }) };
            }
        }

        return executeBackgroundTask({
            type: TASK_TYPE.COMPRESS,
            name: t('fileTaskQueue.compressN', { count: files.length }),
            source: sourcePath,
            target: targetPath,
            total: 1,
        }, async (updateProgress, taskId) => {
            const hasDir = files.some(f => f.isDirectory);

            // 🔥 shellQuote 安全引用
            const targetQuoted = shellQuote(targetPath);
            const parentQuoted = shellQuote(commonParent);

            let cmd;
            if (ext === 'zip') {
                const recursiveFlag = hasDir ? '-r' : '';
                cmd = `cd ${parentQuoted} && zip ${recursiveFlag} -q ${targetQuoted} ${fileNames}`;
            } else if (ext === 'tar.gz' || ext === 'tgz') {
                cmd = `tar -czf ${targetQuoted} -C ${parentQuoted} ${fileNames}`;
            } else if (ext === 'tar.bz2') {
                cmd = `tar -cjf ${targetQuoted} -C ${parentQuoted} ${fileNames}`;
            } else if (ext === 'tar.xz') {
                cmd = `tar -cJf ${targetQuoted} -C ${parentQuoted} ${fileNames}`;
            } else if (ext === 'tar') {
                cmd = `tar -cf ${targetQuoted} -C ${parentQuoted} ${fileNames}`;
            } else if (ext === 'gz') {
                if (files.length !== 1) throw new Error(t('fileTaskQueue.gzipSingle'));
                const srcPath = fullPaths[0];
                cmd = `gzip -c ${shellQuote(srcPath)} > ${targetQuoted}`;
            } else {
                cmd = `tar -czf ${targetQuoted} -C ${parentQuoted} ${fileNames}`;
            }

            await executeBackgroundCommand(cmd, taskId);

            if (isCancelled(taskId)) {
                await window.electronAPI.sshExec(`rm -f ${targetQuoted} 2>/dev/null || true`);
                throw new Error('CANCELLED');
            }

            // 🔥 shellQuote 安全引用
            const verifyResult = await window.electronAPI.sshExec(
                `test -f ${targetQuoted} && stat -c%s ${targetQuoted} 2>/dev/null || echo "0"`
            );
            const size = parseInt(verifyResult.stdout.trim()) || 0;

            if (size === 0) throw new Error(t('fileTaskQueue.emptyArchive'));

            const sizeStr = size < 1024 ? `${size} B` :
                            size < 1048576 ? `${(size / 1024).toFixed(1)} KB` :
                            size < 1073741824 ? `${(size / 1048576).toFixed(1)} MB` :
                            `${(size / 1073741824).toFixed(2)} GB`;

            updateProgress(1, 1);
            if (onProgress) onProgress(1, 1);

            return {
                message: t('fileTaskQueue.compressedAs', { name: archiveName, ext, size: sizeStr }),
                size, targetPath,
            };
        });
    }, [executeBackgroundTask, executeBackgroundCommand, isCancelled]);

    // ================================================================
    // 解压文件
    // ================================================================
    const extractFiles = useCallback(async (file, sourcePath, targetPath, onProgress, conflictAction = 'overwrite') => {
        if (!file) return { success: false, error: t('fileTaskQueue.noFilesExtract') };

        return executeBackgroundTask({
            type: TASK_TYPE.EXTRACT,
            name: t('fileTaskQueue.extractN', { name: file.name }),
            source: `${sourcePath}/${file.name}`,
            target: targetPath,
            total: 1,
        }, async (updateProgress, taskId) => {
            const filePath = `${sourcePath}/${file.name}`;

            // 🔥 shellQuote 安全引用
            const filePathQuoted = shellQuote(filePath);
            const targetPathQuoted = shellQuote(targetPath);

            const checkResult = await window.electronAPI.sshExec(
                `test -e ${targetPathQuoted} && echo "exists" || echo "not exists"`
            );
            const targetExists = checkResult.success && checkResult.stdout.trim() === 'exists';

            let finalTargetPath = targetPath;
            if (targetExists) {
                if (conflictAction === 'skip') return { message: t('fileTaskQueue.skippedFile', { name: file.name }) };
                if (conflictAction === 'rename') {
                    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
                    finalTargetPath = `${targetPath}_${timestamp}`;
                }
            }

            const finalTargetQuoted = shellQuote(finalTargetPath);

            await window.electronAPI.sshExec(`mkdir -p ${finalTargetQuoted}`);

            const fullExt = file.name.split('.').slice(1).join('.');
            const ext = file.name.split('.').pop()?.toLowerCase() || '';
            let cmd;

            if (isCancelled(taskId)) throw new Error('CANCELLED');

            if (fullExt === 'tar.gz' || fullExt === 'tgz') cmd = `tar -xzf ${filePathQuoted} -C ${finalTargetQuoted}`;
            else if (fullExt === 'tar.bz2' || fullExt === 'tbz2') cmd = `tar -xjf ${filePathQuoted} -C ${finalTargetQuoted}`;
            else if (fullExt === 'tar.xz') cmd = `tar -xJf ${filePathQuoted} -C ${finalTargetQuoted}`;
            else if (fullExt === 'tar.zst') cmd = `tar --zstd -xf ${filePathQuoted} -C ${finalTargetQuoted}`;
            else if (ext === 'zip') cmd = `unzip -o ${filePathQuoted} -d ${finalTargetQuoted}`;
            else if (ext === 'tar') cmd = `tar -xf ${filePathQuoted} -C ${finalTargetQuoted}`;
            else if (ext === 'gz') {
                const baseName = file.name.replace(/\.gz$/, '');
                cmd = `gunzip -c ${filePathQuoted} > ${shellQuote(`${finalTargetPath}/${baseName}`)}`;
            }
            else if (ext === 'bz2') {
                const baseName = file.name.replace(/\.bz2$/, '');
                cmd = `bunzip2 -c ${filePathQuoted} > ${shellQuote(`${finalTargetPath}/${baseName}`)}`;
            }
            else if (ext === 'xz') {
                const baseName = file.name.replace(/\.xz$/, '');
                cmd = `xz -d -c ${filePathQuoted} > ${shellQuote(`${finalTargetPath}/${baseName}`)}`;
            }
            else if (ext === 'zst') {
                const baseName = file.name.replace(/\.zst$/, '');
                cmd = `zstd -d -c ${filePathQuoted} > ${shellQuote(`${finalTargetPath}/${baseName}`)}`;
            }
            else if (ext === '7z') cmd = `7z x ${filePathQuoted} -o${finalTargetQuoted} -y`;
            else if (ext === 'rar') cmd = `unrar x -y ${filePathQuoted} ${finalTargetQuoted}`;
            else throw new Error(t('fileTaskQueue.unsupportedFormat', { ext }));

            // 🔥 sourcePath 也用 shellQuote
            const fullCmd = `cd ${shellQuote(sourcePath)} && ${cmd}`;
            await executeBackgroundCommand(fullCmd, taskId);

            const verifyResult = await window.electronAPI.sshExec(
                `ls -la ${finalTargetQuoted} | wc -l`
            );
            const count = parseInt(verifyResult.stdout.trim()) || 0;

            updateProgress(1, 1);
            if (onProgress) onProgress(1, 1);

            return {
                message: t('fileTaskQueue.extractedTo', { name: file.name, path: finalTargetPath }),
                targetPath: finalTargetPath,
                itemCount: count,
            };
        });
    }, [executeBackgroundTask, executeBackgroundCommand, isCancelled]);

    // ================================================================
    // 🔥 修改权限（支持数字整体 / 精确位；支持 partial）
    // ================================================================
    const changePermissions = useCallback(async (
        filePaths,
        permNum,
        owner,
        group,
        recursive,
        onProgress,
        bits = [],
    ) => {
        if (!filePaths || filePaths.length === 0) {
            return { success: false, error: t('fileTaskQueue.noFilesChmod') };
        }

        const hasPermChange = permNum && permNum.length === 3 && permNum !== '';
        const hasBitsChange = Array.isArray(bits) && bits.length > 0;
        const hasOwnerChange = owner && owner.trim() !== '';
        const hasGroupChange = group && group.trim() !== '';

        if (!hasPermChange && !hasBitsChange && !hasOwnerChange && !hasGroupChange) {
            console.log('ℹ️ [changePermissions] 权限没有变化，跳过执行');
            return { success: true, message: t('fileTaskQueue.noPermChange'), skipped: true };
        }

        const commands = [];
        const commandLabels = [];

        // 🔥 关键修复：用 shellQuote 单引号安全引用
        //   即使文件名含换行、$、`、"、' 等特殊字符，也不会被 shell 误解析
        const quotedPaths = filePaths.map(shellQuote).join(' ');

        if (hasPermChange) {
            const recursiveFlag = recursive ? '-R ' : '';
            commands.push(`chmod ${recursiveFlag}${permNum} ${quotedPaths}`);
            commandLabels.push(t('fileTaskQueue.chmodTo', { perm: permNum }));
        }

        if (hasBitsChange) {
            for (const bit of bits) {
                const { flag, action } = bit;
                if (!flag || !action) continue;
                const operator = action === 'add' ? '+' : '-';
                const match = flag.match(/^([ugoa]+)([+=-])([rwx]+)$/);
                let chmodFlag = '';
                if (match) {
                    chmodFlag = `${match[1]}${operator}${match[3]}`;
                } else {
                    const parts = flag.split(/[+-]/);
                    if (parts.length === 2) {
                        chmodFlag = `${parts[0]}${operator}${parts[1]}`;
                    } else {
                        continue;
                    }
                }
                const recursiveFlag = recursive ? '-R ' : '';
                commands.push(`chmod ${recursiveFlag}${chmodFlag} ${quotedPaths}`);
                commandLabels.push(`chmod ${chmodFlag}`);
            }
        }

        if (hasOwnerChange) {
            const recursiveFlag = recursive ? '-R ' : '';
            commands.push(`chown ${recursiveFlag}${owner.trim()} ${quotedPaths}`);
            commandLabels.push(t('fileTaskQueue.chownTo', { owner: owner.trim() }));
        }

        if (hasGroupChange) {
            const recursiveFlag = recursive ? '-R ' : '';
            commands.push(`chgrp ${recursiveFlag}${group.trim()} ${quotedPaths}`);
            commandLabels.push(t('fileTaskQueue.chgrpTo', { group: group.trim() }));
        }

        const totalCommands = commands.length;
        const fileCount = filePaths.length;

        let operationName = t('fileTaskQueue.chmodN', { count: fileCount });
        if (totalCommands === 1) {
            operationName = t('fileTaskQueue.labelWithCount', { label: commandLabels[0], count: fileCount });
        } else {
            operationName = t('fileTaskQueue.labelWithCount', { label: commandLabels.join(t('fileTaskQueue.listSeparator')), count: fileCount });
        }

        return executeBackgroundTask({
            type: TASK_TYPE.CHANGE_PERMISSION,
            name: operationName,
            source: filePaths[0]?.substring(0, filePaths[0].lastIndexOf('/')) || '/',
            total: totalCommands,
        }, async (updateProgress, taskId) => {
            const results = [];
            const errors = [];
            const executedCommands = [];

            for (let i = 0; i < commands.length; i++) {
                if (isCancelled(taskId)) throw new Error('CANCELLED');

                const cmd = commands[i];
                const label = commandLabels[i] || t('fileTaskQueue.cmdN', { index: i + 1 });
                executedCommands.push(cmd);
                console.log(`🔒 执行权限命令 (${i + 1}/${totalCommands}): ${label} - ${cmd}`);

                await updateHistory(taskId, { appendCommand: cmd });

                try {
                    const result = await window.electronAPI.sshExec(cmd);
                    const exitCode = typeof result.code === 'number' ? result.code : 0;
                    const stderrText = (result.stderr || '').trim();

                    if (exitCode !== 0) {
                        throw new Error(stderrText || t('fileTaskQueue.cmdFailedExit', { code: exitCode }));
                    }
                    if (stderrText) {
                        throw new Error(stderrText);
                    }

                    results.push({ label, success: true, cmd });
                    console.log(`✅ 权限命令成功: ${label}`);
                } catch (error) {
                    if (error.message === 'CANCELLED') throw error;
                    const errorMsg = error.message || t('fileTaskQueue.actionFailed');
                    errors.push({ label, error: errorMsg, cmd });
                    console.error(`❌ 权限命令失败: ${label} - ${errorMsg}`);
                    await updateHistory(taskId, { message: t('fileTaskQueue.deleteFileFailed', { name: label, error: errorMsg }) });
                }

                updateProgress(i + 1, totalCommands);
                if (onProgress) onProgress(i + 1, totalCommands);
            }

            if (executedCommands.length > 0) {
                await updateHistory(taskId, { command: executedCommands.join(CMD_SEPARATOR) });
            }

            if (errors.length > 0) {
                const errorSummary = errors.map(e => `${e.label}: ${e.error}`).join('; ');

                if (results.length > 0) {
                    return {
                        partial: true,
                        message: t('fileTaskQueue.partialSuccess', { ok: results.length, failed: errors.length, summary: errorSummary }),
                        results, errors,
                    };
                } else {
                    throw new Error(t('fileTaskQueue.allFailed', { summary: errorSummary }));
                }
            }

            return {
                message: t('fileTaskQueue.chmodDone', { count: fileCount, ok: results.length }),
                results,
            };
        });
    }, [executeBackgroundTask, executeBackgroundCommand, isCancelled, updateHistory]);

    // ================================================================
    // 取消任务
    // ================================================================
    const cancelTask = useCallback(async (taskId) => {
        requestCancel(taskId);
        const task = taskStore.tasks.find(t => t.id === taskId);
        if (task && task.pid) {
            await window.electronAPI.sshKillProcess(task.pid);
        }
        if (processCheckIntervals.current[taskId]) {
            clearInterval(processCheckIntervals.current[taskId]);
            delete processCheckIntervals.current[taskId];
        }
        await cancelHistory(taskId, t('fileTaskQueue.canceled'));
    }, [taskStore, requestCancel, cancelHistory]);

    const cancelAllTasks = useCallback(async () => {
        const tasks = taskStore.tasks;
        for (const task of tasks) {
            if (task.status === TASK_STATUS.PENDING || task.status === TASK_STATUS.RUNNING) {
                await cancelTask(task.id);
            }
        }
    }, [taskStore, cancelTask]);

    return {
        deleteFiles,
        compressFiles,
        extractFiles,
        changePermissions,
        cancelAllTasks,
        cancelTask,
        executeBackgroundTask,
        executeBackgroundCommand,
    };
}