// src/services/codeFileHistory.js

// ============================================================
// source 常量
// ============================================================
export const CODE_FILE_HISTORY_SOURCE = {
    INITIAL: 'initial',
    SAVE: 'save',
    PRE_RESTORE: 'pre-restore',
};

// ============================================================
// 创建一条历史
// ============================================================
export async function createFileHistory(payload) {
    try {
        return await window.electronAPI.codeFileHistoryCreate(payload);
    } catch (error) {
        console.error('创建文件历史失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// 列出某文件全部历史（不含 content）
// ============================================================
export async function listFileHistory(serverUserUuid, filePath) {
    try {
        return await window.electronAPI.codeFileHistoryList({
            serverUserUuid,
            filePath,
        });
    } catch (error) {
        console.error('列出文件历史失败:', error);
        return { success: false, error: error.message, records: [] };
    }
}

// ============================================================
// 🔥 统计某文件历史数量（轻量）
// ============================================================
export async function countFileHistory(serverUserUuid, filePath) {
    try {
        return await window.electronAPI.codeFileHistoryCount({
            serverUserUuid,
            filePath,
        });
    } catch (error) {
        console.error('统计文件历史失败:', error);
        return { success: false, error: error.message, count: 0 };
    }
}

// ============================================================
// 取单条完整内容（含 content）
// ============================================================
export async function getFileHistoryContent(id) {
    try {
        return await window.electronAPI.codeFileHistoryGet(id);
    } catch (error) {
        console.error('获取文件历史内容失败:', error);
        return { success: false, error: error.message, record: null };
    }
}

// ============================================================
// 删除单条
// ============================================================
export async function deleteFileHistory(id) {
    try {
        return await window.electronAPI.codeFileHistoryDelete(id);
    } catch (error) {
        console.error('删除文件历史失败:', error);
        return { success: false, error: error.message };
    }
}

// ============================================================
// 清空某文件全部历史
// ============================================================
export async function clearFileHistory(serverUserUuid, filePath) {
    try {
        return await window.electronAPI.codeFileHistoryClear({
            serverUserUuid,
            filePath,
        });
    } catch (error) {
        console.error('清空文件历史失败:', error);
        return { success: false, error: error.message };
    }
}