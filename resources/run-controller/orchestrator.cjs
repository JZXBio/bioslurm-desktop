#!/usr/bin/env node
'use strict';

/**
 * BioSlurm 连接级 Run Orchestrator。
 *
 * 一个远程用户/服务器只运行一个实例；进程独立于 agent.js。
 * 当前阶段实现的执行器为 direct；Slurm 由后续 Sample Worker 扩展。
 * 与 Electron 的协议：<control-dir>/commands/*.json -> responses/*.json。
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const crypto = require('crypto');
const { readJson, writeJsonAtomic, appendLine } = require('./lib/fsx');
const { loadState, saveState, setStateSavedListener } = require('./lib/state');
const { runScheduler } = require('./lib/scheduler');
const { SlurmManager } = require('./lib/slurm-manager');
const { runMetaDir, runMetaFile } = require('./lib/layout');

const VERSION = '1.84.0';
const MAX_SCHEDULER_LOG_BYTES = 5 * 1024 * 1024;
const DEFAULT_SCHEDULER_CONFIG = { idleExitSeconds: 60, logMaxBytes: MAX_SCHEDULER_LOG_BYTES };
let schedulerLogMaxBytes = MAX_SCHEDULER_LOG_BYTES;

function appendSchedulerLog(file, line) {
    try {
        if (fs.existsSync(file) && fs.statSync(file).size > schedulerLogMaxBytes) {
            fs.renameSync(file, `${file}.1`);
        }
    } catch { /* ignore rotation errors */ }
    appendLine(file, line);
}

function arg(name) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : null;
}

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function processGroupId(pid) {
    try {
        const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        const close = text.lastIndexOf(')');
        if (close < 0) return null;
        const fields = text.slice(close + 2).split(' ');
        const group = Number(fields[2]);
        return Number.isFinite(group) ? group : null;
    } catch {
        return null;
    }
}

function processCwd(pid) {
    try {
        return fs.readlinkSync(`/proc/${pid}/cwd`);
    } catch {
        return '';
    }
}

function killProcess(pid, signal) {
    try {
        const group = processGroupId(pid);
        if (group === pid) process.kill(-pid, signal);
        else process.kill(pid, signal);
    } catch {
        /* process may already be gone */
    }
}

function cleanupStaleTasks(rawState, root, logFile) {
    const sampleRoot = path.join(root, 'samples');
    for (const sample of Object.values(rawState?.samples || {})) {
        for (const [taskKey, task] of Object.entries(sample?.tasks || {})) {
            const pid = Number(task?.pid);
            if (!Number.isFinite(pid) || pid <= 0) continue;
            if (task.status === 'completed') continue;
            const cwd = processCwd(pid);
            if (!cwd || !(cwd === sampleRoot || cwd.startsWith(`${sampleRoot}${path.sep}`))) continue;
            killProcess(pid, 'SIGTERM');
            appendLine(logFile, `cleanup stale task ${taskKey} pid=${pid} cwd=${cwd}`);
            const timer = setTimeout(() => {
                const stillCwd = processCwd(pid);
                if (stillCwd === cwd) killProcess(pid, 'SIGKILL');
            }, 1500);
            timer.unref?.();
        }
    }
}

function isPidAlive(pid) {
    const value = Number(pid);
    if (!Number.isFinite(value) || value <= 0) return false;
    try {
        process.kill(value, 0);
        return true;
    } catch {
        return false;
    }
}

