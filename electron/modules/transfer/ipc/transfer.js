// electron/modules/transfer/ipc/transfer.js
import { ipcMain } from 'electron';
import fs from 'fs';
import {
    getTaskControl,
    cleanupTaskControl,
    destroyActiveStreams,
} from './transferPlan.js';
import {
    updateTransferTask,
    updateTransferFile,
    updateTransferFileByPath,
    getTransferTask,
    getFilesByTask,
    getActiveFilesByTask,
    cancelUnfinishedTransferFiles,
} from '../../../services/database/index.js';
import { ensureSftp } from '../services/TransferPlanner.js';
import { removeRemoteFilesViaExec } from '../services/remotePlannerExec.js';
import { executeCommand } from '../../../services/ssh/SSHCommandExecutor.js';

async function cleanupCancelledParts(files, direction) {
    const candidates = (files || []).filter((f) => !f.is_directory && f.part_path);
    if (candidates.length === 0) return;

    if (direction === 'upload') {
        let sftp = null;
        try { sftp = await ensureSftp(); } catch { sftp = null; }
        const fallbackParts = [];
        for (const file of candidates) {
            if (!file.part_path) continue;
            if (sftp) {
                await new Promise((resolve) => {
                    sftp.unlink(file.part_path, (err) => {
                        // 不存在无需回退；其余失败交给 EXEC 清理
                        if (err && err.code !== 2 && !/no such file/i.test(String(err.message || ''))) {
                            fallbackParts.push(file.part_path);
                        }
                        resolve();
                    });
                });
            } else {
                fallbackParts.push(file.part_path);
            }
        }
        if (fallbackParts.length > 0) {
            try {
                await removeRemoteFilesViaExec(fallbackParts, { executeCommand });
                console.log(`🗑️ [transfer:cancel] 已通过 EXEC 清理 ${fallbackParts.length} 个远端 .part`);
            } catch (e) {
                console.warn('⚠️ [transfer:cancel] EXEC 清理远端 .part 失败:', e.message);
            }
        }
        return;
    }

    for (const file of candidates) {
        try {
            if (file.part_path && fs.existsSync(file.part_path)) fs.unlinkSync(file.part_path);
        } catch { /* best effort */ }
    }
}

