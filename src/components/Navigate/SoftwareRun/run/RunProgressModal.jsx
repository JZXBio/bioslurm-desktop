import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../i18n';
import ConfirmDialog from '../../SoftwareBase/shared/ConfirmDialog';
import { FolderIcon } from '../../../icons/FileTypes';
import { NewFileIcon } from '../../../icons/ContextMenu';
import { SoftwareCommandIcon, SoftwareFlowIcon, ExtractorIcon, RouteSplitIcon, RouteMergeIcon } from '../../../icons/Navigate';
import { WarningIcon } from '../../../icons/System';

function localizeLogicalPath(value, translate) {
    const text = String(value || '');
    const match = text.match(/^merge\s*\/\s*/i);
    if (match) return `${translate('statusCodes.mergePrefix')} / ${text.slice(match[0].length)}`;
    return text;
}


function ExternalFileManagerIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 1024 1024" className={className} fill="currentColor" aria-hidden="true">
            <path d="M1024 0v417.185185l-151.703704-151.703704-417.185185 417.185186-113.777778-113.777778L758.518519 151.703704l-151.703704-151.703704h417.185185z m-113.777778 455.111111l113.777778 113.777778v379.259259a75.851852 75.851852 0 0 1-75.851852 75.851852H75.851852a75.851852 75.851852 0 0 1-75.851852-75.851852V75.851852a75.851852 75.851852 0 0 1 75.851852-75.851852h379.259259l113.777778 113.777778H113.777778v796.444444h796.444444V455.111111z" />
        </svg>
    );
}

const STATUS_KEY = {
    queued: 'queued', preparing: 'preparing', running: 'running', pausing: 'pausing', paused: 'paused',
    resuming: 'resuming', canceling: 'canceling', canceled: 'canceled', completed: 'completed', failed: 'failed',
    unknown: 'unknown', starting: 'starting', pending: 'pending', skipped: 'skipped', deleted: 'deleted',
};

const STATUS_CLASS = {
    running: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]',
    starting: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]',
    completed: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]',
    failed: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]',
    canceled: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]',
    deleted: 'bg-[#f2f2f2] text-[#999] border-[#e0e0e0] line-through',
    paused: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]',
    pending: 'bg-[#f5f5f5] text-[#888] border-[#e5e5e5]',
    skipped: 'bg-[#f7f7f7] text-[#999] border-[#e8e8e8]',
};

const HIDDEN_STEP_FILES = ['step.json', 'inputs.json', 'children.json', 'flow.json'];

const TASK_AUX_FILES = [
    { name: 'cmd.sh', labelKey: 'runProgressFiles.aux.cmdLabel', descKey: 'runProgressFiles.aux.cmdDesc', group: 'shell' },
    { name: 'stdout.log', label: 'stdout', descKey: 'runProgressFiles.aux.stdoutDesc', group: 'shell' },
    { name: 'stderr.log', label: 'stderr', descKey: 'runProgressFiles.aux.stderrDesc', group: 'shell' },
    { name: 'placeholders.json', labelKey: 'runProgressFiles.aux.placeholdersLabel', descKey: 'runProgressFiles.aux.placeholdersDesc', group: 'flow' },
    { name: 'status.json', labelKey: 'runProgressFiles.aux.statusLabel', descKey: 'runProgressFiles.aux.statusDesc', group: 'flow' },
    { name: 'outputs.json', labelKey: 'runProgressFiles.aux.outputsLabel', descKey: 'runProgressFiles.aux.outputsDesc', group: 'flow' },
    { name: 'decision.json', labelKey: 'runProgressFiles.decisionLabel', group: 'detail' },
];


function buildParentTaskTree(tasks, translate) {
    const nodes = new Map();
    for (const task of tasks) {
        const label = task.kind === 'flow'
            ? (task.flowName || String(task.logical_path || '').split(' / ').filter(Boolean).pop() || task.node_id || task.id)
            : String(task.logical_path || task.node_id || '').split(' / ').filter(Boolean).pop() || task.node_id || task.id;
        nodes.set(task.task_key, {
            key: task.task_key,
            label,
            task,
            tasks: task.kind === 'flow' ? [] : [task],
            children: [],
        });
    }
    const roots = [];
    for (const node of nodes.values()) {
        const parent = node.task.parentTaskKey ? nodes.get(node.task.parentTaskKey) : null;
        if (parent) parent.children.push(node);
        else roots.push(node);
    }
    const countTasks = (node) => node.tasks.length + node.children.reduce((sum, child) => sum + countTasks(child), 0);
    const aggregateStatus = (node) => {
        const statuses = [
            ...node.tasks.map((task) => task.status),
            ...node.children.map((child) => child.status),
        ].filter(Boolean);
        if (node.task?.kind === 'flow' && node.task.status) return node.task.status;
        if (statuses.includes('failed')) return 'failed';
        if (statuses.some((status) => status === 'running' || status === 'starting')) return 'running';
        if (statuses.length > 0 && statuses.every((status) => ['completed', 'skipped'].includes(status))) return 'completed';
        if (statuses.includes('canceled')) return 'canceled';
        return 'pending';
    };
    const assign = (items) => {
        for (const node of items) {
            assign(node.children);
            node.count = countTasks(node);
            node.status = aggregateStatus(node);
        }
    };
    assign(roots);
    return roots;
}

function buildLogicalTaskTree(tasks, translate) {
    if ((tasks || []).some((task) => task.kind === 'flow')) {
        return buildParentTaskTree(tasks, translate);
    }
    const roots = [];
    for (const task of tasks) {
        const raw = String(task.logical_path || task.node_id || '').trim();
        const parts = raw.split(' / ').filter(Boolean);
        if (!parts.length) parts.push(raw || task.id);
        let level = roots;
        let key = '';
        parts.forEach((segment, index) => {
            key = key ? `${key} / ${segment}` : segment;
            const label = index === 0 && segment.toLowerCase() === 'merge'
                ? translate('statusCodes.mergePrefix')
                : segment;
            let node = level.find((item) => item.key === key);
            if (!node) {
                node = { key, label, tasks: [], children: [] };
                level.push(node);
            }
            if (index === parts.length - 1) node.tasks.push(task);
            level = node.children;
        });
    }
    const countTasks = (node) => node.tasks.length + node.children.reduce((sum, child) => sum + countTasks(child), 0);
    const aggregateStatus = (node) => {
        const statuses = [
            ...node.tasks.map((task) => task.status),
            ...node.children.map((child) => child.status),
        ].filter(Boolean);
        if (statuses.includes('failed')) return 'failed';
        if (statuses.some((status) => status === 'running' || status === 'starting')) return 'running';
        if (statuses.length > 0 && statuses.every((status) => ['completed', 'skipped'].includes(status))) return 'completed';
        if (statuses.includes('canceled')) return 'canceled';
        return 'pending';
    };
    const assignCounts = (nodes) => {
        for (const node of nodes) {
            assignCounts(node.children);
            node.count = countTasks(node);
            node.status = aggregateStatus(node);
        }
    };
    assignCounts(roots);
    return roots;
}

function flattenLogicalTaskTree(nodes, collapsedPaths) {
    const rows = [];
    const walk = (items, depth) => {
        for (const node of items) {
            if (node.children.length > 0) {
                rows.push({ type: 'group', key: node.key, label: node.label, depth, count: node.count, status: node.status, task: node.task || null });
                if (collapsedPaths.has(node.key)) continue;
            }
            for (const task of node.tasks) {
                rows.push({ type: 'task', task, label: node.label, depth: node.children.length > 0 ? depth + 1 : depth });
            }
            if (node.children.length > 0) walk(node.children, depth + 1);
        }
    };
    walk(nodes, 0);
    return rows;
}

function Badge({ status }) {
    const { t } = useTranslation();
    return (
        <span className={`inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap ${STATUS_CLASS[status] || STATUS_CLASS.pending}`}>
            {STATUS_KEY[status] ? t(`runProgress.statuses.${STATUS_KEY[status]}`) : status}
        </span>
    );
}



function truncateSummary(value, max = 90) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return text.length > max ? `${text.slice(0, max)}…` : text;
}

function lastNonEmptyLine(text) {
    const lines = String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    return lines.length ? lines[lines.length - 1] : '';
}

function summarizePlaceholders(text) {
    try {
        const data = JSON.parse(String(text || ''));
        const pairs = Array.isArray(data)
            ? data.map((item) => [item?.name ?? item?.key ?? '', item?.value ?? item?.text ?? ''])
            : Object.entries(data || {});
        if (!pairs.length) return '-';
        const shown = pairs.slice(0, 3).map(([name, value]) => {
            const valueText = value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
            return truncateSummary(`${name}=${valueText}`, 36);
        }).filter(Boolean);
        const extra = pairs.length > 3 ? ` +${pairs.length - 3}` : '';
        return truncateSummary(shown.join('  ') + extra, 100) || '-';
    } catch {
        return truncateSummary(lastNonEmptyLine(text)) || '-';
    }
}

function summarizeOutputs(text) {
    try {
        const data = JSON.parse(String(text || ''));
        const entries = Array.isArray(data)
            ? data.map((value, index) => [String(index + 1), value])
            : Object.entries(data || {});
        if (!entries.length) return '-';
        const shown = entries.slice(0, 2).map(([key, value]) => {
            const valueText = value && typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
            return truncateSummary(`${key}: ${valueText}`, 42);
        });
        return truncateSummary(`${entries.length} · ${shown.join('  ')}`, 100) || '-';
    } catch {
        return truncateSummary(lastNonEmptyLine(text)) || '-';
    }
}

function parseAuxFiles(text) {
    const sections = {};
    let current = '';
    for (const line of String(text || '').split(/\r?\n/)) {
        const marker = line.match(/^@@BIOSLURM_FILE:(.+)$/);
        if (marker) {
            current = marker[1].trim();
            sections[current] = '';
            continue;
        }
        if (current) sections[current] += `${line}\n`;
    }
    return sections;
}



function buildTaskFallbackSummary(task, splitTask) {
    if (!task) return null;
    const hasStarted = !!task.started_at
        || !!task.finished_at
        || task.exit_code != null
        || ['running', 'starting', 'completed', 'failed', 'canceled'].includes(task.status);
    if (!hasStarted) return null;
    const branchNo = Number(task.branch_no) || Number(splitTask?.branch_no) || 0;
    const branchValue = String(task.branch_value || splitTask?.branch_value || '');
    let decision = null;
    if (task.kind === 'branch' && branchNo > 0) {
        decision = { kind: 'branch', branchNo, value: branchValue, matched: true, judgment: null };
    } else if (task.kind === 'merge') {
        decision = { kind: 'merge', active: task.status === 'completed', branchNo, value: branchValue };
    } else if (task.kind === 'extractor') {
        decision = { kind: 'extractor', sourceKey: '', sourcePreview: branchValue, outputCount: 0, outputs: {} };
    }
    return {
        status: task.status || '',
        startedAt: task.started_at,
        finishedAt: task.finished_at,
        attempt: task.attempt,
        pid: null,
        exitCode: task.exit_code ?? null,
        error: task.error || '',
        decision,
    };
}

