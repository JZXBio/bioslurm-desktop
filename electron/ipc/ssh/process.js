// electron/ipc/ssh/process.js
import { ipcMain } from 'electron';
import {
    checkProcess,
    killProcess,
    killProcessByExecId,
    getRunningProcesses,
    getProcessStderr,
    getProcessExitCode,
    getProcessByPid,
} from '../../services/ssh/SSHCommandExecutor.js';

export function registerSshProcessIpc() {

    // 检查进程是否存在
    ipcMain.handle('ssh:check-process', async (event, pid) => {
        if (!pid) return { success: true, exists: false };
        try {
            const exists = await checkProcess(pid);
            return { success: true, exists };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 杀死进程
    ipcMain.handle('ssh:kill-process', async (event, pid) => {
        if (!pid) return { success: false, error: '无效 PID' };
        try {
            await killProcess(pid);
            return { success: true, message: `进程 ${pid} 已杀死` };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 通过 execId 杀死进程
    ipcMain.handle('ssh:kill-exec', async (event, execId) => {
        try {
            const result = await killProcessByExecId(execId);
            return result;
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 获取运行中的进程列表 (调试用)
    ipcMain.handle('ssh:get-running-processes', () => {
        return { success: true, processes: getRunningProcesses() };
    });

    // 🔥 根据 execId 获取进程的 stderr
    ipcMain.handle('ssh:get-process-stderr', async (event, execId) => {
        if (!execId) {
            return { success: false, error: 'execId 不能为空' };
        }
        try {
            const stderr = getProcessStderr(execId);
            return { success: true, stderr: stderr || '' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 🔥 根据 execId 获取进程的退出码
    ipcMain.handle('ssh:get-process-exitcode', async (event, execId) => {
        if (!execId) {
            return { success: false, error: 'execId 不能为空' };
        }
        try {
            const exitCode = getProcessExitCode(execId);
            if (exitCode !== null) {
                return { success: true, exitCode };
            }
            return { success: false, error: '未找到进程退出码' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 🔥 根据 PID 获取进程信息
    ipcMain.handle('ssh:get-process-by-pid', async (event, pid) => {
        if (!pid) {
            return { success: false, error: 'PID 不能为空' };
        }
        try {
            const processInfo = getProcessByPid(pid);
            if (processInfo) {
                return { success: true, process: processInfo };
            }
            return { success: false, error: '进程不存在' };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}