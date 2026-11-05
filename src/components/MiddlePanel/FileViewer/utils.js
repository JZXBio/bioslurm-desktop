// src/components/MiddlePanel/FileViewer/utils.js

export const viewerCache = new Map();

export function getCache(fullPath, mode = 'full') {
    return viewerCache.get(`${fullPath}::${mode}`) || null;
}

export function setCache(fullPath, mode, entry) {
    const key = `${fullPath}::${mode}`;
    const old = viewerCache.get(key);
    if (old && old.blobUrl && old.blobUrl !== entry.blobUrl) {
        try { URL.revokeObjectURL(old.blobUrl); } catch (_) {}
    }
    viewerCache.set(key, entry);
}

export function clearCache(fullPath) {
    for (const key of Array.from(viewerCache.keys())) {
        if (key.startsWith(fullPath + '::')) {
            const old = viewerCache.get(key);
            if (old && old.blobUrl) {
                try { URL.revokeObjectURL(old.blobUrl); } catch (_) {}
            }
            viewerCache.delete(key);
        }
    }
}

export function getViewerKind(fileName) {
    const name = String(fileName || '');
    const i = name.lastIndexOf('.');
    const ext = i < 0 ? '' : name.slice(i + 1).toLowerCase();

    if (i < 0) return 'text';
    if (i === 0) return 'text';

    if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg', 'ico'].includes(ext)) {
        return 'image';
    }
    if (ext === 'pdf') return 'pdf';

    const textExts = [
        'txt', 'log', 'md', 'markdown', 'json', 'xml', 'yaml', 'yml',
        'ini', 'conf', 'cfg', 'env', 'csv', 'tsv',
        'sh', 'bash', 'zsh', 'fish', 'bat', 'cmd', 'ps1',
        'js', 'ts', 'jsx', 'tsx', 'py', 'java', 'c', 'cpp', 'h', 'hpp',
        'go', 'rs', 'php', 'rb', 'swift', 'kt', 'sql',
        'html', 'htm', 'css', 'scss', 'sass', 'less',
    ];
    if (textExts.includes(ext)) return 'text';
    return 'text';
}

export function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatSpeed(bytesPerSec) {
    if (!bytesPerSec || bytesPerSec <= 0) return '—';
    if (bytesPerSec < 1024) return `${bytesPerSec} B/s`;
    if (bytesPerSec < 1024 * 1024) return `${(bytesPerSec / 1024).toFixed(1)} KB/s`;
    return `${(bytesPerSec / 1024 / 1024).toFixed(2)} MB/s`;
}