class RunRuntime {
    constructor(orchestrator, spec) {
        this.orchestrator = orchestrator;
        this.spec = spec;
        this.runId = String(spec.runId || '');
        this.root = path.resolve(String(spec.runRoot || ''));
        this.plan = spec.plan;
        this.config = spec.config || {};
        this.mode = String(spec.mode || 'direct');
        this.onlySampleKeys = Array.isArray(spec.onlySampleKeys) ? spec.onlySampleKeys : [];
        this.onlyTaskKeys = Array.isArray(spec.onlyTaskKeys) ? spec.onlyTaskKeys : [];
        this.sampleCpus = Math.max(0, Number(spec.sampleCpus) || 0);
        this.cpuBudgetTotal = Math.max(0, Number(spec.cpuBudgetTotal) || 0);
        this.stateFile = path.resolve(String(spec.stateFile || runMetaFile(this.root, 'state.json')));
        this.controlFile = runMetaFile(this.root, 'control.json');
        this.heartbeatFile = runMetaFile(this.root, 'heartbeat.json');
        this.lockFile = runMetaFile(this.root, 'controller.lock');
        this.logFile = runMetaFile(this.root, 'controller.log');
        this.ctx = null;
        this.heartbeat = null;
        this.stopped = false;
        this.promise = null;
    }

    validate() {
        if (!this.runId) throw new Error('missing runId');
        if (!this.root) throw new Error('missing runRoot');
        if (!this.plan || !Array.isArray(this.plan.samples)) throw new Error('invalid plan');
    }

    async start() {
        this.validate();
        if (this.promise) return this;
        fs.mkdirSync(this.root, { recursive: true });
        // 新的一次 runtime 启动必须清空旧的 cancel/cancel-sample 控制动作，
        // 否则重试/重跑后控制器会立刻再次读到上一次的取消命令。
        writeJsonAtomic(this.controlFile, { action: '', revision: 0 });
        const previous = readJson(this.lockFile, null);
        if (previous?.pid && previous.pid !== process.pid && isPidAlive(previous.pid)) {
            // 旧 controller 或旧 orchestrator 仍在运行。新运行应由调用方选择新 runRoot；
            // 这里不杀旧进程，直接拒绝，避免破坏旧运行。
            throw new Error(`run ${this.runId} already has controller pid=${previous.pid}`);
        }
        writeJsonAtomic(this.lockFile, {
            pid: 0,
            orchestratorPid: process.pid,
            orchestrator: true,
            runId: this.runId,
            version: VERSION,
            startedAt: Date.now(),
        });
        appendLine(this.logFile, `orchestrator start run=${this.runId} pid=${process.pid} root=${this.root}`);

        const previousState = readJson(this.stateFile, null);
        cleanupStaleTasks(previousState, this.root, this.logFile);
        const state = loadState(this.stateFile, this.plan);
        if (this.onlySampleKeys.length > 0) {
            const scoped = new Set(this.onlySampleKeys);
            for (const sample of this.plan.samples || []) {
                if (scoped.has(sample.sampleKey)) continue;
                const previous = previousState?.samples?.[sample.sampleKey];
                const current = state.samples?.[sample.sampleKey];
                if (!previous || !current) continue;
                for (const [taskKey, taskState] of Object.entries(current.tasks || {})) {
                    if (taskState.status === 'pending' && !previous.tasks?.[taskKey]) {
                        taskState.status = 'skipped';
                        taskState.finishedAt = Date.now();
                    }
                }
                current.status = previous.status;
                current.startedAt = previous.startedAt ?? current.startedAt;
                current.finishedAt = previous.finishedAt ?? current.finishedAt;
                current.error = previous.error ?? current.error;
            }
        }
        state.status = 'running';
        saveState(this.stateFile, state);

        const ctx = {
            runRoot: this.root,
            plan: this.plan,
            state,
            stateFile: this.stateFile,
            controlFile: this.controlFile,
            logFile: this.logFile,
            children: new Map(),
            onlySampleKeys: this.onlySampleKeys,
            taskScope: this.onlyTaskKeys.length > 0
                ? { sampleKey: this.onlySampleKeys[0] || '', keys: new Set(this.onlyTaskKeys) }
                : null,
            cancelled: false,
            cancelledSamples: new Set(),
            lastSampleCancelRevision: 0,
            lastSampleRetryRevision: 0,
            sampleCpus: this.mode === 'slurm'
                ? Math.max(1, Number(this.config?.slurm?.cpusPerSample) || 1)
                : this.sampleCpus,
            cpuBudgetTotal: this.mode === 'direct' ? this.cpuBudgetTotal : 0,
            slurmManager: null,
        };
        if (this.mode === 'slurm') {
            const manager = new SlurmManager(this.root, this.config, this.plan);
            await manager.recover();
            ctx.slurmManager = manager;
        }
        this.ctx = ctx;
        appendSchedulerLog(this.orchestrator.logFile, `run started id=${this.runId} mode=${this.mode} root=${this.root}`);
        this.orchestrator.logEvent('run', 'started', { runId: this.runId, mode: this.mode, root: this.root });

        const writeHeartbeat = () => {
            try {
                writeJsonAtomic(this.heartbeatFile, {
                    pid: process.pid,
                    version: VERSION,
                    engine: 'orchestrator',
                    runId: this.runId,
                    status: ctx.state.status,
                    updatedAt: Date.now(),
                    running: [...ctx.children.keys()],
                });
            } catch (error) {
                appendLine(this.logFile, `heartbeat failed: ${error.message}`);
            }
        };
        writeHeartbeat();
        this.heartbeat = setInterval(writeHeartbeat, 5000);

        this.promise = runScheduler(ctx)
            .catch((error) => {
                ctx.state.status = 'failed';
                ctx.state.error = error.message;
                ctx.state.finishedAt = Date.now();
                saveState(this.stateFile, ctx.state);
                appendLine(this.logFile, `scheduler failed: ${error.stack || error.message}`);
            })
            .finally(() => {
                this.stopped = true;
                if (ctx.slurmManager) void ctx.slurmManager.shutdown().catch(() => {});
                if (this.heartbeat) clearInterval(this.heartbeat);
                this.heartbeat = null;
                try {
                    writeJsonAtomic(this.heartbeatFile, {
                        pid: process.pid,
                        version: VERSION,
                        engine: 'orchestrator',
                        runId: this.runId,
                        status: ctx.state.status,
                        updatedAt: Date.now(),
                        running: [],
                    });
                } catch {
                    /* ignore */
                }
                try {
                    fs.unlinkSync(this.lockFile);
                } catch {
                    /* ignore */
                }
                this.orchestrator.onRuntimeFinished(this);
            });
        return this;
    }

