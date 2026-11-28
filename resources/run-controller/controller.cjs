#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { readJson, writeJsonAtomic, appendLine } = require('./lib/fsx');
const { loadState, saveState } = require('./lib/state');
const { runScheduler } = require('./lib/scheduler');

const VERSION = '1.2.0';

function arg(name) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : null;
}

function fail(message) {
    console.error(message);
    process.exit(1);
}

const runRoot = path.resolve(String(arg('root') || process.env.BIOSLURM_RUN_ROOT || ''));
if (!runRoot) fail('missing --root');
const planFile = path.join(runRoot, 'plan.json');
const stateFile = path.join(runRoot, 'state.json');
const controlFile = path.join(runRoot, 'control.json');
const lockFile = path.join(runRoot, 'controller.lock');
const heartbeatFile = path.join(runRoot, 'heartbeat.json');
const logFile = path.join(runRoot, 'controller.log');

const plan = readJson(planFile, null);
if (!plan || !Array.isArray(plan.samples)) fail('invalid plan.json');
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

const state = loadState(stateFile, plan);
state.status = 'running';
saveState(stateFile, state);

const ctx = {
    runRoot,
    plan,
    state,
    stateFile,
    controlFile,
    children: new Map(),
    cancelled: false,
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
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
});
process.on('SIGINT', () => {
    ctx.cancelled = true;
    for (const child of ctx.children.values()) {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
});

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
