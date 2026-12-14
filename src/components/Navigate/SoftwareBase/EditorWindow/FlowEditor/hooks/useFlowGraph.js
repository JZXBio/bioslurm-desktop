// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/hooks/useFlowGraph.js
import { useState, useCallback } from 'react';
import i18n from '../../../../../../i18n';
import { generateEdgeId, generateNodeId, createNodeSnapshot, reidentifyContent } from '../utils/snapshot';
import { hashSnapshot } from '../utils/hash';
import { makeEdgeKey } from '../utils/edgeKey';

function normalizeEdgeList(list) {
    const out = [];
    (list || []).forEach((e, i) => {
        if (Array.isArray(e)) {
            if (e[0] == null || e[1] == null) return;
            out.push({ id: `edge_${e[0]}_${e[1]}_${i}`, from_node_id: e[0], to_node_id: e[1] });
            return;
        }
        if (e && e.from_node_id != null && e.to_node_id != null) {
            out.push({
                id: e.id || `edge_${e.from_node_id}_${e.to_node_id}_${i}`,
                from_node_id: e.from_node_id,
                to_node_id: e.to_node_id,
            });
        }
    });
    return out;
}

export default function useFlowGraph() {
    const [nodes, setNodes] = useState([]);
    const [edges, setEdges] = useState([]);
    const [edgeMeta, setEdgeMeta] = useState({});
    const [selectedNodeId, setSelectedNodeId] = useState(null);
    const [selectedEdgeId, setSelectedEdgeId] = useState(null);

    const initGraph = useCallback((nodesData = [], edgesData = [], metaData = {}) => {
        const list = normalizeEdgeList(edgesData);
        setNodes(nodesData);
        setEdges(list);
        setSelectedNodeId(null);
        setSelectedEdgeId(null);

        // 只保留仍然存在的连线对应的元数据
        const validKeys = new Set((list || []).map((e) => makeEdgeKey(e.from_node_id, e.to_node_id)));
        const pruned = {};
        Object.entries(metaData || {}).forEach(([k, v]) => {
            if (validKeys.has(k)) pruned[k] = v;
        });
        setEdgeMeta(pruned);
    }, []);

    const updateEdgeMeta = useCallback((key, meta) => {
        if (!key) return;
        setEdgeMeta((prev) => ({ ...prev, [key]: meta }));
    }, []);

    const addNode = useCallback(async (commandSource, x, y) => {
        const node = await createNodeSnapshot(commandSource, { x, y });
        setNodes((prev) => [...prev, node]);
        setSelectedNodeId(node.id);
        setSelectedEdgeId(null);
        return node;
    }, []);

    // 🔥 复制画布上的节点：新实例 id，内部快照逐层换 id；sourceId = 被复制的这个节点
    const duplicateNode = useCallback(async (nodeId) => {
        const src = nodes.find((n) => n.id === nodeId);
        if (!src) return null;

        const snapshot = reidentifyContent(
            JSON.parse(JSON.stringify(src.snapshot || {})),
            src.id
        );
        const snapshotHash = await hashSnapshot(snapshot);

        const copy = {
            ...src,
            id: generateNodeId(),
            pos_x: (src.pos_x || 0) + 24,
            pos_y: (src.pos_y || 0) + 24,
            snapshot,
            snapshot_hash: snapshotHash,
            source: {
                ...(src.source || {}),
                snapshot_at: new Date().toISOString(),
                source_hash: snapshotHash,
                sourceId: src.id,
                rootSourceId: src.source?.rootSourceId || src.source?.sourceId || src.source?.id || null,
            },
            overrides: { placeholders: {}, inputList: [], outputList: [] },
            note: '',
        };

        setNodes((prev) => [...prev, copy]);
        const connected = (edges || []).filter((edge) => edge.from_node_id === nodeId || edge.to_node_id === nodeId);
        if (connected.length > 0) {
            const nextEdges = [];
            const nextMeta = {};
            for (const edge of connected) {
                const fromId = edge.from_node_id === nodeId ? copy.id : edge.from_node_id;
                const toId = edge.to_node_id === nodeId ? copy.id : edge.to_node_id;
                const edgeCopy = {
                    ...edge,
                    id: generateEdgeId(),
                    from_node_id: fromId,
                    to_node_id: toId,
                };
                nextEdges.push(edgeCopy);
                const oldKey = makeEdgeKey(edge.from_node_id, edge.to_node_id);
                if (edgeMeta?.[oldKey]) {
                    nextMeta[makeEdgeKey(fromId, toId)] = JSON.parse(JSON.stringify(edgeMeta[oldKey]));
                }
            }
            setEdges((prev) => [...prev, ...nextEdges]);
            setEdgeMeta((prev) => ({ ...prev, ...nextMeta }));
        }
        setSelectedNodeId(copy.id);
        setSelectedEdgeId(null);
        return copy;
    }, [nodes, edges, edgeMeta]);

    // 🔥 外部改名广播：更新画布上这个节点的显示名
    // 整份替换节点（索引改名用，已保证未变化的分支引用不变）
    const replaceNodes = useCallback((nextNodes) => {
        if (Array.isArray(nextNodes)) setNodes(nextNodes);
    }, []);

    const replaceEdgeMeta = useCallback((nextMeta) => {
        setEdgeMeta(nextMeta && typeof nextMeta === 'object' ? nextMeta : {});
    }, []);

    // 批量更新节点（改名引用重写等用）
    const mapNodes = useCallback((mapper) => {
        if (typeof mapper !== 'function') return;
        setNodes((prev) => {
            let changed = false;
            const next = prev.map((n) => {
                const nn = mapper(n);
                if (nn !== n) changed = true;
                return nn;
            });
            return changed ? next : prev;
        });
    }, []);

    const renameNode = useCallback((nodeId, name) => {
        if (!nodeId || !name) return;
        setNodes(prev => prev.map(n => (
            n.id === nodeId
                ? {
                    ...n,
                    snapshot: { ...(n.snapshot || {}), name },
                    source: { ...(n.source || {}), name },
                }
                : n
        )));
    }, []);

    const updateNodePos = useCallback((nodeId, x, y) => {
        setNodes((prev) =>
            prev.map((n) => (n.id === nodeId ? { ...n, pos_x: x, pos_y: y } : n))
        );
    }, []);

    const updateNodesPositions = useCallback((pairs) => {
        if (!Array.isArray(pairs) || pairs.length === 0) return;
        const map = new Map(pairs.map(([id, x, y]) => [id, { x, y }]));
        setNodes((prev) => prev.map((n) => {
            const p = map.get(n.id);
            return p ? { ...n, pos_x: p.x, pos_y: p.y } : n;
        }));
    }, []);

    const updateNodeOverrides = useCallback((nodeId, overridesPatch) => {
        setNodes((prev) => {
            let changed = false;
            const next = prev.map((n) => {
                if (n.id !== nodeId) return n;

                // 逐项比较：值完全相同就不产生新对象，避免无意义重渲染
                let same = true;
                for (const k of Object.keys(overridesPatch || {})) {
                    const a = n.overrides?.[k];
                    const b = overridesPatch[k];
                    const sa = JSON.stringify(a ?? null);
                    const sb = JSON.stringify(b ?? null);
                    if (sa !== sb) { same = false; break; }
                }
                if (same) return n;

                changed = true;
                return {
                    ...n,
                    overrides: {
                        ...n.overrides,
                        ...overridesPatch,
                    },
                };
            });
            return changed ? next : prev;
        });
    }, []);

    const removeEdgeMetaKeys = useCallback((keys) => {
        const remove = keys instanceof Set ? keys : new Set(keys || []);
        if (remove.size === 0) return;
        setEdgeMeta((prev) => {
            let changed = false;
            const next = {};
            Object.entries(prev || {}).forEach(([key, meta]) => {
                if (remove.has(key)) changed = true;
                else next[key] = meta;
            });
            return changed ? next : prev;
        });
    }, []);

    const removeNode = useCallback((nodeId) => {
        const keys = (edges || [])
            .filter((edge) => edge.from_node_id === nodeId || edge.to_node_id === nodeId)
            .map((edge) => makeEdgeKey(edge.from_node_id, edge.to_node_id));
        removeEdgeMetaKeys(keys);
        setNodes((prev) => prev.filter((n) => n.id !== nodeId));
        setEdges((prev) => prev.filter((e) => e.from_node_id !== nodeId && e.to_node_id !== nodeId));
        setSelectedNodeId((prev) => (prev === nodeId ? null : prev));
    }, [edges, removeEdgeMetaKeys]);

    const addEdge = useCallback((fromNodeId, fromSlot, toNodeId, toSlot) => {
        if (fromNodeId === toNodeId) return; // 禁止自连
        const key = makeEdgeKey(fromNodeId, toNodeId);
        const alreadyExists = (edges || []).some((edge) => edge.from_node_id === fromNodeId && edge.to_node_id === toNodeId);
        if (!alreadyExists) removeEdgeMetaKeys([key]);
        setEdges((prev) => {
            const targetNode = nodes.find((n) => n.id === toNodeId);
            const sourceNode = nodes.find((n) => n.id === fromNodeId);
            if (targetNode?.node_type === 'extractor') {
                // 提取器只能有一个输入，且只能接普通命令/Flow/输入元素，或路径分歧的出线
                if (prev.some((e) => e.to_node_id === toNodeId)) return prev;
                const allowed = sourceNode?.node_type === 'command'
                    || sourceNode?.node_type === 'flow'
                    || sourceNode?.node_type === 'input'
                    || sourceNode?.node_type === 'branch';
                if (!allowed) return prev;
            }
            if (sourceNode?.node_type === 'extractor' && targetNode?.node_type === 'extractor') return prev;
            const directRouteEdge = sourceNode?.snapshot?.branchKind === 'route_split'
                && targetNode?.snapshot?.branchKind === 'route_merge';
            if ((sourceNode?.node_type === 'branch' || sourceNode?.snapshot?.kind === 'branch')
                && (targetNode?.node_type === 'branch' || targetNode?.snapshot?.kind === 'branch')
                && !directRouteEdge) return prev;
            if ((sourceNode?.snapshot?.branchKind === 'route_split')
                && (targetNode?.node_type === 'command' || targetNode?.node_type === 'flow')
                && prev.some((edge) => {
                    if (edge.to_node_id !== toNodeId) return false;
                    const otherFrom = nodes.find((n) => n.id === edge.from_node_id);
                    return otherFrom?.snapshot?.branchKind === 'route_split';
                })) return prev;
            // 同一对节点之间只保留一条连线：否则两条连线会共用同一份对应关系
            if (prev.some((e) => e.from_node_id === fromNodeId && e.to_node_id === toNodeId)) {
                return prev;
            }
            return [...prev, {
                id: generateEdgeId(),
                from_node_id: fromNodeId,
                from_slot: fromSlot,
                to_node_id: toNodeId,
                to_slot: toSlot,
                transform: '',
            }];
        });
    }, [nodes, edges, removeEdgeMetaKeys]);

    // 画布上的“输入元素”（关联右侧输入列表）
    const addInputNode = useCallback((x = 400, y = 300) => {
        const node = {
            id: generateNodeId(),
            node_type: 'input',
            pos_x: x,
            pos_y: y,
            snapshot: { kind: 'input', name: i18n.t('finalUi.inputName') },
            source: null,
            overrides: { placeholders: {}, inputList: [], outputList: [] },
            note: '',
        };
        setNodes((prev) => [...prev, node]);
        return node;
    }, []);

    const removeInputNodes = useCallback(() => {
        const ids = new Set((nodes || []).filter((n) => n.node_type === 'input').map((n) => n.id));
        if (ids.size === 0) return;
        removeEdgeMetaKeys((edges || [])
            .filter((edge) => ids.has(edge.from_node_id) || ids.has(edge.to_node_id))
            .map((edge) => makeEdgeKey(edge.from_node_id, edge.to_node_id)));
        setNodes((prev) => prev.filter((n) => !ids.has(n.id)));
        setEdges((prev) => prev.filter((e) => !ids.has(e.from_node_id) && !ids.has(e.to_node_id)));
    }, [nodes, edges, removeEdgeMetaKeys]);

    const addOutputNode = useCallback((x = 400, y = 300) => {
        const node = {
            id: generateNodeId(),
            node_type: 'output',
            pos_x: x,
            pos_y: y,
            snapshot: { kind: 'output', name: i18n.t('finalUi.outputName') },
            source: null,
            overrides: { placeholders: {}, inputList: [], outputList: [] },
            note: '',
        };
        setNodes((prev) => [...prev, node]);
        return node;
    }, []);

    const removeOutputNodes = useCallback(() => {
        const ids = new Set((nodes || []).filter((n) => n.node_type === 'output').map((n) => n.id));
        if (ids.size === 0) return;
        removeEdgeMetaKeys((edges || [])
            .filter((edge) => ids.has(edge.from_node_id) || ids.has(edge.to_node_id))
            .map((edge) => makeEdgeKey(edge.from_node_id, edge.to_node_id)));
        setNodes((prev) => prev.filter((n) => !ids.has(n.id)));
        setEdges((prev) => prev.filter((e) => !ids.has(e.from_node_id) && !ids.has(e.to_node_id)));
    }, [nodes, edges, removeEdgeMetaKeys]);

    const removeNodes = useCallback((ids) => {
        const set = new Set(ids || []);
        if (set.size === 0) return;
        removeEdgeMetaKeys((edges || [])
            .filter((edge) => set.has(edge.from_node_id) || set.has(edge.to_node_id))
            .map((edge) => makeEdgeKey(edge.from_node_id, edge.to_node_id)));
        setNodes((prev) => prev.filter((n) => !set.has(n.id)));
        setEdges((prev) => prev.filter((e) => !set.has(e.from_node_id) && !set.has(e.to_node_id)));
        setSelectedNodeId((prev) => (set.has(prev) ? null : prev));
    }, [edges, removeEdgeMetaKeys]);

    const removeEdges = useCallback((ids) => {
        const set = new Set(ids || []);
        if (set.size === 0) return;
        removeEdgeMetaKeys((edges || [])
            .filter((edge) => set.has(edge.id))
            .map((edge) => makeEdgeKey(edge.from_node_id, edge.to_node_id)));
        setEdges((prev) => prev.filter((e) => !set.has(e.id)));
        setSelectedEdgeId((prev) => (set.has(prev) ? null : prev));
    }, [edges, removeEdgeMetaKeys]);

    const removeEdgesBetween = useCallback((fromId, toId) => {
        if (fromId == null || toId == null) return;
        removeEdgeMetaKeys([makeEdgeKey(fromId, toId)]);
        setEdges((prev) => prev.filter((e) => !(e.from_node_id === fromId && e.to_node_id === toId)));
    }, [removeEdgeMetaKeys]);

    const removeEdge = useCallback((edgeId) => {
        const edge = (edges || []).find((item) => item.id === edgeId);
        if (edge) removeEdgeMetaKeys([makeEdgeKey(edge.from_node_id, edge.to_node_id)]);
        setEdges((prev) => prev.filter((e) => e.id !== edgeId));
        setSelectedEdgeId((prev) => (prev === edgeId ? null : prev));
    }, [edges, removeEdgeMetaKeys]);

    const setSelectedNode = useCallback((id) => {
        setSelectedNodeId(id);
        setSelectedEdgeId(null);
    }, []);

    const setSelectedEdge = useCallback((id) => {
        setSelectedEdgeId(id);
        setSelectedNodeId(null);
    }, []);

    const clearSelection = useCallback(() => {
        setSelectedNodeId(null);
        setSelectedEdgeId(null);
    }, []);

    return {
        nodes,
        edges,
        selectedNodeId,
        selectedEdgeId,
        edgeMeta,
        initGraph,
        updateEdgeMeta,
        addNode,
        duplicateNode,
        renameNode,
        updateNodePos,
        updateNodesPositions,
        updateNodeOverrides,
        mapNodes,
        replaceNodes,
        replaceEdgeMeta,
        removeNode,
        removeNodes,
        addInputNode,
        removeInputNodes,
        addOutputNode,
        removeOutputNodes,
        removeEdges,
        removeEdgesBetween,
        addEdge,
        removeEdge,
        setSelectedNode,
        setSelectedEdge,
        clearSelection,
    };
}