    async stop() {
        const deadline = Date.now() + 10000;
        while (!this.ctx && !this.stopped && Date.now() < deadline) await sleep(50);
        this.stopped = true;
        const ctx = this.ctx;
        if (ctx) {
            ctx.cancelled = true;
            for (const child of ctx.children.values()) killProcess(child.pid, 'SIGTERM');
            if (ctx.slurmManager) await ctx.slurmManager.shutdown().catch(() => {});
            const pending = this.promise;
            if (pending) {
                await Promise.race([
                    Promise.resolve(pending).catch(() => {}),
                    sleep(15000),
                ]);
            }
            if (ctx.state && !['completed', 'failed', 'canceled'].includes(ctx.state.status)) {
                ctx.state.status = 'canceled';
                ctx.state.finishedAt = Date.now();
                ctx.state.error = '已清理并重启';
                saveState(this.stateFile, ctx.state);
            }
        }
        if (this.heartbeat) clearInterval(this.heartbeat);
        this.heartbeat = null;
        try { fs.unlinkSync(this.lockFile); } catch { /* ignore */ }
    }

    statusSnapshot() {
        return {
            runId: this.runId,
            root: this.root,
            mode: this.mode,
            status: this.ctx?.state?.status || 'pending',
            engine: 'orchestrator',
            version: VERSION,
        };
    }
}

