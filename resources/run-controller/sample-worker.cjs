#!/usr/bin/env node
'use strict';

/**
 * Slurm Sample Worker。
 *
 * 只执行 Orchestrator 下发的任务，不解析 plan、不做依赖调度。
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { readJson, writeJsonAtomic, appendLine } = require('./lib/fsx');

const VERSION = '1.56.0';

function arg(name) {
    const index = process.argv.indexOf(`--${name}`);
    return index >= 0 ? process.argv[index + 1] : null;
}

const runRoot = path.resolve(String(arg('run-root') || ''));
const sampleKey = String(arg('sample') || '');
const jobDir = path.resolve(String(arg('job-dir') || ''));
const token = String(arg('token') || '');
if (!runRoot || !sampleKey || !jobDir) {
    console.error('usage: sample-worker.cjs --run-root <dir> --sample <key> --job-dir <dir>');
    process.exit(1);
}

const commandsDir = path.join(jobDir, 'commands');
const resultsDir = path.join(jobDir, 'results');
const heartbeatFile = path.join(jobDir, 'worker.heartbeat.json');
const readyFile = path.join(jobDir, 'worker.ready.json');
const logFile = path.join(jobDir, 'worker.log');
fs.mkdirSync(commandsDir, { recursive: true });
fs.mkdirSync(resultsDir, { recursive: true });

function processGroupId(pid) {
    try {
        const text = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
        const close = text.lastIndexOf(')');
        if (close < 0) return null;
        const group = Number(text.slice(close + 2).split(' ')[2]);
        return Number.isFinite(group) ? group : null;
    } catch {
        return null;
    }
}

function killProcess(pid, signal) {
    const value = Number(pid);
    if (!Number.isFinite(value) || value <= 0) return;
    try {
        const group = processGroupId(value);
        if (group === value) process.kill(-value, signal);
        else process.kill(value, signal);
    } catch {
        /* ignore */
    }
}

const running = new Map();
const processing = new Set();
let stopped = false;

function resultPath(requestId) {
    return path.join(resultsDir, `${requestId}.json`);
}

function writeResult(payload) {
    writeJsonAtomic(resultPath(payload.requestId), payload);
}

function startTask(command) {
    const requestId = String(command.requestId || '');
    const taskKey = String(command.taskKey || '');
    if (!requestId || !taskKey) return;
    const stdoutPath = String(command.stdoutPath || path.join(jobDir, `${requestId}.stdout.log`));
    const stderrPath = String(command.stderrPath || path.join(jobDir, `${requestId}.stderr.log`));
    fs.mkdirSync(path.dirname(stdoutPath), { recursive: true });
    fs.mkdirSync(path.dirname(stderrPath), { recursive: true });
    const outFd = fs.openSync(stdoutPath, 'a');
    const errFd = fs.openSync(stderrPath, 'a');
    let child;
    try {
        child = spawn('bash', ['-lc', String(command.command || '')], {
            cwd: String(command.cwd || runRoot),
            env: { ...process.env, ...(command.env || {}) },
            detached: true,
            stdio: ['ignore', outFd, errFd],
        });
    } catch (error) {
        try { fs.closeSync(outFd); fs.closeSync(errFd); } catch { /* ignore */ }
        writeResult({
            requestId,
            taskKey,
            attempt: Number(command.attempt) || 0,
            status: 'failed',
            exitCode: -1,
            signal: null,
            pid: null,
            error: error.message,
            startedAt: Date.now(),
            finishedAt: Date.now(),
            stdoutPath,
            stderrPath,
        });
        return;
    }
    const startedAt = Date.now();
    running.set(taskKey, { child, requestId, taskKey, stdoutPath, stderrPath, startedAt });
    appendLine(logFile, `task start ${sampleKey}/${taskKey} pid=${child.pid}`);
    child.on('close', (code, signal) => {
        running.delete(taskKey);
        try { fs.closeSync(outFd); fs.closeSync(errFd); } catch { /* ignore */ }
        writeResult({
            requestId,
            taskKey,
            attempt: Number(command.attempt) || 0,
            status: code === 0 ? 'completed' : (signal ? 'canceled' : 'failed'),
            exitCode: code == null ? -1 : code,
            signal: signal || null,
            pid: child.pid || null,
            error: code === 0 ? null : (signal ? `signal ${signal}` : `exit ${code}`),
            startedAt,
            finishedAt: Date.now(),
            stdoutPath,
            stderrPath,
        });
        appendLine(logFile, `task finish ${sampleKey}/${taskKey} code=${code} signal=${signal || ''}`);
    });
    child.on('error', (error) => {
        running.delete(taskKey);
        try { fs.closeSync(outFd); fs.closeSync(errFd); } catch { /* ignore */ }
        writeResult({
            requestId,
            taskKey,
            attempt: Number(command.attempt) || 0,
            status: 'failed',
            exitCode: -1,
            signal: null,
            pid: child.pid || null,
            error: error.message,
            startedAt,
            finishedAt: Date.now(),
            stdoutPath,
            stderrPath,
        });
    });
}

