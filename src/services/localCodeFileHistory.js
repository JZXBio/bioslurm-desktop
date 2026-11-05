// src/services/localCodeFileHistory.js

// ============================================================
// source 常量
// ============================================================
export const CODE_LOCALFILE_HISTORY_SOURCE = {
    INITIAL: 'initial',
    SAVE: 'save',
    PRE_RESTORE: 'pre-restore',
    RESTORE: 'restore',
};

// ============================================================
// 创建一条历史
// ============================================================
export async function createLocalFileHistory(payload) {
    try {
        return await window.electronAPI.codeLocalfileHistoryCreate(payload);
    } catch (error) {
        console.error('创建本地文件历史失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// 列出某文件全部历史（不含 content）
// ============================================================
export async function listLocalFileHistory(filePath) {
    try {
        return await window.electronAPI.codeLocalfileHistoryList({ filePath });
    } catch (error) {
        console.error('列出本地文件历史失败:', error);
        return { success: false, error: error.message, records: [] };
    }
}

// ============================================================
// 统计某文件历史数量（轻量）
// ============================================================
export async function countLocalFileHistory(filePath) {
    try {
        return await window.electronAPI.codeLocalfileHistoryCount({ filePath });
    } catch (error) {
        console.error('统计本地文件历史失败:', error);
        return { success: false, error: error.message, count: 0 };
    }
}

// ============================================================
// 取单条完整内容（含 content）
// ============================================================
export async function getLocalFileHistoryContent(id) {
    try {
        return await window.electronAPI.codeLocalfileHistoryGet(id);
    } catch (error) {
        console.error('获取本地文件历史内容失败:', error);
        return { success: false, error: error.message, record: null };
    }
}

// ============================================================
// 删除单条
// ============================================================
export async function deleteLocalFileHistory(id) {
    try {
        return await window.electronAPI.codeLocalfileHistoryDelete(id);
    } catch (error) {
        console.error('删除本地文件历史失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// 清空某文件全部历史
// ============================================================
export async function clearLocalFileHistory(filePath) {
    try {
        return await window.electronAPI.codeLocalfileHistoryClear({ filePath });
    } catch (error) {
        console.error('清空本地文件历史失败:', error);
        return { success: false, error: error.message };
    }
}