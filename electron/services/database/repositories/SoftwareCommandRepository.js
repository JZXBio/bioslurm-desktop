// electron/services/database/repositories/SoftwareCommandRepository.js
import { getDb } from '../connection.js';

function getNowUTC() { return new Date().toISOString(); }
function genId() { return `cmd_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

// ============================================================
// 🔥 content_json_simpletree 树生成
//
//   节点结构：
//     {
//       id,            ← 节点实例 id（根节点 = 记录 id）
//       recordId,      ← 来源记录 id（根节点 = 自己）
//       name, category,
//       kind: 'flow' | 'command',
//       sourceId,      ← 直接来源（记录 id 或来源节点实例 id）
//       rootSourceId,  ← 来源链根（记录 id）
//       scriptsCount,  ← 命令节点的脚本数
//       children: [ ...same shape ]
//     }
// ============================================================
export function buildCategoryTree(contentJson, opts = {}) {
    const isFlow = contentJson?.kind === 'flow' || Array.isArray(contentJson?.nodes);

    const base = {
        name: opts.name !== undefined ? opts.name : (contentJson?.name || ''),
        category: opts.category !== undefined ? opts.category : (contentJson?.category || ''),
        id: opts.id || contentJson?.id || '',
        recordId: opts.recordId !== undefined ? opts.recordId : (opts.id || contentJson?.id || ''),
        kind: isFlow ? 'flow' : 'command',

        // 🔥 来源链（根节点由 saveCommand 传入；子节点取自身 source）
        sourceId: opts.sourceId ?? null,
        rootSourceId: opts.rootSourceId ?? null,

        scriptsCount: Array.isArray(contentJson?.scripts) ? contentJson.scripts.length : 0,

        children: [],
    };

    if (isFlow && Array.isArray(contentJson.nodes)) {
        base.children = contentJson.nodes.map((node) => {
            const snap = node.snapshot || {};

            // 🔥 子节点 id 用「节点实例 id」，不能再拿来源命令 id（否则内部节点点不开）
            return buildCategoryTree(snap, {
                id: node.id || '',
                recordId: node.source?.id || null,
                name: snap.name || node.name || '',
                category: snap.category || '',
                sourceId: node.source?.sourceId ?? node.source?.id ?? null,
                rootSourceId: node.source?.rootSourceId ?? null,
            });
        });
    }

    return base;
}

// ============================================================
// 🔥 kind 标准化（保存时用）
// ============================================================
function normalizeContentJson(raw) {
    const safe = { ...(raw || {}) };

    if (safe.kind !== 'flow' && safe.kind !== 'command') {
        safe.kind = Array.isArray(safe.nodes) ? 'flow' : 'command';
    }

    if (safe.kind === 'flow') {
        if (!Array.isArray(safe.nodes)) safe.nodes = [];
        if (!Array.isArray(safe.edges)) safe.edges = [];
        if (!Array.isArray(safe.placeholders)) safe.placeholders = [];
        if (!Array.isArray(safe.inputList)) safe.inputList = [];
        if (!Array.isArray(safe.outputList)) safe.outputList = [];
        if (typeof safe.script_header !== 'string') {
            safe.script_header = 'set -euo pipefail';
        }
    }

    return safe;
}

// ============================================================
// 🔥 深拷贝：每一层节点都换新 id，并写入来源链
//    与渲染端 FlowEditor/utils/snapshot.js 的 reidentifyContent 保持一致
// ============================================================
function genNodeId() { return `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }
function genEdgeId() { return `edge_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`; }

