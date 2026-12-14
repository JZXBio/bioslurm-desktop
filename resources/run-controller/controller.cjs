#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { readJson, writeJsonAtomic, appendLine } = require('./lib/fsx');
const { loadState, saveState } = require('./lib/state');
const { runMetaFile } = require('./lib/layout');
const { runScheduler } = require('./lib/scheduler');

const VERSION = '1.84.0';

function arg(name) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : null;
}

function fail(message) {
    console.error(message);
    process.exit(1);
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
    } catch { /* process may already be gone */ }
}

function cleanupStaleTasks(rawState, root) {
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
            if (typeof timer.unref === 'function') timer.unref();
        }
    }
}

const runRoot = path.resolve(String(arg('root') || process.env.BIOSLURM_RUN_ROOT || ''));
if (!runRoot) fail('missing --root');
const sampleFilter = String(arg('sample') || '').trim();
const sampleCpus = Math.max(0, Number(arg('sample-cpus')) || 0);
const suffix = sampleFilter ? `.${sampleFilter.replace(/[^a-zA-Z0-9._-]+/g, '_')}` : '';
const planFile = path.resolve(String(arg('plan') || runMetaFile(runRoot, 'plan.json')));
const stateFile = path.resolve(String(arg('state') || runMetaFile(runRoot, `state${suffix}.json`)));
const controlFile = runMetaFile(runRoot, `control${suffix}.json`);
const lockFile = runMetaFile(runRoot, `controller${suffix}.lock`);
const heartbeatFile = runMetaFile(runRoot, `heartbeat${suffix}.json`);
const logFile = runMetaFile(runRoot, `controller${suffix}.log`);

const plan = readJson(planFile, null);
if (!plan || !Array.isArray(plan.samples)) fail('invalid plan.json');
if (sampleFilter) {
    plan.samples = plan.samples.filter((item) => item.sampleKey === sampleFilter);
    if (plan.samples.length === 0) fail(`sample not found: ${sampleFilter}`);
}
if (!fs.existsSync(controlFile)) writeJsonAtomic(controlFile, { action: '', revision: 0 });

const previous = readJson(lockFile, null);
if (previous?.pid) {
    try {
        process.kill(previous.pid, 0);
        fail(`controller already running pid=${previous.pid}`);
    } catch (error) {
        if (error.code !== 'ESRCH') fail(error.message);
    }
}
writeJsonAtomic(lockFile, { pid: process.pid, version: VERSION, startedAt: Date.now() });
appendLine(logFile, `controller start pid=${process.pid} root=${runRoot}`);

const previousState = readJson(stateFile, null);
cleanupStaleTasks(previousState, runRoot);

const state = loadState(stateFile, plan);
state.status = 'running';
saveState(stateFile, state);

const ctx = {
    runRoot,
    plan,
    state,
    stateFile,
    controlFile,
    logFile,
    children: new Map(),
    cancelled: false,
    cancelledSamples: new Set(),
    lastSampleCancelRevision: 0,
    lastSampleRetryRevision: 0,
    sampleCpus,
};

const heartbeat = setInterval(() => {
    try {
        writeJsonAtomic(heartbeatFile, {
            pid: process.pid,
            version: VERSION,
            status: ctx.state.status,
            updatedAt: Date.now(),
            running: [...ctx.children.keys()],
        });
    } catch (error) {
        appendLine(logFile, `heartbeat failed: ${error.message}`);
    }
}, 5000);

process.on('SIGTERM', () => {
    ctx.cancelled = true;
    for (const child of ctx.children.values()) {
        killProcess(child.pid, 'SIGTERM');
    }
});
process.on('SIGINT', () => {
    ctx.cancelled = true;
    for (const child of ctx.children.values()) {
        killProcess(child.pid, 'SIGTERM');
    }
});

setTimeout(() => {
    runScheduler(ctx)
        .catch((error) => {
            ctx.state.status = 'failed';
            ctx.state.error = error.message;
            ctx.state.finishedAt = Date.now();
            saveState(stateFile, ctx.state);
            appendLine(logFile, `scheduler failed: ${error.stack || error.message}`);
        })
        .finally(() => {
            clearInterval(heartbeat);
            try { fs.unlinkSync(lockFile); } catch { /* ignore */ }
            appendLine(logFile, `controller exit status=${ctx.state.status}`);
        });
}, 600);
