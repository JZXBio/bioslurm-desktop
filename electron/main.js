// electron/main.js
import { app, BrowserWindow, dialog } from 'electron';
import os from 'os';
import path from 'path';
import fs from 'fs';
import { initDatabase, closeDb, markRunningAsPaused, migrateServerCredentials } from './services/database/index.js';
import { createWindow, setWindowStatus } from './main/window.js';
import { registerAllIpc } from './ipc/index.js';
import { disconnectSsh, onConnectionStateChange } from './services/ssh/SSHConnectionPool.js';
import { cleanupTerminals } from './ipc/terminal.js';
import { getAgentClient } from './services/ssh/AgentClient.js';
import {
    getDbPathFromConfig,
    setDbPathInConfig,
    getDefaultProfileDbPath,
} from './services/config.js';
import { acquireSlot, releaseSlot, startHeartbeat } from './services/windowPool.js';

// ============================================================
// 多窗口 / 多 profile
//
// - 不带 --profile：从窗口池取一个槽位；#1 用默认 profile，
//   #2 起用 profiles\window-2、window-3……
// - 带 --profile=名字：使用指定 profile，槽位从 #2 开始
//
// 必须在 requestSingleInstanceLock() 和 app ready 之前设置 userData，
// 否则 Chromium 会继续用默认的 %APPDATA%\BioSlurm，第二个实例起不来。
// ============================================================
function getProfileArg() {
    const args = process.argv.slice(1);
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg.startsWith('--profile=')) return arg.slice('--profile='.length);
        if (arg === '--profile' && args[i + 1]) return args[i + 1];
    }
    return '';
}

const PROFILE_RE = /^[a-zA-Z0-9_-]{1,32}$/;

function useProfile(name) {
    const dir = path.join(app.getPath('appData'), app.getName(), 'profiles', name);
    fs.mkdirSync(dir, { recursive: true });
    app.setPath('userData', dir);
    console.log(`🪟 使用 profile: ${name} → ${dir}`);
    return { name, isDefault: false };
}

const explicitProfile = getProfileArg();
let currentProfile = { name: '', isDefault: true };
let slot = null;

if (explicitProfile) {
    if (!PROFILE_RE.test(explicitProfile)) {
        console.error(`❌ 非法 profile 名: ${explicitProfile}`);
        app.exit(1);
    } else {
        currentProfile = useProfile(explicitProfile);
    }
} else {
    // 默认窗口可以拿 #1；#1 被占用时自动拿 #2、#3……
    slot = acquireSlot({ start: 1 });
    if (slot === null) {
        dialog.showErrorBox('无法打开窗口', '没有可用的窗口槽位，请重启 BioSlurm 后再试。');
        app.exit(1);
    } else if (slot > 1) {
        currentProfile = useProfile(`window-${slot}`);
    }
}

// 所有实例默认共用默认实例的数据库；路径和文件名不变。
// 默认实例如果改过 dbPath，新实例跟随它。
if (!currentProfile.isDefault && !getDbPathFromConfig()) {
    const sharedDbPath = getDefaultProfileDbPath();
    setDbPathInConfig(sharedDbPath);
    console.log('🗄️ 共享数据库:', sharedDbPath);
}

// 连接状态 → 窗口标题（标题里的编号来自窗口池）
onConnectionStateChange(({ state, serverName, serverHost }) => {
    setWindowStatus(state, serverName, serverHost);
    if (state === 'connected') {
        setTimeout(() => {
            import('./modules/run/index.js')
                .then((mod) => mod.recoverRunsOnStartup?.())
                .catch(() => {});
        }, 1500);
    }
});