function reidentifyContent(content, copySourceId) {
    if (!content || typeof content !== 'object') return content;
    if (!Array.isArray(content.nodes)) return content;

    const idMap = new Map();

    // 🔥 sourceId = 拷贝单元级：整棵子树共用；rootSourceId = 每层分别拷贝
    const unitSourceId = copySourceId || null;

    const nodes = content.nodes.map((node) => {
        if (!node || typeof node !== 'object') return node;

        const oldId = node.id;
        const newId = genNodeId();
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

        if (nextNode.snapshot && typeof nextNode.snapshot === 'object') {
            nextNode.snapshot = reidentifyContent(nextNode.snapshot, copySourceId);
        }
        return nextNode;
    });

    const edges = Array.isArray(content.edges)
        ? content.edges.map((e) => ({
            ...e,
            id: genEdgeId(),
            from_node_id: idMap.get(e.from_node_id) || e.from_node_id,
            to_node_id: idMap.get(e.to_node_id) || e.to_node_id,
        }))
        : content.edges;

    // edge_meta keys are "fromId|toId"; after re-numbering the keys must follow
    // the new ids or the copied flow loses all link mappings/attributes.
    let edgeMeta = content.edge_meta;
    if (edgeMeta && typeof edgeMeta === 'object') {
        edgeMeta = Object.fromEntries(Object.entries(edgeMeta).map(([key, meta]) => {
            const parts = String(key).split('|');
            let fromId = parts[0] || '';
            let toId = parts[1] || '';
            try { fromId = decodeURIComponent(fromId); } catch (_) { /* ignore */ }
            try { toId = decodeURIComponent(toId); } catch (_) { /* ignore */ }
            const nextKey = `${encodeURIComponent(idMap.get(fromId) || fromId)}|${encodeURIComponent(idMap.get(toId) || toId)}`;
            let nextMeta = meta;
            if (meta && typeof meta === 'object' && typeof meta.branchKey === 'string') {
                const splitAt = meta.branchKey.indexOf(':');
                const oldNodeId = splitAt >= 0 ? meta.branchKey.slice(0, splitAt) : meta.branchKey;
                const suffix = splitAt >= 0 ? meta.branchKey.slice(splitAt) : '';
                if (idMap.has(oldNodeId)) {
                    nextMeta = { ...meta, branchKey: `${idMap.get(oldNodeId)}${suffix}` };
                }
            }
            return [nextKey, nextMeta];
        }));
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

// ============================================================
// 列表
// ============================================================
export function listCommands({ keyword } = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        let sql = `
            SELECT id, name, command_type, category,
                   source_id, root_source_id,
                   content_json, content_json_simpletree, content_size,
                   created_at, updated_at
            FROM software_command
            WHERE 1=1
        `;
        const params = [];

        if (keyword) {
            sql += ` AND name LIKE ?`;
            params.push(`%${keyword}%`);
        }
        sql += ` ORDER BY updated_at DESC`;

        db.all(sql, params, (err, rows) => {
            if (err) return reject(new Error(err.message));

            const result = rows.map(row => {
                let contentJson = {};
                try {
                    contentJson = JSON.parse(row.content_json || '{}');
                } catch (e) {
                    contentJson = {};
                }

                let simpleTree = {};
                try {
                    simpleTree = JSON.parse(row.content_json_simpletree || '{}');
                } catch (e) {
                    simpleTree = {};
                }

                return {
                    ...row,
                    content_json: contentJson,
                    content_json_simpletree: simpleTree,
                };
            });

            resolve(result || []);
        });
    });
}

// ============================================================
// 单条
// ============================================================
export function getCommandById(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.get(
            `SELECT * FROM software_command WHERE id = ?`,
            [id],
            (err, row) => {
                if (err) return reject(new Error(err.message));
                if (!row) return resolve(null);

                try {
                    row.content_json = JSON.parse(row.content_json);
                } catch (e) {
                    row.content_json = {};
                }
                try {
                    row.content_json_simpletree = JSON.parse(row.content_json_simpletree || '{}');
                } catch (e) {
                    row.content_json_simpletree = {};
                }
                resolve(row);
            }
        );
    });
}

