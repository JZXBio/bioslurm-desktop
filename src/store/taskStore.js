// src/store/taskStore.js
import i18n from '../i18n';
import { create } from 'zustand';

// 任务状态常量
export const TASK_STATUS = {
    PENDING: 'pending',
    RUNNING: 'running',
    SUCCESS: 'success',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
    PARTIAL: 'partial',   // 🔥 新增：部分完成
};

// 任务类型
export const TASK_TYPE = {
    COPY: 'copy',
    MOVE: 'move',
    DELETE: 'delete',
    RENAME: 'rename',
    COMPRESS: 'compress',
    EXTRACT: 'extract',
    UPLOAD: 'upload',
    DOWNLOAD: 'download',
    CHANGE_PERMISSION: 'change_permission',
};

// 任务图标映射
export const TASK_ICON = {
    get [TASK_TYPE.COPY]() { return i18n.t('servicesCommon.opCopy'); },
    get [TASK_TYPE.MOVE]() { return i18n.t('servicesCommon.opMove'); },
    get [TASK_TYPE.DELETE]() { return i18n.t('servicesCommon.opDelete'); },
    get [TASK_TYPE.RENAME]() { return i18n.t('servicesCommon.opRename'); },
    get [TASK_TYPE.COMPRESS]() { return i18n.t('servicesCommon.opCompress'); },
    get [TASK_TYPE.EXTRACT]() { return i18n.t('servicesCommon.opExtract'); },
    get [TASK_TYPE.UPLOAD]() { return i18n.t('servicesCommon.opUpload'); },
    get [TASK_TYPE.DOWNLOAD]() { return i18n.t('servicesCommon.opDownload'); },
    get [TASK_TYPE.CHANGE_PERMISSION]() { return i18n.t('servicesCommon.opChmod'); },
};

// 任务标签映射
export const TASK_LABEL = {
    get [TASK_TYPE.COPY]() { return i18n.t('servicesCommon.opCopy'); },
    get [TASK_TYPE.MOVE]() { return i18n.t('servicesCommon.opMove'); },
    get [TASK_TYPE.DELETE]() { return i18n.t('servicesCommon.opDelete'); },
    get [TASK_TYPE.RENAME]() { return i18n.t('servicesCommon.opRename'); },
    get [TASK_TYPE.COMPRESS]() { return i18n.t('servicesCommon.opCompress'); },
    get [TASK_TYPE.EXTRACT]() { return i18n.t('servicesCommon.opExtract'); },
    get [TASK_TYPE.UPLOAD]() { return i18n.t('servicesCommon.opUpload'); },
    get [TASK_TYPE.DOWNLOAD]() { return i18n.t('servicesCommon.opDownload'); },
    get [TASK_TYPE.CHANGE_PERMISSION]() { return i18n.t('servicesCommon.opChmod'); },
};

