// electron/modules/run/RunPlanner.js
import { buildSampleInputs } from './RunInputMatrix.js';
import { resolveCommand } from './RunCommandResolver.js';
import { sampleDirName, taskDirName } from './RunPaths.js';

function collectCommandNodes(content, parents = [], out = []) {
    if (!content || typeof content !== 'object') return out;
    const name = String(content.name || '').trim();
    const path = name ? [...parents, name] : parents;
    if (typeof content.raw_command === 'string' && content.raw_command.trim()) {
        out.push({ snapshot: content, logicalPath: path.join(' / ') });
    }
    if (Array.isArray(content.nodes)) {
        for (const node of content.nodes) {
            collectCommandNodes(node?.snapshot, path, out);
        }
    }
    if (Array.isArray(content.children)) {
        for (const child of content.children) {
            collectCommandNodes(child?.snapshot || child, path, out);
        }
    }
    return out;
}

function makeTask(runId, sampleIndex, seq, entry, config, sampleValues) {
    const nodeId = String(entry.snapshot?.id || entry.snapshot?.node_id || `node_${seq + 1}`);
    const { command, unresolved } = resolveCommand(
        entry.snapshot,
        {
            ...config,
            sampleInputs: sampleValues,
            flowPlaceholders: entry.flowPlaceholders || [],
            flowInputList: entry.flowInputList || [],
        },
        sampleValues,
        entry.snapshot?.resources || config.resources
    );
    return {
        id: `task_${runId}_${sampleIndex}_${seq}`,
        taskKey: `${sampleIndex}:${nodeId}:${seq}`,
        seq,
        nodeId,
        logicalPath: entry.logicalPath,
        dirName: taskDirName(seq, nodeId),
        command,
        unresolved,
        status: 'pending',
    };
}

export function buildRunPlan({ runId, config = {}, snapshot = {} }) {
    const flow = snapshot.flow || config.flow_snapshot || {};
    const entries = collectCommandNodes(flow);
    const flowPlaceholders = Array.isArray(flow?.placeholders) ? flow.placeholders : [];
    const flowInputList = Array.isArray(flow?.inputList) ? flow.inputList : [];
    const sampleInputs = buildSampleInputs(config);
    const samples = sampleInputs.map((sample, sampleIndex) => {
        const tasks = entries.map((entry, seq) => makeTask(
            runId,
            sampleIndex,
            seq,
            { ...entry, flowPlaceholders, flowInputList },
            config,
            sample.values
        ));
        return {
            sampleIndex,
            sampleKey: sample.sampleKey,
            dirName: sampleDirName(sampleIndex),
            inputs: sample.values,
            tasks,
        };
    });
    return {
        version: 1,
        runId,
        mode: 'direct',
        maxParallelSamples: Math.max(1, Number(config.max_parallel_samples) || 1),
        samples,
    };
}
