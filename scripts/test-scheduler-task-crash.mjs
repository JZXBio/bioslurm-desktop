import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { spawn } from 'child_process';
import { buildRunPlan } from '../electron/modules/run/RunPlanner.js';

if (process.platform === 'win32') {
    console.log('scheduler task crash test skipped on Windows');
    process.exit(0);
}

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-task-crash-'));
const controlDir = path.join(root, 'control');
const runRoot = path.join(root, 'run');
const orchestrator = path.resolve('resources/run-controller/orchestrator.cjs');
let controller = null;
let orphan = null;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

async function waitFor(check, timeout = 12000, interval = 100) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
        const value = await check();
        if (value) return value;
        await sleep(interval);
    }
    throw new Error('timeout waiting for condition');
}

function alive(pid) {
    try { process.kill(Number(pid), 0); return true; } catch { return false; }
}

async function startController() {
    controller = spawn(process.execPath, [orchestrator, '--control-dir', controlDir, '--instance', 'task-crash', '--code-hash', 'testhash'], {
        stdio: ['ignore', 'ignore', 'ignore'],
    });
    return waitFor(() => readJson(path.join(controlDir, 'orchestrator.ready.json')));
}

async function stopController(signal = 'SIGKILL') {
    if (!controller) return;
    const closed = new Promise((resolve) => controller.once('exit', resolve));
    try { controller.kill(signal); } catch { /* ignore */ }
    await Promise.race([closed, sleep(5000)]);
    controller = null;
}

function writeCommand(requestId, action, payload = {}) {
    fs.mkdirSync(path.join(controlDir, 'commands'), { recursive: true });
    fs.mkdirSync(path.join(controlDir, 'responses'), { recursive: true });
    fs.writeFileSync(path.join(controlDir, 'commands', `${requestId}.json`), JSON.stringify({ action, payload }));
}

const snapshot = {
    kind: 'flow',
    name: 'CrashFlow',
    nodes: [{
        id: 'long_task',
        node_type: 'command',
        snapshot: {
            kind: 'command',
            name: 'LongTask',
            raw_command: 'sleep 30',
            resources: { cpu: 1 },
            inputList: [],
            outputList: [],
            placeholders: [],
        },
    }],
};
const config = { inputs: {}, input_meta: {}, run_mode: 'direct', intermediate_dir: runRoot };
const plan = buildRunPlan({ runId: 'task-crash', config, snapshot });
const task = plan.samples[0].tasks.find((item) => item.kind === 'command');
assert.ok(task, 'plan should contain command task');
const spec = {
    runId: 'task-crash',
    runRoot,
    plan,
    config,
    mode: 'direct',
    sampleCpus: 0,
    cpuBudgetTotal: 0,
    stateFile: path.join(runRoot, 'state.json'),
};

function taskState() {
    return readJson(path.join(runRoot, 'state.json'))?.samples?.sample_1?.tasks?.[task.taskKey];
}

try {
    await startController();
    writeCommand('start-1', 'run.start', { spec });
    await waitFor(() => readJson(path.join(controlDir, 'responses', 'start-1.json')));
    const firstTask = await waitFor(() => {
        const state = taskState();
        return state?.status === 'running' && Number(state.pid) > 0 ? state : null;
    });
    assert.ok(alive(firstTask.pid), 'task process should be alive');

    // Create a process that looks like a task orphan from this run.
    orphan = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        cwd: runRoot,
        env: { ...process.env, BIOSLURM_RUN_ID: 'task-crash' },
        stdio: ['ignore', 'ignore', 'ignore'],
    });
    await sleep(300);
    assert.ok(alive(orphan.pid), 'fake orphan should be alive');

    // Hard-crash the Controller while the task is running.
    await stopController('SIGKILL');
    await waitFor(() => !alive(firstTask.pid), 10000);
    assert.strictEqual(alive(firstTask.pid), false, 'task should be terminated by the orphan watchdog');

    // Restart: stale lock must be taken over, running state reset, task restarted, orphan killed.
    await startController();
    writeCommand('start-2', 'run.start', { spec });
    await waitFor(() => readJson(path.join(controlDir, 'responses', 'start-2.json')));
    const secondTask = await waitFor(() => {
        const state = taskState();
        return state?.status === 'running' && Number(state.pid) > 0 ? state : null;
    }, 15000);
    assert.notStrictEqual(secondTask.pid, firstTask.pid, 'task should have a new pid after restart');
    await waitFor(() => !alive(orphan.pid), 10000);
    assert.strictEqual(alive(orphan.pid), false, 'orphan task process should be cleaned up');
    orphan = null;

    await stopController('SIGKILL');
    console.log('scheduler task crash test passed');
} finally {
    try { if (orphan) orphan.kill('SIGKILL'); } catch { /* ignore */ }
    try { if (controller) controller.kill('SIGKILL'); } catch { /* ignore */ }
    fs.rmSync(root, { recursive: true, force: true });
}
