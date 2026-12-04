'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createState, saveState } = require('../resources/run-controller/lib/state');
const { runScheduler } = require('../resources/run-controller/lib/scheduler');
const { SlurmManager } = require('../resources/run-controller/lib/slurm-manager');

async function testSlurmSchedulerPath() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-orchestrator-test-'));
    const plan = {
        runId: 'test_run',
        maxParallelSamples: 2,
        samples: [{
            sampleKey: 'sample_1',
            sampleIndex: 0,
            dirName: '0001',
            inputs: {},
            tasks: [{
                taskKey: '0:node_1:0',
                id: 'task_1',
                seq: 0,
                nodeId: 'node_1',
                logicalPath: 'command',
                dirName: '0001__node_1',
                kind: 'command',
                command: 'echo test',
                dependsOn: [],
                links: [],
                placeholders: {},
                scripts: [{ name: 'helper.py', content: 'print(1)' }],
                cpu: 1,
            }],
        }],
    };
    const state = createState(plan);
    state.status = 'running';
    fs.mkdirSync(root, { recursive: true });
    const stateFile = path.join(root, 'state.json');
    saveState(stateFile, state);
    let stopped = 0;
    const ctx = {
        runRoot: root,
        plan,
        state,
        stateFile,
        controlFile: path.join(root, 'control.json'),
        logFile: path.join(root, 'controller.log'),
        children: new Map(),
        cancelled: false,
        cancelledSamples: new Set(),
        lastSampleCancelRevision: 0,
        lastSampleRetryRevision: 0,
        sampleCpus: 1,
        slurmManager: {
            async runTask() {
                return { exitCode: 0, error: null, signal: null, pid: 123 };
            },
            async stopSample() { stopped += 1; },
            async cancelSample() {},
            async shutdown() {},
        },
    };
    await runScheduler(ctx);
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.strictEqual(saved.status, 'completed');
    assert.strictEqual(saved.samples.sample_1.tasks['0:node_1:0'].status, 'completed');
    assert.strictEqual(stopped, 1);
    const taskDir = path.join(root, 'samples', '0001', 'tasks', '0001__node_1');
    assert.ok(fs.existsSync(path.join(taskDir, 'helper.py')));
    fs.rmSync(root, { recursive: true, force: true });
}

function testSlurmJobScript() {
    const manager = new SlurmManager('/tmp/run', {
        slurm: { cpusPerSample: 8, partition: 'cpu', memory: '16G', time: '12:00:00' },
    }, { runId: 'test_run' });
    const text = manager.jobScript({ sampleKey: 'sample_1' }, '/tmp/run/slurm/0001', 'token_1');
    assert.ok(text.includes('#SBATCH --cpus-per-task=8'));
    assert.ok(text.includes('#SBATCH --partition=cpu'));
    assert.ok(text.includes('sample-worker.cjs'));
    assert.ok(text.includes('--token'));

    const preferred = new SlurmManager('/tmp/run', {
        slurm: { preferredPartition: 'cpu', preferredNodes: 'node01 node02' },
    }, { runId: 'test_run' });
    const preferredScript = preferred.jobScript({ sampleKey: 'sample_1' }, '/tmp/run/slurm/0001', 'token_1');
    assert.ok(preferredScript.includes('#SBATCH --partition=cpu'));
    assert.ok(preferredScript.includes('#SBATCH --nodelist=node01,node02'));

    const gpuManager = new SlurmManager('/tmp/run', {
        slurm: { gpuPartition: 'gpu', gpuNodes: 'gpu01,gpu02', time: '1:00:00' },
    }, { runId: 'test_run' });
    const gpuScript = gpuManager.gpuJobScript(
        { sampleKey: 'sample_1', dirName: '0001' },
        { taskKey: 'task_1', dirName: 'task_1', gpu: 1, cpu: 4, memoryGb: 8 },
        '/tmp/run/slurm/gpu/0001/task_1',
        { dir: '/tmp/run/task', stdout: '/tmp/run/task/stdout.log', stderr: '/tmp/run/task/stderr.log' }
    );
    assert.ok(gpuScript.includes('#SBATCH --partition=gpu'));
    assert.ok(gpuScript.includes('#SBATCH --nodelist=gpu01,gpu02'));
    assert.ok(gpuScript.includes('#SBATCH --gres=gpu:1'));
}

async function testGlobalCpuBudget() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-budget-test-'));
    const makeSample = (index) => ({
        sampleKey: `sample_${index + 1}`,
        sampleIndex: index,
        dirName: `000${index + 1}`,
        inputs: {},
        tasks: [{
            taskKey: `${index}:node_1:0`,
            id: `task_${index}`,
            seq: 0,
            nodeId: 'node_1',
            logicalPath: 'command',
            dirName: `000${index + 1}__node_1`,
            kind: 'command',
            command: 'echo test',
            dependsOn: [],
            links: [],
            placeholders: {},
            scripts: [],
            cpu: 1,
        }],
    });
    const plan = { runId: 'budget_run', maxParallelSamples: 2, samples: [makeSample(0), makeSample(1)] };
    const state = createState(plan);
    state.status = 'running';
    fs.mkdirSync(root, { recursive: true });
    const stateFile = path.join(root, 'state.json');
    saveState(stateFile, state);
    let active = 0;
    let maxActive = 0;
    const ctx = {
        runRoot: root,
        plan,
        state,
        stateFile,
        controlFile: path.join(root, 'control.json'),
        logFile: path.join(root, 'controller.log'),
        children: new Map(),
        cancelled: false,
        cancelledSamples: new Set(),
        lastSampleCancelRevision: 0,
        lastSampleRetryRevision: 0,
        sampleCpus: 1,
        cpuBudgetTotal: 1,
        slurmManager: {
            async runTask() {
                active += 1;
                maxActive = Math.max(maxActive, active);
                await new Promise((resolve) => setTimeout(resolve, 60));
                active -= 1;
                return { exitCode: 0, error: null, signal: null, pid: 1 };
            },
            async stopSample() {},
            async cancelSample() {},
            async shutdown() {},
        },
    };
    await runScheduler(ctx);
    assert.strictEqual(maxActive, 1, 'global CPU budget should serialize tasks');
    fs.rmSync(root, { recursive: true, force: true });
}

