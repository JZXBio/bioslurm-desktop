// electron/modules/scanner/common/pathConfig.js

function mergePathConfig(config = {}) {
    const defaults = Array.isArray(config.defaults) ? config.defaults : [];
    const extra = Array.isArray(config.extra) ? config.extra : [];
    const seen = new Set();
    const result = [];
    for (const p of [...defaults, ...extra]) {
        if (!p) continue;
        const key = p.trim();
        if (!key || seen.has(key)) continue;
        seen.add(key);
        result.push(key);
    }
    return result;
}

function defaultConfig(defaults = []) {
    return { defaults, extra: [] };
}

export { mergePathConfig, defaultConfig };