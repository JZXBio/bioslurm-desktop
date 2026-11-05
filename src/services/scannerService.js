// src/services/scannerService.js

export async function scanSource(source, config) {
    return await window.electronAPI.scannerScan({ source, config });
}

export async function scanAll(allConfig) {
    return await window.electronAPI.scannerScanAll(allConfig);
}

export async function getPathConfig(source) {
    return await window.electronAPI.scannerGetPathConfig(source);
}

export async function addPath(source, path) {
    return await window.electronAPI.scannerAddPath({ source, path });
}

export async function removePath(source, path) {
    return await window.electronAPI.scannerRemovePath({ source, path });
}

export async function checkPath(path) {
    return await window.electronAPI.scannerCheckPath({ path });
}