function summarizeCommand(command, auxFiles) {
    const lines = String(auxFiles?.['cmd.sh'] || '').split(/\r?\n/).map((line) => line.trim());
    const actual = lines.find((line) => line
        && !line.startsWith('#')
        && !/^set\s+[-+]/.test(line)
        && !/^shopt\b/.test(line)
        && !/^export\b/.test(line)
        && !/^source\b/.test(line)
        && !/^\.\s/.test(line)
        && !/^ulimit\b/.test(line)
        && !/^cd\b/.test(line)
        && !/^SBATCH/i.test(line));
    return actual ? truncateSummary(actual, 140) : '';
}

function buildDecisionRows(decision, translate) {
    if (!decision || typeof decision !== 'object') return [];
    if (decision.kind === 'branch') {
        const judgment = decision.judgment;
        const condition = judgment
            ? [judgment.note, judgment.mode, judgment.value, judgment.expr].filter(Boolean).join(' · ') || '-'
            : translate('runProgressFiles.decisionDefault');
        return [
            [translate('runProgressFiles.decisionSource'), decision.sourceKey || '-'],
            [translate('runProgressFiles.decisionValue'), truncateSummary(decision.value || '', 140) || '-'],
            [translate('runProgressFiles.decisionCondition'), truncateSummary(condition, 140)],
            [translate('runProgressFiles.decisionResult'), translate('runProgressExtra.selectedRoute', { branch: decision.branchNo || 1 })],
        ];
    }
    if (decision.kind === 'extractor') {
        const outputs = decision.outputs && typeof decision.outputs === 'object' ? decision.outputs : {};
        const pairs = Object.entries(outputs).slice(0, 3)
            .map(([key, value]) => truncateSummary(`${key}=${value}`, 42))
            .filter(Boolean);
        const count = Number(decision.outputCount) || Object.keys(outputs).length;
        return [
            [translate('runProgressFiles.decisionSource'), decision.sourceKey || '-'],
            [translate('runProgressFiles.decisionValue'), truncateSummary(decision.sourcePreview || '', 140) || '-'],
            [translate('runProgressFiles.decisionOutputs'), truncateSummary(`${count} · ${pairs.join('  ')}`, 160) || '-'],
        ];
    }
    if (decision.kind === 'merge') {
        return [
            [
                translate('runProgressFiles.decisionResult'),
                decision.active
                    ? translate('runProgressExtra.mergedRoute', { branch: decision.branchNo || '-' })
                    : translate('runProgressFiles.decisionSkipped'),
            ],
            [translate('runProgressFiles.decisionValue'), truncateSummary(decision.value || '', 140) || '-'],
        ];
    }
    return [];
}