class Orchestrator {
    constructor(controlDir, instance) {
        this.controlDir = path.resolve(controlDir);
        this.logFile = path.join(this.controlDir, 'orchestrator.log');
        this.instance = String(instance || 'default');
        this.commandsDir = path.join(this.controlDir, 'commands');
        this.responsesDir = path.join(this.controlDir, 'responses');
        this.runsDir = path.join(this.controlDir, 'runs');
        this.lockFile = path.join(this.controlDir, 'orchestrator.lock');
        this.readyFile = path.join(this.controlDir, 'orchestrator.ready.json');
        this.heartbeatFile = path.join(this.controlDir, 'orchestrator.heartbeat.json');
        this.runtimes = new Map();
        this.processing = new Set();
        this.watcher = null;
        this.heartbeat = null;
        this.stopped = false;
        this.eventsFile = path.join(this.controlDir, 'events.port');
        this.eventServer = null;
        this.eventClients = new Set();
        this.eventToken = '';
        this.eventPort = 0;
        this.pendingEvents = new Map();
        this.eventTimer = null;
        this.eventSeq = 0;
        this.eventHistory = [];
        this.eventSeqFile = path.join(this.controlDir, 'event-seq.json');
        this.eventHistoryFile = path.join(this.controlDir, 'event-history.json');
        this.structuredLogFile = path.join(this.controlDir, 'orchestrator-events.jsonl');
        this.lastActivity = Date.now();
        this.idleTimer = null;
        this.startedAt = 0;
        this.configFile = path.join(this.controlDir, 'scheduler-config.json');
        this.schedulerConfig = { ...DEFAULT_SCHEDULER_CONFIG };
    }

    broadcastRunState(state) {
        if (!state?.runId || this.eventClients.size === 0) return;
        this.pendingEvents.set(String(state.runId), state);
        if (this.eventTimer) return;
        this.eventTimer = setTimeout(() => {
            this.eventTimer = null;
            const events = [...this.pendingEvents.values()];
            this.pendingEvents.clear();
            const payloads = [];
            for (const item of events) {
                this.eventSeq += 1;
                const event = { type: 'run', runId: item.runId, state: item, seq: this.eventSeq };
                this.eventHistory.push(event);
                if (this.eventHistory.length > 200) this.eventHistory.shift();
                payloads.push(JSON.stringify(event));
            }
            try { writeJsonAtomic(this.eventSeqFile, { seq: this.eventSeq, updatedAt: Date.now() }); } catch { /* ignore */ }
            try { writeJsonAtomic(this.eventHistoryFile, { seq: this.eventSeq, events: this.eventHistory }); } catch { /* ignore */ }
            const payload = payloads.join('\n') + '\n';
            for (const socket of this.eventClients) {
                try { socket.write(payload); } catch { /* ignore */ }
            }
        }, 200);
        this.eventTimer.unref?.();
    }

    logEvent(component, action, fields = {}) {
        try {
            const line = JSON.stringify({
                ts: new Date().toISOString(),
                pid: process.pid,
                version: VERSION,
                instance: this.instance,
                component,
                action,
                ...fields,
            });
            appendSchedulerLog(this.structuredLogFile, line);
        } catch { /* ignore */ }
    }

