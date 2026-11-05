// electron/modules/localFs/ipc/localFs.js
import { ipcMain } from 'electron';
import {
    listDirectory,
    getSpecialPaths,
    getDrivesAndShortcuts,
    deletePaths,
    createDirectory,
    openInExplorer,
    renamePath,
    readFile,
    writeFile,
    createFile,
    statPath,
} from '../services/LocalFileService.js';

export function registerLocalFsIpc() {
    // 列出本地目录
    ipcMain.handle('local-fs:list', async (event, dirPath) => {
        try {
            return await listDirectory(dirPath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 快捷路径（旧接口）
    ipcMain.handle('local-fs:special-paths', () => {
        try {
            return { success: true, paths: getSpecialPaths() };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 此电脑：磁盘 + 系统快捷路径
    ipcMain.handle('local-fs:drives-and-shortcuts', () => {
        try {
            const data = getDrivesAndShortcuts();
            return { success: true, ...data };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 删除
    ipcMain.handle('local-fs:delete', async (event, paths) => {
        try {
            return await deletePaths(paths);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 新建文件夹
    ipcMain.handle('local-fs:mkdir', async (event, dirPath) => {
        try {
            return await createDirectory(dirPath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 在资源管理器中打开
    ipcMain.handle('local-fs:open', async (event, p) => {
        try {
            openInExplorer(p);
            return { success: true };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 重命名
    ipcMain.handle('local-fs:rename', async (event, oldPath, newPath) => {
        try {
            return await renamePath(oldPath, newPath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 读文件
    ipcMain.handle('local-fs:read-file', async (event, filePath) => {
        try {
            return await readFile(filePath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 写文件
    ipcMain.handle('local-fs:write-file', async (event, filePath, content) => {
        try {
            return await writeFile(filePath, content);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 新建空文件
    ipcMain.handle('local-fs:create-file', async (event, filePath) => {
        try {
            return await createFile(filePath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    // 单文件 stat
    ipcMain.handle('local-fs:stat', async (event, filePath) => {
        try {
            return await statPath(filePath);
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}