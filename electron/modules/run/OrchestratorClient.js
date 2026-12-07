// electron/modules/run/OrchestratorClient.js
import crypto from 'crypto';
import { ensureRemoteDir, readRemoteJson, runRemote, shQuote, tailRemoteFile, writeRemoteJson } from './RunSsh.js';
import { CONTROLLER_VERSION, deployController, getLocalControllerCodeHash, launchDetached, resolveRemoteNode, rollbackControllerDeployment } from './RunLauncher.js';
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

async function startOrchestrator(controllerDir, controlDir, codeHash) {
    const nodeBin = await resolveRemoteNode();
    const instance = await instanceKey();
    const command = `cd ${shQuote(controllerDir)} && setsid nohup ${shQuote(nodeBin)} ${shQuote(`${controllerDir}/orchestrator.cjs`)} --control-dir ${shQuote(controlDir)} --instance ${shQuote(instance)} --code-hash ${shQuote(codeHash || '')} > ${shQuote(`${controlDir}/orchestrator.boot.log`)} 2>&1 < /dev/null & echo $!`;
    await launchDetached(command);
}

async function waitReady(controlDir, codeHash = '', timeoutMs = 12000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        const ready = await readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null);
        const heartbeat = await readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
        if (ready?.version === CONTROLLER_VERSION && (!codeHash || ready?.codeHash === codeHash) && heartbeat?.pid && Date.now() - Number(heartbeat.updatedAt || 0) < 15000) {
            return ready;
        }
        await sleep(300);
    }
    const log = await runRemote(`tail -n 80 ${shQuote(`${controlDir}/orchestrator.boot.log`)} 2>/dev/null || true`).catch(() => null);
    throw new Error(`Orchestrator 启动超时${String(log?.stdout || '').trim() ? `: ${String(log.stdout).trim().slice(-800)}` : ''}`);
}

async function ensureOrchestratorOnce() {
    const deployed = await deployController();
    const controllerDir = deployed.controllerDir;
    const codeHash = deployed.codeHash;
    const controlDir = await getOrchestratorControlDir();
    await ensureRemoteDir(`${controlDir}/commands`);
    await ensureRemoteDir(`${controlDir}/responses`);
    await ensureRemoteDir(`${controlDir}/runs`);
    const ready = await readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null);
    if (ready?.version === CONTROLLER_VERSION && ready?.codeHash === codeHash) {
        const heartbeat = await readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
        const readyPid = Number(ready.pid);
        if (readyPid > 0 && await isAlive(readyPid)
            && (heartbeat?.pid === readyPid && Date.now() - Number(heartbeat.updatedAt || 0) < 15000
                || Date.now() - Number(ready.startedAt || 0) < 15000)) {
            void import('./RunEventStream.js').then((module) => module.ensureRunEventStream()).catch(() => {});
            return { controlDir, controllerDir, ready };
        }
    }
    await stopStaleOrchestrator(controlDir, controllerDir);
    try { await runRemote(`rm -f ${shQuote(`${controlDir}/orchestrator.ready.json`)}`).catch(() => {}); } catch { /* ignore */ }
    try {
        await startOrchestrator(controllerDir, controlDir, codeHash);
        const started = await waitReady(controlDir, codeHash);
        void import('./RunEventStream.js').then((module) => module.ensureRunEventStream()).catch(() => {});
        return { controlDir, controllerDir, ready: started };
    } catch (error) {
        await stopStaleOrchestrator(controlDir, controllerDir).catch(() => {});
        const restored = await rollbackControllerDeployment(deployed).catch(() => false);
        if (restored) {
            try {
                await startOrchestrator(controllerDir, controlDir, deployed.previousCodeHash || '');
                const started = await waitReady(controlDir, deployed.previousCodeHash || '');
                return { controlDir, controllerDir, ready: started, rolledBack: true };
            } catch { /* fall through to original error */ }
        }
        throw error;
    }
}

async function isReadyHealthy(result) {
    if (!result?.controlDir) return false;
    const heartbeat = await readRemoteJson(`${result.controlDir}/orchestrator.heartbeat.json`, null).catch(() => null);
    if (!heartbeat?.pid || Date.now() - Number(heartbeat.updatedAt || 0) > 15000) return false;
    return isAlive(heartbeat.pid);
}

let lastUpgradeAttempt = 0;

