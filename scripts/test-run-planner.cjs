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
        }],
        edges: [],
        edge_meta: {},
    };
    const plan = buildRunPlan({
        runId: 'planner-test',
        config: { intermediate_dir: '/tmp/bioslurm-planner-test', inputs: {}, flow_snapshot: flow },
        snapshot: { flow },
    });
    const tasks = plan.samples[0].tasks;
    assert.strictEqual(tasks.length, 2);
    assert.strictEqual(tasks[0].dependsOn.length, 0);
    assert.deepStrictEqual(tasks[1].dependsOn, [`0:${tasks[0].nodeId}:0`]);
    assert.strictEqual(tasks[1].cpu, 2);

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
