// electron/services/ssh/connection/x11Forward.js
//
// SSH X11 forwarding helper (Windows-friendly local TCP X server).
//
// ssh2 only forwards X11 for SSH session channels that were opened with
// `{ x11: true }` (exec/shell), and emits an incoming `'x11'` event when the
// server asks the client to open a connection to the local X server. This
// module owns the local X server connection and pipe; the pool attaches it to
// the SSH client and the terminal layer requests X11 on its SSH fallback shell
// (the Agent PTY cannot request X11 on its SSH channel).
//
// Local X server address is written as host:display[.screen], e.g.
//   localhost:0  -> TCP 127.0.0.1:6000
//   :1           -> TCP 127.0.0.1:6001
//   10.0.0.5:0   -> TCP 10.0.0.5:6000
// A local X server such as VcXsrv / Xming must be running and accept local
// connections. Unix-domain displays (`unix:0`) are not supported on Windows.

import net from 'node:net';

export const DEFAULT_X11_DISPLAY = 'localhost:0';

function defaultLog(message) {
    console.warn(message);
}

export function parseX11Display(input = DEFAULT_X11_DISPLAY) {
    const raw = String(input ?? '').trim() || DEFAULT_X11_DISPLAY;
    let host = '';
    let displayText = '';
    let screen = 0;

    if (/^\d+$/.test(raw)) {
        host = '';
        displayText = raw;
    } else if (/^unix:/i.test(raw)) {
        throw new Error('不支持 unix 域 X11 显示；Windows 请使用 主机:显示号，如 localhost:0');
    } else {
        const match = raw.match(/^(?:\[([^\]]+)\]|([^:]*)):(\d+)(?:\.(\d+))?$/);
        if (!match) {
            throw new Error(`无法解析 X11 显示地址「${raw}」；格式示例：localhost:0 或 127.0.0.1:0`);
        }
        host = match[1] || match[2] || '';
        displayText = match[3];
        screen = match[4] != null ? Number(match[4]) : 0;
    }

    const display = Number(displayText);
    if (!Number.isInteger(display) || display < 0) {
        throw new Error(`X11 显示号无效：「${raw}」`);
    }
    const port = 6000 + display;
    if (port < 1 || port > 65535) {
        throw new Error(`X11 显示号过大（端口超出范围）：「${raw}」，请使用 0-59535`);
    }
    if (!Number.isInteger(screen) || screen < 0) {
        throw new Error(`X11 屏幕号无效：「${raw}」`);
    }
    const resolvedHost = (!host || host.toLowerCase() === 'localhost') ? '127.0.0.1' : host;
    return {
        input: raw,
        host: resolvedHost,
        port,
        display,
        screen,
    };
}

export function describeX11Endpoint(endpoint) {
    if (!endpoint) return '';
    return `${endpoint.host}:${endpoint.port}`;
}

/**
 * Attach an incoming SSH X11 channel handler to an ssh2 Client.
 * Returns { endpoint, dispose, error }. On invalid display, no listener is
 * attached and `error` describes why.
 */
export function attachX11Forwarder(client, {
    display = DEFAULT_X11_DISPLAY,
    log = defaultLog,
    netConnect = net.connect,
} = {}) {
    if (!client || typeof client.on !== 'function') {
        return { endpoint: null, error: '无效的 SSH 客户端', dispose() {} };
    }

    let endpoint;
    try {
        endpoint = parseX11Display(display);
    } catch (err) {
        log(`[x11] ${err.message}`);
        return { endpoint: null, error: err.message, dispose() {} };
    }

    const connect = typeof netConnect === 'function' ? netConnect : net.connect;
    const localSockets = new Set();
    const channels = new Set();

    const handleX11 = (_info, accept, reject) => {
        let accepted = false;
        let channel = null;
        let local = null;

        const rejectOnce = () => {
            if (accepted) return;
            try { reject?.(); } catch (_) {}
        };

        try {
            local = connect({ host: endpoint.host, port: endpoint.port });
        } catch (err) {
            log(`[x11] 无法连接本机 X Server ${describeX11Endpoint(endpoint)}：${err?.message || err}`);
            rejectOnce();
            return;
        }
        localSockets.add(local);

        local.once('connect', () => {
            try {
                channel = accept();
                accepted = true;
                channels.add(channel);
                channel.once('close', () => {
                    channels.delete(channel);
                    try { local.destroy(); } catch (_) {}
                });
                channel.on('error', () => {
                    try { local.destroy(); } catch (_) {}
                });
                local.once('close', () => {
                    try { channel?.destroy?.(); } catch (_) {}
                });
                channel.pipe(local).pipe(channel);
            } catch (err) {
                log(`[x11] 接受 X11 通道失败：${err?.message || err}`);
                rejectOnce();
                try { local.destroy(); } catch (_) {}
            }
        });

        local.once('error', (err) => {
            log(`[x11] 本机 X Server ${describeX11Endpoint(endpoint)} 连接失败：${err?.message || err}（请确认 VcXsrv/Xming 等已启动并允许本地连接）`);
            rejectOnce();
            try { local.destroy(); } catch (_) {}
        });

        local.once('close', () => {
            localSockets.delete(local);
        });
    };

    client.on('x11', handleX11);
    return {
        endpoint,
        error: '',
        dispose() {
            try { client.removeListener?.('x11', handleX11); } catch (_) {}
            for (const socket of Array.from(localSockets)) {
                try { socket.destroy(); } catch (_) {}
            }
            for (const ch of Array.from(channels)) {
                try { ch.destroy?.(); } catch (_) {}
            }
            localSockets.clear();
            channels.clear();
        },
    };
}
