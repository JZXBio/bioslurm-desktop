// electron/modules/scanner/common/resultMerger.js

function makeResult({ available = true, items = [], errors = [] } = {}) {
    return { available, items, errors };
}

function dedupeBy(items, keyFn) {
    const seen = new Set();
    const result = [];
    for (const item of items) {
        const key = keyFn(item);
        if (key === undefined || key === null || key === '') {
            result.push(item);
            continue;
        }
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(item);
    }
    return result;
}

async function safeScan(fn, errorLabel, errors) {
    try {
        return await fn();
    } catch (e) {
        errors.push({ label: errorLabel, message: e?.message || String(e) });
        return null;
    }
}

export { makeResult, dedupeBy, safeScan };