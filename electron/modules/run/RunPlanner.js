// electron/modules/run/RunPlanner.js
import path from 'path';
import { buildSampleInputs } from './RunInputMatrix.js';
import { resolveCommand } from './RunCommandResolver.js';
import { sampleDirName, taskDirName } from './RunPaths.js';

function collectCommandNodes(content, parents = [], out = [], nodeMeta = null) {
    if (!content || typeof content !== 'object') return out;
    const name = String(content.name || '').trim();
    const path = name ? [...parents, name] : parents;
    if (typeof content.raw_command === 'string' && content.raw_command.trim()) {
        out.push({
            snapshot: content,
            nodeId: nodeMeta?.id || content.id || `${path.join('/')}#${out.length}`,
            logicalPath: path.join(' / '),
        });
    }
    if (Array.isArray(content.nodes)) {
        for (const node of content.nodes) {
            collectCommandNodes(node?.snapshot, path, out, node);
        }
    }
    if (Array.isArray(content.children)) {
        for (const child of content.children) {
            collectCommandNodes(child?.snapshot || child, path, out, child);
        }
    }
    return out;
}

function buildEdgeMap(flow) {
    const map = new Map();
    for (const [key, meta] of Object.entries(flow?.edge_meta || {})) {
        const [fromNodeId, toNodeId] = String(key).split('|');
        for (const item of meta?.mapping || []) {
            if (!map.has(toNodeId)) map.set(toNodeId, []);
            map.get(toNodeId).push({
                fromNodeId,
                fromSlotId: item.fromSlotId,
                toSlotId: item.toSlotId,
                branchNo: Number(meta?.branchNo) || 0,
                branchKey: meta?.branchKey || '',
            });
        }
    }
    return map;
}

function collectFlowGraph(content, nodes = new Map(), edgeMap = new Map()) {
    if (!content || typeof content !== 'object') return { nodes, edgeMap };
    for (const [key, meta] of Object.entries(content.edge_meta || {})) {
        const [fromNodeId, toNodeId] = String(key).split('|');
        for (const item of meta?.mapping || []) {
            if (!edgeMap.has(toNodeId)) edgeMap.set(toNodeId, []);
            const target = edgeMap.get(toNodeId);
            const duplicate = target.some((mapping) => mapping.fromNodeId === fromNodeId
                && mapping.fromSlotId === item.fromSlotId
                && mapping.toSlotId === item.toSlotId);
            if (!duplicate) {
                target.push({
                    fromNodeId,
                    fromSlotId: item.fromSlotId,
                    toSlotId: item.toSlotId,
                    branchNo: Number(meta?.branchNo) || 0,
                    branchKey: meta?.branchKey || '',
                });
            }
        }
    }
    for (const node of content.nodes || []) {
        if (node?.id) nodes.set(node.id, node);
        if (node?.snapshot) collectFlowGraph(node.snapshot, nodes, edgeMap);
    }
    return { nodes, edgeMap };
}

function isBranchNode(node) {
    return node?.node_type === 'branch' || node?.snapshot?.kind === 'branch';
}

function branchKindOf(node) {
    return node?.snapshot?.branchKind
        || (node?.snapshot?.branchMode === 'merger' ? 'branch_merge' : 'branch_split');
}

function collectBranchSpecs(flow, entries, seqByNode, edgeMap) {
    const branchNodes = (flow?.nodes || []).filter((node) => isBranchNode(node) && branchKindOf(node) === 'route_split');
    return branchNodes.map((node, index) => {
        const incoming = (edgeMap.get(node.id) || []).find((mapping) => seqByNode.has(mapping.fromNodeId));
        const outgoing = [];
        for (const [targetNodeId, mappings] of edgeMap) {
            for (const mapping of mappings) {
                if (mapping.fromNodeId !== node.id) continue;
                if (!seqByNode.has(targetNodeId)) continue;
                outgoing.push({ targetNodeId, branchNo: Number(mapping.branchNo) || 0 });
            }
        }
        return {
            nodeId: node.id,
            seq: entries.length + index,
            sourceNodeId: incoming?.fromNodeId || '',
            outgoing,
            config: node.snapshot?.extractor || {},
        };
    });
}

function collectMergeSpecs(flow, entries, branchSpecs, seqByNode, edgeMap) {
    const mergeNodes = (flow?.nodes || []).filter((node) => isBranchNode(node) && branchKindOf(node) === 'route_merge');
    return mergeNodes.map((node, index) => {
        const incoming = (edgeMap.get(node.id) || []).filter((mapping) => seqByNode.has(mapping.fromNodeId));
        const mergeKey = incoming.find((mapping) => mapping.branchKey)?.branchKey || '';
        return {
            nodeId: node.id,
            seq: entries.length + branchSpecs.length + index,
            incoming: incoming.map((mapping) => mapping.fromNodeId),
            mergeKey,
        };
    });
}

