// Delimiter detection and parsing for the file viewer's table mode.
export const MAX_TABLE_ROWS = 5000;
const SAMPLE_LIMIT = 80;

export const DELIMITER_LABELS = {
    tab: 'Tab',
    pipe: '|',
    comma: 'CSV (,)',
    semicolon: ';',
    spaces: '2+ spaces',
    whitespace: 'whitespace',
};

function splitCsvLine(line) {
    const cells = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (line[i + 1] === '"') {
                    current += '"';
                    i += 1;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ',') {
            cells.push(current);
            current = '';
        } else {
            current += ch;
        }
    }
    cells.push(current);
    return cells;
}

function splitByDelimiter(line, id) {
    if (id === 'tab') return line.split('\t').map((cell) => cell.trim());
    if (id === 'comma') return splitCsvLine(line).map((cell) => cell.trim());
    if (id === 'semicolon') return line.split(';').map((cell) => cell.trim());
    if (id === 'pipe') {
        let value = line.trim();
        if (value.startsWith('|')) value = value.slice(1);
        if (value.endsWith('|')) value = value.slice(0, -1);
        return value.split('|').map((cell) => cell.trim());
    }
    if (id === 'spaces') {
        const value = line.trim();
        return value ? value.split(/\s{2,}/).map((cell) => cell.trim()) : [''];
    }
    const value = line.trim();
    return value ? value.split(/\s+/).map((cell) => cell.trim()) : [''];
}

function evaluateCandidate(lines, id) {
    const rows = lines.map((line) => splitByDelimiter(line, id));
    const counts = rows.map((row) => row.length);
    // Use the most common multi-cell width so leading single-cell preamble
    // lines (e.g. MACS header comments) do not hide the real table shape.
    const multiFreq = new Map();
    counts.forEach((count) => {
        if (count > 1) multiFreq.set(count, (multiFreq.get(count) || 0) + 1);
    });
    let mode = 0;
    let modeCount = 0;
    for (const [count, occurrences] of multiFreq) {
        if (occurrences > modeCount || (occurrences === modeCount && count > mode)) {
            mode = count;
            modeCount = occurrences;
        }
    }
    // Ignore leading short preamble rows when judging consistency.
    let relevant = counts;
    if (mode >= 2) {
        let start = 0;
        while (start < counts.length && counts[start] < mode) start += 1;
        if (start < counts.length) relevant = counts.slice(start);
    }
    const matching = relevant.filter((count) => count === mode).length;
    const multi = relevant.filter((count) => count > 1).length;
    const consistency = relevant.length ? matching / relevant.length : 0;
    const valid = mode >= 2
        && multi >= Math.max(1, Math.ceil(relevant.length * 0.5))
        && consistency >= 0.6;
    return { id, rows, mode, consistency, valid };
}

export function detectDelimitedTable(text, startLineNo = 1, forcedDelimiter = 'auto') {
    const rawLines = String(text ?? '').split('\n');
    const nonEmpty = [];
    rawLines.forEach((line, index) => {
        const cleaned = line.replace(/\r$/, '');
        if (cleaned.trim() !== '') {
            nonEmpty.push({ line: cleaned, lineNo: startLineNo + index });
        }
    });
    if (nonEmpty.length === 0) {
        return {
            rows: [], columns: 0, delimiter: null, delimiterLabel: '',
            truncated: false, preambleRows: 0, totalRows: 0,
        };
    }

    const sample = nonEmpty.slice(0, SAMPLE_LIMIT).map((item) => item.line);
    let chosen = null;
    const forced = forcedDelimiter && forcedDelimiter !== 'auto' ? forcedDelimiter : null;
    if (forced === 'single') {
        chosen = null;
    } else if (forced) {
        const result = evaluateCandidate(sample, forced);
        chosen = { id: forced, mode: result.mode || 0 };
    } else {
        for (const id of ['tab', 'pipe', 'comma', 'semicolon', 'spaces', 'whitespace']) {
            const result = evaluateCandidate(sample, id);
            if (result.valid) {
                chosen = result;
                break;
            }
        }
    }

    // Skip a leading non-tabular preamble (for example MACS comment lines
    // before the real "chr start end ..." header). It stays visible in text mode.
    let preambleRows = 0;
    let tableInput = nonEmpty;
    if (chosen && chosen.mode >= 2) {
        let start = 0;
        while (start < nonEmpty.length) {
            const cells = splitByDelimiter(nonEmpty[start].line, chosen.id);
            if (cells.length >= chosen.mode) break;
            const isCommentLike = nonEmpty[start].line.trim().startsWith('#');
            // Only skip obvious single-cell titles / comment lines. Do not
            // discard a real (possibly ragged) multi-column header row.
            if (cells.length !== 1 && !isCommentLike) break;
            start += 1;
        }
        if (start > 0 && start < nonEmpty.length) {
            preambleRows = start;
            tableInput = nonEmpty.slice(start);
        }
    }

    const truncated = tableInput.length > MAX_TABLE_ROWS;
    const source = truncated ? tableInput.slice(0, MAX_TABLE_ROWS) : tableInput;
    let rows = source.map((item) => ({
        lineNo: item.lineNo,
        cells: chosen
            ? splitByDelimiter(item.line, chosen.id)
            : [item.line.replace(/\s+$/, '')],
    }));
    const columns = rows.reduce((max, row) => Math.max(max, row.cells.length), 0) || 1;
    rows = rows.map((row) => ({
        ...row,
        cells: Array.from({ length: columns }, (_, index) => row.cells[index] ?? ''),
    }));

    return {
        rows,
        columns,
        delimiter: chosen?.id || null,
        delimiterLabel: chosen ? DELIMITER_LABELS[chosen.id] : '',
        truncated,
        preambleRows,
        totalRows: tableInput.length,
    };
}

function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Case-insensitive substring matches inside table cells, in display order
// (top-to-bottom, left-to-right). Row/column indexes refer to detectDelimitedTable().rows.
export function findTableSearchMatches(table, query, limit = 5000) {
    const q = String(query ?? '');
    if (!q || !table || !Array.isArray(table.rows) || table.rows.length === 0) return [];
    const regex = new RegExp(escapeRegExp(q), 'gi');
    const matches = [];
    for (let rowIndex = 0; rowIndex < table.rows.length; rowIndex += 1) {
        const row = table.rows[rowIndex];
        for (let colIndex = 0; colIndex < row.cells.length; colIndex += 1) {
            const cell = row.cells[colIndex];
            if (!cell) continue;
            regex.lastIndex = 0;
            let match;
            while ((match = regex.exec(cell)) !== null) {
                if (match[0].length === 0) {
                    regex.lastIndex += 1;
                    continue;
                }
                matches.push({
                    rowIndex,
                    colIndex,
                    start: match.index,
                    end: match.index + match[0].length,
                    index: matches.length,
                });
                if (matches.length >= limit) return matches;
                if (match.index === regex.lastIndex) regex.lastIndex += 1;
            }
        }
    }
    return matches;
}