const useTaskStore = create((set, get) => ({
    tasks: [],
    history: [],
    maxHistory: 100,
    cancelRequested: {},

    addTask: (task) => {
        const newTask = {
            id: Date.now().toString() + '_' + Math.random().toString(36).substr(2, 6),
            type: task.type || TASK_TYPE.COPY,
            name: task.name || i18n.t('taskStore.unknownTask'),
            source: task.source || '',
            target: task.target || '',
            total: task.total || 1,
            completed: 0,
            status: TASK_STATUS.PENDING,
            message: '',
            pid: null,
            execId: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            ...task,
        };
        set((state) => ({
            tasks: [...state.tasks, newTask],
        }));
        return newTask.id;
    },

    updateTask: (id, updates) => {
        set((state) => ({
            tasks: state.tasks.map((task) =>
                task.id === id
                    ? { ...task, ...updates, updatedAt: new Date().toISOString() }
                    : task
            ),
        }));
    },

    updateProgress: (id, completed, total) => {
        set((state) => ({
            tasks: state.tasks.map((task) =>
                task.id === id
                    ? {
                        ...task,
                        completed: completed !== undefined ? completed : task.completed + 1,
                        total: total !== undefined ? total : task.total,
                        updatedAt: new Date().toISOString(),
                    }
                    : task
            ),
        }));
    },

    updatePid: (id, pid, execId) => {
        set((state) => ({
            tasks: state.tasks.map((task) =>
                task.id === id
                    ? { ...task, pid, execId, updatedAt: new Date().toISOString() }
                    : task
            ),
        }));
    },

    // 完成任务（全成功/全失败）
    completeTask: (id, success = true, message = '') => {
        set((state) => {
            const task = state.tasks.find((t) => t.id === id);
            if (!task) return state;

            const updatedTask = {
                ...task,
                status: success ? TASK_STATUS.SUCCESS : TASK_STATUS.FAILED,
                message: message || (success ? i18n.t('taskStore.completed') : i18n.t('taskStore.failed')),
                completed: task.total,
                updatedAt: new Date().toISOString(),
            };

            const newTasks = state.tasks.filter((t) => t.id !== id);
            const newHistory = [updatedTask, ...state.history].slice(0, state.maxHistory);
            const newCancelRequested = { ...state.cancelRequested };
            delete newCancelRequested[id];

            return {
                tasks: newTasks,
                history: newHistory,
                cancelRequested: newCancelRequested,
            };
        });
    },

    // 🔥 新增：部分完成（有成功有失败）
    partialTask: (id, message = '') => {
        set((state) => {
            const task = state.tasks.find((t) => t.id === id);
            if (!task) return state;

            const updatedTask = {
                ...task,
                status: TASK_STATUS.PARTIAL,
                message: message || i18n.t('taskStore.partialCompleted'),
                completed: task.total,
                updatedAt: new Date().toISOString(),
            };

            const newTasks = state.tasks.filter((t) => t.id !== id);
            const newHistory = [updatedTask, ...state.history].slice(0, state.maxHistory);
            const newCancelRequested = { ...state.cancelRequested };
            delete newCancelRequested[id];

            return {
                tasks: newTasks,
                history: newHistory,
                cancelRequested: newCancelRequested,
            };
        });
    },

    requestCancel: (id) => {
        set((state) => ({
            cancelRequested: {
                ...state.cancelRequested,
                [id]: true,
            },
            tasks: state.tasks.map((task) =>
                task.id === id && (task.status === TASK_STATUS.PENDING || task.status === TASK_STATUS.RUNNING)
                    ? { ...task, status: TASK_STATUS.CANCELLED, message: i18n.t('taskStore.canceling'), updatedAt: new Date().toISOString() }
                    : task
            ),
        }));
    },

    isCancelled: (id) => {
        const state = get();
        return state.cancelRequested[id] === true;
    },

    cancelAndRemove: (id, message = i18n.t('taskStore.canceled')) => {
        set((state) => {
            const task = state.tasks.find((t) => t.id === id);
            if (!task) return state;

            const cancelledTask = {
                ...task,
                status: TASK_STATUS.CANCELLED,
                message: `⏹️ ${message}`,
                updatedAt: new Date().toISOString(),
            };

            const newTasks = state.tasks.filter((t) => t.id !== id);
            const newHistory = [cancelledTask, ...state.history].slice(0, state.maxHistory);
            const newCancelRequested = { ...state.cancelRequested };
            delete newCancelRequested[id];

            return {
                tasks: newTasks,
                history: newHistory,
                cancelRequested: newCancelRequested,
            };
        });
    },

    clearCompleted: () => {
        set((state) => ({
            tasks: state.tasks.filter((t) => t.status === TASK_STATUS.PENDING || t.status === TASK_STATUS.RUNNING),
        }));
    },

    clearHistory: () => {
        set({ history: [] });
    },

    getActiveCount: () => {
        const state = get();
        return state.tasks.filter(
            (t) => t.status === TASK_STATUS.PENDING || t.status === TASK_STATUS.RUNNING
        ).length;
    },

    getRunningCount: () => {
        const state = get();
        return state.tasks.filter((t) => t.status === TASK_STATUS.RUNNING).length;
    },

    reset: () => {
        set({ tasks: [], history: [], cancelRequested: {} });
    },
}));

export default useTaskStore;