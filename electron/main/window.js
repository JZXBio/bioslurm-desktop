// electron/main/window.js
import { BrowserWindow, shell, app, protocol, net } from 'electron';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { recordWindowState, setMainWindow } from '../ipc/window.js';
import { setMainWindowRef } from '../ipc/terminal.js';
import { getSlotNo } from '../services/windowPool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================
// 🔥 注册壁纸自定义协议：bioslurm-wallpaper://
// ============================================================
protocol.registerSchemesAsPrivileged([
    {
        scheme: 'bioslurm-wallpaper',
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            stream: true,
        },
    },
]);

// ============================================================
// 窗口标题：站点名称 · IP（断开连接时用 BioSlurm #N 兜底）
// 任务栏缩略图、Alt+Tab、不合并时的按钮文字都取这个标题
// ============================================================
const MAX_TITLE_LENGTH = 48;

function truncateTitle(value, max = MAX_TITLE_LENGTH) {
    const text = String(value || '');
    return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function buildTitle(serverName = '', serverHost = '') {
    const name = String(serverName || '').trim();
    const host = String(serverHost || '').trim();
    const label = name && host && name !== host ? `${name} · ${host}` : (name || host);
    if (label) return truncateTitle(label);

    const n = getSlotNo();
    return n ? `BioSlurm #${n}` : 'BioSlurm';
}

export function setWindowStatus(_state, serverName, serverHost) {
    // Connection state is intentionally not part of the title. The window is
    // identified by site name + IP; while disconnected it falls back to #N.
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win || win.isDestroyed()) continue;
        try { win.setTitle(buildTitle(serverName, serverHost)); } catch {}
    }
}

export function createWindow() {
    const isWindows = process.platform === 'win32';
    // ============================================================
    // 拦截自定义协议，读取本地壁纸文件
    // ============================================================
    protocol.handle('bioslurm-wallpaper', (request) => {
        try {
            // request.url 类似：bioslurm-wallpaper://local/?path=C%3A%2FUsers%2F...
            const urlObj = new URL(request.url);
            let filePath = urlObj.searchParams.get('path');

            if (!filePath) {
                return new Response('Bad Request', { status: 400 });
            }

            // 确保使用 file:// 协议去 fetch 它
            return net.fetch(pathToFileURL(filePath).toString());
        } catch (e) {
            console.error('❌ [wallpaper] 读取文件失败:', e);
            return new Response('Not found', { status: 404 });
        }
    });

    const mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        minWidth: 800,
        minHeight: 600,
        frame: false,
        titleBarStyle: 'hidden',
        show: false,
        // Windows 上隐藏窗口调用 maximize() 仍会显示窗口并播放最大化动画。
        // 先保持完全透明，等最大化后的尺寸和首帧稳定，再恢复不透明度，
        // 避免启动时先闪出一个 1200x800 的小窗口。
        ...(isWindows ? { opacity: 0 } : {}),
        title: buildTitle(),
        backgroundColor: '#1e1e1e',
        icon: path.join(__dirname, '../../public', 'favicon.ico'),
        webPreferences: {
            preload: path.join(__dirname, '../preload/index.js'),
            nodeIntegration: false,
            contextIsolation: true,
        },
    });

    if (isWindows) {
        try { mainWindow.setOpacity(0); } catch { /* ignore */ }
    }

    // 防止页面 <title> 把主进程设置的标题顶掉
    mainWindow.on('page-title-updated', (event) => {
        event.preventDefault();
    });

    setMainWindow(mainWindow);
    setMainWindowRef(mainWindow);

    // 🔥 拦截主 frame 导航
    mainWindow.webContents.on('will-navigate', (event, url) => {
        if (isInternalUrl(url)) return;
        event.preventDefault();
        handleExternal(url);
    });

    // 🔥 拦截 iframe 内导航
    mainWindow.webContents.on('will-frame-navigate', (event) => {
        const url = event.url;
        if (isInternalUrl(url)) return;
        event.preventDefault();
        handleExternal(url);
    });

    // 🔥 拦截 window.open
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        handleExternal(url);
        return { action: 'deny' };
    });

    if (app.isPackaged) {
        mainWindow.loadFile(path.join(__dirname, '../../dist', 'index.html'));
    } else {
        mainWindow.loadURL('http://localhost:5173');
        mainWindow.webContents.openDevTools();
    }

    let resizeLogTimer = null;
    let revealTimer = null;
    let startupRevealed = !isWindows;

    const revealStartupWindow = () => {
        if (startupRevealed || mainWindow.isDestroyed()) return;
        startupRevealed = true;
        if (revealTimer) {
            clearTimeout(revealTimer);
            revealTimer = null;
        }
        try { mainWindow.setOpacity(1); } catch { /* ignore */ }
        try { mainWindow.focus(); } catch { /* ignore */ }
        recordWindowState(mainWindow, 'startup-revealed');
    };

    const scheduleStartupReveal = (delayMs = 150) => {
        if (startupRevealed || mainWindow.isDestroyed()) return;
        if (revealTimer) clearTimeout(revealTimer);
        revealTimer = setTimeout(revealStartupWindow, delayMs);
    };

    for (const eventName of ['maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen', 'minimize']) {
        mainWindow.on(eventName, () => recordWindowState(mainWindow, eventName));
    }
    mainWindow.on('resize', () => {
        if (resizeLogTimer) clearTimeout(resizeLogTimer);
        resizeLogTimer = setTimeout(() => {
            resizeLogTimer = null;
            recordWindowState(mainWindow, 'resize');
        }, 300);
    });
    mainWindow.on('closed', () => {
        if (resizeLogTimer) clearTimeout(resizeLogTimer);
        if (revealTimer) {
            clearTimeout(revealTimer);
            revealTimer = null;
        }
    });

    mainWindow.once('ready-to-show', () => {
        if (isWindows) {
            // 最大化过程中尺寸会变化；等最后一次 resize 稳定后再显示窗口。
            mainWindow.on('resize', () => {
                if (!startupRevealed && mainWindow.isMaximized()) {
                    scheduleStartupReveal(150);
                }
            });
            // Fallback if no resize event arrives; a resize will normally
            // reschedule this to a much shorter 150ms delay.
            scheduleStartupReveal(900);
        }
        try { mainWindow.maximize(); } catch { /* ignore */ }
        mainWindow.show();
        mainWindow.focus();
        recordWindowState(mainWindow, 'ready-to-show');
    });

    mainWindow.on('closed', () => {
        setMainWindow(null);
        setMainWindowRef(null);
    });

    return mainWindow;
}

function isInternalUrl(url) {
    if (!url) return true;
    return (
        url.startsWith('http://localhost:5173') ||
        url.startsWith('http://127.0.0.1:5173') ||
        url.startsWith('file://') ||
        url.startsWith('blob:') ||
        url.startsWith('data:') ||
        url.startsWith('bioslurm-wallpaper:') || // 🔥 放行自定义协议
        url === 'about:blank'
    );
}

function isOpenableExternal(url) {
    if (!url) return false;
    return (
        url.startsWith('http://') ||
        url.startsWith('https://')
    );
}

function handleExternal(url) {
    if (isOpenableExternal(url)) {
        try {
            shell.openExternal(url);
        } catch {}
    }
}
