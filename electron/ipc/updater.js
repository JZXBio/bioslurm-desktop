// electron/ipc/updater.js
import { app, BrowserWindow, ipcMain } from 'electron';
import electronUpdater from 'electron-updater';
import fs from 'fs';
import path from 'path';

const { autoUpdater } = electronUpdater;

export const DEFAULT_UPDATE_URL = 'https://github.com/JZXBio/bioslurm-desktop/releases/latest/download';
const CONFIG_FILE = 'updater.json';

let initialized = false;
let state = {
    version: '',
    feedUrl: DEFAULT_UPDATE_URL,
    status: 'idle',
    packaged: false,
    info: null,
    progress: null,
    error: '',
};

function configPath() {
    return path.join(app.getPath('userData'), CONFIG_FILE);
}

function normalizeUrl(value) {
    const url = String(value || '').trim();
    if (!/^https?:\/\//i.test(url)) return '';
    return url.replace(/\/+$/, '').replace(/\/latest\.yml$/i, '');
}

function loadFeedUrl() {
    try {
        const parsed = JSON.parse(fs.readFileSync(configPath(), 'utf8'));
        return normalizeUrl(parsed.feedUrl) || DEFAULT_UPDATE_URL;
    } catch {
        return DEFAULT_UPDATE_URL;
    }
}

function saveFeedUrl(feedUrl) {
    fs.mkdirSync(path.dirname(configPath()), { recursive: true });
    fs.writeFileSync(configPath(), JSON.stringify({ feedUrl }, null, 2), 'utf8');
}

function broadcast() {
    const payload = getState();
    for (const win of BrowserWindow.getAllWindows()) {
        if (win && !win.isDestroyed()) win.webContents.send('updater:status', payload);
    }
}

function setState(patch) {
    state = { ...state, ...patch, version: app.getVersion(), packaged: app.isPackaged };
    broadcast();
}

function getState() {
    return {
        ...state,
        version: app.getVersion(),
        packaged: app.isPackaged,
        defaultFeedUrl: DEFAULT_UPDATE_URL,
    };
}

function applyFeedUrl() {
    if (!app.isPackaged) return false;
    autoUpdater.setFeedURL({ provider: 'generic', url: state.feedUrl });
    return true;
}

function initUpdater() {
    if (initialized) return;
    initialized = true;
    state.feedUrl = loadFeedUrl();
    state.version = app.getVersion();
    state.packaged = app.isPackaged;

    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = true;
    applyFeedUrl();

    autoUpdater.on('checking-for-update', () => setState({ status: 'checking', error: '', progress: null }));
    autoUpdater.on('update-available', (info) => setState({ status: 'available', info, error: '', progress: null }));
    autoUpdater.on('update-not-available', (info) => setState({ status: 'up-to-date', info, error: '', progress: null }));
    autoUpdater.on('download-progress', (progress) => setState({ status: 'downloading', progress }));
    autoUpdater.on('update-downloaded', (info) => setState({ status: 'downloaded', info, progress: null }));
    autoUpdater.on('error', (error) => setState({ status: 'error', error: error?.message || String(error) }));
}

export function registerUpdaterIpc() {
    app.whenReady().then(() => initUpdater());

    ipcMain.handle('updater:get-state', () => getState());

    ipcMain.handle('updater:set-feed-url', (_event, value) => {
        const feedUrl = normalizeUrl(value);
        if (!feedUrl) return { success: false, error: '更新地址必须是 http/https URL', state: getState() };
        state.feedUrl = feedUrl;
        saveFeedUrl(feedUrl);
        if (app.isPackaged) applyFeedUrl();
        setState({ status: 'idle', error: '', info: null, progress: null });
        return { success: true, state: getState() };
    });

    ipcMain.handle('updater:check', async () => {
        initUpdater();
        if (!app.isPackaged) {
            return { success: false, error: '开发模式不检查更新，请使用打包后的安装包测试', state: getState() };
        }
        try {
            applyFeedUrl();
            setState({ status: 'checking', error: '', info: null, progress: null });
            const result = await autoUpdater.checkForUpdates();
            return { success: true, state: getState(), result: result?.updateInfo || null };
        } catch (error) {
            setState({ status: 'error', error: error?.message || String(error) });
            return { success: false, error: error?.message || String(error), state: getState() };
        }
    });

    ipcMain.handle('updater:download', async () => {
        initUpdater();
        try {
            setState({ status: 'downloading', error: '', progress: null });
            await autoUpdater.downloadUpdate();
            return { success: true, state: getState() };
        } catch (error) {
            setState({ status: 'error', error: error?.message || String(error) });
            return { success: false, error: error?.message || String(error), state: getState() };
        }
    });

    ipcMain.handle('updater:install', () => {
        initUpdater();
        try {
            setImmediate(() => autoUpdater.quitAndInstall(false, true));
            return { success: true };
        } catch (error) {
            return { success: false, error: error?.message || String(error) };
        }
    });
}
