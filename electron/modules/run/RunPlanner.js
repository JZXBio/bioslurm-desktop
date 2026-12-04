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

function inferMissingEdgeMappings(flow, nodes, edgeMap) {
    const hasMapping = (fromNodeId, toNodeId) => (
        (edgeMap.get(toNodeId) || []).some((mapping) => mapping.fromNodeId === fromNodeId)
    );
    for (const edge of flow?.edges || []) {
        const fromId = edge?.from_node_id;
        const toId = edge?.to_node_id;
        if (!fromId || !toId || hasMapping(fromId, toId)) continue;

        const fromNode = nodes.get(fromId);
        const toNode = nodes.get(toId);
        if (!fromNode || !toNode) continue;

        const toInputs = (toNode.snapshot?.inputList || [])
            .map((input) => input?.slotId)
            .filter(Boolean);
        const candidates = [];

        if (isBranchNode(fromNode) && branchKindOf(fromNode) === 'route_merge') {
            for (const mapping of edgeMap.get(fromId) || []) {
                if (mapping.toSlotId) candidates.push(mapping.toSlotId);
            }
        } else if (isBranchNode(fromNode) && branchKindOf(fromNode) === 'route_split') {
            const extractor = fromNode.snapshot?.extractor || {};
            const sourceKey = extractor.sourceKey
                || extractor.branches?.[0]?.sourceKey
                || fromNode.snapshot?.sourceKey
                || '';
            const matched = String(sourceKey).match(/^in:(.+)$/);
            if (matched) candidates.push(matched[1]);
        }

        const uniqueCandidates = [...new Set(candidates)];
        for (const fromSlotId of uniqueCandidates) {
            const toSlotId = toInputs.includes(fromSlotId)
                ? fromSlotId
                : (uniqueCandidates.length === 1 && toInputs.length === 1 ? toInputs[0] : '');
            if (!toSlotId) continue;
            if (!edgeMap.has(toId)) edgeMap.set(toId, []);
            edgeMap.get(toId).push({
                fromNodeId: fromId,
                fromSlotId,
                toSlotId,
                branchNo: 0,
                branchKey: '',
            });
        }
    }
}