    startEventServer() {
        try {
            const savedHistory = readJson(this.eventHistoryFile, null);
            if (savedHistory && Array.isArray(savedHistory.events)) {
                this.eventHistory = savedHistory.events.slice(-200);
                this.eventSeq = Math.max(Number(savedHistory.seq) || 0, this.eventSeq);
            }
        } catch { /* ignore */ }
        try { this.eventSeq = Math.max(this.eventSeq, Number(readJson(this.eventSeqFile, {}).seq) || 0); } catch { /* ignore */ }
        this.eventToken = crypto.randomBytes(24).toString('hex');
        this.eventServer = net.createServer((socket) => {
            let authed = false;
            let buffer = '';
            let closed = false;
            const close = () => {
                if (closed) return;
                closed = true;
                this.eventClients.delete(socket);
            };
            socket.on('close', close);
            socket.on('error', close);
            socket.on('data', (chunk) => {
                buffer += chunk.toString('utf8');
                let index = buffer.indexOf('\n');
                while (index >= 0) {
                    const line = buffer.slice(0, index).trim();
                    buffer = buffer.slice(index + 1);
                    if (line) {
                        try {
                            const message = JSON.parse(line);
                            if (!authed) {
                                if (message?.type === 'auth' && String(message.token || '') === this.eventToken) {
                                    authed = true;
                                    this.eventClients.add(socket);
                                    socket.write(JSON.stringify({ type: 'ready', version: VERSION, pid: process.pid, seq: this.eventSeq }) + '\n');
                                    const lastSeq = Number(message.lastSeq) || 0;
                                    for (const event of this.eventHistory) {
                                        if (event.seq > lastSeq) socket.write(JSON.stringify(event) + '\n');
                                    }
                                    for (const runtime of this.runtimes.values()) {
                                        const state = runtime.ctx?.state;
                                        if (state) socket.write(JSON.stringify({ type: 'run', runId: state.runId, state }) + '\n');
                                    }
                                } else {
                                    socket.destroy();
                                }
                            }
                        } catch { /* ignore malformed line */ }
                    }
                    index = buffer.indexOf('\n');
                }
            });
        });
        this.eventServer.on('error', (error) => {
            appendSchedulerLog(this.logFile, `event server error: ${error.message}`);
        });
        this.eventServer.listen(0, '127.0.0.1', () => {
            this.eventPort = this.eventServer.address().port;
            writeJsonAtomic(this.eventsFile, {
                port: this.eventPort,
                token: this.eventToken,
                pid: process.pid,
                version: VERSION,
                updatedAt: Date.now(),
            });
        });
    }

    init() {
        this.startedAt = Date.now();
        try {
            const saved = readJson(this.configFile, null) || {};
            const idleExitSeconds = Math.max(10, Math.min(3600, Number(saved.idleExitSeconds) || DEFAULT_SCHEDULER_CONFIG.idleExitSeconds));
            const logMaxBytes = Math.max(1024 * 1024, Math.min(100 * 1024 * 1024, Number(saved.logMaxBytes) || DEFAULT_SCHEDULER_CONFIG.logMaxBytes));
            this.schedulerConfig = { idleExitSeconds, logMaxBytes };
            schedulerLogMaxBytes = logMaxBytes;
        } catch { /* use defaults */ }
        fs.mkdirSync(this.commandsDir, { recursive: true });
        fs.mkdirSync(this.responsesDir, { recursive: true });
        fs.mkdirSync(this.runsDir, { recursive: true });

        const previous = readJson(this.lockFile, null);
        if (previous?.pid && previous.pid !== process.pid && isPidAlive(previous.pid)) {
            throw new Error(`orchestrator already running pid=${previous.pid}`);
        }
        writeJsonAtomic(this.lockFile, {
            pid: process.pid,
            version: VERSION,
            instance: this.instance,
            startedAt: Date.now(),
        });
        try { fs.unlinkSync(path.join(this.controlDir, 'orchestrator.stopped.json')); } catch { /* ignore */ }
        appendSchedulerLog(this.logFile, `orchestrator started pid=${process.pid} version=${VERSION} instance=${this.instance}`);
        this.logEvent('orchestrator', 'started', { controlDir: this.controlDir });
        writeJsonAtomic(this.readyFile, {
            pid: process.pid,
            version: VERSION,
            instance: this.instance,
            controlDir: this.controlDir,
            codeHash,
            startedAt: Date.now(),
        });
        const writeHeartbeat = () => {
            try {
                writeJsonAtomic(this.heartbeatFile, {
                    pid: process.pid,
                    version: VERSION,
                    instance: this.instance,
                    codeHash,
                    updatedAt: Date.now(),
                    lastActivity: this.lastActivity,
                    idleExitSeconds: this.schedulerConfig.idleExitSeconds,
                    runs: [...this.runtimes.values()].map((runtime) => runtime.statusSnapshot()),
                });
            } catch {
                /* ignore */
            }
        };
        writeHeartbeat();
        this.heartbeat = setInterval(writeHeartbeat, 3000);
        this.idleTimer = setInterval(() => {
            if (this.stopped) return;
            if (this.runtimes.size > 0) {
                this.lastActivity = Date.now();
                return;
            }
            if (Date.now() - this.lastActivity < this.schedulerConfig.idleExitSeconds * 1000) return;
            appendSchedulerLog(this.logFile, 'orchestrator idle timeout, exiting');
        this.logEvent('orchestrator', 'idle_timeout', { idleExitSeconds: this.schedulerConfig.idleExitSeconds });
            clearInterval(this.idleTimer);
            this.idleTimer = null;
            Promise.resolve()
                .then(() => this.shutdown())
                .catch(() => {})
                .finally(() => process.exit(0));
        }, 15000);
        this.idleTimer.unref?.();
    }

