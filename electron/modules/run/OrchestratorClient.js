// electron/modules/run/OrchestratorClient.js
import crypto from 'crypto';
import { ensureRemoteDir, readRemoteJson, runRemote, shQuote, writeRemoteJson } from './RunSsh.js';
import { CONTROLLER_VERSION, deployController, launchDetached, resolveRemoteNode } from './RunLauncher.js';
import { onConnectionStateChange } from '../../services/ssh/SSHConnectionPool.js';

let readyPromise = null;
let controlDirCache = '';
let identityCache = '';
let requestSeq = 0;

onConnectionStateChange((payload) => {
    if (payload?.state !== 'connected') resetOrchestratorCache();
});

async function instanceKey() {
    if (identityCache) return identityCache;
    const result = await runRemote('printf "%s|%s\\n" "$(hostname)" "$(id -un)"').catch(() => null);
    const identity = String(result?.stdout || '').trim() || 'default';
    identityCache = crypto.createHash('sha1').update(identity).digest('hex').slice(0, 16);
    return identityCache;
}

async function remoteHome() {
    const result = await runRemote('printf %s "$HOME"');
    return String(result?.stdout || '').trim();
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isAlive(pid) {
    const value = Number(pid);
    if (!Number.isFinite(value) || value <= 0) return false;
    const check = await runRemote(`kill -0 ${value} 2>/dev/null && echo yes || true`).catch(() => null);
    return String(check?.stdout || '').trim() === 'yes';
}

export async function getOrchestratorControlDir() {
    if (controlDirCache) return controlDirCache;
    const home = await remoteHome();
    if (!home) throw new Error('无法获取远端 HOME');
    const dir = `${home}/.bioslurm/orchestrator/${await instanceKey()}`;
    controlDirCache = await ensureRemoteDir(dir);
    return controlDirCache;
}

async function stopStaleOrchestrator(controlDir, controllerDir) {
    const lock = await readRemoteJson(`${controlDir}/orchestrator.lock`, null).catch(() => null);
    const pid = Number(lock?.pid);
    if (!pid) return;
    if (!(await isAlive(pid))) return;
    const script = [
        `pid=${pid}`,
        'if kill -0 "$pid" 2>/dev/null; then',
        '  cmd=$(tr \'\\0\' \' \' < /proc/$pid/cmdline 2>/dev/null || true)',
        `  if printf %s "$cmd" | grep -Fq 'orchestrator.cjs' && printf %s "$cmd" | grep -Fq ${shQuote(controlDir)}; then`,
        '    kill -TERM "$pid" 2>/dev/null || true',
        '    sleep 1',
        '    kill -KILL "$pid" 2>/dev/null || true',
        '  fi',
        'fi',
    ].join('\n');
    await runRemote(script).catch(() => {});
}

async function startOrchestrator(controllerDir, controlDir) {
    const nodeBin = await resolveRemoteNode();
    const instance = await instanceKey();
    const command = `cd ${shQuote(controllerDir)} && setsid nohup ${shQuote(nodeBin)} ${shQuote(`${controllerDir}/orchestrator.cjs`)} --control-dir ${shQuote(controlDir)} --instance ${shQuote(instance)} > ${shQuote(`${controlDir}/orchestrator.boot.log`)} 2>&1 < /dev/null & echo $!`;
    await launchDetached(command);
}

async function waitReady(controlDir, timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const ready = await readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null);
        const heartbeat = await readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
        if (ready?.version === CONTROLLER_VERSION && heartbeat?.pid && Date.now() - Number(heartbeat.updatedAt || 0) < 15000) {
            return ready;
        }
        await sleep(300);
    }
    const log = await runRemote(`tail -n 80 ${shQuote(`${controlDir}/orchestrator.boot.log`)} 2>/dev/null || true`).catch(() => null);
    throw new Error(`Orchestrator 启动超时${String(log?.stdout || '').trim() ? `: ${String(log.stdout).trim().slice(-800)}` : ''}`);
}

