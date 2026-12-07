import i18n from '../../../../i18n';
const DEFAULT_REGISTER_HELP_ARGS = ['-h', '--help'];
const REGISTER_MARKER = '# BioSlurm Software Register';
const REGISTER_JSON_FORMAT = 'bioslurm-software-register';

export function dedupeEnginePaths(paths) {
    const byLabel = new Map();
    for (const path of paths || []) {
        const label = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path;
        const existing = byLabel.get(label);
        // 同一显示名优先保留绝对路径，避免命令名与真实路径重复
        if (!existing || (!existing.includes('/') && path.includes('/'))) {
            byLabel.set(label, path);
        }
    }
    return Array.from(byLabel.values());
}

export function enginePathLabel(path) {
    return String(path || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || String(path || '');
}

function normalizeRegisterHelpArgs(value) {
    let list = [];
    if (Array.isArray(value)) list = value;
    else if (typeof value === 'string') {
        const text = value.trim();
        if (text.startsWith('[')) {
            try {
                const parsed = JSON.parse(text);
                if (Array.isArray(parsed)) list = parsed;
            } catch (_) {
                list = text.split(/[|,;\n]/);
            }
        } else {
            list = text.split(/[|,;\n]/);
        }
    }
    return Array.from(new Set(list.map((item) => String(item || '').trim()).filter(Boolean)));
}

function splitRegisterLine(line) {
    const delimiter = line.includes('\t') ? '\t' : (line.includes('|') ? '|' : (line.includes(',') ? ',' : ''));
    if (!delimiter) return [line];
    const cells = [];
    let current = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
        const char = line[i];
        if (char === '"') {
            if (quoted && line[i + 1] === '"') {
                current += '"';
                i += 1;
            } else {
                quoted = !quoted;
            }
        } else if (char === delimiter && !quoted) {
            cells.push(current);
            current = '';
        } else {
            current += char;
        }
    }
    cells.push(current);
    return cells.map((cell) => cell.trim());
}

function registerRowFromCells(cells = []) {
    const name = String(cells[0] || '').trim();
    const versionMethod = String(cells[1] || '').trim() || '--version';
    const helpRaw = cells.length > 2 ? cells.slice(2).join('|') : '';
    const helpArgs = normalizeRegisterHelpArgs(helpRaw);
    return {
        command_name: name,
        version_method: versionMethod,
        help_args: helpArgs.length ? helpArgs : [...DEFAULT_REGISTER_HELP_ARGS],
    };
}

function validateRegisterRow(row) {
    const name = String(row.command_name || '').trim();
    if (!name) return { ...row, error: i18n.t('softwareInterfaceActions.missingCommandName') };
    if (!/^[^\s/\\]+$/.test(name)) return { ...row, error: i18n.t('softwareInterfaceActions.invalidCommandName') };
    return { ...row, command_name: name, error: '' };
}

export function parseSoftwareRegisterText(text) {
    const source = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!source) return [];
    if (source.startsWith('[') || source.startsWith('{')) {
        const parsed = JSON.parse(source);
        if (Array.isArray(parsed) || parsed?.format !== REGISTER_JSON_FORMAT) {
            throw new Error(i18n.t('softwareInterfaceActions.missingRegisterFormat', { format: REGISTER_JSON_FORMAT }));
        }
        const list = Array.isArray(parsed.records) ? parsed.records : [];
        return list.map((item) => validateRegisterRow({
            command_name: String(item?.command_name ?? item?.name ?? item?.command ?? '').trim(),
            version_method: typeof item?.version_method === 'object'
                ? JSON.stringify(item.version_method)
                : String(item?.version_method ?? item?.version ?? '--version').trim() || '--version',
            help_args: normalizeRegisterHelpArgs(item?.help_args ?? item?.help_commands ?? item?.help ?? DEFAULT_REGISTER_HELP_ARGS),
        }));
    }

    const rawLines = source.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const marker = rawLines.shift() || '';
    if (!/^#\s*BioSlurm\s+Software\s+Register$/i.test(marker)) {
        throw new Error(i18n.t('softwareInterfaceActions.missingRegisterMarker', { marker: REGISTER_MARKER }));
    }
    const lines = rawLines.filter((line) => !line.startsWith('#'));
    if (lines.length === 0) return [];
    const firstCells = splitRegisterLine(lines[0]);
    const hasHeader = /^(command_name|name|command|软件名|主命令|命令名)$/i.test(firstCells[0]);
    const body = hasHeader ? lines.slice(1) : lines;
    const rows = [];
    const seen = new Map();
    for (const line of body) {
        const cells = splitRegisterLine(line);
        const row = validateRegisterRow(registerRowFromCells(cells));
        if (!row.command_name) continue;
        if (seen.has(row.command_name)) {
            const index = rows.findIndex((item) => item.command_name === row.command_name);
            if (index >= 0) rows[index] = row;
        } else {
            seen.set(row.command_name, true);
            rows.push(row);
        }
    }
    return rows;
}
