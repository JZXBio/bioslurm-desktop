// electron/modules/run/RunControllerClient.js
import { runMetaFile } from './runLayout.js';
import path from 'path';
import { readRemoteJson, writeRemoteJson, tailRemoteFile } from './RunSsh.js';

export async function getControllerStatus(runRoot) {
    const [state, heartbeat] = await Promise.all([
        readRemoteJson(runMetaFile(runRoot, 'state.json'), null),
        readRemoteJson(runMetaFile(runRoot, 'heartbeat.json'), null),
    ]);
    return { state, heartbeat };
}

export async function sendControllerAction(runRoot, action, extra = {}) {
    await writeRemoteJson(runMetaFile(runRoot, 'control.json'), {
        action,
        revision: extra.revision || 0,
        updatedAt: Date.now(),
        ...extra,
    });
}

export async function getRemoteRunMeta(runRoot) {
    return readRemoteJson(path.posix.join(runRoot, 'run.json'), null);
}

export async function waitForController(runRoot, timeoutMs = 12000, expectedRunId = '', onProgress = null) {
    const started = Date.now();
    let attempt = 0;
    while (Date.now() - started < timeoutMs) {
        attempt += 1;
        const status = await Promise.race([
            getControllerStatus(runRoot),
            new Promise((_, reject) => {
                const timer = setTimeout(() => reject(new Error('读取 Controller 状态超时')), 4000);
                timer.unref?.();
            }),
        ]).catch(() => ({ state: null, heartbeat: null }));
        const matches = !expectedRunId || status.state?.runId === expectedRunId;
        const stateStatus = String(status.state?.status || '');
        const heartbeatFresh = Number(status.heartbeat?.updatedAt) > 0
            && Date.now() - Number(status.heartbeat.updatedAt) < 15000;
        const startedLike = ['running', 'starting', 'preparing', 'completed', 'failed', 'canceled'].includes(stateStatus);
        if (status.state && matches && (startedLike || heartbeatFresh)) return status;
        try { onProgress?.(attempt, Date.now() - started, status); } catch { /* ignore */ }
        await new Promise((resolve) => setTimeout(resolve, 700));
    }
    const bootLog = await tailRemoteFile(runMetaFile(runRoot, 'controller.boot.log'), 30).catch(() => '');
    const detail = String(bootLog || '').trim();
    throw new Error(
        detail
            ? `Controller 启动后没有产生状态文件: ${detail.slice(-500)}`
            : 'Controller 启动后没有产生状态文件，请检查 node 是否可用'
    );
}
