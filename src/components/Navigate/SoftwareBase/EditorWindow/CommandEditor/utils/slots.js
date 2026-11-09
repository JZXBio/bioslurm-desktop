// 稳定槽位 ID：显示编号可以变，连线映射不能跟着数组下标漂移。
let seq = 0;

export function makeSlotId(prefix = 'slot') {
    seq += 1;
    return `${prefix}_${Date.now().toString(36)}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function ensureSlotId(item, prefix = 'slot') {
    if (!item || typeof item !== 'object') return item;
    if (item.slotId) return item;
    return { ...item, slotId: makeSlotId(prefix) };
}

export function mappingSlotIndex(m, side, list) {
    if (!m) return -1;
    const id = side === 'from' ? m.fromSlotId : m.toSlotId;
    if (id) {
        return (list || []).findIndex((x) => x && x.slotId === id);
    }
    const raw = side === 'from' ? m.from : m.to;
    return Number.isInteger(raw) ? raw : -1;
}

export function outputSlotsOf(node, flowInputList = []) {
    if (!node) return [];
    if (node.node_type === 'input') return flowInputList || [];
    return Array.isArray(node.snapshot?.outputList) ? node.snapshot.outputList : [];
}

export function inputSlotsOf(node, flowOutputList = []) {
    if (!node) return [];
    if (node.node_type === 'output') return flowOutputList || [];
    return Array.isArray(node.snapshot?.inputList) ? node.snapshot.inputList : [];
}
