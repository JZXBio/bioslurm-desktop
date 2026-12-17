// electron/services/ssh/connection/serverConfig.js
//
// Service-layer resolution of a saved site into a runtime SSH connection
// config: decrypted credentials, normalized connection options, and the
// effective multi-hop jump chain. IPC handlers stay thin and call this module.

import { getServerWithSecrets } from '../../database/repositories/ServerConnectRepository.js';
import { decryptSecret } from '../../security/credentialStore.js';
import {
    normalizeConnectionOptions,
    resolveStoredConnectionSecrets,
} from './connectionOptions.js';

export const MAX_JUMP_HOPS = 8;

export function resolveSavedSecrets(row) {
    const authType = row.authType || 'password';
    let password = '';
    let passphrase = '';
    if (authType === 'password') {
        password = decryptSecret(row.password, 'SSH 密码');
    }
    if (authType === 'key' || authType === 'key+password') {
        passphrase = decryptSecret(row.passphrase, '私钥密码');
        // Legacy key+password rows stored the passphrase in the password column.
        if (authType === 'key+password' && !passphrase) {
            const legacy = decryptSecret(row.password, 'SSH 密码');
            if (legacy) passphrase = legacy;
        }
    }
    return { password, passphrase };
}

// Resolve the effective jump chain for a target.
// Each saved site may point at its own jump host; the chain is walked until a
// site without a jump host is reached. Returned order is nearest-target first:
// [immediateJump, itsJump, ...]. Connection order is the reverse of this list.
export async function resolveJumpChain(jumpServerId, targetId) {
    if (!jumpServerId) return [];
    const chain = [];
    const visited = new Set();
    if (targetId) visited.add(targetId);
    let nextId = jumpServerId;

    while (nextId) {
        if (visited.has(nextId)) {
            const names = chain.map((item) => item.name || item.host).join(' -> ');
            throw new Error(`跳板机链存在循环${names ? ': ' + names : ''}，请检查各站点的跳板机设置`);
        }
        if (chain.length >= MAX_JUMP_HOPS) {
            throw new Error(`跳板机链过长（最多 ${MAX_JUMP_HOPS} 跳）`);
        }
        visited.add(nextId);

        const row = await getServerWithSecrets(nextId);
        if (!row) throw new Error('跳板机站点不存在，请重新选择跳板机');
        if (!row.host || !row.username) throw new Error(`跳板机「${row.name || row.id}」缺少主机或用户名`);

        const authType = row.authType || 'password';
        const secrets = resolveSavedSecrets(row);
        if (authType === 'password' && !secrets.password) {
            throw new Error(`跳板机「${row.name || row.host}」缺少密码`);
        }
        if ((authType === 'key' || authType === 'key+password') && !row.privateKeyPath) {
            throw new Error(`跳板机「${row.name || row.host}」缺少私钥路径`);
        }

        chain.push({
            id: row.id,
            name: row.name || row.host,
            host: row.host,
            port: row.port || 22,
            username: row.username,
            authType,
            privateKeyPath: row.privateKeyPath || '',
            password: authType === 'password' ? secrets.password : '',
            passphrase: authType === 'password' ? '' : secrets.passphrase,
            options: resolveStoredConnectionSecrets(row.connectionOptions, { decryptSecret }),
        });
        nextId = row.jumpServerId || '';
    }

    return chain;
}

/**
 * Resolve the renderer/DB site record into the runtime config consumed by
 * SSHConnectionPool.connectSsh(). Throws on invalid credential/key/jump config.
 */
export async function resolveConnectionConfig(inputConfig = {}) {
    let config = { ...(inputConfig || {}) };
    const saved = config.id ? await getServerWithSecrets(config.id) : null;

    if (saved) {
        config = {
            ...config,
            name: saved.name || config.name,
            host: saved.host || config.host,
            port: saved.port || config.port || 22,
            username: saved.username || config.username,
            authType: saved.authType || config.authType,
            privateKeyPath: saved.privateKeyPath || config.privateKeyPath,
            options: resolveStoredConnectionSecrets(saved.connectionOptions, { decryptSecret }),
        };
        const secrets = resolveSavedSecrets(saved);
        const authType = config.authType || 'password';
        if (authType === 'password') {
            config.password = config.password || secrets.password || '';
            config.passphrase = '';
        } else {
            // key / key+password: the password field means private key passphrase.
            config.passphrase = config.passphrase || secrets.passphrase || '';
            config.password = '';
        }
    } else {
        config.options = normalizeConnectionOptions(config.connectionOptions || config.options || {});
    }

    const authType = config.authType || 'password';
    if (authType === 'password') {
        config.passphrase = '';
        if (!config.password) throw new Error('请提供登录密码');
    } else {
        if ((authType === 'key' || authType === 'key+password') && !config.privateKeyPath) {
            throw new Error('请选择私钥文件');
        }
        // Legacy: passphrase typed into the old password field.
        if (!config.passphrase && config.password) config.passphrase = config.password;
        config.password = '';
    }

    const hadJumpField = Object.prototype.hasOwnProperty.call(inputConfig || {}, 'jumpServerId');
    const jumpServerId = hadJumpField
        ? String((inputConfig || {}).jumpServerId || '')
        : String(saved?.jumpServerId || '');
    if (jumpServerId) {
        config.jumps = await resolveJumpChain(jumpServerId, config.id);
    } else {
        delete config.jumps;
    }

    return config;
}
