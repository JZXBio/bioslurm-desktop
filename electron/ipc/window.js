// electron/ipc/window.js
import fs from 'fs';
import path from 'path';
import { app, ipcMain } from 'electron';

let mainWindow = null;

export function setMainWindow(window) {
    mainWindow = window;
}

export function getMainWindow() {
    return mainWindow;
}

function windowStateLogPath() {
    try {
        return path.join(app.getPath('userData'), 'window-state.log');
    } catch {
        return '';
    }
}

function buildWindowState(win, event, extra = {}) {
    let size = [0, 0];
    let contentSize = [0, 0];
    try { size = win.getSize(); } catch { /* ignore */ }
    try { contentSize = win.getContentSize(); } catch { /* ignore */ }
    return {
        time: new Date().toISOString(),
        event,
        isMaximized: !!win?.isMaximized?.(),
        isFullScreen: !!win?.isFullScreen?.(),
        isMinimized: !!win?.isMinimized?.(),
        isVisible: !!win?.isVisible?.(),
        width: size[0],
        height: size[1],
        contentWidth: contentSize[0],
        contentHeight: contentSize[1],
        ...extra,
    };
}

export function recordWindowState(win, event, extra = {}) {
    const target = win || mainWindow;
    if (!target || target.isDestroyed?.()) return null;
    const payload = buildWindowState(target, event, extra);
    const logPath = windowStateLogPath();
    if (logPath) {
        try {
            fs.appendFileSync(logPath, `${JSON.stringify(payload)}\n`, 'utf8');
        } catch { /* ignore log failures */ }
    }
    try {
        if (!target.webContents?.isDestroyed?.()) {
            target.webContents.send('window:state-change', payload);
        }
    } catch { /* ignore */ }
    return payload;
}

export function registerWindowIpc() {
    ipcMain.handle('window:minimize', () => {
        if (mainWindow) mainWindow.minimize();
    });

    ipcMain.handle('window:maximize', () => {
        if (mainWindow) {
            recordWindowState(mainWindow, 'maximize-click', {
                beforeMaximized: mainWindow.isMaximized(),
            });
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

    ipcMain.handle('window:get-state', () => (
        mainWindow && !mainWindow.isDestroyed()
            ? buildWindowState(mainWindow, 'get-state')
            : null
    ));

    ipcMain.handle('window:log-event', (_event, label, extra = {}) => {
        return recordWindowState(mainWindow, `renderer:${String(label || '')}`, extra && typeof extra === 'object' ? extra : {});
    });

    ipcMain.handle('window:get-log-path', () => windowStateLogPath());
}
