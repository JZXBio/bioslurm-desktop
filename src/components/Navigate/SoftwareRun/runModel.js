import i18n from '../../../i18n';
import { getCurrentConnectId, onUserChange } from '../../../services/userService';

export const STATUS_META = {
    pending: { get label() { return i18n.t('softwareRunStatus.pending'); }, cls: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]' },
    preparing: { get label() { return i18n.t('softwareRunStatus.preparing'); }, cls: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]' },
    running: { get label() { return i18n.t('softwareRunStatus.running'); }, cls: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]' },
    retrying: { get label() { return i18n.t('softwareRunStatus.retrying'); }, cls: 'bg-[#fff7e8] text-[#a66a12] border-[#f1d7ab]' },
    pausing: { get label() { return i18n.t('softwareRunStatus.pausing'); }, cls: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]' },
    paused: { get label() { return i18n.t('softwareRunStatus.paused'); }, cls: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]' },
    resuming: { get label() { return i18n.t('softwareRunStatus.resuming'); }, cls: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]' },
    canceling: { get label() { return i18n.t('softwareRunStatus.canceling'); }, cls: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]' },
    unknown: { get label() { return i18n.t('softwareRunStatus.unknown'); }, cls: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]' },
    completed: { get label() { return i18n.t('softwareRunStatus.completed'); }, cls: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' },
    terminated: { get label() { return i18n.t('softwareRunStatus.terminated'); }, cls: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]' },
    canceled: { get label() { return i18n.t('softwareRunStatus.canceled'); }, cls: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]' },
    failed: { get label() { return i18n.t('softwareRunStatus.failed'); }, cls: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]' },
};

export const RUN_TABS = [
    { value: 'all', get label() { return i18n.t('softwareRunStatus.tabAll'); } },
    { value: 'pending', get label() { return i18n.t('softwareRunStatus.tabPending'); } },
    { value: 'running', get label() { return i18n.t('softwareRunStatus.tabRunning'); } },
    { value: 'completed', get label() { return i18n.t('softwareRunStatus.tabCompleted'); } },
    { value: 'hidden', get label() { return i18n.t('softwareRunStatus.tabHidden'); } },
];

export const RUN_STEPS = [
    { value: 1, get label() { return i18n.t('softwareRunStatus.stepBase'); } },
    { value: 2, get label() { return i18n.t('softwareRunStatus.stepFlow'); } },
    { value: 3, get label() { return i18n.t('softwareRunStatus.stepInputs'); } },
    { value: 4, get label() { return i18n.t('softwareRunStatus.stepMode'); } },
    { value: 5, get label() { return i18n.t('softwareRunStatus.stepNote'); } },
];

let runDirReady = '';
let runDirInitPromise = null;
let runDirKey = '';

function currentRunDirKey() {
    return String(getCurrentConnectId() || '');
}

onUserChange(() => {
    runDirReady = '';
    runDirInitPromise = null;
    runDirKey = '';
});

export async function ensureRunDirOnce() {    const key = currentRunDirKey();
    if (runDirReady && runDirKey === key) return runDirReady;
    if (runDirInitPromise && runDirKey === key) {
        return runDirInitPromise;
    }
    runDirKey = key;
    runDirReady = '';
    if (!runDirInitPromise || runDirKey !== key) {
        runDirInitPromise = (async () => {
            try {
                const res = await window.electronAPI.sshExec('mkdir -p "$HOME/.bioslurm/run" && printf %s "$HOME"');
                const home = String(res?.stdout || '').trim();
                if (home && runDirKey === key) runDirReady = home;
                return home;
            } catch {
                return '';
            } finally {
                if (!runDirReady && runDirKey === key) runDirInitPromise = null;
            }
        })();
    }
    return runDirInitPromise;
}

export function rebaseRunHomePath(value, home) {
    const text = String(value || '');
    const base = String(home || '').replace(/\/+$/, '');
    if (!text || !base) return text;
    const marker = '/.bioslurm/run';
    const markerIndex = text.indexOf(marker);
    if (markerIndex <= 0) return text;
    if (text.startsWith(`${base}${marker}`)) return text;
    const rest = text.slice(markerIndex + marker.length);
    if (rest !== '' && !rest.startsWith('/')) return text;
    return `${base}${marker}${rest}`;
}

export function makeDefaultDraft() {
    const date = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
    const suffix = Math.random().toString(36).slice(2, 7);
    const base = `~/.bioslurm/run/${stamp}_${suffix}`;
    return {
        name: '',
        intermediate: base,
        flowId: '',
        flowName: '',
        runMode: 'direct',
        maxParallelSamples: 1,
        directCpusPerSample: 0,
        globalCpuBudget: 0,
        slurmPartition: '',
        slurmCpusPerSample: 8,
        slurmMemory: '',
        slurmTime: '',
        slurmExtra: '',
        note: '',
        nodeResourceOverrides: {},
    };
}

export function splitRunPath(value) {
    const text = String(value || '');
    const index = text.lastIndexOf('/');
    if (index < 0) return ['', text];
    return [text.slice(0, index) || '/', text.slice(index + 1)];
}

export function normalizeInputMode(mode) {
    if (mode === 'single_text' || mode === 'multi_files' || mode === 'multi_matrix' || mode === 'ignore') return mode;
    if (mode === 'multi') return 'multi_matrix';
    return 'single_file';
}

export function matrixParseError(parsed) {
    if (!parsed || parsed.columns <= 0 || parsed.consistent) return '';
    const counts = parsed.columnCounts.slice(0, 10).join(' / ');
    const suffix = parsed.columnCounts.length > 10 ? ' ...' : '';
    return i18n.t('softwareRunStatus.columnsMismatch', { counts, suffix });
}

export function shellSingleQuote(value) {
    return `'${String(value || '').replace(/'/g, `'\\''`)}'`;
}

export function parseMatrix(text, options = {}) {
    const { skipHeader = false, skipFirstColumn = false, ignoreComments = true, delimiter = 'auto', customDelimiter = '', collapseDelimiter = true } = options;
    let lines = String(text || '').replace(/\r/g, '').split('\n').filter((line) => line.trim() !== '');
    if (ignoreComments) lines = lines.filter((line) => !line.trim().startsWith('#'));
    if (skipHeader) lines = lines.slice(1);
    if (lines.length === 0) return { rows: 0, columns: 0, consistent: true, columnCounts: [] };
    const columnCounts = [];
    for (const line of lines) {
        let cells;
        if (delimiter === 'tab') cells = line.split('\t');
        else if (delimiter === 'comma') cells = line.split(',');
        else if (delimiter === 'space') cells = collapseDelimiter ? line.trim().split(/\s+/) : line.trim().split(' ');
        else if (delimiter === 'custom' && customDelimiter) cells = line.split(customDelimiter);
        else if (line.includes('\t')) cells = line.split('\t');
        else if (line.includes(',')) cells = line.split(',');
        else cells = collapseDelimiter ? line.trim().split(/\s+/) : line.trim().split(' ');
        if (skipFirstColumn) cells = cells.slice(1);
        if (collapseDelimiter) cells = cells.filter((cell) => String(cell).trim() !== '');
        columnCounts.push(cells.length);
    }
    const columns = columnCounts[0] || 0;
    return {
        rows: lines.length,
        columns,
        consistent: columnCounts.every((count) => count === columns),
        columnCounts,
    };
}

export function matrixColumnNames(meta = {}) {
    if (!meta?.skipHeader || !meta?.matrix) return [];
    const delimiter = meta.delimiter || 'auto';
    const customDelimiter = meta.customDelimiter || '';
    const lines = String(meta.matrix).replace(/\r/g, '').split('\n')
        .filter((line) => line.trim() !== '')
        .filter((line) => !(meta.ignoreComments !== false && line.trim().startsWith('#')));
    if (lines.length === 0) return [];
    const first = lines[0];
    let cells;
    if (delimiter === 'tab') cells = first.split('\t');
    else if (delimiter === 'comma') cells = first.split(',');
    else if (delimiter === 'space') cells = meta.collapseDelimiter !== false ? first.trim().split(/\s+/) : first.trim().split(' ');
    else if (delimiter === 'custom' && customDelimiter) cells = first.split(customDelimiter);
    else if (first.includes('\t')) cells = first.split('\t');
    else if (first.includes(',')) cells = first.split(',');
    else cells = meta.collapseDelimiter !== false ? first.trim().split(/\s+/) : first.trim().split(' ');
    if (meta.skipFirstColumn) cells = cells.slice(1);
    if (meta.collapseDelimiter !== false) cells = cells.filter((cell) => String(cell).trim() !== '');
    return cells.map((cell) => String(cell).trim().replace(/^["']|["']$/g, ''));
}

export function matrixColumnValues(meta = {}) {
    if (!meta?.matrix || !meta?.columns) return [];
    const delimiter = meta.delimiter || 'auto';
    const customDelimiter = meta.customDelimiter || '';
    let lines = String(meta.matrix).replace(/\r/g, '').split('\n').filter((line) => line.trim() !== '');
    if (meta.ignoreComments !== false) lines = lines.filter((line) => !line.trim().startsWith('#'));
    if (meta.skipHeader) lines = lines.slice(1);
    const column = Math.max(1, Number(meta.column) || 1) - 1;
    return lines.map((line) => {
        let cells;
        if (delimiter === 'tab') cells = line.split('\t');
        else if (delimiter === 'comma') cells = line.split(',');
        else if (delimiter === 'space') cells = meta.collapseDelimiter !== false ? line.trim().split(/\s+/) : line.trim().split(' ');
        else if (delimiter === 'custom' && customDelimiter) cells = line.split(customDelimiter);
        else if (line.includes('\t')) cells = line.split('\t');
        else if (line.includes(',')) cells = line.split(',');
        else cells = meta.collapseDelimiter !== false ? line.trim().split(/\s+/) : line.trim().split(' ');
        if (meta.skipFirstColumn) cells = cells.slice(1);
        if (meta.collapseDelimiter !== false) cells = cells.filter((cell) => String(cell).trim() !== '');
        return String(cells[column] ?? '').trim();
    }).filter(Boolean);
}

export function joinRunPath(dir, base) {
    const normalized = String(dir || '').replace(/\/+$/, '');
    return `${normalized || '/'}/${base}`;
}

function activationRank(option) {
    const type = String(option?.activation_type || 'local');
    if (type === 'local') return 0;
    if (type === 'conda') {
        return String(option?.activation_config?.env || '') === 'base' ? 1 : 2;
    }
    if (type === 'module') return 3;
    if (type === 'apptainer' || type === 'image') return 4;
    if (type === 'docker') return 5;
    if (type === 'direct') return 6;
    return 7;
}

export function compareSoftwareOptions(a, b) {
    const rankDiff = activationRank(a) - activationRank(b);
    if (rankDiff !== 0) return rankDiff;
    if (a.activation_type === 'conda' && b.activation_type === 'conda') {
        return String(a.activation_config?.env || '').localeCompare(String(b.activation_config?.env || ''));
    }
    return String(a.name || '').localeCompare(String(b.name || ''));
}

export function placeholderDisplayText(info = {}) {
    const mode = info?.mode || 'free';
    let choices = Array.isArray(info?.choices) ? info.choices : [];
    const label = (value) => (value === '__EMPTY__' ? i18n.t('softwareRunStatus.emptyValue') : value === '__UNSELECTED__' ? i18n.t('softwareRunStatus.unselected') : value);
    if (mode === 'auto_match') {
        const rank = (value) => (value === '__EMPTY__' ? 2 : value === '__UNSELECTED__' ? 3 : 1);
        choices = [...choices].sort((a, b) => {
            const diff = rank(a) - rank(b);
            if (diff !== 0) return diff;
            return String(a).toLowerCase().localeCompare(String(b).toLowerCase());
        });
    }
    if (mode === 'free') return info?.display || '';
    if (mode === 'auto_match') return choices.length ? `[ ${choices.map(label).join(' / ')} ]` : `[ ${i18n.t('softwareRunStatus.unselected')} ]`;
    return `{ ${choices.length ? choices.map(label).join(' / ') : i18n.t('softwareRunStatus.unselected')} }`;
}

export function collectFlowInputFields(content) {
    const out = [];
    if (!content || typeof content !== 'object') return out;
    const inputList = Array.isArray(content.inputList) ? content.inputList : [];
    inputList.forEach((item, index) => {
        const name = String(item?.name || '').trim();
        out.push({
            key: `input:${item?.slotId || index}:${index}`,
            name,
            hint: item?.type === 'var' ? '' : String(item?.value?.text || ''),
            shape: item?.shape === 'dir' ? 'dir' : (item?.shape === 'scalar' ? 'scalar' : 'path'),
            parentHierarchy: '',
            kind: 'input',
        });
    });
    return out;
}

export function collectPreSelectPlaceholders(content, out = [], parents = [], parentIds = []) {
    if (!content || typeof content !== 'object') return out;
    const placeholders = Array.isArray(content.placeholders) ? content.placeholders : [];
    placeholders.forEach((placeholder, index) => {
        if (placeholder?.mode !== 'pre_select') return;
        const name = String(placeholder?.name || '').trim();
        if (!name) return;
        out.push({
            key: `pre:${parents.join('/')}:${placeholder.id || name}:${index}`,
            name,
            display: String(placeholder?.display || name),
            hierarchy: parents.join(' / '),
            parentIds: [...parentIds],
            choices: Array.isArray(placeholder?.choices) ? placeholder.choices : [],
            defaultValue: String(placeholder?.value || ''),
        });
    });
    if (Array.isArray(content.nodes)) {
        content.nodes.forEach((node) => {
            const nodeName = String(node?.snapshot?.name || node?.source?.name || node?.name || '').trim();
            collectPreSelectPlaceholders(
                node?.snapshot,
                out,
                nodeName ? [...parents, nodeName] : parents,
                node?.id ? [...parentIds, node.id] : parentIds
            );
        });
    }
    if (Array.isArray(content.children)) {
        content.children.forEach((child) => {
            const snapshot = child?.snapshot || child;
            const nodeName = String(snapshot?.name || child?.name || '').trim();
            collectPreSelectPlaceholders(
                snapshot,
                out,
                nodeName ? [...parents, nodeName] : parents,
                child?.id ? [...parentIds, child.id] : parentIds
            );
        });
    }
    return out;
}

export function isFlowRecord(record) {
    return record?.command_type === 'flow'
        || record?.kind === 'flow'
        || Array.isArray(record?.content_json?.nodes);
}

export function collectFlowCommandEntries(content, out = [], parents = [], nodeId = '') {
    if (!content || typeof content !== 'object') return out;
    const currentNodeId = String(nodeId || content.id || '');
    if (Array.isArray(content.tags)) {
        content.tags.forEach((tag) => {
            const name = String(tag?.text || '').trim();
            if (tag?.type === 'executor' && name) {
                out.push({
                    nodeId: currentNodeId,
                    name,
                    hierarchy: [...parents, name].join(' / '),
                    parentHierarchy: parents.join(' / '),
                });
            }
        });
    }
    if (Array.isArray(content.nodes)) {
        content.nodes.forEach((node) => {
            const nodeName = String(node?.snapshot?.name || node?.source?.name || node?.name || '').trim();
            collectFlowCommandEntries(node?.snapshot, out, nodeName ? [...parents, nodeName] : parents, node?.id || node?.snapshot?.id || '');
        });
    }
    if (Array.isArray(content.children)) {
        content.children.forEach((child) => {
            const snapshot = child?.snapshot || child;
            const nodeName = String(snapshot?.name || child?.name || '').trim();
            collectFlowCommandEntries(snapshot, out, nodeName ? [...parents, nodeName] : parents, child?.id || snapshot?.id || '');
        });
    }
    return out;
}

export function absolutizePath(path, homeDir) {
    const value = String(path || '');
    if (!homeDir) return value;
    if (value === '~') return homeDir;
    if (value.startsWith('~/')) return `${homeDir}${value.slice(1)}`;
    if (!value.startsWith('/')) return `${homeDir}/${value.replace(/^\.\//, '')}`;
    return value;
}

export function shellQuotePath(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

export function getUserId() {
    try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
}

export function formatTime(value) {
    if (!value) return '-';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('zh-CN', { hour12: false });
}
