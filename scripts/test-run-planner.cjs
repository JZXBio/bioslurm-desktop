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
            runId: 'planner-test-branch',
            config: { intermediate_dir: '/tmp/bioslurm-planner-test', inputs: {} },
            snapshot: {
                flow: {
                    kind: 'flow',
                    nodes: [{ id: 'b1', node_type: 'branch', snapshot: { kind: 'branch' } }],
                    edges: [],
                    edge_meta: {},
                },
            },
        });
    } catch (error) {
        unsupported = /暂不支持/.test(error.message);
    }
    assert.ok(unsupported, 'branch node should fail explicitly');
    console.log('planner tests passed');
})().catch((error) => {
    console.error(error);
    process.exit(1);
});