function stopAll() {
    stopped = true;
    for (const entry of running.values()) {
        killProcess(entry.child.pid, 'SIGTERM');
    }
    setTimeout(() => {
        for (const entry of running.values()) killProcess(entry.child.pid, 'SIGKILL');
        try {
            const current = readJson(readyFile, null);
            if (current?.pid === process.pid) fs.unlinkSync(readyFile);
        } catch { /* ignore */ }
        process.exit(0);
    }, 1200).unref?.();
}

function handleCommand(fileName) {
    const filePath = path.join(commandsDir, fileName);
    const command = readJson(filePath, null);
    if (!command) return;
    const action = String(command.action || '');
    if (action === 'run-task') {
        startTask(command);
    } else if (action === 'cancel-task') {
        const entry = running.get(String(command.taskKey || ''));
        if (entry) {
            killProcess(entry.child.pid, 'SIGTERM');
            const timer = setTimeout(() => killProcess(entry.child.pid, 'SIGKILL'), 1500);
            timer.unref?.();
        }
        writeResult({
            requestId: String(command.requestId || `cancel_${Date.now()}`),
            taskKey: String(command.taskKey || ''),
            status: 'canceled',
            exitCode: null,
            signal: 'SIGTERM',
            pid: entry?.child?.pid || null,
            error: 'Cancelled',
            startedAt: entry?.startedAt || null,
            finishedAt: Date.now(),
            stdoutPath: entry?.stdoutPath || '',
            stderrPath: entry?.stderrPath || '',
        });
    } else if (action === 'stop') {
        writeResult({
            requestId: String(command.requestId || `stop_${Date.now()}`),
            taskKey: '',
            status: 'stopped',
            exitCode: 0,
            signal: null,
            pid: process.pid,
            error: null,
            startedAt: Date.now(),
            finishedAt: Date.now(),
        });
        stopAll();
    }
    try { fs.unlinkSync(filePath); } catch { /* ignore */ }
}

function scanCommands() {
    let names = [];
    try {
        names = fs.readdirSync(commandsDir).filter((name) => name.endsWith('.json'));
    } catch {
        return;
    }
    for (const name of names) {
        if (processing.has(name)) continue;
        processing.add(name);
        try {
            handleCommand(name);
        } catch (error) {
            appendLine(logFile, `command failed ${name}: ${error.message}`);
        } finally {
            processing.delete(name);
        }
    }
}

writeJsonAtomic(readyFile, {
    pid: process.pid,
    version: VERSION,
    token,
    sampleKey,
    runRoot,
    jobDir,
    startedAt: Date.now(),
});
appendLine(logFile, `worker start sample=${sampleKey} pid=${process.pid}`);

const writeHeartbeat = () => {
    try {
        writeJsonAtomic(heartbeatFile, {
            pid: process.pid,
            version: VERSION,
            token,
            sampleKey,
            updatedAt: Date.now(),
            running: [...running.keys()],
        });
    } catch (error) {
        appendLine(logFile, `heartbeat failed: ${error.message}`);
    }
};
writeHeartbeat();
const heartbeat = setInterval(writeHeartbeat, 3000);

let watcher = null;
try {
    watcher = fs.watch(commandsDir, () => scanCommands());
} catch {
    watcher = null;
}
const fallback = setInterval(scanCommands, 500);
scanCommands();

function shutdown() {
    if (stopped) return;
    stopAll();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('exit', () => {
    if (heartbeat) clearInterval(heartbeat);
    if (fallback) clearInterval(fallback);
    try { watcher?.close(); } catch { /* ignore */ }
    try {
        const current = readJson(readyFile, null);
        if (current?.pid === process.pid) fs.unlinkSync(readyFile);
    } catch { /* ignore */ }
});