function StatusSummaryTable({ summary, loading, auxFiles, auxLoading, command }) {
    const { t } = useTranslation();
    if (loading && !summary) {
        return <div className="p-2 text-[11px] text-[#999]">{t('runProgressFiles.loading')}</div>;
    }
    if (!summary) {
        return <div className="p-2 text-[11px] text-[#aaa]">{t('runProgressFiles.statusSummaryEmpty')}</div>;
    }
    return (
        <div className="p-2">
            <div className="mb-1 text-[11px] font-medium text-[#666]">{t('runProgressFiles.summaryTab')}</div>
            <table className="border-collapse text-[11px] leading-5 text-[#333]">
                <tbody>
                    <tr>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">{t('runProgressFiles.table.startTime')}</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageTime(summary.startedAt)}</td>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">{t('runProgressFiles.table.exitCode')}</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{summary.exitCode ?? '-'}</td>
                    </tr>
                    <tr>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">{t('runProgressFiles.table.finishTime')}</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageTime(summary.finishedAt)}</td>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">{t('runProgressFiles.table.attempts')}</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{summary.attempt ?? '-'}</td>
                    </tr>
                    <tr>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">{t('runProgressFiles.table.duration')}</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageDuration(summary.startedAt, summary.finishedAt)}</td>
                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">PID</th>
                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{summary.pid ?? '-'}</td>
                    </tr>
                </tbody>
            </table>
            {summary.decision && (
                <div className="mt-2 border-t border-[#eee] pt-1.5">
                    <div className="mb-1 text-[11px] font-medium text-[#666]">{t('runProgressFiles.decisionTitle')}</div>
                    <div className="space-y-1 text-[11px] leading-5">
                        {buildDecisionRows(summary.decision, t).filter(([, value]) => value && value !== '-').map(([label, value]) => (
                            <div key={label} className="flex items-start gap-2">
                                <span className="w-[52px] shrink-0 text-[#888]">{label}</span>
                                <span className="min-w-0 flex-1 truncate text-[#555]" title={value}>{value}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
            {(auxLoading || auxFiles) && (
                <div className="mt-1.5 border-t border-[#eee] pt-1.5 space-y-1 text-[11px] leading-5">
                    {auxLoading && !auxFiles ? (
                        <div className="text-[#999]">{t('runProgressFiles.loading')}</div>
                    ) : (
                        [
                            [t('runProgressFiles.aux.cmdLabel'), summarizeCommand(command, auxFiles)],
                            ['stdout', truncateSummary(lastNonEmptyLine(auxFiles?.['stdout.log'] || ''))],
                            ['stderr', truncateSummary(lastNonEmptyLine(auxFiles?.['stderr.log'] || ''))],
                            [t('runProgressFiles.aux.placeholdersLabel'), summarizePlaceholders(auxFiles?.['placeholders.json'] || '')],
                            [t('runProgressFiles.table.status'), summary.status ? t(`runProgress.statuses.${STATUS_KEY[summary.status] || 'unknown'}`) : ''],
                            [t('runProgressFiles.aux.outputsLabel'), summarizeOutputs(auxFiles?.['outputs.json'] || '')],
                        ].filter(([, value]) => value && value !== '-').map(([label, value]) => (
                            <div key={label} className="flex items-start gap-2">
                                <span className="w-[52px] shrink-0 text-[#888]">{label}</span>
                                <span className="min-w-0 flex-1 truncate text-[#555]" title={value}>{value}</span>
                            </div>
                        ))
                    )}
                </div>
            )}
            {summary.error && (
                <div className="mt-1 flex gap-1 text-[11px] leading-5">
                    <span className="shrink-0 text-[#888]">{t('runProgressFiles.table.error')}:</span>
                    <span className="min-w-0 text-[#b03030] whitespace-pre-wrap break-all">{summary.error}</span>
                </div>
            )}
        </div>
    );
}

function formatStageTime(value) {
    const number = Number(value);
    if (!number) return '-';
    const timestamp = number < 1e12 ? number * 1000 : number;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString(i18n.language, { hour12: false });
}

function formatClockTime(value) {
    const number = Number(value);
    if (!number) return '-';
    const timestamp = number < 1e12 ? number * 1000 : number;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleTimeString(i18n.language, { hour12: false });
}

function formatStageDuration(startedAt, finishedAt) {
    const start = Number(startedAt);
    const end = Number(finishedAt);
    if (!start || !end || end < start) return '-';
    const totalSeconds = Math.max(0, Math.round((end - start) / 1000));
    if (totalSeconds < 60) return i18n.t('runProgressTime.seconds', { count: totalSeconds });
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 60) return i18n.t('runProgressTime.minutes', { minutes, seconds });
    const hours = Math.floor(minutes / 60);
    return i18n.t('runProgressTime.hours', { hours, minutes: minutes % 60, seconds });
}

function parseStatusSummary(filePreview) {
    if (!filePreview || filePreview.loading || filePreview.error) return null;
    if (filePreview.name !== 'status.json' && !String(filePreview.path || '').endsWith('/status.json')) return null;
    try {
        const data = JSON.parse(String(filePreview.content || ''));
        if (!data || typeof data !== 'object') return null;
        return {
            status: data.status || '',
            startedAt: data.startedAt ?? data.started_at,
            finishedAt: data.finishedAt ?? data.finished_at,
            attempt: data.attempt,
            pid: data.pid,
            exitCode: data.exitCode ?? data.exit_code,
            error: data.error,
            decision: data.decision && typeof data.decision === 'object' ? data.decision : null,
        };
    } catch {
        return null;
    }
}

function pct(done, total) {
    if (!total) return 0;
    return Math.max(0, Math.min(100, Math.round((done / total) * 100)));
}

function formatEventTime(value) {
    const date = new Date(Number(value) || 0);
    if (Number.isNaN(date.getTime())) return '--:--:--';
    return date.toLocaleTimeString('zh-CN', { hour12: false });
}

function formatFileSize(value) {
    const size = Number(value) || 0;
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    if (size < 1024 * 1024 * 1024) return `${(size / (1024 * 1024)).toFixed(1)} MB`;
    return `${(size / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function parentRemotePath(value) {
    const text = String(value || '').replace(/\/+$/, '');
    if (!text || text === '/') return '/';
    const index = text.lastIndexOf('/');
    return index <= 0 ? '/' : text.slice(0, index);
}

function shellQuoteValue(value) {
    return `'${String(value ?? '').replace(/'/g, `'\\''`)}'`;
}

export default function RunProgressModal({ runId, containerRef, onEditRun, onStartRun, onClean, onClose }) {
    const { t } = useTranslation();
    const [detail, setDetail] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState('');
    const [expanded, setExpanded] = useState('');
    const [selectedSampleId, setSelectedSampleId] = useState('');
    const [selectedTaskId, setSelectedTaskId] = useState('');
    const [collapsedLogicalPaths, setCollapsedLogicalPaths] = useState(() => new Set());
    const [contentMode, setContentMode] = useState('logs');
    const [filePreview, setFilePreview] = useState(null);
    const [taskStatusSummary, setTaskStatusSummary] = useState(null);
    const [statusSummaryLoading, setStatusSummaryLoading] = useState(false);
    const [auxFileSummaries, setAuxFileSummaries] = useState(null);
    const [auxSummariesLoading, setAuxSummariesLoading] = useState(false);
    const [selectedFilePath, setSelectedFilePath] = useState('');
    const [auxTab, setAuxTab] = useState('summary');
    const [logTask, setLogTask] = useState(null);
    const [logs, setLogs] = useState({ stdout: '', stderr: '' });
    const [logTab, setLogTab] = useState('stdout');
    const [logLoading, setLogLoading] = useState(false);
    const [eventsOpen, setEventsOpen] = useState(false);
    const [sampleMenu, setSampleMenu] = useState(null);
    const sampleMenuRef = useRef(null);
    const [taskMenu, setTaskMenu] = useState(null);
    const taskMenuRef = useRef(null);
    const [flowMenu, setFlowMenu] = useState(null);
    const flowMenuRef = useRef(null);
    const [confirmRerunFlow, setConfirmRerunFlow] = useState(null);
    const [confirmCancelFlow, setConfirmCancelFlow] = useState(null);
    const [confirmClearTask, setConfirmClearTask] = useState(null);
    const [confirmReloadPlan, setConfirmReloadPlan] = useState(false);
    const [confirmDeleteStale, setConfirmDeleteStale] = useState(null);
    const [reloadingPlan, setReloadingPlan] = useState(false);
    const [planStatus, setPlanStatus] = useState(null);
    const [contentMenu, setContentMenu] = useState(null);
    const contentMenuRef = useRef(null);
    const previewRef = useRef(null);
    const [confirmTerminate, setConfirmTerminate] = useState(false);
    const [confirmTerminateSample, setConfirmTerminateSample] = useState(null);
    const [confirmRerunSample, setConfirmRerunSample] = useState(null);
    const [confirmRerunTask, setConfirmRerunTask] = useState(null);
    const [rerunIncludeDownstream, setRerunIncludeDownstream] = useState(false);
    const [starting, setStarting] = useState(false);
    const [dirBrowse, setDirBrowse] = useState(null);
    const missingDirRef = useRef(new Map());
    const [win, setWin] = useState(() => {
        const viewportWidth = typeof window === 'undefined' ? 1400 : window.innerWidth;
        const viewportHeight = typeof window === 'undefined' ? 900 : window.innerHeight;
        const width = Math.min(1080, Math.max(760, viewportWidth - 40));
        const height = Math.min(720, Math.max(520, viewportHeight - 60));
        const shouldMaximize = viewportWidth < 1160;
        return {
            x: shouldMaximize ? 0 : Math.max(8, Math.round((viewportWidth - width) / 2)),
            y: shouldMaximize ? 0 : Math.max(8, Math.round((viewportHeight - height) / 2)),
            w: width,
            h: height,
            maximized: shouldMaximize,
        };
    });
    const [restoreWin, setRestoreWin] = useState(null);
    const modalRef = useRef(null);
    const autoReloadedRef = useRef('');
    const dragRef = useRef(null);

    const toggleMaximize = () => {
        if (win.maximized) {
            setWin(restoreWin ? { ...restoreWin, maximized: false } : { ...win, maximized: false });
            return;
        }
        setRestoreWin({ ...win, maximized: false });
        setWin((previous) => ({ ...previous, maximized: true }));
    };

    const startWindowDrag = (event) => {
        event.preventDefault();
        const hostRect = containerRef?.current?.getBoundingClientRect?.();
        const boundsLeft = hostRect?.left ?? 0;
        const boundsTop = hostRect?.top ?? 0;
        const boundsRight = hostRect ? hostRect.left + hostRect.width : window.innerWidth;
        const boundsBottom = hostRect ? hostRect.top + hostRect.height : window.innerHeight;
        const startX = event.clientX;
        const startY = event.clientY;

        let base = { ...win, maximized: false };
        if (win.maximized) {
            const restore = restoreWin || { ...win, maximized: false };
            const width = Math.min(restore.w, Math.max(240, boundsRight - boundsLeft));
            const height = Math.min(restore.h, Math.max(160, boundsBottom - boundsTop));
            const rx = (event.clientX - boundsLeft) / Math.max(1, boundsRight - boundsLeft);
            const ry = (event.clientY - boundsTop) / Math.max(1, boundsBottom - boundsTop);
            const x = Math.max(boundsLeft, Math.min(boundsRight - width, event.clientX - rx * width));
            const y = Math.max(boundsTop, Math.min(boundsBottom - 40, event.clientY - ry * height));
            base = { ...restore, x, y, w: width, h: height, maximized: false };
        }

        dragRef.current = {
            startX,
            startY,
            base,
            nextX: base.x,
            nextY: base.y,
            pendingRestore: win.maximized,
            moved: false,
        };
        let frame = null;
        const applyFrame = () => {
            frame = null;
            const drag = dragRef.current;
            if (!drag || !modalRef.current) return;
            modalRef.current.style.left = `${Math.max(0, drag.nextX - boundsLeft)}px`;
            modalRef.current.style.top = `${Math.max(0, drag.nextY - boundsTop)}px`;
            modalRef.current.style.width = `${drag.base.w}px`;
            modalRef.current.style.height = `${drag.base.h}px`;
        };
        const onMove = (moveEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const dx = moveEvent.clientX - drag.startX;
            const dy = moveEvent.clientY - drag.startY;
            if (!drag.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
            drag.moved = true;
            if (drag.pendingRestore) {
                drag.pendingRestore = false;
                setWin({ ...drag.base, maximized: false });
            }
            drag.nextX = Math.max(boundsLeft, Math.min(boundsRight - 120, drag.base.x + dx));
            drag.nextY = Math.max(boundsTop, Math.min(boundsBottom - 40, drag.base.y + dy));
            if (!frame) frame = window.requestAnimationFrame(applyFrame);
        };
        const onUp = () => {
            if (frame) window.cancelAnimationFrame(frame);
            const drag = dragRef.current;
            dragRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            if (drag?.moved) {
                setWin({ ...drag.base, x: drag.nextX, y: drag.nextY, w: drag.base.w, h: drag.base.h, maximized: false });
            }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startWindowResize = (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (win.maximized) return;
        const hostRect = containerRef?.current?.getBoundingClientRect?.();
        const boundsLeft = hostRect?.left ?? 0;
        const boundsTop = hostRect?.top ?? 0;
        const boundsRight = hostRect ? hostRect.left + hostRect.width : window.innerWidth;
        const boundsBottom = hostRect ? hostRect.top + hostRect.height : window.innerHeight;
        const left = Math.max(0, Math.min(boundsRight - boundsLeft - win.w, win.x - boundsLeft));
        const top = Math.max(0, Math.min(boundsBottom - boundsTop - win.h, win.y - boundsTop));
        const startX = event.clientX;
        const startY = event.clientY;
        const baseW = win.w;
        const baseH = win.h;
        const maxW = Math.max(760, boundsRight - boundsLeft - left);
        const maxH = Math.max(420, boundsBottom - boundsTop - top);
        const latest = { w: baseW, h: baseH };
        let frame = null;
        const applyFrame = () => {
            frame = null;
            if (!modalRef.current) return;
            modalRef.current.style.width = `${latest.w}px`;
            modalRef.current.style.height = `${latest.h}px`;
        };
        const onMove = (moveEvent) => {
            latest.w = Math.max(760, Math.min(maxW, baseW + moveEvent.clientX - startX));
            latest.h = Math.max(420, Math.min(maxH, baseH + moveEvent.clientY - startY));
            if (!frame) frame = window.requestAnimationFrame(applyFrame);
        };
        const onUp = () => {
            if (frame) window.cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setWin((previous) => ({ ...previous, w: latest.w, h: latest.h, maximized: false }));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const load = useCallback(async (skipRefresh = false) => {
        if (!runId) return;
        try {
            if (!skipRefresh) await window.electronAPI.runRefresh(runId);
            const res = await window.electronAPI.runGet(runId);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.loadRunFailed'));
            setDetail(res.detail);
            setError('');
            if (res.detail?.session?.status === 'running') {
                window.dispatchEvent(new CustomEvent('bioslurm-run-stage-active'));
            }
        } catch (e) {
            setError(e.message || t('runProgressFiles.loadRunFailed'));
        }
    }, [runId]);

    useEffect(() => {
        let disposed = false;
        const tick = async () => {
            if (disposed) return;
            await load();
        };
        queueMicrotask(() => { void tick(); });
        const timer = setInterval(() => { void tick(); }, 5000);
        const onStageRefresh = () => { void load(); };
        window.addEventListener('bioslurm-run-stage-refresh', onStageRefresh);
        let eventTimer = null;
        const unsubscribe = window.electronAPI?.onRunChanged?.(() => {
            if (eventTimer) clearTimeout(eventTimer);
            eventTimer = setTimeout(() => { void load(true); }, 250);
        });
        return () => {
            disposed = true;
            clearInterval(timer);
            if (eventTimer) clearTimeout(eventTimer);
            unsubscribe?.();
            window.removeEventListener('bioslurm-run-stage-refresh', onStageRefresh);
        };
    }, [load]);

    const openLogs = useCallback(async (task) => {
        const targetId = detail?.session?.id || runId;
        setLogTask(task);
        setLogTab('stdout');
        setLogs({ stdout: '', stderr: '' });
        setLogLoading(true);
        try {
            const res = await window.electronAPI.runLogs(targetId, task.id);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.loadLogFailed'));
            const nextLogs = res.logs || { stdout: '', stderr: '' };
            setLogs(nextLogs);
            if (!String(nextLogs.stdout || '').trim() && String(nextLogs.stderr || '').trim()) {
                setLogTab('stderr');
            }
        } catch (e) {
            setLogs({ stdout: '', stderr: t('runProgressFiles.logFailed', { error: e.message }) });
        } finally {
            setLogLoading(false);
        }
    }, [detail, runId]);

    const session = detail?.session;
    const samples = useMemo(() => detail?.samples || [], [detail]);
    const tasks = useMemo(() => detail?.tasks || [], [detail]);
    const slurmJobs = useMemo(() => detail?.slurmJobs || [], [detail]);
    const events = useMemo(() => detail?.events || [], [detail]);
    const slurmCounts = slurmJobs.reduce((acc, job) => {
        const key = ['queued', 'submitted', 'running', 'completed', 'failed', 'canceled'].includes(job.status) ? job.status : 'submitted';
        acc[key] = (acc[key] || 0) + 1;
        return acc;
    }, {});
    const active = session?.status && ['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown'].includes(session.status);
    const completed = samples.filter((sample) => sample.status === 'completed').length;
    const failed = samples.filter((sample) => sample.status === 'failed').length;
    const running = samples.filter((sample) => ['running', 'starting'].includes(sample.status)).length;
    const hasRunningWork = running > 0 || tasks.some((task) => ['running', 'starting'].includes(task.status));
    const canTerminate = !!active || hasRunningWork;
    const startBlocked = !!active || starting || hasRunningWork;
    const hasUnfinishedTasks = (detail?.tasks || []).some((task) => !['completed', 'skipped'].includes(task.status));
    const isCompleted = session?.status === 'completed' && !hasUnfinishedTasks;
    const sessionTerminal = ['completed', 'failed', 'canceled', 'pending', 'queued'].includes(session?.status);
    const current = useMemo(() => {
        const task = tasks.find((item) => item.status === 'running');
        if (task) return { label: localizeLogicalPath(task.logical_path || task.node_id, t), sample: samples.find((item) => item.id === task.sample_id) };
        const sample = samples.find((item) => ['running', 'starting'].includes(item.status));
        return sample ? { label: sample.sample_key, sample } : null;
    }, [tasks, samples]);

    const control = async (action) => {
        setBusy(action);
        try {
            const targetId = detail?.session?.id || runId;
            const res = await window.electronAPI[action](targetId);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.operationFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.operationFailed'));
        } finally {
            setBusy('');
        }
    };

    const cancelSample = async (sampleKey) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sampleKey) return;
        setBusy(`sample:${sampleKey}`);
        try {
            const res = await window.electronAPI.runCancelSample(targetId, sampleKey);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.terminateSampleFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.terminateSampleFailed'));
        } finally {
            setBusy('');
        }
    };

    const retrySample = async (sampleKey) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sampleKey) return;
        setBusy(`retry:${sampleKey}`);
        try {
            const res = await window.electronAPI.runRetrySample(targetId, sampleKey);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.retrySampleFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.retrySampleFailed'));
        } finally {
            setBusy('');
        }
    };

    const rerunFlowAction = async (sample, task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('rerun-flow');
        setError('');
        try {
            const res = await window.electronAPI.runRerunFlow(targetId, sample.sample_key, task.task_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunFlowFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunFlowFailed'));
        } finally {
            setBusy('');
        }
    };

    const cancelFlowAction = async (sample, task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('cancel-flow');
        setError('');
        try {
            const res = await window.electronAPI.runCancelFlow(targetId, sample.sample_key, task.task_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.flowCancelFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.flowCancelFailed'));
        } finally {
            setBusy('');
        }
    };

    const cancelTaskAction = async (sample, task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('cancel-task');
        setError('');
        try {
            const res = await window.electronAPI.runCancelTask(targetId, sample.sample_key, task.task_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunStepFailed'));
            await load();
            await refreshPlanStatus();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunStepFailed'));
        } finally {
            setBusy('');
        }
    };

    const clearTaskDirAction = async (sample, task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('clear-task');
        setError('');
        try {
            const res = await window.electronAPI.runClearTaskDir(targetId, sample.sample_key, task.task_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunStepFailed'));
            setDetail((previous) => {
                if (!previous) return previous;
                return {
                    ...previous,
                    tasks: (previous.tasks || []).map((item) => (item.task_key === task.task_key
                        ? { ...item, status: 'pending', error: null, exit_code: null, started_at: null, finished_at: null }
                        : item)),
                };
            });
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunStepFailed'));
        } finally {
            setBusy('');
        }
    };

    const refreshPlanStatus = useCallback(async () => {
        if (!runId) return;
        try {
            const res = await window.electronAPI.runPlanStatus(runId);
            if (res?.success) setPlanStatus(res.planStatus || null);
        } catch { /* best-effort */ }
    }, [runId]);

    useEffect(() => {
        void refreshPlanStatus();
        const timer = setInterval(() => { void refreshPlanStatus(); }, 5000);
        return () => clearInterval(timer);
    }, [refreshPlanStatus]);

    useEffect(() => {
        const session = detail?.session;
        if (!session?.id || !session?.source_run_id) return undefined;
        if (!['completed', 'failed', 'canceled', 'pending', 'queued'].includes(session.status)) return undefined;
        if (!planStatus?.valid) return undefined;
        if (planStatus?.changed) return undefined;
        if (autoReloadedRef.current === session.id) return undefined;
        autoReloadedRef.current = session.id;
        let cancelled = false;
        void (async () => {
            setReloadingPlan(true);
            try {
                const res = await window.electronAPI.runReloadPlan(session.id);
                if (!cancelled && res?.success) { await load(); await refreshPlanStatus(); }
            } catch { /* best-effort */ }
            finally {
                if (!cancelled) setReloadingPlan(false);
            }
        })();
        return () => { cancelled = true; };
    }, [detail?.session?.id, detail?.session?.status, load, planStatus?.valid, planStatus?.changed, refreshPlanStatus]);

    const deleteStaleTaskAction = async (task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !task?.task_key) return;
        setBusy('delete-stale');
        setError('');
        try {
            const res = await window.electronAPI.runDeleteStaleTaskDir(targetId, task.task_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunStepFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunStepFailed'));
        } finally {
            setBusy('');
        }
    };

    const openReloadPlanConfirm = async () => {
        if (reloadingPlan || !sessionTerminal || !planStatus?.valid) return;
        await refreshPlanStatus();
        setConfirmReloadPlan(true);
    };

    const reloadPlanAction = async () => {
        if (reloadingPlan) return;
        const targetId = detail?.session?.id || runId;
        if (!targetId) return;
        setReloadingPlan(true);
        setError('');
        try {
            const res = await window.electronAPI.runReloadPlan(targetId);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunStepFailed'));
            await load();
            await refreshPlanStatus();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunStepFailed'));
        } finally {
            setReloadingPlan(false);
        }
    };

    const rerunSampleAction = async (sample) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key) return;
        setBusy('rerun-sample');
        setError('');
        try {
            const res = await window.electronAPI.runRerunSample(targetId, sample.sample_key);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunSampleFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunSampleFailed'));
        } finally {
            setBusy('');
        }
    };

    const rerunTaskAction = async (sample, task, includeDownstream = false) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('rerun-task');
        setError('');
        try {
            const res = await window.electronAPI.runRerunTask(targetId, sample.sample_key, task.task_key, includeDownstream);
            if (!res?.success) throw new Error(res?.error || t('runProgressFiles.rerunStepFailed'));
            setDetail((previous) => {
                if (!previous) return previous;
                return {
                    ...previous,
                    samples: (previous.samples || []).map((item) => (item.id === sample.id ? { ...item, status: 'pending' } : item)),
                    tasks: (previous.tasks || []).map((item) => (item.task_key === task.task_key
                        ? { ...item, status: 'pending', error: null, exit_code: null, started_at: null, finished_at: null, attempt: (Number(item.attempt) || 0) + 1 }
                        : item)),
                };
            });
            await load();
        } catch (e) {
            setError(e.message || t('runProgressFiles.rerunStepFailed'));
        } finally {
            setBusy('');
        }
    };

    useEffect(() => {
        if (!sampleMenu) return undefined;
        const close = (event) => {
            if (sampleMenuRef.current?.contains(event.target)) return;
            setSampleMenu(null);
        };
        document.addEventListener('mousedown', close, true);
        return () => document.removeEventListener('mousedown', close, true);
    }, [sampleMenu]);

    useEffect(() => {
        if (!taskMenu) return undefined;
        const close = (event) => {
            if (taskMenuRef.current?.contains(event.target)) return;
            setTaskMenu(null);
        };
        document.addEventListener('mousedown', close, true);
        return () => document.removeEventListener('mousedown', close, true);
    }, [taskMenu]);

    useEffect(() => {
        if (!flowMenu) return undefined;
        const close = (event) => {
            if (flowMenuRef.current?.contains(event.target)) return;
            setFlowMenu(null);
        };
        document.addEventListener('mousedown', close, true);
        return () => document.removeEventListener('mousedown', close, true);
    }, [flowMenu]);

    useEffect(() => {
        if (!contentMenu) return undefined;
        const close = (event) => {
            if (contentMenuRef.current?.contains(event.target)) return;
            setContentMenu(null);
        };
        document.addEventListener('mousedown', close, true);
        return () => document.removeEventListener('mousedown', close, true);
    }, [contentMenu]);

    const selectAllPreview = () => {
        const element = previewRef.current;
        if (!element) return;
        const selection = window.getSelection();
        if (!selection) return;
        const range = document.createRange();
        range.selectNodeContents(element);
        selection.removeAllRanges();
        selection.addRange(range);
    };

    const copyPreview = async (all = false) => {
        const element = previewRef.current;
        if (!element) return;
        const selected = all ? '' : String(window.getSelection()?.toString() || '');
        const text = selected || element.innerText || '';
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            selectAllPreview();
            document.execCommand('copy');
        }
    };

    const loadDirectory = useCallback(async (remotePath) => {
        if (!remotePath) return;
        const missingAt = missingDirRef.current.get(remotePath);
        if (missingAt && Date.now() - missingAt < 5000) return;
        setSelectedFilePath('');
        setFilePreview(null);
        setDirBrowse((previous) => ({ ...(previous || {}), path: remotePath, loading: true, error: '', notice: '' }));
        try {
            if (!window.electronAPI?.sshListFiles) throw new Error(t('runProgressFiles.noDirApi'));
            const res = await window.electronAPI.sshListFiles(remotePath);
            if (!res?.success) throw new Error(res?.message || res?.error || t('runProgressFiles.readDirFailed'));
            const files = (Array.isArray(res.files) ? res.files : [])
                .filter((file) => !String(file.name || '').startsWith('.'))
                .sort((a, b) => {
                    if (!!a.isDirectory !== !!b.isDirectory) return a.isDirectory ? -1 : 1;
                    return String(a.name || '').localeCompare(String(b.name || ''));
                });
            setDirBrowse({ path: remotePath, files, loading: false, error: '', notice: '' });
            missingDirRef.current.delete(remotePath);
        } catch (e) {
            const missing = /no such file/i.test(String(e.message || ''));
            if (missing) missingDirRef.current.set(remotePath, Date.now());
            const message = missing ? t('runProgressFiles.missingDir') : (e.message || t('runProgressFiles.readDirFailed'));
            setDirBrowse({ path: remotePath, files: [], loading: false, error: message, notice: '' });
        }
    }, []);

    const openSampleDir = (sample) => {
        const root = String(detail?.session?.remote_root || '').replace(/\/+$/, '');
        if (!root) return;
        const relative = String(sample?.workdir || '').replace(/^\/+/, '');
        const cwd = relative ? `${root}/${relative}` : root;
        void loadDirectory(cwd);
    };

    const remoteRoot = String(detail?.session?.remote_root || '').replace(/\/+$/, '');
    const selectedSample = samples.find((sample) => sample.id === selectedSampleId) || null;
    const selectedSampleTasks = useMemo(
        () => (selectedSampleId ? tasks.filter((task) => task.sample_id === selectedSampleId) : []),
        [tasks, selectedSampleId]
    );
    const selectedTask = tasks.find((task) => task.id === selectedTaskId) || null;
    const selectedSplitTask = selectedSampleTasks.find((task) => Number(task.branch_no) > 0) || null;
    const displayStatusSummary = taskStatusSummary || buildTaskFallbackSummary(selectedTask, selectedSplitTask);
    const logicalTaskTree = useMemo(() => buildLogicalTaskTree(selectedSampleTasks, t), [selectedSampleTasks, t]);
    const logicalTaskRows = useMemo(() => flattenLogicalTaskTree(logicalTaskTree, collapsedLogicalPaths), [logicalTaskTree, collapsedLogicalPaths]);

    const pathUnderRoot = (relative) => {
        const rel = String(relative || '').replace(/^\/+/, '');
        return rel ? `${remoteRoot}/${rel}` : remoteRoot;
    };

    const resolveTaskFileTask = (task) => {
        if (!task) return null;
        if (task.kind !== 'reference') return task;
        const referenceSample = samples.find((sample) => sample.sample_key === task.referenceSampleKey);
        return tasks.find((item) => (
            item.sample_id === referenceSample?.id
            && item.kind !== 'reference'
            && (item.node_id === task.node_id || item.logical_path === task.logical_path)
        )) || null;
    };
    const selectedFileTask = selectedTask;
    const taskDirReady = !!selectedFileTask
        && ['running', 'starting', 'completed', 'failed', 'canceled'].includes(selectedFileTask.status);
    const sampleStarted = !!selectedSample && !['pending', 'queued'].includes(selectedSample.status);
    const stepDirBase = selectedFileTask
        ? (taskDirReady ? pathUnderRoot(selectedFileTask.workdir) : '')
        : (sampleStarted && selectedSample?.workdir ? pathUnderRoot(selectedSample.workdir) : '');
    const stepDirNotice = selectedTask && !stepDirBase
        ? (selectedTask.status === 'skipped'
            ? t('runProgressFiles.skippedStep')
            : (selectedTask.kind === 'reference'
                ? t('runProgressFiles.referencePending', { key: selectedTask.referenceSampleKey || 'sample_1' })
                : (selectedSample?.status === 'pending' ? t('runProgressFiles.samplePending') : t('runProgressFiles.stepPending'))))
        : '';

    useEffect(() => {
        let cancelled = false;
        setTaskStatusSummary(null);
        if (!stepDirBase) {
            setStatusSummaryLoading(false);
            return () => { cancelled = true; };
        }
        const statusPath = `${stepDirBase}/status.json`;
        setStatusSummaryLoading(true);
        (async () => {
            try {
                const res = await window.electronAPI.sshExec(`head -c 1048576 -- ${shellQuoteValue(statusPath)} 2>/dev/null`);
                if (cancelled) return;
                if (res?.success) {
                    setTaskStatusSummary(parseStatusSummary({
                        name: 'status.json',
                        path: statusPath,
                        content: res.stdout || '',
                        loading: false,
                        error: '',
                    }));
                }
            } catch {
                if (!cancelled) setTaskStatusSummary(null);
            } finally {
                if (!cancelled) setStatusSummaryLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [stepDirBase]);

    useEffect(() => {
        let cancelled = false;
        setAuxFileSummaries(null);
        if (!stepDirBase) {
            setAuxSummariesLoading(false);
            return () => { cancelled = true; };
        }
        const dir = String(stepDirBase).replace(/\/+$/, '');
        const script = [
            `for f in cmd.sh stdout.log stderr.log placeholders.json outputs.json; do`,
            `  printf '\\n@@BIOSLURM_FILE:%s\\n' "$f"`,
            `  head -c 1048576 -- ${shellQuoteValue(dir)}/"$f" 2>/dev/null`,
            `done`,
        ].join('\n');
        setAuxSummariesLoading(true);
        (async () => {
            try {
                const res = await window.electronAPI.sshExec(script);
                if (cancelled) return;
                if (res?.success) setAuxFileSummaries(parseAuxFiles(res.stdout || ''));
            } catch {
                if (!cancelled) setAuxFileSummaries(null);
            } finally {
                if (!cancelled) setAuxSummariesLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [stepDirBase]);

    useEffect(() => {
        if (!selectedTask) return;
        if (!['pending', 'queued'].includes(selectedTask.status)) return;
        setTaskStatusSummary(null);
        setAuxFileSummaries(null);
        setStatusSummaryLoading(false);
        setAuxSummariesLoading(false);
        setFilePreview(null);
        setSelectedFilePath('');
        setDirBrowse({ path: '', files: [], loading: false, error: '', notice: t('runProgressFiles.stepPending') });
    }, [selectedTask?.id, selectedTask?.status, t]);

    const openStepDir = () => {
        if (stepDirBase) void loadDirectory(stepDirBase);
    };

    const openInFileManager = () => {
        const cwd = dirBrowse?.path || stepDirBase;
        if (!cwd) return;
        window.dispatchEvent(new CustomEvent('bioslurm-run-open-remote-filemanager', {
            detail: { cwd },
        }));
    };

    const isStepRoot = !!stepDirBase && dirBrowse?.path === stepDirBase;
    const isInSubdir = !!stepDirBase && !!dirBrowse?.path
        && dirBrowse.path !== stepDirBase
        && dirBrowse.path.startsWith(`${stepDirBase}/`);
    const visibleDirFiles = (dirBrowse?.files || []).filter((file) => {
        if (!isStepRoot) return true;
        return !TASK_AUX_FILES.some((aux) => aux.name === file.name) && !HIDDEN_STEP_FILES.includes(file.name);
    });

    const renderAuxFileButton = (aux) => {
        const auxPath = `${stepDirBase}/${aux.name}`;
        const auxFile = (dirBrowse?.files || []).find((file) => file.name === aux.name);
        const exists = isStepRoot ? !!auxFile : true;
        if (!exists) return null;
        const isEmpty = isStepRoot && !!auxFile && !auxFile.isDirectory && Number(auxFile.size) === 0;
        const disabled = isEmpty;
        return (
            <button
                key={aux.name}
                type="button"
                disabled={disabled}
                onClick={() => openFilePreview(aux, auxPath)}
                className={`px-1.5 py-1 text-[11px] rounded border transition-colors ${selectedFilePath === auxPath
                    ? 'bg-[#e8f0fb] border-[#b9d2f2] text-[#2f6fd0] font-medium'
                    : (disabled
                        ? 'bg-[#f7f7f7] border-[#ececec] text-[#bbb] cursor-not-allowed'
                        : 'bg-white border-[#e2e2e2] text-[#555] hover:bg-[#eef5ff]')}`}
                title={`${auxPath}${isEmpty ? `\n${t('runProgressFiles.emptyFile')}` : ''}${aux.descKey ? `\n${t(aux.descKey)}` : ''}`}
            >
                <span className="min-w-0 flex items-center justify-center gap-1">
                    <span className="truncate">{aux.label || t(aux.labelKey)}</span>
                </span>
            </button>
        );
    };

    const openTaskFiles = (task) => {
        if (!task || !remoteRoot) return;
        const target = task;
        const ready = target && ['running', 'starting', 'completed', 'failed', 'canceled'].includes(target.status);
        if (!ready) {
            const notice = task.status === 'skipped'
                ? t('runProgressFiles.skippedStep')
                : (task.kind === 'reference'
                    ? t('runProgressFiles.referencePending', { key: task.referenceSampleKey || 'sample_1' })
                    : t('runProgressFiles.stepPending'));
            setDirBrowse({ path: '', files: [], loading: false, error: '', notice });
            return;
        }
        void loadDirectory(pathUnderRoot(target.workdir));
    };

    const selectTask = (task, options = {}) => {
        if (!task) return;
        setSelectedTaskId(task.id);
        if (task.sample_id && task.sample_id !== selectedSampleId) setSelectedSampleId(task.sample_id);
        setContentMode('file');
        setFilePreview(null);
        setSelectedFilePath('');
        if (options.files !== false) openTaskFiles(task);
    };

    const selectSample = (sample) => {
        if (!sample) return;
        setSelectedSampleId(sample.id);
        setContentMode('file');
        setFilePreview(null);
        setSelectedFilePath('');
        setDirBrowse({ path: '', files: [], loading: false, error: '', notice: '' });
    };

    const openFilePreview = async (file, filePath) => {
        setContentMode('file');
        setSelectedFilePath(filePath);
        setFilePreview({
            path: filePath,
            name: file?.name || filePath.split('/').pop() || '',
            content: '',
            loading: true,
            error: '',
        });
        try {
            const previewLimit = 1024 * 1024;
            const res = await window.electronAPI.sshExec(`head -c ${previewLimit} -- ${shellQuoteValue(filePath)} 2>/dev/null`);
            setFilePreview({
                path: filePath,
                name: file?.name || filePath.split('/').pop() || '',
                content: String(res?.stdout || ''),
                truncated: Number(file?.size) > previewLimit,
                loading: false,
                error: res?.success === false ? (res?.error || t('runProgressFiles.readDirFailed')) : '',
            });
        } catch (e) {
            setFilePreview({
                path: filePath,
                name: file?.name || filePath.split('/').pop() || '',
                content: '',
                loading: false,
                error: e.message || t('runProgressFiles.readDirFailed'),
            });
        }
    };

    useEffect(() => {
        if (!samples.length) return;
        setSelectedSampleId((previous) => {
            if (previous && samples.some((sample) => sample.id === previous)) return previous;
            return (samples.find((sample) => sample.status === 'running') || samples[0])?.id || '';
        });
    }, [samples]);

    useEffect(() => {
        if (!selectedSampleId) {
            setSelectedTaskId('');
            return;
        }
        setSelectedTaskId((previous) => {
            if (previous && selectedSampleTasks.some((task) => task.id === previous)) return previous;
            return (selectedSampleTasks.find((task) => task.status === 'running')
                || selectedSampleTasks[0])?.id || '';
        });
    }, [selectedSampleId, selectedSampleTasks]);

    useEffect(() => {
        if (!stepDirBase) return;
        void loadDirectory(stepDirBase);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [stepDirBase]);

    const slurmJobLabel = (job) => {
        if (!job) return '';
        if (job.status === 'queued') return t('runProgressFiles.waitingSubmit');
        if (job.status === 'submitted') return t('runProgressFiles.slurmQueued');
        if (job.status === 'running') return t('runProgressFiles.slurmRunning');
        if (job.status === 'completed') return t('runProgressFiles.slurmCompleted');
        if (job.status === 'failed') return t('runProgressFiles.slurmFailed');
        if (job.status === 'canceled') return t('runProgressFiles.slurmCanceled');
        return job.status || '';
    };

    if (!runId) return null;

    const hostRect = containerRef?.current?.getBoundingClientRect?.();
    const bounds = hostRect && hostRect.width > 0 && hostRect.height > 0
        ? {
            left: hostRect.left,
            top: hostRect.top,
            width: hostRect.width,
            height: hostRect.height,
        }
        : { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };

    return (
        <div
            className="absolute inset-0 z-[220] bg-black/20"
            onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
        >
            <div
                ref={modalRef}
                className="absolute bg-white border border-[#b8b8b8] shadow-2xl flex flex-col overflow-hidden"
                style={{
                    left: win.maximized ? 0 : Math.max(0, Math.min(bounds.width - win.w, win.x - bounds.left)),
                    top: win.maximized ? 0 : Math.max(0, Math.min(bounds.height - win.h, win.y - bounds.top)),
                    width: win.maximized ? '100%' : win.w,
                    height: win.maximized ? '100%' : win.h,
                    borderRadius: win.maximized ? 0 : 8,
                }}
                onMouseDown={(event) => event.stopPropagation()}
            >
                <div
                    className="h-8 px-2 flex items-center justify-between gap-2 bg-[#efefef] border-b border-[#d8d8d8] select-none cursor-move flex-shrink-0"
                    onMouseDown={startWindowDrag}
                    onDoubleClick={toggleMaximize}
                >
                    <div className="min-w-0 flex items-center gap-2">
                        <span className="text-[13px] font-semibold text-[#555] shrink-0">{t('runProgress.progress')}</span>
                        {session?.name && (
                            <span className="max-w-[240px] truncate text-[12px] text-[#2f6fd0]" title={session.name}>
                                [{session.name}]
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-1" onMouseDown={(event) => event.stopPropagation()}>
                        <button
                            type="button"
                            disabled={!session?.source_run_id || !onEditRun}
                            onClick={() => onEditRun?.(session?.source_run_id)}
                            className="h-6 px-2 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#e5e5e5] disabled:opacity-40 disabled:cursor-not-allowed"
                            title={t('runProgress.editRunTitle')}
                        >{t('runProgress.editRun')}</button>
                        <button
                            type="button"
                            disabled={!session?.source_run_id || !onClean || canTerminate}
                            onClick={() => onClean?.(session?.source_run_id, session?.id)}
                            className="h-6 px-2 text-[11px] rounded border border-[#e3c98f] bg-[#fff9ee] text-[#8a5a12] hover:bg-[#fff1d6] disabled:opacity-40 disabled:cursor-not-allowed"
                            title={canTerminate ? t('runProgress.clearDisabled') : t('runProgress.clearTitle')}
                        >{t('runProgress.clearDir')}</button>
                        <button type="button" onClick={toggleMaximize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666]" title={win.maximized ? t('runProgress.restore') : t('runProgress.maximize')}>
                            {win.maximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                            )}
                        </button>
                        <button type="button" onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666]" title={t('runProgress.close')}>
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                        </button>
                    </div>
                </div>

                <div className="flex-1 min-h-0 flex flex-col">
                    {error && <div className="mx-2 mt-2 rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}

                    <div className="flex-1 min-h-0 flex">
                        {/* 样本列表 */}
                        <aside className="w-[165px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-[#fcfcfc]">
                            <div className="px-1.5 pt-1.5 pb-0.5 flex-shrink-0">
                                <button
                                    type="button"
                                    disabled={reloadingPlan || !sessionTerminal || !planStatus?.valid}
                                    onClick={() => { void openReloadPlanConfirm(); }}
                                    className="w-full h-[24px] text-[11px] rounded border border-[#b9d4f0] bg-[#f3f8ff] text-[#2f6fd0] hover:bg-[#e8f2ff] disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center gap-1"
                                    title={planStatus?.valid === false ? (planStatus.errors || []).join('；') : t('runProgressFiles.reloadPlan')}
                                >
                                    {planStatus?.valid === false && <WarningIcon className="w-3.5 h-3.5 text-[#e6a700]" />}
                                    <span>{reloadingPlan ? t('runProgressFiles.reloadingPlan') : t('runProgressFiles.reloadPlan')}{planStatus?.changed ? ' [new]' : ''}</span>
                                </button>
                            </div>
                            <div className="px-1.5 pt-0.5 pb-1.5 border-b border-[#eee] flex items-center gap-1 flex-shrink-0">
                                <button
                                    type="button"
                                    disabled={!!busy || (!session?.source_run_id && !runId) || startBlocked || isCompleted}
                                    title={isCompleted ? t('runProgress.startCompleted') : t('runProgress.startTitle')}
                                    onClick={async () => {
                                        if (startBlocked) return;
                                        setStarting(true);
                                        try {
                                            await onStartRun?.(session?.source_run_id || runId);
                                        } finally {
                                            setStarting(false);
                                        }
                                    }}
                                    className="flex-1 h-[24px] text-[11px] rounded border border-[#8fc5a8] bg-[#eef9f2] text-[#2f7d4a] hover:bg-[#e2f4e9] disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    {isCompleted
                                        ? t('runProgress.startCompleted')
                                        : startBlocked
                                            ? ((starting || session?.status === 'preparing')
                                                ? t('runProgress.startPreparing')
                                                : (['pausing', 'paused', 'canceling'].includes(session?.status) ? t('runProgress.startProcessing') : t('runProgress.startExecuting')))
                                            : t('runProgress.start')}
                                </button>
                                <button
                                    type="button"
                                    disabled={!!busy || !canTerminate}
                                    onClick={() => setConfirmTerminate(true)}
                                    className="flex-1 h-[24px] text-[11px] rounded border border-[#e0b0b0] bg-white text-[#b03030] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed"
                                >{t('runProgress.stopAll')}</button>
                            </div>
                            <div className="px-2 py-1 border-b border-[#eee] flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] flex-shrink-0">
                                <span className="text-[#2f7d4a]">{t('runProgress.summaryCompleted', { count: completed })}</span>
                                <span className="text-[#2f6fd0]">{t('runProgress.summaryRunning', { count: running })}</span>
                                <span className="text-[#b03030]">{t('runProgress.summaryFailed', { count: failed })}</span>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {samples.map((sample) => {
                                    const sampleTasks = tasks.filter((task) => task.sample_id === sample.id);
                                    const done = sampleTasks.filter((task) => task.status === 'completed').length;
                                    const active = sample.id === selectedSampleId;
                                    const cancelling = session?.status === 'canceling'
                                        && !['completed', 'failed', 'canceled'].includes(sample.status);
                                    return (
                                        <button
                                            key={sample.id}
                                            type="button"
                                            onClick={() => selectSample(sample)}
                                            onContextMenu={(event) => {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                setSampleMenu({ x: event.clientX, y: event.clientY, sample });
                                            }}
                                            className={`w-full px-2 py-1.5 text-left border-b border-[#f2f2f2] transition-colors ${active ? 'bg-[#e8f0fb]' : 'hover:bg-[#f5f8fc]'}`}
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="font-mono text-[12px] text-[#333] truncate">{sample.sample_key}</span>
                                                {cancelling ? (
                                                    <span className="inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]">{t('runProgress.terminating')}</span>
                                                ) : <Badge status={sample.status} />}
                                            </div>
                                            <div className="mt-0.5 flex items-center justify-between text-[10px] text-[#999]">
                                                <span>{done}/{sampleTasks.length}</span>
                                                <span className="truncate">{cancelling ? t('runProgress.terminating') : (sample.status === 'completed' ? t('runProgress.statuses.completed') : sample.status === 'running' ? t('runProgress.statuses.running') : '')}</span>
                                            </div>
                                        </button>
                                    );
                                })}
                                {samples.length === 0 && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">{t('runProgress.noSamples')}</div>}
                            </div>
                        </aside>

                        {/* 当前样本节点进度 */}
                        <aside className="w-[285px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-white">
                            <div className="h-8 px-2 flex items-center justify-between border-b border-[#eee] flex-shrink-0 text-[11px] text-[#888] select-none">
                                <span className="truncate">{t('runProgress.nodeProgress')}</span>
                                <span className="font-mono">{selectedSampleTasks.filter((task) => task.kind !== 'flow').length}</span>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {logicalTaskRows.map((row) => {
                                    if (row.type === 'group') {
                                        const collapsed = collapsedLogicalPaths.has(row.key);
                                        return (
                                            <button
                                                key={`group:${row.key}`}
                                                type="button"
                                                onClick={() => {
                                                    if (row.task) selectTask(row.task);
                                                }}
                                                onContextMenu={(event) => {
                                                    if (!row.task) return;
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    if (row.task.kind === 'flow') {
                                                        setFlowMenu({ x: event.clientX, y: event.clientY, task: row.task, sample: selectedSample });
                                                    } else {
                                                        setTaskMenu({ x: event.clientX, y: event.clientY, task: row.task, sample: selectedSample });
                                                    }
                                                }}
                                                className={`w-full pr-2 py-1 text-left border-b border-[#f4f4f4] transition-colors ${row.task && row.task.id === selectedTaskId ? 'bg-[#eef5ff]' : 'hover:bg-[#f8fbff]'}`}
                                                style={{ paddingLeft: 8 + row.depth * 14 }}
                                            >
                                                <div className="flex items-center gap-1">
                                                    <span className="shrink-0 text-[#8a6d1d]"><SoftwareFlowIcon className="w-3.5 h-3.5" /></span>
                                                    <span
                                                        role="button"
                                                        tabIndex={0}
                                                        aria-label={collapsed ? 'expand' : 'collapse'}
                                                        onClick={(event) => {
                                                            event.stopPropagation();
                                                            setCollapsedLogicalPaths((prev) => {
                                                                const next = new Set(prev);
                                                                if (next.has(row.key)) next.delete(row.key);
                                                                else next.add(row.key);
                                                                return next;
                                                            });
                                                        }}
                                                        onKeyDown={(event) => {
                                                            if (event.key !== 'Enter' && event.key !== ' ') return;
                                                            event.preventDefault();
                                                            event.stopPropagation();
                                                            setCollapsedLogicalPaths((prev) => {
                                                                const next = new Set(prev);
                                                                if (next.has(row.key)) next.delete(row.key);
                                                                else next.add(row.key);
                                                                return next;
                                                            });
                                                        }}
                                                        className={`shrink-0 px-0.5 -mx-0.5 cursor-pointer text-[13px] leading-none text-[#888] transition-transform hover:text-[#4a90d9] ${collapsed ? '' : 'rotate-90'}`}
                                                    >▸</span>
                                                    <span className="min-w-0 flex-1 truncate text-[11px] font-medium text-[#555]" title={row.key}>{row.label}</span>
                                                    <Badge status={row.task?.status || row.status} />
                                                    <span className="shrink-0 font-mono text-[10px] text-[#aaa]">{row.count}</span>
                                                </div>
                                            </button>
                                        );
                                    }
                                    const task = row.task;
                                    const active = task.id === selectedTaskId;
                                    const isReference = task.kind === 'reference';
                                    const branchNo = Number(task.branch_no) || 0;
                                    const branchValue = String(task.branch_value || '')
                                        .replace(/\\/g, '/')
                                        .split('/')
                                        .filter(Boolean)
                                        .pop() || '';
                                    const isMergeRow = task.kind === 'merge' || String(task.logical_path || '').toLowerCase().includes('merge');
                                    const fallbackRouteValue = String(selectedSplitTask?.branch_value || '')
                                        .replace(/\\/g, '/')
                                        .split('/')
                                        .filter(Boolean)
                                        .pop() || '';
                                    const selectedRouteNo = branchNo > 0
                                        ? branchNo
                                        : (task.kind === 'branch' ? Number(selectedSplitTask?.branch_no) || 0 : 0);
                                    const selectedRouteValue = branchValue || (task.kind === 'branch' ? fallbackRouteValue : '');
                                    return (
                                        <button
                                            key={task.id}
                                            type="button"
                                            onClick={() => selectTask(task)}
                                            onContextMenu={(event) => {
                                                event.preventDefault();
                                                event.stopPropagation();
                                                setTaskMenu({ x: event.clientX, y: event.clientY, task, sample: selectedSample });
                                            }}
                                            className={`w-full pr-2 py-1.5 text-left border-b border-[#f4f4f4] transition-colors ${active ? 'bg-[#eef5ff]' : 'hover:bg-[#f8fbff]'}`}
                                            style={{ paddingLeft: 8 + row.depth * 14 }}
                                            title={localizeLogicalPath(task.logical_path || task.node_id, t)}
                                        >
                                            <div className="flex items-start gap-1.5">
                                                <span className="shrink-0 text-[#78909c]">{task.kind === 'merge' ? <RouteMergeIcon className="w-3.5 h-3.5" /> : task.kind === 'branch' ? <RouteSplitIcon className="w-3.5 h-3.5" /> : task.kind === 'extractor' ? <ExtractorIcon className="w-3.5 h-3.5" /> : <SoftwareCommandIcon className="w-3.5 h-3.5" />}</span>
                                                <span className="min-w-0 flex-1 text-[12px] text-[#333] leading-5 break-words">{row.label}</span>
                                                {task.referenceBroken && (
                                                    <span className="shrink-0 text-[#b03030]" title={t('runProgressFiles.referenceLinkBroken')}>
                                                        <WarningIcon className="w-3.5 h-3.5" />
                                                    </span>
                                                )}
                                                {task.stepChanged && (
                                                    <span className="shrink-0 text-[#e6a700]" title={t('runProgressFiles.stepParametersChanged')}>
                                                        <WarningIcon className="w-3.5 h-3.5" />
                                                    </span>
                                                )}
                                                {isReference ? (
                                                    <span className="inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap bg-[#f4f8ff] text-[#4a90d9] border-[#cfe3fb]">
                                                        {t('runProgress.reference', { key: task.referenceSampleKey || 'sample_1' })}
                                                    </span>
                                                ) : <Badge status={task.autoRetry && ['running', 'starting'].includes(task.status) ? 'retrying' : task.status} />}
                                            </div>



                                        </button>
                                    );
                                })}
                                {!selectedSample && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">{t('runProgressExtra.selectSample')}</div>}
                                {selectedSample && selectedSampleTasks.length === 0 && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">{t('runProgressExtra.noNodes')}</div>}
                            </div>
                        </aside>

                        {/* 文件目录 */}
                        <aside className="w-[235px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-[#fcfcfc]">
                            <div className="h-7 px-1.5 flex items-center gap-1 flex-shrink-0">
                                <button
                                    type="button"
                                    onClick={() => {
                                        setFilePreview(null);
                                        setSelectedFilePath('');
                                        setAuxTab((prev) => (prev === 'summary' ? 'closed' : 'summary'));
                                    }}
                                    className={`relative h-5 px-1.5 rounded text-[11px] transition-colors ${auxTab === 'summary' ? 'bg-[#4a90d9] text-white' : 'text-[#888] hover:text-[#555]'}`}
                                >
                                    {t('runProgressFiles.summaryTab')}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAuxTab('detail')}
                                    className={`relative h-4 px-1 text-[11px] transition-colors ${auxTab === 'detail' ? 'text-[#4a90d9]' : 'text-[#888] hover:text-[#555]'}`}
                                >
                                    {t('runProgressFiles.detailTab')}
                                    {auxTab === 'detail' && <span className="absolute left-0 right-0 -bottom-[2px] h-[2px] rounded-full bg-[#4a90d9]" />}
                                </button>
                                <span className="flex-1" />
                                <button
                                    type="button"
                                    onClick={() => dirBrowse?.path && loadDirectory(dirBrowse.path)}
                                    className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e5e5e5]"
                                    title={t('runProgressFiles.refresh')}
                                >
                                    <svg viewBox="0 0 1026 1024" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                                        <path d="M103.78571416 338.42857168a392.78571416 392.78571416 0 0 0 185.78571416 529.07142832L242 962 512 897.71428584 390.5 666.28571416l-49.5 98.35714336a299.57142832 299.57142832 0 0 1-143.35714248-177.42857168A270.64285752 270.64285752 0 0 1 216.28571416 383.42857168a321.42857168 321.42857168 0 0 1 251.35714336-167.78571416L411.71428584 109.57142832A443.57142832 443.57142832 0 0 0 103.14285752 338.42857168z m578.57142832-82.92857168a298.28571416 298.28571416 0 0 1 146.5714292 178.07142832 270.64285752 270.64285752 0 0 1-18.64285752 201.21428584 321.42857168 321.42857168 0 0 1-257.14285664 171l55.9285708 106.71428584a444.21428584 444.21428584 0 0 0 314.35714336-230.14285752 379.92857168 379.92857168 0 0 0 25.71428584-278.35714248 418.5 418.5 0 0 0-217.28571504-252l45.64285752-90L505.57142832 126.28571416l122.78571416 232.71428584 51.42857168-104.14285752z" />
                                    </svg>
                                </button>
                                <button
                                    type="button"
                                    onClick={openInFileManager}
                                    className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e5e5e5]"
                                    title={t('runProgressFiles.openDir')}
                                >
                                    <ExternalFileManagerIcon className="w-3 h-3" />
                                </button>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {!!stepDirBase && auxTab === 'detail' && (
                                    <div className="p-1 grid grid-cols-3 gap-1">
                                        {TASK_AUX_FILES.map(renderAuxFileButton)}
                                    </div>
                                )}
                                <div className="px-2 pt-1 pb-0 flex items-center gap-1 text-[10px] text-[#aaa] select-none">
                                    <span>{t('runProgressFiles.files')}</span>
                                    {isInSubdir && (
                                        <button
                                            type="button"
                                            onClick={() => loadDirectory(parentRemotePath(dirBrowse.path))}
                                            className="w-5 h-5 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#eef5ff]"
                                            title={t('runProgressFiles.back')}
                                        >
                                            <svg viewBox="0 0 20 20" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                                                <path d="M10.6 4.2 4.8 10l5.8 5.8v-4.1h7.2V8.3h-7.2V4.2z" />
                                            </svg>
                                        </button>
                                    )}
                                </div>
                                {dirBrowse?.loading && <div className="px-2 py-2 text-[11px] text-[#999]">{t('runProgressFiles.loading')}</div>}
                                {!dirBrowse?.loading && dirBrowse?.error && <div className="px-2 py-2 text-[11px] text-[#b03030]">{dirBrowse.error}</div>}
                                {!dirBrowse?.loading && !dirBrowse?.error && dirBrowse?.notice && (
                                    <div className="px-2 py-4 text-center text-[11px] leading-5 text-[#999]">{dirBrowse.notice}</div>
                                )}
                                {!dirBrowse?.loading && !dirBrowse?.error && !dirBrowse?.notice && stepDirNotice && (
                                    <div className="px-2 py-4 text-center text-[11px] leading-5 text-[#999]">{stepDirNotice}</div>
                                )}
                                {!dirBrowse?.loading && !dirBrowse?.error && !dirBrowse?.notice && !stepDirNotice && visibleDirFiles.length === 0 && (
                                    <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">{t('runProgressFiles.emptyDir')}</div>
                                )}
                                {!dirBrowse?.loading && !dirBrowse?.error && !dirBrowse?.notice && visibleDirFiles.map((file) => {
                                    const filePath = file.path || `${String(dirBrowse.path || '').replace(/\/+$/, '')}/${file.name}`;
                                    return (
                                        <button
                                            key={filePath}
                                            type="button"
                                            onClick={() => {
                                                if (file.isDirectory) void loadDirectory(filePath);
                                                else void openFilePreview(file, filePath);
                                            }}
                                            className={`w-full px-2 py-1 text-left text-[12px] flex items-center gap-1.5 ${selectedFilePath === filePath ? 'bg-[#e8f0fb]' : 'hover:bg-[#eef5ff]'}`}
                                            title={file.isLink ? `${filePath} -> ${file.linkTarget}` : filePath}
                                        >
                                            <span className="w-4 flex items-center justify-center flex-shrink-0">
                                                {file.isDirectory
                                                    ? <FolderIcon className="w-4 h-4" />
                                                    : <NewFileIcon className="w-3.5 h-3.5" />}
                                            </span>
                                            <span className={`min-w-0 flex-1 truncate ${selectedFilePath === filePath ? 'text-[#2f6fd0] font-medium' : (file.isLink ? 'text-[#2f6fd0]' : 'text-[#555]')}`}>{file.name}</span>
                                            <span className="text-[10px] text-[#aaa] shrink-0">{file.isDirectory ? '' : formatFileSize(file.size)}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </aside>

                        {/* 内容区域 */}
                        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-white select-text">
                            {auxTab === 'summary' && !filePreview ? (
                                <div className="flex-1 min-h-0 overflow-auto thin-scrollbar bg-white select-text">
                                    <StatusSummaryTable summary={displayStatusSummary} loading={statusSummaryLoading} auxFiles={auxFileSummaries} auxLoading={auxSummariesLoading} command={selectedTask?.command || ''} />
                                </div>
                            ) : (auxTab === 'detail' || filePreview) ? (
                                <>
                            <div className="h-8 px-2 flex items-center gap-1.5 border-b border-[#eee] flex-shrink-0 bg-[#fafafa]">
                                <span
                                    className="min-w-0 flex-1 truncate text-[11px] text-[#555]"
                                    title={filePreview?.path || filePreview?.name || ''}
                                >
                                    {filePreview?.name || t('runProgressFiles.contentArea')}
                                </span>
                                {filePreview && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setFilePreview(null);
                                            setSelectedFilePath('');
                                        }}
                                        className="w-5 h-5 flex items-center justify-center rounded text-[#888] hover:bg-[#e5e5e5] hover:text-[#333]"
                                        title={t('runProgressFiles.closeContent')}
                                    >✕</button>
                                )}
                            </div>
                            {filePreview ? (
                                <div
                                    ref={previewRef}
                                    className="flex-1 min-h-0 overflow-auto thin-scrollbar bg-white select-text"
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        setContentMenu({
                                            x: Math.min(event.clientX, window.innerWidth - 130),
                                            y: Math.min(event.clientY, window.innerHeight - 90),
                                        });
                                    }}
                                >
                                    {filePreview.truncated && (
                                        <div className="px-2 pt-2 text-[11px] text-[#a66a12]">{t('runProgressFiles.previewTruncated')}</div>
                                    )}
                                    <pre className="m-0 p-2 text-[#333] text-[12px] leading-5 whitespace-pre-wrap select-text">
                                        {filePreview.loading
                                            ? t('runProgressFiles.readingFile')
                                            : (filePreview.error
                                                ? <span className="text-[#b03030]">{filePreview.error}</span>
                                                : (filePreview.content
                                                    ? filePreview.content
                                                    : <span className="text-[#aaaaaa]">{t('runProgressFiles.emptyFile')}</span>))}
                                    </pre>
                                </div>
                            ) : (
                                <div className="flex-1 min-h-0 flex items-center justify-center text-[12px] text-[#aaa]">
                                    {t('runProgressFiles.clickFile')}
                                </div>
                            )}
                                </>
                            ) : (
                                <div className="flex-1 min-h-0 bg-white" />
                            )}
                        </section>
                    </div>
                </div>

                {contentMenu && (
                    <div
                        ref={contentMenuRef}
                        className="fixed z-[235] w-[120px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0.5"
                        style={{ left: contentMenu.x, top: contentMenu.y }}
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        <button
                            type="button"
                            onClick={() => { selectAllPreview(); setContentMenu(null); }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >{t('runProgressFiles.selectAll')}</button>
                        <button
                            type="button"
                            onClick={() => { void copyPreview(false); setContentMenu(null); }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >{t('runProgressFiles.copy')}</button>
                        <button
                            type="button"
                            onClick={() => { void copyPreview(true); setContentMenu(null); }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >{t('runProgressFiles.copyAll')}</button>
                    </div>
                )}

                {sampleMenu && (() => {
                    const sample = sampleMenu.sample;
                    return (
                        <div
                            ref={sampleMenuRef}
                            className="fixed z-[230] w-[130px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                            style={{ left: Math.min(sampleMenu.x, window.innerWidth - 140), top: Math.min(sampleMenu.y, window.innerHeight - 50) }}
                            onMouseDown={(event) => event.stopPropagation()}
                        >
                            {sample.status === 'completed' && (
                                <button
                                    type="button"
                                    disabled={!!busy}
                                    onClick={() => { setSampleMenu(null); setConfirmRerunSample(sample); }}
                                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#a66a12] hover:bg-[#fff7e8] disabled:opacity-40 disabled:cursor-not-allowed"
                                >{t('runProgressFiles.rerunSample')}</button>
                            )}
                            {['failed', 'canceled'].includes(sample.status) && (
                                <button
                                    type="button"
                                    disabled={!!busy}
                                    onClick={() => { setSampleMenu(null); retrySample(sample.sample_key); }}
                                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#2f6fd0] hover:bg-[#eef5ff] disabled:opacity-40 disabled:cursor-not-allowed"
                                >{t('runProgressFiles.retrySample')}</button>
                            )}
                            <button
                                type="button"
                                disabled={!!busy || ['completed', 'canceled', 'failed'].includes(sample.status)}
                                onClick={() => { setSampleMenu(null); setConfirmTerminateSample(sample); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                            >{sample.status === 'pending' ? t('runProgressFiles.cancelPendingSample') : t('runProgressFiles.terminateSample')}</button>
                        </div>
                    );
                })()}

                {flowMenu && (() => {
                    const task = flowMenu.task;
                    const terminal = ['completed', 'failed', 'canceled', 'skipped'].includes(task?.status);
                    const running = ['running', 'starting'].includes(task?.status);
                    return (
                        <div
                            ref={flowMenuRef}
                            className="fixed z-[230] w-[150px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                            style={{ left: Math.min(flowMenu.x, window.innerWidth - 160), top: Math.min(flowMenu.y, window.innerHeight - 80) }}
                            onMouseDown={(event) => event.stopPropagation()}
                        >
                            <button
                                type="button"
                                disabled={!!busy || running}
                                onClick={() => { setFlowMenu(null); setConfirmRerunFlow(flowMenu); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#a66a12] hover:bg-[#fff7e8] disabled:opacity-40 disabled:cursor-not-allowed"
                            >{t('runProgressFiles.rerunFlow')}</button>
                            <button
                                type="button"
                                disabled={!!busy || !terminal || task?.status === 'completed'}
                                onClick={() => { setFlowMenu(null); setConfirmCancelFlow(flowMenu); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                            >{t('runProgressFiles.cancelFlow')}</button>
                        </div>
                    );
                })()}

                {taskMenu && (
                    <div
                        ref={taskMenuRef}
                        className="fixed z-[230] w-[190px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                        style={{ left: Math.min(taskMenu.x, window.innerWidth - 170), top: Math.min(taskMenu.y, window.innerHeight - 50) }}
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        {taskMenu.task?.stale && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => { setConfirmDeleteStale(taskMenu); setTaskMenu(null); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#b03030] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed"
                            >{t('runProgressFiles.deleteStaleDir')}</button>
                        )}
                        {!taskMenu.task?.stale && ['completed', 'failed', 'canceled', 'pending'].includes(taskMenu.task?.status)
                            && taskMenu.task?.kind !== 'flow' && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => { setTaskMenu(null); setRerunIncludeDownstream(false); setConfirmRerunTask(taskMenu); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#a66a12] hover:bg-[#fff7e8] disabled:opacity-40 disabled:cursor-not-allowed"
                            >{t('runProgressFiles.rerunStep')}</button>
                        )}
                        {!taskMenu.task?.stale && ['running', 'starting'].includes(taskMenu.task?.status)
                            && taskMenu.task?.kind !== 'reference'
                            && taskMenu.task?.kind !== 'flow' && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => { const target = taskMenu; setTaskMenu(null); void cancelTaskAction(target.sample, target.task); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed"
                            >{t('runProgressFiles.cancelTask')}</button>
                        )}
                        {!taskMenu.task?.stale && taskMenu.task?.kind !== 'flow' && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => { setConfirmClearTask(taskMenu); setTaskMenu(null); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40 disabled:cursor-not-allowed"
                            >{t('runProgressFiles.clearStepDir')}</button>
                        )}
                    </div>
                )}

                {confirmRerunSample && (
                    <ConfirmDialog
                        title={t('runProgressFiles.replaySampleTitle')}
                        message={t('runProgressFiles.replaySampleMessage', { key: confirmRerunSample.sample_key })}
                        confirmText={t('runProgressFiles.replayConfirm')}
                        danger
                        onCancel={() => setConfirmRerunSample(null)}
                        onConfirm={() => {
                            const sample = confirmRerunSample;
                            setConfirmRerunSample(null);
                            void rerunSampleAction(sample);
                        }}
                    />
                )}

                {confirmRerunFlow && (
                    <ConfirmDialog
                        title={t('runProgressFiles.rerunFlow')}
                        message={t('runProgressFiles.rerunFlowMessage', { flow: confirmRerunFlow.task?.flowName || confirmRerunFlow.task?.logical_path || '' })}
                        confirmText={t('runProgressFiles.replayConfirm')}
                        danger
                        onCancel={() => setConfirmRerunFlow(null)}
                        onConfirm={() => {
                            const target = confirmRerunFlow;
                            setConfirmRerunFlow(null);
                            void rerunFlowAction(target.sample, target.task);
                        }}
                    />
                )}

                {confirmCancelFlow && (
                    <ConfirmDialog
                        title={t('runProgressFiles.cancelFlow')}
                        message={t('runProgressFiles.cancelFlowMessage', { flow: confirmCancelFlow.task?.flowName || confirmCancelFlow.task?.logical_path || '' })}
                        confirmText={t('runProgressFiles.terminateConfirm')}
                        danger
                        onCancel={() => setConfirmCancelFlow(null)}
                        onConfirm={() => {
                            const target = confirmCancelFlow;
                            setConfirmCancelFlow(null);
                            void cancelFlowAction(target.sample, target.task);
                        }}
                    />
                )}

                {confirmReloadPlan && (
                    <ConfirmDialog
                        wide
                        title={t('runProgressFiles.reloadPlan')}
                        message={t('runProgressFiles.reloadPlanMessage')}
                        confirmText={t('runProgressFiles.reloadPlanConfirm')}
                        content={(
                            <div className="mt-2 border-t border-[#eee] pt-2">
                                <div className="mb-1 text-[11px] font-medium text-[#666]">
                                    {t('runProgressFiles.diffTitle')}
                                    {Array.isArray(planStatus?.changes) && planStatus.changes.length > 0 ? ` (${planStatus.changes.length})` : ''}
                                </div>
                                {Array.isArray(planStatus?.changes) && planStatus.changes.length > 0 ? (
                                    <div className="max-h-[280px] overflow-y-auto thin-scrollbar pr-1">
                                        {(() => {
                                            const categoryOf = (change) => change.category || (change.type === 'config'
                                                ? (String(change.label || '').startsWith('commands.') ? 'software' : 'runmode')
                                                : 'flow');
                                            return [
                                                { key: 'flow', label: t('runProgressFiles.diffCategoryFlow') },
                                                { key: 'software', label: t('runProgressFiles.diffCategorySoftware') },
                                                { key: 'inputs', label: t('runProgressFiles.diffCategoryInputs') },
                                                { key: 'runmode', label: t('runProgressFiles.diffCategoryRunMode') },
                                            ].map((group) => ({
                                                ...group,
                                                items: planStatus.changes.filter((change) => categoryOf(change) === group.key),
                                            })).filter((group) => group.items.length > 0).map((group) => (
                                                <div key={group.key} className="mb-2 last:mb-0">
                                                    <div className="flex items-center gap-1.5 h-5 text-[11px] font-semibold text-[#444] whitespace-nowrap">
                                                        <span className="h-3 w-[2px] bg-[#4a90d9]" />
                                                        <span>{group.label}</span>
                                                        <span className="font-normal text-[#999]">{group.items.length}</span>
                                                    </div>
                                                    <div className="pl-2 border-l border-[#e5e5e5]">
                                                        {group.items.map((change, index) => {
                                                            const typeLabel = change.type === 'added'
                                                                ? t('runProgressFiles.diffAdded')
                                                                : change.type === 'removed'
                                                                    ? t('runProgressFiles.diffRemoved')
                                                                    : change.type === 'config'
                                                                        ? t('runProgressFiles.diffConfig')
                                                                        : t('runProgressFiles.diffChanged');
                                                            const typeClass = change.type === 'added'
                                                                ? 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]'
                                                                : change.type === 'removed'
                                                                    ? 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]'
                                                                    : 'bg-[#fff7e8] text-[#a66a12] border-[#f1d7ab]';
                                                            const text = `${change.sampleKey ? `${change.sampleKey} / ` : ''}${change.label}`
                                                                + (Array.isArray(change.fields) && change.fields.length > 0 ? `  ·  ${change.fields.join(' / ')}` : '');
                                                            return (
                                                                <div
                                                                    key={`${change.type}:${change.sampleKey || ''}:${change.label}:${index}`}
                                                                    className="flex items-center gap-1.5 h-5 text-[11px] leading-5 whitespace-nowrap"
                                                                    title={text}
                                                                >
                                                                    <span className={`shrink-0 px-1 rounded border text-[10px] ${typeClass}`}>{typeLabel}</span>
                                                                    <span className="min-w-0 flex-1 truncate text-[#333]">{text}</span>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>
                                                </div>
                                            ));
                                        })()}
                                    </div>
                                ) : (
                                    <div className="text-[11px] text-[#888]">{t('runProgressFiles.diffEmpty')}</div>
                                )}
                            </div>
                        )}
                        onCancel={() => setConfirmReloadPlan(false)}
                        onConfirm={() => {
                            setConfirmReloadPlan(false);
                            void reloadPlanAction();
                        }}
                    />
                )}

                {confirmDeleteStale && (
                    <ConfirmDialog
                        title={t('runProgressFiles.deleteStaleDir')}
                        message={t('runProgressFiles.deleteStaleDirMessage')}
                        confirmText={t('runProgressFiles.deleteStaleConfirm')}
                        danger
                        onCancel={() => setConfirmDeleteStale(null)}
                        onConfirm={() => {
                            const target = confirmDeleteStale;
                            setConfirmDeleteStale(null);
                            void deleteStaleTaskAction(target.task);
                        }}
                    />
                )}

                {confirmClearTask && (
                    <ConfirmDialog
                        title={t('runProgressFiles.clearStepDirTitle')}
                        message={t('runProgressFiles.clearStepDirMessage')}
                        confirmText={t('runProgressFiles.clearStepConfirm')}
                        danger
                        onCancel={() => setConfirmClearTask(null)}
                        onConfirm={() => {
                            const target = confirmClearTask;
                            setConfirmClearTask(null);
                            void clearTaskDirAction(target.sample, target.task);
                        }}
                    />
                )}

                {confirmRerunTask && (
                    <ConfirmDialog
                        title={t('runProgressFiles.replayStepTitle')}
                        message={t('runProgressFiles.replayStepMessageOnly', { step: localizeLogicalPath(confirmRerunTask.task?.logical_path || confirmRerunTask.task?.node_id || '', t) })}
                        confirmText={t('runProgressFiles.replayConfirm')}
                        danger
                        content={(
                            <label className="mt-3 flex items-start gap-2 text-[12px] text-[#555] cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={rerunIncludeDownstream}
                                    onChange={(event) => setRerunIncludeDownstream(event.target.checked)}
                                    className="mt-0.5 accent-[#4a90d9]"
                                />
                                <span>{t('runProgressFiles.replayStepIncludeDownstream')}</span>
                            </label>
                        )}
                        onCancel={() => setConfirmRerunTask(null)}
                        onConfirm={() => {
                            const target = confirmRerunTask;
                            const includeDownstream = rerunIncludeDownstream;
                            setConfirmRerunTask(null);
                            void rerunTaskAction(target.sample, target.task, includeDownstream);
                        }}
                    />
                )}

                {confirmTerminateSample && (
                    <ConfirmDialog
                        title={t('runProgressFiles.terminateSampleTitle')}
                        message={t('runProgressFiles.terminateSampleMessage', { key: confirmTerminateSample.sample_key })}
                        confirmText={t('runProgressFiles.terminateConfirm')}
                        danger
                        onCancel={() => setConfirmTerminateSample(null)}
                        onConfirm={() => {
                            const sampleKey = confirmTerminateSample.sample_key;
                            setConfirmTerminateSample(null);
                            cancelSample(sampleKey);
                        }}
                    />
                )}

                {confirmTerminate && (
                    <ConfirmDialog
                        title={t('runProgressFiles.terminateTitle')}
                        message={t('runProgressFiles.terminateMessage')}
                        confirmText={t('runProgressFiles.terminateConfirm')}
                        danger
                        onCancel={() => setConfirmTerminate(false)}
                        onConfirm={() => {
                            setConfirmTerminate(false);
                            control('runCancel');
                        }}
                    />
                )}

                {!win.maximized && (
                    <>
                        <div
                            className="absolute right-0 top-0 bottom-2 w-2 cursor-ew-resize z-[5]"
                            onMouseDown={startWindowResize}
                        />
                        <div
                            className="absolute left-2 right-0 bottom-0 h-2 cursor-ns-resize z-[5]"
                            onMouseDown={startWindowResize}
                        />
                        <div
                            className="absolute right-0 bottom-0 w-3 h-3 cursor-se-resize z-[6]"
                            onMouseDown={startWindowResize}
                        />
                    </>
                )}
            </div>
        </div>
    );
}
