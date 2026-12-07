// src/services/commandHistory.js
import i18n from '../i18n';

export const OPERATION_TYPE = {
    RENAME: 'rename',
    DELETE: 'delete',
    COPY: 'copy',
    MOVE: 'move',
    COMPRESS: 'compress',
    EXTRACT: 'extract',
    CHANGE_PERMISSION: 'change_permission',
    UPLOAD: 'upload',
    DOWNLOAD: 'download',
    NEW_FOLDER: 'new_folder',
    NEW_FILE: 'new_file',
};

export const STATUS = {
    PENDING: 'pending',
    RUNNING: 'running',
    SUCCESS: 'success',
    FAILED: 'failed',
    CANCELLED: 'cancelled',
    PARTIAL: 'partial',
};

export const OPERATION_LABELS = {
    get [OPERATION_TYPE.RENAME]() { return i18n.t('servicesCommon.opRename'); },
    get [OPERATION_TYPE.DELETE]() { return i18n.t('servicesCommon.opDelete'); },
    get [OPERATION_TYPE.COPY]() { return i18n.t('servicesCommon.opCopy'); },
    get [OPERATION_TYPE.MOVE]() { return i18n.t('servicesCommon.opMove'); },
    get [OPERATION_TYPE.COMPRESS]() { return i18n.t('servicesCommon.opCompress'); },
    get [OPERATION_TYPE.EXTRACT]() { return i18n.t('servicesCommon.opExtract'); },
    get [OPERATION_TYPE.CHANGE_PERMISSION]() { return i18n.t('servicesCommon.opChmod'); },
    get [OPERATION_TYPE.UPLOAD]() { return i18n.t('servicesCommon.opUpload'); },
    get [OPERATION_TYPE.DOWNLOAD]() { return i18n.t('servicesCommon.opDownload'); },
    get [OPERATION_TYPE.NEW_FOLDER]() { return i18n.t('servicesCommon.opNewFolder'); },
    get [OPERATION_TYPE.NEW_FILE]() { return i18n.t('servicesCommon.opNewFile'); },
};

export const OPERATION_ICONS = {
    [OPERATION_TYPE.RENAME]: '✏️',
    [OPERATION_TYPE.DELETE]: '🗑️',
    [OPERATION_TYPE.COPY]: '📋',
    [OPERATION_TYPE.MOVE]: '📦',
    [OPERATION_TYPE.COMPRESS]: '📦',
    [OPERATION_TYPE.EXTRACT]: '📂',
    [OPERATION_TYPE.CHANGE_PERMISSION]: '🔒',
    [OPERATION_TYPE.UPLOAD]: '⬆️',
    [OPERATION_TYPE.DOWNLOAD]: '⬇️',
    [OPERATION_TYPE.NEW_FOLDER]: '📁',
    [OPERATION_TYPE.NEW_FILE]: '📄',
};

export const STATUS_LABELS = {
    get [STATUS.PENDING]() { return i18n.t('servicesCommon.statusPending'); },
    get [STATUS.RUNNING]() { return i18n.t('servicesCommon.statusRunning'); },
    get [STATUS.SUCCESS]() { return i18n.t('servicesCommon.statusSuccess'); },
    get [STATUS.FAILED]() { return i18n.t('servicesCommon.statusFailed'); },
    get [STATUS.CANCELLED]() { return i18n.t('servicesCommon.statusCancelled'); },
    get [STATUS.PARTIAL]() { return i18n.t('servicesCommon.statusPartial'); },
};

export const STATUS_COLORS = {
    [STATUS.PENDING]: 'text-yellow-400',
    [STATUS.RUNNING]: 'text-blue-400',
    [STATUS.SUCCESS]: 'text-green-400',
    [STATUS.FAILED]: 'text-red-400',
    [STATUS.CANCELLED]: 'text-gray-400',
    [STATUS.PARTIAL]: 'text-orange-400',
};

export { 
    formatTimeWithTimezone as formatBeijingTime,
    formatTimeWithTimezoneMs as formatBeijingTimeMs,
    formatTimeWithTimezoneSync,
    formatRelativeTime,
    getTimezoneInfo,
    onTimezoneChange,
    getUserTimezone,
    setUserTimezone,
    TIMEZONES,
    initTimezoneService,
} from './timezoneService';