    async recoverRuns() {
        let entries = [];
        try {
            entries = fs.readdirSync(this.runsDir).filter((name) => name.endsWith('.json'));
        } catch {
            return;
        }
        for (const name of entries) {
            const spec = readJson(path.join(this.runsDir, name), null);
            if (!spec || !spec.runId || !spec.runRoot) continue;
            if (this.runtimes.has(spec.runId)) continue;
            const runtime = new RunRuntime(this, spec);
            const state = readJson(runtime.stateFile, null);
            if (!state) continue;
            if (!['preparing', 'running', 'canceling', 'unknown'].includes(state.status)) continue;
            this.runtimes.set(spec.runId, runtime);
            try {
                await runtime.start();
            } catch (error) {
                if (this.runtimes.get(spec.runId) === runtime) this.runtimes.delete(spec.runId);
                appendLine(runMetaFile(runtime.root, 'controller.log'), `recover failed: ${error.message}`);
            }
        }
    }

    async handleCommand(requestId) {
        const file = path.join(this.commandsDir, `${requestId}.json`);
        const markerFile = path.join(this.commandsDir, `${requestId}.running`);
        if (!fs.existsSync(file)) return;
        const command = readJson(file, null);
        if (!command) {
            // 可能是 App 正在写入（历史版本不是原子写）。不要删除文件，
            // 下一轮扫描再读取；直接删除会让 App 永远等不到 response。
            appendLine(path.join(this.controlDir, 'orchestrator.log'), `command not ready: ${file}`);
            return;
        }
        const responseFile = path.join(this.responsesDir, `${requestId}.json`);
        if (fs.existsSync(responseFile)) {
            try { fs.unlinkSync(file); } catch { /* ignore */ }
            return;
        }
        try {
            writeJsonAtomic(markerFile, { requestId, action: command.action || '', pid: process.pid, startedAt: Date.now() });
        } catch { /* ignore */ }
        let response;
        try {
            response = await this.execute(command);
        } catch (error) {
            response = { ok: false, error: error.message || 'command failed' };
        }
        writeJsonAtomic(responseFile, {
            requestId,
            ok: response.ok !== false,
            data: response.data || null,
            error: response.error || null,
            finishedAt: Date.now(),
        });
        try { fs.unlinkSync(file); } catch { /* ignore */ }
        try { fs.unlinkSync(markerFile); } catch { /* ignore */ }
    }