function collectFlowGraph(content, nodes = new Map(), edgeMap = new Map()) {    if (!content || typeof content !== 'object') return { nodes, edgeMap };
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

function collectBranchSpecs(flow, entries, seqByNode, edgeMap, nodeById) {
    const branchNodes = (flow?.nodes || []).filter((node) => isBranchNode(node) && branchKindOf(node) === 'route_split');
    return branchNodes.map((node, index) => {
        const incoming = (edgeMap.get(node.id) || [])[0] || null;
        const extractorConfig = node.snapshot?.extractor || {};
        const configuredSourceKey = String(
            extractorConfig.sourceKey
            || extractorConfig.branches?.[0]?.sourceKey
            || node.snapshot?.sourceKey
            || ''
        );
        const configuredInputSlot = configuredSourceKey.startsWith('in:')
            ? configuredSourceKey.slice(3)
            : '';
        const outgoing = [];
        for (const [targetNodeId, mappings] of edgeMap) {
            for (const mapping of mappings) {
                if (mapping.fromNodeId !== node.id) continue;
                const targetNode = nodeById.get(targetNodeId);
                const targetIsMerge = isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge';
                if (!seqByNode.has(targetNodeId) && !targetIsMerge) continue;
                outgoing.push({
                    targetNodeId,
                    targetIsMerge,
                    branchNo: Number(mapping.branchNo) || 0,
                    fromSlotId: mapping.fromSlotId,
                    toSlotId: mapping.toSlotId,
                });
            }
        }
        return {
            nodeId: node.id,
            seq: entries.length + index,
            sourceNodeId: incoming?.fromNodeId || '',
            sourceSlotId: incoming?.fromSlotId || configuredInputSlot || '',
            outgoing,
            config: extractorConfig,
        };
    });
}

function collectMergeSpecs(flow, entries, branchSpecs, seqByNode, edgeMap, nodeById) {
    const mergeNodes = (flow?.nodes || []).filter((node) => isBranchNode(node) && branchKindOf(node) === 'route_merge');
    return mergeNodes.map((node, index) => {
        const incoming = (edgeMap.get(node.id) || []);
        const mergeKeys = incoming.map((mapping) => String(mapping.branchKey || '')).filter(Boolean);
        const mergeKey = mergeKeys[0] || '';
        return {
            nodeId: node.id,
            seq: entries.length + branchSpecs.length + index,
            incoming: incoming.map((mapping) => mapping.fromNodeId),
            incomingIsBranch: incoming.map((mapping) => {
                const source = nodeById.get(mapping.fromNodeId);
                return isBranchNode(source) && branchKindOf(source) === 'route_split';
            }),
            mergeKey,
            mergeKeys,
            directIncoming: incoming
                .map((mapping) => {
                    const source = nodeById.get(mapping.fromNodeId);
                    if (!(isBranchNode(source) && branchKindOf(source) === 'route_split')) return null;
                    return {
                        sourceNodeId: source.id,
                        branchNo: Number(String(mapping.branchKey || '').split(':').pop()) || 0,
                        branchKey: mapping.branchKey || '',
                    };
                })
                .filter(Boolean),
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

function extractPlaceholderValues(template, value, placeholders = []) {
    const text = String(template || '').trim();
    const rawValue = String(value ?? '').trim();
    const tokens = [...text.matchAll(/\[([A-Za-z0-9_]+)\]/g)];
    if (tokens.length === 0) return {};

    const meta = new Map((placeholders || []).map((item) => [item?.name, item]));
    const autoNames = [...new Set(tokens
        .map((token) => token[1])
        .filter((name) => name.startsWith('a_') || meta.get(name)?.mode === 'auto_match'))];

    const buildPattern = (fixed) => {
        let pattern = '^';
        let last = 0;
        const groups = [];
        for (const token of tokens) {
            pattern += escapeRegExp(text.slice(last, token.index));
            const name = token[1];
            if (fixed.has(name)) {
                pattern += escapeRegExp(fixed.get(name));
            } else {
                pattern += groups.length === 0 ? '(.*)' : '(.*?)';
                groups.push(name);
            }
            last = token.index + token[0].length;
        }
        pattern += escapeRegExp(text.slice(last)) + '$';
        return { pattern, groups };
    };

    const locked = new Map();
    for (const name of autoNames) {
        const item = meta.get(name);
        const rawChoices = Array.isArray(item?.choices) ? item.choices : [];
        const choices = rawChoices
            .filter((choice) => choice !== '__UNSELECTED__')
            .map((choice) => (choice === '__EMPTY__' ? '' : String(choice)));
        const ordered = [
            ...choices.filter((choice) => choice !== ''),
            ...choices.filter((choice) => choice === ''),
        ];
        let matched = null;
        for (const choice of ordered) {
            const trial = new Map(locked);
            trial.set(name, choice);
            const { pattern } = buildPattern(trial);
            if (new RegExp(pattern).test(rawValue)) {
                matched = choice;
                break;
            }
        }
        locked.set(name, matched === null ? '' : matched);
    }

    const { pattern, groups } = buildPattern(locked);
    const match = rawValue.match(new RegExp(pattern));
    if (!match) return Object.fromEntries(locked);

    const values = Object.fromEntries(locked);
    groups.forEach((name, index) => {
        values[name] = match[index + 1] ?? '';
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

function makeNodeResolver(flow, nodeById, edgeMap, globalInputs, runRoot, extractorTokens = new Map(), referenceInfo = null, sampleIndex = 0) {
    const cache = new Map();

    function resolveNode(nodeId, stack = []) {
        if (cache.has(nodeId)) return cache.get(nodeId);
        if (stack.includes(nodeId)) return { values: {}, outputs: {}, links: [] };
        const node = nodeById.get(nodeId);
        if (!node) return { values: {}, outputs: {}, links: [] };

        const reference = sampleIndex > 0 ? referenceInfo?.get(nodeId) : null;
        if (reference) {
            const outputs = {};
            const linkTargets = {};
            for (const [slotId, value] of Object.entries(reference.outputs || {})) {
                const name = path.posix.basename(String(value || '').replace(/\\/g, '/'));
                if (!name) continue;
                const relative = `samples/${reference.sampleDirName}/tasks/${reference.taskDirName}/${name}`;
                outputs[slotId] = relative;
                linkTargets[slotId] = relative;
            }
            const referenceResult = { values: {}, outputs, links: [], linkTargets, command: '', unresolved: [] };
            cache.set(nodeId, referenceResult);
            return referenceResult;
        }

        const nodeType = String(node.node_type || node.snapshot?.kind || '');
        const branchKind = node.snapshot?.branchKind
            || (node.snapshot?.branchMode === 'merger' ? 'branch_merge' : 'branch_split');
        if (nodeType === 'branch' && branchKind === 'route_split') {
            const outputs = {};
            const linkTargets = {};
            const extractorConfig = node.snapshot?.extractor || {};
            const sourceKey = extractorConfig.sourceKey
                || extractorConfig.branches?.[0]?.sourceKey
                || node.snapshot?.sourceKey
                || '';
            const sourceMatch = String(sourceKey).match(/^in:(.+)$/);
            if (sourceMatch && globalInputs.has(sourceMatch[1])) {
                const value = globalInputs.get(sourceMatch[1]);
                if (value !== undefined && value !== null && value !== '') {
                    outputs[sourceMatch[1]] = value;
                    linkTargets[sourceMatch[1]] = String(value);
                }
            }
            for (const mapping of edgeMap.get(nodeId) || []) {
                if (globalInputs.has(mapping.fromSlotId)) {
                    const value = globalInputs.get(mapping.fromSlotId);
                    if (value !== undefined && value !== null && value !== '') {
                        outputs[mapping.fromSlotId] = value;
                        linkTargets[mapping.fromSlotId] = String(value);
                    }
                    continue;
                }
                const upstream = resolveNode(mapping.fromNodeId, [...stack, nodeId]);
                const value = upstream.outputs?.[mapping.fromSlotId];
                if (value !== undefined && value !== null && value !== '') {
                    outputs[mapping.fromSlotId] = value;
                    linkTargets[mapping.fromSlotId] = upstream.linkTargets?.[mapping.fromSlotId] || String(value);
                }
            }
            const branchResult = { values: {}, outputs, links: [], linkTargets, command: '', unresolved: [] };
            cache.set(nodeId, branchResult);
            return branchResult;
        }
        if (nodeType === 'extractor') {
            const outputs = {};
            const tokenMap = extractorTokens.get(nodeId) || new Map();
            for (const output of node.snapshot?.outputList || []) {
                if (!output.slotId) continue;
                const token = tokenMap.get(output.slotId);
                if (token) outputs[output.slotId] = token;
            }
            const extractorResult = { values: {}, outputs, links: [], command: '', unresolved: [] };
            cache.set(nodeId, extractorResult);
            return extractorResult;
        }

        const snapshot = node.snapshot || {};
        const values = {};
        const links = new Map();
        const incoming = edgeMap.get(nodeId) || [];

        for (const input of snapshot.inputList || []) {
            const mapping = incoming.find((item) => item.toSlotId === input.slotId);
            if (!mapping) continue;

            let sourceValue;
            let sourceNodeId = '';
            let sourceLinkTarget = '';
            if (globalInputs.has(mapping.fromSlotId)) {
                sourceValue = globalInputs.get(mapping.fromSlotId);
            } else {
                const upstream = resolveNode(mapping.fromNodeId, [...stack, nodeId]);
                sourceValue = upstream.outputs[mapping.fromSlotId];
                sourceNodeId = mapping.fromNodeId;
                sourceLinkTarget = upstream.linkTargets?.[mapping.fromSlotId] || '';
            }
            if (sourceValue === undefined || sourceValue === null || sourceValue === '') continue;

            if (String(sourceValue).startsWith('[__EXTRACTOR_')) {
                for (const match of String(input.value?.text || '').matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
                    values[match[1]] = String(sourceValue);
                }
                continue;
            }

            const sourceBase = basenameOf(sourceValue);
            if (!sourceBase || /\[[A-Za-z0-9_]+\]/.test(sourceBase)) continue;
            const needsLocalPath = !!sourceNodeId
                || /[\\/]/.test(String(sourceValue))
                || String(sourceValue).startsWith('.');
            const localValues = extractPlaceholderValues(
                input.value?.text || '',
                sourceBase,
                snapshot.placeholders || []
            );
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
            const link = sourceLinkTarget
                ? { name: linkName, target: sourceLinkTarget }
                : (sourceNodeId
                    ? { name: linkName, sourceNodeId, sourceName: String(sourceValue) }
                    : { name: linkName, target: String(sourceValue) });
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
            ).trim();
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

function makeTask(runId, sampleIndex, seq, entry, resolved, config, dependsOn = [], cpu = 1, resources = {}) {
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
        scripts: (entry.snapshot?.scripts || [])
            .filter((script) => script?.name)
            .map((script) => ({ name: String(script.name), content: String(script.content || '') })),
        dependsOn,
        cpu: Math.max(1, Number(cpu) || 1),
        gpu: Math.max(0, Number(resources.gpu) || 0),
        memoryGb: Math.max(0, Number(resources.memoryGb) || 0),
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

function isExtractorNode(node) {
    return node?.node_type === 'extractor';
}

function safeTokenPart(value) {
    return String(value || '').replace(/[^A-Za-z0-9_]/g, '_');
}

function buildExtractorTokens(flow) {
    const tokens = new Map();
    for (const node of flow?.nodes || []) {
        if (!isExtractorNode(node) || !node.id) continue;
        const bySlot = new Map();
        for (const output of node.snapshot?.outputList || []) {
            if (!output?.slotId) continue;
            bySlot.set(output.slotId, `[__EXTRACTOR_${safeTokenPart(node.id)}_${safeTokenPart(output.slotId)}__]`);
        }
        tokens.set(node.id, bySlot);
    }
    return tokens;
}

function extractorSourceItem(node, edgeMap) {
    const incoming = edgeMap.get(node?.id) || [];
    if (incoming.length === 0) return null;
    return incoming[0];
}

export function buildRunPlan({ runId, config = {}, snapshot = {} }) {
    const flow = snapshot.flow || config.flow_snapshot || {};
    const supportedNodeTypes = new Set(['command', 'input', 'output', 'flow', 'branch', 'extractor']);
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
    inferMissingEdgeMappings(flow, nodeById, edgeMap);
    const referenceNodeIds = new Set(
        entries
            .map((entry) => nodeById.get(entry.nodeId))
            .filter((node) => node?.is_reference
                && !isBranchNode(node)
                && ['command', 'flow'].includes(String(node.node_type || node.snapshot?.kind || '')))
            .map((node) => node.id)
    );
    const commandNodeIds = new Set(entries.map((entry) => entry.nodeId));
    const nodeDependencies = buildNodeDependencies(flow, commandNodeIds, edgeMap);
    const seqByNode = new Map(entries.map((entry, seq) => [entry.nodeId, seq]));
    const branchSpecs = collectBranchSpecs(flow, entries, seqByNode, edgeMap, nodeById);
    const mergeSpecs = collectMergeSpecs(flow, entries, branchSpecs, seqByNode, edgeMap, nodeById);
    const extractorTokens = buildExtractorTokens(flow);
    const extractorNodes = (flow?.nodes || []).filter((node) => isExtractorNode(node) && node.id);
    const extractorBaseSeq = entries.length + branchSpecs.length + mergeSpecs.length;
    const sampleInputs = buildSampleInputs(config);
    const referenceInfoByNode = new Map();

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
            config.intermediate_dir || '',
            extractorTokens,
            referenceInfoByNode,
            sampleIndex
        );
        const extractorTaskKeyByNode = new Map(
            extractorNodes.map((node, index) => [node.id, `${sampleIndex}:${node.id}:${extractorBaseSeq + index}`])
        );
        const extractorTasks = extractorNodes.map((node, index) => {
            const mapping = extractorSourceItem(node, edgeMap);
            const sourceNodeId = mapping?.fromNodeId || '';
            let sourceValue = '';
            let sourceFromGlobal = false;
            if (mapping) {
                if (globalInputs.has(mapping.fromSlotId)) {
                    sourceValue = globalInputs.get(mapping.fromSlotId);
                    sourceFromGlobal = true;
                } else {
                    const upstream = resolveNode(sourceNodeId, [node.id]);
                    sourceValue = upstream.outputs?.[mapping.fromSlotId] || '';
                }
            }
            const dependsOn = [];
            if (sourceNodeId && seqByNode.has(sourceNodeId)) {
                dependsOn.push(`${sampleIndex}:${sourceNodeId}:${seqByNode.get(sourceNodeId)}`);
            }
            const sourceTaskKey = sourceNodeId ? extractorTaskKeyByNode.get(sourceNodeId) || (seqByNode.has(sourceNodeId) ? `${sampleIndex}:${sourceNodeId}:${seqByNode.get(sourceNodeId)}` : '') : '';
            if (sourceTaskKey && !dependsOn.includes(sourceTaskKey) && extractorTaskKeyByNode.has(sourceNodeId)) {
                dependsOn.push(sourceTaskKey);
            }
            return {
                id: `task_${runId}_${sampleIndex}_${extractorBaseSeq + index}`,
                taskKey: extractorTaskKeyByNode.get(node.id),
                seq: extractorBaseSeq + index,
                nodeId: node.id,
                logicalPath: `参数解析器 / ${node.snapshot?.name || node.id}`,
                dirName: taskDirName(extractorBaseSeq + index, node.id),
                kind: 'extractor',
                command: '',
                unresolved: [],
                links: [],
                placeholders: {},
                dependsOn,
                cpu: 1,
                extractorConfig: node.snapshot?.extractor || {},
                inputList: node.snapshot?.inputList || [],
                outputList: node.snapshot?.outputList || [],
                sourceTaskKey: sourceTaskKey || '',
                sourceNodeId,
                sourceValue: sourceValue == null ? '' : String(sourceValue),
                sourceFromGlobal,
                fileMode: String(node.snapshot?.extractor?.fileMode || 'content'),
                status: 'pending',
            };
        });
        const mergeIncomingByNode = new Map();
        for (const spec of mergeSpecs || []) {
            const details = (edgeMap.get(spec.nodeId) || []).map((mapping) => {
                const sourceNode = nodeById.get(mapping.fromNodeId);
                const sourceIsBranch = isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split';
                if (sourceIsBranch) {
                    const splitInput = (edgeMap.get(sourceNode.id) || [])[0];
                    let sourceValue = '';
                    if (splitInput) {
                        if (seqByNode.has(splitInput.fromNodeId)) {
                            sourceValue = resolveNode(splitInput.fromNodeId).outputs?.[splitInput.fromSlotId] || '';
                        } else {
                            sourceValue = globalInputs.get(splitInput.fromSlotId) || '';
                        }
                    }
                    return {
                        branchKey: String(mapping.branchKey || ''),
                        sourceTaskKey: branchTaskKeys.get(sourceNode.id) || '',
                        sourceValue: sourceValue == null ? '' : String(sourceValue),
                        outputKey: mapping.toSlotId || '',
                        direct: true,
                    };
                }
                const sourceTaskKey = seqByNode.has(mapping.fromNodeId)
                    ? `${sampleIndex}:${mapping.fromNodeId}:${seqByNode.get(mapping.fromNodeId)}`
                    : '';
                let sourceValue = '';
                if (seqByNode.has(mapping.fromNodeId)) {
                    sourceValue = resolveNode(mapping.fromNodeId).outputs?.[mapping.fromSlotId] || '';
                } else if (globalInputs.has(mapping.fromSlotId)) {
                    sourceValue = globalInputs.get(mapping.fromSlotId) || '';
                }
                return {
                    branchKey: String(mapping.branchKey || ''),
                    sourceTaskKey,
                    sourceValue: sourceValue == null ? '' : String(sourceValue),
                    outputKey: mapping.toSlotId || '',
                    direct: false,
                };
            }).filter((item) => item.outputKey);
            mergeIncomingByNode.set(spec.nodeId, details);
        }
        const tasks = entries.map((entry, seq) => {
            if (sampleIndex > 0 && referenceNodeIds.has(entry.nodeId)) {
                const nodeId = String(entry.nodeId);
                return {
                    id: `task_${runId}_${sampleIndex}_${seq}`,
                    taskKey: `${sampleIndex}:${nodeId}:${seqByNode.get(nodeId)}`,
                    seq,
                    nodeId,
                    logicalPath: entry.logicalPath,
                    dirName: taskDirName(seq, nodeId),
                    kind: 'reference',
                    referenceSampleKey: sampleInputs[0]?.sampleKey || 'sample_1',
                    referenceTaskKey: `0:${nodeId}:${seqByNode.get(nodeId)}`,
                    command: '',
                    unresolved: [],
                    links: [],
                    placeholders: {},
                    dependsOn: [],
                    cpu: 1,
                    status: 'pending',
                };
            }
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
                entry.snapshot?.resources?.cpu || 1,
                entry.snapshot?.resources || {}
            );
            const dynamicValues = {};
            const dynamicLinks = [];
            for (const mapping of edgeMap.get(entry.nodeId) || []) {
                const mergeTaskKey = mergeTaskKeys?.get(mapping.fromNodeId);
                if (mergeTaskKey) {
                    const input = (entry.snapshot?.inputList || []).find((item) => item.slotId === mapping.toSlotId);
                    const template = String(input?.value?.text || '');
                    for (const match of template.matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
                        const placeholder = (entry.snapshot?.placeholders || []).find((item) => item.name === match[1]);
                        dynamicValues[match[1]] = {
                            extractorTaskKey: mergeTaskKey,
                            outputKey: mapping.toSlotId,
                            token: '',
                            inputTemplate: template,
                            placeholderMode: placeholder?.mode || '',
                            placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                        };
                    }
                    dynamicLinks.push({ extractorTaskKey: mergeTaskKey, outputKey: mapping.toSlotId });
                    if (!task.dependsOn.includes(mergeTaskKey)) task.dependsOn.push(mergeTaskKey);
                    continue;
                }
                const extractorTaskKey = extractorTaskKeyByNode.get(mapping.fromNodeId);
                if (!extractorTaskKey) continue;
                const input = (entry.snapshot?.inputList || []).find((item) => item.slotId === mapping.toSlotId);
                const template = String(input?.value?.text || '');
                for (const match of template.matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
                    const placeholder = (entry.snapshot?.placeholders || []).find((item) => item.name === match[1]);
                    dynamicValues[match[1]] = {
                        extractorTaskKey,
                        outputKey: mapping.fromSlotId,
                        token: extractorTokens.get(mapping.fromNodeId)?.get(mapping.fromSlotId) || '',
                        inputTemplate: template,
                        placeholderMode: placeholder?.mode || '',
                        placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                    };
                }
                dynamicLinks.push({ extractorTaskKey, outputKey: mapping.fromSlotId });
                if (!task.dependsOn.includes(extractorTaskKey)) task.dependsOn.push(extractorTaskKey);
            }
            if (Object.keys(dynamicValues).length > 0) {
                task.dynamicValues = dynamicValues;
                task.dynamicTokens = Object.values(dynamicValues)
                    .map((ref) => String(ref.token || '').replace(/^\[|\]$/g, ''))
                    .filter(Boolean);
            }
            if (dynamicLinks.length > 0) {
                task.dynamicLinks = dynamicLinks;
                task.links = (task.links || []).filter((link) => !String(link.target || '').includes('__EXTRACTOR_'));
            }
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
            const sourceTaskKey = spec.sourceNodeId && seqByNode.has(spec.sourceNodeId)
                ? `${sampleIndex}:${spec.sourceNodeId}:${seqByNode.get(spec.sourceNodeId)}`
                : '';
            let sourceValue = '';
            if (spec.sourceNodeId && seqByNode.has(spec.sourceNodeId)) {
                const sourceResolved = resolveNode(spec.sourceNodeId, [spec.nodeId]);
                sourceValue = sourceResolved?.outputs?.[spec.sourceSlotId] || '';
            } else if (globalInputs.has(spec.sourceSlotId)) {
                sourceValue = globalInputs.get(spec.sourceSlotId) || '';
            }
            const sourceFileMode = String(spec.config?.branches?.[0]?.fileMode || spec.config?.fileMode || '');
            const directOutputs = {};
            for (const outgoing of spec.outgoing || []) {
                if (outgoing.targetIsMerge && outgoing.toSlotId) {
                    directOutputs[outgoing.toSlotId] = sourceValue == null ? '' : String(sourceValue);
                }
            }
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
                sourceValue: sourceValue == null ? '' : String(sourceValue),
                sourceSlotId: spec.sourceSlotId,
                fileMode: sourceFileMode,
                directOutputs,
                status: 'pending',
            });
        }
        for (const spec of mergeSpecs) {
            const mergeTaskKey = mergeTaskKeys.get(spec.nodeId);
            const dependsOn = spec.incoming
                .map((nodeId) => {
                    if (seqByNode.has(nodeId)) return `${sampleIndex}:${nodeId}:${seqByNode.get(nodeId)}`;
                    if (branchTaskKeys.has(nodeId)) return branchTaskKeys.get(nodeId);
                    return '';
                })
                .filter(Boolean);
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
                mergeKeys: spec.mergeKeys || [],
                mergeIncoming: mergeIncomingByNode.get(spec.nodeId) || [],
                status: 'pending',
            });
        }
        tasks.push(...extractorTasks);
        if (sampleIndex === 0 && referenceNodeIds.size > 0) {
            for (const nodeId of referenceNodeIds) {
                const task = tasks.find((item) => item.nodeId === nodeId && item.kind !== 'reference');
                if (!task) continue;
                const resolved = resolveNode(nodeId);
                referenceInfoByNode.set(nodeId, {
                    sampleDirName: sampleDirName(0),
                    taskDirName: task.dirName,
                    outputs: resolved.outputs || {},
                });
            }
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
        maxParallelSamples: Math.min(
            Math.max(1, samples.length),
            Math.max(1, Number(config.max_parallel_samples) || 1)
        ),
        sampleCpus: Math.max(0, Number(config.direct?.cpusPerSample) || 0),
        samples,
    };
}