export async function getSchedulerStatus(allowUpgrade = true) {
    try {
        const controlDir = await getOrchestratorControlDir();
        const [ready, heartbeat, stopped] = await Promise.all([
            readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null),
            readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null),
            readRemoteJson(`${controlDir}/orchestrator.stopped.json`, null).catch(() => null),
        ]);
        const updatedAt = Number(heartbeat?.updatedAt || ready?.startedAt || 0);
        const ageMs = updatedAt ? Date.now() - updatedAt : null;
        const online = !!(heartbeat?.pid && ageMs != null && ageMs < 15000);
        const version = String(ready?.version || heartbeat?.version || '');
        const activeRuns = Array.isArray(heartbeat?.runs) ? heartbeat.runs.length : 0;
        const lastActivity = Math.max(Number(heartbeat?.lastActivity) || 0, Number(ready?.startedAt) || 0);
        const idleExitSeconds = Math.max(1, Number(heartbeat?.idleExitSeconds) || 60);
        const working = online && (activeRuns > 0 || (lastActivity > 0 && Date.now() - lastActivity < idleExitSeconds * 1000));
        const localCodeHash = (() => { try { return getLocalControllerCodeHash(); } catch { return ''; } })();
        const codeHashMismatch = !!(localCodeHash && ready?.codeHash !== localCodeHash);
        if (allowUpgrade && online && (version !== CONTROLLER_VERSION || codeHashMismatch) && activeRuns === 0 && Date.now() - lastUpgradeAttempt > 30000) {
            lastUpgradeAttempt = Date.now();
            resetOrchestratorCache();
            await ensureOrchestrator().catch(() => null);
            return getSchedulerStatus(false);
        }
        return {
            status: online ? 'online' : ((ready || heartbeat) ? 'stale' : 'offline'),
            online,
            version,
            pid: Number(heartbeat?.pid || ready?.pid) || null,
            activeRuns,
            working,
            lastActivity,
            idleExitSeconds,
            ageMs,
            startedAt: Number(ready?.startedAt || stopped?.startedAt || heartbeat?.startedAt || 0) || null,
            lastHeartbeatAt: Number(heartbeat?.updatedAt || 0) || null,
            stoppedAt: Number(stopped?.stoppedAt || 0) || null,
            controlDir,
        };
    } catch (error) {
        return { status: 'offline', online: false, version: '', pid: null, activeRuns: 0, ageMs: null, error: error.message };
    }
}

export async function getSchedulerLogs(lines = 400) {
    try {
        const controlDir = await getOrchestratorControlDir();
        const [log, boot, structured] = await Promise.all([
            tailRemoteFile(`${controlDir}/orchestrator.log`, lines),
            tailRemoteFile(`${controlDir}/orchestrator.boot.log`, 120),
            tailRemoteFile(`${controlDir}/orchestrator-events.jsonl`, Math.min(500, lines)),
        ]);
        return { controlDir, log: String(log || ''), boot: String(boot || ''), structured: String(structured || '') };
    } catch (error) {
        return { controlDir: '', log: '', boot: '', error: error.message };
    }
}

export async function restartScheduler() {
    try {
        const controlDir = await getOrchestratorControlDir();
        const [ready, heartbeat] = await Promise.all([
            readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null),
            readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null),
        ]);
        const activeStatuses = new Set(['preparing', 'running', 'starting', 'pausing', 'paused', 'resuming', 'canceling']);
        const activeRuns = (heartbeat?.runs || []).filter((run) => activeStatuses.has(String(run?.status || '')));
        if (activeRuns.length > 0) {
            throw new Error('有正在运行的作业，不能重启调度器');
        }
        const pid = Number(ready?.pid);
        if (pid > 0) {
            const script = [
                `pid=${pid}`,
                'if kill -0 "$pid" 2>/dev/null; then',
                '  cmd=$(tr \'\\0\' \' \' < /proc/$pid/cmdline 2>/dev/null || true)',
                `  if printf %s "$cmd" | grep -Fq 'orchestrator.cjs' && printf %s "$cmd" | grep -Fq ${shQuote(controlDir)}; then`,
                '    kill -TERM "$pid" 2>/dev/null || true',
                '    sleep 0.8',
                '    kill -KILL "$pid" 2>/dev/null || true',
                '  fi',
                'fi',
            ].join('\n');
            await runRemote(script).catch(() => {});
        }
        try { await runRemote(`rm -f ${shQuote(`${controlDir}/orchestrator.ready.json`)}`).catch(() => {}); } catch { /* ignore */ }
        resetOrchestratorCache();
        await ensureOrchestrator();
        return getSchedulerStatus(false);
    } catch (error) {
        return { status: 'offline', online: false, error: error.message };
    }
}

