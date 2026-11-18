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
