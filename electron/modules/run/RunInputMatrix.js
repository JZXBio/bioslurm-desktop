// electron/modules/run/RunInputMatrix.js
function splitCells(line, meta) {
    const delimiter = meta?.delimiter || 'auto';
    const custom = meta?.customDelimiter || '';
    let cells;
    if (delimiter === 'tab') cells = line.split('\t');
    else if (delimiter === 'comma') cells = line.split(',');
    else if (delimiter === 'space') cells = line.trim().split(/\s+/);
    else if (delimiter === 'custom' && custom) cells = line.split(custom);
    else if (line.includes('\t')) cells = line.split('\t');
    else if (line.includes(',')) cells = line.split(',');
    else cells = line.trim().split(/\s+/);
    if (meta?.skipFirstColumn) cells = cells.slice(1);
    if (meta?.collapseDelimiter !== false) cells = cells.filter((cell) => String(cell).trim() !== '');
    return cells.map((cell) => String(cell).trim());
}

export function matrixRows(meta = {}) {
    let lines = String(meta.matrix || '').replace(/\r/g, '').split('\n').filter((line) => line.trim() !== '');
    if (meta.ignoreComments !== false) lines = lines.filter((line) => !line.trim().startsWith('#'));
    if (meta.skipHeader) lines = lines.slice(1);
    const column = Math.max(1, Number(meta.column) || 1) - 1;
    return lines.map((line) => splitCells(line, meta)).map((cells) => cells[column]).filter(Boolean);
}

export function buildSampleInputs(config = {}) {
    const inputs = config.inputs || {};
    const meta = config.input_meta || {};
    const matrixFields = Object.entries(meta).filter(([, value]) => value?.mode === 'multi_matrix');
    const multiFileFields = Object.entries(meta).filter(([, value]) => value?.mode === 'multi_files');
    if (matrixFields.length === 0 && multiFileFields.length === 0) {
        return [{ sampleKey: 'sample_1', values: { ...inputs }, matrixIndex: 0 }];
    }
    const counts = [
        ...matrixFields.map(([, value]) => matrixRows(value).length),
        ...multiFileFields.map(([, value]) => (Array.isArray(value.files) ? value.files.length : 0)),
    ];
    const total = Math.max(...counts, 0);
    if (total === 0) return [];
    if (new Set(counts.filter((count) => count > 1)).size > 1) {
        throw new Error('多个多文件/矩阵输入的样本数量不一致');
    }
    return Array.from({ length: total }, (_, index) => {
        const values = { ...inputs };
        for (const [key, value] of matrixFields) {
            const rows = matrixRows(value);
            values[key] = rows[index] ?? rows[0] ?? '';
        }
        for (const [key, value] of multiFileFields) {
            const files = Array.isArray(value.files) ? value.files : [];
            values[key] = files[index] ?? files[0] ?? '';
        }
        return { sampleKey: `sample_${index + 1}`, values, matrixIndex: index };
    });
}