// ============================================================
// 保存（新建 / 更新）
//
//   来源三元组规则：
//   - 若 data.source_id / data.root_source_id 有值 → 原样写入
//   - 若没有 → 新建时写 NULL（表示"原创"），更新时不动原有字段
// ============================================================
export function saveCommand(data) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        const now = getNowUTC();
        const id = data.id || genId();
        const type = data.command_type || 'software';

        const safeContentJson = normalizeContentJson(data.content_json);
        const contentStr = JSON.stringify(safeContentJson);
        const contentSize = Buffer.byteLength(contentStr, 'utf8');

        const hasSource = Object.prototype.hasOwnProperty.call(data, 'source_id');
        const hasRootSource = Object.prototype.hasOwnProperty.call(data, 'root_source_id');
        const sourceId = hasSource ? (data.source_id || null) : undefined;
        const rootSourceId = hasRootSource ? (data.root_source_id || null) : undefined;

        db.get(`SELECT id, source_id, root_source_id FROM software_command WHERE id = ?`, [id], (err, row) => {
            if (err) return reject(new Error(err.message));

            // 🔥 更新时若没显式传来源，就沿用库里已有的；否则 simpletree 根节点会把来源链写成 null，
            //    编辑一次记录，“原创/复制/衍生”标签就退化成原创了。
            const prevSourceId = row ? (row.source_id ?? null) : null;
            const prevRootSourceId = row ? (row.root_source_id ?? null) : null;

            const categoryTree = buildCategoryTree(safeContentJson, {
                id,
                name: data.name,
                category: data.category || '',
                sourceId: hasSource ? (data.source_id || null) : prevSourceId,
                rootSourceId: hasRootSource ? (data.root_source_id || null) : prevRootSourceId,
            });
            const simpleTreeStr = JSON.stringify(categoryTree);

            if (row) {
                // ------ UPDATE ------
                // 只有显式传了 source_id / root_source_id 才覆盖
                const setParts = [
                    'name = ?',
                    'command_type = ?',
                    'category = ?',
                    'content_json = ?',
                    'content_json_simpletree = ?',
                    'content_size = ?',
                    'updated_at = ?',
                ];
                const params = [
                    data.name,
                    type,
                    data.category || '',
                    contentStr,
                    simpleTreeStr,
                    contentSize,
                    now,
                ];
                if (hasSource) {
                    setParts.push('source_id = ?');
                    params.push(sourceId);
                }
                if (hasRootSource) {
                    setParts.push('root_source_id = ?');
                    params.push(rootSourceId);
                }
                params.push(id);

                db.run(
                    `UPDATE software_command SET ${setParts.join(', ')} WHERE id = ?`,
                    params,
                    (err2) => {
                        if (err2) reject(new Error(err2.message));
                        else resolve({ id, isNew: false });
                    }
                );
            } else {
                // ------ INSERT ------
                db.run(
                    `INSERT INTO software_command
                        (id, name, command_type, category,
                         source_id, root_source_id,
                         content_json, content_json_simpletree, content_size,
                         created_at, updated_at, data_source)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        id,
                        data.name,
                        type,
                        data.category || '',
                        sourceId ?? null,
                        rootSourceId ?? null,
                        contentStr,
                        simpleTreeStr,
                        contentSize,
                        now,
                        now,
                        data.data_source || 'new',
                    ],
                    (err2) => {
                        if (err2) reject(new Error(err2.message));
                        else resolve({ id, isNew: true });
                    }
                );
            }
        });
    });
}

// ============================================================
// 删除
// ============================================================
export function deleteCommand(id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.run(`DELETE FROM software_command WHERE id = ?`, [id], (err) => {
            if (err) reject(new Error(err.message));
            else resolve();
        });
    });
}

// ============================================================
// 🔥 复制（新增）
//
//   语义：
//   - 新记录：id = 新生成
//   - source_id       = 被复制者的 id
//   - root_source_id  = 被复制者的 root_source_id（若为空则取被复制者 id）
//
//   深拷贝 / 间接拷贝多次，root_source_id 始终保持为最初源头。
// ============================================================
export function duplicateCommand(sourceId) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));

        db.get(
            `SELECT * FROM software_command WHERE id = ?`,
            [sourceId],
            (err, row) => {
                if (err) return reject(new Error(err.message));
                if (!row) return reject(new Error('源记录不存在'));

                const newId = genId();
                const now = getNowUTC();

                const newSourceId = row.id;
                const newRootSourceId = row.root_source_id || row.id;

                let contentJson = {};
                try {
                    contentJson = JSON.parse(row.content_json || '{}');
                } catch (e) {
                    contentJson = {};
                }

                const safeContentJson = normalizeContentJson(contentJson);
                // 🔥 复制记录 = 深拷贝：每层节点换新 id；sourceId 统一指向被复制的记录，rootSourceId 逐层拷贝
                const clonedContent = reidentifyContent(safeContentJson, row.id);
                clonedContent.id = newId;
                const contentStr = JSON.stringify(clonedContent);
                const contentSize = Buffer.byteLength(contentStr, 'utf8');

                const newName = `${row.name || '未命名'} (副本)`;
                const categoryTree = buildCategoryTree(clonedContent, {
                    id: newId,
                    name: newName,
                    category: row.category || '',
                    sourceId: newSourceId,
                    rootSourceId: newRootSourceId,
                });
                const simpleTreeStr = JSON.stringify(categoryTree);

                db.run(
                    `INSERT INTO software_command
                        (id, name, command_type, category,
                         source_id, root_source_id,
                         content_json, content_json_simpletree, content_size,
                         created_at, updated_at, data_source)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        newId,
                        newName,
                        row.command_type || 'software',
                        row.category || '',
                        newSourceId,
                        newRootSourceId,
                        contentStr,
                        simpleTreeStr,
                        contentSize,
                        now,
                        now,
                        'copy',
                    ],
                    (err2) => {
                        if (err2) return reject(new Error(err2.message));
                        resolve({ id: newId, sourceId: newSourceId, rootSourceId: newRootSourceId });
                    }
                );
            }
        );
    });
}