// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/utils/edgeKey.js
// 连线元数据的键：对两端 id 做 URL 编码后用 | 连接，
// 即使 id 里含有 ::、| 或不可见字符也不会解析错位。
export function makeEdgeKey(fromId, toId) {
    return `${encodeURIComponent(String(fromId))}|${encodeURIComponent(String(toId))}`;
}

export function edgeKeyFrom(key) {
    const s = String(key ?? '');
    const i = s.indexOf('|');
    if (i < 0) return '';
    try {
        return decodeURIComponent(s.slice(0, i));
    } catch (_) {
        return '';
    }
}

export function edgeKeyTo(key) {
    const s = String(key ?? '');
    const i = s.indexOf('|');
    if (i < 0) return '';
    try {
        return decodeURIComponent(s.slice(i + 1));
    } catch (_) {
        return '';
    }
}
