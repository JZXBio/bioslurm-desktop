// electron/ipc/fileSelector.js
import { ipcMain, dialog, app, BrowserWindow } from 'electron';
import path from 'path';
import os from 'os';
import fs from 'fs';

export function registerFileSelectorIpc() {

    // 选择私钥文件（默认打开 ~/.ssh/）
    ipcMain.handle('dialog:select-private-key', async () => {
        const homeDir = os.homedir();
        const sshDir = path.join(homeDir, '.ssh');
        const defaultPath = fs.existsSync(sshDir) ? sshDir : homeDir;

        const result = await dialog.showOpenDialog({
            title: '选择私钥文件',
            properties: ['openFile'],
            defaultPath: defaultPath,
            filters: [
                { name: '所有文件', extensions: ['*'] },
                { name: '私钥文件 (PEM/KEY/PPK)', extensions: ['pem', 'key', 'ppk'] },
            ],
        });

        if (!result.canceled && result.filePaths.length > 0) {
            return { success: true, path: result.filePaths[0] };
        }
        return { success: false, canceled: true };
    });

    // 保存流程文件
    ipcMain.handle('dialog:save-flow-file', async (event, payload = {}) => {
        try {
            const { defaultName = 'bioslurm-flows.bsflow', content = '' } = payload;
            const win = BrowserWindow.getFocusedWindow();
            const options = {
                title: '导出流程文件',
                defaultPath: path.join(app.getPath('documents'), defaultName),
                filters: [
                    { name: 'BioSlurm 流程文件', extensions: ['bsflow'] },
                ],
            };
            const result = win
                ? await dialog.showSaveDialog(win, options)
                : await dialog.showSaveDialog(options);
            if (result.canceled || !result.filePath) return { success: false, canceled: true };
            const targetPath = result.filePath.toLowerCase().endsWith('.bsflow')
                ? result.filePath
                : `${result.filePath}.bsflow`;
            await fs.promises.writeFile(targetPath, content, 'utf8');
            return { success: true, path: targetPath };
        } catch (error) {
            return { success: false, error: error.message || '保存流程文件失败' };
        }
    });

    // 导入内置样例流程
    ipcMain.handle('dialog:load-flow-sample', async () => {
        try {
            const sampleDir = app.isPackaged
                ? path.join(process.resourcesPath, 'flow-samples')
                : path.join(app.getAppPath(), 'resources', 'flow-samples');
            const files = await fs.promises.readdir(sampleDir).catch(() => []);
            const sampleName = files
                .filter((name) => name.toLowerCase().endsWith('.bsflow'))
                .sort()[0];
            if (!sampleName) {
                return { success: false, error: '未找到内置样例流程文件' };
            }
            const samplePath = path.join(sampleDir, sampleName);
            const content = await fs.promises.readFile(samplePath, 'utf8');
            return { success: true, path: samplePath, name: sampleName, content };
        } catch (error) {
            return { success: false, error: error.message || '读取样例流程失败' };
        }
    });

    // 打开流程文件
    ipcMain.handle('dialog:open-flow-file', async () => {
        try {
            const result = await dialog.showOpenDialog({
                title: '导入流程文件',
                properties: ['openFile'],
                filters: [
                    { name: 'BioSlurm 流程文件', extensions: ['bsflow'] },
                ],
            });            if (result.canceled || result.filePaths.length === 0) {
                return { success: false, canceled: true };
            }
            const filePath = result.filePaths[0];
            if (!filePath.toLowerCase().endsWith('.bsflow')) {
                return { success: false, error: '请选择 .bsflow 流程文件' };
            }
            const content = await fs.promises.readFile(filePath, 'utf8');
            return { success: true, path: filePath, content };
        } catch (error) {
            return { success: false, error: error.message || '读取流程文件失败' };
        }
    });
}
