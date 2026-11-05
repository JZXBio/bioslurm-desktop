// src/store/taskStore.js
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
    [TASK_TYPE.COPY]: '📋',
    [TASK_TYPE.MOVE]: '📦',
    [TASK_TYPE.DELETE]: '🗑️',
    [TASK_TYPE.RENAME]: '✏️',
    [TASK_TYPE.COMPRESS]: '📦',
    [TASK_TYPE.EXTRACT]: '📂',
    [TASK_TYPE.UPLOAD]: '⬆️',
    [TASK_TYPE.DOWNLOAD]: '⬇️',
    [TASK_TYPE.CHANGE_PERMISSION]: '🔒',
};

// 任务标签映射
export const TASK_LABEL = {
    [TASK_TYPE.COPY]: '复制',
    [TASK_TYPE.MOVE]: '移动',
    [TASK_TYPE.DELETE]: '删除',
    [TASK_TYPE.RENAME]: '重命名',
    [TASK_TYPE.COMPRESS]: '压缩',
    [TASK_TYPE.EXTRACT]: '解压',
    [TASK_TYPE.UPLOAD]: '上传',
    [TASK_TYPE.DOWNLOAD]: '下载',
    [TASK_TYPE.CHANGE_PERMISSION]: '修改权限',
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
            name: task.name || '未知任务',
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
                message: message || (success ? '✅ 完成' : '❌ 失败'),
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
                message: message || '⚠️ 部分完成',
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
                    ? { ...task, status: TASK_STATUS.CANCELLED, message: '⏹️ 正在取消...', updatedAt: new Date().toISOString() }
                    : task
            ),
        }));
    },

    isCancelled: (id) => {
        const state = get();
        return state.cancelRequested[id] === true;
    },

    cancelAndRemove: (id, message = '已取消') => {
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