export function registerTransferIpc() {
    // ============================================================
    // 取消整个任务
    // ============================================================
    ipcMain.handle('transfer:cancel', async (event, taskId) => {
        const ctl = getTaskControl(taskId);

        if (ctl) {
            ctl.cancelled = true;
            destroyActiveStreams(ctl);
        }

        let task = null;
        try {
            task = await getTransferTask(taskId);
        } catch (e) {
            console.warn('⚠️ [transfer:cancel] getTransferTask 失败:', e.message);
        }

        if (!task) {
            return { success: false, error: '任务不存在' };
        }

        if (
            task.status === 'success' ||
            task.status === 'failed' ||
            task.status === 'cancelled' ||
            task.status === 'partial'
        ) {
            if (ctl) cleanupTaskControl(taskId);
            return { success: true, message: '任务已结束' };
        }

        let activeFiles = [];
        try {
            activeFiles = await getActiveFilesByTask(taskId);
        } catch (e) {
            console.warn('⚠️ [transfer:cancel] getActiveFilesByTask 失败:', e.message);
        }

        // 先批量标记，避免几千个文件逐个 await 导致界面一直停在“取消中”
        try {
            await cancelUnfinishedTransferFiles(taskId);
            await updateTransferTask(taskId, { status: 'cancelled' });
        } catch (e) {
            console.warn('⚠️ [transfer:cancel] 批量标记失败:', e.message);
            await updateTransferTask(taskId, { status: 'cancelled' }).catch(() => {});
        }

        if (ctl) cleanupTaskControl(taskId);

        // 只清理正在传输/校验/暂停的少量 .part 文件，其余未开始的文件无需处理
        await cleanupCancelledParts(activeFiles, task.direction).catch((e) => {
            console.warn('⚠️ [transfer:cancel] 清理 .part 失败:', e.message);
        });

        return { success: true };
    });

    // ============================================================
    // 取消单个文件
    //
    // 🔥 改动点：
    //   - 支持用 relPath 优先匹配（避免同名文件误伤）
    //   - 无论有没有 ctl，都更新 DB 并把该文件加入 ctl.cancelledFiles
    //   - 🔥 新增：清理该文件对应的 .part 临时文件
    //       · upload   → 通过 SFTP 删除远端 .part
    //       · download → 本地 fs.unlinkSync 删除 .part
    //   - 返回更明确的结果（matched / partDeleted）
    // ============================================================
    ipcMain.handle('transfer:cancel-file', async (event, payload) => {
        const { taskId, fileName, relPath } = payload || {};

        if (!taskId || !fileName) {
            return { success: false, error: '缺少 taskId 或 fileName' };
        }

        const ctl = getTaskControl(taskId);

        // 🔥 把 fileName 和 relPath 都加进 ctl.cancelledFiles，
        //    这样 runTask 里两种匹配都能命中
        if (ctl) {
            ctl.cancelledFiles.add(fileName);
            if (relPath) ctl.cancelledFiles.add(relPath);

            // 正在传的同一文件需要立即中断，其他并行文件不受影响
            destroyActiveStreams(
                ctl,
                (fileCtl) => fileCtl.fileName === fileName || (relPath && fileCtl.relPath === relPath)
            );
        }

        // 🔥 从 DB 找该文件并标记 cancelled（已成功的不动）
        let matched = false;
        let partDeleted = false;
        let task = null;

        try {
            task = await getTransferTask(taskId);
        } catch (e) {
            console.warn('⚠️ [transfer:cancel-file] getTransferTask 失败:', e.message);
        }

        try {
            const files = await getFilesByTask(taskId);

            // 优先按 relPath 匹配
            let target = null;
            if (relPath) {
                target = files.find((f) => f.rel_path === relPath);
            }
            // 退化：按 name 匹配（取第一个未成功的）
            if (!target) {
                target = files.find(
                    (f) => f.name === fileName && f.status !== 'success'
                );
            }

            if (target) {
                matched = true;

                // 🔥 先清理 .part，再更新 DB 状态
                if (target.status !== 'success') {
                    if (task && task.direction === 'upload') {
                        // upload：删远端 .part
                        try {
                            let sftp = null;
                            try {
                                sftp = await ensureSftp();
                            } catch (e) {
                                console.warn('⚠️ [transfer:cancel-file] ensureSftp 失败:', e.message);
                            }

                            if (sftp) {
                                // 🔥 part_path 兜底：DB 没写时用 target_path + '.part'
                                const partPath =
                                    target.part_path ||
                                    (target.target_path
                                        ? `${target.target_path}.part`
                                        : null);

                                if (partPath) {
                                    await new Promise((r) => sftp.unlink(partPath, () => r()));
                                    partDeleted = true;
                                    console.log(`🗑️ [cancel-file] 已删远端 .part: ${partPath}`);
                                }
                            } else {
                                // SFTP 不可用：EXEC 回退清理远端 .part
                                const partPath =
                                    target.part_path ||
                                    (target.target_path
                                        ? `${target.target_path}.part`
                                        : null);
                                if (partPath) {
                                    try {
                                        await removeRemoteFilesViaExec([partPath], { executeCommand });
                                        partDeleted = true;
                                        console.log(`🗑️ [cancel-file] 已通过 EXEC 删除远端 .part: ${partPath}`);
                                    } catch (e2) {
                                        console.warn('⚠️ [cancel-file] EXEC 删除远端 .part 失败:', e2.message);
                                    }
                                }
                            }
                        } catch (e) {
                            console.warn('⚠️ [transfer:cancel-file] 删远端 .part 失败:', e.message);
                        }
                    } else {
                        // download：删本地 .part
                        try {
                            const partPath =
                                target.part_path ||
                                (target.target_path
                                    ? `${target.target_path}.part`
                                    : null);

                            if (partPath && fs.existsSync(partPath)) {
                                fs.unlinkSync(partPath);
                                partDeleted = true;
                                console.log(`🗑️ [cancel-file] 已删本地 .part: ${partPath}`);
                            }
                        } catch (e) {
                            console.warn('⚠️ [transfer:cancel-file] 删本地 .part 失败:', e.message);
                        }
                    }

                    await updateTransferFile(target.id, { status: 'cancelled' });
                }
            }
        } catch (e) {
            console.warn('⚠️ [transfer:cancel-file] 标记文件失败:', e.message);
        }

        return { success: true, matched, partDeleted };
    });
}
