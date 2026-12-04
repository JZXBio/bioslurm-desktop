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
const { readJson, writeJsonAtomic, appendLine } = require('./lib/fsx');
const { loadState, saveState } = require('./lib/state');
const { runScheduler } = require('./lib/scheduler');
const { SlurmManager } = require('./lib/slurm-manager');

const VERSION = '1.12.17';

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
        this.sampleCpus = Math.max(0, Number(spec.sampleCpus) || 0);
        this.cpuBudgetTotal = Math.max(0, Number(spec.cpuBudgetTotal) || 0);
        this.stateFile = path.resolve(String(spec.stateFile || path.join(this.root, 'state.json')));
        this.controlFile = path.join(this.root, 'control.json');
        this.heartbeatFile = path.join(this.root, 'heartbeat.json');
        this.lockFile = path.join(this.root, 'controller.lock');
        this.logFile = path.join(this.root, 'controller.log');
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
        if (!fs.existsSync(this.controlFile)) writeJsonAtomic(this.controlFile, { action: '', revision: 0 });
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
    }

    init() {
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
        writeJsonAtomic(this.readyFile, {
            pid: process.pid,
            version: VERSION,
            instance: this.instance,
            controlDir: this.controlDir,
            startedAt: Date.now(),
        });
        const writeHeartbeat = () => {
            try {
                writeJsonAtomic(this.heartbeatFile, {
                    pid: process.pid,
                    version: VERSION,
                    instance: this.instance,
                    updatedAt: Date.now(),
                    runs: [...this.runtimes.values()].map((runtime) => runtime.statusSnapshot()),
                });
            } catch {
                /* ignore */
            }
        };
        writeHeartbeat();
        this.heartbeat = setInterval(writeHeartbeat, 3000);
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
                appendLine(path.join(runtime.root, 'controller.log'), `recover failed: ${error.message}`);
            }
        }
    }

    async handleCommand(requestId) {
        const file = path.join(this.commandsDir, `${requestId}.json`);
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
    }

    async execute(command) {
        const action = String(command.action || '');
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
            if (fs.existsSync(path.join(this.responsesDir, name))) continue;
            this.processing.add(requestId);
            void this.handleCommand(requestId).finally(() => this.processing.delete(requestId));
        }
    }

    start() {
        fs.mkdirSync(this.controlDir, { recursive: true });
        this.init();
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
    }

    async shutdown() {
        this.stopped = true;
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
        try { fs.unlinkSync(this.lockFile); } catch { /* ignore */ }
        try { fs.unlinkSync(this.readyFile); } catch { /* ignore */ }
    }
}

const controlDir = String(arg('control-dir') || process.env.BIOSLURM_ORCHESTRATOR_DIR || '');
const instance = String(arg('instance') || process.env.BIOSLURM_ORCHESTRATOR_INSTANCE || 'default');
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
