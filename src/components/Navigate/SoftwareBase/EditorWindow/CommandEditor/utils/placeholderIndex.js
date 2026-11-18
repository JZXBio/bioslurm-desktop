// src/components/Navigate/SoftwareBase/EditorWindow/CommandEditor/utils/placeholderIndex.js
// ============================================================
// 占位符运行时索引（单一数据源）
//   - 打开/保存/结构变化时构建一次；
//   - 之后“某处是什么占位符”“某个占位符被谁引用”都查表，不再全量扫描；
//   - 改名/切类型时只改索引里对应条目 + 受影响 owner 的文本与 ranges。
// ============================================================

const PH_TOKEN_RE = /\[([A-Za-z]+_\d+)\]/g;

// 收集“可能包含占位符引用”的文本单元（owner）
export function collectOwners(content) {
    const out = [];
    if (!content || typeof content !== 'object') return out;

    if (typeof content.raw_command === 'string') {
        out.push({ path: ['raw_command'], text: content.raw_command, ranges: [] });
    }

    (Array.isArray(content.tags) ? content.tags : []).forEach((t, i) => {
        const isPhHolder = t && (t.type === 'param_var' || t.type === 'arg_group');
        const dv = t && t.defaultValue;
        if (isPhHolder && dv && typeof dv.text === 'string') {
            out.push({ path: ['tags', i, 'defaultValue'], text: dv.text, ranges: Array.isArray(dv.ranges) ? dv.ranges : [] });
        }
    });

    // flow：节点快照里也可能引用全局占位符
    (Array.isArray(content.nodes) ? content.nodes : []).forEach((n, i) => {
        const snap = n && n.snapshot;
        if (!snap || typeof snap !== 'object') return;
        const base = ['nodes', i, 'snapshot'];
        if (typeof snap.raw_command === 'string') {
            out.push({ path: [...base, 'raw_command'], text: snap.raw_command, ranges: [] });
        }
        (Array.isArray(snap.tags) ? snap.tags : []).forEach((t, j) => {
            const dv = t && t.defaultValue;
            if (dv && typeof dv.text === 'string') {
                out.push({
                    path: [...base, 'tags', j, 'defaultValue'],
                    text: dv.text,
                    ranges: Array.isArray(dv.ranges) ? dv.ranges : [],
                });
            }
        });
        ['inputList', 'outputList'].forEach((key) => {
            (Array.isArray(snap[key]) ? snap[key] : []).forEach((item, k) => {
                const v = item && item.value;
                if (v && typeof v.text === 'string') {
                    out.push({
                        path: [...base, key, k, 'value'],
                        text: v.text,
                        ranges: Array.isArray(v.ranges) ? v.ranges : [],
                    });
                }
            });
        });
    });

    ['inputList', 'outputList'].forEach((key) => {
        (Array.isArray(content[key]) ? content[key] : []).forEach((item, i) => {
            const v = item && item.value;
            if (v && typeof v.text === 'string') {
                out.push({ path: [key, i, 'value'], text: v.text, ranges: Array.isArray(v.ranges) ? v.ranges : [] });
            }
        });
    });

    return out;
}

// 计算某个 owner 里出现的占位符区间（优先用已存的 ranges，没有就扫文本）
function rangesOf(owner) {
    const map = new Map();
    if (owner.ranges && owner.ranges.length > 0) {
        for (const r of owner.ranges) {
            if (!r || typeof r.name !== 'string') continue;
            if (!map.has(r.name)) map.set(r.name, []);
            map.get(r.name).push({ start: r.start, end: r.end });
        }
        return map;
    }
    let m;
    PH_TOKEN_RE.lastIndex = 0;
    while ((m = PH_TOKEN_RE.exec(owner.text)) !== null) {
        const name = m[1];
        if (!map.has(name)) map.set(name, []);
        map.get(name).push({ start: m.index, end: m.index + m[0].length });
    }
    return map;
}

/**
 * 构建索引
 * @returns {{ byName: Map<string, object>, byOwner: Map<string, string[]>, owners: Array }}
 */
export function buildIndex(content) {
    const owners = collectOwners(content);
    const byName = new Map();
    const byOwner = new Map();

    // 先登记所有已声明的占位符（没被引用的也要在表里）
    (Array.isArray(content?.placeholders) ? content.placeholders : []).forEach((p) => {
        if (!p || typeof p.name !== 'string' || !p.name) return;
        byName.set(p.name, {
            name: p.name,
            mode: p.mode || 'free',
            choices: Array.isArray(p.choices) ? p.choices : [],
            color: p.color,
            owners: new Map(),
        });
    });

    for (const owner of owners) {
        const ownerKey = owner.path.join('.');
        const rangesByName = rangesOf(owner);
        const names = [];
        rangesByName.forEach((ranges, name) => {
            names.push(name);
            let entry = byName.get(name);
            if (!entry) {
                entry = { name, mode: 'free', choices: [], color: null, owners: new Map() };
                byName.set(name, entry);
            }
            entry.owners.set(ownerKey, ranges);
        });
        byOwner.set(ownerKey, names);
    }

    return { byName, byOwner, owners };
}

