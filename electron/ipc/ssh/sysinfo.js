// electron/ipc/ssh/sysinfo.js
import { ipcMain } from 'electron';
import { 
    getCachedSysInfo, 
    getSysInfo,
    getSysInfoStatus,
    getCurrentAgentMode,   // 🔥 新增
    retryAgentConnection,
    getAgentSwitchState,
    switchToExecMode,
    cancelAgentSwitch,
} from '../../services/ssh/SSHConnectionPool.js';

export function registerSshSysInfoIpc() {
    console.log('🔌 注册系统信息 IPC 处理器...');
    
    // 🔥 获取缓存的系统信息（立即返回）
    ipcMain.handle('ssh:get-sysinfo-cached', async () => {
        const info = getCachedSysInfo();
        const status = getSysInfoStatus();
        if (info) {
            return { success: true, sysInfo: info, status };
        }
        return { success: false, status };
    });
    
    // 🔥 获取系统信息（如果未缓存则等待获取完成）
    ipcMain.handle('ssh:get-sysinfo', async () => {
        try {
            const info = await getSysInfo();
            if (info) {
                return { success: true, sysInfo: info };
            }
            return { success: false, error: '无法获取系统信息' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 🔥 新增：查询当前 agent 模式
    ipcMain.handle('ssh:get-agent-mode', () => {
        return { success: true, mode: getCurrentAgentMode() };
    });

    ipcMain.handle('ssh:retry-agent', async () => {
        return retryAgentConnection();
    });

    ipcMain.handle('ssh:get-agent-switch-state', () => {
        return { success: true, state: getAgentSwitchState() };
    });

    ipcMain.handle('ssh:switch-to-exec', async () => {
        return switchToExecMode();
    });

    ipcMain.handle('ssh:cancel-agent-switch', async () => {
        return cancelAgentSwitch();
    });
    
    console.log('✅ 系统信息 IPC 注册完成');
}