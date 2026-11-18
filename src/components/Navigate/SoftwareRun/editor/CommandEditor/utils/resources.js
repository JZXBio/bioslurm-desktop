export const DEFAULT_RESOURCES = Object.freeze({
    cpu: 1,
    memoryGb: 0,
    gpu: 0,
});

export const RESOURCE_FIELDS = [
    { key: 'cpu', label: 'CPU', token: 'CPU', min: 1, step: 1, suffix: '', insertable: true },
    { key: 'memoryGb', label: 'RAM', token: 'RAM', min: 0, step: 1, suffix: 'GB', insertable: false, optional: true },
    { key: 'gpu', label: 'GPU', token: 'GPU', min: 0, step: 1, suffix: '', insertable: false, type: 'toggle' },
];

export const RESOURCE_TOKEN_LABELS = Object.freeze({
    CPU: '<CPU>',
    RAM: '<RAM>',
    GPU: '<GPU>',
});

export function normalizeResources(value) {
    const src = value && typeof value === 'object' ? value : {};
    const number = (raw, fallback, min) => {
        const n = Number(raw);
        if (!Number.isFinite(n)) return fallback;
        return Math.max(min, Math.round(n));
    };
    return {
        cpu: number(src.cpu, DEFAULT_RESOURCES.cpu, 1),
        memoryGb: number(src.memoryGb, DEFAULT_RESOURCES.memoryGb, 0),
        gpu: number(src.gpu, DEFAULT_RESOURCES.gpu, 0),
    };
}

export function resourceToken(name) {
    return `{{${name}}}`;
}
