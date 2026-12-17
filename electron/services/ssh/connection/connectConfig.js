// electron/services/ssh/connection/connectConfig.js
//
// Builds the ssh2 Client config for one SSH endpoint (target or jump hop):
// credentials/private key (OpenSSH/PEM/PPK), agent (OpenSSH/Pageant), agent
// forwarding, and optional known_hosts verification. Kept separate from the
// connection pool so transport/orchestration code stays focused on lifecycle.

import { loadPrivateKey } from '../auth/keyLoader.js';
import { applyAgentOptions } from '../auth/agents.js';
import { normalizeConnectionOptions } from './connectionOptions.js';
import { KnownHostsStore, getDefaultKnownHostsPath } from './knownHosts.js';

/**
 * Create an ssh2 hostVerifier backed by a KnownHostsStore.
 * Returns null when host key verification is disabled (legacy behavior).
 */
export async function createKnownHostsVerifier({ host, port = 22, options = {}, onError } = {}) {
    const knownHosts = options.knownHosts || {};
    const policy = knownHosts.policy || 'off';
    if (policy === 'off') return null;

    const filePath = knownHosts.file || getDefaultKnownHostsPath();
    const store = await KnownHostsStore.load(filePath);
    return (keyBuffer, verify) => {
        store.verify(host, port, keyBuffer, { policy })
            .then((result) => {
                if (result.accepted) {
                    if (result.warning) console.warn(`[known_hosts] ${result.warning}`);
                    verify(true);
                    return;
                }
                const message = result.message || `主机 ${host}:${port} 的主机密钥校验失败`;
                try { onError?.(message); } catch (_) {}
                verify(false);
            })
            .catch((error) => {
                const message = `主机 ${host}:${port} 的主机密钥校验失败: ${error?.message || error}`;
                try { onError?.(message); } catch (_) {}
                verify(false);
            });
    };
}

/**
 * Build the ssh2 Client configuration for an endpoint.
 *
 * @param {object} cfg runtime config (host/port/username/authType/password/passphrase/privateKeyPath/options)
 * @param {{ isJump?: boolean, onHostKeyError?: (message: string) => void }} [opts]
 */
export async function buildSshConnectConfig(cfg, { isJump = false, onHostKeyError } = {}) {
    const authType = cfg.authType || 'password';
    const options = normalizeConnectionOptions(cfg.options || {});
    const connectConfig = {
        host: cfg.host,
        port: cfg.port || 22,
        username: cfg.username,
        readyTimeout: cfg.authTimeoutMs || 180 * 1000,
        // SSH keepalive: 15s ping, 3 misses => ~45s.
        keepaliveInterval: 15000,
        keepaliveCountMax: 3,
        tryKeyboard: true,
    };

    if (authType === 'password') {
        if (cfg.password) connectConfig.password = cfg.password;
    } else if (authType !== 'agent') {
        if (cfg.passphrase) connectConfig.passphrase = cfg.passphrase;
        if (cfg.privateKeyPath) {
            const loaded = await loadPrivateKey({
                keyPath: cfg.privateKeyPath,
                passphrase: cfg.passphrase || '',
            });
            connectConfig.privateKey = loaded.privateKey;
            if (loaded.convertedFromPpk) {
                console.log(`[SSH] 已解析 PPK 私钥（v${loaded.ppkVersion || '?'}）：${cfg.host}`);
            }
        }
    }

    applyAgentOptions(connectConfig, { options, authType, isJump });

    const hostVerifier = await createKnownHostsVerifier({
        host: cfg.host,
        port: Number(cfg.port) || 22,
        options,
        onError: onHostKeyError,
    });
    if (hostVerifier) connectConfig.hostVerifier = hostVerifier;

    return connectConfig;
}
