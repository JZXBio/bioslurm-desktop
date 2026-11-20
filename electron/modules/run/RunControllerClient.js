// electron/modules/run/RunControllerClient.js
import path from 'path';
import { readRemoteJson, writeRemoteJson } from './RunSsh.js';

export async function getControllerStatus(runRoot) {
    const [state, heartbeat] = await Promise.all([
        readRemoteJson(path.posix.join(runRoot, 'state.json'), null),
        readRemoteJson(path.posix.join(runRoot, 'heartbeat.json'), null),
    ]);
    return { state, heartbeat };
}

export async function sendControllerAction(runRoot, action, extra = {}) {
    await writeRemoteJson(path.posix.join(runRoot, 'control.json'), {
        action,
        revision: extra.revision || 0,
        updatedAt: Date.now(),
        ...extra,
    });
}

export async function getRemoteRunMeta(runRoot) {
    return readRemoteJson(path.posix.join(runRoot, 'run.json'), null);
}

export async function waitForController(runRoot, timeoutMs = 12000) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const status = await getControllerStatus(runRoot);
        if (status.state || status.heartbeat) return status;
        await new Promise((resolve) => setTimeout(resolve, 700));
    }
    throw new Error('Controller 启动后没有产生状态文件，请检查 node 是否可用');
}
