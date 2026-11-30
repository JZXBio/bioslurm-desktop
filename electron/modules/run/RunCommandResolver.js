// electron/modules/run/RunCommandResolver.js
function normalizeResources(value = {}) {
    const number = (raw, fallback, min) => {
        const n = Number(raw);
        return Number.isFinite(n) ? Math.max(min, Math.round(n)) : fallback;
    };
    return {
        cpu: number(value.cpu, 1, 1),
        memoryGb: number(value.memoryGb, 0, 0),
        gpu: number(value.gpu, 0, 0),
    };
}

function inputKey(item, index) {
    return `input:${item?.slotId || index}:${index}`;
}

function placeholderMap(snapshot, config) {
    const values = {};
    for (const placeholder of [...(config?.flowPlaceholders || []), ...(snapshot?.placeholders || [])]) {
        if (!placeholder?.name) continue;
        if (placeholder.value !== undefined && placeholder.value !== '') {
            values[placeholder.name] = String(placeholder.value);
        } else if (Array.isArray(placeholder.choices) && placeholder.choices.length > 0) {
            const first = String(placeholder.choices[0]);
            if (first === '__EMPTY__') values[placeholder.name] = '';
            else if (first !== '__UNSELECTED__') values[placeholder.name] = first;
        }
    }
    const pre = config?.pre_selection_values || {};
    for (const [name, value] of Object.entries(pre)) {
        if (value !== undefined && value !== '') values[name] = String(value);
    }
    const inputList = [...(config?.flowInputList || []), ...(Array.isArray(snapshot?.inputList) ? snapshot.inputList : [])];
    inputList.forEach((item, index) => {
        const value = config?.sampleInputs?.[inputKey(item, index)];
        if (value === undefined || value === '') return;
        const text = String(item?.value?.text || '');
        for (const match of text.matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
            values[match[1]] = String(value);
        }
    });
    return values;
}

export function resolveCommand(snapshot, config, sampleInputs = {}, resources = {}) {
    const raw = String(snapshot?.raw_command || '');
    if (!raw) return { command: '', unresolved: [] };
    const values = placeholderMap(snapshot, { ...config, sampleInputs });
    const resourceValues = normalizeResources(resources);
    const ranges = [];
    for (const placeholder of snapshot?.placeholders || []) {
        if (!placeholder?.name || !Array.isArray(placeholder.ranges)) continue;
        for (const range of placeholder.ranges) {
            const token = `[${placeholder.name}]`;
            if (raw.slice(range.start, range.end) !== token) continue;
            ranges.push({ ...range, name: placeholder.name, token });
        }
    }
    ranges.sort((a, b) => a.start - b.start);
    let command = '';
    let cursor = 0;
    const unresolved = [];
    for (const range of ranges) {
        if (range.start < cursor) continue;
        command += raw.slice(cursor, range.start);
        const value = values[range.name];
        if (value == null) {
            command += range.token;
            unresolved.push(range.name);
        } else {
            command += value;
        }
        cursor = range.end;
    }
    command += raw.slice(cursor);
    command = command.replace(
        /\[([A-Za-z0-9_]+)\]/g,
        (full, name) => (values[name] === undefined ? full : String(values[name]))
    );
    command = command
        .replace(/\{\{CPU\}\}/g, String(resourceValues.cpu))
        .replace(/\{\{RAM\}\}/g, String(resourceValues.memoryGb))
        .replace(/\{\{GPU\}\}/g, String(resourceValues.gpu));
    for (const match of command.matchAll(/\[([A-Za-z0-9_]+)\]/g)) {
        if (!unresolved.includes(match[1])) unresolved.push(match[1]);
    }
    return { command, unresolved: [...new Set(unresolved)] };
}

export function resolveSnapshotCommands(snapshot, config = {}) {
    const resources = config.resources || snapshot?.resources || {};
    return resolveCommand(snapshot, config, config.sampleInputs || {}, resources);
}
