// src/store/transferStore.js
import { create } from 'zustand';

export const TRANSFER_STATUS = {
    PENDING: 'pending',
    RUNNING: 'running',
    SUCCESS: 'success',
    PARTIAL: 'partial',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
    PAUSED: 'paused',
};

export const FILE_STATUS = {
    PENDING: 'pending',
    RUNNING: 'running',
    VERIFYING: 'verifying',
    SUCCESS: 'success',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
    SKIPPED: 'skipped',
    PAUSED: 'paused',
};

const MAX_TASKS = 200;

function isFinalTaskStatus(status) {
    return (
        status === TRANSFER_STATUS.SUCCESS ||
        status === TRANSFER_STATUS.FAILED ||
        status === TRANSFER_STATUS.PARTIAL ||
        status === TRANSFER_STATUS.CANCELLED
    );
}

function recalcEntry(entry) {
    const children = entry.children || [];

    if (!entry.isDirectory) {
        return {
            ...entry,
            size: (entry.size && entry.size > 0)
                ? entry.size
                : (children[0]?.size || 0),
            transferredSize: entry.transferredSize || 0,
            status: entry.status || FILE_STATUS.PENDING,
            children: [],
        };
    }

    if (children.length === 0) {
        return {
            ...entry,
            status: entry.status || FILE_STATUS.PENDING,
            size: 0,
            transferredSize: 0,
        };
    }

    const counts = {};
    for (const c of children) {
        counts[c.status] = (counts[c.status] || 0) + 1;
    }

    let status = FILE_STATUS.PENDING;

    if (counts[FILE_STATUS.RUNNING] > 0) {
        status = FILE_STATUS.RUNNING;
    } else if (counts[FILE_STATUS.PENDING] > 0) {
        status = FILE_STATUS.PENDING;
    } else {
        const total = children.length;
        const successCount = counts[FILE_STATUS.SUCCESS] || 0;
        const cancelledCount = counts[FILE_STATUS.CANCELLED] || 0;
        const failedCount = counts[FILE_STATUS.FAILED] || 0;
        const pausedCount = counts[FILE_STATUS.PAUSED] || 0;

        if (successCount === total) {
            status = FILE_STATUS.SUCCESS;
        } else if (pausedCount > 0) {
            status = FILE_STATUS.PAUSED;
        } else if (cancelledCount === total) {
            status = FILE_STATUS.CANCELLED;
        } else if (failedCount === total) {
            status = FILE_STATUS.FAILED;
        } else if (successCount + cancelledCount === total) {
            status = FILE_STATUS.SUCCESS;
        } else if (cancelledCount > 0) {
            status = FILE_STATUS.FAILED;
        } else if (failedCount > 0) {
            status = FILE_STATUS.FAILED;
        } else if (successCount > 0) {
            status = FILE_STATUS.SUCCESS;
        }
    }

    const totalSize = children.reduce((s, c) => s + (c.size || 0), 0);
    const transferredSize = children.reduce(
        (s, c) => s + (c.transferredSize || 0),
        0
    );

    return {
        ...entry,
        status,
        size: totalSize,
        transferredSize,
    };
}

function aggregateTaskFromEntries(entries) {
    if (!entries || entries.length === 0) return TRANSFER_STATUS.PENDING;

    const counts = {};
    for (const e of entries) {
        counts[e.status] = (counts[e.status] || 0) + 1;
    }

    if (counts[FILE_STATUS.RUNNING] > 0) return TRANSFER_STATUS.RUNNING;
    if (counts[FILE_STATUS.PENDING] > 0) return TRANSFER_STATUS.RUNNING;

    const total = entries.length;
    const successCount = counts[FILE_STATUS.SUCCESS] || 0;
    const cancelledCount = counts[FILE_STATUS.CANCELLED] || 0;
    const failedCount = counts[FILE_STATUS.FAILED] || 0;
    const pausedCount = counts[FILE_STATUS.PAUSED] || 0;

    if (pausedCount > 0) return TRANSFER_STATUS.PAUSED;
    if (successCount === total) return TRANSFER_STATUS.SUCCESS;
    if (cancelledCount === total) return TRANSFER_STATUS.CANCELLED;
    if (failedCount === total) return TRANSFER_STATUS.FAILED;

    if (successCount + cancelledCount === total && failedCount === 0) {
        return TRANSFER_STATUS.PARTIAL;
    }

    if (successCount > 0 && failedCount > 0) return TRANSFER_STATUS.PARTIAL;

    if (failedCount > 0) return TRANSFER_STATUS.FAILED;

    return TRANSFER_STATUS.PARTIAL;
}

