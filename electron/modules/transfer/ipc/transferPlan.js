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
    createSftpGate,
    mkdirRemoteRecursiveViaExec,
    removeRemoteFilesViaExec,
} from '../services/remotePlannerExec.js';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';
import {
    getServerConnectId,
    getUserUuid,
    openSftpChannel,
} from '../../../services/ssh/SSHConnectionPool.js';

// SFTP 优先；一次建链失败后在冷却期内直接用 EXEC，避免每个目录/文件都等 SFTP 超时
const sftpGate = createSftpGate({
    ensureSftp,
    failureCooldownMs: 30 * 1000,
    log: console,
});

// ============================================================
// taskId -> 控制句柄
// ============================================================
const taskControls = new Map();

const TASK_FILE_CONCURRENCY = 3;
const GLOBAL_FILE_CONCURRENCY = 5;

class FileTransferSemaphore {
    constructor(limit) {
        this.limit = limit;
        this.active = 0;
        this.queue = [];
    }

    acquire() {
        return new Promise((resolve) => {
            if (this.active < this.limit) {
                this.active++;
                resolve();
                return;
            }
            this.queue.push(resolve);
        });
    }

    release() {
        if (this.queue.length > 0) {
            const next = this.queue.shift();
            next();
            return;
        }
        this.active = Math.max(0, this.active - 1);
    }
}

const globalFileSemaphore = new FileTransferSemaphore(GLOBAL_FILE_CONCURRENCY);

export function getTaskControl(taskId) {
    return taskControls.get(taskId);
}

