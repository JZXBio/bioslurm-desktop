import fs from 'fs';
import os from 'os';
import path from 'path';
import net from 'net';
import assert from 'assert';
import { spawn } from 'child_process';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-faults-'));
const controlDir = path.join(root, 'control');
const orchestrator = path.resolve('resources/run-controller/orchestrator.cjs');
let child = null;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(check, timeout = 8000, interval = 100) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        const value = await check();
        if (value) return value;
        await sleep(interval);
    }
    throw new Error('timeout waiting for condition');
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

async function start() {
    child = spawn(process.execPath, [orchestrator, '--control-dir', controlDir, '--instance', 'fault-test', '--code-hash', 'testhash'], {
        stdio: ['ignore', 'ignore', 'ignore'],
    });
    return waitFor(() => readJson(path.join(controlDir, 'orchestrator.ready.json')));
}

async function stop(signal = 'SIGTERM') {
    if (!child) return;
    const closed = new Promise((resolve) => child.once('exit', resolve));
    try {
        if (process.platform !== 'win32' && signal === 'SIGTERM') child.kill('SIGCONT');
        child.kill(signal);
    } catch { /* already exited */ }
    await Promise.race([closed, sleep(6000)]);
    child = null;
}

function writeCommand(requestId, action) {
    fs.mkdirSync(path.join(controlDir, 'commands'), { recursive: true });
    fs.mkdirSync(path.join(controlDir, 'responses'), { recursive: true });
    fs.writeFileSync(path.join(controlDir, 'commands', `${requestId}.json`), JSON.stringify({ action }));
}

async function sendCommand(requestId, action, timeout = 8000) {
    writeCommand(requestId, action);
    return waitFor(() => readJson(path.join(controlDir, 'responses', `${requestId}.json`)), timeout);
}

async function responseWithin(requestId, timeout = 1200) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        const response = readJson(path.join(controlDir, 'responses', `${requestId}.json`));
        if (response) return response;
        await sleep(80);
    }
    return null;
}

function eventAuth() {
    return new Promise((resolve, reject) => {
        const endpoint = readJson(path.join(controlDir, 'events.port'));
        if (!endpoint?.port || !endpoint?.token) { reject(new Error('events endpoint not ready')); return; }
        const socket = net.connect(Number(endpoint.port), '127.0.0.1');
        const timer = setTimeout(() => { socket.destroy(); reject(new Error('event auth timeout')); }, 5000);
        let buffer = '';
        socket.on('connect', () => socket.write(JSON.stringify({ type: 'auth', token: endpoint.token }) + '\n'));
        socket.on('data', (chunk) => {
            buffer += chunk.toString('utf8');
            let index = buffer.indexOf('\n');
            while (index >= 0) {
                const line = buffer.slice(0, index);
                buffer = buffer.slice(index + 1);
                index = buffer.indexOf('\n');
                if (!line.trim()) continue;
                const message = JSON.parse(line);
                if (message.type === 'ready') {
                    clearTimeout(timer);
                    socket.destroy();
                    resolve(message);
                    return;
                }
            }
        });
        socket.on('error', (error) => { clearTimeout(timer); reject(error); });
    });
}

try {
    let ready = await start();
    assert.ok(ready.version, 'ready version should exist');
    assert.strictEqual(ready.codeHash, 'testhash');
    await waitFor(() => readJson(path.join(controlDir, 'events.port')));
    const eventReady = await eventAuth();
    assert.strictEqual(eventReady.version, ready.version);

    const ping = await sendCommand('ping-1', 'orchestrator.ping');
    assert.strictEqual(ping.ok, true);
    const firstSeq = Number(eventReady.seq) || 0;

    // Stale .running marker for a safe action must be retried, not rejected.
    fs.writeFileSync(path.join(controlDir, 'commands', 'safe-retry.json'), JSON.stringify({ action: 'orchestrator.ping' }));
    fs.writeFileSync(path.join(controlDir, 'commands', 'safe-retry.running'), JSON.stringify({ startedAt: Date.now() }));
    const safe = await waitFor(() => readJson(path.join(controlDir, 'responses', 'safe-retry.json')));
    assert.strictEqual(safe.ok, true);

    // Stale .running marker for an unknown action must return an error.
    fs.writeFileSync(path.join(controlDir, 'commands', 'unknown-retry.json'), JSON.stringify({ action: 'unknown.action' }));
    fs.writeFileSync(path.join(controlDir, 'commands', 'unknown-retry.running'), JSON.stringify({ startedAt: Date.now() }));
    const unknown = await waitFor(() => readJson(path.join(controlDir, 'responses', 'unknown-retry.json')));
    assert.strictEqual(unknown.ok, false);

    // Event stream reconnect must receive a snapshot with a non-decreasing seq.
    const reconnect = await eventAuth();
    assert.ok(Number(reconnect.seq) >= firstSeq, 'event seq should not move backwards');

    // A hung Controller must not silently consume commands; after resume it should process them.
    if (process.platform !== 'win32') {
        writeCommand('rpc-timeout', 'orchestrator.ping');
        const heartbeatBefore = readJson(path.join(controlDir, 'orchestrator.heartbeat.json'));
        child.kill('SIGSTOP');
        await sleep(1500);
        const duringHang = await responseWithin('rpc-timeout', 700);
        assert.strictEqual(duringHang, null, 'no response while Controller is stopped');
        await sleep(3500);
        const heartbeatAfter = readJson(path.join(controlDir, 'orchestrator.heartbeat.json'));
        assert.strictEqual(heartbeatAfter.updatedAt, heartbeatBefore.updatedAt, 'heartbeat should be frozen while stopped');
        child.kill('SIGCONT');
        const resumed = await waitFor(() => readJson(path.join(controlDir, 'responses', 'rpc-timeout.json')));
        assert.strictEqual(resumed.ok, true);
    }

    // Hard crash: lock/ready files remain, restart must take over the stale instance.
    await stop('SIGKILL');
    assert.ok(fs.existsSync(path.join(controlDir, 'controller.lock')) || fs.existsSync(path.join(controlDir, 'orchestrator.lock')), 'lock file should survive a hard crash');
    ready = await start();
    assert.ok(ready.pid, 'Controller should restart after hard crash');
    const afterCrash = await sendCommand('ping-after-crash', 'orchestrator.ping');
    assert.strictEqual(afterCrash.ok, true);

    // Duplicate request id while a response already exists must not execute a second time.
    writeCommand('duplicate-ping', 'orchestrator.ping');
    const duplicateFirst = await waitFor(() => readJson(path.join(controlDir, 'responses', 'duplicate-ping.json')));
    const firstFinishedAt = duplicateFirst.finishedAt;
    writeCommand('duplicate-ping', 'orchestrator.ping');
    await waitFor(() => !fs.existsSync(path.join(controlDir, 'commands', 'duplicate-ping.json')), 5000);
    assert.strictEqual(readJson(path.join(controlDir, 'responses', 'duplicate-ping.json')).finishedAt, firstFinishedAt, 'duplicate request must reuse the existing response');

    await stop();
    console.log('scheduler fault tests passed');
} finally {
    try { if (child) child.kill('SIGCONT'); } catch { /* ignore */ }
    await stop().catch(() => {});
    fs.rmSync(root, { recursive: true, force: true });
}
