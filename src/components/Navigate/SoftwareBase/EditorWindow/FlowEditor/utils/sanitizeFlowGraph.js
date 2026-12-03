import { makeEdgeKey } from './edgeKey';
import { outputSlotsOf, inputSlotsOf } from '../../CommandEditor/utils/slots';

const isBranchNode = (node) => node?.node_type === 'branch' || node?.snapshot?.kind === 'branch';
const branchKindOf = (node) => node?.snapshot?.branchKind || node?.source?.branchKind
    || (node?.snapshot?.branchMode === 'merger' ? 'branch_merge' : 'branch_split');

const routeBranchValues = (node) => {
    const branches = Array.isArray(node?.snapshot?.extractor?.branches) ? node.snapshot.extractor.branches : [];
    const branch = branches[0];
    const ex = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
    const judgments = Array.isArray(ex?.judgments) ? ex.judgments : [];
    return judgments.map((judgment, index) => index + 1);
};

const resolveSlotIndex = (mapping, side, slots) => {
    if (!mapping) return -1;
    const slotId = side === 'from' ? mapping.fromSlotId : mapping.toSlotId;
    const raw = side === 'from' ? mapping.from : mapping.to;
    if (slotId) {
        return (slots || []).findIndex((slot) => slot && slot.slotId === slotId);
    }
    return Number.isInteger(raw) ? raw : -1;
};

const cleanJudgment = (judgment) => {
    if (!judgment || typeof judgment !== 'object') return judgment;
    const mode = String(judgment.mode || '');
    const next = { ...judgment };
    if (mode !== 'formula') delete next.expr;
    if (mode !== 'contains' && mode !== 'notContains') {
        delete next.value;
        delete next.caseSensitive;
    }
    return next;
};

const cleanExtraction = (extraction) => {
    if (!extraction || typeof extraction !== 'object') return extraction;
    const method = String(extraction.method || '');
    const next = { ...extraction };
    if (method !== 'rowcol') {
        delete next.separator;
        delete next.row;
        delete next.col;
    }
    if (method !== 'regex') delete next.pattern;
    if (method !== 'sub_dir') delete next.subPath;
    if (method !== 'specific_file') delete next.filePattern;
    if (Array.isArray(next.judgments)) next.judgments = next.judgments.map(cleanJudgment);
    return next;
};

const cleanExtractorConfig = (config) => {
    if (!config || typeof config !== 'object') return config;
    if (!Array.isArray(config.branches)) return config;
    return {
        ...config,
        branches: config.branches.map((branch) => (
            branch && typeof branch === 'object'
                ? {
                    ...branch,
                    extractions: Array.isArray(branch.extractions)
                        ? branch.extractions.map(cleanExtraction)
                        : branch.extractions,
                }
                : branch
        )),
    };
};

/**
 * Remove edge metadata that no longer points at live edges, slots, or branches.
 * This is intentionally pure and linear; call it on save and after destructive edits.
 */
