// src/components/Navigate/SoftwareInterface/SoftwareInterfaceWorkspace.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { createPortal } from 'react-dom';
import useServerUserSoftwareStore from '../../../store/serverUserSoftwareStore';
import { formatRelativeTime, formatCompactDateTime, formatDateTime } from '../SoftwareBase/utils/time';
import { formatContentSize } from '../SoftwareBase/utils/size';
import { RenameIcon, DeleteIcon } from '../../icons/ContextMenu';
import PathManagerBar from '../../MiddlePanel/SoftwareManager/common/PathManagerBar';

function dedupeEnginePaths(paths) {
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

function enginePathLabel(path) {
    return String(path || '').replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || String(path || '');
}

const DEFAULT_REGISTER_HELP_ARGS = ['-h', '--help'];
const REGISTER_MARKER = '# BioSlurm Software Register';
const REGISTER_JSON_FORMAT = 'bioslurm-software-register';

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
    if (!name) return { ...row, error: '缺少主命令名' };
    if (!/^[^\s/\\]+$/.test(name)) return { ...row, error: '主命令不能包含空格、斜杠或反斜杠' };
    return { ...row, command_name: name, error: '' };
}

function parseSoftwareRegisterText(text) {
    const source = String(text || '').replace(/^\uFEFF/, '').trim();
    if (!source) return [];
    if (source.startsWith('[') || source.startsWith('{')) {
        const parsed = JSON.parse(source);
        if (Array.isArray(parsed) || parsed?.format !== REGISTER_JSON_FORMAT) {
            throw new Error(`JSON 缺少登记库标识，需要 "${REGISTER_JSON_FORMAT}"`);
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
        throw new Error(`缺少登记库标识，首行必须是 "${REGISTER_MARKER}"`);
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

const ACTIVATION_OPTIONS = [    ['local', '无（默认）'],
    ['conda', 'Conda 环境'],
    ['module', 'Environment Module'],
    ['apptainer', 'Apptainer / Singularity'],
    ['docker', 'Docker 镜像'],
    ['direct', '手动进入环境'],
];

const EMPTY_SOFT = {
    id: '', user_uuid: '', name: '', address: '', note: '',
    activation_type: 'local', activation_config: {},
    version: '', version_source: 'manual', check_mode: 'manual',
    check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};

function normalizeLegacyActivation(record) {
    if (!record || (record.activation_type !== 'python' && record.activation_type !== 'r')) return record;
    const ac = record.activation_config || {};
    const fallbackPath = record.activation_type === 'python'
        ? (ac.python || '')
        : (ac.rscript || '');
    return {
        ...record,
        activation_type: 'local',
        address: record.address || fallbackPath,
    };
}
let apptainerProbeCache = null;
let pythonProbeCache = null;
let rProbeCache = null;

const ACTIVATION_LABELS = Object.fromEntries(ACTIVATION_OPTIONS);

function activationDetail(record) {
    const ac = record.activation_config || {};
    switch (record.activation_type) {
        case 'conda': return ac.env ? `Conda · ${ac.env}` : 'Conda 环境';
        case 'python': return ac.python ? `Python · ${String(ac.python).split('/').filter(Boolean).pop()}` : 'Python 环境';
        case 'r': return ac.rscript ? `R · ${String(ac.rscript).split('/').filter(Boolean).pop()}` : 'R 环境';
        case 'module': return ac.module ? `Module · ${ac.module}` : 'Environment Module';
        case 'docker': return ac.image ? `Docker · ${ac.image}` : 'Docker 镜像';
        case 'apptainer': return ac.image ? `SIF · ${String(ac.image).split('/').filter(Boolean).pop()}` : 'Apptainer 镜像';
        case 'direct': return ac.env_command ? '手动进入环境' : '直接运行';
        default: return ACTIVATION_LABELS[record.activation_type] || '本地';
    }
}

function activationSubDetail(record) {
    const ac = record.activation_config || {};
    switch (record.activation_type) {
        case 'conda': return String(ac.env || '').trim();
        case 'module': return String(ac.module || '').trim();
        case 'docker': return String(ac.image || '').trim();
        case 'apptainer': return String(ac.image || '').split('/').filter(Boolean).pop() || '';
        default: return '';
    }
}

function checkBadge(record) {
    if (record.check_status === 'ok') return { label: '检测通过', cls: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]' };
    if (record.check_status === 'missing') return { label: '检测失败', cls: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]' };
    return { label: '未检测', cls: 'bg-[#f2f2f2] text-[#888] border-[#e0e0e0]' };
}

function getHelpCommands(record) {
    const direct = Array.isArray(record?.help_commands) ? record.help_commands.filter(Boolean) : [];
    if (direct.length) return direct;
    const cc = record?.check_config || {};
    const list = Array.isArray(cc.help_commands) ? cc.help_commands.filter(Boolean) : [];
    if (list.length) return list;
    const single = String(cc.help_command || '').trim();
    return single ? [single] : [];
}

function collectFlowMainCommands(content, out = new Set()) {
    if (!content || typeof content !== 'object') return out;
    if (Array.isArray(content.tags)) {
        content.tags.forEach((tag) => {
            if (tag?.type === 'executor' && String(tag.text || '').trim()) {
                out.add(String(tag.text).trim());
            }
        });
    }
    if (Array.isArray(content.nodes)) {
        content.nodes.forEach((node) => collectFlowMainCommands(node?.snapshot, out));
    }
    if (Array.isArray(content.children)) {
        content.children.forEach((child) => collectFlowMainCommands(child?.snapshot || child, out));
    }
    return out;
}

const ANSI_RE = new RegExp('\\x1B\\[[0-?]*[ -/]*[@-~]', 'g');

function stripAnsi(text) {
    return String(text || '').replace(ANSI_RE, '');
}

function detectHelpHeadings(lines) {
    const known = /^(usage|options?|commands?|arguments?|flags?|parameters?|examples?|description|synopsis|notes?|environment|files?)\b/i;
    const candidates = [];
    (lines || []).forEach((line, index) => {
        const raw = line.trim();
        if (!raw || raw.length > 160) return;
        if (/^[-]/.test(raw)) return;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        const decorated = /^[*#=]{2,}\s+/.test(raw);
        const label = raw.replace(/^[*#=]+\s*/, '').replace(/[:：]\s*$/, '').trim();
        if (!label) return;
        const isCaps = /^[A-Z][A-Z0-9 _/&()+-]{2,}$/.test(label) && (label.includes(' ') || label.length >= 6);
        const isColonTitle = label.length >= 6 && /^[A-Z][A-Za-z0-9 _/&()+-]{2,}:\s*$/.test(raw);
        const isKnown = known.test(label) && /^[A-Z]/.test(label);
        const titleCase = /^[A-Z][A-Za-z0-9 _/&()+-]{2,59}$/.test(label)
            && !/[.,;]$/.test(label)
            && label.split(/\s+/).length <= 5;
        if (isKnown || isCaps || decorated || isColonTitle || titleCase) {
            const isUsageHeading = /^usage\b/i.test(label);
            const isSectionHeading = isKnown || isCaps || decorated || isColonTitle;
            candidates.push({
                text: label,
                index,
                indent,
                decorated,
                kind: isUsageHeading ? 'usage' : (isSectionHeading ? 'section' : 'text'),
            });
        }
    });
    const minIndent = candidates.length ? Math.min(...candidates.map((item) => item.indent)) : 0;
    // 主要参数的缩进层级：比它还深的文字通常是参数说明，不再放进导航
    const parameterIndent = (lines || []).reduce((min, line) => {
        const raw = line.trim();
        if (!raw || !/^-{1,2}\S/.test(raw)) return min;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        return Math.min(min, indent);
    }, Number.POSITIVE_INFINITY);
    const navigableCandidates = Number.isFinite(parameterIndent)
        ? candidates.filter((item) => item.indent <= parameterIndent)
        : candidates;
    // 独立成段、无标点结束的基线下句子也可能是分组标题
    const knownIndexes = new Set(candidates.map((item) => item.index));
    (lines || []).forEach((line, index) => {
        if (knownIndexes.has(index)) return;
        const raw = line.trim();
        if (!raw || raw.length < 8 || raw.length > 80) return;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        if (indent !== minIndent) return;
        if (Number.isFinite(parameterIndent) && indent > parameterIndent) return;
        if (/^[-*#=]/.test(raw) || /[.,;:]$/.test(raw)) return;
        const prevBlank = index === 0 || !String(lines[index - 1] || '').trim();
        const nextBlank = index === lines.length - 1 || !String(lines[index + 1] || '').trim();
        if (!prevBlank || !nextBlank) return;
        navigableCandidates.push({ text: raw, index, indent, decorated: false, implicit: true, kind: 'text' });
    });
    const countByIndent = new Map();
    const numbered = navigableCandidates.filter((item) => /^\d+[.、)]\s+/.test(item.text));
    const numberedValues = Array.from(new Set(numbered.map((item) => Number(item.text.match(/^(\d+)/)?.[1])))).sort((a, b) => a - b);
    const numberingComplete = numberedValues.length === 0
        || numberedValues.every((value, index) => value === index + 1);
    const finalCandidates = numberingComplete
        ? navigableCandidates
        : navigableCandidates.filter((item) => !/^\d+[.、)]\s+/.test(item.text));
    finalCandidates.forEach((item) => {
        countByIndent.set(item.indent, (countByIndent.get(item.indent) || 0) + 1);
    });
    const indents = Array.from(countByIndent.keys()).sort((a, b) => a - b);
    const includeIndents = new Set();
    const primaryIndents = new Set();
    let total = 0;
    let primaryTotal = 0;
    for (const indent of indents) {
        if (total >= 30) break;
        const count = countByIndent.get(indent) || 0;
        includeIndents.add(indent);
        total += count;
        if (primaryTotal <= 10) {
            primaryIndents.add(indent);
            primaryTotal += count;
        }
    }
    const minIncludedIndent = indents.find((indent) => includeIndents.has(indent)) || 0;
    const seen = new Set();
    return finalCandidates
        .filter((item) => includeIndents.has(item.indent))
        .filter((item) => {
            const key = `${item.text}::${item.index}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .map((item) => ({
            text: item.text,
            index: item.index,
            primary: primaryIndents.has(item.indent),
            level: Math.min(3, Math.max(0, Math.floor((item.indent - minIncludedIndent) / 2))),
        }));
}

/*
function parseHelpSections(output) {
    const lines = stripAnsi(output).replace(/\r\n/g, '\n').split('\n');
    const sections = [];
    let current = { title: '帮助', entries: [], lines: [] };
    const headerRe = /^\s*([A-Za-z][A-Za-z0-9 _/-]{1,30}):?\s*$/;
    const knownHeader = /^(usage|options?|commands?|arguments?|flags?|parameters?|examples?|description|synopsis|notes?|environment|files?)\b/i;
    const optionRe = /^\s*((?:-\S+(?:[ =]\S+)?)(?:,\s*-\S+(?:[ =]\S+)?)*)\s{2,}(.+)$/;

    const parseEntry = (line) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        // Tab 优先：第一列作为标签，其余列合并为描述
        if (line.includes('\t')) {
            const parts = line.split('\t').map((s) => s.trim());
            const label = parts.shift() || '';
            const desc = parts.filter(Boolean).join(' ');
            if (label && desc) return { label, desc, raw: line };
        }
        const option = line.match(optionRe);
        if (option) return { label: option[1].trim(), desc: option[2].trim(), raw: line };
        // 至少两个空格视为列分隔，允许帮助文本中的缩进
        const col = line.match(/^(\s*)(\S.*?)\s{2,}(.+)$/);
        if (col) {
            const label = col[2].trim();
            const desc = col[3].trim();
            if (label && desc && !/^[.,;:)]/.test(desc)) return { label, desc, raw: line };
        }
        return null;
    };

    for (const rawLine of lines) {
        const line = rawLine.replace(/\s+$/, '');
        const trimmed = line.trim();
        if (!trimmed) {
            if (current.entries.length || current.lines.some((l) => l.trim())) current.lines.push('');
            continue;
        }
        const header = trimmed.match(headerRe);
        if (header && knownHeader.test(trimmed) && !/^-/.test(trimmed)) {
            if (current.entries.length || current.lines.some((l) => l.trim())) sections.push(current);
            current = { title: header[1], entries: [], lines: [] };
            continue;
        }
        const entry = parseEntry(line);
        if (entry) {
            current.entries.push(entry);
        } else if (current.entries.length && /^\s+/.test(line)) {
            const last = current.entries[current.entries.length - 1];
            last.desc = `${last.desc} ${trimmed}`.trim();
            last.raw = `${last.raw}\n${line}`;
        } else {
            current.lines.push(line);
        }
    }
    if (current.entries.length || current.lines.some((l) => l.trim())) sections.push(current);
    return sections;
}
*/

const SOFTWARE_LIST_COLUMNS = [
    { key: 'name', label: '命令', width: 150, minWidth: 90 },
    { key: 'env', label: '运行环境', width: 110, minWidth: 80 },
    { key: 'env_detail', label: '具体环境', width: 130, minWidth: 90 },
    { key: 'version', label: '版本', width: 118, minWidth: 90 },
    { key: 'target', label: '路径', width: 260, minWidth: 120 },
    { key: 'check', label: '检测', width: 84, minWidth: 70 },
    { key: 'time', label: '检测时间', width: 150, minWidth: 120 },
    { key: 'note', label: '备注', width: 150, minWidth: 80 },
];

const EMPTY_DETECT = {    id: '', name: '', description: '', activation_type: 'local',
    activation_config: {}, check_method: 'command', check_config: {}, check_timeout_ms: 8000,
};

// 修改前面的步骤后，后面的内容必须重新填写
function clearAfterStep(draft, step) {
    const next = { ...draft };
    if (step <= 1) {
        next.address = '';
        next.note = '';
        next.version = '';
    } else if (step === 2) {
        next.address = '';
        next.note = '';
        next.version = '';
    }
    return next;
}

export default function SoftwareInterfaceWorkspace({ connected = false }) {
    const userUuid = (() => {
        try { return localStorage.getItem('bioslurm_user_uuid') || ''; } catch { return ''; }
    })();
    const [tab, setTab] = useState('all');
    const [viewMode, setViewMode] = useState('card');
    const [listColWidths, setListColWidths] = useState(() => (
        Object.fromEntries(SOFTWARE_LIST_COLUMNS.map((col) => [col.key, col.width]))
    ));
    const listResizeRef = useRef(null);
    const softwareViewRef = useRef(null);
    const softwareSelectionRef = useRef([]);
    const softwareDragRef = useRef({ down: false, startX: 0, startY: 0, base: [], dragged: false });
    const [selectedSoftware, setSelectedSoftware] = useState([]);
    const [lastSelectedSoftware, setLastSelectedSoftware] = useState(null);
    const [softwareSelectionBox, setSoftwareSelectionBox] = useState(null);
    const [keyword, setKeyword] = useState('');
    const [software, setSoftware] = useState([]);
    const [windows, setWindows] = useState([]);
    const [history, setHistory] = useState([]);
    const [flowPickerOpen, setFlowPickerOpen] = useState(false);
    const [flowPickerMode, setFlowPickerMode] = useState('pending');
    const [deepFlow, setDeepFlow] = useState(null);
    const [deepCommands, setDeepCommands] = useState([]);
    const [deepCheckHelp, setDeepCheckHelp] = useState(false);
    const [helpOnlySelected, setHelpOnlySelected] = useState({});
    const [helpOnlyDetect, setHelpOnlyDetect] = useState({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
    const helpOnlyCancelRef = useRef(false);
    const helpOnlySessionRef = useRef(0);
    const [deepChecked, setDeepChecked] = useState({});
    const [deepSubSelected, setDeepSubSelected] = useState({});
    const [deepEnvPopup, setDeepEnvPopup] = useState(null);
    const [deepDetect, setDeepDetect] = useState({ loading: false, error: '', note: '', logs: [], progress: null });
    const deepCancelRef = useRef(false);
    const deepSessionRef = useRef(0);
    const engineSessionRef = useRef(0);
    const [registerOpen, setRegisterOpen] = useState(false);
    const [registerCloseConfirm, setRegisterCloseConfirm] = useState(false);
    const [registerSection, setRegisterSection] = useState('engine');
    const [registerTab, setRegisterTab] = useState('file');
    const [registerText, setRegisterText] = useState('');
    const [registerError, setRegisterError] = useState('');
    const [registerMessage, setRegisterMessage] = useState('');
    const [registerImporting, setRegisterImporting] = useState(false);
    const [engineDetect, setEngineDetect] = useState({ loading: false, error: '', engines: [], note: '' });
    const registerFileRef = useRef(null);
    const [flowLoading, setFlowLoading] = useState(false);
    const [flowRecords, setFlowRecords] = useState([]);
    const [flowSearchInput, setFlowSearchInput] = useState('');
    const [flowSearch, setFlowSearch] = useState('');
    const [flowTooltip, setFlowTooltip] = useState(null);
    const [pendingFlow, setPendingFlow] = useState(null);
    const [pendingCommandMenu, setPendingCommandMenu] = useState(null);
    const pendingCommandScrollRef = useRef(null);
    const pendingCommands = pendingFlow?.commands || [];
    const commandVirtualizer = useVirtualizer({
        count: pendingCommands.length,
        getScrollElement: () => pendingCommandScrollRef.current,
        estimateSize: () => 34,
        overscan: 8,
    });
    const [flowPickerWin, setFlowPickerWin] = useState({ x: 80, y: 60, w: 560, h: 480, maximized: false });
    const [flowCtxMenu, setFlowCtxMenu] = useState(null);
    const flowDraggingRef = useRef(false);
    const [sidebarSplitPct, setSidebarSplitPct] = useState(50);
    const sidebarSplitRef = useRef(null);
    const [listSort, setListSort] = useState({ key: 'name', direction: 'asc' });
    const [dockerImages, setDockerImages] = useState([]);
    const [dockerLoading, setDockerLoading] = useState(false);
    const [dockerPathStatus, setDockerPathStatus] = useState({});
    const [condaPathStatus, setCondaPathStatus] = useState({});
    const [apptainerPathStatus, setApptainerPathStatus] = useState({});
    const [dockerNewPath, setDockerNewPath] = useState('');
    const [activeKey, setActiveKey] = useState('');
    const [editorMinimized, setEditorMinimized] = useState(false);
    const [titleBarSlot, setTitleBarSlot] = useState(null);
    const [registerMinimized, setRegisterMinimized] = useState(false);
    const [editorMaximized, setEditorMaximized] = useState(false);
    const [editorShell, setEditorShell] = useState({ x: 120, y: 70, w: 640, h: 600 });
    const [editorAutoHeight, setEditorAutoHeight] = useState(true);
    const [editorNeedsScroll, setEditorNeedsScroll] = useState(false);
    const editorShellInitRef = useRef(false);
    const editorBodyContentRef = useRef(null);
    const [ctxMenu, setCtxMenu] = useState(null);
    const [pendingDelete, setPendingDelete] = useState(null);
    const [helpModal, setHelpModal] = useState(null);
    const [helpWin, setHelpWin] = useState({ x: 80, y: 40, w: 900, h: 620, maximized: false });
    const [helpRefreshing, setHelpRefreshing] = useState({});
    const rootRef = useRef(null);

    useEffect(() => {
        const root = rootRef.current;
        const host = root?.closest?.('[data-sb-window-root]');
        setTitleBarSlot(host?.querySelector?.('[data-sb-titlebar-slot]') || null);
    }, []);

    useEffect(() => {
        softwareSelectionRef.current = selectedSoftware;
    }, [selectedSoftware]);

    useEffect(() => {
        const container = softwareViewRef.current;
        if (!container) return undefined;
        const onMouseDown = (event) => {
            if (event.button !== 0) return;
            const itemEl = event.target.closest('[data-software-id]');
            const interactive = event.target.closest('button,input,a,select,textarea,[role="button"]');
            if (interactive && (!itemEl || interactive !== itemEl)) return;
            softwareDragRef.current = {
                down: true,
                startX: event.clientX,
                startY: event.clientY,
                base: [...softwareSelectionRef.current],
                dragged: false,
                startedOnItem: !!itemEl,
            };
            setSoftwareSelectionBox({ left: event.clientX, top: event.clientY, width: 0, height: 0 });
        };
        const getHoveredSoftwareId = (clientX, clientY) => {
            const el = document.elementFromPoint(clientX, clientY);
            const item = el?.closest?.('[data-software-id]');
            return item?.getAttribute('data-software-id') || null;
        };
        const onMouseMove = (event) => {
            const drag = softwareDragRef.current;
            if (!drag.down) return;
            const dx = Math.abs(event.clientX - drag.startX);
            const dy = Math.abs(event.clientY - drag.startY);
            if (!drag.dragged && dx < 4 && dy < 4) return;
            drag.dragged = true;
            const left = Math.min(drag.startX, event.clientX);
            const top = Math.min(drag.startY, event.clientY);
            const width = Math.abs(event.clientX - drag.startX);
            const height = Math.abs(event.clientY - drag.startY);
            setSoftwareSelectionBox({ left, top, width, height });
            const ids = [];
            container.querySelectorAll('[data-software-id]').forEach((el) => {
                const rect = el.getBoundingClientRect();
                if (rect.right >= left && rect.left <= left + width && rect.bottom >= top && rect.top <= top + height) {
                    const id = el.getAttribute('data-software-id');
                    if (id) ids.push(id);
                }
            });
            const ctrl = event.ctrlKey || event.metaKey;
            let next;
            if (ctrl) {
                next = [...drag.base];
                ids.forEach((id) => {
                    const index = next.indexOf(id);
                    if (index >= 0) next.splice(index, 1);
                    else next.push(id);
                });
            } else {
                next = ids;
            }
            setSelectedSoftware(next);
            drag.lastResult = next;
            const hoveredId = getHoveredSoftwareId(event.clientX, event.clientY);
            if (hoveredId && next.includes(hoveredId)) setLastSelectedSoftware(hoveredId);
        };
        const onMouseUp = (event) => {
            const drag = softwareDragRef.current;
            if (!drag.down) return;
            if (drag.dragged) {
                const hoveredId = getHoveredSoftwareId(event.clientX, event.clientY);
                const result = drag.lastResult || softwareSelectionRef.current;
                if (hoveredId && result.includes(hoveredId)) {
                    setLastSelectedSoftware(hoveredId);
                }
            }
            if (!drag.dragged && !drag.startedOnItem) {
                setSelectedSoftware([]);
                setLastSelectedSoftware(null);
            }
            softwareDragRef.current = { ...drag, down: false };
            setSoftwareSelectionBox(null);
        };
        container.addEventListener('mousedown', onMouseDown);
        window.addEventListener('mousemove', onMouseMove);
        window.addEventListener('mouseup', onMouseUp);
        return () => {
            container.removeEventListener('mousedown', onMouseDown);
            window.removeEventListener('mousemove', onMouseMove);
            window.removeEventListener('mouseup', onMouseUp);
        };
    }, [viewMode, connected]);
    const [helpTocActive, setHelpTocActive] = useState(null);
    const [helpFlashLine, setHelpFlashLine] = useState(null);
    const helpFlashTimer = useRef(null);
    const [helpMenu, setHelpMenu] = useState(null);
    const helpBodyRef = useRef(null);
    const helpLineRefs = useRef({});
    const helpLines = useMemo(
        () => (helpModal?.output ? stripAnsi(helpModal.output).replace(/\r\n/g, '\n').split('\n') : []),
        [helpModal?.output]
    );
    const helpHeadings = useMemo(() => detectHelpHeadings(helpLines), [helpLines]);

    useEffect(() => () => {
        if (helpFlashTimer.current) clearTimeout(helpFlashTimer.current);
    }, []);

    useEffect(() => {
        if (!pendingCommandMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-pending-command-menu]')) return;
            setPendingCommandMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [pendingCommandMenu]);

    useEffect(() => {
        if (!flowCtxMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-flow-ctx-menu]')) return;
            setFlowCtxMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [flowCtxMenu]);

    useEffect(() => {
        if (!helpMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-help-context-menu]')) return;
            setHelpMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        window.addEventListener('scroll', close, true);
        return () => {
            window.removeEventListener('mousedown', close, true);
            window.removeEventListener('scroll', close, true);
        };
    }, [helpMenu]);
    const [loading, setLoading] = useState(false);
    const condaConfig = useServerUserSoftwareStore((s) => s.pathConfig?.conda);
    const condaData = useServerUserSoftwareStore((s) => s.data?.conda);
    const dockerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.docker);
    const dockerData = useServerUserSoftwareStore((s) => s.data?.docker);
    const sifData = useServerUserSoftwareStore((s) => s.data?.sif);
    const apptainerConfig = useServerUserSoftwareStore((s) => s.pathConfig?.apptainer);
    const pythonConfig = useServerUserSoftwareStore((s) => s.pathConfig?.python);
    const pythonData = useServerUserSoftwareStore((s) => s.data?.python);
    const rConfig = useServerUserSoftwareStore((s) => s.pathConfig?.r);
    const rData = useServerUserSoftwareStore((s) => s.data?.r);
    const [pythonPathStatus, setPythonPathStatus] = useState({});
    const [rPathStatus, setRPathStatus] = useState({});
    const [modulePackages, setModulePackages] = useState([]);
    const [moduleLoading, setModuleLoading] = useState(false);
    const [modulePackageError, setModulePackageError] = useState('');
    const [moduleEngineStatus, setModuleEngineStatus] = useState({ checking: true });
    const loadPathConfig = useServerUserSoftwareStore((s) => s.loadPathConfig);
    const addPath = useServerUserSoftwareStore((s) => s.addPath);
    const removePath = useServerUserSoftwareStore((s) => s.removePath);
    const moduleConfig = useServerUserSoftwareStore((s) => s.pathConfig?.module);
    const scanConda = useServerUserSoftwareStore((s) => s.scan);
    const hasCondaWindow = windows.some((w) => w.draft?.activation_type === 'conda');
    const hasDockerWindow = windows.some((w) => w.draft?.activation_type === 'docker');
    const hasApptainerWindow = windows.some((w) => w.draft?.activation_type === 'apptainer');
    const hasPythonWindow = windows.some((w) => w.draft?.activation_type === 'python');
    const hasRWindow = windows.some((w) => w.draft?.activation_type === 'r');
    const hasModuleWindow = windows.some((w) => w.draft?.activation_type === 'module');
    const newCondaWindow = windows.some((w) => w.draft?.activation_type === 'conda' && !w.editing);
    const newApptainerWindow = windows.some((w) => w.draft?.activation_type === 'apptainer' && !w.editing);
    const newPythonWindow = windows.some((w) => w.draft?.activation_type === 'python' && !w.editing);
    const newRWindow = windows.some((w) => w.draft?.activation_type === 'r' && !w.editing);
    const newModuleWindow = windows.some((w) => w.draft?.activation_type === 'module' && !w.editing);
    const editingPythonWindow = windows.find((w) => w.draft?.activation_type === 'python' && w.editing);
    const editingRWindow = windows.find((w) => w.draft?.activation_type === 'r' && w.editing);
    const editingModuleWindow = windows.find((w) => w.draft?.activation_type === 'module' && w.editing);
    const moduleWindow = windows.find((w) => w.draft?.activation_type === 'module');
    const moduleUsePathsSaved = moduleWindow?.draft?.activation_config?.module_use_paths;
    const moduleUsePathLegacy = moduleWindow?.draft?.activation_config?.module_use;
    const moduleUsePaths = useMemo(() => {
        const saved = Array.isArray(moduleUsePathsSaved)
            ? moduleUsePathsSaved
            : (moduleUsePathLegacy ? [moduleUsePathLegacy] : []);
        return Array.from(new Set([
            ...saved,
            ...(moduleConfig?.extra || []),
        ].map((p) => String(p).trim()).filter(Boolean)));
    }, [moduleUsePathsSaved, moduleUsePathLegacy, moduleConfig]);
    const apptainerNeedsAutoCheck = newApptainerWindow;

    useEffect(() => {
        if (!hasModuleWindow) return;
        const extra = moduleConfig?.extra || [];
        if (extra.length === 0) return;
        setWindows((prev) => {
            let changed = false;
            const next = prev.map((w) => {
                if (w.draft?.activation_type !== 'module') return w;
                const ac = w.draft.activation_config || {};
                const saved = Array.isArray(ac.module_use_paths) ? ac.module_use_paths : [];
                const merged = Array.from(new Set([...saved, ...extra].map((p) => String(p).trim()).filter(Boolean)));
                if (merged.length === saved.length && merged.every((p, i) => p === saved[i])) return w;
                changed = true;
                return {
                    ...w,
                    draft: {
                        ...w.draft,
                        activation_config: {
                            ...ac,
                            module_use_paths: merged,
                            module_use: merged.join('\n'),
                        },
                    },
                };
            });
            return changed ? next : prev;
        });
    }, [hasModuleWindow, moduleConfig]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const s = connected
                ? await window.electronAPI.softwareInterfaceList(keyword, userUuid)
                : { success: true, records: [] };
            if (s?.success) setSoftware(s.records || []);
        } finally {
            setLoading(false);
        }
    }, [keyword, userUuid, connected]);

    useEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        load();
    }, [connected]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        loadPathConfig('conda');
    }, [loadPathConfig]);

    useEffect(() => {
        if (!hasCondaWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('conda');
            if (!cancelled && (newCondaWindow || (!condaData?.loading && !(condaData?.items || []).length))) await scanConda('conda');
        })();
        return () => { cancelled = true; };
    }, [hasCondaWindow, newCondaWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasPythonWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('python');
            if (!cancelled && newPythonWindow) await scanConda('python');
        })();
        return () => { cancelled = true; };
    }, [hasPythonWindow, newPythonWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasRWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('r');
            if (!cancelled && newRWindow) await scanConda('r');
        })();
        return () => { cancelled = true; };
    }, [hasRWindow, newRWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        loadPathConfig('module');
        return undefined;
    }, [hasModuleWindow, loadPathConfig]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        if (!newModuleWindow) return undefined;
        let cancelled = false;
        window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' })
            .then((res) => {
                if (!cancelled) setModuleEngineStatus({ checking: false, found: !!res?.found, message: res?.message || '' });
            })
            .catch((e) => {
                if (!cancelled) setModuleEngineStatus({ checking: false, found: false, message: e.message });
            });
        return () => { cancelled = true; };
    }, [hasModuleWindow, newModuleWindow]);

    useEffect(() => {
        if (!hasModuleWindow) return undefined;
        if (editingModuleWindow && !newModuleWindow) {
            setModuleEngineStatus({
                checking: false,
                found: editingModuleWindow.draft.check_status === 'ok',
                message: editingModuleWindow.draft.check_message || '',
            });
            setModuleLoading(false);
            setModulePackages([]);
            setModulePackageError('');
            return undefined;
        }
        if (moduleEngineStatus.checking) {
            setModuleLoading(true);
            setModulePackageError('');
            return undefined;
        }
        if (!moduleEngineStatus.found) {
            setModulePackages([]);
            setModuleLoading(false);
            setModulePackageError('未检测到 module 引擎');
            return undefined;
        }
        let cancelled = false;
        setModuleLoading(true);
        setModulePackageError('');
        const timer = setTimeout(() => {
            window.electronAPI.scannerGetEnvPackages({
                envPath: 'module',
                type: 'module',
                ...(moduleUsePaths.length ? { modulePaths: moduleUsePaths } : {}),
            })
                .then((res) => {
                    if (cancelled) return;
                    if (res?.success) setModulePackages(res.packages || []);
                    else setModulePackageError(res?.error || '获取模块列表失败');
                })
                .catch((e) => { if (!cancelled) setModulePackageError(e.message); })
                .finally(() => { if (!cancelled) setModuleLoading(false); });
        }, 300);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [hasModuleWindow, newModuleWindow, editingModuleWindow, moduleUsePaths, moduleEngineStatus.checking, moduleEngineStatus.found]);

    const condaPaths = useMemo(() => {
        const defaults = condaConfig?.defaults || [];
        const extra = condaConfig?.extra || [];
        const scanned = (condaData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        const remainingDefaults = defaults.filter((d) => {
            const rel = String(d).replace(/^~/, '');
            return !scanned.some((s) => s === d || (rel && s.endsWith(rel)));
        });
        return Array.from(new Set([...scanned, ...remainingDefaults, ...extra].filter(Boolean)));
    }, [condaConfig, condaData]);

    const visibleCondaPaths = condaPaths.filter((path) => {
        if ((condaConfig?.extra || []).includes(path)) return true;
        const st = condaPathStatus[path];
        return st?.checking || st?.found;
    });

    const apptainerPaths = Array.from(new Set([
        ...(apptainerConfig?.defaults?.length ? apptainerConfig.defaults : ['apptainer', 'singularity']),
        ...(apptainerConfig?.extra || []),
    ].filter(Boolean)));
    const visibleApptainerPaths = [];
    const seenApptainerLabels = new Set();
    for (const path of apptainerPaths) {
        const isExtra = (apptainerConfig?.extra || []).includes(path);
        const st = apptainerPathStatus[path];
        if (!isExtra && st && !st.checking && !st.found) continue;
        // apptainer 与 /usr/local/bin/apptainer 只保留一个
        const label = path.replace(/[\\/]+$/, '').split(/[\\/]/).filter(Boolean).pop() || path;
        if (seenApptainerLabels.has(label)) continue;
        seenApptainerLabels.add(label);
        visibleApptainerPaths.push(path);
    }

    const pythonPaths = Array.from(new Set([
        ...(pythonConfig?.extra || []),
        ...(pythonConfig?.defaults?.length ? pythonConfig.defaults : ['python3', 'python']),
        ...((pythonData?.items || []).filter((it) => it.item_type === 'root' && it.source_root).map((it) => it.source_root)),
    ].filter(Boolean)));
    const pythonExtra = (pythonConfig?.extra || []);
    const pythonPathKey = pythonPaths.join('|');
    const visiblePythonPaths = dedupeEnginePaths(pythonPaths);
    const visiblePythonDefaults = visiblePythonPaths.filter((p) => !pythonExtra.includes(p));
    useEffect(() => {
        if (!hasPythonWindow) return undefined;
        if (!newPythonWindow) {
            const path = editingPythonWindow?.draft?.activation_config?.python;
            if (path) {
                setPythonPathStatus({
                    [path]: {
                        checking: false,
                        found: editingPythonWindow.draft.check_status === 'ok',
                        message: editingPythonWindow.draft.check_message || '',
                        target: editingPythonWindow.draft.check_target || path,
                    },
                });
            }
            return undefined;
        }
        if (pythonProbeCache?.key === pythonPathKey) {
            setPythonPathStatus(pythonProbeCache.status);
            return undefined;
        }
        const pathsToCheck = pythonPaths.filter((path) => !pythonPathStatus[path]);
        if (pathsToCheck.length === 0) return undefined;
        const statusByLabel = new Map();
        Object.entries(pythonPathStatus).forEach(([path, status]) => {
            if (status && !status.checking) statusByLabel.set(enginePathLabel(path), status);
        });
        const inherited = {};
        const pendingPaths = [];
        pathsToCheck.forEach((path) => {
            const sameLabelStatus = statusByLabel.get(enginePathLabel(path));
            if (sameLabelStatus) inherited[path] = { ...sameLabelStatus, target: sameLabelStatus.target || path };
            else pendingPaths.push(path);
        });
        let cancelled = false;
        const checking = { ...pythonPathStatus, ...inherited };
        if (pendingPaths.length === 0) {
            setPythonPathStatus(checking);
            pythonProbeCache = { key: pythonPathKey, status: checking };
            return undefined;
        }
        pendingPaths.forEach((path) => { checking[path] = { checking: true }; });
        setPythonPathStatus(checking);
        Promise.all(pendingPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            setPythonPathStatus((prev) => {
                const status = { ...prev, ...Object.fromEntries(entries) };
                pythonProbeCache = { key: pythonPathKey, status };
                return status;
            });
        });
        return () => { cancelled = true; };
    }, [hasPythonWindow, newPythonWindow, editingPythonWindow, pythonPathKey]);

    const rPaths = Array.from(new Set([
        ...(rConfig?.extra || []),
        ...(rConfig?.defaults?.length ? rConfig.defaults : ['Rscript', 'R']),
        ...((rData?.items || []).filter((it) => it.item_type === 'root' && it.source_root).map((it) => it.source_root)),
    ].filter(Boolean)));
    const rExtra = (rConfig?.extra || []);
    const rPathKey = rPaths.join('|');
    const visibleRPaths = dedupeEnginePaths(rPaths);
    const visibleRDefaults = visibleRPaths.filter((p) => !rExtra.includes(p));
    useEffect(() => {
        if (!hasRWindow) return undefined;
        if (!newRWindow) {
            const path = editingRWindow?.draft?.activation_config?.rscript;
            if (path) {
                setRPathStatus({
                    [path]: {
                        checking: false,
                        found: editingRWindow.draft.check_status === 'ok',
                        message: editingRWindow.draft.check_message || '',
                        target: editingRWindow.draft.check_target || path,
                    },
                });
            }
            return undefined;
        }
        if (rProbeCache?.key === rPathKey) {
            setRPathStatus(rProbeCache.status);
            return undefined;
        }
        const pathsToCheck = rPaths.filter((path) => !rPathStatus[path]);
        if (pathsToCheck.length === 0) return undefined;
        const statusByLabel = new Map();
        Object.entries(rPathStatus).forEach(([path, status]) => {
            if (status && !status.checking) statusByLabel.set(enginePathLabel(path), status);
        });
        const inherited = {};
        const pendingPaths = [];
        pathsToCheck.forEach((path) => {
            const sameLabelStatus = statusByLabel.get(enginePathLabel(path));
            if (sameLabelStatus) inherited[path] = { ...sameLabelStatus, target: sameLabelStatus.target || path };
            else pendingPaths.push(path);
        });
        let cancelled = false;
        const checking = { ...rPathStatus, ...inherited };
        if (pendingPaths.length === 0) {
            setRPathStatus(checking);
            rProbeCache = { key: rPathKey, status: checking };
            return undefined;
        }
        pendingPaths.forEach((path) => { checking[path] = { checking: true }; });
        setRPathStatus(checking);
        Promise.all(pendingPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            setRPathStatus((prev) => {
                const status = { ...prev, ...Object.fromEntries(entries) };
                rProbeCache = { key: rPathKey, status };
                return status;
            });
        });
        return () => { cancelled = true; };
    }, [hasRWindow, newRWindow, editingRWindow, rPathKey]);

    useEffect(() => {
        if (!hasDockerWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('docker');
            if (!cancelled) await scanConda('docker');
        })();
        return () => { cancelled = true; };
    }, [hasDockerWindow, loadPathConfig, scanConda]);

    const dockerPaths = useMemo(() => {
        const scanned = (dockerData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        return Array.from(new Set([
            ...scanned,
            ...(dockerConfig?.defaults || []),
            ...(dockerConfig?.extra || []),
        ].filter(Boolean)));
    }, [dockerData, dockerConfig]);

    const savedDockerPath = useMemo(() => {
        const saved = software.find((record) => record.activation_type === 'docker' && record.activation_config?.docker);
        return saved?.activation_config?.docker || '';
    }, [software]);

    const deepDockerRoot = useMemo(() => {
        const found = dockerPaths.find((path) => dockerPathStatus[path]?.found);
        if (found) return found;
        if (savedDockerPath) return savedDockerPath;
        if (dockerPaths[0]) return dockerPaths[0];
        return '';
    }, [dockerPaths, dockerPathStatus, savedDockerPath]);

    const deepEnvironments = [
        { key: 'system', label: '系统默认环境', ready: true },
        { key: 'conda', label: '所有 Conda 环境', ready: (condaData?.items || []).some((item) => item.item_type === 'env') || condaPaths.some((path) => condaPathStatus[path]?.found) },
        { key: 'module', label: 'Environment Module', ready: moduleEngineStatus.found },
        { key: 'apptainer', label: 'Apptainer / Singularity', ready: visibleApptainerPaths.some((path) => apptainerPathStatus[path]?.found) },
        { key: 'docker', label: 'Docker 镜像', ready: dockerImages.length > 0 || dockerPaths.some((path) => dockerPathStatus[path]?.found) },
    ];

    const deepEnvStatus = (env) => {
        if (env.key === 'module' && moduleEngineStatus.checking) return { label: '检测中', cls: 'text-[#888]' };
        if (env.key === 'conda' && (condaData?.loading || condaPaths.some((path) => condaPathStatus[path]?.checking))) return { label: '检测中', cls: 'text-[#888]' };
        if (env.key === 'docker' && (dockerLoading || dockerPaths.some((path) => dockerPathStatus[path]?.checking))) return { label: '检测中', cls: 'text-[#888]' };
        if (env.key === 'apptainer' && visibleApptainerPaths.some((path) => apptainerPathStatus[path]?.checking)) return { label: '检测中', cls: 'text-[#888]' };
        if (env.ready) return { label: '有效', cls: 'text-[#2f7d4a]' };
        return { label: '不可用', cls: 'text-[#aaa]' };
    };

    const deepSubItems = useMemo(() => {
        const appBin = visibleApptainerPaths.find((path) => apptainerPathStatus[path]?.found) || visibleApptainerPaths[0] || 'apptainer';
        const dockerBin = dockerPaths.find((path) => dockerPathStatus[path]?.found) || deepDockerRoot || 'docker';
        const condaItems = (condaData?.items || [])
            .filter((item) => item.item_type === 'env')
            .map((item) => {
                const root = String(item.source_root || '').trim();
                const env = String(item.name || '').trim();
                return {
                    id: `${root}|${env}`,
                    label: env,
                    config: { conda_root: root, conda: `${root.replace(/\/$/, '')}/bin/conda`, env },
                };
            })
            .filter((item) => item.label && item.config.conda_root);
        const modules = (modulePackages || []).map((pkg) => {
            const value = pkg.version && pkg.version !== '无版本' ? `${pkg.name}/${pkg.version}` : pkg.name;
            return { id: value, label: value, config: { module: value } };
        });
        const sifs = (sifData?.items || [])
            .filter((item) => item.item_type === 'root' && item.source_root)
            .map((item) => ({
                id: item.source_root,
                label: item.source_root.split('/').filter(Boolean).pop() || item.source_root,
                config: { image: item.source_root, apptainer_bin: appBin },
            }));
        const images = (dockerImages || []).map((image) => {
            const name = `${image.name}${image.version ? `:${image.version}` : ''}`;
            return { id: name, label: name, config: { image: name, docker: dockerBin } };
        });
        return {
            system: [{ id: 'system', label: '系统默认环境', config: {} }],
            conda: condaItems,
            module: modules,
            apptainer: sifs,
            docker: images,
        };
    }, [condaData, apptainerPathStatus, visibleApptainerPaths, modulePackages, sifData, dockerImages, dockerPaths, dockerPathStatus, deepDockerRoot]);

    const isDeepSubSelected = (key, id) => {
        const selected = deepSubSelected[key];
        return Array.isArray(selected) ? selected.includes(id) : true;
    };

    const deepSubCount = (key) => {
        const items = deepSubItems[key] || [];
        return {
            selected: items.filter((item) => isDeepSubSelected(key, item.id)).length,
            total: items.length,
        };
    };

    const dockerWindow = windows.find((w) => w.draft?.activation_type === 'docker');
    const activeDockerRoot = dockerWindow?.draft?.activation_config?.docker_root || dockerPaths[0] || '';

    useEffect(() => {
        if (!hasDockerWindow || !activeDockerRoot) {
            if (!(registerOpen && registerSection === 'deep')) {
                // eslint-disable-next-line react-hooks/set-state-in-effect
                setDockerImages([]);
            }
            return undefined;
        }
        let cancelled = false;
        setDockerLoading(true);
        window.electronAPI.scannerGetEnvPackages({ envPath: activeDockerRoot, type: 'docker' })
            .then((res) => {
                if (cancelled) return;
                setDockerImages(res?.success ? (res.packages || []) : []);
            })
            .catch(() => { if (!cancelled) setDockerImages([]); })
            .finally(() => { if (!cancelled) setDockerLoading(false); });
        return () => { cancelled = true; };
    }, [hasDockerWindow, activeDockerRoot, registerOpen, registerSection]);

    const addModuleUseTag = async (win) => {
        const path = String(win.moduleUseNew || '').trim();
        if (!path) return;
        const ok = await addPath('module', path);
        if (!ok) return;
        await loadPathConfig('module');
        const next = Array.from(new Set([...moduleUsePaths, path]));
        patchAc(win.key, 'module_use_paths', next);
        patchAc(win.key, 'module_use', next.join('\n'));
        updateWindow(win.key, { moduleUseNew: '' });
    };

    const removeModuleUseTag = async (win, path) => {
        await removePath('module', path);
        await loadPathConfig('module');
        const next = moduleUsePaths.filter((p) => p !== path);
        patchAc(win.key, 'module_use_paths', next);
        patchAc(win.key, 'module_use', next.join('\n'));
    };

    const addCondaPath = async (win) => {
        const path = String(win.condaNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('conda', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Conda 地址失败' });
            return;
        }
        await scanConda('conda');
        patchAc(win.key, 'conda_root', path);
        patchAc(win.key, 'conda', `${path.replace(/\/$/, '')}/bin/conda`);
        updateWindow(win.key, { condaNewPath: '', condaAdding: false });
    };

    const dockerPathKey = dockerPaths.join('|');
    const condaPathKey = condaPaths.join('|');

    useEffect(() => {
        if (!hasCondaWindow || !newCondaWindow) return undefined;
        let cancelled = false;
        condaPaths.forEach((path) => {
            if (condaPathStatus[path] && !condaPathStatus[path].checking) return;
            setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
            window.electronAPI.softwareInterfaceProbeTool({ path: `${path.replace(/\/$/, '')}/bin/conda`, args: '--version' })
                .then((res) => {
                    if (cancelled) return;
                    setCondaPathStatus((prev) => ({
                        ...prev,
                        [path]: {
                            checking: false,
                            found: !!res?.found,
                            message: res?.message || '',
                            checkedAt: res?.checkedAt || '',
                        },
                    }));
                })
                .catch((e) => {
                    if (cancelled) return;
                    setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: false, found: false, message: e.message, checkedAt: '' } }));
                });
        });
        return () => { cancelled = true; };
    }, [hasCondaWindow, newCondaWindow, condaPathKey]);

    const apptainerPathKey = apptainerPaths.join('|');

    useEffect(() => {
        if (!hasApptainerWindow) return undefined;
        let cancelled = false;
        (async () => {
            await loadPathConfig('apptainer');
            await loadPathConfig('sif');
            if (!cancelled) await scanConda('sif');
        })();
        return () => { cancelled = true; };
    }, [hasApptainerWindow, loadPathConfig, scanConda]);

    useEffect(() => {
        if (!hasApptainerWindow || !apptainerNeedsAutoCheck) return undefined;
        if (apptainerProbeCache && apptainerProbeCache.key === apptainerPathKey) {
            setApptainerPathStatus(apptainerProbeCache.status);
            return undefined;
        }
        let cancelled = false;
        const initial = {};
        apptainerPaths.forEach((path) => { initial[path] = { checking: true }; });
        setApptainerPathStatus(initial);
        Promise.all(apptainerPaths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, {
                    checking: false,
                    found: !!res?.found,
                    message: res?.message || '',
                    checkedAt: res?.checkedAt || '',
                }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, checkedAt: '' }];
            }
        })).then((entries) => {
            if (cancelled) return;
            const status = Object.fromEntries(entries);
            setApptainerPathStatus(status);
            apptainerProbeCache = { key: apptainerPathKey, status };
        });
        return () => { cancelled = true; };
    }, [hasApptainerWindow, apptainerNeedsAutoCheck, apptainerPathKey]);

    // 断开连接后清空，重新登录的第一次操作重新检测
    useEffect(() => {
        if (!connected) {
            apptainerProbeCache = null;
            pythonProbeCache = null;
            rProbeCache = null;
            setWindows([]);
            setActiveKey(null);
            setEditorMinimized(false);
            setEditorMaximized(false);
            setEditorAutoHeight(true);
            setEditorNeedsScroll(false);
            setHelpModal(null);
            setHelpMenu(null);
            setFlowPickerOpen(false);
            setFlowPickerMode('pending');
            setFlowCtxMenu(null);
            setFlowTooltip(null);
            setPendingCommandMenu(null);
            setSelectedSoftware([]);
            setLastSelectedSoftware(null);
            setSoftwareSelectionBox(null);
            setPendingDelete(null);
            setRegisterOpen(false);
            setRegisterMinimized(false);
            setRegisterSection('engine');
            deepCancelRef.current = true;
            deepSessionRef.current += 1;
            setDeepFlow(null);
            setDeepCommands([]);
            setDeepCheckHelp(false);
            setDeepChecked({});
            setDeepSubSelected({});
            setDeepEnvPopup(null);
            setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
            setEngineDetect({ loading: false, error: '', engines: [], note: '' });
            setHelpOnlyDetect({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
            setHelpOnlySelected({});
        }
    }, [connected]);

    const recheckApptainer = async (path) => {
        if (!path) return;
        setApptainerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
        setApptainerPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));
    };

    const addApptainerPath = async (win) => {
        const path = String(win.apptainerNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('apptainer', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Apptainer 地址失败' });
            return;
        }
        await loadPathConfig('apptainer');
        updateWindow(win.key, { apptainerNewPath: '', apptainerAdding: false });
    };

    const recheckAllApptainer = async () => {
        apptainerProbeCache = null;
        const paths = apptainerPaths.length ? apptainerPaths : ['apptainer', 'singularity'];
        await Promise.all(paths.map((path) => recheckApptainer(path)));
    };

    const recheckEnginePaths = async (paths, setStatus) => {
        const checking = {};
        paths.forEach((path) => { checking[path] = { checking: true }; });
        setStatus(checking);
        const entries = await Promise.all(paths.map(async (path) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: '--version' });
                return [path, { checking: false, found: !!res?.found, message: res?.message || '', target: res?.target || '' }];
            } catch (e) {
                return [path, { checking: false, found: false, message: e.message, target: '' }];
            }
        }));
        const status = Object.fromEntries(entries);
        setStatus(status);
        return status;
    };

    const recheckPythonEngines = async () => {
        const status = await recheckEnginePaths(visiblePythonPaths, setPythonPathStatus);
        pythonProbeCache = { key: pythonPathKey, status };
    };
    const recheckREngines = async () => {
        const status = await recheckEnginePaths(visibleRPaths, setRPathStatus);
        rProbeCache = { key: rPathKey, status };
    };

    const addSifDir = async (win) => {
        const path = String(win.sifNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('sif', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 SIF 镜像目录失败' });
            return;
        }
        await scanConda('sif');
        updateWindow(win.key, { sifNewPath: '', sifAdding: false });
    };

    const recheckCondaPath = async (path) => {        if (!path) return;
        setCondaPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({
            path: `${path.replace(/\/$/, '')}/bin/conda`,
            args: '--version',
        });
        setCondaPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));
    };

    useEffect(() => {
        if (!hasDockerWindow || dockerWindow?.editing) return undefined;
        let cancelled = false;
        dockerPaths.forEach((path) => {
            if (dockerPathStatus[path] && !dockerPathStatus[path].checking) return;
            setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
            window.electronAPI.softwareInterfaceProbeTool({ path, args: 'info' })
                .then((res) => {
                    if (cancelled) return;
                    setDockerPathStatus((prev) => ({
                        ...prev,
                        [path]: {
                            checking: false,
                            found: !!res?.found,
                            message: res?.message || '',
                            checkedAt: res?.checkedAt || '',
                        },
                    }));
                })
                .catch((e) => {
                    if (cancelled) return;
                    setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: false, found: false, message: e.message, checkedAt: '' } }));
                });
        });
        return () => { cancelled = true; };
    }, [hasDockerWindow, dockerWindow?.editing, dockerPathKey]);

    const recheckDockerPath = async (path, win = null) => {
        if (!path) return;
        setDockerPathStatus((prev) => ({ ...prev, [path]: { checking: true } }));
        const res = await window.electronAPI.softwareInterfaceProbeTool({ path, args: 'info' });
        setDockerPathStatus((prev) => ({
            ...prev,
            [path]: {
                checking: false,
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt || '',
            },
        }));

        // 重新检测镜像列表，并确认已选镜像仍然存在
        setDockerLoading(true);
        try {
            const imgRes = await window.electronAPI.scannerGetEnvPackages({ envPath: path, type: 'docker' });
            const list = imgRes?.success ? (imgRes.packages || []) : [];
            setDockerImages(list);
            const selected = win?.draft?.activation_config?.image || '';
            if (selected) {
                const exists = list.some((img) => `${img.name}:${img.version}` === selected);
                if (!exists) {
                    if (win) {
                        updateWindow(win.key, {
                            draft: {
                                ...win.draft,
                                activation_config: { ...(win.draft.activation_config || {}), image: '' },
                            },
                            dockerImageMessage: '之前选择的镜像已不存在，请重新选择',
                        });
                    }
                } else if (win) {
                    updateWindow(win.key, { dockerImageMessage: '' });
                }
            }
        } finally {
            setDockerLoading(false);
        }
    };

    const addDockerPath = async (win) => {
        const path = String(dockerNewPath || '').trim();
        if (!path) return;
        const ok = await addPath('docker', path);
        if (!ok) {
            updateWindow(win.key, { message: '添加 Docker 地址失败' });
            return;
        }
        await scanConda('docker');
        patchAc(win.key, 'docker_root', path);
        patchAc(win.key, 'docker', path);
        setDockerNewPath('');
        updateWindow(win.key, { dockerAdding: false });
    };

    const removeDockerPath = async (win, path) => {
        const ok = await removePath('docker', path);
        if (!ok) {
            updateWindow(win.key, { message: '删除 Docker 地址失败' });
            return;
        }
        if (win.draft.activation_config?.docker_root === path) {
            patchAc(win.key, 'docker_root', '');
            patchAc(win.key, 'docker', '');
            patchAc(win.key, 'image', '');
        }
    };

    const removeCondaPath = async (win, path) => {
        const ok = await removePath('conda', path);
        if (!ok) {
            updateWindow(win.key, { message: '删除 Conda 地址失败' });
            return;
        }
        if (win.draft.activation_config?.conda_root === path) {
            patchAc(win.key, 'conda_root', '');
            patchAc(win.key, 'conda', '');
        }
    };

    const addHistory = (entry) => setHistory((prev) => {
        if (!entry.id) return prev;
        const next = prev.filter((h) => h.id !== entry.id);
        return [{ ...entry, at: new Date().toISOString() }, ...next].slice(0, 10);
    });

    const startFlowPickerDrag = (e) => {
        if (flowPickerWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        flowDraggingRef.current = true;
        setFlowTooltip(null);
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { x: flowPickerWin.x, y: flowPickerWin.y, w: flowPickerWin.w, h: flowPickerWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxX = Math.max(0, (bounds?.width || 900) - start.w);
        const maxY = Math.max(0, (bounds?.height || 620) - start.h);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { x, y } = next;
            next = null;
            setFlowPickerWin((prev) => ({ ...prev, x, y }));
        };
        const onMove = (ev) => {
            next = {
                x: Math.min(maxX, Math.max(0, start.x + ev.clientX - startX)),
                y: Math.min(maxY, Math.max(0, start.y + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            flowDraggingRef.current = false;
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startFlowPickerResize = (e) => {
        if (flowPickerWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        flowDraggingRef.current = true;
        setFlowTooltip(null);
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { w: flowPickerWin.w, h: flowPickerWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxW = Math.max(340, (bounds?.width || 900) - flowPickerWin.x);
        const maxH = Math.max(280, (bounds?.height || 620) - flowPickerWin.y);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { w, h } = next;
            next = null;
            setFlowPickerWin((prev) => ({ ...prev, w, h }));
        };
        const onMove = (ev) => {
            next = {
                w: Math.min(maxW, Math.max(340, start.w + ev.clientX - startX)),
                h: Math.min(maxH, Math.max(280, start.h + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            flowDraggingRef.current = false;
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startSidebarSplit = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const el = sidebarSplitRef.current;
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const onMove = (ev) => {
            const pct = ((ev.clientY - rect.top) / rect.height) * 100;
            setSidebarSplitPct(Math.min(75, Math.max(25, pct)));
        };
        const onUp = () => {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        document.body.style.cursor = 'row-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const openFlowPicker = async (mode = 'pending') => {
        setFlowTooltip(null);
        setFlowCtxMenu(null);
        setFlowPickerMode(mode === 'deep' ? 'deep' : 'pending');
        if (flowPickerOpen) {
            setFlowPickerOpen(false);
            return;
        }
        const bounds = rootRef.current?.getBoundingClientRect();
        const width = Math.min(620, Math.max(420, (bounds?.width || 620) - 80));
        const height = Math.min(520, Math.max(320, (bounds?.height || 520) - 80));
        setFlowPickerWin({
            x: Math.max(8, Math.round(((bounds?.width || width) - width) / 2)),
            y: Math.max(8, Math.round(((bounds?.height || height) - height) / 2)),
            w: width,
            h: height,
            maximized: false,
        });
        setFlowPickerOpen(true);
        setFlowSearchInput('');
        setFlowSearch('');
        if (flowRecords.length || flowLoading) return;
        setFlowLoading(true);
        try {
            const res = await window.electronAPI.softwareCommandList({ keyword: '' });
            if (res?.success) setFlowRecords(res.records || []);
            else if (Array.isArray(res?.records)) setFlowRecords(res.records);
        } finally {
            setFlowLoading(false);
        }
    };

    const selectFlow = async (record) => {
        const mode = flowPickerMode;
        let freshRecord = record;
        try {
            const res = await window.electronAPI.softwareCommandGet(record.id);
            if (res?.success && res.record) freshRecord = res.record;
        } catch (_) {}
        const commands = Array.from(collectFlowMainCommands(freshRecord.content_json || {})).sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
        if (mode === 'deep') {
            setDeepFlow({
                id: freshRecord.id,
                name: freshRecord.name,
                commands,
                record: freshRecord,
            });
            setDeepCommands(commands);
            setDeepChecked({});
            setDeepSubSelected({});
            setDeepEnvPopup(null);
            setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
            setFlowPickerOpen(false);
            setFlowTooltip(null);
            return;
        }
        setPendingFlow({
            id: freshRecord.id,
            name: freshRecord.name,
            note: freshRecord.content_json?.note || freshRecord.note || '',
            commands,
            record: freshRecord,
        });
        setFlowPickerOpen(false);
        setFlowTooltip(null);
    };

    const openFlowInWorkspace = (record) => {
        const isFlow = record.command_type === 'flow' || Array.isArray(record.content_json?.nodes);
        window.dispatchEvent(new CustomEvent('bioslurm-open-command-record', {
            detail: { id: record.id, kind: isFlow ? 'flow' : 'command' },
        }));
        setFlowCtxMenu(null);
        setFlowTooltip(null);
        setFlowPickerOpen(false);
    };

    useEffect(() => {
        if (!registerOpen || registerSection !== 'deep') return undefined;
        loadPathConfig('docker');
        loadPathConfig('apptainer');
        loadPathConfig('sif').then(() => scanConda('sif')).catch(() => {});
        loadPathConfig('conda').then(() => scanConda('conda')).catch(() => {});
        (async () => {
            await loadPathConfig('module');
            const modulePaths = useServerUserSoftwareStore.getState().pathConfig?.module?.extra || [];
            setModuleEngineStatus((prev) => ({ ...prev, checking: true }));
            try {
                const res = await window.electronAPI.softwareInterfaceProbeTool({ path: 'module', args: '--version' });
                const found = !!res?.found;
                setModuleEngineStatus({ checking: false, found, message: res?.message || '' });
                if (found) {
                    const pkgRes = await window.electronAPI.scannerGetEnvPackages({
                        envPath: 'module',
                        type: 'module',
                        modulePaths,
                    });
                    if (pkgRes?.success) setModulePackages(pkgRes.packages || []);
                }
            } catch (_) {
                setModuleEngineStatus({ checking: false, found: false, message: '' });
            }
        })();
        if (apptainerPaths.length > 0) recheckAllApptainer();
        if (condaPaths.length > 0) recheckEnginePaths(condaPaths, setCondaPathStatus);
        if (dockerPaths.length > 0) recheckEnginePaths(dockerPaths, setDockerPathStatus);
        return undefined;
    }, [registerOpen, registerSection, loadPathConfig]);

    useEffect(() => {
        if (!registerOpen || registerSection !== 'deep') return undefined;
        let cancelled = false;
        const candidates = Array.from(new Set([
            deepDockerRoot,
            savedDockerPath,
            dockerPaths[0],
            'docker',
            '/usr/bin/docker',
        ].filter(Boolean)));
        if (candidates.length === 0) return undefined;
        setDockerLoading(true);
        (async () => {
            let loaded = false;
            for (const candidate of candidates) {
                if (cancelled) return;
                try {
                    const res = await window.electronAPI.scannerGetEnvPackages({ envPath: candidate, type: 'docker' });
                    if (res?.success && (res.packages || []).length > 0) {
                        setDockerImages(res.packages || []);
                        loaded = true;
                        break;
                    }
                } catch (_) {}
            }
            if (!cancelled && !loaded) setDockerImages([]);
            if (!cancelled) setDockerLoading(false);
        })();
        return () => { cancelled = true; };
    }, [registerOpen, registerSection, deepDockerRoot, savedDockerPath, dockerPaths]);

    useEffect(() => {
        if (!deepEnvPopup) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-deep-env-popup]')) return;
            setDeepEnvPopup(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [deepEnvPopup]);

    useEffect(() => {
        if (!registerOpen) return undefined;
        const onKey = (event) => {
            if (event.key === 'Escape') {
                if (deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) setRegisterCloseConfirm(true);
                else setRegisterOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [registerOpen, deepDetect.loading, engineDetect.loading, helpOnlyDetect.loading]);

    const openPendingCommand = (command, editExisting = false) => {
        setPendingCommandMenu(null);
        if (editExisting) {
            const existing = software.find((record) => record.name === command);
            if (existing) {
                openEditor('software', existing);
                return;
            }
        }
        openEditor('software', null, { name: command, step: 1 });
    };

    const resetRegisterModal = () => {
        deepCancelRef.current = true;
        deepSessionRef.current += 1;
        engineSessionRef.current += 1;
        helpOnlyCancelRef.current = true;
        helpOnlySessionRef.current += 1;
        setRegisterOpen(false);
        setRegisterCloseConfirm(false);
        setRegisterMinimized(false);
        setRegisterSection('engine');
        setRegisterTab('file');
        setRegisterText('');
        setRegisterError('');
        setRegisterMessage('');
        setRegisterImporting(false);
        setDeepFlow(null);
        setDeepCommands([]);
        setDeepCheckHelp(false);
        setDeepChecked({});
        setDeepSubSelected({});
        setDeepEnvPopup(null);
        setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null });
        setEngineDetect({ loading: false, error: '', engines: [], note: '' });
        setHelpOnlyDetect({ loading: false, stopping: false, error: '', note: '', logs: [], progress: null });
        setHelpOnlySelected({});
    };

    const openRegisterModal = () => {
        resetRegisterModal();
        setRegisterOpen(true);
    };

    const requestCloseRegister = () => {
        if (deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) {
            setRegisterCloseConfirm(true);
            return;
        }
        resetRegisterModal();
    };

    const confirmCloseRegister = () => {
        resetRegisterModal();
        load();
    };

    const persistDetectedEngines = async (engines) => {
        const found = (engines || []).filter((engine) => engine.found && engine.command && engine.path);
        if (found.length === 0) return { saved: 0, existing: 0, engines };
        if (!window.electronAPI?.softwareInterfaceSave) {
            throw new Error('当前版本不支持写入软件接口，请重启应用');
        }
        let list = software;
        try {
            const res = await window.electronAPI.softwareInterfaceList('', userUuid);
            if (res?.success) list = res.records || [];
        } catch (_) {}
        const existingNames = new Set((list || []).map((record) => record.name));
        let saved = 0;
        let existing = 0;
        const failed = [];
        const statuses = new Map();
        for (const engine of found) {
            if (existingNames.has(engine.command)) {
                existing += 1;
                statuses.set(engine.id, '已存在');
                continue;
            }
            try {
                const res = await window.electronAPI.softwareInterfaceSave({
                    user_uuid: userUuid,
                    name: engine.command,
                    address: engine.path,
                    note: '自动检测',
                    activation_type: 'local',
                    activation_config: engine.group === 'python'
                        ? { python: engine.path }
                        : { rscript: engine.path },
                    version: engine.version || '',
                    version_source: 'auto',
                    check_mode: 'manual',
                    check_method: 'command',
                    check_config: {
                        help_commands: engine.help_commands || [],
                        help_command: (engine.help_commands || [])[0] || '',
                    },
                    help_contents: engine.help_contents || {},
                    check_timeout_ms: 8000,
                    check_status: 'ok',
                    check_message: '自动检测',
                    check_target: engine.path,
                    last_checked_at: new Date().toISOString(),
                });
                if (!res?.success) throw new Error(res?.error || '保存失败');
                saved += 1;
                existingNames.add(engine.command);
                statuses.set(engine.id, '已新增');
                if (res.record) {
                    const savedRecord = res.record;
                    setSoftware((prev) => [savedRecord, ...prev.filter((record) => record.id !== savedRecord.id)]);
                }
            } catch (error) {
                failed.push(`${engine.label} ${engine.command}: ${error.message}`);
                statuses.set(engine.id, '失败');
            }
        }
        await load();
        const withStatus = (engines || []).map((engine) => ({
            ...engine,
            status: engine.found ? (statuses.get(engine.id) || '未写入') : '未找到',
        }));
        if (failed.length) {
            const error = new Error(`部分写入失败：${failed.join('；')}`);
            error.engines = withStatus;
            throw error;
        }
        return { saved, existing, engines: withStatus };
    };

    const runDefaultEngineDetect = async () => {
        if (deepDetect.loading || helpOnlyDetect.loading) return;
        const session = engineSessionRef.current + 1;
        engineSessionRef.current = session;
        setRegisterSection('engine');
        setEngineDetect({ loading: true, error: '', engines: [], note: '' });
        if (!window.electronAPI?.softwareInterfaceDetectDefaultEngines) {
            setEngineDetect({ loading: false, error: '当前版本不支持引擎检测，请重启应用', engines: [], note: '' });
            return;
        }
        try {
            const res = await window.electronAPI.softwareInterfaceDetectDefaultEngines({ timeoutMs: 8000 });
            if (session !== engineSessionRef.current) return;
            if (!res?.success) throw new Error(res?.error || '检测失败');
            const engines = Array.isArray(res.engines) ? res.engines : [];
            setEngineDetect({ loading: false, error: '', engines, note: '' });
            try {
                const result = await persistDetectedEngines(engines);
                if (session !== engineSessionRef.current) return;
                const note = `新增 ${result.saved} 条，已存在 ${result.existing} 条`;
                setEngineDetect({ loading: false, error: '', engines: result.engines || engines, note });
            } catch (saveError) {
                if (session !== engineSessionRef.current) return;
                setEngineDetect({
                    loading: false,
                    error: saveError.message || '写入软件接口失败',
                    engines: saveError.engines || engines,
                    note: '',
                });
            }
        } catch (error) {
            if (session !== engineSessionRef.current) return;
            setEngineDetect({ loading: false, error: error.message || '检测失败', engines: [], note: '' });
        }
    };

    const buildDeepJobs = () => {
        const jobs = [];
        const prefixes = { system: '', conda: 'Conda', module: 'Module', apptainer: 'Apptainer', docker: 'Docker' };
        for (const env of deepEnvironments) {
            if (deepChecked[env.key] === false) continue;
            for (const item of deepSubItems[env.key] || []) {
                if (!isDeepSubSelected(env.key, item.id)) continue;
                const prefix = prefixes[env.key] || '';
                jobs.push({
                    label: prefix ? `${prefix} · ${item.label}` : item.label,
                    type: env.key === 'system' ? 'local' : env.key,
                    config: item.config || {},
                });
            }
        }
        return jobs;
    };

    const openDeepEnvPopup = (env, event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        setDeepEnvPopup({
            key: env.key,
            label: env.label,
            x: Math.max(8, Math.min(rect.left, window.innerWidth - 310)),
            y: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 380)),
        });
    };

    const toggleDeepSub = (key, id) => {
        const allIds = (deepSubItems[key] || []).map((item) => item.id);
        setDeepSubSelected((prev) => {
            const current = Array.isArray(prev[key]) ? prev[key] : allIds;
            const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id];
            return { ...prev, [key]: next };
        });
    };

    const setAllDeepSub = (key, selectAll) => {
        setDeepSubSelected((prev) => ({
            ...prev,
            [key]: selectAll ? (deepSubItems[key] || []).map((item) => item.id) : [],
        }));
    };

    const runDeepDetect = async () => {
        if (deepDetect.loading) {
            deepCancelRef.current = true;
            setDeepDetect((prev) => ({ ...prev, stopping: true, note: '正在终止...' }));
            return;
        }
        if (engineDetect.loading || helpOnlyDetect.loading) return;
        if (!deepFlow) {
            setDeepDetect({ loading: false, error: '请先选择命令流程', note: '', logs: [], progress: null });
            return;
        }
        if (!deepCommands.length) {
            setDeepDetect({ loading: false, error: deepFlow.commands.length ? '请至少保留一个主命令' : '该流程没有可检测的主命令', note: '', logs: [], progress: null });
            return;
        }
        const selected = deepEnvironments.filter((env) => env.ready && deepChecked[env.key] !== false);
        if (selected.length === 0) {
            setDeepDetect({ loading: false, error: '请至少选择一个检测环境', note: '', logs: [], progress: null });
            return;
        }
        const jobs = buildDeepJobs();
        if (jobs.length === 0) {
            setDeepDetect({ loading: false, error: '选中环境中没有可检测的地址', note: '', logs: [], progress: null });
            return;
        }

        const envKeyFor = (type, config = {}) => {
            if (type === 'conda') return `${config.conda_root || ''}:${config.env || ''}`;
            if (type === 'module') return config.module || '';
            if (type === 'apptainer' || type === 'docker') return config.image || '';
            return '';
        };
        const recordKey = (type, config, name) => `${type}:${envKeyFor(type, config)}:${name}`;
        let existingRecords = software;
        try {
            const listRes = await window.electronAPI.softwareInterfaceList('', userUuid);
            if (listRes?.success) existingRecords = listRes.records || [];
        } catch (_) {}
        const existingKeys = new Set((existingRecords || []).map((record) => recordKey(
            record.activation_type,
            record.activation_config || {},
            record.name
        )));
        const existingTargets = new Set((existingRecords || [])
            .map((record) => String(record.check_target || '').trim())
            .filter((path) => path && /[\\/]/.test(path))
            .map((path) => path.replace(/[\\/]+$/, '')));

        deepCancelRef.current = false;
        const session = deepSessionRef.current + 1;
        deepSessionRef.current = session;
        const total = jobs.length * deepCommands.length;
        let done = 0;
        let foundCount = 0;
        let versionCount = 0;
        let savedCount = 0;
        let existingCount = 0;
        const logs = [`开始检测，共 ${total} 项`];

        setDeepDetect({ loading: true, stopping: false, error: '', note: '', logs: [...logs], progress: { done: 0, total, found: 0, saved: 0 } });
        for (const job of jobs) {
            for (const command of deepCommands) {
                if (deepCancelRef.current) break;
                const index = done + 1;
                const payload = {
                    name: command,
                    address: '',
                    activation_type: job.type,
                    activation_config: job.config || {},
                    check_config: {},
                    timeoutMs: 8000,
                };
                let found = false;
                let detail = '';
                try {
                    const exists = await window.electronAPI.softwareInterfaceProbeAddress(payload);
                    if (session !== deepSessionRef.current) return;
                    found = !!exists?.found;
                    if (found) {
                        foundCount += 1;
                        const versionRes = await window.electronAPI.softwareInterfaceProbeVersion(payload);
                        if (session !== deepSessionRef.current) return;
                        const version = versionRes?.version || '';
                        if (version) versionCount += 1;
                        let helpCommands = [];
                        let helpContents = {};
                        if (deepCheckHelp) {
                            try {
                                const helpRes = await window.electronAPI.softwareInterfaceDetectHelp(payload);
                                if (session !== deepSessionRef.current) return;
                                helpCommands = Array.isArray(helpRes?.commands) ? helpRes.commands : [];
                                helpContents = helpRes?.contents && typeof helpRes.contents === 'object' ? helpRes.contents : {};
                            } catch (_) {}
                        }
                        const key = recordKey(job.type, job.config || {}, command);
                        const targetPath = String(exists?.target || '').trim();
                        const normalizedTarget = /[\\/]/.test(targetPath) ? targetPath.replace(/[\\/]+$/, '') : '';
                        let writeState = '';
                        if (existingKeys.has(key) || (normalizedTarget && existingTargets.has(normalizedTarget))) {
                            existingCount += 1;
                            writeState = '已存在';
                        } else {
                            try {
                                const saveRes = await window.electronAPI.softwareInterfaceSave({
                                    user_uuid: userUuid,
                                    name: command,
                                    address: '',
                                    note: '自动检测',
                                    activation_type: job.type,
                                    activation_config: job.config || {},
                                    version,
                                    version_source: version ? 'auto' : 'manual',
                                    check_mode: 'manual',
                                    check_method: 'command',
                                    check_config: {
                                        help_commands: helpCommands,
                                        help_command: helpCommands[0] || '',
                                    },
                                    help_contents: helpContents,
                                    check_timeout_ms: 8000,
                                    check_status: 'ok',
                                    check_message: '自动检测',
                                    check_target: targetPath,
                                    last_checked_at: new Date().toISOString(),
                                });
                                if (!saveRes?.success) throw new Error(saveRes?.error || '保存失败');
                                existingKeys.add(key);
                                if (normalizedTarget) existingTargets.add(normalizedTarget);
                                savedCount += 1;
                                writeState = '已写入';
                                if (saveRes.record) {
                                    const savedRecord = saveRes.record;
                                    setSoftware((prev) => [savedRecord, ...prev.filter((record) => record.id !== savedRecord.id)]);
                                }
                            } catch (saveError) {
                                writeState = `写入失败：${saveError.message}`;
                            }
                        }
                        detail = `${version ? `版本 ${version}` : '已找到命令'}${helpCommands.length ? `，帮助 ${helpCommands.join(' / ')}` : ''}，${writeState}`;
                    } else {
                        detail = exists?.message || '未找到';
                    }
                } catch (error) {
                    detail = error.message || '检测失败';
                }
                if (session !== deepSessionRef.current) return;
                done += 1;
                logs.push(`[${index}/${total}] ${job.label} · ${command} ${found ? `通过（${detail}）` : `失败（${detail}）`}`);
                if (logs.length > 400) logs.splice(0, logs.length - 400);
                setDeepDetect((prev) => ({ ...prev, loading: true, stopping: deepCancelRef.current, error: '', note: '', logs: [...logs], progress: { done, total, found: foundCount, saved: savedCount } }));
            }
            if (deepCancelRef.current) break;
        }
        if (session !== deepSessionRef.current) return;
        const cancelled = deepCancelRef.current;
        deepCancelRef.current = false;
        await load();
        if (session !== deepSessionRef.current) return;
        setDeepDetect({
            loading: false,
            stopping: false,
            error: '',
            note: cancelled
                ? `已终止，完成 ${done}/${total} 项，找到 ${foundCount} 个命令，写入 ${savedCount} 条，已存在 ${existingCount} 条`
                : `检测完成，完成 ${done}/${total} 项，找到 ${foundCount} 个命令，写入 ${savedCount} 条，已存在 ${existingCount} 条`,
            logs,
            progress: { done, total, found: foundCount, saved: savedCount },
        });
    };

    const runHelpOnlyDetect = async () => {
        if (helpOnlyDetect.loading) {
            helpOnlyCancelRef.current = true;
            setHelpOnlyDetect((prev) => ({ ...prev, stopping: true, note: '正在终止...' }));
            return;
        }
        if (engineDetect.loading || deepDetect.loading) return;
        const targets = helpMissingSoftware.filter((record) => helpOnlySelected[record.id] !== false);
        if (targets.length === 0) {
            setHelpOnlyDetect({ loading: false, stopping: false, error: '请至少选择一个软件接口', note: '', logs: [], progress: null });
            return;
        }
        const session = helpOnlySessionRef.current + 1;
        helpOnlySessionRef.current = session;
        helpOnlyCancelRef.current = false;
        const total = targets.length;
        let done = 0;
        let foundCount = 0;
        const logs = [`开始检测帮助参数，共 ${total} 项`];
        setHelpOnlyDetect({ loading: true, stopping: false, error: '', note: '', logs: [...logs], progress: { done: 0, total, found: 0 } });
        for (const record of targets) {
            if (helpOnlyCancelRef.current) break;
            let commands = [];
            let contents = {};
            try {
                const res = await window.electronAPI.softwareInterfaceDetectHelp({
                    name: record.name,
                    address: record.address || '',
                    activation_type: record.activation_type,
                    activation_config: record.activation_config || {},
                    check_config: record.check_config || {},
                    timeoutMs: record.check_timeout_ms || 8000,
                });
                commands = Array.isArray(res?.commands) ? res.commands : [];
                contents = res?.contents && typeof res.contents === 'object' ? res.contents : {};
            } catch (_) {}
            if (session !== helpOnlySessionRef.current) return;
            if (commands.length > 0) {
                try {
                    const saveRes = await window.electronAPI.softwareInterfaceSave({
                        ...record,
                        note: record.note || '自动检测',
                        help_commands: commands,
                        help_contents: contents,
                        check_config: {
                            ...(record.check_config || {}),
                            help_commands: commands,
                            help_command: commands[0] || '',
                        },
                    });
                    if (saveRes?.success) {
                        foundCount += 1;
                        if (saveRes.record) {
                            const savedRecord = saveRes.record;
                            setSoftware((prev) => prev.map((item) => (item.id === savedRecord.id ? savedRecord : item)));
                        }
                    }
                } catch (_) {}
            }
            done += 1;
            logs.push(`[${done}/${total}] ${record.name || '未命名'} ${commands.length ? `帮助：${commands.join(' / ')}` : '未找到帮助参数'}`);
            if (logs.length > 400) logs.splice(0, logs.length - 400);
            setHelpOnlyDetect((prev) => ({
                ...prev,
                loading: true,
                stopping: helpOnlyCancelRef.current,
                logs: [...logs],
                progress: { done, total, found: foundCount },
            }));
        }
        const cancelled = helpOnlyCancelRef.current;
        helpOnlyCancelRef.current = false;
        await load();
        if (session !== helpOnlySessionRef.current) return;
        setHelpOnlyDetect({
            loading: false,
            stopping: false,
            error: '',
            note: cancelled ? `已终止，检测到 ${foundCount} 个帮助参数` : `检测完成，检测到 ${foundCount} 个帮助参数`,
            logs,
            progress: { done, total, found: foundCount },
        });
    };

    const importRegisterRecords = async (rows) => {
        const validRows = (rows || []).filter((row) => !row.error);
        if (validRows.length === 0) {
            setRegisterError('没有可导入的记录');
            return;
        }
        if (!window.electronAPI?.softwareRegisterUpsertBatch) {
            setRegisterError('当前版本不支持登记库，请重启应用');
            return;
        }
        setRegisterImporting(true);
        setRegisterError('');
        setRegisterMessage('');
        try {
            const res = await window.electronAPI.softwareRegisterUpsertBatch(validRows.map((row) => ({
                command_name: row.command_name,
                version_method: row.version_method,
                help_args: row.help_args,
            })));
            if (!res?.success) throw new Error(res?.error || '导入失败');
            setRegisterMessage(`导入完成：新增 ${res.inserted || 0} 条，更新 ${res.updated || 0} 条`);
        } catch (error) {
            setRegisterError(error.message || '导入失败');
        } finally {
            setRegisterImporting(false);
        }
    };

    const handleRegisterFile = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        setRegisterError('');
        setRegisterMessage('');
        try {
            const text = await file.text();
            setRegisterText(text);
            const rows = parseSoftwareRegisterText(text);
            await importRegisterRecords(rows);
        } catch (error) {
            setRegisterError(error.message || '导入失败');
        }
    };

    const importRegisterText = async () => {
        setRegisterError('');
        setRegisterMessage('');
        try {
            const rows = parseSoftwareRegisterText(registerText);
            await importRegisterRecords(rows);
        } catch (error) {
            setRegisterError(`解析失败：${error.message}`);
        }
    };

    const jumpToPendingFlow = () => {
        if (!pendingFlow?.id) return;
        window.dispatchEvent(new CustomEvent('bioslurm-open-command-record', {
            detail: { id: pendingFlow.id, kind: 'flow' },
        }));
        setPendingCommandMenu(null);
    };

    const handleListSort = (key) => {
        setListSort((prev) => (
            prev.key === key
                ? { key, direction: prev.direction === 'asc' ? 'desc' : 'asc' }
                : { key, direction: 'asc' }
        ));
    };

    const handleListColResizeStart = (key, e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = listColWidths[key];
        const minWidth = SOFTWARE_LIST_COLUMNS.find((col) => col.key === key)?.minWidth || 50;
        listResizeRef.current = { key, startX, startWidth, minWidth };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        const onMove = (ev) => {
            if (!listResizeRef.current) return;
            const next = Math.max(listResizeRef.current.minWidth, listResizeRef.current.startWidth + ev.clientX - listResizeRef.current.startX);
            setListColWidths((prev) => ({ ...prev, [listResizeRef.current.key]: next }));
        };
        const onUp = () => {
            listResizeRef.current = null;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const helpMissingSoftware = useMemo(
        () => (software || []).filter((record) => {
            const commands = getHelpCommands(record);
            if (commands.length === 0) return true;
            return commands.some((command) => !String(record.help_contents?.[command]?.content || '').trim());
        }),
        [software]
    );

    const sortedSoftware = useMemo(() => {
        const rows = [...software];
        const { key, direction } = listSort;
        rows.sort((a, b) => {
            let va;
            let vb;
            if (key === 'env') {
                va = activationDetail(a);
                vb = activationDetail(b);
            } else if (key === 'env_detail') {
                va = activationSubDetail(a);
                vb = activationSubDetail(b);
            } else if (key === 'check') {
                va = a.check_status || '';
                vb = b.check_status || '';
            } else if (key === 'time') {
                va = a.last_checked_at || '';
                vb = b.last_checked_at || '';
            } else if (key === 'target') {
                va = a.check_target || a.address || '';
                vb = b.check_target || b.address || '';
            } else {
                va = a[key] || '';
                vb = b[key] || '';
            }
            const cmp = String(va).localeCompare(String(vb), 'zh', { numeric: true, sensitivity: 'base' });
            return direction === 'asc' ? cmp : -cmp;
        });
        return rows;
    }, [software, listSort]);

    useEffect(() => {
        const onKey = (event) => {
            const tag = String(event.target?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) return;
            if (!(event.ctrlKey || event.metaKey) || String(event.key).toLowerCase() !== 'a') return;
            const root = rootRef.current;
            if (!root || root.offsetParent === null) return;
            event.preventDefault();
            const ids = sortedSoftware.map((record) => record.id);
            setSelectedSoftware(ids);
            setLastSelectedSoftware(ids[ids.length - 1] || null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [sortedSoftware]);

    const softwareTableWidth = SOFTWARE_LIST_COLUMNS.reduce((sum, col) => sum + (listColWidths[col.key] || 0), 0);
    const highestFlows = flowRecords.filter((record) => !record.source_id);
    const visibleFlows = highestFlows.filter((record) => {
        const kw = flowSearch.trim().toLowerCase();
        if (!kw) return true;
        const name = String(record.name || '').toLowerCase();
        const note = String(record.content_json?.note || record.note || '').toLowerCase();
        return name.includes(kw) || note.includes(kw);
    });
    const activeEditorWindow = windows.find((w) => w.key === activeKey) || windows[windows.length - 1] || null;
    const openContextMenu = (e, record) => {
        e.preventDefault();
        e.stopPropagation();
        const ids = selectedSoftware.includes(record.id) ? [...selectedSoftware] : [record.id];
        if (!selectedSoftware.includes(record.id)) {
            setSelectedSoftware([record.id]);
            setLastSelectedSoftware(record.id);
        }
        setCtxMenu({ x: e.clientX, y: e.clientY, record, ids });
    };

    const selectSoftware = (event, record) => {
        if (softwareDragRef.current.dragged) {
            softwareDragRef.current.dragged = false;
            return;
        }
        if (event.target.closest?.('button,input,a,[role="button"]')) {
            // 卡片内的帮助按钮等交互元素不触发选择
            if (event.target.closest?.('button') !== event.currentTarget) return;
        }
        const id = record.id;
        if (event.shiftKey && lastSelectedSoftware) {
            const ids = sortedSoftware.map((item) => item.id);
            const from = ids.indexOf(lastSelectedSoftware);
            const to = ids.indexOf(id);
            if (from >= 0 && to >= 0) {
                const range = ids.slice(Math.min(from, to), Math.max(from, to) + 1);
                setSelectedSoftware(range);
                setLastSelectedSoftware(id);
                return;
            }
        }
        if (event.ctrlKey || event.metaKey) {
            setSelectedSoftware((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
            setLastSelectedSoftware(id);
            return;
        }
        setSelectedSoftware([id]);
        setLastSelectedSoftware(id);
    };

    const deleteRecord = (record) => {
        if (!record?.id) return;
        setPendingDelete({ record });
    };

    const confirmDelete = async () => {
        const pending = pendingDelete;
        const records = pending?.records?.length ? pending.records : (pending?.record ? [pending.record] : []);
        if (records.length === 0) return;
        const deletedIds = [];
        const failed = [];
        for (const record of records) {
            const res = await window.electronAPI.softwareInterfaceDelete(record.id);
            if (res?.success) deletedIds.push(record.id);
            else failed.push(`${record.name || record.id}: ${res?.error || '删除失败'}`);
        }
        if (deletedIds.length > 0) {
            if (pending.editorKey) closeWindow(pending.editorKey);
            else setWindows((prev) => prev.filter((w) => !deletedIds.includes(w.draft?.id)));
            setSelectedSoftware((prev) => prev.filter((id) => !deletedIds.includes(id)));
            if (deletedIds.includes(lastSelectedSoftware)) setLastSelectedSoftware(null);
        }
        if (failed.length > 0) {
            setPendingDelete({ ...pending, records: records.filter((record) => !deletedIds.includes(record.id)), error: failed.join('；') });
            await load();
            return;
        }
        setPendingDelete(null);
        setCtxMenu(null);
        await load();
    };

    useEffect(() => {
        if (!ctxMenu) return undefined;
        const close = () => setCtxMenu(null);
        document.addEventListener('mousedown', close);
        return () => document.removeEventListener('mousedown', close, true);
    }, [ctxMenu]);

    const openEditor = (editorKind, record = null, options = {}) => {
        if (editorKind === 'software' && !connected) return;
        record = normalizeLegacyActivation(record);
        setEditorMinimized(false);
        setEditorNeedsScroll(false);
        const prefilledName = String(options.name || '').trim();
        const key = `${editorKind}:${record?.id || (prefilledName ? `new:${prefilledName}` : 'new')}`;
        const initialProbe = record?.last_checked_at
            ? {
                found: record.check_status === 'ok',
                message: record.check_message || '',
                target: record.check_target || (record.address
                    ? `${record.address.replace(/[\\/]+$/, '')}/${record.name}`
                    : record.name),
                checkedAt: new Date(record.last_checked_at).toLocaleString(),
            }
            : null;
        setWindows((prev) => {
            const exists = prev.find((w) => w.key === key);
            if (exists) {
                return prev.map((w) => (w.key === key
                    ? {
                        ...w,
                        minimized: false,
                    }
                    : w));
            }
            const idx = prev.length;
            const initialStep = record ? 5 : (prefilledName ? (Number(options.step) || 2) : 1);
            return [...prev, {
                key,
                editorKind,
                draft: record
                    ? { ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT), ...record }
                    : {
                        ...(editorKind === 'software' ? EMPTY_SOFT : EMPTY_DETECT),
                        user_uuid: userUuid,
                        ...(prefilledName ? { name: prefilledName } : {}),
                    },
                x: 120 + (idx % 4) * 24,
                y: 70 + (idx % 4) * 20,
                w: 640,
                autoHeight: true,
                h: null,
                minimized: false,
                message: '',
                wizardStep: editorKind === 'software' ? initialStep : 0,
                wizardMaxStep: editorKind === 'software' ? (record ? 5 : initialStep) : 1,
                editing: !!record,
                wizardAddressMode: 'default',
                wizardProbe: initialProbe,
                envProbe: null,
                envProbing: false,
                helpAdding: false,
                helpNewCommand: '',
                condaMenuOpen: false,
                condaAdding: false,
                sifAdding: false,
                sifNewPath: '',
                apptainerAdding: false,
                apptainerNewPath: '',
                condaNewPath: '',
                condaMenuPos: null,
                dockerAdding: false,
            }];
        });
        setActiveKey(key);
        return key;
    };

    const openHistory = (h) => {
        if (!h.id) return;
        const list = software;
        const record = list.find((r) => r.id === h.id);
        if (record) openEditor(h.type, record);
    };

    const updateWindow = (key, patch) => setWindows((prev) => prev.map((w) => (w.key === key ? { ...w, ...patch } : w)));
    const closeWindow = (key) => {
        setWindows((prev) => {
            const remaining = prev.filter((w) => w.key !== key);
            if (activeKey === key) setActiveKey(remaining[remaining.length - 1]?.key || '');
            return remaining;
        });
    };

    useEffect(() => {
        if (windows.length === 0) {
            editorShellInitRef.current = false;
            setEditorMinimized(false);
            setEditorMaximized(false);
            setEditorAutoHeight(true);
            setEditorNeedsScroll(false);
            return;
        }
        if (!editorShellInitRef.current) {
            const first = windows[0];
            const bounds = rootRef.current?.getBoundingClientRect();
            const width = first.w || 640;
            const maxX = Math.max(0, (bounds?.width || width) - width - 12);
            setEditorShell({
                x: Math.min(Math.max(276, first.x || 276), maxX),
                y: first.y || 70,
                w: width,
                h: 600,
            });
            editorShellInitRef.current = true;
        }
    }, [windows.length]);

    const closeAllWindows = () => {
        setWindows([]);
        setActiveKey('');
        setEditorMinimized(false);
        setEditorMaximized(false);
    };

    useEffect(() => {
        if (!editorAutoHeight || editorMaximized || windows.length === 0) return undefined;
        const el = editorBodyContentRef.current;
        if (!el) return undefined;
        const resize = () => {
            const bounds = rootRef.current?.getBoundingClientRect();
            const maxHeight = Math.max(320, (bounds?.height || 700) - editorShell.y - 12);
            const contentHeight = el.scrollHeight + 58;
            const needsScroll = contentHeight > maxHeight;
            setEditorNeedsScroll((prev) => (prev === needsScroll ? prev : needsScroll));
            const target = needsScroll ? maxHeight : Math.max(320, contentHeight);
            setEditorShell((prev) => (Math.abs(prev.h - target) < 1 ? prev : { ...prev, h: target }));
        };
        resize();
        const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
        observer?.observe(el);
        return () => observer?.disconnect();
    }, [editorAutoHeight, editorMaximized, activeKey, windows.length, editorShell.y]);

    const startEditorShellDrag = (e) => {
        if (e.detail >= 2) return;
        if (e.target.closest?.('button,input,select,textarea,[data-editor-tab]')) return;
        e.preventDefault();
        let start = { x: editorShell.x, y: editorShell.y };
        if (editorMaximized) {
            const bounds = rootRef.current?.getBoundingClientRect();
            const w = Math.min(720, Math.max(560, (bounds?.width || 900) - 80));
            const h = Math.min(640, Math.max(400, (bounds?.height || 700) - 80));
            const x = Math.max(0, e.clientX - (bounds?.left || 0) - 120);
            const y = Math.max(0, e.clientY - (bounds?.top || 0) - 16);
            setEditorMaximized(false);
            setEditorShell({ x, y, w, h });
            start = { x, y };
        }
        const sx = e.clientX;
        const sy = e.clientY;
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { x, y } = next;
            next = null;
            setEditorShell((prev) => ({ ...prev, x, y }));
        };
        const onMove = (ev) => {
            next = {
                x: Math.max(0, start.x + ev.clientX - sx),
                y: Math.max(0, start.y + ev.clientY - sy),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const toggleEditorMaximized = () => {
        const next = !editorMaximized;
        setEditorMaximized(next);
        if (next) setEditorNeedsScroll(true);
    };

    const startEditorShellResize = (e) => {
        setEditorAutoHeight(false);
        setEditorNeedsScroll(true);
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX;
        const sy = e.clientY;
        const start = { w: editorShell.w, h: editorShell.h };
        const onMove = (ev) => setEditorShell((prev) => ({
            ...prev,
            w: Math.max(520, start.w + ev.clientX - sx),
            h: Math.max(320, start.h + ev.clientY - sy),
        }));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startDrag = (e, win) => {
        if (win.minimized || e.target.closest?.('button,input,select,textarea')) return;
        e.preventDefault();
        setActiveKey(win.key);
        const sx = e.clientX; const sy = e.clientY; const ox = win.x; const oy = win.y;
        const onMove = (ev) => setWindows((prev) => prev.map((w) => (w.key === win.key
            ? { ...w, x: Math.max(0, ox + ev.clientX - sx), y: Math.max(0, oy + ev.clientY - sy) }
            : w)));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startResize = (e, win) => {
        e.preventDefault();
        e.stopPropagation();
        setActiveKey(win.key);
        const box = e.currentTarget.closest('[data-siw-window]');
        const sx = e.clientX; const sy = e.clientY;
        const ow = win.w;
        const oh = win.autoHeight ? (box?.offsetHeight || 0) : win.h;
        setWindows((prev) => prev.map((w) => (w.key === win.key ? { ...w, autoHeight: false, h: oh } : w)));
        const onMove = (ev) => setWindows((prev) => prev.map((w) => (w.key === win.key
            ? { ...w, autoHeight: false, w: Math.max(520, ow + ev.clientX - sx), h: Math.max(180, oh + ev.clientY - sy) }
            : w)));
        const onUp = () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const patchDraft = (key, patch) => setWindows((prev) => prev.map((w) => {
        if (w.key !== key) return w;
        const shouldClear = !!w.wizardStep && w.wizardStep < 5;
        const base = shouldClear ? clearAfterStep(w.draft, w.wizardStep) : w.draft;
        return {
            ...w,
            draft: { ...base, ...patch },
            wizardProbe: shouldClear ? null : w.wizardProbe,
            wizardMaxStep: shouldClear ? w.wizardStep : w.wizardMaxStep,
        };
    }));
    const patchAc = (key, k, v) => setWindows((prev) => prev.map((w) => {
        if (w.key !== key) return w;
        const shouldClear = !!w.wizardStep && w.wizardStep < 5;
        const base = shouldClear ? clearAfterStep(w.draft, w.wizardStep) : w.draft;
        return {
            ...w,
            draft: {
                ...base,
                activation_config: { ...(base.activation_config || {}), [k]: v },
            },
            wizardProbe: shouldClear ? null : w.wizardProbe,
            wizardMaxStep: shouldClear ? w.wizardStep : w.wizardMaxStep,
        };
    }));
    const patchCc = (key, k, v) => setWindows((prev) => prev.map((w) => (w.key === key
        ? { ...w, draft: { ...w.draft, check_config: { ...(w.draft.check_config || {}), [k]: v } } }
        : w)));

    const patchHelpCommands = (key, commands, contents = null) => setWindows((prev) => prev.map((w) => (w.key === key
        ? {
            ...w,
            draft: {
                ...w.draft,
                help_commands: commands,
                ...(contents ? { help_contents: { ...(w.draft.help_contents || {}), ...contents } } : {}),
                check_config: {
                    ...(w.draft.check_config || {}),
                    help_commands: commands,
                    help_command: commands[0] || '',
                },
            },
        }
        : w)));

    const saveWindow = async (win) => {
        const isSoft = win.editorKind === 'software';
        if (isSoft && !win.draft.id && !connected) {
            updateWindow(win.key, { message: '请先连接远程服务器' });
            return;
        }
        if (isSoft && !win.draft.id && !userUuid) {
            updateWindow(win.key, { message: '正在识别当前服务器用户，请稍后再试' });
            return;
        }
        const ac = win.draft.activation_config || {};
        const imageName = String(ac.image || '').split('/').pop().split(':')[0];
        const finalName = String(win.draft.name || '').trim()
            || imageName
            || String(ac.env || '').trim()
            || String(ac.module || '').trim()
            || '未命名软件';
        updateWindow(win.key, { saveError: '' });
        try {
            const finalAc = { ...(win.draft.activation_config || {}) };
            const helpCommands = getHelpCommands(win.draft);
            const finalCc = {
                ...(win.draft.check_config || {}),
                help_commands: helpCommands,
                help_command: helpCommands[0] || '',
            };
            if ((win.draft.activation_type === 'docker' || win.draft.activation_type === 'apptainer')
                && !(Array.isArray(finalAc.container_mounts) ? finalAc.container_mounts.length : finalAc.container_mounts)) {
                finalAc.container_mounts = ['/data'];
            }
            if (win.draft.activation_type === 'apptainer' && !finalAc.apptainer_bin) {
                finalAc.apptainer_bin = visibleApptainerPaths[0] || 'apptainer';
            }
            if (win.draft.activation_type === 'module') {
                finalAc.module_use_paths = [...moduleUsePaths];
                finalAc.module_use = moduleUsePaths.join('\n');
                delete finalAc.module_init;
            }
            const selectedEnginePath = win.draft.activation_type === 'python'
                ? (finalAc.python || '')
                : (win.draft.activation_type === 'r' ? (finalAc.rscript || '') : '');
            const selectedEngineState = win.draft.activation_type === 'python'
                ? pythonPathStatus[selectedEnginePath]
                : (win.draft.activation_type === 'r' ? rPathStatus[selectedEnginePath] : null);
            const fallbackCheckTarget = win.draft.check_target
                || selectedEnginePath
                || (win.draft.address
                    ? `${String(win.draft.address).replace(/[\\/]+$/, '')}/${win.draft.name || finalName}`
                    : (win.draft.name || finalName));
            const checkFields = win.wizardProbe
                ? {
                    check_status: win.wizardProbe.found ? 'ok' : 'missing',
                    check_message: win.wizardProbe.message || (win.wizardProbe.found ? '检测通过' : '未检测到'),
                    check_target: win.wizardProbe.target || fallbackCheckTarget,
                    last_checked_at: win.wizardProbe.checkedAtISO || new Date().toISOString(),
                }
                : win.envProbe
                    ? {
                        check_status: win.envProbe.found ? 'ok' : 'missing',
                        check_message: win.envProbe.message || (win.envProbe.found ? '环境命令可用' : '环境命令不可用'),
                        check_target: finalAc.env_command || fallbackCheckTarget,
                        last_checked_at: win.envProbe.checkedAtISO || new Date().toISOString(),
                    }
                    : {
                    check_status: selectedEnginePath
                        ? (selectedEngineState?.found ? 'ok' : 'missing')
                        : (win.draft.check_status || 'unknown'),
                    check_message: selectedEnginePath
                        ? (selectedEngineState?.found ? '已选择有效引擎' : '引擎不可用')
                        : (win.draft.check_message || '未检测'),
                    check_target: fallbackCheckTarget,
                    last_checked_at: win.draft.last_checked_at || (selectedEnginePath ? new Date().toISOString() : ''),
                };
            const res = await window.electronAPI.softwareInterfaceSave({
                ...win.draft,
                name: finalName,
                user_uuid: win.draft.user_uuid || userUuid,
                activation_config: finalAc,
                check_config: finalCc,
                ...checkFields,
            });
            if (!res?.success) {
                updateWindow(win.key, { message: res?.error || '保存失败', saveError: res?.error || '保存失败' });
                return;
            }
            try {
                await window.electronAPI.softwareManualSync({
                    user_uuid: res.record.user_uuid || win.draft.user_uuid || userUuid,
                    software_interface_id: res.record.id,
                    name: res.record.name,
                    version: res.record.version,
                    note: res.record.note,
                    help_commands: finalCc.help_commands,
                });
            } catch { /* ignore manual sync errors */ }
            updateWindow(win.key, { draft: { ...win.draft, ...res.record }, message: '已保存' });
            addHistory({ type: win.editorKind, id: res.record.id, name: res.record.name, action: win.draft.id ? '编辑' : '新建' });
            await load();
            closeWindow(win.key);
        } catch (e) {
            updateWindow(win.key, { message: e.message, saveError: e.message });
        }
    };

    const deleteWindow = (win) => {
        if (!win.draft.id) { closeWindow(win.key); return; }
        setPendingDelete({ record: win.draft, editorKey: win.key });
    };

    const showSoftware = connected && (tab === 'all' || tab === 'software');
    const softwareUnavailable = !connected;
    const totalCount = connected ? software.length : 0;
    const filteredSoftware = useMemo(() => software, [software]);

    const probeDirectEnv = async (win) => {
        const command = String(win.draft.activation_config?.env_command || '').trim();
        if (!command) {
            updateWindow(win.key, { envProbe: { found: false, message: '请先填写进入环境命令' } });
            return;
        }
        updateWindow(win.key, { envProbing: true, envProbe: null });
        const res = await window.electronAPI.softwareInterfaceProbeEnvCommand({ command });
        updateWindow(win.key, {
            envProbing: false,
            envProbe: {
                found: !!res?.found,
                message: res?.message || '',
                checkedAt: res?.checkedAt ? new Date(res.checkedAt).toLocaleString() : new Date().toLocaleString(),
                checkedAtISO: res?.checkedAt || new Date().toISOString(),
            },
        });
    };

    const syncHelpManual = async (win, commands = getHelpCommands(win.draft)) => {
        const d = win.draft;
        if (!d.id) return;
        try {
            await window.electronAPI.softwareManualSync({
                user_uuid: d.user_uuid || userUuid,
                software_interface_id: d.id,
                name: d.name,
                version: d.version,
                note: d.note,
                help_commands: commands,
            });
        } catch { /* ignore manual sync errors */ }
    };

    const addHelpCommand = (win) => {
        const raw = String(win.helpNewCommand || '').trim();
        const command = raw || '<空>';
        const commands = getHelpCommands(win.draft);
        if (!commands.includes(command)) {
            const next = [...commands, command];
            patchHelpCommands(win.key, next);
            syncHelpManual(win, next);
        }
        updateWindow(win.key, { helpAdding: false, helpNewCommand: '' });
    };

    const removeHelpCommand = (win, command) => {
        const commands = getHelpCommands(win.draft).filter((item) => item !== command);
        patchHelpCommands(win.key, commands);
        syncHelpManual(win, commands);
    };

    const detectVersion = async (win) => {
        const d = win.draft;
        if (!String(d.name || '').trim()) {
            updateWindow(win.key, { message: '请先填写命令名' });
            return;
        }
        const needHelp = getHelpCommands(d).length === 0;
        updateWindow(win.key, { versionProbing: true, versionProbeFailed: false, message: '检测版本中...' });
        let message = '';
        let versionOk = false;
        try {
            const res = await window.electronAPI.softwareInterfaceProbeVersion({
                name: d.name,
                address: d.address || '',
                activation_type: d.activation_type,
                activation_config: d.activation_config || {},
                check_config: d.check_config || {},
                timeoutMs: d.check_timeout_ms || 8000,
            });
            if (res?.version) {
                patchDraft(win.key, { version: res.version, version_source: 'auto' });
                message = `检测到版本：${res.version}`;
                versionOk = true;
            } else {
                message = res?.message || '未检测到版本，可手动填写';
            }
        } catch (e) {
            message = e.message || '版本检测失败';
        }

        if (needHelp) {
            try {
                const helpRes = await window.electronAPI.softwareInterfaceDetectHelp({
                    name: d.name,
                    address: d.address || '',
                    activation_type: d.activation_type,
                    activation_config: d.activation_config || {},
                    check_config: d.check_config || {},
                    timeoutMs: d.check_timeout_ms || 8000,
                });
                const commands = Array.isArray(helpRes?.commands) ? helpRes.commands : [];
                const contents = helpRes?.contents && typeof helpRes.contents === 'object' ? helpRes.contents : {};
                if (commands.length > 0) {
                    patchHelpCommands(win.key, commands, contents);
                    syncHelpManual(win, commands);
                    message += `，帮助参数：${commands.join('、')}`;
                } else {
                    message += '，未找到帮助参数';
                }
            } catch (e) {
                message += `，帮助参数检测失败：${e.message}`;
            }
        }

        updateWindow(win.key, {
            message,
            versionProbing: false,
            versionProbeFailed: !versionOk,
        });
    };

    const scrollToHelpHeading = (index) => {
        const el = helpLineRefs.current[index];
        const container = helpBodyRef.current;
        if (!el || !container) return;
        const top = el.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop - 8;
        container.scrollTo({ top, behavior: 'smooth' });
        setHelpTocActive(index);
        setHelpFlashLine(index);
        if (helpFlashTimer.current) clearTimeout(helpFlashTimer.current);
        helpFlashTimer.current = setTimeout(() => setHelpFlashLine(null), 900);
    };

    const startHelpDrag = (e) => {
        if (helpWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { x: helpWin.x, y: helpWin.y, w: helpWin.w, h: helpWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxX = Math.max(0, (bounds?.width || 900) - start.w);
        const maxY = Math.max(0, (bounds?.height || 620) - start.h);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { x, y } = next;
            next = null;
            setHelpWin((prev) => ({ ...prev, x, y }));
        };
        const onMove = (ev) => {
            next = {
                x: Math.min(maxX, Math.max(0, start.x + ev.clientX - startX)),
                y: Math.min(maxY, Math.max(0, start.y + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const startHelpResize = (e) => {
        if (helpWin.maximized) return;
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startY = e.clientY;
        const start = { w: helpWin.w, h: helpWin.h };
        const bounds = rootRef.current?.getBoundingClientRect();
        const maxW = Math.max(480, (bounds?.width || 900) - helpWin.x);
        const maxH = Math.max(240, (bounds?.height || 620) - helpWin.y);
        let frame = 0;
        let next = null;
        const apply = () => {
            frame = 0;
            if (!next) return;
            const { w, h } = next;
            next = null;
            setHelpWin((prev) => ({ ...prev, w, h }));
        };
        const onMove = (ev) => {
            next = {
                w: Math.min(maxW, Math.max(480, start.w + ev.clientX - startX)),
                h: Math.min(maxH, Math.max(240, start.h + ev.clientY - startY)),
            };
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            if (next) apply();
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    };

    const scrollHelpEdge = (edge) => {
        const container = helpBodyRef.current;
        if (!container) return;
        container.scrollTo({ top: edge === 'top' ? 0 : container.scrollHeight, behavior: 'smooth' });
        setHelpTocActive(edge);
        setHelpFlashLine(null);
    };

    const requestHelp = async (record, command, force = false) => {
        const userId = record.user_uuid || userUuid;
        if (!force && record.id) {
            try {
                const cached = await window.electronAPI.softwareManualGetHelp({
                    user_uuid: userId,
                    software_interface_id: record.id,
                    help_command: command,
                });
                if (cached?.success && cached.record?.help_content) {
                    setHelpModal((prev) => (prev ? {
                        ...prev,
                        command,
                        loading: false,
                        output: cached.record.help_content,
                        error: '',
                        updatedAt: cached.record.updated_at || '',
                    } : null));
                    return;
                }
            } catch { /* fall through to remote fetch */ }
        }
        try {
            const res = await window.electronAPI.softwareInterfaceProbeHelp({
                name: record.name,
                address: record.address || '',
                activation_type: record.activation_type,
                activation_config: record.activation_config || {},
                check_config: { ...(record.check_config || {}), help_command: command },
                timeoutMs: record.check_timeout_ms || 8000,
            });
            setHelpModal((prev) => (prev ? {
                ...prev,
                command,
                loading: false,
                output: res?.output || '',
                error: res?.success ? '' : (res?.message || '帮助获取失败'),
            } : null));
            if (res?.output && record.id) {
                const saved = await window.electronAPI.softwareManualSaveHelpContent({
                    user_uuid: userId,
                    software_interface_id: record.id,
                    name: record.name,
                    version: record.version,
                    help_command: command,
                    help_content: res.output,
                    note: record.note || '',
                });
                if (saved?.record?.updated_at) {
                    setHelpModal((prev) => (prev ? { ...prev, updatedAt: saved.record.updated_at } : null));
                }
            }
        } catch (e) {
            setHelpModal((prev) => (prev ? { ...prev, command, loading: false, output: '', error: e.message || '帮助获取失败' } : null));
        }
    };

    const refreshAllHelp = async () => {
        const record = helpModal?.record;
        const commands = helpModal?.commands || [];
        if (!record || !commands.length) return;
        const refreshing = {};
        commands.forEach((command) => { refreshing[command] = true; });
        setHelpRefreshing(refreshing);
        const results = await Promise.all(commands.map(async (command) => {
            try {
                const res = await window.electronAPI.softwareInterfaceProbeHelp({
                    name: record.name,
                    address: record.address || '',
                    activation_type: record.activation_type,
                    activation_config: record.activation_config || {},
                    check_config: { ...(record.check_config || {}), help_command: command },
                    timeoutMs: record.check_timeout_ms || 8000,
                });
                let updatedAt = new Date().toISOString();
                if (res?.output && record.id) {
                    const saved = await window.electronAPI.softwareManualSaveHelpContent({
                        user_uuid: record.user_uuid || userUuid,
                        software_interface_id: record.id,
                        name: record.name,
                        version: record.version,
                        help_command: command,
                        help_content: res.output,
                        note: record.note || '',
                    });
                    if (saved?.record?.updated_at) updatedAt = saved.record.updated_at;
                }
                return {
                    command,
                    output: res?.output || '',
                    error: res?.success ? '' : (res?.message || '帮助获取失败'),
                    updatedAt,
                };
            } catch (e) {
                return { command, output: '', error: e.message || '帮助获取失败', updatedAt: '' };
            }
        }));
        setHelpRefreshing({});
        setHelpModal((prev) => {
            if (!prev) return null;
            const active = results.find((item) => item.command === prev.command) || results[0];
            return {
                ...prev,
                command: active?.command || prev.command,
                loading: false,
                output: active?.output || '',
                error: active?.error || '',
                updatedAt: active?.updatedAt || prev.updatedAt,
            };
        });
    };

    const openHelp = async (record) => {
        const commands = getHelpCommands(record);
        const helpCommand = commands[0];
        if (!helpCommand) return;
        setHelpTocActive(null);
        setHelpFlashLine(null);
        setHelpMenu(null);
        helpLineRefs.current = {};
        const bounds = rootRef.current?.getBoundingClientRect();
        const width = Math.min(900, Math.max(480, (bounds?.width || 900) - 40));
        const height = Math.min(620, Math.max(320, (bounds?.height || 620) - 40));
        setHelpWin({
            x: Math.max(8, Math.round(((bounds?.width || width) - width) / 2)),
            y: Math.max(8, Math.round(((bounds?.height || height) - height) / 2)),
            w: width,
            h: height,
            maximized: false,
        });
        setHelpModal({
            name: record.name || '未命名',
            version: record.version || '',
            command: helpCommand,
            commands,
            record,
            loading: true,
            output: '',
            error: '',
        });
        await requestHelp(record, helpCommand);
    };

    const switchHelpCommand = async (command) => {
        if (!helpModal?.record || command === helpModal.command) return;
        setHelpTocActive(null);
        setHelpFlashLine(null);
        setHelpModal((prev) => (prev ? {
            ...prev,
            command,
            loading: true,
            output: '',
            error: '',
        } : null));
        await requestHelp(helpModal.record, command);
    };

    const probeWizard = async (win) => {
        const d = win.draft;
        updateWindow(win.key, { message: '检测中...', wizardProbe: null, wizardProbing: true });
        try {
            const res = await window.electronAPI.softwareInterfaceProbeAddress({
                name: d.name,
                address: d.address || '',
                user_uuid: userUuid,
                software_interface_id: d.id || '',
                activation_type: d.activation_type,
                activation_config: d.activation_config || {},
                timeoutMs: d.check_timeout_ms || 8000,
            });
            const found = !!res?.found;
            updateWindow(win.key, {
                wizardProbe: {
                    found,
                    message: res?.message || '',
                    target: res?.target || '',
                    checkedAt: new Date().toLocaleString(),
                    checkedAtISO: new Date().toISOString(),
                },
                message: found ? '检测到软件' : (res?.message || '未检测到软件'),
                wizardProbing: false,
            });
            if (found) await load();
            return found;
        } catch (e) {
            updateWindow(win.key, {
                wizardProbe: { found: false, message: e.message },
                message: e.message,
                wizardProbing: false,
            });
            return false;
        }
    };

    const detectingSection = engineDetect.loading
        ? 'engine'
        : (deepDetect.loading ? 'deep' : (helpOnlyDetect.loading ? 'help' : null));
    const otherDetectionRunning = !!detectingSection && detectingSection !== registerSection;

    const minimizedPills = ((windows.length > 0 && editorMinimized) || (registerOpen && registerMinimized)) ? (
        <div className="flex items-center gap-1">
            {windows.length > 0 && editorMinimized && (
                <button
                    type="button"
                    onClick={() => setEditorMinimized(false)}
                    className="h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap"
                    title={`${windows.length} 个正在编辑，点击恢复编辑器`}
                >编辑器 · {windows.length} 个正在编辑</button>
            )}
            {registerOpen && registerMinimized && (
                <button
                    type="button"
                    onClick={() => setRegisterMinimized(false)}
                    className="h-6 px-3 rounded-full bg-[#5a5a60] text-white text-[11px] leading-none shadow hover:bg-[#4a4a50] whitespace-nowrap"
                    title="恢复自动检测"
                >自动检测{deepDetect.loading && deepDetect.progress ? ` · ${deepDetect.progress.done}/${deepDetect.progress.total}` : (helpOnlyDetect.loading && helpOnlyDetect.progress ? ` · ${helpOnlyDetect.progress.done}/${helpOnlyDetect.progress.total}` : ((deepDetect.loading || engineDetect.loading || helpOnlyDetect.loading) ? ' · 检测中' : ''))}</button>
            )}
        </div>
    ) : null;

    return (
        <div ref={rootRef} className="relative h-full w-full flex min-h-0 bg-[#fafafa] overflow-hidden">
            <style>{`
                .siw-input { height:26px; font-size:12px; border:1px solid #d8d8d8; border-radius:4px; padding:0 6px; background:#fff; color:#333; outline:none; min-width:0; }
                .siw-input:focus { border-color:#4a90d9; }
            `}</style>

            <div className="w-64 bg-[#f0f0f0] border-r border-[#d0d0d0] flex flex-col flex-shrink-0 min-h-0">
                <div className="p-2 pb-1 flex gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={() => openEditor('software', null)}
                        disabled={!connected}
                        className={`flex-1 py-1.5 rounded text-[12px] text-white transition-colors whitespace-nowrap shadow-sm ${connected ? 'bg-[#4a90d9] hover:bg-[#3a7bc8]' : 'bg-[#c8c8c8] cursor-not-allowed'}`}
                        title={connected ? '新建软件接口' : '请先连接远程服务器'}
                    >＋ 软件接口</button>
                    <button
                        type="button"
                        onClick={openRegisterModal}
                        disabled={!connected}
                        className={`shrink-0 px-2 py-1.5 rounded text-[12px] border whitespace-nowrap transition-colors ${connected ? 'text-[#3f7fbf] border-[#a9c7e4] bg-white hover:bg-[#eef5ff]' : 'bg-[#c8c8c8] border-[#c8c8c8] text-[#f5f5f5] cursor-not-allowed'}`}
                        title={connected ? '自动检测' : '请先连接远程服务器'}
                    >自动检测</button>
                </div>

                <div className="px-2 pb-2 flex-shrink-0">
                    <input
                        value={keyword}
                        onChange={(e) => setKeyword(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') load(); }}
                        placeholder="搜索软件..."
                        className="w-full bg-white border border-[#d0d0d0] rounded px-2 py-1 text-sm focus:outline-none focus:border-[#4a90d9]"
                    />
                </div>

                <div ref={sidebarSplitRef} className="flex-1 min-h-0 flex flex-col">
                <div style={{ flex: `${sidebarSplitPct} 1 0%` }} className="border-t border-[#d0d0d0] min-h-0 flex flex-col">
                    <div className="px-2 py-1.5 flex items-center justify-between flex-shrink-0">
                        <span className="text-[12px] text-[#666] font-medium">历史编辑</span>
                        <div className="flex items-center gap-2">
                            <span className="text-[11px] text-[#999]">{history.length}/10</span>
                            {history.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => setHistory([])}
                                    className="text-[11px] text-[#888] hover:text-[#b03030]"
                                    title="清空历史编辑"
                                >清空</button>
                            )}
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto thin-scrollbar px-1 pb-1">
                        {history.length === 0 && (
                            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-8">
                                <div className="text-[12px]">还没有编辑历史</div>
                                <div className="text-[12px] mt-1 text-center px-4">保存软件接口后会记录在这里</div>
                            </div>
                        )}
                        {history.map((h) => (
                            <div
                                key={h.id}
                                role="button"
                                tabIndex={0}
                                onClick={() => openHistory(h)}
                                className="group px-3 py-2 flex items-center gap-2 hover:bg-black/5 cursor-pointer transition-colors"
                                title={`软件接口 · ${h.action}`}
                            >
                                <span className="px-1.5 py-0.5 rounded border bg-[#e6f0fa] border-[#b3cde3] text-[12px] text-[#333] max-w-[150px] truncate">
                                    {h.name || '未命名'}
                                </span>
                                <span className="flex-1" />
                                <span className="text-[12px] text-gray-400 flex-shrink-0">
                                    {formatRelativeTime(h.at)}
                                </span>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        setHistory((prev) => prev.filter((x) => x.id !== h.id));
                                    }}
                                    className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[11px] opacity-0 group-hover:opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white"
                                    title="删除此记录"
                                >✕</button>
                            </div>
                        ))}
                    </div>
                </div>

                <div
                    onMouseDown={startSidebarSplit}
                    className="group/divider relative h-1 flex-shrink-0 cursor-row-resize"
                    title="拖动调整高度"
                >
                    <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#d0d0d0] group-hover/divider:bg-[#4a90d9]/50 transition-colors" />
                </div>

                <div style={{ flex: `${100 - sidebarSplitPct} 1 0%` }} className="min-h-0 overflow-y-auto thin-scrollbar p-2 flex flex-col">
                    <div className="flex items-center gap-1.5 mb-1.5 min-w-0">
                        <span className="text-[12px] text-[#666] font-medium shrink-0">检索命令流程</span>
                        {pendingFlow && (
                            <>
                                <span className="px-1.5 py-0.5 rounded border border-[#cfe0f2] bg-[#f5f9ff] text-[11px] text-[#3f7fbf] truncate min-w-0" title={pendingFlow.name}>{pendingFlow.name}</span>
                                <button type="button" onClick={() => setPendingFlow(null)} className="text-[11px] text-[#999] hover:text-[#b03030] shrink-0">×</button>
                            </>
                        )}
                        <button
                            type="button"
                            onClick={() => openFlowPicker('pending')}
                            className="ml-auto w-4 h-4 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e8f0fe] hover:text-[#3a7bc8] text-[13px] leading-none font-bold transition-colors flex-shrink-0"
                            title="选择命令流程"
                        >＋</button>
                    </div>

                    {!pendingFlow ? (
                        <div className="flex-1 min-h-[64px] flex flex-col items-center justify-center text-center px-3 text-gray-400 select-none">
                            <div className="text-[12px]">选择一个已有命令流程</div>
                            <div className="text-[12px] mt-1">并可以依次对主命令进行配置</div>
                        </div>
                    ) : (
                        <div className="flex-1 min-h-0 flex flex-col">
                            {pendingFlow.note && <div className="text-[10px] text-[#999] truncate mb-1.5">{pendingFlow.note}</div>}
                            <div ref={pendingCommandScrollRef} className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {pendingCommands.length > 0 ? (
                                    <div style={{ height: commandVirtualizer.getTotalSize(), position: 'relative' }}>
                                        {commandVirtualizer.getVirtualItems().map((virtualItem) => {
                                            const command = pendingCommands[virtualItem.index];
                                            if (!command) return null;
                                            const count = software.filter((record) => record.name === command).length;
                                            return (
                                                <div
                                                    key={command}
                                                    style={{
                                                        position: 'absolute',
                                                        top: 0,
                                                        left: 0,
                                                        width: '100%',
                                                        height: virtualItem.size,
                                                        transform: `translateY(${virtualItem.start}px)`,
                                                        paddingBottom: 4,
                                                    }}
                                                >
                                                    <button
                                                        type="button"
                                                        onDoubleClick={() => openPendingCommand(command)}
                                                        onContextMenu={(e) => {
                                                            e.preventDefault();
                                                            e.stopPropagation();
                                                            setPendingCommandMenu({ x: e.clientX, y: e.clientY, command });
                                                        }}
                                                        className="w-full h-[30px] flex items-center gap-1.5 px-1.5 rounded bg-white border border-[#e5e5e5] hover:border-[#4a90d9] hover:bg-[#eef5ff] text-left"
                                                    >
                                                        <span className="flex-1 min-w-0 text-[11px] font-mono text-[#333] truncate" title={command}>{command}</span>
                                                        {count > 0 ? (
                                                            <span className="shrink-0 text-[10px] text-[#2f7d4a]">✓ {count}个</span>
                                                        ) : (
                                                            <span className="shrink-0 text-[10px] text-[#aaa]">未配置</span>
                                                        )}
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <span className="text-[11px] text-[#999]">没有找到主命令</span>
                                )}
                            </div>
                        </div>
                    )}
                </div>
                </div>
            </div>

            <div className="flex-1 min-w-0 flex flex-col min-h-0">
                <div className="h-10 px-3 flex items-center gap-2 border-b border-[#d0d0d0] bg-[#fafafa] flex-shrink-0">
                    <div className="flex items-center rounded border border-[#d0d0d0] overflow-hidden">
                        {[
                            ['all', '全部'],
                            ['software', '软件接口'],
                        ].map(([v, l]) => (
                            <button
                                key={v}
                                type="button"
                                onClick={() => setTab(v)}
                                className={`px-2 h-[24px] text-[12px] ${tab === v ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#666] hover:bg-[#eee]'} ${v !== 'all' ? 'border-l border-[#d0d0d0]' : ''}`}
                            >{l}</button>
                        ))}
                    </div>
                    <span className="text-[12px] text-[#999]">{totalCount}</span>
                    <div className="ml-auto flex items-center gap-1">
                        <button
                            type="button"
                            onClick={() => setViewMode('card')}
                            className={`px-2 h-[24px] text-[12px] rounded border ${viewMode === 'card' ? 'bg-[#4a90d9] text-white border-[#4a90d9]' : 'bg-white text-[#666] border-[#d0d0d0]'}`}
                        >卡片</button>
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`px-2 h-[24px] text-[12px] rounded border ${viewMode === 'list' ? 'bg-[#4a90d9] text-white border-[#4a90d9]' : 'bg-white text-[#666] border-[#d0d0d0]'}`}
                        >列表</button>
                    </div>
                </div>

                <div ref={softwareViewRef} className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : 'flex-1 overflow-y-auto thin-scrollbar p-3'}>
                    {loading && <div className="text-[12px] text-[#999]">加载中...</div>}
                    {softwareUnavailable ? (
                        <div className="h-full min-h-[180px] flex items-center justify-center">
                            <div className="text-[13px] text-[#888]">请先连接远程服务器再使用软件接口功能</div>
                        </div>
                    ) : (
                        <div className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : 'flex flex-col gap-3'}>
                            {showSoftware && (
                                <section className={viewMode === 'list' ? 'flex-1 min-h-0 flex flex-col' : ''}>
                                    {viewMode === 'card' ? (
                                        <div className="flex flex-wrap gap-2">
                                            {sortedSoftware.map((r) => {
                                                const badge = checkBadge(r);
                                                const detail = activationDetail(r);
                                                return (
                                                    <button
                                                        key={r.id}
                                                        type="button"
                                                        data-software-id={r.id}
                                                        onClick={(e) => selectSoftware(e, r)}
                                                        onDoubleClick={() => openEditor('software', r)}
                                                        onContextMenu={(e) => openContextMenu(e, r)}
                                                        title={[
                                                            `命令：${r.name || '未填写'}`,
                                                            `版本：${r.version || '未知'}`,
                                                            `地址：${r.check_target || r.address || 'PATH'}`,
                                                            `环境：${detail}`,
                                                            `检测：${badge.label}${r.check_message ? ` · ${r.check_message}` : ''}`,
                                                            `备注：${r.note || '无'}`,
                                                        ].join('\n')}
                                                        className={`relative w-[260px] min-h-[116px] text-left border rounded-lg p-2.5 hover:border-[#4a90d9] hover:shadow-sm flex flex-col overflow-hidden ${selectedSoftware.includes(r.id) ? 'bg-[#f3f8ff] border-[#4a90d9]' : 'bg-white border-[#d8d8d8]'}`}
                                                    >
                                                        {lastSelectedSoftware === r.id && (
                                                            <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-[#4a90d9]/65" title="最后选择" />
                                                        )}
                                                        <div className="flex items-center justify-between gap-2 w-full min-w-0">
                                                            <span className="text-[12px] font-semibold text-[#333] truncate flex-1 min-w-0">{r.name}</span>
                                                            {getHelpCommands(r).length > 0 && (
                                                                <span
                                                                    role="button"
                                                                    tabIndex={0}
                                                                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); openHelp(r); }}
                                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); openHelp(r); } }}
                                                                    className="shrink-0 px-1 py-0.5 rounded border border-[#d0d0d0] text-[10px] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9] cursor-pointer"
                                                                >帮助</span>
                                                            )}
                                                        </div>
                                                        <div className="flex items-center gap-2 mt-1 w-full min-w-0">
                                                            <span className="text-[10px] text-[#999] truncate flex-1 min-w-0">版本 {r.version || '未知'}</span>
                                                        </div>
                                                        <div className="flex items-center gap-1.5 mt-1 min-w-0">
                                                            <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#eef5ff] text-[#3f7fbf] text-[10px]">
                                                                {ACTIVATION_LABELS[r.activation_type] || '本地'}
                                                            </span>
                                                            {activationSubDetail(r) && (
                                                                <span className="text-[10px] text-[#777] truncate">{activationSubDetail(r)}</span>
                                                            )}
                                                        </div>
                                                        <div className="text-[11px] text-[#666] truncate mt-1 font-mono w-full max-w-full overflow-hidden" title={r.check_target || r.address || ''}>
                                                            {r.check_target || r.address || 'PATH 中查找'}
                                                        </div>
                                                        <div className="flex items-center gap-2 mt-auto pt-1.5 min-w-0">
                                                            <span className="text-[10px] text-[#aaa] truncate flex-1" title={r.note || ''}>{r.note || '无备注'}</span>
                                                            <span className="text-[10px] text-[#999] shrink-0">
                                                                {r.last_checked_at ? formatCompactDateTime(r.last_checked_at) : '未检测'}
                                                            </span>
                                                        </div>
                                                    </button>
                                                );
                                            })}
                                            {filteredSoftware.length === 0 && <div className="text-[12px] text-[#999]">暂无软件接口</div>}
                                        </div>
                                    ) : (
                                        <div className="flex-1 min-h-0 flex flex-col bg-white">
                                            <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden">
                                                <div className="h-full flex flex-col" style={{ width: softwareTableWidth, minWidth: '100%' }}>
                                                    <div className="flex bg-[#f8f8f8] border-b border-[#e0e0e0] select-none flex-shrink-0 py-2">
                                                        {SOFTWARE_LIST_COLUMNS.map((col) => {
                                                            const active = listSort.key === col.key;
                                                            return (
                                                                <div key={col.key} className="relative flex items-center group" style={{ width: listColWidths[col.key] }}>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleListSort(col.key)}
                                                                        className={`flex items-center gap-1 text-xs w-full px-3 justify-start ${active ? 'text-[#4a90d9] font-semibold' : 'text-[#888]'}`}
                                                                    >
                                                                        <span className="truncate">{col.label}</span>
                                                                        <span className={`text-[10px] ${active ? 'opacity-100' : 'opacity-30'}`}>
                                                                            {active ? (listSort.direction === 'asc' ? '↑' : '↓') : '⇅'}
                                                                        </span>
                                                                    </button>
                                                                    <div
                                                                        className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize hover:bg-[#4a90d9]/30 z-20 flex items-center justify-center"
                                                                        onMouseDown={(e) => handleListColResizeStart(col.key, e)}
                                                                    >
                                                                        <div className="w-[1px] h-3 bg-[#d0d0d0] group-hover:bg-[#a0a0a0]" />
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                    <div className="flex-1 min-h-0 overflow-y-auto">
                                                    {sortedSoftware.map((r) => {
                                                        const badge = checkBadge(r);
                                                        const detail = activationDetail(r);
                                                        const subDetail = activationSubDetail(r);
                                                        return (
                                                            <div
                                                                key={r.id}
                                                                data-software-id={r.id}
                                                                onClick={(e) => selectSoftware(e, r)}
                                                                onDoubleClick={() => openEditor('software', r)}
                                                                onContextMenu={(e) => openContextMenu(e, r)}
                                                                title={[
                                                                    `命令：${r.name || '未填写'}`,
                                                                    `版本：${r.version || '未知'}`,
                                                                    `路径：${r.check_target || r.address || 'PATH'}`,
                                                                    `环境：${detail}`,
                                                                    `检测：${badge.label}${r.check_message ? ` · ${r.check_message}` : ''}`,
                                                                    `备注：${r.note || '无'}`,
                                                                ].join('\n')}
                                                                className={`relative flex items-center border-b border-[#f0f0f0] last:border-0 hover:bg-[#f5f9ff] cursor-pointer h-[37px] ${selectedSoftware.includes(r.id) ? 'bg-[#f3f8ff]' : ''}`}
                                                            >
                                                                {lastSelectedSoftware === r.id && (
                                                                    <span className="absolute left-1 top-1/2 -translate-y-1/2 w-1.5 h-1.5 rounded-full bg-[#4a90d9]/65" title="最后选择" />
                                                                )}
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.name }}>
                                                                    <span className="text-[13px] font-medium text-[#1a1a1a] truncate block">{r.name || '未命名'}</span>
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.env }}>
                                                                    <span className="inline-block px-1.5 py-[1px] rounded border bg-[#eef5ff] text-[#3f7fbf] border-[#d6e6f7] text-[10px] whitespace-nowrap">
                                                                        {ACTIVATION_LABELS[r.activation_type] || '本地'}
                                                                    </span>
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.env_detail }}>
                                                                    <span className="text-[11px] text-[#666] truncate block" title={subDetail}>{subDetail}</span>
                                                                </div>
                                                                <div className="px-3 min-w-0 flex items-center gap-1" style={{ width: listColWidths.version }}>
                                                                    <span className="text-[11px] text-[#666] truncate flex-1 min-w-0">{r.version || '未知'}</span>
                                                                    {getHelpCommands(r).length > 0 && (
                                                                        <button
                                                                            type="button"
                                                                            onClick={(e) => { e.stopPropagation(); openHelp(r); }}
                                                                            className="shrink-0 px-1 py-[1px] rounded border border-[#d0d0d0] text-[10px] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9]"
                                                                        >帮助</button>
                                                                    )}
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.target }}>
                                                                    <span className="text-[11px] text-[#666] font-mono truncate block">{r.check_target || r.address || 'PATH 中查找'}</span>
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.check }}>
                                                                    <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}`}>{badge.label}</span>
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.time }}>
                                                                    <span className="text-[11px] text-[#888] font-mono truncate block">
                                                                        {r.last_checked_at ? formatCompactDateTime(r.last_checked_at) : '未检测'}
                                                                    </span>
                                                                </div>
                                                                <div className="px-3 min-w-0" style={{ width: listColWidths.note }}>
                                                                    <span className="text-[11px] text-[#999] truncate block" title={r.note || ''}>{r.note || '无备注'}</span>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                    {sortedSoftware.length === 0 && <div className="p-2 text-[12px] text-[#999]">暂无软件接口</div>}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </section>
                            )}
                        </div>
                    )}
                </div>
            </div>

            {activeEditorWindow && !editorMinimized && (
                <div
                    className="absolute bg-[#f7f7f7] border border-[#b8b8b8] rounded-lg shadow-2xl flex flex-col overflow-hidden"
                    style={{
                        left: editorMaximized ? 0 : editorShell.x,
                        top: editorMaximized ? 0 : editorShell.y,
                        width: editorMaximized ? '100%' : editorShell.w,
                        height: editorMaximized ? '100%' : editorShell.h,
                        maxHeight: editorMaximized ? '100%' : `calc(100% - ${editorShell.y + 12}px)`,
                        borderRadius: editorMaximized ? 0 : undefined,
                        zIndex: 1100,
                    }}
                >
                    <div
                        className="h-8 px-2 flex items-center gap-1 bg-[#efefef] border-b border-[#d8d8d8] rounded-t-lg cursor-move flex-shrink-0 select-none"
                        onMouseDown={startEditorShellDrag}
                        onDoubleClick={(e) => {
                            if (e.target.closest?.('button,[data-editor-tab]')) return;
                            toggleEditorMaximized();
                        }}
                    >
                        <span className="shrink-0 px-1 text-[12px] font-semibold text-[#555]">编辑器</span>
                        <div className="flex items-end gap-1 min-w-0 flex-1 overflow-x-auto thin-scrollbar self-stretch">
                            {windows.map((win) => {
                                const isActive = win.key === activeEditorWindow.key;
                                return (
                                    <div
                                        key={win.key}
                                        data-editor-tab
                                        onMouseDown={(e) => e.stopPropagation()}
                                        onClick={() => setActiveKey(win.key)}
                                        className={`group h-6 px-2 flex items-center gap-1 rounded-t border border-b-0 cursor-pointer max-w-[190px] ${isActive ? 'bg-white border-[#c8c8c8] text-[#333]' : 'bg-[#e4e4e4] border-transparent text-[#666]'}`}
                                        title={win.draft.name || '未命名'}
                                    >
                                        <span className="text-[12px] truncate">{win.draft.name || '未命名'}</span>
                                        <button
                                            type="button"
                                            onClick={(e) => { e.stopPropagation(); closeWindow(win.key); }}
                                            className="w-4 h-4 flex items-center justify-center rounded text-[10px] text-[#888] hover:bg-[#ddd] hover:text-[#333]"
                                            title="关闭"
                                        >✕</button>
                                    </div>
                                );
                            })}
                        </div>
                        <button
                            type="button"
                            onClick={() => setEditorMinimized(true)}
                            className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]"
                            title="最小化"
                        >
                            <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                        </button>
                        <button
                            type="button"
                            onClick={toggleEditorMaximized}
                            className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555]"
                            title={editorMaximized ? '还原' : '最大化'}
                        >
                            {editorMaximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={closeAllWindows}
                            className="shrink-0 w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#555]"
                            title="关闭全部标签"
                        >✕</button>
                    </div>
                    <div className={`flex-1 min-h-0 ${editorNeedsScroll ? 'overflow-y-auto' : 'overflow-y-hidden'} thin-scrollbar p-3`}>
                        <div ref={editorBodyContentRef}>
                            {activeEditorWindow.editorKind === 'software' && activeEditorWindow.wizardStep
                                ? renderSoftwareWizard(activeEditorWindow)
                                : (activeEditorWindow.editorKind === 'software' ? renderSoftwareForm(activeEditorWindow) : renderDetectForm(activeEditorWindow))}
                        </div>
                    </div>
                    {!editorMaximized && (
                        <div
                            onMouseDown={startEditorShellResize}
                            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                            title="调整大小"
                        >
                            <div className="absolute right-1 bottom-1 w-2.5 h-2.5 border-r-2 border-b-2 border-[#999]" />
                        </div>
                    )}
                </div>
            )}

            {minimizedPills && (
                titleBarSlot
                    ? createPortal(minimizedPills, titleBarSlot)
                    : <div className="absolute top-1.5 left-1/2 -translate-x-1/2 z-[3000]">{minimizedPills}</div>
            )}

            {softwareSelectionBox && createPortal(
                <div
                    className="fixed z-[2000002] pointer-events-none border border-[#4a90d9] bg-[#4a90d9]/10"
                    style={{
                        left: softwareSelectionBox.left,
                        top: softwareSelectionBox.top,
                        width: softwareSelectionBox.width,
                        height: softwareSelectionBox.height,
                    }}
                />,
                document.body
            )}

            {ctxMenu && createPortal(
                <div
                    className="fixed z-[2000003] w-[140px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
                    style={{
                        left: Math.min(ctxMenu.x, window.innerWidth - 148),
                        top: Math.min(ctxMenu.y, window.innerHeight - 88),
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    {(ctxMenu.ids || [ctxMenu.record?.id]).length === 1 && (
                        <button
                            type="button"
                            onClick={() => { const r = ctxMenu.record; setCtxMenu(null); openEditor('software', r); }}
                            className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                        >
                            <span className="w-4 h-4 flex items-center justify-center"><RenameIcon className="w-3.5 h-3.5" /></span>
                            编辑
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => {
                            const ids = ctxMenu.ids || [ctxMenu.record.id];
                            setCtxMenu(null);
                            if (ids.length <= 1) {
                                deleteRecord(ctxMenu.record);
                                return;
                            }
                            const records = software.filter((item) => ids.includes(item.id));
                            setPendingDelete({ records });
                        }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 whitespace-nowrap hover:bg-[#4a90d9] hover:text-white"
                    >
                        <span className="w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                        删除{(ctxMenu.ids || []).length > 1 ? `(${ctxMenu.ids.length})` : ''}
                    </button>
                </div>,
                document.body
            )}
            {pendingDelete && createPortal(
                <div
                    className="fixed inset-0 z-[2147483600] bg-black/40 flex items-center justify-center"
                    onMouseDown={() => setPendingDelete(null)}
                >
                    <div
                        className="w-[380px] max-w-[calc(100vw-40px)] bg-white rounded-lg shadow-2xl overflow-hidden"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="px-4 py-3 border-b border-[#e0e0e0] text-[14px] font-semibold text-[#333]">
                            删除软件接口
                        </div>
                        <div className="px-4 py-4 text-[13px] text-[#555] leading-6">
                            确定删除「{pendingDelete.records?.length > 1 ? `选中的 ${pendingDelete.records.length} 个软件接口` : (pendingDelete.record?.name || pendingDelete.records?.[0]?.name || '未命名')}」？
                            {pendingDelete.error && <div className="mt-2 text-[#b03030]">{pendingDelete.error}</div>}
                        </div>
                        <div className="px-4 py-2.5 border-t border-[#e0e0e0] bg-[#fafafa] flex justify-end gap-2">
                            <button onClick={() => setPendingDelete(null)} className="px-4 py-1.5 text-[13px] border border-[#c8c8c8] rounded bg-white">取消</button>
                            <button onClick={confirmDelete} className="px-4 py-1.5 text-[13px] rounded bg-[#d9534f] text-white">删除</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
            {flowPickerOpen && rootRef.current && createPortal(
                <div
                    className="absolute inset-0 z-[2147483606] bg-black/20"
                    onMouseDown={() => setFlowPickerOpen(false)}
                >
                    <div
                        className="absolute bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col"
                        style={{
                            left: flowPickerWin.maximized ? 0 : flowPickerWin.x,
                            top: flowPickerWin.maximized ? 0 : flowPickerWin.y,
                            width: flowPickerWin.maximized ? '100%' : flowPickerWin.w,
                            height: flowPickerWin.maximized ? '100%' : flowPickerWin.h,
                            borderRadius: flowPickerWin.maximized ? 0 : undefined,
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div
                            className="px-3 py-1.5 border-b border-[#e0e0e0] bg-[#f5f5f5] flex items-center gap-2 cursor-move select-none shrink-0"
                            onMouseDown={flowPickerWin.maximized ? undefined : startFlowPickerDrag}
                        >
                            <span className="text-[13px] font-semibold text-[#444] shrink-0">选择命令流程</span>
                            <div className="flex-1 min-w-0 flex items-center gap-1 ml-2" onMouseDown={(e) => e.stopPropagation()}>
                                <input
                                    value={flowSearchInput}
                                    onChange={(e) => setFlowSearchInput(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.preventDefault();
                                            setFlowSearch(flowSearchInput.trim());
                                        }
                                    }}
                                    placeholder="搜索命令流程..."
                                    className="flex-1 min-w-0 h-[24px] px-2 text-[11px] border border-[#d0d0d0] rounded focus:outline-none focus:border-[#4a90d9] bg-white"
                                />
                                <button
                                    type="button"
                                    onClick={() => setFlowSearch(flowSearchInput.trim())}
                                    className="shrink-0 h-[24px] px-2 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff]"
                                >搜索</button>
                            </div>
                            <div className="flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
                                <button type="button" onClick={() => setFlowPickerWin((prev) => ({ ...prev, maximized: !prev.maximized }))} className="w-5 h-5 text-[#888] hover:text-[#333]" title={flowPickerWin.maximized ? '还原' : '最大化'}>{flowPickerWin.maximized ? '❐' : '□'}</button>
                                <button type="button" onClick={() => setFlowPickerOpen(false)} className="w-5 h-5 text-[#888] hover:text-[#333]">✕</button>
                            </div>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 bg-[#f3f4f6]">
                            {flowLoading && <div className="px-2 py-2 text-[11px] text-[#999]">加载中...</div>}
                            {!flowLoading && visibleFlows.length === 0 && (
                                <div className="px-2 py-4 text-[11px] text-[#999] text-center">
                                    {highestFlows.length === 0 ? '暂无命令或流程' : '没有匹配的命令或流程'}
                                </div>
                            )}
                            {!flowLoading && visibleFlows.length > 0 && (
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-1.5">
                                    {visibleFlows.map((record) => (
                                        <button
                                            key={record.id}
                                            type="button"
                                            onClick={() => selectFlow(record)}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setFlowCtxMenu({ x: e.clientX, y: e.clientY, record });
                                            }}
                                            onMouseEnter={(e) => {
                                                if (flowDraggingRef.current) return;
                                                const rect = e.currentTarget.getBoundingClientRect();
                                                setFlowTooltip({
                                                    record,
                                                    left: Math.min(window.innerWidth - 280, rect.left + 8),
                                                    top: Math.min(window.innerHeight - 150, rect.bottom + 4),
                                                });
                                            }}
                                            onMouseLeave={() => setFlowTooltip(null)}
                                            className={`w-full h-[30px] text-left px-2 rounded border flex items-center gap-2 hover:border-[#4a90d9] hover:bg-[#eef5ff] ${pendingFlow?.id === record.id ? 'bg-[#e5f0fa] border-[#4a90d9]' : 'bg-white border-[#e0e0e0]'}`}
                                        >
                                            <span className="flex-1 min-w-0 text-[12px] text-[#333] truncate">{record.name || '未命名'}</span>
                                            {(record.command_type === 'flow' || Array.isArray(record.content_json?.nodes)) ? (
                                                <span className="shrink-0 px-1.5 py-[1px] rounded border text-[10px] bg-[#e2d9ff] text-[#7B61FF] border-[#cdb8ff]">flow</span>
                                            ) : (
                                                <span className="shrink-0 px-1.5 py-[1px] rounded border text-[10px] bg-[#d1fae5] text-[#047857] border-[#6ee7b7]">unit</span>
                                            )}
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                        {!flowPickerWin.maximized && (
                            <div
                                onMouseDown={startFlowPickerResize}
                                className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                                title="调整大小"
                            >
                                <div className="absolute right-1 bottom-1 w-2 h-2 border-r border-b border-[#999]" />
                            </div>
                        )}
                    </div>
                    {flowTooltip && (
                        <div
                            className="fixed z-[2147483602] w-[260px] rounded bg-[#2b2b2b] text-white shadow-xl px-2.5 py-2 text-[11px] pointer-events-none"
                            style={{ left: flowTooltip.left, top: flowTooltip.top }}
                        >
                            <div className="text-[12px] font-semibold truncate">{flowTooltip.record.name || '未命名'}</div>
                            <div className="mt-1 text-[#d0d0d0] truncate">备注：{flowTooltip.record.content_json?.note || flowTooltip.record.note || '无'}</div>
                            <div className="text-[#d0d0d0]">创建：{formatDateTime(flowTooltip.record.created_at)}</div>
                            <div className="text-[#d0d0d0]">更新：{formatDateTime(flowTooltip.record.updated_at)}</div>
                            <div className="text-[#d0d0d0]">大小：{formatContentSize(flowTooltip.record.content_size)}</div>
                        </div>
                    )}
                    {flowCtxMenu && (
                        <div
                            data-flow-ctx-menu
                            className="fixed z-[2147483603] w-[170px] bg-white border border-[#d0d0d0] rounded shadow-xl py-0"
                            style={{
                                left: Math.min(flowCtxMenu.x, window.innerWidth - 180),
                                top: Math.min(flowCtxMenu.y, window.innerHeight - 50),
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            <button
                                type="button"
                                onClick={() => openFlowInWorkspace(flowCtxMenu.record)}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                            >跳转到该命令流程</button>
                        </div>
                    )}
                </div>,
                rootRef.current
            )}
            {registerOpen && !registerMinimized && rootRef.current && createPortal(
                <div
                    className="absolute inset-0 z-[2147483604] bg-black/35 flex items-center justify-center p-4"
                >
                    <div className="w-[720px] max-w-full h-[560px] max-h-[88%] bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden">
                        <div className="h-10 px-3 flex items-center justify-between border-b border-[#e0e0e0] bg-[#f7f7f7] flex-shrink-0">
                            <span className="text-[13px] font-semibold text-[#333]">自动检测</span>
                            <div className="flex items-center gap-1">
                                <button type="button" onClick={() => { setDeepEnvPopup(null); setRegisterMinimized(true); }} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#666]" title="最小化">
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                                </button>
                                <button type="button" onClick={requestCloseRegister} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#666]" title="关闭">✕</button>
                            </div>
                        </div>

                        <div className="flex flex-1 min-h-0">
                            <div className="w-[150px] flex-shrink-0 border-r border-[#e6e6e6] bg-[#fafafa] p-2 flex flex-col gap-1">
                                {[
                                    ['engine', '常用引擎检测'],
                                    ['deep', '深度命令检测'],
                                    ['help', '只检测帮助'],
                                ].map(([id, label]) => (
                                    <button
                                        key={id}
                                        type="button"
                                        onClick={() => setRegisterSection(id)}
                                        className={`w-full text-left px-2.5 py-2 rounded text-[12px] transition-colors flex items-center justify-between gap-1 ${registerSection === id ? 'bg-[#e8f1fb] text-[#2f6fae] font-medium' : 'text-[#666] hover:bg-[#f0f0f0]'}`}
                                    >
                                        <span className="truncate">{label}</span>
                                        {(id === 'engine' ? engineDetect.loading : id === 'deep' ? deepDetect.loading : helpOnlyDetect.loading) && (
                                            <span className="shrink-0 text-[10px] text-[#4a90d9]">
                                                {(id === 'deep' && deepDetect.stopping) || (id === 'help' && helpOnlyDetect.stopping) ? '终止中' : '进行中'}
                                            </span>
                                        )}
                                    </button>
                                ))}
                            </div>

                            <div className="flex-1 min-w-0 min-h-0 overflow-y-auto thin-scrollbar p-3 flex flex-col gap-2">
                                {registerSection === 'deep' ? (
                                    <div className="flex flex-col gap-3">
                                        <div className="flex items-center gap-2">
                                            {deepFlow ? (
                                                <span className="px-1 py-1.5 text-[12px] text-[#666]">已选择命令流程</span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => openFlowPicker('deep')}
                                                    className="px-3 py-1.5 rounded border border-[#4a90d9] bg-[#4a90d9] text-white text-[12px] hover:bg-[#3a7bc8] hover:border-[#3a7bc8]"
                                                >选择命令流程</button>
                                            )}
                                            {deepFlow && (
                                                <div className="relative inline-flex items-center gap-2 max-w-full pl-2.5 pr-7 py-1.5 rounded border border-[#e0e0e0] bg-white min-w-[180px]">
                                                    <span className="min-w-0 truncate text-[12px] text-[#333]" title={deepFlow.name}>{deepFlow.name}</span>
                                                    <span className={`ml-auto shrink-0 px-1.5 py-0.5 rounded border text-[10px] leading-none ${deepFlow.record?.command_type === 'flow' || Array.isArray(deepFlow.record?.content_json?.nodes) ? 'bg-[#f3e8ff] border-[#e9d5ff] text-[#7c3aed]' : 'bg-[#e8f7ee] border-[#c8e6d3] text-[#2f7d4a]'}`}>
                                                        {deepFlow.record?.command_type === 'flow' || Array.isArray(deepFlow.record?.content_json?.nodes) ? 'flow' : 'unit'}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => { setDeepFlow(null); setDeepCommands([]); setDeepChecked({}); setDeepSubSelected({}); setDeepEnvPopup(null); setDeepDetect({ loading: false, error: '', note: '', logs: [], progress: null }); }}
                                                        className="absolute top-0.5 right-0.5 w-4 h-4 flex items-center justify-center rounded text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]"
                                                        title="清除"
                                                    >✕</button>
                                                </div>
                                            )}
                                        </div>

                                        {deepFlow && (
                                            <>
                                                <div className="border border-[#e0e0e0] rounded p-2">
                                                    <div className="text-[11px] text-[#888] mb-1.5">需要检测的主命令</div>
                                                    <div className="flex flex-wrap gap-1 max-h-[120px] overflow-y-auto thin-scrollbar">
                                                        {deepCommands.length === 0 ? (
                                                            <span className="text-[11px] text-[#b03030]">{deepFlow.commands.length ? '已移除全部主命令' : '未找到可检测的主命令'}</span>
                                                        ) : deepCommands.map((command) => (
                                                            <span key={command} className="relative inline-flex items-center pl-1.5 pr-4 py-0.5 rounded bg-[#f3f6f9] border border-[#e0e8ef] text-[11px] font-mono text-[#444]">
                                                                {command}
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setDeepCommands((prev) => prev.filter((item) => item !== command))}
                                                                    className="absolute top-0.5 right-0.5 w-3 h-3 flex items-center justify-center rounded text-[9px] leading-none text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]"
                                                                    title="移除"
                                                                >✕</button>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>

                                                <div className="border border-[#e0e0e0] rounded p-2">
                                                    <div className="text-[11px] text-[#888] mb-1.5">检测环境</div>
                                                    <div className="grid grid-cols-2 gap-1.5">
                                                        {deepEnvironments.map((env) => (
                                                            <div key={env.key} className={`flex items-center gap-2 px-2 py-1.5 rounded border text-[12px] ${env.ready ? 'border-[#e0e0e0] bg-white text-[#333]' : 'border-[#eee] bg-[#f7f7f7] text-[#aaa]'}`}>
                                                                <input
                                                                    type="checkbox"
                                                                    checked={deepChecked[env.key] !== false}
                                                                    disabled={!env.ready}
                                                                    onChange={(e) => setDeepChecked((prev) => ({ ...prev, [env.key]: e.target.checked }))}
                                                                />
                                                                <button type="button" onClick={(e) => openDeepEnvPopup(env, e)} className="flex-1 min-w-0 text-left truncate hover:text-[#2f6fae]">
                                                                    {env.label} <span className="text-[10px] text-[#999]">({deepSubCount(env.key).selected}/{deepSubCount(env.key).total})</span>
                                                                </button>
                                                                <span className={`shrink-0 text-[10px] ${deepEnvStatus(env).cls}`}>{deepEnvStatus(env).label}</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                                <label className="flex items-center gap-2 self-start px-1 py-1 text-[11px] text-[#555] cursor-pointer select-none">
                                                    <input
                                                        type="checkbox"
                                                        checked={deepCheckHelp}
                                                        onChange={(e) => setDeepCheckHelp(e.target.checked)}
                                                    />
                                                    同时检测帮助命令
                                                </label>
                                            </>
                                        )}

                                        {deepDetect.progress && (
                                            <div className="text-[11px] text-[#666]">
                                                {deepDetect.loading ? '检测中' : '检测进度'}：{deepDetect.progress.done}/{deepDetect.progress.total}，已找到 {deepDetect.progress.found || 0} 个命令，新增 {deepDetect.progress.saved || 0} 条
                                            </div>
                                        )}
                                        {deepDetect.logs.length > 0 && (
                                            <div className="h-[190px] overflow-y-auto thin-scrollbar rounded border border-[#2d2d2d] bg-[#1f1f1f] p-2 font-mono text-[10px] leading-5 text-[#c9d6e3]">
                                                {deepDetect.logs.map((line, index) => (
                                                    <div key={`${index}_${line}`} className={line.includes('通过') ? 'text-[#8fd19e]' : line.includes('失败') ? 'text-[#e6a8a8]' : 'text-[#c9d6e3]'}>{line}</div>
                                                ))}
                                            </div>
                                        )}
                                        {deepDetect.error && <div className="text-[11px] text-[#b03030]">{deepDetect.error}</div>}
                                        {deepDetect.note && <div className="text-[11px] text-[#888]">{deepDetect.note}</div>}
                                    </div>
                                ) : registerSection === 'help' ? (
                                    <div className="flex flex-col gap-2">
                                        <div className="text-[11px] text-[#888]">以下软件接口的帮助参数或帮助内容不完整，勾选后自动检测并保存。</div>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setHelpOnlySelected({})}
                                                className="text-[11px] text-[#4a90d9] hover:underline"
                                            >全选</button>
                                            <button
                                                type="button"
                                                onClick={() => setHelpOnlySelected(Object.fromEntries(helpMissingSoftware.map((record) => [record.id, false])))}
                                                className="text-[11px] text-[#999] hover:text-[#333]"
                                            >清空</button>
                                            <span className="ml-auto text-[10px] text-[#999]">
                                                {helpMissingSoftware.filter((record) => helpOnlySelected[record.id] !== false).length}/{helpMissingSoftware.length}
                                            </span>
                                        </div>
                                        <div className="max-h-[230px] overflow-y-auto thin-scrollbar border border-[#e0e0e0] rounded divide-y divide-[#f0f0f0]">
                                            {helpMissingSoftware.length === 0 ? (
                                                <div className="py-6 text-center text-[11px] text-[#999]">所有软件接口的帮助参数和帮助内容都完整</div>
                                            ) : helpMissingSoftware.map((record) => (
                                                <label key={record.id} className="flex items-center gap-2 px-2.5 py-2 text-[11px] hover:bg-[#f7fbff] cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={helpOnlySelected[record.id] !== false}
                                                        onChange={(e) => setHelpOnlySelected((prev) => ({ ...prev, [record.id]: e.target.checked }))}
                                                    />
                                                    <span className="font-medium text-[#333] truncate">{record.name || '未命名'}</span>
                                                    <span className="ml-auto shrink-0 text-[#999] truncate max-w-[180px]" title={activationDetail(record)}>{activationDetail(record)}</span>
                                                    <span className="shrink-0 text-[#999] font-mono">{record.version || '未知'}</span>
                                                </label>
                                            ))}
                                        </div>
                                        {helpOnlyDetect.progress && (
                                            <div className="text-[11px] text-[#666]">
                                                {helpOnlyDetect.loading ? '检测中' : '检测完成'}：{helpOnlyDetect.progress.done}/{helpOnlyDetect.progress.total}，已补全 {helpOnlyDetect.progress.found || 0} 项
                                            </div>
                                        )}
                                        {helpOnlyDetect.logs.length > 0 && (
                                            <div className="h-[140px] overflow-y-auto thin-scrollbar rounded border border-[#2d2d2d] bg-[#1f1f1f] p-2 font-mono text-[10px] leading-5 text-[#c9d6e3]">
                                                {helpOnlyDetect.logs.map((line, index) => (
                                                    <div key={`${index}_${line}`} className={line.includes('未找到') ? 'text-[#e6a8a8]' : 'text-[#c9d6e3]'}>{line}</div>
                                                ))}
                                            </div>
                                        )}
                                        {helpOnlyDetect.error && <div className="text-[11px] text-[#b03030]">{helpOnlyDetect.error}</div>}
                                        {helpOnlyDetect.note && <div className="text-[11px] text-[#888]">{helpOnlyDetect.note}</div>}
                                    </div>
                                ) : registerSection === 'engine' ? (
                                    <div className="flex flex-col gap-2">
                                        <div className="text-[11px] text-[#888]">仅检测当前环境变量 PATH 中的 Python 和 R 引擎，检测到的结果会自动写入软件接口。</div>
                                        {engineDetect.error && <div className="text-[11px] text-[#b03030]">{engineDetect.error}</div>}
                                        {engineDetect.loading ? (
                                            <div className="py-10 text-center text-[12px] text-[#777]">检测中...</div>
                                        ) : engineDetect.engines.length === 0 ? (
                                            <div className="py-10 text-center text-[12px] text-[#999]">点击自动检测开始</div>
                                        ) : (
                                            <div className="border border-[#e0e0e0] rounded overflow-hidden">
                                                <div className="grid grid-cols-[70px_120px_1fr_100px_80px_70px] bg-[#f5f5f5] px-2 py-1.5 text-[11px] text-[#666] border-b border-[#e0e0e0]">
                                                    <span>引擎</span><span>命令</span><span>路径</span><span>版本</span><span>帮助</span><span>状态</span>
                                                </div>
                                                {engineDetect.engines.map((engine) => (
                                                    <div key={engine.id} className="grid grid-cols-[70px_120px_1fr_100px_80px_70px] items-center px-2 py-2 border-b border-[#f0f0f0] last:border-b-0 text-[11px]">
                                                        <span className="font-medium text-[#333]">{engine.label}</span>
                                                        <span className={`font-mono truncate ${engine.found ? 'text-[#2f7d4a]' : 'text-[#aaa]'}`} title={engine.command}>{engine.found ? engine.command : '未找到'}</span>
                                                        <span className="font-mono text-[#555] truncate" title={engine.path}>{engine.path || '-'}</span>
                                                        <span className="font-mono text-[#555] truncate" title={engine.version}>{engine.version || '-'}</span>
                                                        <span className="font-mono text-[#555] truncate" title={(engine.help_commands || []).join(' ')}>{(engine.help_commands || []).join(' ') || '-'}</span>
                                                        <span className={`truncate ${engine.status === '已新增' ? 'text-[#2f7d4a]' : engine.status === '失败' ? 'text-[#b03030]' : 'text-[#888]'}`}>{engine.status || '-'}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                        {engineDetect.note && <div className="text-[11px] text-[#2f7d4a]">{engineDetect.note}</div>}
                                    </div>
                                ) : (
                                    <>
                                        <div className="text-[11px] text-[#999]">测试中，仅用于自动检测已经存在软件接口的版本信息和帮助信息</div>
                                        <div className="relative inline-flex self-start p-0.5 rounded-full bg-[#eef2f6] border border-[#d8e3ee]">
                                            <span className={`absolute top-0.5 bottom-0.5 left-0.5 w-[76px] rounded-full bg-white shadow-sm transition-transform duration-200 ${registerTab === 'text' ? 'translate-x-[78px]' : 'translate-x-0'}`} />
                                            <button
                                                type="button"
                                                onClick={() => setRegisterTab('file')}
                                                className={`relative z-10 w-[76px] py-1 rounded-full text-[12px] transition-colors ${registerTab === 'file' ? 'text-[#2f6fae]' : 'text-[#777]'}`}
                                            >文件导入</button>
                                            <button
                                                type="button"
                                                onClick={() => setRegisterTab('text')}
                                                className={`relative z-10 w-[76px] py-1 rounded-full text-[12px] transition-colors ${registerTab === 'text' ? 'text-[#2f6fae]' : 'text-[#777]'}`}
                                            >文本输入</button>
                                        </div>

                                        {registerTab === 'file' ? (
                                            <div className="flex items-center justify-center py-8">
                                                <button
                                                    type="button"
                                                    onClick={() => registerFileRef.current?.click()}
                                                    className="px-4 py-2 rounded bg-[#4a90d9] hover:bg-[#3a7bc8] text-white text-[12px]"
                                                >选择文件</button>
                                                <input
                                                    ref={registerFileRef}
                                                    type="file"
                                                    accept=".json,.csv,.tsv,.txt,text/plain,application/json"
                                                    onChange={handleRegisterFile}
                                                    className="hidden"
                                                />
                                            </div>
                                        ) : (
                                            <>
                                                <textarea
                                                    value={registerText}
                                                    onChange={(e) => setRegisterText(e.target.value)}
                                                    spellCheck={false}
                                                    className="w-full h-[180px] resize-y rounded border border-[#d8d8d8] bg-white p-2 font-mono text-[11px] text-[#333] outline-none focus:border-[#4a90d9]"
                                                />
                                                <div className="flex justify-end">
                                                    <button
                                                        type="button"
                                                        onClick={importRegisterText}
                                                        disabled={registerImporting || !registerText.trim()}
                                                        className="px-3 py-1.5 rounded bg-[#4a90d9] text-white text-[12px] disabled:opacity-50"
                                                    >{registerImporting ? '导入中...' : '导入登记库'}</button>
                                                </div>
                                            </>
                                        )}

                                        {registerError && <div className="text-[11px] text-[#b03030] whitespace-pre-wrap">{registerError}</div>}
                                        {registerMessage && <div className="text-[11px] text-[#2f7d4a] whitespace-pre-wrap">{registerMessage}</div>}
                                    </>
                                )}
                            </div>
                        </div>

                        <div className="px-3 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-end gap-2 flex-shrink-0">
                            <button type="button" onClick={requestCloseRegister} className="px-3 py-1.5 rounded border border-[#c8c8c8] bg-white text-[12px] text-[#555]">取消</button>
                            <button
                                type="button"
                                onClick={() => {
                                    if (otherDetectionRunning) return;
                                    if (registerSection === 'deep') runDeepDetect();
                                    else if (registerSection === 'help') runHelpOnlyDetect();
                                    else runDefaultEngineDetect();
                                }}
                                disabled={otherDetectionRunning || (registerSection === 'engine' && engineDetect.loading) || (registerSection === 'deep' && deepDetect.stopping) || (registerSection === 'help' && helpOnlyDetect.stopping)}
                                className="px-3 py-1.5 rounded bg-[#4a90d9] text-white text-[12px] disabled:opacity-50"
                            >{otherDetectionRunning
                                ? '检测进行中'
                                : registerSection === 'engine' && engineDetect.loading
                                    ? '检测中...'
                                    : registerSection === 'deep' && deepDetect.loading
                                        ? (deepDetect.stopping ? '终止中...' : '终止')
                                        : registerSection === 'help' && helpOnlyDetect.loading
                                            ? (helpOnlyDetect.stopping ? '终止中...' : '终止')
                                            : '自动检测'}</button>
                        </div>
                    </div>
                    {registerCloseConfirm && (
                        <div className="absolute inset-0 z-[30] bg-black/40 flex items-center justify-center p-4">
                            <div className="w-[360px] bg-white rounded-lg shadow-2xl p-4">
                                <div className="text-[13px] font-semibold text-[#333]">检测正在进行</div>
                                <div className="mt-2 text-[12px] text-[#666] leading-5">关闭窗口会终止当前检测，是否继续？</div>
                                <div className="mt-4 flex items-center justify-end gap-2">
                                    <button type="button" onClick={() => setRegisterCloseConfirm(false)} className="px-3 py-1.5 rounded border border-[#c8c8c8] bg-white text-[12px] text-[#555]">继续检测</button>
                                    <button type="button" onClick={confirmCloseRegister} className="px-3 py-1.5 rounded bg-[#d9534f] text-white text-[12px]">终止并关闭</button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>,
                rootRef.current
            )}
            {deepEnvPopup && registerOpen && !registerMinimized && createPortal(
                <div
                    data-deep-env-popup
                    className="fixed z-[2147483605] w-[300px] max-h-[360px] bg-white border border-[#d0d0d0] rounded-lg shadow-2xl flex flex-col overflow-hidden"
                    style={{ left: deepEnvPopup.x, top: deepEnvPopup.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="px-3 py-2 border-b border-[#eee] flex items-center gap-2">
                        <span className="text-[12px] font-medium text-[#333] truncate">{deepEnvPopup.label}</span>
                        <span className="ml-auto text-[10px] text-[#999]">
                            {(deepSubItems[deepEnvPopup.key] || []).filter((item) => isDeepSubSelected(deepEnvPopup.key, item.id)).length}
                            /{(deepSubItems[deepEnvPopup.key] || []).length}
                        </span>
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 flex flex-col gap-1">
                        {(deepSubItems[deepEnvPopup.key] || []).length === 0 ? (
                            <div className="py-6 text-center text-[11px] text-[#999]">无可用地址</div>
                        ) : (deepSubItems[deepEnvPopup.key] || []).map((item) => (
                            <label key={item.id} className="flex items-center gap-2 px-1.5 py-1 rounded hover:bg-[#f5f9ff] text-[11px] text-[#444] cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={isDeepSubSelected(deepEnvPopup.key, item.id)}
                                    onChange={() => toggleDeepSub(deepEnvPopup.key, item.id)}
                                />
                                <span className="min-w-0 truncate font-mono" title={item.label}>{item.label}</span>
                            </label>
                        ))}
                    </div>
                    <div className="px-2 py-1.5 border-t border-[#eee] flex items-center gap-3">
                        <button type="button" onClick={() => setAllDeepSub(deepEnvPopup.key, true)} className="text-[11px] text-[#4a90d9] hover:underline">全选</button>
                        <button type="button" onClick={() => setAllDeepSub(deepEnvPopup.key, false)} className="text-[11px] text-[#999] hover:text-[#333]">清空</button>
                        <button type="button" onClick={() => setDeepEnvPopup(null)} className="ml-auto text-[11px] text-[#666]">关闭</button>
                    </div>
                </div>,
                rootRef.current
            )}
            {pendingCommandMenu && createPortal(
                <div
                    data-pending-command-menu
                    className="fixed z-[2147483603] w-[180px] bg-white border border-[#d0d0d0] rounded shadow-xl py-0 overflow-hidden"
                    style={{
                        left: Math.min(pendingCommandMenu.x, window.innerWidth - 190),
                        top: Math.min(pendingCommandMenu.y, window.innerHeight - 76),
                    }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => openPendingCommand(pendingCommandMenu.command, false)}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >创建新软件接口</button>
                    <button
                        type="button"
                        onClick={jumpToPendingFlow}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >跳转到命令流程</button>
                </div>,
                document.body
            )}
            {helpModal && rootRef.current && createPortal(
                <div
                    className="absolute inset-0 z-[2147483600] bg-black/30"
                    onMouseDown={() => setHelpModal(null)}
                >
                    <div
                        className="absolute bg-white rounded-lg shadow-2xl overflow-hidden flex flex-col pointer-events-auto"
                        style={{
                            left: helpWin.maximized ? 0 : helpWin.x,
                            top: helpWin.maximized ? 0 : helpWin.y,
                            width: helpWin.maximized ? '100%' : helpWin.w,
                            height: helpWin.maximized ? '100%' : helpWin.h,
                            borderRadius: helpWin.maximized ? 0 : undefined,
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div
                            className="px-4 py-2.5 border-b border-[#e0e0e0] flex items-center gap-3 cursor-move select-none shrink-0"
                            onMouseDown={helpWin.maximized ? undefined : startHelpDrag}
                        >
                            <span className="text-[14px] font-semibold text-[#333]">{helpModal.name} · 帮助</span>
                            {helpModal.version && <span className="text-[11px] text-[#999]">v{String(helpModal.version).replace(/^v/i, '')}</span>}
                            <span className="text-[11px] text-[#888] font-mono">{helpModal.command}</span>
                            <div className="ml-auto flex items-center gap-1" onMouseDown={(e) => e.stopPropagation()}>
                                <button
                                    type="button"
                                    onClick={() => setHelpWin((prev) => ({ ...prev, maximized: !prev.maximized }))}
                                    className="w-5 h-5 text-[#888] hover:text-[#333]"
                                    title={helpWin.maximized ? '还原' : '最大化'}
                                >{helpWin.maximized ? '❐' : '□'}</button>
                                <button type="button" onClick={() => setHelpModal(null)} className="w-5 h-5 text-[#888] hover:text-[#333]">✕</button>
                            </div>
                        </div>
                        {helpModal.commands?.length > 0 && (
                            <div className="px-4 py-1.5 border-b border-[#e5e5e5] bg-[#fafafa] flex flex-wrap items-center gap-1">
                                {helpModal.commands.map((command) => (
                                    <button
                                        key={command}
                                        type="button"
                                        onClick={() => switchHelpCommand(command)}
                                        className={`px-2 py-0.5 rounded border text-[11px] font-mono ${helpModal.command === command ? 'bg-[#e5f0fa] border-[#4a90d9] text-[#2f6fae]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9]'}`}
                                    >{command}{helpRefreshing[command] ? ' 检测中...' : ''}</button>
                                ))}
                            </div>
                        )}
                        <div className="flex-1 min-h-0 flex bg-[#fcfcfc]">
                            <aside className="w-[180px] shrink-0 border-r border-[#e5e5e5] bg-[#fafafa] overflow-y-auto p-2">
                                <button
                                    type="button"
                                    onClick={() => scrollHelpEdge('top')}
                                    className={`block w-full text-left px-2 py-1 rounded text-[11px] ${helpTocActive === 'top' ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'text-[#444] hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                                >Top</button>
                                {helpHeadings.length > 0 ? helpHeadings.map((heading) => (
                                    <button
                                        key={`${heading.index}-${heading.text}`}
                                        type="button"
                                        onClick={() => scrollToHelpHeading(heading.index)}
                                        className={`block w-full text-left px-2 py-1 rounded text-[11px] truncate ${heading.primary ? 'font-semibold text-[#222]' : 'font-normal text-[#777]'} ${helpTocActive === heading.index ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                                        style={{ paddingLeft: 8 + heading.level * 10 }}
                                        title={heading.text}
                                    >{heading.text}</button>
                                )) : (
                                    <div className="px-2 py-1 text-[11px] text-[#aaa]">无小标题</div>
                                )}
                                <button
                                    type="button"
                                    onClick={() => scrollHelpEdge('bottom')}
                                    className={`mt-2 block w-full text-left px-2 py-1 rounded text-[11px] ${helpTocActive === 'bottom' ? 'bg-[#e5f0fa] text-[#2f6fae]' : 'text-[#444] hover:bg-[#eef5ff] hover:text-[#4a90d9]'}`}
                                >Bottom</button>
                            </aside>
                            <div
                                ref={helpBodyRef}
                                className="flex-1 min-h-0 overflow-auto p-3 select-text cursor-text"
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    setHelpMenu({
                                        x: e.clientX,
                                        y: e.clientY,
                                        selected: window.getSelection()?.toString() || '',
                                        all: stripAnsi(helpModal.output),
                                    });
                                }}
                            >
                            {helpModal.loading && <div className="text-[12px] text-[#888]">正在获取帮助...</div>}
                            {!helpModal.loading && helpModal.error && (
                                <div className="text-[12px] text-[#b03030] mb-2">{helpModal.error}</div>
                            )}
                            {!helpModal.loading && helpModal.output && (() => {
                                const lines = helpLines;
                                const navHeadingMap = new Map(helpHeadings.map((heading) => [heading.index, heading]));
                                return (
                                    <div className="text-[12px] leading-5 font-mono whitespace-pre" style={{ tabSize: 8 }}>
                                        {lines.map((line, index) => {
                                            const trimmed = line.trim();
                                            const indent = (line.match(/^\s*/) || [''])[0].length;
                                            const navHeading = navHeadingMap.get(index);
                                            const isUsage = /^(usage|USAGE)\b/.test(trimmed);
                                            const isDecorated = /^[*#=]{2,}\s+/.test(trimmed);
                                            const isHeader = !isUsage && (
                                                isDecorated
                                                || (/^[A-Z]/.test(trimmed) && /^(options?|commands?|arguments?|flags?|parameters?|examples?|description|synopsis|notes?|environment|files?)\b/i.test(trimmed))
                                                || (/^[A-Z][A-Z0-9 _/-]{2,}:?$/.test(trimmed) && trimmed.length <= 40)
                                            );
                                            const isOption = /^\s*-{1,2}[A-Za-z0-9?]/.test(line);
                                            const isColon = trimmed.startsWith(':');
                                            let cls = 'text-[#333]';
                                            if (navHeading) cls = navHeading.primary ? 'text-[#222] font-semibold' : 'text-[#666]';
                                            else if (isUsage) cls = 'text-[#2f7d4a] font-bold';
                                            else if (isHeader) cls = 'text-[#1f5f99] font-bold';
                                            else if (isOption) cls = 'text-[#3f7fbf] font-semibold';
                                            else if (isColon) cls = 'text-[#7a5aa0] font-semibold';
                                            else if (indent >= 4) cls = 'text-[#999]';
                                            else if (indent >= 1) cls = 'text-[#666]';
                                            const flash = helpFlashLine === index ? 'bg-[#fff2b8]' : '';
                                            if (isOption) {
                                                const m = line.match(/^(\s*)(-{1,2}\S+)(.*)$/);
                                                if (m) {
                                                    return (
                                                        <div key={index} ref={(el) => { helpLineRefs.current[index] = el; }} className={`transition-colors duration-500 ${flash}`}>
                                                            <span className="text-[#3f7fbf] font-semibold">{m[1]}{m[2]}</span>
                                                            <span className="text-[#777]">{m[3]}</span>
                                                        </div>
                                                    );
                                                }
                                            }
                                            return <div key={index} ref={(el) => { helpLineRefs.current[index] = el; }} className={`transition-colors duration-500 ${cls} ${flash}`}>{line || ' '}</div>;
                                        })}
                                    </div>
                                );
                                /*
                                const sections = parseHelpSections(helpModal.output);
                                const hasEntries = sections.some((section) => section.entries.length > 0);
                                if (helpRawMode || !hasEntries) {
                                    return <pre className="text-[12px] leading-5 font-mono text-[#333] whitespace-pre">{stripAnsi(helpModal.output)}</pre>;
                                }
                                return (
                                    <div className="flex flex-col gap-4">
                                        {sections.map((section, sectionIndex) => {
                                            const labelCounts = section.entries.reduce((map, entry) => {
                                                const key = entry.label.trim();
                                                map.set(key, (map.get(key) || 0) + 1);
                                                return map;
                                            }, new Map());
                                            const tagText = (entry) => {
                                                const repeated = (labelCounts.get(entry.label.trim()) || 0) > 1;
                                                if (!repeated) return entry.label;
                                                const short = entry.desc.replace(/\s+/g, ' ').trim();
                                                return short ? (short.length > 52 ? `${short.slice(0, 52)}…` : short) : entry.label;
                                            };
                                            const chunks = [];
                                            for (let i = 0; i < section.entries.length; i += 10) {
                                                chunks.push(section.entries.slice(i, i + 10));
                                            }
                                            const large = section.entries.length >= 10;
                                            const activeEntry = section.entries.find((entry, index) => helpActive === `${sectionIndex}:${index}`);
                                            return (
                                                <section key={`${section.title}-${sectionIndex}`}>
                                                    <div className="text-[12px] font-semibold text-[#555] border-b border-[#e5e5e5] pb-1 mb-1.5 flex items-center gap-2">
                                                        <span>{section.title}</span>
                                                        <span className="text-[10px] font-normal text-[#aaa]">{section.entries.length} 项</span>
                                                    </div>
                                                    {large ? (
                                                        <div className="flex gap-3 items-start">
                                                            <div className="flex gap-2 items-start overflow-x-auto flex-1 min-w-0 pb-1">
                                                                {chunks.map((chunk, chunkIndex) => (
                                                                    <div key={chunkIndex} className="w-[168px] shrink-0 flex flex-col gap-1">
                                                                        {chunk.map((entry, entryIndex) => {
                                                                            const index = chunkIndex * 10 + entryIndex;
                                                                            const key = `${sectionIndex}:${index}`;
                                                                            return (
                                                                                <button
                                                                                    key={key}
                                                                                    type="button"
                                                                                    onClick={() => setHelpActive(key)}
                                                                                    title={entry.desc}
                                                                                    className={`text-left px-2 py-1 rounded border text-[11px] truncate font-mono ${helpActive === key ? 'bg-[#e5f0fa] border-[#4a90d9] text-[#2f6fae]' : 'bg-white border-[#e0e0e0] text-[#555] hover:border-[#4a90d9]'}`}
                                                                                >
                                                                                    {tagText(entry)}
                                                                                </button>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                            <div className="w-[300px] shrink-0 border border-[#e0e0e0] rounded bg-white p-2 max-h-[360px] overflow-auto">
                                                                {activeEntry ? (
                                                                    <>
                                                                        <div className="text-[12px] font-semibold text-[#3f7fbf] font-mono break-all">{activeEntry.label}</div>
                                                                        <div className="text-[12px] text-[#444] leading-5 whitespace-pre-wrap mt-1.5">{activeEntry.desc}</div>
                                                                    </>
                                                                ) : (
                                                                    <div className="text-[11px] text-[#999]">点击左侧标签查看说明</div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    ) : (
                                                        <div className="flex flex-col">
                                                            {section.entries.map((entry, entryIndex) => {
                                                                const key = `${sectionIndex}:${entryIndex}`;
                                                                const isLong = entry.desc.length > 120;
                                                                const expanded = !!helpExpanded[key];
                                                                return (
                                                                    <div key={key} className="flex gap-3 items-start py-1 border-b border-[#f0f0f0] last:border-0">
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => setHelpExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                                                                            className="w-[180px] shrink-0 text-left text-[11px] font-mono text-[#3f7fbf] break-all"
                                                                        >
                                                                            {tagText(entry)}
                                                                        </button>
                                                                        <div className="flex-1 min-w-0 text-[12px] text-[#444] leading-5">
                                                                            <span className="whitespace-pre-wrap">{isLong && !expanded ? `${entry.desc.slice(0, 120)}…` : entry.desc}</span>
                                                                            {isLong && (
                                                                                <button
                                                                                    type="button"
                                                                                    onClick={() => setHelpExpanded((prev) => ({ ...prev, [key]: !prev[key] }))}
                                                                                    className="ml-1 text-[10px] text-[#4a90d9] hover:underline"
                                                                                >{expanded ? '收起' : '展开'}</button>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}
                                                    {section.lines.some((line) => line.trim()) && (
                                                        <pre className="text-[12px] leading-5 font-mono text-[#333] whitespace-pre mt-1">{section.lines.join('\n').trim()}</pre>
                                                    )}
                                                </section>
                                            );
                                        })}
                                    </div>
                                );
                                */
                            })()}
                            {!helpModal.loading && !helpModal.output && !helpModal.error && (
                                <div className="text-[12px] text-[#888]">没有帮助输出</div>
                            )}
                        </div>
                        </div>
                        <div className="px-4 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 min-w-0">
                                <button
                                    type="button"
                                    onClick={refreshAllHelp}
                                    disabled={Object.keys(helpRefreshing).length > 0}
                                    className="px-2 py-1 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-50"
                                >重新检测</button>
                                <span className="text-[10px] text-[#999] truncate">
                                    上次更新：{helpModal.updatedAt ? formatDateTime(helpModal.updatedAt) : '未知'}
                                </span>
                            </div>
                            <button type="button" onClick={() => setHelpModal(null)} className="px-4 py-1.5 text-[12px] border border-[#c8c8c8] rounded bg-white shrink-0">关闭</button>
                        </div>
                        {!helpWin.maximized && (
                            <div
                                onMouseDown={startHelpResize}
                                className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                                title="调整大小"
                            >
                                <div className="absolute right-1 bottom-1 w-2 h-2 border-r border-b border-[#999]" />
                            </div>
                        )}
                    </div>
                </div>,
                rootRef.current
            )}
            {helpMenu && createPortal(
                <div
                    data-help-context-menu
                    className="fixed z-[2147483601] min-w-[150px] bg-white border border-[#d0d0d0] rounded shadow-lg py-0 text-[12px]"
                    style={{ left: helpMenu.x, top: helpMenu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    {helpMenu.selected && (
                        <button
                            type="button"
                            onClick={async () => { await window.electronAPI.clipboardWriteText(helpMenu.selected); setHelpMenu(null); }}
                            className="block w-full text-left px-3 py-1.5 text-[#333] hover:bg-[#eef5ff]"
                        >复制选中内容</button>
                    )}
                    <button
                        type="button"
                        onClick={async () => { await window.electronAPI.clipboardWriteText(helpMenu.all); setHelpMenu(null); }}
                        className="block w-full text-left px-3 py-1.5 text-[#333] hover:bg-[#eef5ff]"
                    >复制全部帮助</button>
                </div>,
                document.body
            )}
        </div>
    );

    function renderSoftwareWizard(win) {
        const d = win.draft;
        const step = Number(win.wizardStep) || 1;
        const ac = d.activation_config || {};
        const stepDefs = (d.activation_type === 'r' || d.activation_type === 'python')
            ? [[1, '环境'], [5, '备注']]
            : [[1, '环境'], [2, '命令'], [5, '备注']];
        const inContainer = d.activation_type === 'docker' || d.activation_type === 'apptainer';
        const rRoots = (rData?.items || []).filter((it) => it.item_type === 'root' && it.source_root);
        const rRoot = d.activation_type === 'r'
            ? (rRoots.find((it) => it.source_root === ac.rscript || it.info?.env_name === ac.rscript) || rRoots[0] || null)
            : null;
        const pythonRoots = (pythonData?.items || []).filter((it) => it.item_type === 'root' && it.source_root);
        const pythonRoot = d.activation_type === 'python'
            ? (pythonRoots.find((it) => it.source_root === ac.python || it.info?.env_name === ac.python) || pythonRoots[0] || null)
            : null;
        const go = (next) => updateWindow(win.key, {
            wizardStep: next,
            wizardMaxStep: Math.max(Number(win.wizardMaxStep) || 1, next),
            message: '',
        });
        const condaRootForStep = ac.conda_root || visibleCondaPaths[0] || '';
        const condaEnvMissing = d.activation_type === 'conda' && (!String(ac.env || '').trim() || !condaRootForStep);
        const condaPathState = condaPathStatus[condaRootForStep];
        const condaInvalid = d.activation_type === 'conda' && !win.editing && !!condaPathState && !condaPathState.checking && !condaPathState.found;
        const dockerRootForStep = ac.docker_root || dockerPaths[0] || '';
        const dockerInvalid = d.activation_type === 'docker' && !win.editing && !dockerPathStatus[dockerRootForStep]?.found;
        const dockerImageMissing = d.activation_type === 'docker' && !win.editing && !String(ac.image || '').trim();
        const apptainerRootForStep = (ac.apptainer_bin && visibleApptainerPaths.includes(ac.apptainer_bin))
            ? ac.apptainer_bin
            : (visibleApptainerPaths[0] || '');
        const apptainerState = apptainerPathStatus[apptainerRootForStep];
        const apptainerInvalid = d.activation_type === 'apptainer' && !win.editing
            && (!apptainerRootForStep || (!!apptainerState && !apptainerState.checking && !apptainerState.found));
        const apptainerImageMissing = d.activation_type === 'apptainer' && !win.editing && !String(ac.image || '').trim();
        const pythonState = ac.python ? pythonPathStatus[ac.python] : null;
        const pythonMissing = d.activation_type === 'python' && !win.editing && !ac.python;
        const pythonInvalid = d.activation_type === 'python' && !win.editing && !!ac.python && !!pythonState && !pythonState.checking && !pythonState.found;
        const rState = ac.rscript ? rPathStatus[ac.rscript] : null;
        const rMissing = d.activation_type === 'r' && !win.editing && !ac.rscript;
        const rInvalid = d.activation_type === 'r' && !win.editing && !!ac.rscript && !!rState && !rState.checking && !rState.found;
        const moduleInvalid = d.activation_type === 'module' && !win.editing && !moduleEngineStatus.checking && !moduleEngineStatus.found;
        const effectiveMaxStep = (condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing || pythonMissing || pythonInvalid || rMissing || rInvalid || moduleInvalid)
            ? 1
            : (Number(win.wizardMaxStep) || 1);
        const step1BlockedTitle = condaEnvMissing ? '请先选择 Conda 环境'
            : condaInvalid ? 'Conda 地址无效'
                : dockerInvalid ? '请先选择有效的 Docker 地址'
                    : dockerImageMissing ? '请先选择 Docker 镜像'
                        : apptainerInvalid ? 'Apptainer 不可用'
                            : apptainerImageMissing ? '请先选择 SIF 镜像'
                                : pythonMissing ? '请先选择 Python 解释器'
                                    : pythonInvalid ? 'Python 解释器不可用'
                                        : rMissing ? '请先选择 R 解释器'
                                            : rInvalid ? 'R 解释器不可用'
                                                : moduleInvalid ? '未检测到 module 引擎' : '';
        const finishStep2 = () => {
            const address = String(d.address || '').trim();
            if (!String(d.name || '').trim()) {
                updateWindow(win.key, { message: '请输入命令名' });
                return;
            }
            if (!win.editing && !win.wizardProbe?.found) {
                updateWindow(win.key, { message: '请先检测软件命令是否存在' });
                return;
            }
            updateWindow(win.key, {
                draft: { ...d, address },
                wizardStep: 5,
                wizardMaxStep: Math.max(Number(win.wizardMaxStep) || 1, 5),
                message: '',
            });
        };

        return (
            <div className="flex flex-col gap-3">
                <div className="flex items-center">
                    {stepDefs.map(([s, label], idx) => {
                        const done = step > s || s < effectiveMaxStep;
                        const current = step === s;
                        const reachable = s <= effectiveMaxStep;
                        return (
                            <div
                                key={s}
                                onClick={() => { if (!current && reachable) go(s); }}
                                title={reachable && !current ? `跳转到${label}` : ''}
                                className={`relative h-[34px] flex items-center pl-4 pr-4 text-[13px] font-medium -ml-1 first:ml-0 ${reachable && !current ? 'cursor-pointer' : ''}`}
                                style={{
                                    clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)',
                                    background: current ? '#4a90d9' : done ? '#d7e8fa' : '#ececec',
                                    color: current ? '#fff' : done ? '#2f6aa8' : '#999',
                                    minWidth: 72,
                                    zIndex: stepDefs.length - idx,
                                }}
                            >
                                <span className="ml-1">{done ? '✓ ' : ''}{label}</span>
                            </div>
                        );
                    })}
                </div>

                {step === 1 && (
                    <div className="flex flex-col gap-2">
                        <div className="text-[12px] text-[#666]">软件来自哪里</div>
                        {renderActivationFields(win, ac)}
                    </div>
                )}

                {step === 2 && (
                    <div className="flex flex-col gap-2">
                        <div className="grid grid-cols-[80px_minmax(0,1fr)] gap-x-2 gap-y-2 items-center">
                            <label className="text-[12px] text-[#666]">命令名</label>
                            <input
                                autoFocus
                                value={d.name}
                                onChange={(e) => patchDraft(win.key, { name: e.target.value })}
                                className="siw-input font-mono"
                                placeholder="如 blastp、mafft、bwa"
                            />
                            {d.activation_type === 'conda' && (
                                <>
                                    <label className="text-[12px] text-[#666]">命令来源</label>
                                    <select
                                        value={ac.command_source || 'auto'}
                                        onChange={(e) => patchAc(win.key, 'command_source', e.target.value)}
                                        className="siw-input"
                                    >
                                        <option value="auto">自动（Conda 优先，其次系统 PATH）</option>
                                        <option value="conda">仅 Conda 环境</option>
                                    </select>
                                </>
                            )}
                            <label className="text-[12px] text-[#666]">可执行目录</label>
                            <input
                                value={d.address}
                                onChange={(e) => patchDraft(win.key, { address: e.target.value })}
                                className="siw-input font-mono"
                                placeholder="可选，如 /opt/blast/bin；留空使用 PATH"
                            />
                        </div>
                        <div className="text-[11px] text-[#999]">
                            填实际命令名，不能包含空格或斜线；目录留空时从系统 PATH 查找。
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                disabled={win.wizardProbing}
                                onClick={() => probeWizard(win)}
                                className="px-2 py-1 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                            >{win.wizardProbing ? '检测中...' : (win.wizardProbe ? '重新检测' : '检测命令是否存在')}</button>
                            {win.wizardProbe && (
                                <span className={`text-[11px] ${win.wizardProbe.found ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>
                                    {win.wizardProbe.found
                                        ? `检测通过：${win.wizardProbe.target || d.address || d.name}`
                                        : (win.wizardProbe.message || '地址不存在')}
                                    {win.wizardProbe.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                </span>
                            )}
                        </div>
                    </div>
                )}

                {step === 5 && (
                    <div className="flex flex-col gap-2">
                        <div className="text-[12px] text-[#666]">确认并保存</div>
                        <div className="border border-[#e0e0e0] rounded bg-[#fafafa] px-2 py-1.5 text-[12px] text-[#444] flex flex-col gap-2 select-text">
                            <div className="flex flex-col gap-1">
                                <div className="text-[12px] font-semibold text-[#555]">环境</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">运行环境</span>
                                    <span className="flex-1 break-all">{ACTIVATION_OPTIONS.find(([v]) => v === d.activation_type)?.[1] || d.activation_type}</span>
                                </div>
                                {d.activation_type === 'docker' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Docker 地址</span>
                                            <span className="flex-1 font-mono break-all">{ac.docker_root || ac.docker || dockerPaths[0] || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">镜像</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">容器挂载</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'conda' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Conda 地址</span>
                                            <span className="flex-1 font-mono break-all">{ac.conda_root || '自动检测'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">环境名</span>
                                            <span className="flex-1 font-mono break-all">{ac.env || '未选择'}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'module' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Module</span>
                                            <span className="flex-1 font-mono break-all">{ac.module || '未填写'}</span>
                                        </div>
                                        {moduleUsePaths.length > 0 && (
                                            <div className="flex gap-2">
                                                <span className="w-[72px] text-[#888] shrink-0">module use</span>
                                                <span className="flex-1 font-mono break-all">{moduleUsePaths.join('\n')}</span>
                                            </div>
                                        )}
                                    </>
                                )}
                                {(d.activation_type === 'apptainer') && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">启动引擎</span>
                                            <span className="flex-1 font-mono break-all">{ac.apptainer_bin || visibleApptainerPaths[0] || 'apptainer'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">镜像</span>
                                            <span className="flex-1 font-mono break-all">{ac.image || '未选择'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">容器挂载</span>
                                            <span className="flex-1 font-mono break-all">
                                                {(Array.isArray(ac.container_mounts) && ac.container_mounts.length ? ac.container_mounts : ['/data']).join(', ')}
                                            </span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'python' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">解释器</span>
                                            <span className="flex-1 font-mono break-all">{ac.python || pythonRoot?.source_root || 'python3'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Python 版本</span>
                                            <span className="flex-1 font-mono break-all">{pythonRoot?.info?.python_version || '未知'}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'r' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">Rscript</span>
                                            <span className="flex-1 font-mono break-all">{ac.rscript || rRoot?.source_root || 'Rscript'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">R 版本</span>
                                            <span className="flex-1 font-mono break-all">{rRoot?.info?.r_version || '未知'}</span>
                                        </div>
                                    </>
                                )}
                                {d.activation_type === 'direct' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">进入环境</span>
                                        <span className="flex-1 font-mono break-all">{ac.env_command || '未填写'}</span>
                                    </div>
                                )}
                            </div>

                            <div className="border-t border-[#e5e5e5] pt-1 flex flex-col gap-1">
                                <div className="text-[12px] font-semibold text-[#555]">命令</div>
                                <div className="flex gap-2">
                                    <span className="w-[72px] text-[#888] shrink-0">命令名</span>
                                    <span className="flex-1 font-mono break-all">{d.name || '未填写'}</span>
                                </div>
                                {d.activation_type === 'conda' && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">命令来源</span>
                                        <span className="flex-1 break-all">
                                            {ac.command_source === 'conda' ? '仅 Conda 环境' : '自动（Conda 优先）'}
                                        </span>
                                    </div>
                                )}
                                {!inContainer && d.address && (
                                    <div className="flex gap-2">
                                        <span className="w-[72px] text-[#888] shrink-0">可执行目录</span>
                                        <span className="flex-1 font-mono break-all">{d.address}</span>
                                    </div>
                                )}
                                {d.activation_type !== 'r' && d.activation_type !== 'python' && (
                                    <>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">{inContainer ? '容器内路径' : '实际路径'}</span>
                                            <span className="flex-1 font-mono break-all">{win.wizardProbe?.target || (d.address ? `${d.address.replace(/[\\/]+$/, '')}/${d.name}` : d.name) || '未检测'}</span>
                                        </div>
                                        <div className="flex gap-2">
                                            <span className="w-[72px] text-[#888] shrink-0">检测</span>
                                            <span className={`flex-1 ${win.wizardProbe?.found ? 'text-[#2f7d4a]' : 'text-[#888]'}`}>
                                                {win.wizardProbe
                                                    ? (win.wizardProbe.found ? '通过' : '未通过')
                                                    : '未重新检测'}
                                                {win.wizardProbe?.checkedAt ? ` · ${win.wizardProbe.checkedAt}` : ''}
                                            </span>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                        <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center border-t border-[#e5e5e5] pt-2">
                            <label className="text-[12px] text-[#666]">版本</label>
                            <div className="flex items-center gap-2 min-w-0">
                                <input
                                    value={d.version || ''}
                                    onChange={(e) => patchDraft(win.key, { version: e.target.value, version_source: 'manual' })}
                                    className="siw-input flex-1"
                                    placeholder="可手动填写，或点击自动检测"
                                />
                                <button
                                    type="button"
                                    disabled={win.versionProbing || !String(d.name || '').trim()}
                                    onClick={() => detectVersion(win)}
                                    className="shrink-0 px-2 py-1 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                                >{win.versionProbing ? '检测中...' : (win.versionProbeFailed ? '自动检测失败，请手动填写' : '自动检测')}</button>
                            </div>
                            <label className="text-[12px] text-[#666]">帮助参数</label>
                            <div className="flex flex-col gap-1 min-w-0">
                                {getHelpCommands(d).length > 0 && (
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {getHelpCommands(d).map((command) => (
                                            <span key={command} className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-[#cfe0f2] bg-[#f5f9ff] text-[11px] font-mono text-[#3f7fbf]">
                                                {command}
                                                <button
                                                    type="button"
                                                    onClick={() => removeHelpCommand(win, command)}
                                                    className="text-[#999] hover:text-[#b03030]"
                                                    title="删除"
                                                >×</button>
                                            </span>
                                        ))}
                                        {!win.helpAdding && (
                                            <button
                                                type="button"
                                                onClick={() => updateWindow(win.key, { helpAdding: true, helpNewCommand: '' })}
                                                className="text-[11px] text-[#4a90d9] hover:underline"
                                            >+ 添加帮助参数</button>
                                        )}
                                    </div>
                                )}
                                {win.helpAdding ? (
                                    <div className="flex items-center gap-2 min-w-0 min-h-[26px]">
                                        <input
                                            autoFocus
                                            value={win.helpNewCommand || ''}
                                            onChange={(e) => updateWindow(win.key, { helpNewCommand: e.target.value })}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    addHelpCommand(win);
                                                }
                                                if (e.key === 'Escape') {
                                                    e.preventDefault();
                                                    updateWindow(win.key, { helpAdding: false, helpNewCommand: '' });
                                                }
                                            }}
                                            placeholder="如 -h、--help、help view -h；<空> 代表裸命令"
                                            className="siw-input font-mono flex-1 min-w-0"
                                        />
                                        <button type="button" onClick={() => addHelpCommand(win)} className="shrink-0 text-[11px] text-[#4a90d9] hover:underline">添加</button>
                                        <button type="button" onClick={() => updateWindow(win.key, { helpAdding: false, helpNewCommand: '' })} className="shrink-0 text-[11px] text-[#999] hover:text-[#333]">取消</button>
                                    </div>
                                ) : getHelpCommands(d).length === 0 ? (
                                    <div className="flex items-center min-w-0 min-h-[26px]">
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { helpAdding: true, helpNewCommand: '' })}
                                            className="text-[11px] text-[#4a90d9] hover:underline"
                                        >+ 添加帮助参数</button>
                                    </div>
                                ) : null}
                            </div>
                        </div>
                        <label className="text-[12px] text-[#666]">备注</label>
                        <textarea
                            value={d.note || ''}
                            onChange={(e) => patchDraft(win.key, { note: e.target.value })}
                            rows={2}
                            className="siw-input resize-none"
                            style={{ height: 'auto', padding: '4px 6px' }}
                            placeholder="可选备注"
                        />
                    </div>
                )}

                <div className="sticky bottom-0 z-20 -mx-3 -mb-3 px-3 pb-2 pt-2 bg-[#f7f7f7] flex items-center gap-2 border-t border-[#ddd]">
                    {win.draft.id && (
                        <button
                            type="button"
                            onClick={() => deleteWindow(win)}
                            className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]"
                        >删除</button>
                    )}
                    {win.saveError && (
                        <span className="min-w-0 max-w-[260px] truncate text-[11px] text-[#b03030]" title={win.saveError}>{win.saveError}</span>
                    )}
                    <div className="ml-auto flex items-center gap-2">
                    {step > 1 && (
                        <button
                            type="button"
                            onClick={() => {
                                if (step === 5) go((d.activation_type === 'r' || d.activation_type === 'python') ? 1 : 2);
                                else go(step - 1);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded border bg-white"
                        >上一步</button>
                    )}
                    {step === 1 && (
                        <button
                            type="button"
                            disabled={condaEnvMissing || condaInvalid || dockerInvalid || dockerImageMissing || apptainerInvalid || apptainerImageMissing || pythonMissing || pythonInvalid || rMissing || rInvalid || moduleInvalid}
                            title={step1BlockedTitle}
                            onClick={() => {
                                if (condaEnvMissing) {
                                    updateWindow(win.key, { message: '请先选择 Conda 环境' });
                                    return;
                                }
                                if (condaInvalid) {
                                    updateWindow(win.key, { message: 'Conda 地址无效' });
                                    return;
                                }
                                if (apptainerInvalid) {
                                    updateWindow(win.key, { message: 'Apptainer 不可用' });
                                    return;
                                }
                                if (apptainerImageMissing) {
                                    updateWindow(win.key, { message: '请先选择 SIF 镜像' });
                                    return;
                                }
                                if (dockerInvalid) {
                                    updateWindow(win.key, { message: '请先选择有效的 Docker 地址' });
                                    return;
                                }
                                if (dockerImageMissing) {
                                    updateWindow(win.key, { message: '请先选择 Docker 镜像' });
                                    return;
                                }
                                if (pythonMissing) {
                                    updateWindow(win.key, { message: '请先选择 Python 解释器' });
                                    return;
                                }
                                if (pythonInvalid) {
                                    updateWindow(win.key, { message: 'Python 解释器不可用' });
                                    return;
                                }
                                if (rMissing) {
                                    updateWindow(win.key, { message: '请先选择 R 解释器' });
                                    return;
                                }
                                if (rInvalid) {
                                    updateWindow(win.key, { message: 'R 解释器不可用' });
                                    return;
                                }
                                if (moduleInvalid) {
                                    updateWindow(win.key, { message: '未检测到 module 引擎' });
                                    return;
                                }
                                go((d.activation_type === 'r' || d.activation_type === 'python') ? 5 : 2);
                            }}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >下一步</button>
                    )}
                    {step === 2 && (
                        <button
                            type="button"
                            disabled={!String(d.name || '').trim() || (!win.editing && !win.wizardProbe?.found)}
                            onClick={finishStep2}
                            title={!win.editing && !win.wizardProbe?.found ? '请先检测命令是否存在' : ''}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                        >下一步</button>
                    )}
                    {step === 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">完成并保存</button>
                    )}
                    {step !== 5 && (
                        <button type="button" onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white">保存</button>
                    )}
                    <button type="button" onClick={() => closeWindow(win.key)} className="px-3 py-1.5 text-[12px] rounded border bg-white">取消</button>
                    </div>
                </div>
            </div>
        );
    }

    function renderSoftwareForm(win) {
        const d = win.draft;
        const ac = d.activation_config || {};
        return (
            <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center">
                    <label className="text-[12px] text-[#666]">命令名</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input font-mono" />
                    <label className="text-[12px] text-[#666]">可执行目录</label>
                    <input value={d.address} onChange={(e) => patchDraft(win.key, { address: e.target.value })} className="siw-input font-mono" placeholder="留空则使用 PATH" />
                    <label className="text-[12px] text-[#666]">备注</label>
                    <input value={d.note} onChange={(e) => patchDraft(win.key, { note: e.target.value })} className="siw-input" />
                </div>

                {renderActivationFields(win, ac)}

                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">保存</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">删除</button>
                    {win.message && <span className="text-[12px] text-[#666] ml-auto">{win.message}</span>}
                </div>
            </div>
        );
    }

    function renderDetectForm(win) {
        const d = win.draft;
        const cc = d.check_config || {};
        return (
            <div className="flex flex-col gap-3">
                <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-2 items-center">
                    <label className="text-[12px] text-[#666]">名称</label>
                    <input value={d.name} onChange={(e) => patchDraft(win.key, { name: e.target.value })} className="siw-input" />
                    <label className="text-[12px] text-[#666]">描述</label>
                    <input value={d.description} onChange={(e) => patchDraft(win.key, { description: e.target.value })} className="siw-input" />
                </div>
                {renderCheckFields(win, cc)}
                <div className="flex items-center gap-2 border-t border-[#ddd] pt-2">
                    <button onClick={() => saveWindow(win)} className="px-3 py-1.5 text-[12px] rounded bg-[#7B61FF] text-white">保存</button>
                    <button onClick={() => deleteWindow(win)} className="px-3 py-1.5 text-[12px] rounded border border-[#e6c8c8] text-[#b03030] bg-[#fff5f5]">删除</button>
                    {win.message && <span className="text-[12px] text-[#666] ml-auto">{win.message}</span>}
                </div>
            </div>
        );
    }

    function renderActivationFields(win, ac) {
        const d = win.draft;
        const condaItems = condaData?.items || [];
        const condaDisplayRoot = ac.conda_root || visibleCondaPaths[0] || '';
        const condaPathOptions = Array.from(new Set([
            ...(ac.conda_root ? [ac.conda_root] : []),
            ...visibleCondaPaths,
        ]));
        const condaRootItem = condaItems.find((it) => it.item_type === 'root' && (
            it.source_root === condaDisplayRoot
            || (condaDisplayRoot.startsWith('~') && it.source_root.endsWith(condaDisplayRoot.slice(1)))
        ));
        const condaEnvs = condaItems.filter((it) => it.item_type === 'env' && (
            condaRootItem ? it.source_root === condaRootItem.source_root : it.source_root === condaDisplayRoot
        ));
        const dockerDisplayRoot = ac.docker_root || dockerPaths[0] || '';
        const apptainerImages = (sifData?.items || [])
            .filter((it) => it.item_type === 'root' && it.source_root)
            .map((it) => it.source_root);
        const apptainerDisplayRoot = (ac.apptainer_bin && visibleApptainerPaths.includes(ac.apptainer_bin))
            ? ac.apptainer_bin
            : (visibleApptainerPaths[0] || '');
        return (
            <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
                <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-2 gap-y-1.5 items-center">
                    <label className="text-[12px] text-[#666]">运行环境</label>
                    <div className="flex gap-2">
                        <select
                            value={d.activation_type}
                            onChange={(e) => {
                                const nextType = e.target.value;
                                const previousName = String(d.name || '').trim();
                                patchDraft(win.key, { activation_type: nextType });
                                if (nextType === 'r') {
                                    patchDraft(win.key, { name: 'Rscript' });
                                } else if (nextType === 'python') {
                                    patchDraft(win.key, { name: 'python3' });
                                } else if (previousName) {
                                    patchDraft(win.key, { name: previousName });
                                }
                                if ((nextType === 'docker' || nextType === 'apptainer')
                                    && !(Array.isArray(ac.container_mounts) ? ac.container_mounts.length : ac.container_mounts)) {
                                    patchAc(win.key, 'container_mounts', ['/data']);
                                }
                            }}
                            className="siw-input w-full min-w-0"
                        >
                            {ACTIVATION_OPTIONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                        {d.activation_type === 'python_module' && <input value={ac.module || ''} onChange={(e) => patchAc(win.key, 'module', e.target.value)} className="siw-input flex-1" placeholder="Python 模块名" />}
                    </div>

                    {d.activation_type === 'direct' && (
                        <>
                            <label className="text-[12px] text-[#666]">进入环境命令</label>
                            <textarea
                                value={ac.env_command || ''}
                                onChange={(e) => patchAc(win.key, 'env_command', e.target.value)}
                                rows={3}
                                className="siw-input resize-none font-mono"
                                style={{ height: 'auto', padding: '4px 6px' }}
                                placeholder="如 source /etc/profile && conda activate bioinfo"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                                <button
                                    type="button"
                                    disabled={win.envProbing || !String(ac.env_command || '').trim()}
                                    onClick={() => probeDirectEnv(win)}
                                    className="px-2 py-1 text-[12px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white hover:bg-[#eef5ff] disabled:opacity-60"
                                >{win.envProbing ? '检测中...' : (win.envProbe ? '重新检测' : '检测环境')}</button>
                                {win.envProbe && !win.envProbing && (
                                    <span className={`text-[11px] ${win.envProbe.found ? 'text-[#2f7d4a]' : 'text-[#b03030]'}`}>
                                        {win.envProbe.found ? '环境命令可用' : (win.envProbe.message || '环境命令不可用')}
                                        {win.envProbe.checkedAt ? ` · ${win.envProbe.checkedAt}` : ''}
                                    </span>
                                )}
                            </div>
                        </>
                    )}

                    {d.activation_type === 'conda' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Conda 地址</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {condaPathOptions.map((path) => {
                                            const selected = condaDisplayRoot === path;
                                            const st = condaPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (condaConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => {
                                                        if (condaDisplayRoot !== path) patchAc(win.key, 'env', '');
                                                        patchAc(win.key, 'conda_root', path);
                                                        patchAc(win.key, 'conda', `${path.replace(/\/$/, '')}/bin/conda`);
                                                    }}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removeCondaPath(win, path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {condaPathOptions.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未配置地址</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { condaAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={() => recheckCondaPath(condaDisplayRoot)}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.condaAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={win.condaNewPath || ''}
                                                onChange={(e) => updateWindow(win.key, { condaNewPath: e.target.value })}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addCondaPath(win); }}
                                                className="siw-input w-[180px] shrink-0 font-mono"
                                                placeholder="添加 Conda 根目录"
                                            />
                                            <button type="button" onClick={() => addCondaPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { condaAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666]">环境</span>
                                <select
                                    value={ac.env || ''}
                                    onChange={(e) => {
                                        const envName = e.target.value;
                                        if (condaDisplayRoot && !ac.conda_root) {
                                            patchAc(win.key, 'conda_root', condaDisplayRoot);
                                            patchAc(win.key, 'conda', `${condaDisplayRoot.replace(/\/$/, '')}/bin/conda`);
                                        }
                                        patchAc(win.key, 'env', envName);
                                    }}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                    disabled={!condaDisplayRoot || condaData?.loading}
                                >
                                    <option value="">{condaData?.loading ? '检测中...' : '选择 Conda 环境'}</option>
                                    {ac.env && !condaEnvs.some((env) => env.name === ac.env) && (
                                        <option value={ac.env}>{ac.env}（已保存）</option>
                                    )}
                                    {condaEnvs.map((env) => (
                                        <option key={env.env_path || env.id} value={env.name}>{env.name}</option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                    {condaData?.loading ? '正在检测环境...' : (condaEnvs.length ? `${condaEnvs.length} 个环境` : '未检测到环境')}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => scanConda('conda')}
                                    className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                >刷新</button>
                            </div>
                        </div>
                    )}
                    {d.activation_type === 'python' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <PathManagerBar
                                title="Python 引擎"
                                embedded
                                addButtonClass="text-[11px] text-[#4a90d9] hover:underline"
                                defaults={visiblePythonDefaults}
                                extra={pythonExtra}
                                statusMap={pythonPathStatus}
                                showValidStatus
                                activeItem={{ source_root: ac.python || '' }}
                                onTogglePath={(p) => {
                                    patchAc(win.key, 'python', p);
                                    patchDraft(win.key, { name: p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'python3' });
                                }}
                                onAdd={async (p) => {
                                    const ok = await addPath('python', p);
                                    if (!ok) return false;
                                    await loadPathConfig('python');
                                    await scanConda('python');
                                    return true;
                                }}
                                onRemove={async (p) => {
                                    const ok = await removePath('python', p);
                                    if (!ok) return false;
                                    await loadPathConfig('python');
                                    await scanConda('python');
                                    return true;
                                }}
                                onRefresh={recheckPythonEngines}
                                refreshLabel="重新检测"
                            />
                        </div>
                    )}

                    {d.activation_type === 'r' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <PathManagerBar
                                title="R 引擎"
                                embedded
                                addButtonClass="text-[11px] text-[#4a90d9] hover:underline"
                                defaults={visibleRDefaults}
                                extra={rExtra}
                                statusMap={rPathStatus}
                                showValidStatus
                                activeItem={{ source_root: ac.rscript || '' }}
                                onTogglePath={(p) => patchAc(win.key, 'rscript', p)}
                                onAdd={async (p) => {
                                    const ok = await addPath('r', p);
                                    if (!ok) return false;
                                    await loadPathConfig('r');
                                    await scanConda('r');
                                    return true;
                                }}
                                onRemove={async (p) => {
                                    const ok = await removePath('r', p);
                                    if (!ok) return false;
                                    await loadPathConfig('r');
                                    await scanConda('r');
                                    return true;
                                }}
                                onRefresh={recheckREngines}
                                refreshLabel="重新检测"
                            />
                        </div>
                    )}

                    {d.activation_type === 'module' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666]">引擎</span>
                                <span className="px-1.5 py-0.5 rounded border text-[11px] bg-white border-[#d8d8d8] text-[#444]">
                                    module
                                </span>
                                <span className={`px-1 rounded text-[9px] ${moduleEngineStatus.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : moduleEngineStatus.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                    {moduleEngineStatus.checking ? '检测中' : moduleEngineStatus.found ? '有效' : '无效'}
                                </span>
                            </div>
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666] mt-1.5">module use</span>
                                <div className="flex-1 min-w-0 flex flex-wrap items-center gap-1 rounded border border-[#d8d8d8] bg-white px-1.5 py-1">
                                    {moduleUsePaths.map((path) => (
                                        <span key={path} className="inline-flex items-center gap-1 max-w-full px-1.5 py-0.5 rounded bg-[#edf4fb] border border-[#cfe0f2] text-[11px] text-[#3f6f9f]">
                                            <span className="truncate font-mono" title={path}>{path}</span>
                                            <button
                                                type="button"
                                                onClick={() => removeModuleUseTag(win, path)}
                                                className="shrink-0 text-[#7a9cbd] hover:text-[#b03030]"
                                                title="移除"
                                            >✕</button>
                                        </span>
                                    ))}
                                    <input
                                        value={win.moduleUseNew || ''}
                                        onChange={(e) => updateWindow(win.key, { moduleUseNew: e.target.value })}
                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addModuleUseTag(win); } }}
                                        className="flex-1 min-w-[140px] border-0 outline-none bg-transparent px-1 py-0.5 text-[11px] font-mono text-[#444]"
                                        placeholder="添加 modulefiles 路径，回车确认"
                                    />
                                    <button
                                        type="button"
                                        onClick={() => addModuleUseTag(win)}
                                        className="shrink-0 px-1.5 py-0.5 rounded border border-[#cfe0f2] text-[11px] text-[#3f7fbf] hover:bg-[#eef5ff]"
                                    >添加</button>
                                </div>
                            </div>
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666]">Module</span>
                                <select
                                    value={ac.module || ''}
                                    onChange={(e) => patchAc(win.key, 'module', e.target.value)}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                    disabled={moduleLoading || (!win.editing && !moduleEngineStatus.found && !moduleEngineStatus.checking)}
                                >
                                    <option value="">{moduleLoading ? '读取模块中...' : '选择 Environment Module'}</option>
                                    {ac.module && !modulePackages.some((pkg) => (
                                        (pkg.version && pkg.version !== '无版本' ? `${pkg.name}/${pkg.version}` : pkg.name) === ac.module
                                    )) && (
                                        <option value={ac.module}>{ac.module}（已保存）</option>
                                    )}
                                    {modulePackages.map((pkg) => {
                                        const value = pkg.version && pkg.version !== '无版本' ? `${pkg.name}/${pkg.version}` : pkg.name;
                                        return <option key={value} value={value}>{value}</option>;
                                    })}
                                </select>
                                <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                    {moduleEngineStatus.checking
                                        ? '检测 module 引擎...'
                                        : (modulePackageError || `${modulePackages.length} 个模块`)}
                                </span>
                            </div>
                        </div>
                    )}

                    {d.activation_type === 'apptainer' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Apptainer</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1 min-w-0">
                                        {visibleApptainerPaths.map((path) => {
                                            const selected = apptainerDisplayRoot === path;
                                            const st = apptainerPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (apptainerConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => patchAc(win.key, 'apptainer_bin', path)}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removePath('apptainer', path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {visibleApptainerPaths.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未检测到 apptainer / singularity</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { apptainerAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={recheckAllApptainer}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.apptainerAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={win.apptainerNewPath || ''}
                                                onChange={(e) => updateWindow(win.key, { apptainerNewPath: e.target.value })}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addApptainerPath(win); }}
                                                className="siw-input w-[200px] shrink-0 font-mono"
                                                placeholder="apptainer / singularity 或绝对路径"
                                            />
                                            <button type="button" onClick={() => addApptainerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { apptainerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666]">镜像</span>
                                <select
                                    value={ac.image || ''}
                                    onChange={(e) => patchAc(win.key, 'image', e.target.value)}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                >
                                    <option value="">{sifData?.loading ? '读取镜像中...' : '选择 SIF 镜像'}</option>
                                    {ac.image && !apptainerImages.includes(ac.image) && (
                                        <option value={ac.image}>{ac.image.split('/').pop() || ac.image}</option>
                                    )}
                                    {apptainerImages.map((img) => (
                                        <option key={img} value={img}>{img.split('/').pop() || img}</option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                    {apptainerImages.length ? `${apptainerImages.length} 个镜像` : '未检测到镜像'}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => scanConda('sif')}
                                    className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                >刷新</button>
                                <button
                                    type="button"
                                    onClick={() => updateWindow(win.key, { sifAdding: true })}
                                    className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                >＋ 目录</button>
                            </div>
                            {win.sifAdding && (
                                <div className="flex flex-wrap items-center gap-1 pl-[90px]">
                                    <input
                                        autoFocus
                                        value={win.sifNewPath || ''}
                                        onChange={(e) => updateWindow(win.key, { sifNewPath: e.target.value })}
                                        onKeyDown={(e) => { if (e.key === 'Enter') addSifDir(win); }}
                                        className="siw-input w-[220px] shrink-0 font-mono"
                                        placeholder="SIF 镜像目录，如 /opt/images"
                                    />
                                    <button type="button" onClick={() => addSifDir(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                    <button type="button" onClick={() => updateWindow(win.key, { sifAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                </div>
                            )}
                        </div>
                    )}
                    {d.activation_type === 'docker' && (
                        <div className="col-span-2 flex flex-col gap-1.5 min-w-0 border-t border-[#eee] pt-1.5">
                            <div className="flex items-start gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666] pt-1">Docker 地址</span>
                                <div className="flex-1 min-w-0 flex flex-col gap-1">
                                    <div className="flex flex-wrap items-center gap-1">
                                        {dockerPaths.map((path) => {
                                            const selected = dockerDisplayRoot === path;
                                            const st = dockerPathStatus[path]
                                                || (selected && win.editing && d.check_status === 'ok' ? { found: true, checkedAt: d.last_checked_at } : undefined);
                                            const removable = (dockerConfig?.extra || []).includes(path);
                                            return (
                                                <div
                                                    key={path}
                                                    role="button"
                                                    tabIndex={0}
                                                    onClick={() => {
                                                        patchAc(win.key, 'docker_root', path);
                                                        patchAc(win.key, 'docker', path);
                                                        patchAc(win.key, 'image', '');
                                                    }}
                                                    title={`${path} · ${st?.checking ? '检测中' : st?.found ? '有效' : '无效'}${st?.checkedAt ? ` · ${new Date(st.checkedAt).toLocaleString()}` : ''}${!st?.found && st?.message ? ` · ${st.message}` : ''}`}
                                                    className={`group shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-mono cursor-pointer ${selected ? 'bg-[#eef5ff] border-[#4a90d9] text-[#4a90d9]' : 'bg-white border-[#d8d8d8] text-[#666] hover:border-[#4a90d9]'}`}
                                                >
                                                    <span className="max-w-[120px] truncate">{path.split('/').filter(Boolean).pop() || path}</span>
                                                    <span className={`px-1 rounded text-[9px] ${st?.found ? 'bg-[#e8f7ee] text-[#2f7d4a]' : st?.checking ? 'bg-[#f2f2f2] text-[#888]' : 'bg-[#fdecec] text-[#b03030]'}`}>
                                                        {st?.checking ? '检测中' : st?.found ? '有效' : '无效'}
                                                    </span>
                                                    {removable && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => { e.stopPropagation(); removeDockerPath(win, path); }}
                                                            className="opacity-0 group-hover:opacity-100 text-[12px] text-[#b03030] shrink-0"
                                                            title="删除此地址"
                                                        >×</button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                        {dockerPaths.length === 0 && <span className="shrink-0 text-[11px] text-[#999] whitespace-nowrap">未检测到 docker</span>}
                                        <button
                                            type="button"
                                            onClick={() => updateWindow(win.key, { dockerAdding: true })}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap"
                                        >＋ 添加</button>
                                        <button
                                            type="button"
                                            onClick={() => recheckDockerPath(dockerDisplayRoot, win)}
                                            className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#d8d8d8] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap"
                                        >重新检测</button>
                                    </div>
                                    {win.dockerAdding && (
                                        <div className="flex flex-wrap items-center gap-1">
                                            <input
                                                autoFocus
                                                value={dockerNewPath}
                                                onChange={(e) => setDockerNewPath(e.target.value)}
                                                onKeyDown={(e) => { if (e.key === 'Enter') addDockerPath(win); }}
                                                className="siw-input w-[180px] shrink-0 font-mono"
                                                placeholder="添加 docker 路径"
                                            />
                                            <button type="button" onClick={() => addDockerPath(win)} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border border-[#4a90d9] text-[#4a90d9] bg-white whitespace-nowrap">确定</button>
                                            <button type="button" onClick={() => updateWindow(win.key, { dockerAdding: false })} className="shrink-0 px-1.5 py-0.5 text-[11px] rounded border bg-white whitespace-nowrap">取消</button>
                                        </div>
                                    )}
                                </div>
                            </div>

                            <div className="flex items-center gap-2 min-w-0">
                                <span className="w-[104px] shrink-0 text-[12px] text-[#666]">镜像</span>
                                <select
                                    value={ac.image || ''}
                                    onChange={(e) => {
                                        patchAc(win.key, 'image', e.target.value);
                                        updateWindow(win.key, { dockerImageMessage: '' });
                                    }}
                                    className="siw-input flex-1 min-w-0 w-auto"
                                    disabled={dockerLoading || !dockerPaths.length}
                                >
                                    <option value="">{dockerLoading ? '读取镜像中...' : '选择 Docker 镜像'}</option>
                                    {dockerImages.map((img) => (
                                        <option key={`${img.name}:${img.version}:${img.build || ''}`} value={`${img.name}:${img.version}`}>
                                            {img.name}:{img.version}
                                        </option>
                                    ))}
                                </select>
                                <span className="ml-auto shrink-0 text-[11px] text-[#999] whitespace-nowrap">
                                    {dockerLoading ? '检测中...' : (dockerImages.length ? `${dockerImages.length} 个镜像` : '未检测到镜像')}
                                </span>
                            </div>
                            {win.dockerImageMessage && (
                                <div className="text-[11px] text-[#b03030] break-all">{win.dockerImageMessage}</div>
                            )}
                        </div>
                    )}

                    {(d.activation_type === 'docker' || d.activation_type === 'apptainer') && (
                        <>
                            <label className="text-[12px] text-[#666]">容器挂载路径</label>
                            <input
                                value={((Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(',')).filter(Boolean).length
                                    ? (Array.isArray(ac.container_mounts) ? ac.container_mounts : String(ac.container_mounts || '').split(','))
                                    : ['/data']).filter(Boolean).join(', ')}
                                onChange={(e) => patchAc(win.key, 'container_mounts', e.target.value.split(',').map((s) => s.trim()).filter(Boolean))}
                                className="siw-input font-mono"
                                placeholder="/data, /work"
                            />
                        </>
                    )}
                </div>
            </div>
        );
    }

    function renderCheckFields(win, cc) {
        const d = win.draft;
        return (
            <div className="border border-[#ddd] rounded-lg p-1.5 bg-white">
                <div className="grid grid-cols-[82px_1fr] gap-x-2 gap-y-1.5 items-center">
                    <label className="text-[12px] text-[#666]">检测方式</label>
                    <div className="flex gap-2">
                        <select value={d.check_method} onChange={(e) => patchDraft(win.key, { check_method: e.target.value })} className="siw-input w-[170px] shrink-0">
                            <option value="command">执行命令</option>
                            <option value="python">Python 模块</option>
                        </select>
                        {d.check_method === 'python' && <input value={cc.python_module || ''} onChange={(e) => patchCc(win.key, 'python_module', e.target.value)} className="siw-input flex-1" placeholder="Python 模块名" />}
                    </div>

                    <label className="text-[12px] text-[#666]">帮助命令</label>
                    <input
                        value={cc.help_command || ''}
                        onChange={(e) => patchCc(win.key, 'help_command', e.target.value)}
                        className="siw-input font-mono"
                        placeholder="如 --help，后续可一键显示格式化帮助"
                        title="用于后续一键查看帮助信息"
                    />

                    <label className="text-[12px] text-[#666]">检测参数</label>
                    <input value={cc.args || ''} onChange={(e) => patchCc(win.key, 'args', e.target.value)} className="siw-input" placeholder="如 --version" />

                    <label className="text-[12px] text-[#666]">解析方式</label>
                    <div className="flex items-center gap-2">
                        <select value={cc.parse_mode || 'regex'} onChange={(e) => patchCc(win.key, 'parse_mode', e.target.value)} className="siw-input w-[90px]">
                            <option value="regex">正则</option>
                            <option value="rowcol">行列</option>
                        </select>
                        <span className="text-[11px] text-[#888]">超时</span>
                        <input type="number" value={d.check_timeout_ms || 8000} onChange={(e) => patchDraft(win.key, { check_timeout_ms: Number(e.target.value) })} className="siw-input w-[76px]" />
                        <span className="text-[11px] text-[#888]">ms</span>
                    </div>

                    {(cc.parse_mode || 'regex') === 'regex' ? (
                        <>
                            <label className="text-[12px] text-[#666]">版本正则</label>
                            <input value={cc.regex || ''} onChange={(e) => patchCc(win.key, 'regex', e.target.value)} className="siw-input font-mono" placeholder="如 version\\s+([0-9.]+)" />
                        </>
                    ) : (
                        <>
                            <label className="text-[12px] text-[#666]">分隔符</label>
                            <input value={cc.separator || ''} onChange={(e) => patchCc(win.key, 'separator', e.target.value)} className="siw-input" placeholder="留空=空格" />
                            <label className="text-[12px] text-[#666]">行 / 列</label>
                            <div className="flex gap-2">
                                <input value={cc.row || ''} onChange={(e) => patchCc(win.key, 'row', e.target.value)} className="siw-input w-16" placeholder="行" />
                                <input value={cc.column || ''} onChange={(e) => patchCc(win.key, 'column', e.target.value)} className="siw-input w-16" placeholder="列" />
                            </div>
                        </>
                    )}
                </div>
            </div>
        );
    }
}
