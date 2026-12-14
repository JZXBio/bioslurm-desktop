// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/utils/snapshot.js
import { hashSnapshot } from './hash.js';
import { makeEdgeKey, edgeKeyFrom, edgeKeyTo } from './edgeKey.js';

export function generateNodeId() {
    return `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function generateEdgeId() {
    return `edge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function inferKind(contentJson) {
    if (contentJson?.kind === 'flow' || contentJson?.kind === 'command' || contentJson?.kind === 'extractor' || contentJson?.kind === 'branch') {
        return contentJson.kind;
    }
    if (Array.isArray(contentJson?.nodes)) return 'flow';
    return 'command';
}

// ============================================================
// 🔥 深拷贝一份 flow 内容：每一层节点都换新 id，并写入来源链
//    - sourceId     = 被拷贝的那一层实体的 id（记录 id 或来源节点实例 id）
//    - rootSourceId = 被拷贝实体的根来源 id
//    同时把 edges 的 from/to 指向新 id，边本身也换新 id。
// ============================================================
export function reidentifyContent(content, copySourceId) {
    if (!content || typeof content !== 'object') return content;
    if (!Array.isArray(content.nodes)) return content;

    const idMap = new Map();

    // 🔥 sourceId = 拷贝单元级：一次拖入/复制，整棵子树都指向同一个来源单元
    //    rootSourceId 仍然逐层拷贝：每层照抄“自己这一层来源”的根
    const unitSourceId = copySourceId || null;

    const nodes = content.nodes.map((node) => {
        if (!node || typeof node !== 'object') return node;

        const oldId = node.id;
        const newId = generateNodeId();
        if (oldId) idMap.set(oldId, newId);

        const src = (node.source && typeof node.source === 'object') ? node.source : null;
        const originRecordId = src?.id || null;
        const rootSourceId = src?.rootSourceId || src?.sourceId || originRecordId || null;

        const nextSource = src
            ? {
                ...src,
                sourceId: unitSourceId || src.sourceId || oldId || null,
                rootSourceId,
            }
            : src;

        const nextNode = { ...node, id: newId, source: nextSource };

        // 嵌套的 snapshot 也是一份拷贝：递归换 id，来源单元保持不变
        if (nextNode.snapshot && typeof nextNode.snapshot === 'object') {
            nextNode.snapshot = reidentifyContent(nextNode.snapshot, copySourceId);
        }
        return nextNode;
    });

    const edges = Array.isArray(content.edges)
        ? content.edges.map((e) => ({
            ...e,
            id: generateEdgeId(),
            from_node_id: idMap.get(e.from_node_id) || e.from_node_id,
            to_node_id: idMap.get(e.to_node_id) || e.to_node_id,
        }))
        : content.edges;

    // edge_meta 的 key 由两端节点 id 组成，节点重新编号后必须同步重写，
    // 否则载入画布时会被当成失效边元数据丢弃（连线映射、分支条件等会丢失）。
    let edgeMeta = content.edge_meta;
    if (edgeMeta && typeof edgeMeta === 'object') {
        edgeMeta = Object.fromEntries(
            Object.entries(edgeMeta).map(([key, meta]) => {
                const nextKey = makeEdgeKey(
                    idMap.get(edgeKeyFrom(key)) || edgeKeyFrom(key),
                    idMap.get(edgeKeyTo(key)) || edgeKeyTo(key)
                );
                let nextMeta = meta;
                // route merge 的 branchKey 形如 "<branch node id>:<port>"，节点换 id 后必须跟着换。
                if (meta && typeof meta === 'object' && typeof meta.branchKey === 'string') {
                    const sep = meta.branchKey.indexOf(':');
                    const oldNodeId = sep >= 0 ? meta.branchKey.slice(0, sep) : meta.branchKey;
                    const suffix = sep >= 0 ? meta.branchKey.slice(sep) : '';
                    if (idMap.has(oldNodeId)) {
                        nextMeta = { ...meta, branchKey: `${idMap.get(oldNodeId)}${suffix}` };
                    }
                }
                return [nextKey, nextMeta];
            })
        );
    }

    const cleanupOutputs = Array.isArray(content.cleanupOutputs)
        ? content.cleanupOutputs
            .map((entry) => (entry?.nodeId && idMap.has(entry.nodeId) ? { ...entry, nodeId: idMap.get(entry.nodeId) } : entry))
            .filter((entry) => entry?.nodeId && entry?.slotId)
        : content.cleanupOutputs;
    return {
        ...content,
        nodes,
        edges,
        edge_meta: edgeMeta,
        ...(Array.isArray(cleanupOutputs) ? { cleanupOutputs } : {}),
    };
}

export async function createNodeSnapshot(source, pos = { x: 0, y: 0 }) {
    // 🔥 核心保护：深拷贝，彻底切断与原模板的引用关系
    let rawSnapshot = {};
    try {
        rawSnapshot = JSON.parse(JSON.stringify(source.content_json || {}));
    } catch (e) {
        console.error('⚠️ [createNodeSnapshot] content_json 深拷贝失败:', e);
    }

    const isEmpty = Object.keys(rawSnapshot).length === 0;
    if (isEmpty) {
        console.warn(
            `⚠️ [createNodeSnapshot] "${source.name}" 的 content_json 为空！` +
            ` 拖拽数据不完整，快照将只有 name 字段。`
        );
    }

    const kind = inferKind(rawSnapshot);

    // 每一层节点重新编号；整棵子树共用同一条直接来源（被拖进来的这条记录）
    rawSnapshot = reidentifyContent(rawSnapshot, source.id || null);

    const snapshot = {
        ...rawSnapshot,
        kind,
        name: source.name,
    };

    if (kind === 'command') {
        if (typeof snapshot.raw_command !== 'string') snapshot.raw_command = '';
        if (!Array.isArray(snapshot.tags)) snapshot.tags = [];
        if (!Array.isArray(snapshot.placeholders)) snapshot.placeholders = [];
        if (!Array.isArray(snapshot.inputList)) snapshot.inputList = [];
        if (!Array.isArray(snapshot.outputList)) snapshot.outputList = [];
        if (!Array.isArray(snapshot.scripts)) snapshot.scripts = [];
    }

    if (kind === 'flow') {
        if (!Array.isArray(snapshot.nodes)) snapshot.nodes = [];
        if (!Array.isArray(snapshot.edges)) snapshot.edges = [];
        if (!Array.isArray(snapshot.placeholders)) snapshot.placeholders = [];
        if (!Array.isArray(snapshot.inputList)) snapshot.inputList = [];
        if (!Array.isArray(snapshot.outputList)) snapshot.outputList = [];
        if (typeof snapshot.script_header !== 'string') {
            snapshot.script_header = 'set -euo pipefail';
        }
    }

    if (kind === 'extractor') {
        if (!Array.isArray(snapshot.inputList)) snapshot.inputList = [];
        if (!Array.isArray(snapshot.outputList)) snapshot.outputList = [];
    }

    if (kind === 'branch') {
        if (!Array.isArray(snapshot.rules)) snapshot.rules = [];
        if (typeof snapshot.branchMode !== 'string') snapshot.branchMode = 'generator';
        if (typeof snapshot.branchKind !== 'string') {
            snapshot.branchKind = snapshot.branchMode === 'merger' ? 'branch_merge' : 'branch_split';
        }
    }

    const snapshotHash = await hashSnapshot(snapshot);

    return {
        id: generateNodeId(),
        node_type: kind,
        pos_x: pos.x,
        pos_y: pos.y,
        source: {
            kind,
            // 来源记录：refresh 时用它回拉最新内容，不能改
            id: source.id,
            name: source.name,
            category: source.category || '',
            snapshot_at: new Date().toISOString(),
            source_hash: snapshotHash,
            // 🔥 来源链：直接来源 = 被拖进来的这条记录；根来源 = 它自己的根（原创则取自己）
            sourceId: source.__nodeId || source.id || null,
            rootSourceId: source.root_source_id || source.id || null,
        },
        snapshot,
        snapshot_hash: snapshotHash,
        overrides: {
            placeholders: {},
            inputList: [],
            outputList: [],
        },
        note: '',
    };
}

export async function refreshNodeSnapshot(node, latestSource) {
    let rawSnapshot = JSON.parse(JSON.stringify(latestSource.content_json || {}));
    const kind = inferKind(rawSnapshot);

    // 重新拉取也是一次拷贝：嵌套层重新编号，来源单元沿用原有的
    rawSnapshot = reidentifyContent(rawSnapshot, node.source?.sourceId ?? null);

    const snapshot = {
        ...rawSnapshot,
        kind,
        name: latestSource.name,
    };

    if (kind === 'flow') {
        if (!Array.isArray(snapshot.nodes)) snapshot.nodes = [];
        if (!Array.isArray(snapshot.edges)) snapshot.edges = [];
    }

    const snapshotHash = await hashSnapshot(snapshot);

    const validPlaceholders = new Set((snapshot.placeholders || []).map(p => p.name));
    const validInputCount = (snapshot.inputList || []).length;
    const validOutputCount = (snapshot.outputList || []).length;

    const newOverrides = {
        placeholders: {},
        inputList: [],
        outputList: [],
    };

    for (const [name, val] of Object.entries(node.overrides?.placeholders || {})) {
        if (validPlaceholders.has(name)) newOverrides.placeholders[name] = val;
    }
    for (const item of node.overrides?.inputList || []) {
        if (item.index >= 0 && item.index < validInputCount) newOverrides.inputList.push(item);
    }
    for (const item of node.overrides?.outputList || []) {
        if (item.index >= 0 && item.index < validOutputCount) newOverrides.outputList.push(item);
    }

    return {
        ...node,
        node_type: kind,
        source: {
            ...node.source,
            kind,
            name: latestSource.name,
            category: latestSource.category || '',
            snapshot_at: new Date().toISOString(),
            source_hash: snapshotHash,
        },
        snapshot,
        snapshot_hash: snapshotHash,
        overrides: newOverrides,
    };
}