export async function getSchedulerDiagnostics() {
    try {
        const controlDir = await getOrchestratorControlDir();
        const [status, logs, ready, heartbeat, stopped, proc] = await Promise.all([
            getSchedulerStatus(false),
            getSchedulerLogs(200),
            readRemoteJson(`${controlDir}/orchestrator.ready.json`, null).catch(() => null),
            readRemoteJson(`${controlDir}/orchestrator.heartbeat.json`, null).catch(() => null),
            readRemoteJson(`${controlDir}/orchestrator.stopped.json`, null).catch(() => null),
            runRemote("ps -eo pid,ppid,stat,etime,cmd | grep -E 'orchestrator.cjs|sample-worker.cjs|controller.cjs' | grep -v grep || true").catch(() => null),
        ]);
        const payload = {
            generatedAt: new Date().toISOString(),
            controlDir,
            status,
            ready,
            heartbeat,
            stopped,
            processes: String(proc?.stdout || '').trim(),
            orchestratorLog: logs.log || '',
            bootLog: logs.boot || '',
            structuredLog: logs.structured || '',
        };
        return {
            ...payload,
            text: `BioSlurm scheduler diagnostics\n${JSON.stringify(payload, null, 2)}`,
        };
    } catch (error) {
        return { error: error.message, text: `BioSlurm scheduler diagnostics error: ${error.message}` };
    }
}

const DEFAULT_SCHEDULER_CONFIG = { idleExitSeconds: 60, logMaxBytes: 5 * 1024 * 1024 };

export async function getSchedulerConfig() {
    try {
        const controlDir = await getOrchestratorControlDir();
        const saved = await readRemoteJson(`${controlDir}/scheduler-config.json`, null).catch(() => null);
        return {
            idleExitSeconds: Math.max(10, Math.min(3600, Number(saved?.idleExitSeconds) || DEFAULT_SCHEDULER_CONFIG.idleExitSeconds)),
            logMaxBytes: Math.max(1024 * 1024, Math.min(100 * 1024 * 1024, Number(saved?.logMaxBytes) || DEFAULT_SCHEDULER_CONFIG.logMaxBytes)),
        };
    } catch {
        return { ...DEFAULT_SCHEDULER_CONFIG };
    }
}

export async function saveSchedulerConfig(patch = {}) {
    const controlDir = await getOrchestratorControlDir();
    const current = await getSchedulerConfig();
    const next = {
        idleExitSeconds: Math.max(10, Math.min(3600, Number(patch.idleExitSeconds) || current.idleExitSeconds)),
        logMaxBytes: Math.max(1024 * 1024, Math.min(100 * 1024 * 1024, Number(patch.logMaxBytes) || current.logMaxBytes)),
    };
    await writeRemoteJson(`${controlDir}/scheduler-config.json`, next);
    return next;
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

async function sendOrchestratorCommandOnce(action, payload = {}, timeoutMs = 20000, requestId = '') {
    const { controlDir } = await ensureOrchestrator();
    const commandId = requestId || `req_${Date.now()}_${(requestSeq += 1)}_${crypto.randomBytes(3).toString('hex')}`;
    const commandPath = `${controlDir}/commands/${commandId}.json`;
    const responsePath = `${controlDir}/responses/${commandId}.json`;
    await writeRemoteJson(commandPath, {
        requestId: commandId,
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
    const requestId = `req_${Date.now()}_${(requestSeq += 1)}_${crypto.randomBytes(3).toString('hex')}`;
    try {
        return await sendOrchestratorCommandOnce(action, payload, timeoutMs, requestId);
    } catch (error) {
        // 首次超时往往意味着 Orchestrator 在命令写入后被重启/替换。
        // 重新做一次健康检查并重试；run.start 等命令本身是幂等的。
        readyPromise = null;
        try {
            await ensureOrchestrator();
        } catch {
            throw error;
        }
        return sendOrchestratorCommandOnce(action, payload, timeoutMs, requestId);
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
