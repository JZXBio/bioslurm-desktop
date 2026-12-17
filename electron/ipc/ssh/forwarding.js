// electron/ipc/ssh/forwarding.js
//
// Port-forwarding IPC (local / remote / dynamic SOCKS5). The forwarding core
// lives in services/ssh/forwarding and manages lifecycle/cleanup on its own;
// these handlers only translate IPC calls into results.

import { ipcMain } from 'electron';
import {
    startForward,
    stopForward,
    stopAllForwards,
    listForwards,
} from '../../services/ssh/forwarding/index.js';

export function registerSshForwardingIpc() {
    ipcMain.handle('ssh:forward:list', async () => {
        try {
            return { success: true, forwards: listForwards() };
        } catch (error) {
            return { success: false, error: error.message || '读取端口转发失败' };
        }
    });

    ipcMain.handle('ssh:forward:start', async (_event, rule) => {
        try {
            const forward = await startForward(rule || {});
            return { success: true, forward };
        } catch (error) {
            return { success: false, error: error.message || '启动端口转发失败' };
        }
    });

    ipcMain.handle('ssh:forward:stop', async (_event, id) => {
        try {
            const stopped = await stopForward(id);
            return { success: true, stopped: Boolean(stopped) };
        } catch (error) {
            return { success: false, error: error.message || '停止端口转发失败' };
        }
    });

    ipcMain.handle('ssh:forward:stop-all', async () => {
        try {
            await stopAllForwards();
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message || '停止全部端口转发失败' };
        }
    });
}