// 查：某个占位符被哪些 owner 引用
export function ownersOf(index, name) {
    const entry = index?.byName?.get(name);
    return entry ? [...entry.owners.entries()].map(([ownerKey, ranges]) => ({ ownerKey, ranges })) : [];
}

// 查：某个 owner 里有哪些占位符
export function placeholdersOf(index, ownerKey) {
    return index?.byOwner?.get(ownerKey) || [];
}

function getByPath(target, path) {
    let cur = target;
    for (const key of path) {
        if (cur == null) return undefined;
        cur = cur[key];
    }
    return cur;
}

// 不可变写入：按路径替换（结构共享）
function setByPath(target, path, value) {
    if (path.length === 0) return value;
    const [key, ...rest] = path;
    if (Array.isArray(target)) {
        const arr = target.slice();
        arr[key] = setByPath(target[key], rest, value);
        return arr;
    }
    return { ...target, [key]: setByPath(target[key], rest, value) };
}

/**
 * 改名：只改引用了它的 owner（文本 + ranges），其余分支保持原引用
 * @returns {{ content: object, changedOwners: string[] }}
 */
export function renamePlaceholder(content, oldName, newName) {
    if (!oldName || !newName || oldName === newName) {
        return { content, changedOwners: [] };
    }
    const index = buildIndex(content);
    const entry = index.byName.get(oldName);
    if (!entry || entry.owners.size === 0) {
        return { content, changedOwners: [] };
    }

    const fromTok = '[' + oldName + ']';
    const toTok = '[' + newName + ']';
    const ownerByKey = new Map(index.owners.map((o) => [o.path.join('.'), o]));

    let next = content;
    const changedOwners = [];

    entry.owners.forEach((_ranges, ownerKey) => {
        const owner = ownerByKey.get(ownerKey);
        if (!owner) return;
        if (owner.text.indexOf(fromTok) === -1) return;

        const text = owner.text.split(fromTok).join(toTok);
        // 保留原有 ranges 结构，只改名字
        const ranges = (owner.ranges || []).map((r) => (
            r && r.name === oldName ? { ...r, name: newName } : r
        ));
        // 字符串型 owner（如 raw_command）保持字符串；对象型写回 { text, ranges }
        const original = getByPath(content, owner.path);
        const value = typeof original === 'string'
            ? text
            : (owner.ranges && owner.ranges.length > 0 ? { text, ranges } : { text, ranges: owner.ranges || [] });
        next = setByPath(next, owner.path, value);
        changedOwners.push(ownerKey);
    });

    // 占位符对象里的 occurrence ranges 也要跟着改名
    const renameRanges = (list) => (Array.isArray(list) ? list.map((p) => {
        if (!p || !Array.isArray(p.ranges) || p.ranges.length === 0) return p;
        let changed = false;
        const ranges = p.ranges.map((r) => {
            if (!r || r.name !== oldName) return r;
            changed = true;
            return { ...r, name: newName };
        });
        return changed ? { ...p, ranges } : p;
    }) : list);

    const patchNodes = (nodes) => (Array.isArray(nodes) ? nodes.map((n) => {
        const snapshot = n && n.snapshot;
        if (!snapshot || typeof snapshot !== 'object') return n;
        const placeholders = renameRanges(snapshot.placeholders);
        const children = patchNodes(snapshot.nodes);
        if (placeholders === snapshot.placeholders && children === snapshot.nodes) return n;
        return { ...n, snapshot: { ...snapshot, placeholders, nodes: children } };
    }) : nodes);

    next = {
        ...next,
        placeholders: renameRanges(next.placeholders),
        nodes: patchNodes(next.nodes),
    };

    return { content: next, changedOwners };
}

/**
 * 切换类型：更新占位符条目的 mode/choices，必要时改名
 * @returns {{ content: object, changedOwners: string[] }}
 */
export function updatePlaceholderMode(content, name, nextMode, nextChoices, nextName) {
    if (!name) return { content, changedOwners: [] };
    const finalName = nextName || name;

    let next = {
        ...content,
        placeholders: (content.placeholders || []).map((p) => (
            p && p.name === name
                ? {
                    ...p,
                    name: finalName,
                    mode: nextMode,
                    choices: Array.isArray(nextChoices) ? nextChoices : (p.choices || []),
                }
                : p
        )),
    };

    let changedOwners = [];
    if (finalName !== name) {
        const res = renamePlaceholder(next, name, finalName);
        next = res.content;
        changedOwners = res.changedOwners;
    }
    return { content: next, changedOwners };
}
