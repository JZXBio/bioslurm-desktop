import { BrowserWindow } from 'electron';
import { getSshClient, getConnectedStatus } from '../../services/ssh/SSHConnectionPool.js';
import { getOrchestratorControlDir } from './OrchestratorClient.js';
import { readRemoteJson } from './RunSsh.js';
import { refreshRun } from './RunMonitor.js';

let activeStream = null;
let connecting = null;
let retryTimer = null;
let lastEventSeq = 0;

function notifyRenderers(runId) {
    for (const win of BrowserWindow.getAllWindows()) {
        try {
            win.webContents.send('run:changed', { runId });
        } catch { /* window may be destroyed */ }
    }
}

function scheduleReconnect() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => {
        retryTimer = null;
        void ensureRunEventStream();
    }, 3000);
    retryTimer.unref?.();
}

function applyRunState(runId, state) {
    if (!runId || !state) return;
    void refreshRun(runId, { state })
        .catch(() => {})
        .finally(() => notifyRenderers(runId));
}

async function openStream(controlDir, info) {
    const client = getSshClient();
    if (!client) throw new Error('SSH 客户端未连接');
    const stream = await new Promise((resolve, reject) => {
        client.forwardOut('127.0.0.1', 0, '127.0.0.1', info.port, (error, channel) => {
            if (error) reject(error);
            else resolve(channel);
        });
    });
    const streamState = { stream, buffer: '', closed: false };
    activeStream = streamState;
    stream.write(`${JSON.stringify({ type: 'auth', token: info.token, lastSeq: lastEventSeq })}\n`);
    stream.setEncoding?.('utf8');
    stream.on('data', (chunk) => {
        streamState.buffer += String(chunk);
        let index = streamState.buffer.indexOf('\n');
        while (index >= 0) {
            const line = streamState.buffer.slice(0, index).trim();
            streamState.buffer = streamState.buffer.slice(index + 1);
            if (line) {
                try {
                    const message = JSON.parse(line);
                    if (message?.type === 'run' && message.runId) {
                        if (Number(message.seq) > lastEventSeq) lastEventSeq = Number(message.seq);
                        applyRunState(String(message.runId), message.state);
                    }
                } catch { /* ignore malformed event */ }
            }
            index = streamState.buffer.indexOf('\n');
        }
    });
    const close = () => {
        if (streamState.closed) return;
        streamState.closed = true;
        if (activeStream === streamState) activeStream = null;
        scheduleReconnect();
    };
    stream.on('close', close);
    stream.on('error', close);
    return streamState;
}

export async function ensureRunEventStream() {
    if (activeStream || connecting) return;
    if (!getConnectedStatus()) return;
    connecting = (async () => {
        try {
            const controlDir = await getOrchestratorControlDir();
            const info = await readRemoteJson(`${controlDir}/events.port`, null);
            if (!info?.port || !info?.token) return;
            await openStream(controlDir, info);
        } catch {
            scheduleReconnect();
        } finally {
            connecting = null;
        }
    })();
    await connecting;
}

export function closeRunEventStream() {
    if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
    }
    const current = activeStream;
    activeStream = null;
    if (current && !current.closed) {
        current.closed = true;
        try { current.stream.destroy(); } catch { /* ignore */ }
    }
}
