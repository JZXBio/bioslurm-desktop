// electron/modules/run/RunPlanner.js
import path from 'path';
import crypto from 'crypto';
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
            name: name || '',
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

function collectOutputNodes(content, parents = [], out = []) {
    if (!content || typeof content !== 'object') return out;
    const flowName = String(content.name || '').trim();
    const path = flowName ? [...parents, flowName] : parents;
    for (const node of content.nodes || []) {
        if (node?.node_type === 'output') {
            const nodeName = String(node.snapshot?.name || node.name || node.id || '').trim();
            out.push({
                snapshot: node.snapshot || {},
                name: nodeName,
                nodeId: node.id,
                logicalPath: [...path, nodeName].filter(Boolean).join(' / '),
            });
        }
        if (node?.snapshot && Array.isArray(node.snapshot.nodes)) {
            collectOutputNodes(node.snapshot, [...path, String(node.snapshot.name || node.name || '')].filter(Boolean), out);
        }
    }
    return out;
}

function rawIncomingEdges(flow, nodeId) {
    return (flow?.edges || []).filter((edge) => edge?.to_node_id === nodeId);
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

function inferAllFlowMappings(content, nodes, edgeMap) {
    for (const node of content?.nodes || []) {
        if (node?.snapshot && Array.isArray(node.snapshot.nodes)) {
            inferAllFlowMappings(node.snapshot, nodes, edgeMap);
        }
    }
    inferMissingEdgeMappings(content, nodes, edgeMap);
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

function collectFlowNodes(content, predicate, out = []) {
    for (const node of content?.nodes || []) {
        if (predicate(node)) out.push(node);
        if (node?.snapshot && Array.isArray(node.snapshot.nodes)) collectFlowNodes(node.snapshot, predicate, out);
    }
    return out;
}

function collectBranchSpecs(flow, entries, seqByNode, edgeMap, nodeById) {
    const branchNodes = collectFlowNodes(flow, (node) => isBranchNode(node) && branchKindOf(node) === 'route_split');
    return branchNodes.map((node, index) => {
        const incoming = (edgeMap.get(node.id) || [])[0]
            || (() => {
                const raw = rawIncomingEdges(flow, node.id)[0];
                return raw ? { fromNodeId: raw.from_node_id, fromSlotId: '' } : null;
            })();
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
                const targetIsExtractor = isExtractorNode(targetNode);
                if (!seqByNode.has(targetNodeId) && !targetIsMerge && !targetIsExtractor) continue;
                outgoing.push({
                    targetNodeId,
                    targetIsMerge,
                    branchNo: Number(mapping.branchNo) || 0,
                    fromSlotId: mapping.fromSlotId,
                    toSlotId: mapping.toSlotId,
                });
            }
        }
        const usedBranchNos = new Set(outgoing.map((item) => Number(item.branchNo) || 0).filter(Boolean));
        const seenTargets = new Set(outgoing.map((item) => item.targetNodeId));
        const ruleCount = Math.max(1, ...(extractorConfig.branches || []).map((branch) => (
            (branch.extractions || []).reduce((sum, ex) => sum + ((ex.judgments || []).length || 0), 0)
        )));
        for (const edge of (flow?.edges || []).filter((item) => item?.from_node_id === node.id)) {
            const targetNodeId = edge?.to_node_id;
            if (!targetNodeId || seenTargets.has(targetNodeId)) continue;
            const targetNode = nodeById.get(targetNodeId);
            const targetIsMerge = isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge';
            const targetIsExtractor = isExtractorNode(targetNode);
            if (!seqByNode.has(targetNodeId) && !targetIsMerge && !targetIsExtractor) continue;
            let branchNo = Number(edge.from_slot?.index) + 1 || 0;
            if (!branchNo) {
                for (let n = 1; n <= Math.max(ruleCount, outgoing.length + 1); n += 1) {
                    if (!usedBranchNos.has(n)) { branchNo = n; break; }
                }
            }
            if (!branchNo) branchNo = outgoing.length + 1;
            usedBranchNos.add(branchNo);
            seenTargets.add(targetNodeId);
            outgoing.push({
                targetNodeId,
                targetIsMerge,
                branchNo,
                fromSlotId: '',
                toSlotId: '',
            });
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
    const mergeNodes = collectFlowNodes(flow, (node) => isBranchNode(node) && branchKindOf(node) === 'route_merge');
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
    // 嵌套流程依赖：逐层把 flow 节点展开成它的入口命令和出口命令。
    // 入口命令继承父流程连到 flow 节点的依赖，父流程下游命令依赖内部出口命令。
    const entryMemo = new WeakMap();
    const exitMemo = new WeakMap();
    const isFlowNode = (node) => node?.node_type === 'flow' || node?.snapshot?.kind === 'flow';
    const nodeByIdLocal = (flowContent, id) => (flowContent?.nodes || []).find((node) => node.id === id) || null;

    function nodeEntries(node) {
        if (!node) return [];
        if (isFlowNode(node)) return flowEntries(node.snapshot || {});
        if (String(node.node_type || node.snapshot?.kind || '') === 'command') return [node.id];
        return [];
    }
    function nodeExits(node) {
        if (!node) return [];
        if (isFlowNode(node)) return flowExits(node.snapshot || {});
        if (String(node.node_type || node.snapshot?.kind || '') === 'command') return [node.id];
        return [];
    }
    function flowBoundary(flowContent) {
        if (flowContent && entryMemo.has(flowContent)) {
            return { entries: entryMemo.get(flowContent), exits: exitMemo.get(flowContent) };
        }
        const commands = collectCommandNodes(flowContent || {}).map((entry) => entry.nodeId);
        const incoming = new Set();
        const outgoing = new Set();
        for (const edgeItem of flowContent?.edges || []) {
            const fromNode = nodeByIdLocal(flowContent, edgeItem.from_node_id);
            const toNode = nodeByIdLocal(flowContent, edgeItem.to_node_id);
            if (!fromNode || !toNode) continue;
            const fromKind = String(fromNode.node_type || '');
            const toKind = String(toNode.node_type || '');
            if (fromKind !== 'input' && fromKind !== 'output') {
                for (const id of nodeExits(fromNode)) outgoing.add(id);
            }
            if (toKind !== 'input' && toKind !== 'output') {
                for (const id of nodeEntries(toNode)) incoming.add(id);
            }
        }
        const entries = commands.filter((id) => !incoming.has(id));
        const exits = commands.filter((id) => !outgoing.has(id));
        if (flowContent) {
            entryMemo.set(flowContent, entries);
            exitMemo.set(flowContent, exits);
        }
        return { entries, exits };
    }
    function flowEntries(flowContent) {
        return flowBoundary(flowContent).entries;
    }
    function flowExits(flowContent) {
        return flowBoundary(flowContent).exits;
    }
    function applyFlowEdges(flowContent) {
        for (const node of flowContent?.nodes || []) {
            if (isFlowNode(node)) applyFlowEdges(node.snapshot || {});
        }
        for (const edgeItem of flowContent?.edges || []) {
            const fromNode = nodeByIdLocal(flowContent, edgeItem.from_node_id);
            const toNode = nodeByIdLocal(flowContent, edgeItem.to_node_id);
            if (!fromNode || !toNode) continue;
            const targets = nodeEntries(toNode);
            if (targets.length === 0) continue;
            const exits = nodeExits(fromNode);
            if (exits.length > 0) {
                for (const targetId of targets) {
                    const deps = result.get(targetId);
                    if (!deps) continue;
                    for (const exit of exits) deps.add(exit);
                }
            } else if (!isFlowNode(fromNode) && String(fromNode.node_type || '') !== 'command') {
                // 输入节点、分支节点或汇合节点没有命令出口，沿原图向上找最近命令。
                const upstream = upstreamCommands(fromNode.id);
                for (const targetId of targets) {
                    const deps = result.get(targetId);
                    if (!deps) continue;
                    for (const parent of upstream) deps.add(parent);
                }
            }
        }
    }
    applyFlowEdges(flow);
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
        if (choices.length === 0) {
            const token = tokens.find((item) => item[1] === name);
            const literalSuffix = token ? text.slice(token.index + token[0].length).split(/\[/)[0] : '';
            let base = rawValue;
            if (literalSuffix && base.endsWith(literalSuffix)) base = base.slice(0, -literalSuffix.length);
            const dot = base.lastIndexOf('.');
            const derived = dot >= 0 ? base.slice(dot) : '';
            if (derived) {
                const trial = new Map(locked);
                trial.set(name, derived);
                if (new RegExp(buildPattern(trial).pattern).test(rawValue)) matched = derived;
            }
        }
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
    const nodeId = String(entry?.nodeId || '');
    const exact = nodeId ? commands.filter((item) => String(item?.node_id || item?.nodeId || '') === nodeId) : [];
    if (exact.length > 0) return exact;
    // Atomic command jobs have no graph node id; software binding is stored without node_id.
    return commands.filter((item) => !String(item?.node_id || item?.nodeId || ''));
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

function makeNodeResolver(flow, nodeById, edgeMap, globalInputs, runRoot, extractorTokens = new Map(), referenceInfo = null, sampleIndex = 0, referenceOwnDirByNode = null, taskDirByNode = null, nodeFlow = new Map(), rootFlowId = '', mergeDirByNode = new Map()) {
    const cache = new Map();

    const flowBoundaryMemo = new WeakMap();

    function flowBoundaryIds(content) {
        if (!content || typeof content !== 'object') return { entries: [], exits: [] };
        if (flowBoundaryMemo.has(content)) return flowBoundaryMemo.get(content);
        const nodeMap = new Map((content.nodes || []).map((node) => [node.id, node]));
        const commands = collectCommandNodes(content).map((entry) => entry.nodeId);
        const incoming = new Set();
        const outgoing = new Set();
        const entriesOf = (node) => {
            if (!node) return [];
            if (node.node_type === 'flow') return flowBoundaryIds(node.snapshot).entries;
            return node.node_type === 'command' ? [node.id] : [];
        };
        const exitsOf = (node) => {
            if (!node) return [];
            if (node.node_type === 'flow') return flowBoundaryIds(node.snapshot).exits;
            return node.node_type === 'command' ? [node.id] : [];
        };
        for (const edge of content.edges || []) {
            const fromNode = nodeMap.get(edge.from_node_id);
            const toNode = nodeMap.get(edge.to_node_id);
            if (!fromNode || !toNode) continue;
            if (fromNode.node_type !== 'input' && fromNode.node_type !== 'output') {
                for (const id of exitsOf(fromNode)) outgoing.add(id);
            }
            if (toNode.node_type !== 'input' && toNode.node_type !== 'output') {
                for (const id of entriesOf(toNode)) incoming.add(id);
            }
        }
        const boundary = {
            entries: commands.filter((id) => !incoming.has(id)),
            exits: commands.filter((id) => !outgoing.has(id)),
        };
        flowBoundaryMemo.set(content, boundary);
        return boundary;
    }

    const outgoingEdgeMap = new Map();
    for (const mappings of edgeMap.values()) {
        for (const mapping of mappings || []) {
            if (!mapping?.fromNodeId) continue;
            if (!outgoingEdgeMap.has(mapping.fromNodeId)) outgoingEdgeMap.set(mapping.fromNodeId, []);
            outgoingEdgeMap.get(mapping.fromNodeId).push(mapping);
        }
    }
    const isRootInputNode = (inputNodeId) => {
        const inputNode = nodeById.get(inputNodeId);
        return !!inputNode && inputNode.node_type === 'input' && (nodeFlow.get(inputNode.id) || rootFlowId) === rootFlowId;
    };
    const flowInputCache = new Map();
    function flowInputData(flowId) {
        if (!flowId || flowId === rootFlowId) return { values: globalInputs, links: new Map() };
        if (flowInputCache.has(flowId)) return flowInputCache.get(flowId);
        const flowNode = nodeById.get(flowId);
        const data = { values: new Map(), links: new Map() };
        flowInputCache.set(flowId, data);
        if (!flowNode?.snapshot) return data;
        for (const mapping of edgeMap.get(flowId) || []) {
            if (!mapping?.toSlotId) continue;
            let value;
            let linkTarget = '';
            const sourceNode = nodeById.get(mapping.fromNodeId);
            if (isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_merge') {
                data.values.set(mapping.toSlotId, `[__MERGE_${sourceNode.id}__]`);
                continue;
            }
            if (globalInputs.has(mapping.fromSlotId)) {
                value = globalInputs.get(mapping.fromSlotId);
            } else {
                const upstream = resolveNode(mapping.fromNodeId, [flowId]);
                value = upstream?.outputs?.[mapping.fromSlotId];
                linkTarget = upstream?.linkTargets?.[mapping.fromSlotId] || '';
            }
            if (value === undefined || value === null || value === '') continue;
            data.values.set(mapping.toSlotId, value);
            if (linkTarget) data.links.set(mapping.toSlotId, linkTarget);
        }
        return data;
    }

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
                const ownTaskDir = referenceOwnDirByNode?.get(nodeId) || reference.taskDirName;
                const referenceSampleDir = reference.sampleDirName || sampleDirName(0);
                const relative = `samples/${referenceSampleDir}/tasks/${ownTaskDir}/data/${name}`;
                outputs[slotId] = `./${name}`;
                linkTargets[slotId] = relative;
            }
            const referenceResult = { values: {}, outputs, links: [], linkTargets, command: '', unresolved: [] };
            cache.set(nodeId, referenceResult);
            return referenceResult;
        }

        const nodeType = String(node.node_type || node.snapshot?.kind || '');
        if (nodeType === 'input') {
            const flowId = nodeFlow.get(node.id) || rootFlowId;
            const flowInputs = flowId && flowId !== rootFlowId ? flowInputData(flowId) : { values: globalInputs, links: new Map() };
            const outputs = {};
            const linkTargets = {};
            for (const mapping of outgoingEdgeMap.get(node.id) || []) {
                const key = String(mapping?.fromSlotId || '');
                const value = flowInputs.values.get(key);
                if (value === undefined || value === null || value === '') continue;
                outputs[key] = value;
                const linkTarget = flowInputs.links.get(key) || String(value);
                if (!String(value).startsWith('[__MERGE_')) linkTargets[key] = linkTarget;
            }
            const inputResult = { values: {}, outputs, links: [], linkTargets, command: '', unresolved: [] };
            cache.set(node.id, inputResult);
            return inputResult;
        }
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

        if (nodeType === 'flow') {
            const outputs = {};
            const linkTargets = {};
            const exits = flowBoundaryIds(node.snapshot || {}).exits;
            const candidates = [];
            for (const exitId of exits) {
                const exitNode = nodeById.get(exitId);
                const resolvedExit = resolveNode(exitId, [...stack, nodeId]);
                for (const output of exitNode?.snapshot?.outputList || []) {
                    const value = resolvedExit.outputs?.[output.slotId];
                    if (!value) continue;
                    candidates.push({
                        value,
                        name: path.posix.basename(String(value).replace(/\\/g, '/')),
                        linkTarget: resolvedExit.linkTargets?.[output.slotId] || '',
                    });
                }
            }
            for (const output of node.snapshot?.outputList || []) {
                if (!output.slotId) continue;
                const wanted = path.posix.basename(String(output.value?.text || '').replace(/\\/g, '/'));
                const match = candidates.find((item) => item.name && item.name === wanted)
                    || candidates.find((item) => item.name && wanted.endsWith(item.name))
                    || candidates[0];
                if (!match) continue;
                outputs[output.slotId] = match.value;
                if (match.linkTarget) linkTargets[output.slotId] = match.linkTarget;
            }
            const flowResult = { values: {}, outputs, links: [], linkTargets, command: '', unresolved: [] };
            cache.set(nodeId, flowResult);
            return flowResult;
        }

        const snapshot = node.snapshot || {};
        const values = {};
        const assignMissing = (target, source) => {
            for (const [key, value] of Object.entries(source || {})) {
                if (target[key] === undefined || target[key] === '') target[key] = value;
            }
        };
        const links = new Map();
        const commandPlaceholders = new Set();
        const recordCommandPlaceholders = (text) => {
            for (const match of String(text || '').matchAll(/\[([A-Za-z0-9_]+)\]/g)) commandPlaceholders.add(match[1]);
        };
        const incoming = edgeMap.get(nodeId) || [];

        for (const input of snapshot.inputList || []) {
            const mapping = incoming.find((item) => item.toSlotId === input.slotId);
            if (!mapping) {
                const directValue = globalInputs.get(input.slotId);
                if (!directValue) continue;
                const directBase = basenameOf(directValue);
                if (!directBase) continue;
                const directValues = extractPlaceholderValues(
                    input.value?.text || '',
                    directBase,
                    snapshot.placeholders || []
                );
                assignMissing(values, directValues);
                const directLink = { name: directBase, target: String(directValue) };
                if (!links.has(directBase)) links.set(directBase, directLink);
                continue;
            }

            let sourceValue;
            let sourceNodeId = '';
            let sourceLinkTarget = '';
            if (isRootInputNode(mapping.fromNodeId) && globalInputs.has(mapping.fromSlotId)) {
                sourceValue = globalInputs.get(mapping.fromSlotId);
            } else {
                const upstream = resolveNode(mapping.fromNodeId, [...stack, nodeId]);
                sourceValue = upstream.outputs[mapping.fromSlotId];
                sourceNodeId = mapping.fromNodeId;
                sourceLinkTarget = upstream.linkTargets?.[mapping.fromSlotId] || '';
            }
            if (sourceValue === undefined || sourceValue === null || sourceValue === '') continue;

            if (String(sourceValue).startsWith('[__MERGE_')) {
                recordCommandPlaceholders(input.value?.text);
                for (const match of String(input.value?.text || '').matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
                    if (values[match[1]] === undefined || values[match[1]] === '') values[match[1]] = String(sourceValue);
                }
                continue;
            }
            if (String(sourceValue).startsWith('[__EXTRACTOR_')) {
                recordCommandPlaceholders(input.value?.text);
                // The upstream value is a dynamic extractor token, possibly with a
                // literal suffix (for example token_1.clean.fastq). Derive the
                // placeholder value from the input template so a file path can
                // feed a prefix placeholder without duplicating the suffix.
                const extracted = extractPlaceholderValues(
                    input.value?.text || '',
                    sourceValue,
                    snapshot.placeholders || []
                );
                if (Object.keys(extracted).length > 0) {
                    assignMissing(values, extracted);
                } else {
                    for (const match of String(input.value?.text || '').matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
                        if (values[match[1]] === undefined || values[match[1]] === '') values[match[1]] = String(sourceValue);
                    }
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
            assignMissing(values, localValues);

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
            // Keep extractor tokens: they are resolved dynamically before the task runs.
            // Only skip genuinely unresolved template placeholders.
            if (/\[[A-Za-z0-9_]+\]/.test(outputValue) && !/\[__EXTRACTOR_[A-Za-z0-9_]+__\]/.test(outputValue)) continue;
            outputs[output.slotId] = outputValue;
        }

        const linkTargets = {};
        const taskDir = taskDirByNode?.get(nodeId);
        if (taskDir) {
            for (const [slotId, outputValue] of Object.entries(outputs)) {
                if (!outputValue || path.isAbsolute(String(outputValue))) continue;
                const name = path.posix.basename(String(outputValue).replace(/\\/g, '/'));
                if (!name) continue;
                linkTargets[slotId] = `samples/${sampleDirName(sampleIndex)}/tasks/${taskDir}/data/${name}`;
            }
        }

        const result = {
            values,
            commandPlaceholders: [...commandPlaceholders],
            outputs,
            links: [...links.values()],
            linkTargets,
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
    const nodeOverride = config.node_resources?.[nodeId] || {};
    const effective = { ...resources, ...nodeOverride };
    let taskCpu = Math.max(1, Number(nodeOverride.cpu ?? cpu) || 1);
    if (String(config.run_mode || '') === 'slurm') {
        const sampleCap = Math.max(1, Number(config.slurm?.cpusPerSample) || 1);
        taskCpu = Math.min(taskCpu, sampleCap);
    }
    const cleanupKeys = new Set(
        (entry.snapshot?.outputList || [])
            .filter((output) => output?.cleanup)
            .map((output) => String(output?.slotId || output?.name || ''))
            .filter(Boolean)
    );
    for (const slotId of entry.snapshot?.cleanupSlotIds || []) {
        const key = String(slotId || '');
        if (key) cleanupKeys.add(key);
    }
    const cleanupOutputs = [...cleanupKeys]
        .map((key) => ({
            slotId: key,
            path: resolved.linkTargets?.[key] || resolved.outputs?.[key] || '',
        }))
        .filter((item) => item?.path);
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
        outputPaths: { ...(resolved.outputs || {}), ...(resolved.linkTargets || {}) },
        cleanupOutputs,
        placeholders: resolved.values || {},
        scripts: (entry.snapshot?.scripts || [])
            .filter((script) => script?.name)
            .map((script) => ({ name: String(script.name), content: String(script.content || '') })),
        dependsOn,
        cpu: taskCpu,
        gpu: Math.max(0, Number(effective.gpu) || 0),
        memoryGb: Math.max(0, Number(effective.memoryGb) || 0),
        slurmPartition: String(nodeOverride.partition || ''),
        slurmTime: String(nodeOverride.time || ''),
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
    for (const node of collectFlowNodes(flow, (item) => isExtractorNode(item) && item.id)) {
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

function stableStringify(value) {
    if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value === undefined ? null : value);
}

function applyStepHashes(samples, nodeById) {
    for (const sample of samples || []) {
        for (const task of sample.tasks || []) {
            task.stepKey = `${sample.sampleIndex}:${task.nodeId}`;
            const snapshot = nodeById?.get?.(task.nodeId)?.snapshot || {};
            const normalizeRef = (key) => {
                const parts = String(key || '').split(':');
                return parts.length > 1 ? parts[1] : String(key || '');
            };
            const canonical = {
                kind: task.kind || snapshot.kind || 'command',
                rawCommand: String(snapshot.raw_command || ''),
                flowName: task.flowName || '',
                childTaskKeys: (task.childTaskKeys || []).slice().sort(),
                scripts: (task.scripts || []).map((script) => ({ name: script.name || '', content: script.content || '' })),
                placeholders: task.placeholders || {},
                links: (task.links || []).map((link) => ({
                    name: link.name || '',
                    target: link.target || '',
                    sourceNodeId: link.sourceNodeId || '',
                    sourceName: link.sourceName || '',
                })),
                dependsOn: (task.dependsOn || []).map(normalizeRef).sort(),
                dynamicValues: Object.fromEntries(Object.entries(task.dynamicValues || {}).map(([key, value]) => [key, { ...value, extractorTaskKey: normalizeRef(value?.extractorTaskKey) }])),
                dynamicLinks: (task.dynamicLinks || []).map((item) => ({ ...item, extractorTaskKey: normalizeRef(item?.extractorTaskKey) })),
                branchConfig: snapshot.branch || null,
                extractorConfig: snapshot.extractor || null,
                mergeKeys: task.mergeKeys || [],
                mergeIncoming: (task.mergeIncoming || []).map((item) => ({
                    branchKey: item.branchKey || '',
                    sourceTaskKey: normalizeRef(item.sourceTaskKey),
                    sourceValue: item.sourceValue || '',
                    outputKey: item.outputKey || '',
                    direct: !!item.direct,
                })),
                sourceTaskKey: normalizeRef(task.sourceTaskKey),
                sourceValue: task.sourceValue == null ? '' : String(task.sourceValue),
                fileMode: task.fileMode || '',
                directOutputs: task.directOutputs || {},
                tags: (snapshot.tags || []).map((tag) => ({
                    type: tag.type || '',
                    text: tag.text || '',
                    versionRequirement: tag.versionRequirement || null,
                })),
            };
            task.stepHash = crypto.createHash('sha256').update(stableStringify(canonical)).digest('hex');
        }
    }
}


function collectFlowHierarchy(flow = {}) {
    const rootId = String(flow.id || '__root_flow__');
    const rootName = String(flow.name || 'Flow');
    const flows = [{ id: rootId, name: rootName, parentId: '', path: rootName }];
    const nodeFlow = new Map();
    const walk = (content, flowId, parentPath) => {
        for (const node of content?.nodes || []) {
            if (!node?.id) continue;
            const kind = String(node.node_type || node.snapshot?.kind || '');
            if (kind === 'flow') {
                const name = String(node.snapshot?.name || node.name || node.id);
                const path = [...parentPath, name];
                flows.push({ id: String(node.id), name, parentId: flowId, path: path.join(' / ') });
                nodeFlow.set(String(node.id), flowId);
                walk(node.snapshot || {}, String(node.id), path);
            } else {
                nodeFlow.set(String(node.id), flowId);
            }
        }
    };
    walk(flow, rootId, [rootName]);
    return { rootId, flows, nodeFlow };
}


function orderTasksForDisplay(tasks) {
    const byKey = new Map((tasks || []).map((task) => [task.taskKey, task]));
    const depthCache = new Map();
    const depthOf = (task, seen = new Set()) => {
        if (!task) return 0;
        if (depthCache.has(task.taskKey)) return depthCache.get(task.taskKey);
        if (seen.has(task.taskKey)) return 0;
        seen.add(task.taskKey);
        let depth = 0;
        for (const key of task.dependsOn || []) {
            const dep = byKey.get(key);
            if (!dep) continue;
            depth = Math.max(depth, depthOf(dep, seen) + 1);
        }
        depthCache.set(task.taskKey, depth);
        return depth;
    };
    return [...(tasks || [])]
        .map((task, index) => ({ task, index, depth: depthOf(task) }))
        .sort((a, b) => (a.depth - b.depth) || (a.index - b.index))
        .map((item, order) => ({ ...item.task, seq: order }));
}

function alignSampleTaskOrder(samples) {
    const canonical = new Map();
    for (const task of samples[0]?.tasks || []) {
        if (!canonical.has(task.nodeId)) canonical.set(task.nodeId, canonical.size);
    }
    for (const sample of samples) {
        sample.tasks = [...(sample.tasks || [])]
            .sort((a, b) => {
                const left = canonical.has(a.nodeId) ? canonical.get(a.nodeId) : Number.MAX_SAFE_INTEGER;
                const right = canonical.has(b.nodeId) ? canonical.get(b.nodeId) : Number.MAX_SAFE_INTEGER;
                return left - right;
            })
            .map((task, seq) => ({ ...task, seq }));
    }
}

function collectFlowCleanupEntries(content, out = []) {
    if (!content || typeof content !== 'object') return out;
    for (const entry of content.cleanupOutputs || []) {
        if (entry?.nodeId && entry?.slotId) out.push(entry);
    }
    for (const node of content.nodes || []) {
        if (node?.snapshot && Array.isArray(node.snapshot.nodes)) {
            collectFlowCleanupEntries(node.snapshot, out);
        }
    }
    return out;
}

function collectPreSelectNames(content, out = []) {
    if (!content || typeof content !== 'object') return out;
    for (const placeholder of content.placeholders || []) {
        if (String(placeholder?.mode || '') !== 'pre_select') continue;
        const name = String(placeholder?.name || '').trim();
        if (name) out.push(name);
    }
    for (const node of content.nodes || []) {
        if (node?.snapshot) collectPreSelectNames(node.snapshot, out);
    }
    for (const child of content.children || []) {
        const snapshot = child?.snapshot || child;
        if (snapshot) collectPreSelectNames(snapshot, out);
    }
    return out;
}

export function buildRunPlan({ runId, config = {}, snapshot = {} }) {
    const flow = snapshot.flow || config.flow_snapshot || {};
    const preSelectNames = [...new Set(collectPreSelectNames(flow))];
    if (preSelectNames.length > 0) {
        const selections = snapshot.preSelections || config.pre_selection_values || config.pre_selections || {};
        const missing = preSelectNames.filter((name) => {
            const value = selections[name];
            return value === undefined || value === null || String(value).trim() === '' || String(value) === '__UNSELECTED__';
        });
        if (missing.length > 0) {
            throw new Error(`存在未指定的执行前选择参数: ${missing.join(', ')}`);
        }
    }
    const supportedNodeTypes = new Set(['command', 'input', 'output', 'flow', 'branch', 'extractor']);
    const unsupportedNodes = collectFlowNodes(flow, (node) => {
        if (!node?.node_type) return false;
        if (node.node_type === 'branch') return !['route_split', 'route_merge'].includes(branchKindOf(node));
        return !supportedNodeTypes.has(String(node.node_type));
    });
    if (unsupportedNodes.length > 0) {
        const types = [...new Set(unsupportedNodes.map((node) => String(node.node_type)))].join(', ');
        throw new Error(`流程包含暂不支持的节点类型（${types}），请先使用单层命令流程`);
    }
    const commandEntries = orderCommandEntries(collectCommandNodes(flow), flow);
    const outputEntries = collectOutputNodes(flow);
    const entries = [...commandEntries, ...outputEntries];
    const graph = collectFlowGraph(flow);
    const nodeById = graph.nodes;
    for (const entry of commandEntries) {
        if (!nodeById.has(entry.nodeId)) {
            nodeById.set(entry.nodeId, {
                id: entry.nodeId,
                node_type: 'command',
                snapshot: entry.snapshot,
            });
        }
    }
    const flowHierarchy = collectFlowHierarchy(flow);
    const edgeMap = graph.edgeMap;
    inferAllFlowMappings(flow, nodeById, edgeMap);
    const referenceNodeIds = new Set(
        entries
            .map((entry) => nodeById.get(entry.nodeId))
            .filter((node) => node?.is_reference
                && !isBranchNode(node)
                && ['command', 'flow'].includes(String(node.node_type || node.snapshot?.kind || '')))
            .map((node) => node.id)
    );
    const commandNodeIds = new Set(commandEntries.map((entry) => entry.nodeId));
    const nodeDependencies = buildNodeDependencies(flow, commandNodeIds, edgeMap);
    const seqByNode = new Map(entries.map((entry, seq) => [entry.nodeId, seq]));
    const branchSpecs = collectBranchSpecs(flow, entries, seqByNode, edgeMap, nodeById);
    const mergeSpecs = collectMergeSpecs(flow, entries, branchSpecs, seqByNode, edgeMap, nodeById);
    const mergeDirByNode = new Map(mergeSpecs.map((spec) => [spec.nodeId, taskDirName(spec.seq, spec.nodeId)]));
    const extractorTokens = buildExtractorTokens(flow);
    const extractorTokenRefs = new Map();
    for (const [nodeId, slots] of extractorTokens.entries()) {
        for (const [slotId, token] of slots.entries()) {
            if (token) extractorTokenRefs.set(String(token), { nodeId, slotId });
        }
    }
    const extractorNodes = collectFlowNodes(flow, (node) => isExtractorNode(node) && node.id);
    const extractorBaseSeq = entries.length + branchSpecs.length + mergeSpecs.length;
    const sampleInputs = buildSampleInputs(config);
    const referenceInfoByNode = new Map();
    const referenceOwnDirByNode = new Map(
        [...referenceNodeIds].map((nodeId) => [nodeId, taskDirName(seqByNode.get(nodeId), nodeId)])
    );

    const samples = sampleInputs.map((sample, sampleIndex) => {
        const branchGates = new Map();
        const branchTaskKeys = new Map();
        const mergeTaskKeys = new Map();
        const flowTaskKeyById = new Map(flowHierarchy.flows.map((item) => [item.id, `${sampleIndex}:${item.id}`]));
        for (const spec of branchSpecs) {
            branchTaskKeys.set(spec.nodeId, `${sampleIndex}:${spec.nodeId}:${spec.seq}`);
            for (const target of spec.outgoing) {
                if (!branchGates.has(target.targetNodeId)) branchGates.set(target.targetNodeId, []);
                branchGates.get(target.targetNodeId).push({
                    branchTaskKey: branchTaskKeys.get(spec.nodeId),
                    branchNo: target.branchNo,
                });
                const targetNode = nodeById.get(target.targetNodeId);
                if (targetNode && targetNode.node_type === 'flow' && targetNode.snapshot?.nodes) {
                    const gate = { branchTaskKey: branchTaskKeys.get(spec.nodeId), branchNo: target.branchNo };
                    for (const entry of collectCommandNodes(targetNode.snapshot)) {
                        if (!branchGates.has(entry.nodeId)) branchGates.set(entry.nodeId, []);
                        const list = branchGates.get(entry.nodeId);
                        if (!list.some((item) => item.branchTaskKey === gate.branchTaskKey && item.branchNo === gate.branchNo)) {
                            list.push(gate);
                        }
                    }
                }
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
            sampleIndex,
            referenceOwnDirByNode,
            new Map(entries.map((entry) => [entry.nodeId, taskDirName(seqByNode.get(entry.nodeId), entry.nodeId)]))
            , flowHierarchy.nodeFlow,
            flowHierarchy.rootId,
            mergeDirByNode
        );
        const extractorTaskKeyByNode = new Map(
            extractorNodes.map((node, index) => [node.id, `${sampleIndex}:${node.id}:${extractorBaseSeq + index}`])
        );
        const extractorTasks = extractorNodes.map((node, index) => {
            let mapping = extractorSourceItem(node, edgeMap);
            if (!mapping) {
                const raw = rawIncomingEdges(flow, node.id)[0];
                if (raw) mapping = { fromNodeId: raw.from_node_id, fromSlotId: '', toSlotId: '' };
            }
            let sourceNodeId = mapping?.fromNodeId || '';
            let sourceSlotId = mapping?.fromSlotId || '';
            const sourceNode = sourceNodeId ? nodeById.get(sourceNodeId) : null;
            const sourceIsRouteSplit = isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split';
            if (sourceIsRouteSplit) {
                const splitMapping = (edgeMap.get(sourceNode.id) || [])[0];
                const splitRaw = rawIncomingEdges(flow, sourceNode.id)[0];
                sourceNodeId = splitMapping?.fromNodeId || splitRaw?.from_node_id || '';
                sourceSlotId = splitMapping?.fromSlotId || '';
            }
            let sourceValue = '';
            let sourceFromGlobal = false;
            if (sourceNodeId) {
                if (globalInputs.has(sourceSlotId)) {
                    sourceValue = globalInputs.get(sourceSlotId);
                    sourceFromGlobal = true;
                } else {
                    const upstream = resolveNode(sourceNodeId, [node.id]);
                    sourceValue = upstream.outputs?.[sourceSlotId] || '';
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
            const gates = branchGates.get(node.id);
            if (gates?.length) {
                const branchKey = gates[0].branchTaskKey;
                if (!dependsOn.includes(branchKey)) dependsOn.push(branchKey);
            }
            return {
                id: `task_${runId}_${sampleIndex}_${extractorBaseSeq + index}`,
                taskKey: extractorTaskKeyByNode.get(node.id),
                seq: extractorBaseSeq + index,
                nodeId: node.id,
                logicalPath: `${flow?.name || '参数解析器'} / ${node.snapshot?.name || node.id}`,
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
                gate: gates?.[0] || undefined,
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
                let sourceTaskKey = seqByNode.has(mapping.fromNodeId)
                    ? `${sampleIndex}:${mapping.fromNodeId}:${seqByNode.get(mapping.fromNodeId)}`
                    : '';
                let sourceValue = '';
                if (seqByNode.has(mapping.fromNodeId)) {
                    sourceValue = resolveNode(mapping.fromNodeId).outputs?.[mapping.fromSlotId] || '';
                } else if (sourceNode?.node_type === 'flow' || sourceNode?.snapshot?.kind === 'flow') {
                    sourceValue = resolveNode(mapping.fromNodeId).outputs?.[mapping.fromSlotId] || '';
                    const innerFlow = sourceNode.snapshot || {};
                    const outputNode = (innerFlow.nodes || []).find((node) => node?.node_type === 'output' && seqByNode.has(node.id));
                    if (outputNode) {
                        sourceTaskKey = `${sampleIndex}:${outputNode.id}:${seqByNode.get(outputNode.id)}`;
                        const outputMapping = (buildEdgeMap(innerFlow).get(outputNode.id) || [])[0];
                        if (outputMapping) {
                            sourceValue = resolveNode(outputMapping.fromNodeId).outputs?.[outputMapping.fromSlotId] || sourceValue;
                        }
                        if (!sourceValue) {
                            sourceValue = String((outputNode.snapshot?.outputList || []).find((item) => item?.value?.text)?.value?.text || '');
                        }
                    } else {
                        const innerIds = new Set(collectCommandNodes(innerFlow).map((entry) => entry.nodeId));
                        const innerEdges = buildEdgeMap(innerFlow);
                        const innerOutgoing = new Set();
                        for (const [toId, mappings] of innerEdges) {
                            for (const innerMapping of mappings) {
                                if (innerIds.has(innerMapping.fromNodeId) && innerIds.has(toId)) innerOutgoing.add(innerMapping.fromNodeId);
                            }
                        }
                        const flowExits = [...innerIds].filter((id) => !innerOutgoing.has(id));
                        for (const exitId of flowExits) {
                            const exitTaskKey = seqByNode.has(exitId)
                                ? `${sampleIndex}:${exitId}:${seqByNode.get(exitId)}`
                                : '';
                            if (!exitTaskKey) continue;
                            const exitOutputs = Object.values(resolveNode(exitId).outputs || {});
                            if (!sourceValue && exitOutputs.length > 0) sourceValue = exitOutputs[0] || '';
                            if (flowExits.length === 1 || exitOutputs.includes(sourceValue)) {
                                sourceTaskKey = exitTaskKey;
                                break;
                            }
                        }
                    }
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
        const dynamicByNode = new Map();
        const gateByNode = new Map();
        const tasks = entries.map((entry, seq) => {
            const entryNode = nodeById.get(entry.nodeId);
            const entryNodeType = String(entryNode?.node_type || entryNode?.snapshot?.kind || '');
            if (entryNodeType === 'output') {
                const outputSeq = seqByNode.get(entry.nodeId) ?? seq;
                const links = new Map();
                const dependsOn = new Set();
                for (const mapping of edgeMap.get(entry.nodeId) || []) {
                    const upstreamSeq = seqByNode.get(mapping.fromNodeId);
                    if (upstreamSeq == null) continue;
                    const upstreamResolved = resolveNode(mapping.fromNodeId);
                    let value = upstreamResolved.outputs?.[mapping.fromSlotId] || '';
                    if (!value) {
                        const upstreamOutputs = nodeById.get(mapping.fromNodeId)?.snapshot?.outputList || [];
                        const upstreamOutput = upstreamOutputs.find((output) => output.slotId === mapping.fromSlotId);
                        value = upstreamOutput?.value?.text || '';
                    }
                    value = String(value || '').trim();
                    const name = path.posix.basename(value.replace(/\\/g, '/'));
                    if (!name) continue;
                    const target = path.isAbsolute(value)
                        ? value
                        : `samples/${sampleDirName(sampleIndex)}/tasks/${taskDirName(upstreamSeq, mapping.fromNodeId)}/data/${name}`;
                    links.set(name, { name, target });
                    dependsOn.add(`${sampleIndex}:${mapping.fromNodeId}:${upstreamSeq}`);
                }
                return {
                    id: `task_${runId}_${sampleIndex}_${outputSeq}`,
                    taskKey: `${sampleIndex}:${entry.nodeId}:${outputSeq}`,
                    seq: outputSeq,
                    nodeId: entry.nodeId,
                    logicalPath: entry.logicalPath,
                    dirName: taskDirName(outputSeq, entry.nodeId),
                    kind: 'output',
                    command: '',
                    unresolved: [],
                    links: [...links.values()],
                    placeholders: {},
                    dependsOn: [...dependsOn],
                    cpu: 1,
                    gpu: 0,
                    memoryGb: 0,
                    status: 'pending',
                };
            }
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
                            outputKey: mapping.fromSlotId || mapping.toSlotId,
                            token: '',
                            inputTemplate: template,
                            placeholderMode: placeholder?.mode || '',
                            placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                        };
                    }
                    dynamicLinks.push({ extractorTaskKey: mergeTaskKey, outputKey: mapping.fromSlotId || mapping.toSlotId });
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
                        tokens: [...(extractorTokens.get(mapping.fromNodeId) || new Map()).values()].filter(Boolean),
                        inputTemplate: template,
                        placeholderMode: placeholder?.mode || '',
                        placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                    };
                }
                dynamicLinks.push({ extractorTaskKey, outputKey: mapping.fromSlotId });
                if (!task.dependsOn.includes(extractorTaskKey)) task.dependsOn.push(extractorTaskKey);
            }
            // Inherit dynamic extractor references through command outputs. Example:
            // Fastp consumes an extractor token, emits token-prefixed files, and the
            // next command maps those files back into [p_1]; p_1 must keep the same
            // extractor reference so the token is replaced at execution time.
            for (const mapping of edgeMap.get(entry.nodeId) || []) {
                const upstreamDynamic = dynamicByNode.get(mapping.fromNodeId);
                if (!upstreamDynamic) continue;
                const input = (entry.snapshot?.inputList || []).find((item) => item.slotId === mapping.toSlotId);
                const template = String(input?.value?.text || '');
                const templateNames = [...template.matchAll(/\[([A-Za-z0-9_]+)\]/g)].map((match) => match[1]);
                const sourceTaskKey = seqByNode.has(mapping.fromNodeId)
                    ? `${sampleIndex}:${mapping.fromNodeId}:${seqByNode.get(mapping.fromNodeId)}`
                    : '';
                if (!sourceTaskKey) continue;
                const upstreamTokens = Object.values(upstreamDynamic)
                    .flatMap((item) => (Array.isArray(item?.tokens) && item.tokens.length > 0 ? item.tokens : [item?.token]))
                    .filter(Boolean);
                for (const name of templateNames) {
                    if (dynamicValues[name]) continue;
                    const placeholder = (entry.snapshot?.placeholders || []).find((item) => item.name === name);
                    // The immediate upstream node is a command. Its output file is
                    // created at runtime, so resolve this placeholder from that
                    // task's output directory instead of copying an older token.
                    dynamicValues[name] = {
                        commandTaskKey: sourceTaskKey,
                        inputTemplate: template,
                        token: upstreamTokens[0] || '',
                        tokens: upstreamTokens,
                        placeholderMode: placeholder?.mode || '',
                        placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                    };
                }
            }
            for (const [name, value] of Object.entries(resolved.values || {})) {
                const mergeMatch = String(value).match(/^\[__MERGE_(.+)__\]$/);
                if (mergeMatch) {
                    if (dynamicValues[name]) continue;
                    const mergeTaskKey = mergeTaskKeys.get(mergeMatch[1]);
                    if (!mergeTaskKey) continue;
                    const input = (entry.snapshot?.inputList || []).find((item) => String(item?.value?.text || '').includes(`[${name}]`));
                    const placeholder = (entry.snapshot?.placeholders || []).find((item) => item.name === name);
                    dynamicValues[name] = {
                        commandTaskKey: mergeTaskKey,
                        inputTemplate: String(input?.value?.text || ''),
                        token: String(value),
                        placeholderMode: placeholder?.mode || '',
                        placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                    };
                    if (!task.dependsOn.includes(mergeTaskKey)) task.dependsOn.push(mergeTaskKey);
                    continue;
                }
                if (!String(value).startsWith('[__EXTRACTOR_')) continue;
                if (dynamicValues[name]) continue;
                const ref = extractorTokenRefs.get(String(value));
                if (!ref) continue;
                const extractorTaskKey = extractorTaskKeyByNode.get(ref.nodeId);
                if (!extractorTaskKey) continue;
                const input = (entry.snapshot?.inputList || []).find((item) => String(item?.value?.text || '').includes(`[${name}]`));
                const placeholder = (entry.snapshot?.placeholders || []).find((item) => item.name === name);
                dynamicValues[name] = {
                    extractorTaskKey,
                    outputKey: ref.slotId,
                    token: String(value),
                    inputTemplate: String(input?.value?.text || ''),
                    placeholderMode: placeholder?.mode || '',
                    placeholderChoices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
                };
                for (const [slotId, token] of (extractorTokens.get(ref.nodeId) || new Map()).entries()) {
                    if (!token) continue;
                    if (dynamicLinks.some((link) => link.extractorTaskKey === extractorTaskKey && link.outputKey === slotId)) continue;
                    dynamicLinks.push({ extractorTaskKey, outputKey: slotId });
                }
            }
            for (const [dynamicName, dynamicRef] of Object.entries(dynamicValues)) {
                dynamicRef.inCommand = Array.isArray(resolved.commandPlaceholders) && resolved.commandPlaceholders.includes(dynamicName);
            }
            dynamicByNode.set(entry.nodeId, dynamicValues);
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
            if (!task.gate) {
                // Propagate the branch gate through extractors and command chains.
                // Do not propagate through a merge: merge is itself the junction of
                // multiple branches and its output is valid regardless of which
                // branch supplied it.
                for (const mapping of edgeMap.get(entry.nodeId) || []) {
                    const sourceNode = nodeById.get(mapping.fromNodeId);
                    if (isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_merge') continue;
                    const upstreamGate = branchGates.get(mapping.fromNodeId)?.[0]
                        || gateByNode.get(mapping.fromNodeId);
                    if (!upstreamGate) continue;
                    task.gate = upstreamGate;
                    if (!task.dependsOn.includes(upstreamGate.branchTaskKey)) {
                        task.dependsOn.push(upstreamGate.branchTaskKey);
                    }
                    break;
                }
            }
            if (!task.gate) {
                let currentFlowId = flowHierarchy.nodeFlow.get(entry.nodeId);
                const seenFlows = new Set();
                while (currentFlowId && currentFlowId !== flowHierarchy.rootId && !seenFlows.has(currentFlowId)) {
                    seenFlows.add(currentFlowId);
                    for (const mapping of edgeMap.get(currentFlowId) || []) {
                        const upstreamGate = branchGates.get(mapping.fromNodeId)?.[0] || gateByNode.get(mapping.fromNodeId);
                        if (!upstreamGate) continue;
                        task.gate = upstreamGate;
                        if (!task.dependsOn.includes(upstreamGate.branchTaskKey)) task.dependsOn.push(upstreamGate.branchTaskKey);
                        break;
                    }
                    if (task.gate) break;
                    currentFlowId = flowHierarchy.nodeFlow.get(currentFlowId);
                }
            }
            gateByNode.set(entry.nodeId, task.gate);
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
                logicalPath: `${flow?.name || '分支'} / ${nodeById.get(spec.nodeId)?.snapshot?.name || spec.nodeId}`,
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
                    if (flowTaskKeyById.has(nodeId)) return flowTaskKeyById.get(nodeId);
                    if (branchTaskKeys.has(nodeId)) return branchTaskKeys.get(nodeId);
                    return '';
                })
                .filter(Boolean);
            tasks.push({
                id: `task_${runId}_${sampleIndex}_${spec.seq}`,
                taskKey: mergeTaskKey,
                seq: spec.seq,
                nodeId: spec.nodeId,
                logicalPath: `${flow?.name || 'Merge'} / ${nodeById.get(spec.nodeId)?.snapshot?.name || spec.nodeId}`,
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
        for (const task of tasks) {
            for (const link of task.links || []) {
                const target = String(link?.target || '');
                if (!target) continue;
                for (const [mergeNodeId, mergeDir] of mergeDirByNode.entries()) {
                    if (!target.includes(`/tasks/${mergeDir}/data/`)) continue;
                    const mergeTaskKey = mergeTaskKeys.get(mergeNodeId);
                    if (mergeTaskKey && !task.dependsOn.includes(mergeTaskKey)) task.dependsOn.push(mergeTaskKey);
                }
            }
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
        const flowTasks = flowHierarchy.flows.map((item, index) => {
            const seq = tasks.length + index;
            const flowNode = nodeById.get(item.id);
            const flowSnapshot = flowNode?.snapshot || {};
            const resolvedFlow = resolveNode(item.id) || {};
            const cleanupKeys = new Set(
                (flowSnapshot.outputList || [])
                    .filter((output) => output?.cleanup)
                    .map((output) => String(output?.slotId || output?.name || ''))
                    .filter(Boolean)
            );
            for (const slotId of flowSnapshot.cleanupSlotIds || []) {
                const key = String(slotId || '');
                if (key) cleanupKeys.add(key);
            }
            const cleanupOutputs = [...cleanupKeys]
                .map((key) => ({
                    slotId: key,
                    path: resolvedFlow.linkTargets?.[key] || resolvedFlow.outputs?.[key] || '',
                }))
                .filter((entryItem) => entryItem?.path);
            return {
                id: `task_${runId}_${sampleIndex}_${seq}`,
                taskKey: flowTaskKeyById.get(item.id),
                stepKey: `${sampleIndex}:${item.id}`,
                seq,
                nodeId: item.id,
                logicalPath: item.path,
                dirName: taskDirName(seq, item.id),
                kind: 'flow',
                flowName: item.name,
                parentTaskKey: flowTaskKeyById.get(item.parentId) || '',
                childTaskKeys: [],
                command: '',
                unresolved: [],
                links: [],
                cleanupOutputs,
                placeholders: {},
                dependsOn: [],
                cpu: 0,
                gpu: 0,
                memoryGb: 0,
                status: 'pending',
            };
        });
        const allTasks = [...tasks, ...flowTasks];
        const taskByKey = new Map(allTasks.map((task) => [task.taskKey, task]));
        for (const task of allTasks) {
            if (!task.parentTaskKey) {
                const flowId = flowHierarchy.nodeFlow.get(task.nodeId);
                task.parentTaskKey = flowId ? flowTaskKeyById.get(flowId) || '' : '';
            }
            const parent = task.parentTaskKey ? taskByKey.get(task.parentTaskKey) : null;
            if (parent && task !== parent) parent.childTaskKeys.push(task.taskKey);
        }
        const cleanupTasks = [];
        for (const flowTask of flowTasks) {
            const flowSnapshot = flowTask.nodeId === flowHierarchy.rootId
                ? flow
                : (nodeById.get(flowTask.nodeId)?.snapshot || {});
            const entries = Array.isArray(flowSnapshot.cleanupOutputs) ? flowSnapshot.cleanupOutputs : [];
            const compiled = [];
            for (const entry of entries) {
                const sourceTask = allTasks.find((task) => task.nodeId === entry.nodeId && task.kind !== 'flow');
                const pathValue = sourceTask?.outputPaths?.[entry.slotId];
                if (!pathValue) continue;
                compiled.push({ slotId: entry.slotId, path: pathValue, taskKey: sourceTask.taskKey });
            }
            if (compiled.length === 0) continue;
            const seq = allTasks.length + cleanupTasks.length;
            const taskKey = `${sampleIndex}:${flowTask.nodeId}:cleanup`;
            const cleanupTask = {
                id: `task_${runId}_${sampleIndex}_${seq}`,
                taskKey,
                seq,
                nodeId: `${flowTask.nodeId}:cleanup`,
                logicalPath: flowTask.logicalPath,
                dirName: taskDirName(seq, `${flowTask.nodeId}:cleanup`),
                kind: 'cleanup',
                command: '',
                unresolved: [],
                links: [],
                cleanupOutputs: compiled,
                placeholders: {},
                dependsOn: [...(flowTask.childTaskKeys || [])],
                parentTaskKey: flowTask.taskKey,
                cpu: 0,
                gpu: 0,
                memoryGb: 0,
                status: 'pending',
            };
            flowTask.childTaskKeys.push(taskKey);
            cleanupTasks.push(cleanupTask);
        }
        allTasks.push(...cleanupTasks);
        return {
            sampleIndex,
            sampleKey: sample.sampleKey,
            dirName: sampleDirName(sampleIndex),
            inputs: sample.values,
            tasks: orderTasksForDisplay(allTasks),
        };
    });

    alignSampleTaskOrder(samples);

    const plan = {
        version: 1,
        planVersion: Number(config.plan_version) || 0,
        runId,
        mode: config.run_mode || 'direct',
        maxParallelSamples: Math.min(
            Math.max(1, samples.length),
            Math.max(1, Number(config.max_parallel_samples) || 1)
        ),
        sampleCpus: Math.max(0, Number(config.direct?.cpusPerSample) || 0),
        samples,
    };
    applyStepHashes(samples, nodeById);
    return plan;
}
