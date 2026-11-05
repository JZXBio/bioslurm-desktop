// electron/ipc/window.js
import { ipcMain } from 'electron';

let mainWindow = null;

export function setMainWindow(window) {
    mainWindow = window;
}

export function getMainWindow() {
    return mainWindow;
}

export function registerWindowIpc() {
    ipcMain.handle('window:minimize', () => {
        if (mainWindow) mainWindow.minimize();
    });

    ipcMain.handle('window:maximize', () => {
        if (mainWindow) {
            if (mainWindow.isMaximized()) {
                mainWindow.unmaximize();
            } else {
                mainWindow.maximize();
            }
        }
    });

    ipcMain.handle('window:close', () => {
        if (mainWindow) mainWindow.close();
    });

    ipcMain.handle('window:isMaximized', () => {
        return mainWindow ? mainWindow.isMaximized() : false;
    });
}