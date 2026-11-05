// electron/ipc/localCodeFileHistory/index.js
import { ipcMain } from 'electron';
import {
    createCodeLocalfileEvent,
    listCodeLocalfileEvents,
    countCodeLocalfileEvents,
    getCodeLocalfileEventWithContent,
    deleteCodeLocalfileEvent,
    clearCodeLocalfileEvents,
    CODE_LOCALFILE_EVENT_SOURCE,
} from '../../services/database/index.js';

export function registerLocalCodeFileHistoryIpc() {
    console.log('🔌 注册本地代码文件历史版本 IPC 处理器...');

    // ============================================================
    // 创建一条事件
    // ============================================================
    ipcMain.handle('code-localfile-history:create', async (event, payload) => {
        try {
            const {
                filePath,
                content,
                source = CODE_LOCALFILE_EVENT_SOURCE.SAVE,
                label = '',
            } = payload || {};

            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }
            if (typeof content !== 'string') {
                return { success: false, error: 'content 必须是字符串' };
            }

            const id = await createCodeLocalfileEvent({
                filePath,
                content,
                source,
                label,
            });

            return { success: true, id };
        } catch (error) {
            console.error('❌ [code-localfile-history:create] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 列出某文件的历史事件
    // ============================================================
    ipcMain.handle('code-localfile-history:list', async (event, payload) => {
        try {
            const { filePath } = payload || {};
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }
            const records = await listCodeLocalfileEvents(filePath);
            return { success: true, records };
        } catch (error) {
            console.error('❌ [code-localfile-history:list] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 统计某文件的历史数量
    // ============================================================
    ipcMain.handle('code-localfile-history:count', async (event, payload) => {
        try {
            const { filePath } = payload || {};
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }
            const count = await countCodeLocalfileEvents(filePath);
            return { success: true, count };
        } catch (error) {
            console.error('❌ [code-localfile-history:count] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 取单条 event + content
    // ============================================================
    ipcMain.handle('code-localfile-history:get', async (event, id) => {
        try {
            if (!id) {
                return { success: false, error: 'id 不能为空' };
            }
            const record = await getCodeLocalfileEventWithContent(id);
            if (!record) {
                return { success: false, error: '历史记录不存在' };
            }
            return { success: true, record };
        } catch (error) {
            console.error('❌ [code-localfile-history:get] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 删除单条
    // ============================================================
    ipcMain.handle('code-localfile-history:delete', async (event, id) => {
        try {
            if (!id) {
                return { success: false, error: 'id 不能为空' };
            }
            await deleteCodeLocalfileEvent(id);
            return { success: true };
        } catch (error) {
            console.error('❌ [code-localfile-history:delete] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    // ============================================================
    // 清空某文件全部
    // ============================================================
    ipcMain.handle('code-localfile-history:clear', async (event, payload) => {
        try {
            const { filePath } = payload || {};
            if (!filePath) {
                return { success: false, error: 'filePath 不能为空' };
            }
            await clearCodeLocalfileEvents(filePath);
            return { success: true };
        } catch (error) {
            console.error('❌ [code-localfile-history:clear] 失败:', error);
            return { success: false, error: error.message };
        }
    });

    console.log('✅ 本地代码文件历史版本 IPC 注册完成');
}