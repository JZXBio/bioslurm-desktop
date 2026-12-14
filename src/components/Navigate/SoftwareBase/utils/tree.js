import i18n from '../../../../i18n';
// src/components/Navigate/softwareBase/utils/tree.js

export function findNodeById(nodes, nodeId) {
    if (!Array.isArray(nodes) || !nodeId) return null;
    for (const n of nodes) {
        if (n.id === nodeId) return n;
        if (n.snapshot?.nodes) {
            const found = findNodeById(n.snapshot.nodes, nodeId);
            if (found) return found;
        }
    }
    return null;
}

export function findNodePathWithIds(nodes, targetNodeId, parentPath = []) {
    if (!Array.isArray(nodes)) return null;
    for (const n of nodes) {
        const name = n.snapshot?.name || n.source?.name || n.id || i18n.t('finalUi.untitled');
        const isFlow = n.snapshot?.kind === 'flow' || Array.isArray(n.snapshot?.nodes);
        const kind = isFlow ? 'flow' : 'command';
        const currentPath = [...parentPath, { name, nodeId: n.id, kind }];
        if (n.id === targetNodeId) return currentPath;
        if (n.snapshot?.nodes) {
            const found = findNodePathWithIds(n.snapshot.nodes, targetNodeId, currentPath);
            if (found) return found;
        }
    }
    return null;
}

export function removeNodeById(nodes, nodeId) {
    if (!Array.isArray(nodes) || !nodeId) {
        return { nodes: nodes || [], removed: false };
    }
    let removed = false;
    const next = [];
    for (const n of nodes) {
        if (n.id === nodeId) {
            removed = true;
            continue;
        }
        if (n.snapshot?.nodes && n.snapshot.nodes.length > 0) {
            const r = removeNodeById(n.snapshot.nodes, nodeId);
            if (r.removed) {
                removed = true;
                next.push({ ...n, snapshot: { ...n.snapshot, nodes: r.nodes } });
                continue;
            }
        }
        next.push(n);
    }
    return { nodes: next, removed };
}

export function removeEdgesByNodeId(edges, nodeId) {
    if (!Array.isArray(edges) || !nodeId) return edges || [];
    return edges.filter((e) => e.from_node_id !== nodeId && e.to_node_id !== nodeId);
}

export function resolveNodeKind(node) {
    if (node?.node_type === 'flow' || node?.node_type === 'command') return node.node_type;
    if (node?.snapshot?.kind === 'flow' || node?.snapshot?.kind === 'command') return node.snapshot.kind;
    return Array.isArray(node?.snapshot?.nodes) ? 'flow' : 'command';
}

export function collectTreeRows(commands, opts = {}) {
    const { includeInside = true } = opts;
    const rows = [];
    if (!Array.isArray(commands)) return rows;

    for (const cmd of commands) {
        if (!cmd) continue;
        const tree = cmd.content_json_simpletree;
        if (!tree || typeof tree !== 'object') continue;

        const rootId = cmd.id;
        const rootUpdatedAt = cmd.updated_at || '';
        const rootCategory = tree.category || cmd.category || '';
        const rootContentSize = Number(cmd.content_size) || 0;

        const walk = (node, parentHierarchy, pathKey = '') => {
            if (!node) return;
            const depth = parentHierarchy.length;
            // 🔥 simpletree 里已经是真实节点实例 id；缺失时用路径生成唯一 id
            const nodeId = depth === 0 ? rootId : (node.id || `${rootId}::path${pathKey}`);
            const name = node.name || i18n.t('finalUi.untitled');
            const kind = node.kind === 'flow' ? 'flow' : 'command';
            const hierarchy = [...parentHierarchy, name];
            const children = Array.isArray(node.children) ? node.children : [];

            if (depth === 0 || includeInside) {
                rows.push({
                    id: nodeId,
                    rowKey: `${rootId}::${nodeId}`,
                    rootId,
                    name,
                    hierarchy,
                    kind,
                    category: node.category || rootCategory,
                    depth,
                    isInside: depth > 0,
                    updated_at: rootUpdatedAt,
                    contentSize: depth === 0 ? rootContentSize : undefined,
                    note: depth === 0 ? (cmd.content_json?.note || node.note || '') : (node.note || ''),
                    sourceId: node.sourceId || null,
                    rootSourceId: node.rootSourceId || null,
                    childrenCount: kind === 'flow' ? children.length : undefined,
                    scriptsCount: kind === 'command' ? (node.scriptsCount || 0) : undefined,
                });
            }

            children.forEach((child, index) => walk(child, hierarchy, `${pathKey}.${index}`));
        };

        walk(tree, []);
    }

    return rows;
}
