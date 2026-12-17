// electron/services/ssh/connection/frontTransport.js
//
// Builds the first transport leg for an SSH endpoint: direct TCP is handled by
// the connection pool, while HTTP/SOCKS proxies and ProxyCommand are created
// here and returned as a stream that ssh2 can use as its socket.
//
// Front transport options come from the endpoint being dialed first:
//   - no jump chain: the target site
//   - jump chain:    the outermost jump site (the first SSH endpoint)
// Inner hops are reached through forwardOut and cannot use their own proxy
// settings; this mirrors the single TCP leg of an OpenSSH ProxyJump chain.

import { connectViaProxy } from './proxyConnector.js';
import { createProxyCommandStream } from './proxyCommand.js';

export function getProxyConfig(endpointConfig) {
    return endpointConfig?.options?.proxy || { type: 'none' };
}

export function hasFrontTransport(endpointConfig) {
    const proxy = getProxyConfig(endpointConfig);
    return proxy.type && proxy.type !== 'none';
}

/**
 * @param {object} endpointConfig runtime endpoint config (host/port/username/name/options)
 * @returns {Promise<import('stream').Duplex|null>}
 */
export async function createFrontTransport(endpointConfig) {
    const proxy = getProxyConfig(endpointConfig);
    if (!proxy || proxy.type === 'none') return null;

    const targetHost = endpointConfig.host;
    const targetPort = Number(endpointConfig.port) || 22;
    if (!targetHost) throw new Error('代理目标主机为空');

    if (proxy.type === 'command') {
        const command = String(proxy.command || '').trim();
        if (!command) throw new Error('ProxyCommand 不能为空');
        return createProxyCommandStream({
            command,
            targetHost,
            targetPort,
            username: endpointConfig.username || '',
            hostAlias: endpointConfig.name || targetHost,
        });
    }

    if (proxy.type === 'http' || proxy.type === 'socks4' || proxy.type === 'socks5') {
        if (!proxy.host) throw new Error('代理主机不能为空');
        const proxyPort = Number(proxy.port);
        if (!Number.isInteger(proxyPort) || proxyPort < 1 || proxyPort > 65535) {
            throw new Error('代理端口必须在 1-65535 之间');
        }
        return connectViaProxy({
            type: proxy.type,
            proxyHost: proxy.host,
            proxyPort,
            username: proxy.username || '',
            password: proxy.password || '',
            targetHost,
            targetPort,
            timeoutMs: 15000,
        });
    }

    throw new Error(`不支持的代理类型: ${proxy.type}`);
}
