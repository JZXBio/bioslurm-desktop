const assert = require('assert');

(async () => {
    const { buildRunPlan } = await import('../electron/modules/run/RunPlanner.js');
    const flow = {
        kind: 'flow',
        name: 'outer',
        nodes: [{
            id: 'f1',
            node_type: 'flow',
            snapshot: {
                kind: 'flow',
                name: 'inner',
                nodes: [
                    { id: 'c1', node_type: 'command', snapshot: { kind: 'command', name: 'one', raw_command: 'echo ONE', inputList: [], outputList: [], placeholders: [], resources: { cpu: 1 } } },
                    { id: 'c2', node_type: 'command', snapshot: { kind: 'command', name: 'two', raw_command: 'echo TWO', inputList: [], outputList: [], placeholders: [], resources: { cpu: 2 } } },
                ],
                edges: [],
                edge_meta: { 'c1|c2': { mapping: [{ from: 0, to: 0, fromSlotId: 'out', toSlotId: 'in' }] } },
            },
        }, {
            id: 'c3', node_type: 'command',
            snapshot: { kind: 'command', name: 'three', raw_command: 'echo THREE', inputList: [], outputList: [], placeholders: [], resources: { cpu: 1 } },
        }],
        edges: [],
        edge_meta: { 'f1|c3': { mapping: [{ from: 0, to: 0, fromSlotId: 'out', toSlotId: 'in' }] } },
    };
    const plan = buildRunPlan({
        runId: 'planner-test',
        config: { intermediate_dir: '/tmp/bioslurm-planner-test', inputs: {}, flow_snapshot: flow },
        snapshot: { flow },
    });
    const tasks = plan.samples[0].tasks;
    const byNode = new Map(tasks.map((task) => [task.nodeId, task]));
    assert.strictEqual(tasks.length, 3);
    assert.strictEqual(byNode.get('c1').dependsOn.length, 0);
    assert.deepStrictEqual(byNode.get('c2').dependsOn, [byNode.get('c1').taskKey]);
    assert.strictEqual(byNode.get('c2').cpu, 2);
    assert.deepStrictEqual(byNode.get('c3').dependsOn, [byNode.get('c2').taskKey]);

    let unsupported = false;
    try {
        buildRunPlan({
            runId: 'planner-test-extractor',
            config: { intermediate_dir: '/tmp/bioslurm-planner-test', inputs: {} },
            snapshot: {
                flow: {
                    kind: 'flow',
                    nodes: [{ id: 'x1', node_type: 'extractor', snapshot: { kind: 'extractor' } }],
                    edges: [],
                    edge_meta: {},
                },
            },
        });
    } catch (error) {
        unsupported = /暂不支持/.test(error.message);
    }
    assert.ok(unsupported, 'extractor node should fail explicitly');

    const branchFlow = {
        kind: 'flow',
        name: 'branch',
        nodes: [
            { id: 'b1', node_type: 'command', snapshot: { kind: 'command', name: 'source', raw_command: 'echo yes', inputList: [], outputList: [], placeholders: [], resources: { cpu: 1 } } },
            { id: 'b2', node_type: 'branch', snapshot: { kind: 'branch', name: 'route', branchKind: 'route_split', extractor: { branches: [{ sourceKey: 'stdout', extractions: [{ method: 'all', judgments: [{ mode: 'exists' }] }] }] } } },
            { id: 'b3', node_type: 'command', snapshot: { kind: 'command', name: 'yes', raw_command: 'echo YES', inputList: [], outputList: [], placeholders: [], resources: { cpu: 1 } } },
            { id: 'b4', node_type: 'command', snapshot: { kind: 'command', name: 'no', raw_command: 'echo NO', inputList: [], outputList: [], placeholders: [], resources: { cpu: 1 } } },
        ],
        edges: [],
        edge_meta: {
            'b1|b2': { mapping: [{ from: 0, to: 0, fromSlotId: 'out', toSlotId: 'in' }] },
            'b2|b3': { branchNo: 1, mapping: [{ from: 0, to: 0, fromSlotId: 'out', toSlotId: 'in' }] },
            'b2|b4': { branchNo: 2, mapping: [{ from: 0, to: 0, fromSlotId: 'out', toSlotId: 'in' }] },
        },
    };
    const branchPlan = buildRunPlan({
        runId: 'planner-branch',
        config: { intermediate_dir: '/tmp/bioslurm-planner-test', inputs: {}, flow_snapshot: branchFlow },
        snapshot: { flow: branchFlow },
    });
    const branchTasks = branchPlan.samples[0].tasks;
    assert.strictEqual(branchTasks.filter((task) => task.kind === 'branch').length, 1);
    const yesTask = branchTasks.find((task) => task.nodeId === 'b3');
    const noTask = branchTasks.find((task) => task.nodeId === 'b4');
    assert.strictEqual(yesTask.gate.branchNo, 1);
    assert.strictEqual(noTask.gate.branchNo, 2);
    assert.ok(yesTask.dependsOn.includes(yesTask.gate.branchTaskKey));

    console.log('planner tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