    async execute(command) {
        this.lastActivity = Date.now();
        const action = String(command.action || '');
        const commandMode = String(command.payload?.spec?.mode || command.payload?.mode || '');
        appendSchedulerLog(this.logFile, `command action=${action}${commandMode ? ` mode=${commandMode}` : ''}`);
        this.logEvent('command', action, { mode: commandMode, requestId: command.requestId || '' });
        const payload = command.payload || {};
        if (this.stopped) throw new Error('orchestrator stopping');
        if (action === 'run.start' || action === 'run.restart') {
            const spec = payload.spec ? payload.spec : payload;
            const runId = String(spec.runId || '');
            if (!runId) throw new Error('missing runId');
            const existing = this.runtimes.get(runId);
            if (existing && !existing.stopped) {
                return { ok: true, data: existing.statusSnapshot() };
            }
            const specFile = path.join(this.runsDir, `${runId}.json`);
            const fullSpec = { ...spec, mode: spec.mode || 'direct', updatedAt: Date.now() };
            writeJsonAtomic(specFile, fullSpec);
            const runtime = new RunRuntime(this, fullSpec);
            this.runtimes.set(runId, runtime);
            try {
                await runtime.start();
            } catch (error) {
                if (this.runtimes.get(runId) === runtime) this.runtimes.delete(runId);
                throw error;
            }
            return { ok: true, data: { ...runtime.statusSnapshot(), stateFile: runtime.stateFile } };
        }
        if (action === 'run.status') {
            const runId = String(payload.runId || '');
            const runtime = this.runtimes.get(runId);
            return { ok: true, data: runtime ? runtime.statusSnapshot() : null };
        }
        if (action === 'run.stop') {
            const runId = String(payload.runId || '');
            const runtime = this.runtimes.get(runId);
            if (!runtime) return { ok: true, data: null };
            writeJsonAtomic(runtime.controlFile, { action: 'cancel', revision: Date.now() });
            return { ok: true, data: runtime.statusSnapshot() };
        }
        if (action === 'run.clean') {
            const runId = String(payload.runId || '');
            const runtime = this.runtimes.get(runId);
            if (runtime) {
                await runtime.stop();
                if (this.runtimes.get(runId) === runtime) this.runtimes.delete(runId);
            }
            try { fs.unlinkSync(path.join(this.runsDir, `${runId}.json`)); } catch { /* ignore */ }
            return { ok: true, data: { runId, cleaned: true } };
        }
        if (action === 'orchestrator.ping') {
            return { ok: true, data: { pid: process.pid, version: VERSION, instance: this.instance } };
        }
        throw new Error(`unknown action: ${action}`);
    }

    async scanCommands() {
        let names = [];
        try {
            names = fs.readdirSync(this.commandsDir).filter((name) => name.endsWith('.json'));
        } catch {
            return;
        }
        for (const name of names) {
            const requestId = name.slice(0, -5);
            if (this.processing.has(requestId)) continue;
            if (fs.existsSync(path.join(this.responsesDir, name))) {
                try { fs.unlinkSync(path.join(this.commandsDir, name)); } catch { /* ignore */ }
                continue;
            }
            const marker = path.join(this.commandsDir, `${requestId}.running`);
            if (fs.existsSync(marker)) {
                // 上一个进程在命令执行中断。可以安全重试的动作直接重新执行，其余返回未知状态。
                const command = readJson(path.join(this.commandsDir, name), null) || {};
                const action = String(command.action || '');
                const safeActions = new Set(['run.start', 'run.restart', 'run.stop', 'run.clean', 'orchestrator.ping', 'rerun-sample', 'rerun-task', 'rerun-flow', 'cancel-flow', 'retry-sample']);
                try { fs.unlinkSync(marker); } catch { /* ignore */ }
                if (!safeActions.has(action)) {
                    try {
                        writeJsonAtomic(path.join(this.responsesDir, name), { requestId, ok: false, data: null, error: '上一条命令执行中断，结果未知', finishedAt: Date.now() });
                        fs.unlinkSync(path.join(this.commandsDir, name));
                    } catch { /* ignore */ }
                    appendLine(this.logFile, `command interrupted and unknown: ${requestId} ${action}`);
                    continue;
                }
                appendLine(this.logFile, `command interrupted, retry: ${requestId} ${action}`);
            }
            this.processing.add(requestId);
            void this.handleCommand(requestId).finally(() => this.processing.delete(requestId));
        }
    }

