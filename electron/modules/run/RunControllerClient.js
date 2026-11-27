// electron/modules/run/RunControllerClient.js
import path from 'path';
import { readRemoteJson, writeRemoteJson, tailRemoteFile } from './RunSsh.js';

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

export async function waitForController(runRoot, timeoutMs = 12000, expectedRunId = '') {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
        const status = await getControllerStatus(runRoot);
        const matches = !expectedRunId || status.state?.runId === expectedRunId;
        if (status.state && matches) return status;
        await new Promise((resolve) => setTimeout(resolve, 700));
    }
    const bootLog = await tailRemoteFile(path.posix.join(runRoot, 'controller.boot.log'), 30).catch(() => '');
    const detail = String(bootLog || '').trim();
    throw new Error(
        detail
            ? `Controller 启动后没有产生状态文件: ${detail.slice(-500)}`
            : 'Controller 启动后没有产生状态文件，请检查 node 是否可用'
    );
}