export function formatDuration(ms) {
    if (!ms) return '—';
    if (ms < 1000) return `${ms}ms`;
    if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`;
    return `${Math.floor(ms / 60000)}m ${Math.floor((ms % 60000) / 1000)}s`;
}

export function formatSize(bytes) {
    if (!bytes || bytes === 0) return '0 B';
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
    if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
    return (bytes / 1073741824).toFixed(2) + ' GB';
}

// ============================================================
// API — history1
// ============================================================
export async function createHistoryRecord(data) {
    try {
        return await window.electronAPI.commandHistoryCreate(data);
    } catch (error) {
        console.error('创建历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function updateHistoryRecord(id, updates) {
    try {
        return await window.electronAPI.commandHistoryUpdate(id, updates);
    } catch (error) {
        console.error('更新历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function completeHistoryRecord(id, message) {
    try {
        return await window.electronAPI.commandHistoryComplete(id, message);
    } catch (error) {
        console.error('完成历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function failHistoryRecord(id, error) {
    try {
        return await window.electronAPI.commandHistoryFail(id, error);
    } catch (error) {
        console.error('失败历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function partialHistoryRecord(id, message) {
    try {
        return await window.electronAPI.commandHistoryPartial(id, message);
    } catch (error) {
        console.error('部分完成历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function cancelHistoryRecord(id, message) {
    try {
        return await window.electronAPI.commandHistoryCancel(id, message);
    } catch (error) {
        console.error('取消历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function getHistoryList(serverUserUuid, options = {}) {
    try {
        return await window.electronAPI.commandHistoryList(serverUserUuid, options);
    } catch (error) {
        console.error('获取历史列表失败:', error);
        return { success: false, error: error.message };
    }
}

export async function getHistoryById(id) {
    try {
        return await window.electronAPI.commandHistoryGet(id);
    } catch (error) {
        console.error('获取历史详情失败:', error);
        return { success: false, error: error.message };
    }
}

export async function deleteHistory(id) {
    try {
        return await window.electronAPI.commandHistoryDelete(id);
    } catch (error) {
        console.error('删除历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

export async function cleanupHistory(serverUserUuid, keepCount = 500) {
    try {
        return await window.electronAPI.commandHistoryCleanup(serverUserUuid, keepCount);
    } catch (error) {
        console.error('清理历史记录失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// API — history2
// ============================================================
export async function getHistory2List(serverUserUuid, options = {}) {
    try {
        return await window.electronAPI.commandHistory2List(serverUserUuid, options);
    } catch (error) {
        console.error('获取终端命令列表失败:', error);
        return { success: false, error: error.message };
    }
}

export async function getHistory2ById(id) {
    try {
        return await window.electronAPI.commandHistory2Get(id);
    } catch (error) {
        console.error('获取终端命令详情失败:', error);
        return { success: false, error: error.message };
    }
}

export async function deleteHistory2(id) {
    try {
        return await window.electronAPI.commandHistory2Delete(id);
    } catch (error) {
        console.error('删除终端命令失败:', error);
        return { success: false, error: error.message };
    }
}

export async function clearHistory2(serverUserUuid) {
    try {
        return await window.electronAPI.commandHistory2Clear(serverUserUuid);
    } catch (error) {
        console.error('清空终端命令失败:', error);
        return { success: false, error: error.message };
    }
}

export async function cleanupHistory2(serverUserUuid, keepCount = 1000) {
    try {
        return await window.electronAPI.commandHistory2Cleanup(serverUserUuid, keepCount);
    } catch (error) {
        console.error('清理终端命令失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// API — 统一树 + 合并列表
// ============================================================

/**
 * 拉取统一树：boot → session → terminal
 * 返回 { success, tree }
 */
export async function getCommandHistoryTree(serverUserUuid) {
    try {
        return await window.electronAPI.commandHistoryTree(serverUserUuid);
    } catch (error) {
        console.error('获取命令历史树失败:', error);
        return { success: false, error: error.message, tree: [] };
    }
}

/**
 * 拉取合并列表（history1 + history2）
 * options:
 *   { sessionId?, terminalId?, limit? }
 *   terminalId === '__app__' → 只查 history1
 *   terminalId 为真实终端号   → 只查 history2 该 terminal
 *   都不传 → 全部
 * 返回 { success, records, total }
 */
export async function getMergedCommandList(serverUserUuid, options = {}) {
    try {
        return await window.electronAPI.commandHistoryMergedList(serverUserUuid, options);
    } catch (error) {
        console.error('获取合并命令列表失败:', error);
        return { success: false, error: error.message, records: [], total: 0 };
    }
}

// ============================================================
// 会话 API
// ============================================================
export async function getCurrentSession() {
    try {
        return await window.electronAPI.sshSessionCurrent();
    } catch (error) {
        console.error('获取当前会话失败:', error);
        return { success: false, error: error.message };
    }
}

export async function getSessionById(id) {
    try {
        return await window.electronAPI.sshSessionGet(id);
    } catch (error) {
        console.error('获取会话详情失败:', error);
        return { success: false, error: error.message };
    }
}

export async function listSessionsByUser(serverUserUuid, limit = 50) {
    try {
        return await window.electronAPI.sshSessionListByUser(serverUserUuid, limit);
    } catch (error) {
        console.error('获取会话列表失败:', error);
        return { success: false, error: error.message };
    }
}

export async function getBootsByUser(serverUserUuid) {
    try {
        return await window.electronAPI.sshSessionBootsByUser(serverUserUuid);
    } catch (error) {
        console.error('获取开机分组失败:', error);
        return { success: false, error: error.message };
    }
}

export async function deleteSession(id) {
    try {
        return await window.electronAPI.sshSessionDelete(id);
    } catch (error) {
        console.error('删除会话失败:', error);
        return { success: false, error: error.message };
    }
}

export async function cleanupSessions(keepCount = 200) {
    try {
        return await window.electronAPI.sshSessionCleanup(keepCount);
    } catch (error) {
        console.error('清理会话失败:', error);
        return { success: false, error: error.message };
    }
}