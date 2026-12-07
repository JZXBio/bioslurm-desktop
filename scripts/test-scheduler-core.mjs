import fs from 'fs';
import os from 'os';
import path from 'path';
import assert from 'assert';
import { buildRunPlan } from '../electron/modules/run/RunPlanner.js';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { loadState } = require('../resources/run-controller/lib/state.js');

const snapshot = {
    flow: {
        kind: 'flow',
        name: 'RootFlow',
        nodes: [
            {
                id: 'cmd_a',
                node_type: 'command',
                snapshot: {
                    kind: 'command',
                    name: 'A',
                    raw_command: 'echo A',
                    resources: { cpu: 1 },
                    inputList: [],
                    outputList: [],
                    placeholders: [],
                },
            },
            {
                id: 'cmd_b',
                node_type: 'command',
                snapshot: {
                    kind: 'command',
                    name: 'B',
                    raw_command: 'echo B',
                    resources: { cpu: 1 },
                    inputList: [],
                    outputList: [],
                    placeholders: [],
                },
            },
        ],
    },
};
const config = { inputs: {}, input_meta: {}, direct: { cpusPerSample: 0 }, run_mode: 'direct', intermediate_dir: '/tmp/bioslurm-test' };
const plan = buildRunPlan({ runId: 'test_run', config, snapshot });
assert.strictEqual(plan.samples.length, 1);
const tasks = plan.samples[0].tasks;
const flow = tasks.find((task) => task.kind === 'flow');
assert.ok(flow, 'root flow task should exist');
assert.strictEqual(flow.parentTaskKey, '');
assert.strictEqual(flow.childTaskKeys.length, 2);
assert.ok(tasks.filter((task) => task.kind === 'command').every((task) => task.parentTaskKey === flow.taskKey));
assert.ok(flow.stepHash, 'flow step hash should exist');

const planSlurm = buildRunPlan({ runId: 'test_run_2', config: { ...config, run_mode: 'slurm' }, snapshot });
const hash = (item) => item.samples[0].tasks.find((task) => task.kind === 'flow').stepHash;
assert.strictEqual(hash(plan), hash(planSlurm), 'execution mode must not change step hash');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bioslurm-state-'));
const stateFile = path.join(dir, 'state.json');
fs.writeFileSync(stateFile, JSON.stringify({
    runId: 'test_run',
    status: 'completed',
    samples: {
        sample_1: {
            status: 'completed',
            tasks: {
                '0:cmd_a:0': { status: 'completed' },
                '0:cmd_b:1': { status: 'completed' },
            },
        },
    },
}));
const migrated = loadState(stateFile, {
    runId: 'test_run',
    samples: [{
        sampleKey: 'sample_1',
        tasks: [
            { taskKey: '0:cmd_a:10', nodeId: 'cmd_a' },
            { taskKey: '0:cmd_b:11', nodeId: 'cmd_b' },
            { taskKey: '0:cmd_c:12', nodeId: 'cmd_c' },
        ],
    }],
});
assert.strictEqual(migrated.samples.sample_1.tasks['0:cmd_a:10'].status, 'completed');
assert.strictEqual(migrated.samples.sample_1.tasks['0:cmd_b:11'].status, 'completed');
assert.strictEqual(migrated.samples.sample_1.tasks['0:cmd_c:12'].status, 'pending');
fs.rmSync(dir, { recursive: true, force: true });
console.log('scheduler core tests passed');
