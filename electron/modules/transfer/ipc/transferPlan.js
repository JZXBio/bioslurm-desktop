// electron/modules/transfer/ipc/transferPlan.js
import { ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import {
    createTransferTask,
    updateTransferTask,
    createTransferFilesBatch,
    getTransferTask,
    getFilesByTask,
    getUnfinishedTasks,
    getUnfinishedTasksByServer,
    getAllTasksByServer,
    getAllTasks,
    deleteTransferTask,
    deleteFilesByTask,
    updateTransferFile,
    hideTasks,
    markRunningAsPaused,
} from '../../../services/database/index.js';
import {
    buildUploadPlan,
    buildDownloadPlan,
    ensureSftp,
} from '../services/TransferPlanner.js';
import {
    uploadFile,
    downloadFile,
} from '../services/RemoteTransferService.js';
import {
    getServerConnectId,
    getUserUuid,
} from '../../../services/ssh/SSHConnectionPool.js';

// ============================================================
// taskId -> 控制句柄
// ============================================================
const taskControls = new Map();

export function getTaskControl(taskId) {
    return taskControls.get(taskId);
}

export function ensureTaskControl(taskId) {
    if (!taskControls.has(taskId)) {
        taskControls.set(taskId, {
            cancelled: false,
            paused: false,
            currentRead: null,
            currentWrite: null,
            currentFileName: null,
            currentFileRelPath: null,
            cancelledFiles: new Set(),
        });
    }
    return taskControls.get(taskId);
}

export function cleanupTaskControl(taskId) {
    taskControls.delete(taskId);
}

// ============================================================
// 判断某个文件是否在取消集合里
// ============================================================
function isFileCancelled(ctl, f) {
    if (!ctl || !ctl.cancelledFiles) return false;
    return (
        ctl.cancelledFiles.has(f.name) ||
        (f.rel_path && ctl.cancelledFiles.has(f.rel_path))
    );
}

// ============================================================
// 远端递归建目录
// ============================================================
async function mkdirRemoteRecursive(remoteDir) {
    const sftp = await ensureSftp();
    const parts = remoteDir.split('/').filter(Boolean);
    let cur = remoteDir.startsWith('/') ? '/' : '';
    for (const p of parts) {
        cur = cur === '/' ? '/' + p : (cur ? cur + '/' + p : p);
        await new Promise((resolve) => {
            sftp.mkdir(cur, () => resolve());
        });
    }
}

// ============================================================
// 从 DB 记录组装 entries 结构（任务重新加载时用）
//
// 🔥 关键改动：
//   1. entry.name 用"净化后的顶层名"（f.name 中最顶层记录的那个）
//   2. 顶层判定用 rel_path 的段数，不再依赖 relPath === entry.name
// ============================================================
function buildEntriesFromFiles(files) {
    const map = new Map();

    // 🔥 先建 entryId → 顶层净化名 的映射
    //    顶层记录判定：rel_path 只有一段（没有 /）
    const entryIdToTopName = new Map();
    for (const f of files) {
        const entryId = f.entry_id || f.entryId || '';
        if (!entryId) continue;

        const relPath = f.rel_path || f.relPath || f.name;
        const relParts = String(relPath).split('/').filter(Boolean);

        if (relParts.length <= 1) {
            if (!entryIdToTopName.has(entryId)) {
                entryIdToTopName.set(entryId, f.name);
            }
        }
    }

    for (const f of files) {
        const entryId = f.entry_id || f.entryId || '';
        if (!entryId) continue;

        if (!map.has(entryId)) {
            map.set(entryId, {
                entry: {
                    id: entryId,
                    // 🔥 优先用顶层净化名，兜底用 f.name，再兜底 entry_name
                    name: entryIdToTopName.get(entryId) || f.name || f.entry_name || '',
                    isDirectory: !!(f.entry_is_dir ?? f.entryIsDir),
                    size: 0,
                    transferredSize: 0,
                    status: 'pending',
                    error: null,
                },
                children: [],
            });
        }
        const g = map.get(entryId);

        const relPath = f.rel_path || f.relPath || f.name;
        const relParts = String(relPath).split('/').filter(Boolean);
        const isDir = !!f.is_directory || !!f.isDirectory;

        // 🔥 顶层记录（entry 自身）
        if (relParts.length <= 1) {
            if (isDir) {
                g.entry.isDirectory = true;
                g._selfDirRecord = f;
            } else {
                g.entry.isDirectory = false;
                g.entry.size = f.size || 0;
                g.entry.transferredSize = f.transferred_size || f.transferredSize || 0;
                g.entry.status = f.status || 'pending';
                g.entry.error = f.error || null;
            }
            continue;
        }

        // 子文件 / 子目录
        g.children.push({
            id: f.id,
            name: f.name,
            relPath,
            isDirectory: isDir,
            size: f.size || 0,
            transferredSize: f.transferred_size || f.transferredSize || 0,
            status: f.status || 'pending',
            error: f.error || null,
            updatedAt: f.updated_at || null,
        });
    }

    // 空目录：children 为空时用自身的 dirRecord 状态
    for (const g of map.values()) {
        if (!g.entry.isDirectory) continue;

        if (g.children.length === 0 && g._selfDirRecord) {
            const rec = g._selfDirRecord;
            g.entry.size = rec.size || 0;
            g.entry.transferredSize =
                rec.transferred_size || rec.transferredSize || 0;
            g.entry.status = rec.status || 'success';
            g.entry.error = rec.error || null;
        }

        delete g._selfDirRecord;
    }

    return Array.from(map.values());
}

// ============================================================
// 从 plan 组装 entries 结构（新任务规划后立刻返回给前端）
//
// 🔥 关键改动：
//   1. entry.name 用 r.name（净化后的名字）
//   2. 顶层判定用 rel_path 的段数
// ============================================================
function buildEntriesFromPlan(plan) {
    const map = new Map();

    const allRecords = [...plan.dirs, ...plan.files];
    for (const r of allRecords) {
        const entryId = r.entryId;
        if (!entryId) continue;

        if (!map.has(entryId)) {
            map.set(entryId, {
                entry: {
                    id: entryId,
                    // 🔥 用净化后的名字（r.name），不再用 r.entryName
                    name: r.name || r.entryName || '',
                    isDirectory: !!r.entryIsDir,
                    size: 0,
                    transferredSize: 0,
                    status: 'pending',
                    error: null,
                },
                children: [],
            });
        }
        const g = map.get(entryId);

        const relPath = r.relPath || '';
        const relParts = relPath.split('/').filter(Boolean);

        // 🔥 顶层记录（entry 自身）
        if (relParts.length <= 1) {
            if (r.isDirectory) {
                g.entry.isDirectory = true;
            } else {
                g.entry.isDirectory = false;
                g.entry.size = r.size || 0;
            }
            continue;
        }

        // 子文件 / 子目录
        g.children.push({
            name: r.name,
            relPath: r.relPath,
            isDirectory: !!r.isDirectory,
            size: r.size || 0,
        });
    }

    return Array.from(map.values());
}

// ============================================================
// 注册 IPC
// ============================================================
export function registerTransferPlanIpc() {
    console.log('🔌 注册文件传输 Plan IPC...');

    // 规划上传
    ipcMain.handle('transfer:plan-upload', async (event, payload) => {
        const {
            taskId, localPaths, remoteDir,
            conflictAction = 'overwrite', verify = true,
        } = payload || {};

        try {
            if (!taskId) return { success: false, error: '缺少 taskId' };
            if (!localPaths || localPaths.length === 0) {
                return { success: false, error: '没有要上传的文件' };
            }
            if (!remoteDir) {
                return { success: false, error: '缺少远端目录' };
            }

            const plan = await buildUploadPlan({ taskId, localPaths, remoteDir });

            if (plan.totalFiles === 0 && plan.dirs.length === 0) {
                return { success: false, error: '扫描结果为空' };
            }

            const sourcePath = localPaths[0]
                ? path.dirname(localPaths[0])
                : '';

            await createTransferTask({
                id: taskId,
                direction: 'upload',
                sourcePath,
                targetPath: remoteDir,
                serverConnectId: getServerConnectId() || '',
                serverUserUuid: getUserUuid() || '',
                status: 'pending',
                totalFiles: plan.totalFiles,
                totalSize: plan.totalSize,
                transferredSize: 0,
                conflictAction,
                verifyHash: verify,
                startedAt: new Date().toISOString(),
            });

            const allRecords = [...plan.dirs, ...plan.files];
            await createTransferFilesBatch(allRecords);

            ensureTaskControl(taskId);

            return {
                success: true,
                taskId,
                totalFiles: plan.totalFiles,
                totalSize: plan.totalSize,
                entries: buildEntriesFromPlan(plan),
            };
        } catch (error) {
            console.error('❌ plan-upload 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 规划下载
    ipcMain.handle('transfer:plan-download', async (event, payload) => {
        const {
            taskId, remotePaths, localDir,
            conflictAction = 'overwrite', verify = true,
        } = payload || {};

        try {
            if (!taskId) return { success: false, error: '缺少 taskId' };
            if (!remotePaths || remotePaths.length === 0) {
                return { success: false, error: '没有要下载的文件' };
            }
            if (!localDir) {
                return { success: false, error: '缺少本地目录' };
            }

            const plan = await buildDownloadPlan({ taskId, remotePaths, localDir });

            if (plan.totalFiles === 0 && plan.dirs.length === 0) {
                return { success: false, error: '扫描结果为空' };
            }

            const remoteSourcePath = remotePaths[0]
                ? (remotePaths[0].lastIndexOf('/') > 0
                    ? remotePaths[0].substring(0, remotePaths[0].lastIndexOf('/'))
                    : '/')
                : '';

            await createTransferTask({
                id: taskId,
                direction: 'download',
                sourcePath: remoteSourcePath,
                targetPath: localDir,
                serverConnectId: getServerConnectId() || '',
                serverUserUuid: getUserUuid() || '',
                status: 'pending',
                totalFiles: plan.totalFiles,
                totalSize: plan.totalSize,
                transferredSize: 0,
                conflictAction,
                verifyHash: verify,
                startedAt: new Date().toISOString(),
            });

            const allRecords = [...plan.dirs, ...plan.files];
            await createTransferFilesBatch(allRecords);

            ensureTaskControl(taskId);

            return {
                success: true,
                taskId,
                totalFiles: plan.totalFiles,
                totalSize: plan.totalSize,
                entries: buildEntriesFromPlan(plan),
            };
        } catch (error) {
            console.error('❌ plan-download 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 执行任务
    ipcMain.handle('transfer:execute', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        const task = await getTransferTask(taskId);
        if (!task) return { success: false, error: '任务不存在' };

        const ctl = ensureTaskControl(taskId);

        runTask(event, task, ctl).catch((err) => {
            console.error(`❌ 任务 ${taskId} 执行异常:`, err);
        });

        return { success: true, taskId };
    });

    // 查询全部任务
    ipcMain.handle('transfer:get-all-tasks', async () => {
        try {
            await markRunningAsPaused();

            const serverConnectId = getServerConnectId();
            let tasks;
            if (serverConnectId) {
                tasks = await getAllTasksByServer(serverConnectId);
            } else {
                tasks = await getAllTasks();
            }

            const result = [];
            for (const t of tasks) {
                const files = await getFilesByTask(t.id);
                const entries = buildEntriesFromFiles(files);

                result.push({
                    id: t.id,
                    direction: t.direction,
                    sourcePath: t.source_path,
                    targetPath: t.target_path,
                    status: t.status,
                    totalFiles: t.total_files,
                    totalSize: t.total_size,
                    transferredSize: t.transferred_size,
                    createdAt: t.created_at,
                    updatedAt: t.updated_at,
                    completedAt: t.completed_at,
                    entries,
                });
            }

            result.sort((a, b) => {
                const ta = new Date(a.updatedAt || a.createdAt).getTime();
                const tb = new Date(b.updatedAt || b.createdAt).getTime();
                return tb - ta;
            });

            return { success: true, tasks: result };
        } catch (error) {
            console.error('❌ get-all-tasks 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 软删除
    ipcMain.handle('transfer:hide-tasks', async (event, payload) => {
        const { taskIds } = payload || {};
        if (!taskIds || taskIds.length === 0) return { success: true };
        try {
            await hideTasks(taskIds);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 获取单个任务详情
    ipcMain.handle('transfer:get-task-detail', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        try {
            const task = await getTransferTask(taskId);
            if (!task) return { success: false, error: '任务不存在' };

            const files = await getFilesByTask(taskId);
            const entries = buildEntriesFromFiles(files);

            return {
                success: true,
                task: {
                    id: task.id,
                    direction: task.direction,
                    sourcePath: task.source_path,
                    targetPath: task.target_path,
                    status: task.status,
                    totalFiles: task.total_files,
                    totalSize: task.total_size,
                    transferredSize: task.transferred_size,
                    entries,
                },
            };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 恢复任务
    ipcMain.handle('transfer:resume', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        const task = await getTransferTask(taskId);
        if (!task) return { success: false, error: '任务不存在' };

        const ctl = ensureTaskControl(taskId);
        ctl.cancelled = false;
        ctl.paused = false;
        ctl.cancelledFiles.clear();

        runTask(event, task, ctl).catch((err) => {
            console.error(`❌ 恢复任务 ${taskId} 异常:`, err);
        });

        return { success: true, taskId };
    });

    // 放弃任务（彻底删除，含 DB 记录）
    ipcMain.handle('transfer:discard', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        try {
            const task = await getTransferTask(taskId);
            if (task) {
                const files = await getFilesByTask(taskId);

                if (task.direction === 'upload') {
                    let sftp = null;
                    try {
                        sftp = await ensureSftp();
                    } catch (e) {
                        console.warn('⚠️ [transfer:discard] ensureSftp 失败:', e.message);
                    }

                    for (const f of files) {
                        if (f.is_directory) continue;
                        if (f.status === 'success') continue;
                        if (sftp && f.part_path) {
                            await new Promise((r) => sftp.unlink(f.part_path, () => r()));
                        }
                    }
                } else {
                    for (const f of files) {
                        if (f.is_directory) continue;
                        if (f.status === 'success') continue;
                        try {
                            if (f.part_path && fs.existsSync(f.part_path)) {
                                fs.unlinkSync(f.part_path);
                            }
                        } catch (e) {}
                    }
                }
            }

            await deleteFilesByTask(taskId);
            await deleteTransferTask(taskId);
            cleanupTaskControl(taskId);

            return { success: true };
        } catch (error) {
            console.error('❌ discard 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // 重试整个任务：源文件可能已变化，按覆盖方式重新传输全部文件
    ipcMain.handle('transfer:retry', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        const task = await getTransferTask(taskId);
        if (!task) return { success: false, error: '任务不存在' };

        const ctl = ensureTaskControl(taskId);
        ctl.cancelled = false;
        ctl.paused = false;
        ctl.cancelledFiles.clear();

        const files = await getFilesByTask(taskId);
        if (files.length === 0) {
            return { success: false, error: '没有可重新传输的文件' };
        }

        for (const f of files) {
            await updateTransferFile(f.id, {
                status: 'pending',
                error: '',
                transferred_size: 0,
            });
        }

        // 重新传输必须覆盖目标，不能沿用上次的 skip 策略
        task.conflict_action = 'overwrite';
        await updateTransferTask(taskId, { conflict_action: 'overwrite' });

        runTask(event, task, ctl).catch((err) => {
            console.error(`❌ 重新传输任务 ${taskId} 异常:`, err);
        });

        return { success: true, taskId, retryCount: files.length };
    });

    // 暂停任务
    ipcMain.handle('transfer:pause', async (event, payload) => {
        const { taskId } = payload || {};
        if (!taskId) return { success: false, error: '缺少 taskId' };

        const ctl = taskControls.get(taskId);
        if (ctl) {
            ctl.paused = true;
            try { ctl.currentRead?.destroy(); } catch (e) {}
            try { ctl.currentWrite?.destroy(); } catch (e) {}
            ctl.currentRead = null;
            ctl.currentWrite = null;
        }

        await updateTransferTask(taskId, { status: 'paused' });
        return { success: true };
    });

    console.log('✅ 文件传输 Plan IPC 注册完成');
}

// ============================================================
// 执行任务主循环
// ============================================================
async function runTask(event, task, ctl) {
    const taskId = task.id;
    const { sender } = event;

    await updateTransferTask(taskId, { status: 'running', error: '' });

    const files = await getFilesByTask(taskId);

    const dirs = files
        .filter((f) => f.is_directory)
        .sort((a, b) => a.rel_path.split('/').length - b.rel_path.split('/').length);
    const fileList = files.filter((f) => !f.is_directory);

    // 建目录
    for (const d of dirs) {
        if (ctl.cancelled || ctl.paused) break;

        if (d.status === 'success') continue;
        if (d.status === 'cancelled') continue;

        try {
            if (task.direction === 'upload') {
                await mkdirRemoteRecursive(d.target_path);
            } else {
                if (!fs.existsSync(d.target_path)) {
                    fs.mkdirSync(d.target_path, { recursive: true });
                }
            }
            await updateTransferFile(d.id, { status: 'success' });
            sender.send('transfer:file-status', {
                taskId,
                fileName: d.name,
                relPath: d.rel_path,
                entryId: d.entry_id,
                status: 'success',
                isDirectory: true,
            });
        } catch (e) {
            console.warn(`⚠️ 建目录失败: ${d.target_path} - ${e.message}`);
            await updateTransferFile(d.id, {
                status: 'failed',
                error: e.message,
            });
            sender.send('transfer:file-status', {
                taskId,
                fileName: d.name,
                relPath: d.rel_path,
                entryId: d.entry_id,
                status: 'failed',
                error: e.message,
                isDirectory: true,
            });
        }
    }

    const totalBytes = task.total_size || fileList.reduce((s, f) => s + (f.size || 0), 0);

    let doneBytes = 0;
    let doneFiles = 0;
    let failFiles = 0;
    let skipFiles = 0;

    for (const f of fileList) {
        if (f.status === 'success') {
            doneBytes += f.size || 0;
            doneFiles++;
            skipFiles++;
        }
    }

    for (let i = 0; i < fileList.length; i++) {
        const f = fileList[i];

        if (ctl.cancelled || ctl.paused) break;

        if (f.status === 'success') continue;
        if (f.status === 'cancelled') continue;

        if (isFileCancelled(ctl, f)) {
            await updateTransferFile(f.id, { status: 'cancelled' });
            sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: 'cancelled',
            });
            ctl.cancelledFiles.delete(f.name);
            if (f.rel_path) ctl.cancelledFiles.delete(f.rel_path);
            continue;
        }

        ctl.currentFileName = f.name;
        ctl.currentFileRelPath = f.rel_path;

        await updateTransferFile(f.id, { status: 'running' });

        sender.send('transfer:file-status', {
            taskId,
            fileName: f.name,
            relPath: f.rel_path,
            entryId: f.entry_id,
            status: 'running',
        });

        let lastDbWrite = 0;
        const onProgress = (transferred, fileTotal) => {
            const overall = doneBytes + transferred;
            sender.send('transfer:progress', {
                taskId,
                currentFile: f.name,
                currentFileRelPath: f.rel_path,
                currentEntryId: f.entry_id,
                transferredBytes: overall,
                totalBytes,
                fileTransferred: transferred,
                fileTotal,
            });

            const now = Date.now();
            if (now - lastDbWrite > 1000) {
                lastDbWrite = now;
                updateTransferFile(f.id, { transferred_size: transferred }).catch(() => {});
                updateTransferTask(taskId, { transferred_size: overall }).catch(() => {});
            }
        };

        const options = {
            resume: true,
            verify: !!task.verify_hash,
            conflictAction: task.conflict_action || 'overwrite',
            taskId,
            fileRecordId: f.id,
        };

        let result = null;
        let lastError = null;
        let wasCancelled = false;
        const MAX_RETRY = 2;

        for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
            if (ctl.cancelled || ctl.paused) break;
            if (isFileCancelled(ctl, f)) {
                wasCancelled = true;
                break;
            }

            try {
                if (task.direction === 'upload') {
                    result = await uploadFile(f.source_path, f.target_path, onProgress, ctl, options);
                } else {
                    result = await downloadFile(f.source_path, f.target_path, onProgress, ctl, options);
                }
                lastError = null;
                break;
            } catch (err) {
                if (err.message === 'CANCELLED' || err.message === 'PAUSED') {
                    lastError = err;
                    break;
                }
                lastError = err;
                await updateTransferFile(f.id, { retry_count: attempt + 1, error: err.message });
                console.warn(`文件 ${f.name} 第 ${attempt + 1} 次失败: ${err.message}`);
                await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
            }
        }

        if (wasCancelled || isFileCancelled(ctl, f)) {
            await updateTransferFile(f.id, { status: 'cancelled' });
            sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: 'cancelled',
            });
            ctl.cancelledFiles.delete(f.name);
            if (f.rel_path) ctl.cancelledFiles.delete(f.rel_path);
            continue;
        }

        if (ctl.cancelled || ctl.paused) {
            const newStatus = ctl.paused ? 'pending' : 'cancelled';

            await updateTransferFile(f.id, { status: newStatus });
            sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: newStatus,
            });

            for (let j = i + 1; j < fileList.length; j++) {
                const rf = fileList[j];
                if (rf.status === 'success') continue;
                if (rf.status === 'cancelled') continue;
                await updateTransferFile(rf.id, { status: newStatus });
                sender.send('transfer:file-status', {
                    taskId,
                    fileName: rf.name,
                    relPath: rf.rel_path,
                    entryId: rf.entry_id,
                    status: newStatus,
                });
            }

            break;
        }

        if (lastError) {
            failFiles++;
            await updateTransferFile(f.id, {
                status: 'failed',
                error: lastError.message,
            });
            sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: 'failed',
                error: lastError.message,
            });
        } else {
            doneFiles++;
            doneBytes += f.size || 0;
            await updateTransferFile(f.id, {
                status: 'success',
                transferred_size: f.size || 0,
                hash_verified: options.verify ? 1 : 0,
                source_hash: result?.sourceHash || '',
            });

            sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: 'success',
            });
        }

        await updateTransferTask(taskId, {
            transferred_size: doneBytes,
            status: 'running',
        });
    }

    ctl.currentFileName = null;
    ctl.currentFileRelPath = null;

    if (ctl.cancelled) {
        await updateTransferTask(taskId, { status: 'cancelled' });
        sender.send('transfer:task-complete', { taskId, status: 'cancelled' });
    } else if (ctl.paused) {
        await updateTransferTask(taskId, { status: 'paused' });
        sender.send('transfer:task-complete', { taskId, status: 'paused' });
    } else if (failFiles > 0 && doneFiles > 0) {
        await updateTransferTask(taskId, {
            status: 'partial',
            completed_at: new Date().toISOString(),
        });
        sender.send('transfer:task-complete', { taskId, status: 'partial', doneFiles, failFiles });
    } else if (failFiles > 0) {
        await updateTransferTask(taskId, {
            status: 'failed',
            completed_at: new Date().toISOString(),
        });
        sender.send('transfer:task-complete', { taskId, status: 'failed', failFiles });
    } else {
        await updateTransferTask(taskId, {
            status: 'success',
            completed_at: new Date().toISOString(),
        });
        sender.send('transfer:task-complete', { taskId, status: 'success', doneFiles, skipFiles });
    }

    cleanupTaskControl(taskId);
}