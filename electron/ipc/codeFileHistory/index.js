// electron/ipc/codeFileHistory/index.js
import { ipcMain } from 'electron';
import {
    createCodeFileEvent,
    listCodeFileEvents,
    countCodeFileEvents,
    getCodeFileEventWithContent,
    deleteCodeFileEvent,
    clearCodeFileEvents,
    CODE_FILE_EVENT_SOURCE,
} from '../../services/database/index.js';

export function registerCodeFileHistoryIpc() {
    console.log('🔌 注册代码文件历史版本 IPC 处理器...');

    // ============================================================
    // 创建一条事件
    // ============================================================
    ipcMain.handle('code-file-history:create', async (event, payload) => {
        try {
            const {
                serverUserUuid,
                filePath,
                content,
                source = CODE_FILE_EVENT_SOURCE.SAVE,
                label = '',
            } = payload || {};

            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }
            if (typeof content !== 'string') {
                return { success: false, error: 'content 必须是字符串' };
            }

            const id = await createCodeFileEvent({
                serverUserUuid,
                filePath,
                content,
                source,
                label,
            });

            return { success: true, id };
        } catch (error) {
            console.error('❌ [code-file-history:create] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 列出某文件的历史事件
    // ============================================================
    ipcMain.handle('code-file-history:list', async (event, payload) => {
        try {
            const { serverUserUuid, filePath } = payload || {};

            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }

            const records = await listCodeFileEvents(serverUserUuid, filePath);
            return { success: true, records };
        } catch (error) {
            console.error('❌ [code-file-history:list] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 🔥 统计某文件的历史数量
    // ============================================================
    ipcMain.handle('code-file-history:count', async (event, payload) => {
        try {
            const { serverUserUuid, filePath } = payload || {};

            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }

            const count = await countCodeFileEvents(serverUserUuid, filePath);
            return { success: true, count };
        } catch (error) {
            console.error('❌ [code-file-history:count] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 取单条 event + content
    // ============================================================
    ipcMain.handle('code-file-history:get', async (event, id) => {
        try {
            if (!id) {
                return { success: false, error: 'id 不能为空' };
            }
            const record = await getCodeFileEventWithContent(id);
            if (!record) {
                return { success: false, error: '历史记录不存在' };
            }
            return { success: true, record };
        } catch (error) {
            console.error('❌ [code-file-history:get] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 删除单条
    // ============================================================
    ipcMain.handle('code-file-history:delete', async (event, id) => {
        try {
            if (!id) {
                return { success: false, error: 'id 不能为空' };
            }
            await deleteCodeFileEvent(id);
            return { success: true };
        } catch (error) {
            console.error('❌ [code-file-history:delete] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 清空某文件全部
    // ============================================================
    ipcMain.handle('code-file-history:clear', async (event, payload) => {
        try {
            const { serverUserUuid, filePath } = payload || {};

            if (!serverUserUuid) {
                return { success: false, error: 'serverUserUuid 不能为空' };
            }
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }

            await clearCodeFileEvents(serverUserUuid, filePath);
            return { success: true };
        } catch (error) {
            console.error('❌ [code-file-history:clear] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 代码文件历史版本 IPC 注册完成');
}