// electron/ipc/ssh/exec.js
import { ipcMain } from 'electron';
import { executeCommand } from '../../services/ssh/SSHCommandExecutor.js';

export function registerSshExecIpc() {

    // 🔥 同步命令执行（支持 stdin）
    //    handler 签名：(event, command, stdin)
    //    stdin 为可选字符串；传入后会被写到远端 child process 的 stdin
    ipcMain.handle('ssh:exec', async (event, command, stdin, options = {}) => {
        try {
            const timeout = Number(options?.timeout);
            const result = await executeCommand(command, {
                background: false,
                stdin,
                ...(Number.isFinite(timeout) && timeout > 0 ? { timeout } : {}),
            });
            return result;
        } catch (error) {
            return {
                success: false,
                error: error.message,
                stdout: '',
                stderr: '',
                code: -1,
            };
        }
    });

    // 后台命令执行
    ipcMain.handle('ssh:exec-background', async (event, command) => {
        try {
            const result = await executeCommand(command, { background: true, timeout: 60000 });
            return result;
        } catch (error) {
            return {
                success: false,
                error: error.message,
                pid: null,
                execId: null,
            };
        }
    });
}