export function ensureTaskControl(taskId) {
    if (!taskControls.has(taskId)) {
        taskControls.set(taskId, {
            cancelled: false,
            paused: false,
            running: false,
            currentRead: null,
            currentWrite: null,
            currentFileName: null,
            currentFileRelPath: null,
            cancelledFiles: new Set(),
            pausedFiles: new Set(),
            activeStreams: new Map(),
            extraFiles: [],
            wakeWorkers: null,
            enqueueFile: null,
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

function isFilePaused(ctl, f) {
    if (!ctl || !ctl.pausedFiles) return false;
    return (
        ctl.pausedFiles.has(f.name) ||
        (f.rel_path && ctl.pausedFiles.has(f.rel_path))
    );
}

function clearFileMarker(ctl, set, f) {
    if (!ctl || !set) return;
    set.delete(f.name);
    if (f.rel_path) set.delete(f.rel_path);
}

export function destroyActiveStreams(ctl, matcher = null) {    if (!ctl?.activeStreams) return;
    for (const [fileCtl, streams] of ctl.activeStreams.entries()) {
        if (matcher && !matcher(fileCtl)) continue;
        try { streams.read?.destroy(); } catch (e) {}
        try { streams.write?.destroy(); } catch (e) {}
        ctl.activeStreams.delete(fileCtl);
    }
}

// ============================================================
// 远端递归建目录
// ============================================================
async function mkdirRemoteRecursive(remoteDir) {
    const sftp = await sftpGate.getSftp();
    if (sftp) {
        try {
            const parts = remoteDir.split('/').filter(Boolean);
            let cur = remoteDir.startsWith('/') ? '/' : '';
            for (const p of parts) {
                cur = cur === '/' ? '/' + p : (cur ? cur + '/' + p : p);
                await new Promise((resolve) => {
                    sftp.mkdir(cur, () => resolve());
                });
            }
            // SFTP mkdir 错误会被吞掉（多为“已存在”），用 stat 确认目录确实可用；
            // 不存在/通道异常则回退 EXEC mkdir -p
            const ok = await new Promise((resolve) => sftp.stat(remoteDir, (err) => resolve(!err)));
            if (ok) return;
            console.warn(`⚠️ [transfer] SFTP 建目录未成功，回退 EXEC: ${remoteDir}`);
            sftpGate.markUnavailable(new Error('SFTP mkdir/stat 失败'));
        } catch (e) {
            console.warn(`⚠️ [transfer] SFTP 建目录异常，回退 EXEC: ${remoteDir} - ${e.message}`);
            sftpGate.markUnavailable(e);
        }
    }
    await mkdirRemoteRecursiveViaExec(remoteDir, { executeCommand });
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

            const plan = await buildUploadPlan({ taskId, localPaths, remoteDir, conflictAction });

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

            const plan = await buildDownloadPlan({ taskId, remotePaths, localDir, conflictAction });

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
        ctl.pausedFiles.clear();
        ctl.extraFiles = [];

        const files = await getFilesByTask(taskId);
        for (const f of files) {
            if (f.status !== 'paused') continue;
            await updateTransferFile(f.id, { status: 'pending' });
            if (ctl.running && ctl.enqueueFile) ctl.enqueueFile(f);
            event.sender.send('transfer:file-status', {
                taskId,
                fileName: f.name,
                relPath: f.rel_path,
                entryId: f.entry_id,
                status: 'pending',
            });
        }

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
                    const sftp = await sftpGate.getSftp();
                    const pendingParts = [];
                    for (const f of files) {
                        if (f.is_directory) continue;
                        if (f.status === 'success') continue;
                        if (!f.part_path) continue;
                        if (sftp) {
                            await new Promise((r) => {
                                sftp.unlink(f.part_path, (err) => {
                                    // 文件不存在无需回退；其余失败交给 EXEC 清理
                                    if (err && err.code !== 2 && !/no such file/i.test(String(err.message || ''))) {
                                        pendingParts.push(f.part_path);
                                    }
                                    r();
                                });
                            });
                        } else {
                            pendingParts.push(f.part_path);
                        }
                    }
                    if (pendingParts.length > 0) {
                        try {
                            await removeRemoteFilesViaExec(pendingParts, { executeCommand });
                            console.log(`🗑️ [transfer:discard] 已通过 EXEC 清理 ${pendingParts.length} 个远端 .part`);
                        } catch (e) {
                            console.warn('⚠️ [transfer:discard] EXEC 清理远端 .part 失败:', e.message);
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
        ctl.pausedFiles.clear();
        ctl.extraFiles = [];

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
            destroyActiveStreams(ctl);
        }

        await updateTransferTask(taskId, { status: 'paused' });
        return { success: true };
    });

    // 暂停单个文件
    ipcMain.handle('transfer:pause-file', async (event, payload) => {
        const { taskId, fileName, relPath } = payload || {};
        if (!taskId || !fileName) return { success: false, error: '缺少参数' };

        const ctl = ensureTaskControl(taskId);
        ctl.pausedFiles.add(fileName);
        if (relPath) ctl.pausedFiles.add(relPath);

        for (const fileCtl of ctl.activeStreams.keys()) {
            if (fileCtl.fileName === fileName || (relPath && fileCtl.relPath === relPath)) {
                fileCtl.filePaused = true;
                destroyActiveStreams(ctl, (candidate) => candidate === fileCtl);
                break;
            }
        }

        const files = await getFilesByTask(taskId);
        const target = files.find((f) => (relPath ? f.rel_path === relPath : f.name === fileName));
        if (target) {
            await updateTransferFile(target.id, { status: 'paused' });
            event.sender.send('transfer:file-status', {
                taskId,
                fileName: target.name,
                relPath: target.rel_path,
                entryId: target.entry_id,
                status: 'paused',
            });
        }

        return { success: true };
    });

    // 恢复单个文件
    ipcMain.handle('transfer:resume-file', async (event, payload) => {
        const { taskId, fileName, relPath } = payload || {};
        if (!taskId || !fileName) return { success: false, error: '缺少参数' };

        const task = await getTransferTask(taskId);
        if (!task) return { success: false, error: '任务不存在' };

        const ctl = ensureTaskControl(taskId);
        ctl.pausedFiles.delete(fileName);
        if (relPath) ctl.pausedFiles.delete(relPath);
        ctl.cancelledFiles.delete(fileName);
        if (relPath) ctl.cancelledFiles.delete(relPath);
        ctl.paused = false;

        const files = await getFilesByTask(taskId);
        const target = files.find((f) => (relPath ? f.rel_path === relPath : f.name === fileName));
        if (!target) return { success: false, error: '文件不存在' };

        await updateTransferFile(target.id, { status: 'pending' });
        event.sender.send('transfer:file-status', {
            taskId,
            fileName: target.name,
            relPath: target.rel_path,
            entryId: target.entry_id,
            status: 'pending',
        });

        if (ctl.running && ctl.enqueueFile) {
            ctl.enqueueFile(target);
        } else if (ctl.running) {
            ctl.extraFiles?.push(target);
        } else {
            runTask(event, task, ctl).catch((err) => {
                console.error(`❌ 恢复文件 ${fileName} 异常:`, err);
            });
        }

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

    if (ctl.running) return;
    ctl.running = true;

    const sendFileStatus = async (f, status, extra = {}) => {
        await updateTransferFile(f.id, { status, ...extra });
        sender.send('transfer:file-status', {
            taskId,
            fileName: f.name,
            relPath: f.rel_path,
            entryId: f.entry_id,
            status,
            isDirectory: !!f.is_directory,
            size: f.size || 0,
            ...(extra.error ? { error: extra.error } : {}),
        });
    };

    try {
        await updateTransferTask(taskId, { status: 'running', error: '' });

        const files = await getFilesByTask(taskId);

        // 目录阶段严格串行，全部目录完成后才允许开始文件传输
        const dirs = files
            .filter((f) => f.is_directory)
            .sort((a, b) => a.rel_path.split('/').length - b.rel_path.split('/').length);
        const fileList = files.filter((f) => !f.is_directory);

        for (const d of dirs) {
            if (ctl.cancelled || ctl.paused) break;
            if (d.status === 'success') continue;
            if (d.status === 'cancelled') continue;

            try {
                if (task.direction === 'upload') {
                    await mkdirRemoteRecursive(d.target_path);
                } else if (!fs.existsSync(d.target_path)) {
                    fs.mkdirSync(d.target_path, { recursive: true });
                }
                await sendFileStatus(d, 'success');
            } catch (e) {
                console.warn(`⚠️ 建目录失败: ${d.target_path} - ${e.message}`);
                await sendFileStatus(d, 'failed', { error: e.message });
            }
        }

        if (ctl.cancelled || ctl.paused) {
            const finalFiles = await getFilesByTask(taskId);
            await finishTask(event, task, ctl, finalFiles);
            ctl.running = false;
            if (ctl.cancelled) cleanupTaskControl(taskId);
            return;
        }

        const totalBytes = task.total_size || fileList.reduce((s, f) => s + (f.size || 0), 0);
        const progressByFile = new Map();
        let completedBytes = 0;
        let doneFiles = 0;

        for (const f of fileList) {
            if (f.status === 'success') {
                completedBytes += f.size || 0;
                doneFiles++;
            } else if ((f.transferred_size || 0) > 0) {
                progressByFile.set(f.id, f.transferred_size);
            }
        }

        const getOverallBytes = () => {
            let active = 0;
            for (const bytes of progressByFile.values()) active += bytes;
            return completedBytes + active;
        };

        // 文件级控制：每个文件独立暂停/取消，多个文件共享一个任务级暂停
        const pendingFiles = [];
        for (const f of fileList) {
            if (f.status === 'success' || f.status === 'cancelled') continue;
            if (isFilePaused(ctl, f)) {
                await sendFileStatus(f, 'paused');
                continue;
            }
            pendingFiles.push(f);
        }

        let cursor = 0;
        let activeCount = 0;
        const waiters = [];
        const processedIds = new Set();
        const extraFiles = ctl.extraFiles || (ctl.extraFiles = []);

        const wakeWorkers = () => {
            while (waiters.length > 0) waiters.shift()();
        };
        ctl.wakeWorkers = wakeWorkers;
        ctl.enqueueFile = (f) => {
            processedIds.delete(f.id);
            extraFiles.push(f);
            wakeWorkers();
        };

        const takeNextFile = () => {
            while (extraFiles.length > 0) {
                const f = extraFiles.shift();
                if (f && !processedIds.has(f.id)) return f;
            }
            while (cursor < pendingFiles.length) {
                const f = pendingFiles[cursor++];
                if (processedIds.has(f.id)) continue;
                if (f.status === 'success' || f.status === 'cancelled') continue;
                return f;
            }
            return null;
        };

        const processFile = async (f) => {
            processedIds.add(f.id);
            const fileCtl = {
                fileName: f.name,
                relPath: f.rel_path,
                filePaused: false,
                currentRead: null,
                currentWrite: null,
                get cancelled() {
                    return ctl.cancelled || isFileCancelled(ctl, f);
                },
                get paused() {
                    return ctl.paused || isFilePaused(ctl, f);
                },
                registerStreams(readStream, writeStream) {
                    fileCtl.currentRead = readStream;
                    fileCtl.currentWrite = writeStream;
                    ctl.activeStreams.set(fileCtl, { read: readStream, write: writeStream });
                },
                clearStreams() {
                    ctl.activeStreams.delete(fileCtl);
                    fileCtl.currentRead = null;
                    fileCtl.currentWrite = null;
                },
            };

            if (ctl.cancelled || isFileCancelled(ctl, f)) {
                clearFileMarker(ctl, ctl.cancelledFiles, f);
                await sendFileStatus(f, 'cancelled');
                return;
            }
            if (ctl.paused) {
                await sendFileStatus(f, 'pending');
                return;
            }
            if (isFilePaused(ctl, f)) {
                await sendFileStatus(f, 'paused');
                return;
            }

            await sendFileStatus(f, 'running');

            let fileSftp = null;
            try {
                fileSftp = await openSftpChannel();
            } catch (e) {
                console.warn(`⚠️ 打开独立 SFTP 通道失败，回退共享通道: ${e.message}`);
            }

            let lastDbWrite = 0;
            const onProgress = (transferred, fileTotal) => {
                progressByFile.set(f.id, transferred);
                sender.send('transfer:progress', {
                    taskId,
                    currentFile: f.name,
                    currentFileRelPath: f.rel_path,
                    currentEntryId: f.entry_id,
                    transferredBytes: getOverallBytes(),
                    totalBytes,
                    fileTransferred: transferred,
                    fileTotal,
                });

                const now = Date.now();
                if (now - lastDbWrite > 1000) {
                    lastDbWrite = now;
                    updateTransferFile(f.id, { transferred_size: transferred }).catch(() => {});
                    updateTransferTask(taskId, {
                        transferred_size: getOverallBytes(),
                    }).catch(() => {});
                }
            };

            const options = {
                resume: true,
                verify: !!task.verify_hash,
                conflictAction: task.conflict_action || 'overwrite',
                taskId,
                fileRecordId: f.id,
                ...(fileSftp ? { sftp: fileSftp } : {}),
            };

            let result = null;
            let lastError = null;
            let filePauseHit = false;
            let taskPauseHit = false;
            const MAX_RETRY = 2;

            for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
                if (ctl.cancelled) break;
                if (ctl.paused) { taskPauseHit = true; break; }
                if (isFileCancelled(ctl, f)) break;
                if (isFilePaused(ctl, f)) { filePauseHit = true; break; }

                try {
                    if (task.direction === 'upload') {
                        result = await uploadFile(f.source_path, f.target_path, onProgress, fileCtl, options);
                    } else {
                        result = await downloadFile(f.source_path, f.target_path, onProgress, fileCtl, options);
                    }
                    lastError = null;
                    break;
                } catch (err) {
                    if (err.message === 'CANCELLED') {
                        lastError = err;
                        break;
                    }
                    if (err.message === 'FILE_PAUSED') {
                        filePauseHit = true;
                        lastError = err;
                        break;
                    }
                    if (err.message === 'PAUSED') {
                        if (isFilePaused(ctl, f)) {
                            filePauseHit = true;
                        } else {
                            taskPauseHit = true;
                        }
                        lastError = err;
                        break;
                    }
                    lastError = err;
                    await updateTransferFile(f.id, { retry_count: attempt + 1, error: err.message });
                    console.warn(`文件 ${f.name} 第 ${attempt + 1} 次失败: ${err.message}`);
                    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
                }
            }

            try { fileSftp?.end(); } catch (e) {}
            fileSftp = null;

            if (ctl.cancelled || isFileCancelled(ctl, f)) {
                clearFileMarker(ctl, ctl.cancelledFiles, f);
                progressByFile.delete(f.id);
                await sendFileStatus(f, 'cancelled');
                return;
            }

            if (filePauseHit || isFilePaused(ctl, f)) {
                await updateTransferTask(taskId, { transferred_size: getOverallBytes() });
                await sendFileStatus(f, 'paused');
                return;
            }

            if (taskPauseHit || ctl.paused) {
                await updateTransferTask(taskId, { transferred_size: getOverallBytes() });
                await sendFileStatus(f, 'pending');
                return;
            }

            if (lastError) {
                progressByFile.delete(f.id);
                await sendFileStatus(f, 'failed', { error: lastError.message });
                return;
            }

            progressByFile.delete(f.id);
            completedBytes += f.size || 0;
            doneFiles++;
            await sendFileStatus(f, 'success', {
                transferred_size: f.size || 0,
                hash_verified: options.verify ? 1 : 0,
                source_hash: result?.sourceHash || '',
            });
            clearFileMarker(ctl, ctl.pausedFiles, f);
            await updateTransferTask(taskId, { transferred_size: completedBytes });
        };

        const worker = async () => {
            while (true) {
                if (ctl.cancelled || ctl.paused) return;
                const f = takeNextFile();
                if (!f) {
                    if (activeCount === 0) return;
                    await new Promise((resolve) => waiters.push(resolve));
                    continue;
                }
                if (ctl.cancelled || ctl.paused) return;
                if (f.status === 'success' || f.status === 'cancelled') continue;
                if (isFileCancelled(ctl, f)) {
                    clearFileMarker(ctl, ctl.cancelledFiles, f);
                    await sendFileStatus(f, 'cancelled');
                    continue;
                }
                if (isFilePaused(ctl, f)) {
                    await sendFileStatus(f, 'paused');
                    continue;
                }

                activeCount++;
                await globalFileSemaphore.acquire();
                try {
                    if (ctl.cancelled || ctl.paused) continue;
                    if (isFilePaused(ctl, f)) {
                        await sendFileStatus(f, 'paused');
                        continue;
                    }
                    await processFile(f);
                } finally {
                    globalFileSemaphore.release();
                    activeCount--;
                    wakeWorkers();
                }
            }
        };

        const workerCount = TASK_FILE_CONCURRENCY;
        await Promise.all(Array.from({ length: workerCount }, () => worker()));

        ctl.wakeWorkers = null;
        ctl.enqueueFile = null;
        const finalFiles = await getFilesByTask(taskId);
        await finishTask(event, task, ctl, finalFiles);

        // 极端时序：任务收尾瞬间恢复了一个文件，重新启动一次
        if (!ctl.cancelled && !ctl.paused && ctl.extraFiles?.length > 0) {
            ctl.running = false;
            setImmediate(() => {
                runTask(event, task, ctl).catch((err) => {
                    console.error(`❌ 恢复文件后重跑任务 ${taskId} 异常:`, err);
                });
            });
            return;
        }

        ctl.running = false;
        if (!ctl.paused) cleanupTaskControl(taskId);
    } catch (err) {
        console.error(`❌ 任务 ${taskId} 执行异常:`, err);
        try {
            const finalFiles = await getFilesByTask(taskId);
            await finishTask(event, task, ctl, finalFiles, err);
        } catch (e) {
            console.error(`❌ 任务 ${taskId} 收尾失败:`, e);
        }
        ctl.running = false;
        cleanupTaskControl(taskId);
    }
}

async function finishTask(event, task, ctl, files, fatalError = null) {
    const taskId = task.id;
    const { sender } = event;

    const successCount = files.filter((f) => f.status === 'success').length;
    const failedCount = files.filter((f) => f.status === 'failed').length;
    const pausedCount = files.filter((f) => f.status === 'paused').length;
    const pendingCount = files.filter((f) => f.status === 'pending').length;
    const cancelledCount = files.filter((f) => f.status === 'cancelled').length;

    let status;
    let payload = { taskId };
    if (ctl.cancelled) {
        status = 'cancelled';
        payload.status = status;
    } else if (ctl.paused || pausedCount > 0 || pendingCount > 0) {
        status = 'paused';
        payload.status = status;
    } else if (fatalError) {
        status = failedCount > 0 ? 'partial' : 'failed';
        payload = { ...payload, status, doneFiles: successCount, failFiles: failedCount };
    } else if (failedCount > 0 && successCount > 0) {
        status = 'partial';
        payload = { ...payload, status, doneFiles: successCount, failFiles: failedCount };
    } else if (failedCount > 0) {
        status = 'failed';
        payload = { ...payload, status, failFiles: failedCount };
    } else if (cancelledCount > 0 && successCount === 0) {
        status = 'cancelled';
        payload.status = status;
    } else {
        status = 'success';
        payload = { ...payload, status, doneFiles: successCount };
    }

    const update = { status };
    if (status !== 'paused') {
        update.completed_at = new Date().toISOString();
    }
    await updateTransferTask(taskId, update);
    sender.send('transfer:task-complete', payload);
}