export function sanitizeFlowGraph({ nodes = [], edges = [], edgeMeta = {}, flowInputList = [], flowOutputList = [] } = {}) {
    const nodeMap = new Map((nodes || []).map((node) => [node.id, node]));
    const edgeList = Array.isArray(edges) ? edges : [];
    const source = edgeMeta && typeof edgeMeta === 'object' ? edgeMeta : {};

    const mergeOptions = new Set();
    (nodes || []).forEach((node) => {
        if (!isBranchNode(node) || branchKindOf(node) !== 'route_split') return;
        routeBranchValues(node).forEach((index) => mergeOptions.add(`${node.id}:${index}`));
    });

    const nextMeta = {};
    let changed = false;

    const nextNodes = (nodes || []).map((node) => {
        if (!(node?.snapshot?.kind === 'extractor' || node?.node_type === 'extractor'
            || (isBranchNode(node) && branchKindOf(node) === 'route_split'))) {
            return node;
        }
        const config = node.snapshot?.extractor;
        if (!config || (!Array.isArray(config.branches) && !config.sourceKey)) return node;
        const cleanedConfig = cleanExtractorConfig(config);
        const cleanedChanged = JSON.stringify(cleanedConfig) !== JSON.stringify(config);
        const incoming = edgeList.find((edge) => edge.to_node_id === node.id);
        const sourceNode = incoming ? nodeMap.get(incoming.from_node_id) : null;
        const validSources = new Set();
        if (sourceNode) {
            validSources.add('stdout');
            validSources.add('stderr');
            validSources.add('directory');
            const slots = sourceNode.node_type === 'input'
                ? ((flowInputList && flowInputList.length > 0) ? flowInputList : (sourceNode.snapshot?.inputList || []))
                : (sourceNode.snapshot?.outputList || []);
            slots.forEach((slot, index) => {
                validSources.add(`${sourceNode.node_type === 'input' ? 'in' : 'out'}:${slot?.slotId || index}`);
            });
        }
        const branches = Array.isArray(cleanedConfig.branches) ? cleanedConfig.branches : null;
        const nextBranches = branches
            ? branches.filter((branch) => branch && validSources.has(branch.sourceKey))
            : null;
        const sourceKey = cleanedConfig.sourceKey && validSources.has(cleanedConfig.sourceKey) ? cleanedConfig.sourceKey : 'none';
        if (cleanedChanged
            || (branches && nextBranches.length !== branches.length)
            || (cleanedConfig.sourceKey && cleanedConfig.sourceKey !== sourceKey)) {
            changed = true;
            return {
                ...node,
                snapshot: {
                    ...node.snapshot,
                    extractor: {
                        ...cleanedConfig,
                        sourceKey,
                        ...(branches ? { branches: nextBranches } : {}),
                    },
                },
            };
        }
        return node;
    });

    edgeList.forEach((edge) => {
        const key = makeEdgeKey(edge.from_node_id, edge.to_node_id);
        const current = source[key];
        if (!current || typeof current !== 'object') return;

        const fromNode = nodeMap.get(edge.from_node_id) || null;
        const toNode = nodeMap.get(edge.to_node_id) || null;
        const splitInput = (isBranchNode(fromNode) && branchKindOf(fromNode) === 'route_split')
            ? edgeList.find((item) => item.to_node_id === fromNode.id)
            : null;
        const mergeOutput = (isBranchNode(toNode) && branchKindOf(toNode) === 'route_merge')
            ? edgeList.find((item) => item.from_node_id === toNode.id)
            : null;
        const effectiveFrom = splitInput ? nodeMap.get(splitInput.from_node_id) : fromNode;
        const effectiveTo = mergeOutput ? nodeMap.get(mergeOutput.to_node_id) : toNode;
        const fromSlots = outputSlotsOf(effectiveFrom, flowInputList);
        const toSlots = inputSlotsOf(effectiveTo, flowOutputList);

        const next = { ...current };
        if (Array.isArray(current.mapping)) {
            const mapping = current.mapping.flatMap((item) => {
                const from = resolveSlotIndex(item, 'from', fromSlots);
                const to = resolveSlotIndex(item, 'to', toSlots);
                if (from < 0 || to < 0) return [];
                return [{
                    ...item,
                    from,
                    to,
                    fromSlotId: fromSlots[from]?.slotId || item.fromSlotId || null,
                    toSlotId: toSlots[to]?.slotId || item.toSlotId || null,
                }];
            });
            if (JSON.stringify(mapping) !== JSON.stringify(current.mapping)) {
                next.mapping = mapping;
                changed = true;
            }
        }

        if (isBranchNode(fromNode) && branchKindOf(fromNode) === 'route_split' && next.branchNo != null) {
            const values = routeBranchValues(fromNode);
            if (!values.includes(Number(next.branchNo))) {
                delete next.branchNo;
                changed = true;
            }
        }
        if (isBranchNode(toNode) && branchKindOf(toNode) === 'route_merge' && next.branchKey) {
            if (!mergeOptions.has(String(next.branchKey))) {
                delete next.branchKey;
                changed = true;
            }
        }

        const validOrder = (order, length) => (
            Array.isArray(order)
            && order.length === length
            && order.every((index) => Number.isInteger(index) && index >= 0 && index < length)
            && new Set(order).size === length
        );
        if (next.orderA !== undefined && !validOrder(next.orderA, fromSlots.length)) {
            delete next.orderA;
            changed = true;
        }
        if (next.orderB !== undefined && !validOrder(next.orderB, toSlots.length)) {
            delete next.orderB;
            changed = true;
        }

        if (Object.keys(next).length > 0) nextMeta[key] = next;
        else changed = true;
    });

    if (Object.keys(source).some((key) => !(key in nextMeta))) changed = true;
    return { nodes: nextNodes, edgeMeta: nextMeta, changed };
}

export default sanitizeFlowGraph;