function buildNodeDependencies(flow, commandNodeIds, providedEdgeMap = null) {
    const edgeMap = providedEdgeMap || buildEdgeMap(flow);
    const cache = new Map();

    function upstreamCommands(nodeId, seen = new Set()) {
        if (cache.has(nodeId)) return cache.get(nodeId);
        if (seen.has(nodeId)) return new Set();
        seen.add(nodeId);
        const result = new Set();
        for (const mapping of edgeMap.get(nodeId) || []) {
            const source = mapping.fromNodeId;
            if (commandNodeIds.has(source)) {
                result.add(source);
            } else {
                for (const parent of upstreamCommands(source, seen)) result.add(parent);
            }
        }
        cache.set(nodeId, result);
        return result;
    }

    const result = new Map();
    for (const nodeId of commandNodeIds) {
        result.set(nodeId, new Set(upstreamCommands(nodeId)));
    }

    // 嵌套流程的边界：父流程连到 flow 节点时，内部入口命令继承父流程依赖；
    // flow 节点连到父流程命令时，下游命令依赖内部出口命令。
    for (const node of flow?.nodes || []) {
        if (node?.node_type !== 'flow' && node?.snapshot?.kind !== 'flow') continue;
        const innerEntries = collectCommandNodes(node.snapshot || {});
        if (innerEntries.length === 0) continue;
        const innerIds = new Set(innerEntries.map((entry) => entry.nodeId));
        const innerEdges = buildEdgeMap(node.snapshot || {});
        const hasIncoming = new Set();
        const hasOutgoing = new Set();
        for (const [toNodeId, mappings] of innerEdges) {
            for (const mapping of mappings) {
                if (innerIds.has(mapping.fromNodeId) && innerIds.has(toNodeId)) {
                    hasOutgoing.add(mapping.fromNodeId);
                    hasIncoming.add(toNodeId);
                }
            }
        }
        const entries = [...innerIds].filter((id) => !hasIncoming.has(id));
        const exits = [...innerIds].filter((id) => !hasOutgoing.has(id));
        const parentInputs = edgeMap.get(node.id) || [];
        for (const entry of entries) {
            const deps = result.get(entry);
            if (!deps) continue;
            for (const mapping of parentInputs) {
                if (commandNodeIds.has(mapping.fromNodeId)) deps.add(mapping.fromNodeId);
                else for (const parent of upstreamCommands(mapping.fromNodeId)) deps.add(parent);
            }
        }
        for (const [targetId, mappings] of edgeMap) {
            if (!commandNodeIds.has(targetId)) continue;
            if (!mappings.some((mapping) => mapping.fromNodeId === node.id)) continue;
            const deps = result.get(targetId);
            if (!deps) continue;
            for (const exit of exits) deps.add(exit);
        }
    }
    return result;
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractPlaceholderValues(template, value) {
    const text = String(template || '');
    const rawValue = String(value ?? '');
    const tokens = [...text.matchAll(/\[([A-Za-z0-9_]+)\]/g)];
    if (tokens.length === 0) return {};

    let pattern = '^';
    let last = 0;
    let first = true;
    for (const token of tokens) {
        pattern += escapeRegExp(text.slice(last, token.index));
        pattern += first ? '(.*)' : '(.*?)';
        first = false;
        last = token.index + token[0].length;
    }
    pattern += escapeRegExp(text.slice(last)) + '$';

    const match = rawValue.match(new RegExp(pattern));
    if (!match) return {};
    const values = {};
    tokens.forEach((token, index) => {
        values[token[1]] = match[index + 1] ?? '';
    });
    return values;
}

function renderTemplate(template, values) {
    return String(template || '').replace(
        /\[([A-Za-z0-9_]+)\]/g,
        (full, name) => (values[name] === undefined ? full : String(values[name]))
    );
}

function shellQuote(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

function softwareCommandsForEntry(entry, config) {
    const commands = Array.isArray(config?.commands) ? config.commands : [];
    const exact = commands.filter((item) => item?.hierarchy === entry.logicalPath);
    if (exact.length > 0) return exact;
    return commands.filter((item) => {
        const hierarchy = String(item?.hierarchy || '');
        return hierarchy.startsWith(`${entry.logicalPath} / `);
    });
}

function applySoftwareExecutables(command, entry, config) {
    let text = String(command || '');
    let activationPrefix = '';
    for (const software of softwareCommandsForEntry(entry, config)) {
        if (!software?.name) continue;
        if (!activationPrefix && software.activation_type === 'conda' && software.activation_config) {
            try {
                const info = JSON.parse(software.activation_config);
                const root = info.conda_root || '';
                const env = info.env || '';
                if (root && env) {
                    activationPrefix = `source ${shellQuote(`${root}/etc/profile.d/conda.sh`)} && conda activate ${shellQuote(env)} && `;
                }
            } catch { /* ignore invalid activation config */ }
        }
        if (!software.path) continue;
        const name = String(software.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const token = new RegExp(`(^|[\\s;&|()])(${name})(?=\\s|$)`, 'g');
        text = text.replace(token, (full, prefix) => `${prefix}${shellQuote(software.path)}`);
    }
    return `${activationPrefix}${text}`;
}

function basenameOf(value) {
    const text = String(value ?? '').replace(/\\/g, '/');
    return path.posix.basename(text.replace(/\/+$/, ''));
}

function normalizeRunRootPaths(text, runRoot) {
    const root = String(runRoot || '').trim().replace(/\/+$/, '');
    if (!root) return String(text || '');
    return String(text || '')
        .split(`${root}/`).join('')
        .split(root).join('.');
}

function normalizeLocalOutputDirs(text) {
    return String(text || '').replace(
        /--outdir\s+(?:"[^"]*"|'[^']*'|\S+)/g,
        '--outdir .'
    );
}

function makeNodeResolver(flow, nodeById, edgeMap, globalInputs, runRoot) {
    const cache = new Map();

    function resolveNode(nodeId, stack = []) {
        if (cache.has(nodeId)) return cache.get(nodeId);
        if (stack.includes(nodeId)) return { values: {}, outputs: {}, links: [] };
        const node = nodeById.get(nodeId);
        if (!node) return { values: {}, outputs: {}, links: [] };

        const snapshot = node.snapshot || {};
        const values = {};
        const links = new Map();
        const incoming = edgeMap.get(nodeId) || [];

        for (const input of snapshot.inputList || []) {
            const mapping = incoming.find((item) => item.toSlotId === input.slotId);
            if (!mapping) continue;

            let sourceValue;
            let sourceNodeId = '';
            if (globalInputs.has(mapping.fromSlotId)) {
                sourceValue = globalInputs.get(mapping.fromSlotId);
            } else {
                const upstream = resolveNode(mapping.fromNodeId, [...stack, nodeId]);
                sourceValue = upstream.outputs[mapping.fromSlotId];
                sourceNodeId = mapping.fromNodeId;
            }
            if (sourceValue === undefined || sourceValue === null || sourceValue === '') continue;

            const sourceBase = basenameOf(sourceValue);
            if (!sourceBase || /\[[A-Za-z0-9_]+\]/.test(sourceBase)) continue;
            const needsLocalPath = !!sourceNodeId
                || /[\\/]/.test(String(sourceValue))
                || String(sourceValue).startsWith('.');
            const localValues = extractPlaceholderValues(input.value?.text || '', sourceBase);
            if (needsLocalPath) {
                for (const [name, value] of Object.entries(localValues)) {
                    if (
                        value
                        && !String(value).startsWith('/')
                        && !String(value).startsWith('.')
                        && !String(value).startsWith('~')
                    ) {
                        localValues[name] = `./${value}`;
                    }
                }
            }
            Object.assign(values, localValues);

            const linkName = sourceBase;
            const link = sourceNodeId
                ? { name: linkName, sourceNodeId, sourceName: String(sourceValue) }
                : { name: linkName, target: String(sourceValue) };
            const existing = links.get(linkName);
            if (!existing) links.set(linkName, link);
        }

        const placeholderList = Array.isArray(snapshot.placeholders)
            ? snapshot.placeholders
            : Object.entries(snapshot.placeholders || {}).map(([name, value]) => ({ name, value }));
        const placeholders = placeholderList.map((placeholder) => ({
            ...placeholder,
            value: values[placeholder.name] !== undefined
                ? values[placeholder.name]
                : (placeholder.value || ''),
        }));

        const resolved = resolveCommand(
            {
                ...snapshot,
                raw_command: normalizeLocalOutputDirs(
                    normalizeRunRootPaths(snapshot.raw_command, runRoot)
                ),
                placeholders,
            },
            { flowPlaceholders: [], flowInputList: [] },
            {},
            snapshot.resources || flow.resources
        );

        const outputs = {};
        for (const output of snapshot.outputList || []) {
            if (!output.slotId) continue;
            const outputValue = normalizeRunRootPaths(
                renderTemplate(output.value?.text || '', values),
                runRoot
            );
            if (/\[[A-Za-z0-9_]+\]/.test(outputValue)) continue;
            outputs[output.slotId] = outputValue;
        }

        const result = {
            values,
            outputs,
            links: [...links.values()],
            command: resolved.command,
            unresolved: resolved.unresolved,
        };
        cache.set(nodeId, result);
        return result;
    }

    return resolveNode;
}

function makeTask(runId, sampleIndex, seq, entry, resolved, config, dependsOn = [], cpu = 1) {
    const nodeId = String(entry.nodeId);
    return {
        id: `task_${runId}_${sampleIndex}_${seq}`,
        taskKey: `${sampleIndex}:${nodeId}:${seq}`,
        seq,
        nodeId,
        logicalPath: entry.logicalPath,
        dirName: taskDirName(seq, nodeId),
        command: applySoftwareExecutables(resolved.command, entry, config),
        unresolved: resolved.unresolved,
        links: resolved.links || [],
        placeholders: resolved.values || {},
        dependsOn,
        cpu: Math.max(1, Number(cpu) || 1),
        status: 'pending',
    };
}

function orderCommandEntries(entries, flow) {
    const nodes = (flow?.nodes || []).map((node) => node.id).filter(Boolean);
    if (nodes.length === 0) return entries;
    const index = new Map(nodes.map((id, position) => [id, position]));
    const outgoing = new Map(nodes.map((id) => [id, []]));
    const indegree = new Map(nodes.map((id) => [id, 0]));
    for (const edge of flow?.edges || []) {
        const from = edge?.from_node_id;
        const to = edge?.to_node_id;
        if (!index.has(from) || !index.has(to)) continue;
        outgoing.get(from).push(to);
        indegree.set(to, indegree.get(to) + 1);
    }
    const ready = nodes
        .filter((id) => indegree.get(id) === 0)
        .sort((a, b) => index.get(a) - index.get(b));
    const ordered = [];
    while (ready.length > 0) {
        const id = ready.shift();
        ordered.push(id);
        for (const next of outgoing.get(id) || []) {
            indegree.set(next, indegree.get(next) - 1);
            if (indegree.get(next) === 0) {
                ready.push(next);
                ready.sort((a, b) => index.get(a) - index.get(b));
            }
        }
    }
    if (ordered.length !== nodes.length) return entries;
    const position = new Map(ordered.map((id, order) => [id, order]));
    return [...entries].sort(
        (a, b) => (position.get(a.nodeId) ?? Number.MAX_SAFE_INTEGER)
            - (position.get(b.nodeId) ?? Number.MAX_SAFE_INTEGER)
    );
}

export function buildRunPlan({ runId, config = {}, snapshot = {} }) {
    const flow = snapshot.flow || config.flow_snapshot || {};
    const supportedNodeTypes = new Set(['command', 'input', 'output', 'flow', 'branch']);
    const unsupportedNodes = (flow?.nodes || []).filter((node) => {
        if (!node?.node_type) return false;
        if (node.node_type === 'branch') return !['route_split', 'route_merge'].includes(branchKindOf(node));
        return !supportedNodeTypes.has(String(node.node_type));
    });
    if (unsupportedNodes.length > 0) {
        const types = [...new Set(unsupportedNodes.map((node) => String(node.node_type)))].join(', ');
        throw new Error(`流程包含暂不支持的节点类型（${types}），请先使用单层命令流程`);
    }
    const entries = orderCommandEntries(collectCommandNodes(flow), flow);
    const graph = collectFlowGraph(flow);
    const nodeById = graph.nodes;
    const edgeMap = graph.edgeMap;
    const commandNodeIds = new Set(entries.map((entry) => entry.nodeId));
    const nodeDependencies = buildNodeDependencies(flow, commandNodeIds, edgeMap);
    const seqByNode = new Map(entries.map((entry, seq) => [entry.nodeId, seq]));
    const branchSpecs = collectBranchSpecs(flow, entries, seqByNode, edgeMap);
    const mergeSpecs = collectMergeSpecs(flow, entries, branchSpecs, seqByNode, edgeMap);
    const sampleInputs = buildSampleInputs(config);

    const samples = sampleInputs.map((sample, sampleIndex) => {
        const branchGates = new Map();
        const branchTaskKeys = new Map();
        const mergeTaskKeys = new Map();
        for (const spec of branchSpecs) {
            branchTaskKeys.set(spec.nodeId, `${sampleIndex}:${spec.nodeId}:${spec.seq}`);
            for (const target of spec.outgoing) {
                if (!branchGates.has(target.targetNodeId)) branchGates.set(target.targetNodeId, []);
                branchGates.get(target.targetNodeId).push({
                    branchTaskKey: branchTaskKeys.get(spec.nodeId),
                    branchNo: target.branchNo,
                });
            }
        }
        for (const spec of mergeSpecs) {
            mergeTaskKeys.set(spec.nodeId, `${sampleIndex}:${spec.nodeId}:${spec.seq}`);
        }
        const globalInputs = new Map();
        for (const [key, value] of Object.entries(sample.values || {})) {
            const parts = String(key).split(':');
            if (parts[0] === 'input' && parts[1]) globalInputs.set(parts[1], value);
        }
        const resolveNode = makeNodeResolver(
            flow,
            nodeById,
            edgeMap,
            globalInputs,
            config.intermediate_dir || ''
        );
        const tasks = entries.map((entry, seq) => {
            const resolved = resolveNode(entry.nodeId);
            const dependsOn = [...(nodeDependencies.get(entry.nodeId) || [])]
                .map((nodeId) => `${sampleIndex}:${nodeId}:${seqByNode.get(nodeId)}`)
                .filter(Boolean);
            const task = makeTask(
                runId,
                sampleIndex,
                seq,
                entry,
                resolved,
                config,
                dependsOn,
                entry.snapshot?.resources?.cpu || 1
            );
            const gates = branchGates.get(entry.nodeId);
            if (gates?.length) {
                task.gate = gates[0];
                const branchKey = gates[0].branchTaskKey;
                if (!task.dependsOn.includes(branchKey)) task.dependsOn.push(branchKey);
            }
            for (const spec of mergeSpecs) {
                const fromMerge = (edgeMap.get(entry.nodeId) || []).some((mapping) => mapping.fromNodeId === spec.nodeId);
                if (fromMerge) {
                    const mergeKey = mergeTaskKeys.get(spec.nodeId);
                    const incomingKeys = new Set(spec.incoming.map((nodeId) => `${sampleIndex}:${nodeId}:${seqByNode.get(nodeId)}`));
                    task.dependsOn = task.dependsOn.filter((key) => !incomingKeys.has(key));
                    if (!task.dependsOn.includes(mergeKey)) task.dependsOn.push(mergeKey);
                }
            }
            return task;
        });
        for (const spec of branchSpecs) {
            const branchTaskKey = branchTaskKeys.get(spec.nodeId);
            const sourceTaskKey = spec.sourceNodeId
                ? `${sampleIndex}:${spec.sourceNodeId}:${seqByNode.get(spec.sourceNodeId)}`
                : '';
            tasks.push({
                id: `task_${runId}_${sampleIndex}_${spec.seq}`,
                taskKey: branchTaskKey,
                seq: spec.seq,
                nodeId: spec.nodeId,
                logicalPath: `分支 / ${nodeById.get(spec.nodeId)?.snapshot?.name || spec.nodeId}`,
                dirName: taskDirName(spec.seq, spec.nodeId),
                kind: 'branch',
                command: '',
                unresolved: [],
                links: [],
                placeholders: {},
                dependsOn: sourceTaskKey ? [sourceTaskKey] : [],
                cpu: 1,
                branchConfig: spec.config,
                sourceTaskKey,
                status: 'pending',
            });
        }
        for (const spec of mergeSpecs) {
            const mergeTaskKey = mergeTaskKeys.get(spec.nodeId);
            const dependsOn = spec.incoming
                .filter((nodeId) => seqByNode.has(nodeId))
                .map((nodeId) => `${sampleIndex}:${nodeId}:${seqByNode.get(nodeId)}`);
            tasks.push({
                id: `task_${runId}_${sampleIndex}_${spec.seq}`,
                taskKey: mergeTaskKey,
                seq: spec.seq,
                nodeId: spec.nodeId,
                logicalPath: `汇合 / ${nodeById.get(spec.nodeId)?.snapshot?.name || spec.nodeId}`,
                dirName: taskDirName(spec.seq, spec.nodeId),
                kind: 'merge',
                command: '',
                unresolved: [],
                links: [],
                placeholders: {},
                dependsOn,
                cpu: 1,
                mergeKey: spec.mergeKey,
                status: 'pending',
            });
        }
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
        mode: config.run_mode || 'direct',
        maxParallelSamples: Math.max(1, Number(config.max_parallel_samples) || 1),
        sampleCpus: Math.max(0, Number(config.direct?.cpusPerSample) || 0),
        samples,
    };
}