function normalizeEntries(rawEntries) {
    if (!rawEntries || rawEntries.length === 0) return [];

    return rawEntries.map((e) => {
        const entry = e.entry || e;

        const isDir = !!entry.isDirectory;

        const rawChildren = isDir ? (e.children || []) : [];

        const children = rawChildren.map((c) => ({
            id: c.id,
            name: c.name,
            relPath: c.relPath || c.name,
            isDirectory: !!c.isDirectory,
            size: c.size || 0,
            transferredSize: c.transferredSize || 0,
            status: c.status || FILE_STATUS.PENDING,
            error: c.error || null,
            updatedAt: c.updatedAt || null,
        }));

        const base = {
            id: entry.id || entry.relPath || entry.name,
            name: entry.name,
            isDirectory: isDir,
            size: isDir
                ? (entry.size || 0)
                : ((entry.size && entry.size > 0)
                    ? entry.size
                    : (e.children?.[0]?.size || 0)),
            transferredSize: entry.transferredSize
                || (isDir ? 0 : (e.children?.[0]?.transferredSize || 0)),
            status: entry.status || e.children?.[0]?.status || FILE_STATUS.PENDING,
            error: entry.error || null,
            children,
        };

        return recalcEntry(base);
    });
}

const useTransferStore = create((set, get) => ({
    tasks: [],

    addTaskWithId: (id, {
        direction, entries, sourcePath, targetPath, totalFiles, totalSize,
    }) => {
        const now = Date.now();
        const normalized = normalizeEntries(entries);

        const totalBytes = totalSize
            || normalized.reduce((s, e) => s + (e.size || 0), 0);

        const task = {
            id,
            direction,
            entries: normalized,
            sourcePath: sourcePath || '',
            targetPath: targetPath || '',
            totalFiles: totalFiles || 0,
            totalBytes,
            transferredBytes: 0,
            currentFile: '',
            currentFileRelPath: '',
            currentEntryId: '',
            bytesPerSecond: 0,
            status: TRANSFER_STATUS.PENDING,
            error: null,
            createdAt: now,
            completedAt: null,
            updatedAt: now,
            _lastBytes: 0,
            _lastTime: now,
        };

        set((state) => ({
            tasks: [task, ...state.tasks].slice(0, MAX_TASKS),
        }));

        return id;
    },

    addTaskFromRecovery: (recoveryTask) => {
        const now = Date.now();
        const id = recoveryTask.id;

        const normalized = normalizeEntries(recoveryTask.entries || []);

        let status = recoveryTask.status || TRANSFER_STATUS.PAUSED;
        if (status === 'running') status = TRANSFER_STATUS.PAUSED;

        const ts = recoveryTask.updatedAt
            ? new Date(recoveryTask.updatedAt).getTime()
            : (recoveryTask.completedAt
                ? new Date(recoveryTask.completedAt).getTime()
                : now);

        const totalBytes = recoveryTask.totalSize
            || normalized.reduce((s, e) => s + (e.size || 0), 0);

        const task = {
            id,
            direction: recoveryTask.direction,
            entries: normalized,
            sourcePath: recoveryTask.sourcePath || '',
            targetPath: recoveryTask.targetPath || '',
            totalFiles: recoveryTask.totalFiles || 0,
            totalBytes,
            transferredBytes: recoveryTask.transferredSize || 0,
            currentFile: '',
            currentFileRelPath: '',
            currentEntryId: '',
            bytesPerSecond: 0,
            status,
            error: null,
            createdAt: recoveryTask.createdAt
                ? new Date(recoveryTask.createdAt).getTime()
                : ts,
            completedAt: recoveryTask.completedAt
                ? new Date(recoveryTask.completedAt).getTime()
                : null,
            updatedAt: ts,
            _lastBytes: 0,
            _lastTime: now,
        };

        set((state) => {
            const exists = state.tasks.some((t) => t.id === id);
            if (exists) return state;
            return {
                tasks: [task, ...state.tasks].slice(0, MAX_TASKS),
            };
        });

        return id;
    },

    refreshTaskEntries: (id, payload = {}) => {
        const { entries, totalFiles, totalSize, transferredSize } = payload;

        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;

                const normalized = normalizeEntries(entries || []);

                const newTotalBytes = (typeof totalSize === 'number' && totalSize > 0)
                    ? totalSize
                    : normalized.reduce((s, e) => s + (e.size || 0), 0);

                return {
                    ...t,
                    entries: normalized,
                    totalFiles: typeof totalFiles === 'number' ? totalFiles : t.totalFiles,
                    totalBytes: newTotalBytes || t.totalBytes,
                    transferredBytes:
                        typeof transferredSize === 'number'
                            ? transferredSize
                            : t.transferredBytes,
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    updateTask: (id, updates) => {
        set((state) => ({
            tasks: state.tasks.map((t) =>
                t.id === id ? { ...t, ...updates, updatedAt: Date.now() } : t
            ),
        }));
    },

    // ============================================================
    // 进度更新
    //   🔥 status 不再无条件覆盖 running：
    //      终态时保持原状态，避免迟到的 progress 把 success 冲回 running
    // ============================================================
    updateProgress: (id, {
        transferredBytes,
        totalBytes,
        currentFile,
        currentFileRelPath,
        fileTransferred,
        fileTotal,
    }) => {
        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;

                if (isFinalTaskStatus(t.status)) {
                    return t;
                }

                const now = Date.now();
                const dt = (now - t._lastTime) / 1000;
                let speed = t.bytesPerSecond;
                let lastBytes = t._lastBytes;
                let lastTime = t._lastTime;

                if (dt >= 0.5 && transferredBytes !== undefined) {
                    const dBytes = transferredBytes - t._lastBytes;
                    speed = dt > 0 ? Math.max(0, Math.round(dBytes / dt)) : 0;
                    lastBytes = transferredBytes;
                    lastTime = now;
                }

                let newEntries = t.entries;
                if (currentFile !== undefined && fileTransferred !== undefined) {
                    const matchKey = currentFileRelPath || currentFile;

                    newEntries = t.entries.map((entry) => {
                        if (!entry.isDirectory) {
                            if (entry.name === currentFile) {
                                if (entry.status === FILE_STATUS.SUCCESS) return entry;
                                return {
                                    ...entry,
                                    transferredSize: fileTransferred,
                                    status: FILE_STATUS.RUNNING,
                                };
                            }
                            return entry;
                        }

                        let changed = false;
                        const newChildren = entry.children.map((c) => {
                            const ck = c.relPath || c.name;
                            if (ck === matchKey || c.name === currentFile) {
                                if (c.status === FILE_STATUS.SUCCESS) return c;
                                changed = true;
                                return {
                                    ...c,
                                    transferredSize: fileTransferred,
                                    status: FILE_STATUS.RUNNING,
                                };
                            }
                            return c;
                        });

                        if (!changed) return entry;
                        return recalcEntry({
                            ...entry,
                            children: newChildren,
                        });
                    });
                }

                return {
                    ...t,
                    entries: newEntries,
                    transferredBytes: transferredBytes ?? t.transferredBytes,
                    totalBytes: totalBytes ?? t.totalBytes,
                    currentFile: currentFile ?? t.currentFile,
                    currentFileRelPath: currentFileRelPath ?? t.currentFileRelPath,
                    bytesPerSecond: speed,
                    status: TRANSFER_STATUS.RUNNING,
                    _lastBytes: lastBytes,
                    _lastTime: lastTime,
                    updatedAt: now,
                };
            }),
        }));
    },

    // ============================================================
    // 单文件状态更新
    //   🔥 去掉 isFinalTaskStatus 拦截
    //      只冻结 cancelled，让迟到的 file-status 能修正终态任务里的 entries
    // ============================================================
    updateFileStatus: (taskId, fileName, status, error = null, relPath = null) => {
        console.log('🔄 [updateFileStatus] 收到:', { taskId, fileName, status, relPath });

        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== taskId) return t;

                // 🔥 只冻结 cancelled，其他终态允许迟到事件修正 entries
                if (t.status === TRANSFER_STATUS.CANCELLED) {
                    return t;
                }

                const matchKey = relPath || fileName;

                const isFinal =
                    status === FILE_STATUS.SUCCESS ||
                    status === FILE_STATUS.FAILED ||
                    status === FILE_STATUS.CANCELLED;

                const newEntries = t.entries.map((entry) => {
                    if (entry.name === fileName) {
                        if (!entry.isDirectory) {
                            return {
                                ...entry,
                                status,
                                error,
                                completedAt: isFinal ? Date.now() : entry.completedAt,
                                transferredSize:
                                    status === FILE_STATUS.SUCCESS
                                        ? entry.size || 0
                                        : entry.transferredSize,
                            };
                        }

                        if (entry.children.length === 0) {
                            return recalcEntry({
                                ...entry,
                                status,
                                error,
                                completedAt: isFinal ? Date.now() : entry.completedAt,
                            });
                        }
                    }

                    if (!entry.isDirectory) {
                        return entry;
                    }

                    let changed = false;
                    const newChildren = entry.children.map((c) => {
                        const ck = c.relPath || c.name;
                        if (ck === matchKey || c.name === fileName) {
                            changed = true;
                            return {
                                ...c,
                                status,
                                error,
                                completedAt: isFinal ? Date.now() : c.completedAt,
                                transferredSize:
                                    status === FILE_STATUS.SUCCESS
                                        ? c.size || 0
                                        : c.transferredSize,
                            };
                        }
                        return c;
                    });

                    if (!changed) return entry;
                    return recalcEntry({
                        ...entry,
                        children: newChildren,
                    });
                });

                const aggregated = aggregateTaskFromEntries(newEntries);

                console.log('🔄 [updateFileStatus] 聚合后 task status =', aggregated);

                return {
                    ...t,
                    entries: newEntries,
                    status: aggregated,
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    completeTask: (id, { error, status } = {}) => {
        console.log('🏁 [completeTask] 收到:', { id, status, error });

        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;

                const aggregated = status || aggregateTaskFromEntries(t.entries);

                return {
                    ...t,
                    status: aggregated,
                    error: error || null,
                    bytesPerSecond: 0,
                    currentFile: '',
                    currentFileRelPath: '',
                    completedAt: Date.now(),
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    retryTask: (id) => {
        const resetEntry = (entry) => ({
            ...entry,
            status: FILE_STATUS.PENDING,
            error: null,
            transferredSize: 0,
            completedAt: null,
            children: entry.children?.map(resetEntry),
        });
        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;
                return {
                    ...t,
                    status: TRANSFER_STATUS.PENDING,
                    entries: t.entries.map(resetEntry),
                    error: null,
                    completedAt: null,
                    transferredBytes: 0,
                    bytesPerSecond: 0,
                    currentFile: '',
                    currentFileRelPath: '',
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    pauseTask: (id) => {
        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;
                return {
                    ...t,
                    status: TRANSFER_STATUS.PAUSED,
                    bytesPerSecond: 0,
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    cancelTask: (id) => {
        set((state) => ({
            tasks: state.tasks.map((t) => {
                if (t.id !== id) return t;

                const newEntries = t.entries.map((entry) => {
                    if (!entry.isDirectory) {
                        if (
                            entry.status === FILE_STATUS.PENDING ||
                            entry.status === FILE_STATUS.RUNNING ||
                            entry.status === FILE_STATUS.VERIFYING
                        ) {
                            return { ...entry, status: FILE_STATUS.CANCELLED };
                        }
                        return entry;
                    }

                    const newChildren = entry.children.map((c) => {
                        if (
                            c.status === FILE_STATUS.PENDING ||
                            c.status === FILE_STATUS.RUNNING ||
                            c.status === FILE_STATUS.VERIFYING
                        ) {
                            return { ...c, status: FILE_STATUS.CANCELLED };
                        }
                        return c;
                    });

                    return recalcEntry({
                        ...entry,
                        children: newChildren,
                    });
                });

                return {
                    ...t,
                    entries: newEntries,
                    status: TRANSFER_STATUS.CANCELLED,
                    bytesPerSecond: 0,
                    currentFile: '',
                    currentFileRelPath: '',
                    completedAt: Date.now(),
                    updatedAt: Date.now(),
                };
            }),
        }));
    },

    cancelFile: (taskId, fileName, relPath = null) => {
        get().updateFileStatus(taskId, fileName, FILE_STATUS.CANCELLED, null, relPath);
    },

    removeTask: (id) => {
        set((state) => ({
            tasks: state.tasks.filter((t) => t.id !== id),
        }));
    },

    clearCompleted: () => {
        set((state) => ({
            tasks: state.tasks.filter(
                (t) =>
                    t.status === TRANSFER_STATUS.PENDING ||
                    t.status === TRANSFER_STATUS.RUNNING ||
                    t.status === TRANSFER_STATUS.PAUSED
            ),
        }));
    },

    clearAll: () => {
        set({ tasks: [] });
    },
}));

export function getTaskStats(task) {
    const counts = {
        pending: 0,
        running: 0,
        verifying: 0,
        success: 0,
        failed: 0,
        cancelled: 0,
        skipped: 0,
        paused: 0,
    };
    for (const entry of task.entries) {
        if (!entry.isDirectory) {
            counts[entry.status] = (counts[entry.status] || 0) + 1;
        } else {
            for (const c of entry.children) {
                counts[c.status] = (counts[c.status] || 0) + 1;
            }
            if (entry.children.length === 0) {
                counts[entry.status] = (counts[entry.status] || 0) + 1;
            }
        }
    }
    return counts;
}

export default useTransferStore;