async function ensureOrchestratorOnce() {
    const controllerDir = await deployController();
    const controlDir = await getOrchestratorControlDir();
    await ensureRemoteDir(`${controlDir}/commands`);
    await ensureRemoteDir(`${controlDir}/responses`);
    await ensureRemoteDir(`${controlDir}/runs`);
    const ready = await readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null);
    if (ready?.version === CONTROLLER_VERSION) {
        const heartbeat = await readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
        const readyPid = Number(ready.pid);
        if (readyPid > 0 && await isAlive(readyPid)
            && (heartbeat?.pid === readyPid && Date.now() - Number(heartbeat.updatedAt || 0) < 15000
                || Date.now() - Number(ready.startedAt || 0) < 15000)) {
            return { controlDir, controllerDir, ready };
        }
    }
    await stopStaleOrchestrator(controlDir, controllerDir);
    try { await runRemote(`rm -f ${shQuote(`${controlDir}/orchestrator.ready.json`)}`).catch(() => {}); } catch { /* ignore */ }
    await startOrchestrator(controllerDir, controlDir);
    const started = await waitReady(controlDir);
    return { controlDir, controllerDir, ready: started };
}

async function isReadyHealthy(result) {
    if (!result?.controlDir) return false;
    const heartbeat = await readRemoteJson(`${result.controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
    if (!heartbeat?.pid || Date.now() - Number(heartbeat.updatedAt || 0) > 15000) return false;
    return isAlive(heartbeat.pid);
}

export async function ensureOrchestrator() {
    if (!readyPromise) {
        readyPromise = ensureOrchestratorOnce().catch((error) => {
            readyPromise = null;
            throw error;
        });
    }
    const current = readyPromise;
    const result = await current;
    if (await isReadyHealthy(result)) return result;
    // 进程可能已崩溃或心跳过期。不要一直复用旧的 resolved promise，
    // 否则 Orchestrator 死后整个连接会永久卡住。
    if (readyPromise !== current) return readyPromise;
    readyPromise = null;
    readyPromise = ensureOrchestratorOnce().catch((error) => {
        readyPromise = null;
        throw error;
    });
    return readyPromise;
}

export async function resetOrchestratorCache() {
    readyPromise = null;
    controlDirCache = '';
    identityCache = '';
}

async function sendOrchestratorCommandOnce(action, payload = {}, timeoutMs = 20000) {
    const { controlDir } = await ensureOrchestrator();
    const requestId = `req_${Date.now()}_${(requestSeq += 1)}_${crypto.randomBytes(3).toString('hex')}`;
    const commandPath = `${controlDir}/commands/${requestId}.json`;
    const responsePath = `${controlDir}/responses/${requestId}.json`;
    await writeRemoteJson(commandPath, {
        requestId,
        action,
        payload,
        createdAt: Date.now(),
    });
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const response = await readRemoteJson(responsePath, null).catch(() => null);
        if (response) {
            await runRemote(`rm -f ${shQuote(commandPath)} ${shQuote(responsePath)}`).catch(() => {});
            if (response.ok === false) throw new Error(response.error || 'Orchestrator 命令失败');
            return response.data;
        }
        await sleep(250);
    }
    const boot = await runRemote(`tail -n 80 ${shQuote(`${controlDir}/orchestrator.boot.log`)} 2>/dev/null || true`).catch(() => null);
    const log = await runRemote(`tail -n 80 ${shQuote(`${controlDir}/orchestrator.log`)} 2>/dev/null || true`).catch(() => null);
    const detail = `${String(log?.stdout || '').trim()}\n${String(boot?.stdout || '').trim()}`.trim();
    throw new Error(`Orchestrator 命令超时: ${action}${detail ? `\n${detail.slice(-1200)}` : ''}`);
}

export async function sendOrchestratorCommand(action, payload = {}, timeoutMs = 20000) {
    try {
        return await sendOrchestratorCommandOnce(action, payload, timeoutMs);
    } catch (error) {
        // 首次超时往往意味着 Orchestrator 在命令写入后被重启/替换。
        // 重新做一次健康检查并重试；run.start 等命令本身是幂等的。
        readyPromise = null;
        try {
            await ensureOrchestrator();
        } catch {
            throw error;
        }
        return sendOrchestratorCommandOnce(action, payload, timeoutMs);
    }
}

export async function startOrchestratorRun(spec) {
    return sendOrchestratorCommand('run.start', { spec }, 15000);
}

export async function stopOrchestratorRun(runId) {
    return sendOrchestratorCommand('run.stop', { runId }, 10000).catch(() => null);
}

export async function cleanOrchestratorRun(runId) {
    return sendOrchestratorCommand('run.clean', { runId }, 45000);
}

export async function orchestratorPing() {
    return sendOrchestratorCommand('orchestrator.ping', {}, 8000);
}
