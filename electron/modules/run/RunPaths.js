// electron/modules/run/RunPaths.js
export function safeSegment(value, fallback = 'item') {
    const text = String(value ?? '')
        .trim()
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
    return text || fallback;
}

export function padIndex(value, width = 4) {
    return String(Math.max(0, Number(value) || 0)).padStart(width, '0');
}

export function sampleDirName(index) {
    return padIndex(index + 1);
}

export function taskDirName(seq, nodeId) {
    return `${padIndex(seq + 1)}__${safeSegment(nodeId, 'task')}`;
}

export function joinRemote(...parts) {
    return parts
        .filter((part) => part != null && String(part) !== '')
        .map((part) => String(part).replace(/^\/+|\/+$/g, ''))
        .filter(Boolean)
        .join('/');
}

export function remoteSampleRoot(runRoot, index) {
    return joinRemote(runRoot, 'samples', sampleDirName(index));
}

export function remoteTaskRoot(runRoot, index, seq, nodeId) {
    return joinRemote(remoteSampleRoot(runRoot, index), 'tasks', taskDirName(seq, nodeId));
}