// ============================================================
// 🔥 系统版本检查
//   - 在主进程最早执行，不满足直接弹窗退出
//   - Windows：Win10 以下拒绝
//   - macOS：10.15 以下拒绝
// ============================================================
function checkSystemVersion() {
    // ---------- Windows ----------
    if (process.platform === 'win32') {
        const release = os.release();          // 例如 "10.0.19045"
        const parts = release.split('.');
        const major = parseInt(parts[0], 10);
        const minor = parseInt(parts[1], 10) || 0;
        const build = parseInt(parts[2], 10) || 0;

        // 6.2 = Win8, 6.3 = Win8.1, 10.0 = Win10/11
        const isTooOld =
            major < 10 ||
            (major === 6) ||
            (major === 10 && minor === 0 && build < 17763);

        if (isTooOld) {
            dialog.showErrorBox(
                '系统版本过低',
                `BioSlurm 需要 Windows 10 1809 或更高版本。\n\n` +
                `当前系统版本：${release}\n` +
                `请升级系统后重试。`
            );
            app.exit(0);
            return false;
        }
        return true;
    }

    // ---------- macOS ----------
    if (process.platform === 'darwin') {
        const release = os.release();          // Darwin 版本，例如 "19.6.0"
        const major = parseInt(release.split('.')[0], 10);

        // Darwin 19 = macOS 10.15 (Catalina)
        // Darwin 18 = macOS 10.14 (Mojave) —— 太老
        if (major < 19) {
            dialog.showErrorBox(
                '系统版本过低',
                `BioSlurm 需要 macOS 10.15 (Catalina) 或更高版本。\n\n` +
                `请升级系统后重试。`
            );
            app.exit(0);
            return false;
        }
        return true;
    }

    // ---------- Linux：不检查 ----------
    return true;
}

// 先做系统检查，不通过直接退出
if (!checkSystemVersion()) {
    // app.exit(0) 已经在 checkSystemVersion 里调用，这里不再继续
} else {

    // ============================================================
    // 🔥 单实例锁
    //   - 第一个实例拿到锁 → 正常启动
    //   - 第二个实例拿不到锁 → 立即退出，并把已有窗口带到前台
    // ============================================================
    const gotTheLock = app.requestSingleInstanceLock();

    if (!gotTheLock) {
        if (slot !== null) releaseSlot();
        app.quit();
    } else {
        // 显式 --profile 的实例在拿到锁之后再领编号，避免白占槽位
        if (slot === null) {
            slot = acquireSlot({ start: 2, profile: currentProfile.name });
        }
        startHeartbeat();

        // 第一个实例：监听 second-instance 事件，聚焦已有窗口
        app.on('second-instance', (event, commandLine, workingDirectory) => {
            const win = BrowserWindow.getAllWindows()[0];
            if (win) {
                if (win.isMinimized()) win.restore();
                win.focus();
            }
        });

        // ============ 注册所有 IPC ============
        registerAllIpc();

        // ============ 应用生命周期 ============
        app.whenReady().then(() => {
            initDatabase();
            migrateServerCredentials().catch((error) => {
                console.warn('[credentials] 启动迁移失败:', error.message);
            });
            createWindow();
        });

        app.on('window-all-closed', () => {
            disconnectSsh();
            cleanupTerminals();
            if (process.platform !== 'darwin') {
                app.quit();
            }
        });

        app.on('activate', () => {
            if (BrowserWindow.getAllWindows().length === 0) {
                createWindow();
            }
        });

        // ============ 🔥 崩溃日志（只记录，不自动处理） ============
        app.on('render-process-gone', (event, webContents, details) => {
            console.error('💥 render-process-gone:', details);
        });

        app.on('child-process-gone', (event, details) => {
            console.error('💥 child-process-gone:', details);
        });

        // ============ 退出前：标记未完成传输为 paused ============
        let isQuitting = false;

        app.on('before-quit', async (event) => {
            cleanupTerminals();

            if (isQuitting) return;
            event.preventDefault();
            isQuitting = true;

            // ============================================================
            // 🔥 通知 agent 关闭所有 pty + 退出
            //   关软件时不让 agent 等 5 分钟
            // ============================================================
            try {
                const agent = getAgentClient();
                if (agent.isReady()) {
                    console.log('🔌 关软件：通知 agent 关闭所有 pty 并退出');
                    await agent.request('pty.closeAll', {}, 3000).catch(() => {});
                    await agent.request('shutdown', {}, 3000).catch(() => {});
                }
            } catch (e) {
                console.warn('⚠️ 通知 agent 退出失败:', e.message);
            }

            try {
                await markRunningAsPaused();
                console.log('✅ 传输任务已标记暂停');
            } catch (e) {
                console.error('⚠️ 标记传输任务暂停失败:', e.message);
            }

            // 真正退出前再释放槽位，避免旧进程还在收尾时新窗口抢同一个 profile
            releaseSlot();
            app.quit();
        });

        // 数据库放在真正退出时关闭：
        // before-quit 里 markRunningAsPaused() 还需要用数据库，不能提前 closeDb
        app.on('will-quit', () => {
            closeDb();
        });

        // ============ 错误处理 ============
        process.on('uncaughtException', (error) => {
            console.error('Uncaught Exception:', error);
        });

        process.on('unhandledRejection', (reason) => {
            console.error('Unhandled Rejection:', reason);
        });
    }
}