async function testOrchestratorProcess() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-orchestrator-process-'));
    const commandsDir = path.join(base, 'commands');
    fs.mkdirSync(commandsDir, { recursive: true });
    const runRoot = path.join(base, 'run');
    fs.mkdirSync(runRoot, { recursive: true });
    const plan = {
        runId: 'process_test',
        maxParallelSamples: 1,
        samples: [{
            sampleKey: 'sample_1',
            sampleIndex: 0,
            dirName: '0001',
            inputs: {},
            tasks: [{
                taskKey: '0:extract:0',
                id: 'extract',
                seq: 0,
                nodeId: 'extract',
                logicalPath: 'extract',
                dirName: '0001__extract',
                kind: 'extractor',
                dependsOn: [],
                links: [],
                placeholders: {},
                scripts: [],
                cpu: 1,
                extractorConfig: { branches: [] },
            }],
        }],
    };
    const child = spawn(process.execPath, [
        path.join(__dirname, '..', 'resources', 'run-controller', 'orchestrator.cjs'),
        '--control-dir', base,
        '--instance', 'process-test',
    ], { stdio: 'ignore' });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    try {
        await wait(700);
        const requestId = 'req_process_test';
        fs.writeFileSync(path.join(commandsDir, `${requestId}.json`), JSON.stringify({
            requestId,
            action: 'run.start',
            payload: {
                spec: {
                    runId: 'process_test',
                    runRoot,
                    stateFile: path.join(runRoot, 'state.json'),
                    plan,
                    mode: 'direct',
                    sampleCpus: 1,
                },
            },
        }));
        let response = null;
        for (let attempt = 0; attempt < 40; attempt += 1) {
            await wait(100);
            const file = path.join(base, 'responses', `${requestId}.json`);
            if (fs.existsSync(file)) {
                response = JSON.parse(fs.readFileSync(file, 'utf8'));
                break;
            }
        }
        assert.ok(response?.ok, 'orchestrator run.start should respond ok');
        let state = null;
        for (let attempt = 0; attempt < 50; attempt += 1) {
            await wait(100);
            const file = path.join(runRoot, 'state.json');
            if (fs.existsSync(file)) {
                state = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (state.status === 'completed' || state.status === 'failed') break;
            }
        }
        assert.strictEqual(state?.status, 'completed', 'orchestrator process should complete extractor-only run');
    } finally {
        child.kill();
        fs.rmSync(base, { recursive: true, force: true });
    }
}

async function testOrchestratorRecovery() {
    const base = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-orchestrator-recovery-'));
    const controlDir = path.join(base, 'control');
    const runRoot = path.join(base, 'run');
    fs.mkdirSync(path.join(controlDir, 'runs'), { recursive: true });
    fs.mkdirSync(runRoot, { recursive: true });
    const plan = {
        runId: 'recovery_test',
        maxParallelSamples: 1,
        samples: [{
            sampleKey: 'sample_1',
            sampleIndex: 0,
            dirName: '0001',
            inputs: {},
            tasks: [{
                taskKey: '0:extract:0',
                id: 'extract',
                seq: 0,
                nodeId: 'extract',
                logicalPath: 'extract',
                dirName: '0001__extract',
                kind: 'extractor',
                dependsOn: [],
                links: [],
                placeholders: {},
                scripts: [],
                cpu: 1,
                extractorConfig: { branches: [] },
            }],
        }],
    };
    const state = createState(plan);
    state.status = 'running';
    const stateFile = path.join(runRoot, 'state.json');
    saveState(stateFile, state);
    fs.writeFileSync(path.join(controlDir, 'runs', 'recovery_test.json'), JSON.stringify({
        runId: 'recovery_test',
        runRoot,
        stateFile,
        plan,
        mode: 'direct',
        sampleCpus: 1,
    }));
    const child = spawn(process.execPath, [
        path.join(__dirname, '..', 'resources', 'run-controller', 'orchestrator.cjs'),
        '--control-dir', controlDir,
        '--instance', 'recovery-test',
    ], { stdio: 'ignore' });
    try {
        let recovered = null;
        for (let attempt = 0; attempt < 60; attempt += 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            const current = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
            if (current.status === 'completed' || current.status === 'failed') {
                recovered = current;
                break;
            }
        }
        assert.strictEqual(recovered?.status, 'completed', 'orchestrator should recover an active run');
    } finally {
        child.kill();
        fs.rmSync(base, { recursive: true, force: true });
    }
}

(async () => {
    await testSlurmSchedulerPath();
    testSlurmJobScript();
    await testGlobalCpuBudget();
    await testOrchestratorProcess();
    await testOrchestratorRecovery();
    console.log('orchestrator tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
