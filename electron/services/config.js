// electron/services/config.js
import fs from 'fs';
import os from 'os';
import path from 'path';
import { randomUUID } from 'crypto';
import { app } from 'electron';

const CONFIG_FILE = 'config.json';

// 默认时区（回退值）；未配置时优先使用当前系统的时区
const FALLBACK_TIMEZONE = 'Asia/Shanghai';

// 默认终端 shell 设置
const DEFAULT_TERMINAL_SHELL = {
    mode: 'auto',
    forcePath: '',
    forceType: '',
    launchMode: 'agent',
};

export function getConfigPath() {
    return path.join(app.getPath('userData'), CONFIG_FILE);
}

export function readConfig() {
    try {
        const configPath = getConfigPath();
        if (fs.existsSync(configPath)) {
            const content = fs.readFileSync(configPath, 'utf8');
            return JSON.parse(content);
        }
    } catch (error) {
        console.warn('⚠️ 读取配置失败:', error.message);
    }
    return {};
}

export function writeConfig(config) {
    try {
        const configPath = getConfigPath();
        const dir = path.dirname(configPath);
        if (!fs.existsSync(dir)) {
            fs.mkdirSync(dir, { recursive: true });
        }
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2), 'utf8');
        return true;
    } catch (error) {
        console.error('❌ 写入配置失败:', error.message);
        return false;
    }
}

// ============================================================
// 客户端实例 ID
//
// 用途：远端 agent 按客户端隔离（~/.bioslurm/instances/<clientId>/）。
// 多人共用同一个远端账号时，各自 clientId 不同，互不覆盖、互不 kill。
// 每份安装一个，持久化在 config.json，重连时靠它找回自己的 agent。
// ============================================================
const CLIENT_ID_RE = /^[a-zA-Z0-9_-]{8,64}$/;

function normalizeDir(dir) {
    const s = String(dir || '');
    return process.platform === 'win32' ? s.toLowerCase() : s;
}

export function getClientId() {
    const config = readConfig();
    const host = os.hostname();
    const dataDir = app.getPath('userData');

    const idOk = typeof config.clientId === 'string' && CLIENT_ID_RE.test(config.clientId);
    const sameHost = config.clientHost === host;
    const sameDataDir = normalizeDir(config.clientDataDir) === normalizeDir(dataDir);
    const hasIdentity = typeof config.clientHost === 'string' && typeof config.clientDataDir === 'string';

    // 旧版本只有 clientId，没有 host/dir：补上并沿用原 ID，
    // 避免升级后远端 instances 目录换掉、旧 agent 变成孤儿。
    if (idOk && !hasIdentity) {
        config.clientHost = host;
        config.clientDataDir = dataDir;
        writeConfig(config);
        return config.clientId;
    }

    // 正常情况：ID、机器、userData 目录都没变，直接复用。
    // 复制 profile / 拷贝到另一台电脑时目录或 hostname 会变，重新生成，
    // 避免两个实例共用同一个远端 instances 目录。
    if (idOk && sameHost && sameDataDir) {
        return config.clientId;
    }

    const id = randomUUID().replace(/-/g, '').slice(0, 16);
    config.clientId = id;
    config.clientHost = host;
    config.clientDataDir = dataDir;
    if (!writeConfig(config)) {
        console.warn('⚠️ 客户端 ID 写入配置失败，本次使用临时 ID:', id);
    }
    console.log(`🆔 生成客户端实例 ID: ${id} (${host})`);
    return id;
}

// ============================================================
// 默认实例（%APPDATA%\<appName>）的数据库路径
// 所有 profile 默认共用这个文件；如果默认实例改过 dbPath，以它为准。
// ============================================================
export function getDefaultProfileDbPath() {
    const defaultDir = path.join(app.getPath('appData'), app.getName());
    try {
        const p = path.join(defaultDir, CONFIG_FILE);
        if (fs.existsSync(p)) {
            const cfg = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (typeof cfg.dbPath === 'string' && cfg.dbPath.trim()) {
                return cfg.dbPath.trim();
            }
        }
    } catch (e) {
        console.warn('⚠️ 读取默认实例数据库路径失败:', e.message);
    }
    return path.join(defaultDir, 'bioslurm.db');
}

export function getDbPathFromConfig() {
    const config = readConfig();
    // 不再要求文件已存在：共享库可能在首次启动时由 SQLite 创建
    if (typeof config.dbPath === 'string' && config.dbPath.trim()) {
        return config.dbPath.trim();
    }
    return null;
}

export function setDbPathInConfig(newPath) {
    const config = readConfig();
    config.dbPath = newPath;
    return writeConfig(config);
}

// ============================================================
// 时区配置读写
// ============================================================

function isValidTimezone(timezone) {
    if (!timezone || typeof timezone !== 'string') return false;
    try {
        Intl.DateTimeFormat('en-US', { timeZone: timezone });
        return true;
    } catch {
        return false;
    }
}

function readInstallerTimezone() {
    try {
        // Written next to the installed executable by the NSIS installer.
        const file = path.join(path.dirname(app.getPath('exe')), 'installer-timezone.txt');
        if (!fs.existsSync(file)) return null;
        const timezone = fs.readFileSync(file, 'utf8').trim();
        return isValidTimezone(timezone) ? timezone : null;
    } catch {
        return null;
    }
}

export function getSystemTimezone() {
    try {
        const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (isValidTimezone(timezone)) return timezone;
    } catch { /* fall through */ }
    return FALLBACK_TIMEZONE;
}

export function getTimezoneFromConfig() {
    const config = readConfig();
    return config.timezone || readInstallerTimezone() || getSystemTimezone();
}

export function setTimezoneInConfig(timezone) {
    const config = readConfig();
    config.timezone = timezone;
    return writeConfig(config);
}

export function getDefaultTimezone() {
    return readInstallerTimezone() || getSystemTimezone();
}

// ============================================================
// 终端 Shell 设置
// ============================================================

export function getTerminalShellSetting() {
    const config = readConfig();
    const s = config.terminalShell;

    if (!s || typeof s !== 'object') {
        return { ...DEFAULT_TERMINAL_SHELL };
    }

    return {
        mode: s.mode === 'force' ? 'force' : 'auto',
        forcePath: typeof s.forcePath === 'string' ? s.forcePath : '',
        forceType: typeof s.forceType === 'string' ? s.forceType : '',
        launchMode: s.launchMode === 'native' ? 'native' : 'agent',
    };
}

export function setTerminalShellSetting(setting) {
    const config = readConfig();
    const safe = {
        mode: setting && setting.mode === 'force' ? 'force' : 'auto',
        forcePath:
            setting && typeof setting.forcePath === 'string'
                ? setting.forcePath.trim()
                : '',
        forceType:
            setting && typeof setting.forceType === 'string'
                ? setting.forceType.trim()
                : '',
        launchMode:
            setting && setting.launchMode === 'native' ? 'native' : 'agent',
    };
    config.terminalShell = safe;
    return writeConfig(config);
}