    start() {
        fs.mkdirSync(this.controlDir, { recursive: true });
        this.init();
        this.startEventServer();
        setStateSavedListener((_file, state) => this.broadcastRunState(state));
        try {
            this.watcher = fs.watch(this.commandsDir, () => { void this.scanCommands(); });
            this.watcher.on('error', () => { /* fallback interval below */ });
        } catch {
            this.watcher = null;
        }
        this.fallback = setInterval(() => { void this.scanCommands(); }, 1000);
        void this.recoverRuns();
        void this.scanCommands();
    }

    onRuntimeFinished(runtime) {
        if (runtime?.runId && this.runtimes.get(runtime.runId) === runtime) {
            this.runtimes.delete(runtime.runId);
        }
        this.lastActivity = Date.now();
        appendSchedulerLog(this.logFile, `runtime finished run=${runtime?.runId || ''} mode=${runtime?.mode || ''} status=${runtime?.ctx?.state?.status || ''}`);
        this.logEvent('run', 'finished', { runId: runtime?.runId || '', mode: runtime?.mode || '', status: runtime?.ctx?.state?.status || '' });
    }

    async shutdown() {
        this.stopped = true;
        appendSchedulerLog(this.logFile, `orchestrator stopping pid=${process.pid}`);
        this.logEvent('orchestrator', 'stopping', {});
        if (this.idleTimer) {
            clearInterval(this.idleTimer);
            this.idleTimer = null;
        }
        if (this.eventTimer) clearTimeout(this.eventTimer);
        for (const socket of this.eventClients) {
            try { socket.destroy(); } catch { /* ignore */ }
        }
        this.eventClients.clear();
        try { this.eventServer?.close(); } catch { /* ignore */ }
        try { fs.unlinkSync(this.eventsFile); } catch { /* ignore */ }
        if (this.heartbeat) clearInterval(this.heartbeat);
        if (this.fallback) clearInterval(this.fallback);
        try { this.watcher?.close(); } catch { /* ignore */ }
        const stops = [];
        for (const runtime of this.runtimes.values()) {
            if (runtime.ctx) {
                runtime.ctx.cancelled = true;
                for (const child of runtime.ctx.children.values()) killProcess(child.pid, 'SIGTERM');
                if (runtime.ctx.slurmManager) stops.push(runtime.ctx.slurmManager.shutdown().catch(() => {}));
            }
        }
        await Promise.allSettled(stops);
        writeJsonAtomic(path.join(this.controlDir, 'orchestrator.stopped.json'), {
            pid: process.pid,
            version: VERSION,
            instance: this.instance,
            startedAt: this.startedAt || Date.now(),
            stoppedAt: Date.now(),
        });
        try { fs.unlinkSync(this.lockFile); } catch { /* ignore */ }
        try { fs.unlinkSync(this.readyFile); } catch { /* ignore */ }
    }
}

const controlDir = String(arg('control-dir') || process.env.BIOSLURM_ORCHESTRATOR_DIR || '');
const instance = String(arg('instance') || process.env.BIOSLURM_ORCHESTRATOR_INSTANCE || 'default');
const codeHash = String(arg('code-hash') || '');
if (!controlDir) {
    console.error('missing --control-dir');
    process.exit(1);
}

const orchestrator = new Orchestrator(controlDir, instance);
try {
    orchestrator.start();
} catch (error) {
    console.error(error.message);
    process.exit(1);
}

function shutdown(signal) {
    const exitCode = signal === 'SIGINT' ? 130 : 0;
    const timer = setTimeout(() => process.exit(exitCode), 5000);
    timer.unref?.();
    Promise.resolve()
        .then(() => orchestrator.shutdown())
        .catch(() => {})
        .finally(() => {
            clearTimeout(timer);
            process.exit(exitCode);
        });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (error) => {
    try {
        appendLine(path.join(controlDir, 'orchestrator.log'), `uncaught: ${error.stack || error.message}`);
    } catch {
        /* ignore */
    }
});
process.on('unhandledRejection', (error) => {
    try {
        appendLine(path.join(controlDir, 'orchestrator.log'), `unhandled rejection: ${error?.stack || error}`);
    } catch {
        /* ignore */
    }
});
