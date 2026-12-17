// electron/ipc/ssh/config.js
//
// Read-only import helpers for the user's OpenSSH config (~/.ssh/config).
// The parser itself lives in services/ssh/connection/sshConfig.js and never
// executes commands or accesses the network.

import { ipcMain } from 'electron';
import os from 'node:os';
import path from 'node:path';
import {
    listHostAliases,
    loadSshConfig,
    resolveHost,
} from '../../services/ssh/connection/sshConfig.js';

function getDefaultSshConfigPath() {
    return path.join(os.homedir(), '.ssh', 'config');
}

function mapResolvedHostToSite(alias, resolved) {
    const warnings = Array.isArray(resolved.warnings) ? resolved.warnings.slice(0, 20) : [];
    const identityFiles = Array.isArray(resolved.identityFiles)
        ? resolved.identityFiles.filter((item) => typeof item === 'string' && item && item.toLowerCase() !== 'none')
        : [];
    const proxyCommand = resolved.proxyCommand || '';
    const proxyJump = resolved.proxyJump || '';
    if (resolved.certificateFiles?.length) {
        warnings.push('SSH 证书文件未导入；如服务器要求证书认证，请手动配置。');
    }

    let proxy = { type: 'none', host: '', port: 0, username: '', command: '' };
    if (proxyCommand) {
        proxy = { ...proxy, type: 'command', command: proxyCommand };
        if (proxyJump) warnings.push('同时配置了 ProxyCommand 和 ProxyJump；已按 ProxyCommand 导入。');
    } else if (proxyJump) {
        warnings.push(`ProxyJump（${proxyJump}）暂不自动转换为 BioSlurm 跳板机链路，请手动把各跳站点配置为跳板机。`);
    }

    const knownHostsFiles = Array.isArray(resolved.userKnownHostsFile)
        ? resolved.userKnownHostsFile.filter((item) => typeof item === 'string' && item && !/^\/dev\/null$/i.test(item) && item.toLowerCase() !== 'none')
        : [];
    if (knownHostsFiles.length > 1) {
        warnings.push('配置了多个 UserKnownHostsFile；仅导入第一个文件。');
    }

    const strict = String(resolved.strictHostKeyChecking || '').toLowerCase();
    const hasStrictOption = Object.prototype.hasOwnProperty.call(resolved.options || {}, 'stricthostkeychecking');
    let policy = 'off';
    if (hasStrictOption) {
        if (strict === 'accept-new') policy = 'accept-new';
        else if (strict === 'yes' || strict === 'ask') {
            policy = 'strict';
            if (strict === 'ask') warnings.push('StrictHostKeyChecking=ask 已按严格校验导入（首次连接不会自动信任）。');
        } else {
            policy = 'off';
        }
    } else if (knownHostsFiles.length > 0) {
        policy = 'accept-new';
        warnings.push('未显式配置 StrictHostKeyChecking；已按 accept-new 导入主机校验。');
    }

    const authType = identityFiles.length > 0 ? 'key' : 'password';
    if (identityFiles.length > 1) {
        warnings.push('配置了多个 IdentityFile；仅导入第一个，其余请按需手动补充。');
    }

    const connectionOptions = {
        version: 1,
        agent: { type: 'openSSH' },
        proxy,
        knownHosts: { policy, file: knownHostsFiles[0] || '' },
        forwarding: { agent: Boolean(resolved.forwardAgent), x11: false },
        loginScript: { enabled: false, steps: [] },
        portForwards: [],
    };

    return {
        site: {
            name: alias,
            host: resolved.host || alias,
            port: Number(resolved.port) || 22,
            username: resolved.user || '',
            authType,
            privateKeyPath: identityFiles[0] || '',
            jumpServerId: '',
            connectionOptions,
            password: '',
            passphrase: '',
        },
        proxyJump,
        warnings,
    };
}

export function registerSshConfigIpc() {
    ipcMain.handle('ssh:config:list', async (_event, filePath) => {
        try {
            const file = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : getDefaultSshConfigPath();
            const parsed = loadSshConfig(file);
            if (!parsed.ok) {
                return {
                    success: false,
                    file,
                    notFound: Boolean(parsed.notFound),
                    error: parsed.notFound
                        ? `未找到 SSH 配置文件：${file}`
                        : `无法读取 SSH 配置文件：${parsed.error?.message || '未知错误'}`,
                };
            }
            const aliases = listHostAliases(parsed);
            const hosts = aliases.map((alias) => {
                try {
                    const resolved = resolveHost(parsed, alias);
                    return {
                        alias,
                        host: resolved.host || alias,
                        port: resolved.port || 22,
                        user: resolved.user || '',
                        hasProxyCommand: Boolean(resolved.proxyCommand),
                        hasProxyJump: Boolean(resolved.proxyJump),
                        warnings: (resolved.warnings || []).slice(0, 5),
                    };
                } catch (error) {
                    return { alias, error: error.message };
                }
            });
            return {
                success: true,
                file,
                hosts,
                warnings: (parsed.warnings || []).slice(0, 20),
            };
        } catch (error) {
            return { success: false, error: error.message || '读取 SSH 配置失败' };
        }
    });

    ipcMain.handle('ssh:config:resolve', async (_event, alias, filePath) => {
        try {
            if (typeof alias !== 'string' || !alias.trim()) {
                return { success: false, error: '缺少 Host 别名' };
            }
            const file = typeof filePath === 'string' && filePath.trim() ? filePath.trim() : getDefaultSshConfigPath();
            const parsed = loadSshConfig(file);
            if (!parsed.ok) {
                return {
                    success: false,
                    notFound: Boolean(parsed.notFound),
                    error: parsed.notFound
                        ? `未找到 SSH 配置文件：${file}`
                        : `无法读取 SSH 配置文件：${parsed.error?.message || '未知错误'}`,
                };
            }
            const resolved = resolveHost(parsed, alias.trim());
            const mapped = mapResolvedHostToSite(alias.trim(), resolved);
            return { success: true, ...mapped, file };
        } catch (error) {
            return { success: false, error: error.message || '解析 SSH 配置失败' };
        }
    });
}
