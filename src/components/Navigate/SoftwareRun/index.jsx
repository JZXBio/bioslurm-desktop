import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';
import FileTypeIcon from '../../MiddlePanel/FileManager/components/FileIcon';
import { ACTIVATION_LABELS, activationSubDetail } from '../SoftwareInterface/utils/softwareMeta';
import RunCard, { StatusBadge } from './RunCard';
import FlowPickerModal from './FlowPickerModal';
import CommandConfigTable from './CommandConfigTable';
import MatrixModal from './MatrixModal';
import InputConfigSection from './InputConfigSection';
import RunFlowViewer from './RunFlowViewer';
import RunModeConfig from './run/RunModeConfig';
import RunProgressModal from './run/RunProgressModal';
import RunStorageModal from './RunStorageModal';
import ConfirmDialog from '../SoftwareBase/shared/ConfirmDialog';
import InlineClearButton from '../SoftwareBase/shared/InlineClearButton';
import useSoftwareOptions from './useSoftwareOptions';
import useRunList from './useRunList';
import { getCurrentUserUuid, onUserChange } from '../../../services/userService';
import { formatSize } from '../../MiddlePanel/FileManager/utils/fileHelpers';
import {
    RUN_TABS, RUN_STEPS, ensureRunDirOnce, makeDefaultDraft, splitRunPath,
    normalizeInputMode, matrixParseError, shellSingleQuote, parseMatrix, joinRunPath,
    isFlowRecord, absolutizePath, shellQuotePath, getUserId, formatTime, rebaseRunHomePath,
} from './runModel';


const RUN_HISTORY_LS_KEY = 'bioslurm_software_run_history';
const RUN_HISTORY_LS_VERSION = 1;
const RUN_HISTORY_MAX = 10;

const RUN_STAGE_KEYS = {
    '恢复运行状态': 'stageRestoreRun',
    '清理未完成步骤目录': 'stageCleanIncomplete',
    '启动 Orchestrator': 'stageStartOrchestrator',
    '清理旧运行': 'stageCleanOldRun',
    '删除远端运行目录': 'stageDeleteRemoteDir',
    '清理完成': 'stageCleanDone',
    '生成运行计划': 'stageGeneratePlan',
    '计算输入指纹': 'stageInputFingerprint',
    '检查可复用运行': 'stageCheckReusable',
    '恢复已有运行': 'stageResumeRun',
    '创建运行记录': 'stageCreateRun',
    '创建任务列表': 'stageCreateTasks',
    '提交 Slurm 作业': 'stageSubmitSlurm',
    '准备远程目录': 'stagePrepareRemoteDir',
    '迁移旧运行到 Orchestrator': 'stageMigrateRun',
    '强制终止远程进程': 'stageKillRemote',
    '等待任务退出': 'stageWaitTaskExit',
    '等待超时，准备强制终止': 'stageWaitTimeout',
    '强制终止样本进程': 'stageKillSample',
    '发送终止请求': 'stageSendTerminate',
    '发送终止样本请求': 'stageSendTerminateSample',
    '等待样本任务退出': 'stageWaitSampleExit',
    '运行已自然完成': 'stageFinish',
};

const RUN_DETAIL_KEYS = {
    '点击开始执行重新运行': 'stageCleanDetail',
    '运行已自然完成': 'detailRunFinished',
    '远程进程已确认结束': 'detailProcessEnded',
    '未发现运行中进程': 'detailNoProcess',
    '按步骤判断是否需要重跑': 'detailRerunByStep',
    '调度器已启动': 'detailSchedulerStarted',
    'Slurm 模式': 'detailSlurmMode',
};

function localizeRunStage(stage, t) {
    const key = RUN_STAGE_KEYS[stage];
    return key ? t(`softwareRunMain.${key}`) : stage;
}

function localizeRunDetail(detail, t) {
    if (!detail) return '';
    const key = RUN_DETAIL_KEYS[detail];
    if (key) return t(`softwareRunMain.${key}`);
    let match = detail.match(/^检查 (\d+) 个计划任务$/);
    if (match) return t('softwareRunMain.detailCheckedTasks', { count: match[1] });
    match = detail.match(/^(\d+) 个样本$/);
    if (match) return t('softwareRunMain.detailSamples', { count: match[1] });
    match = detail.match(/^(\d+) 个任务$/);
    if (match) return t('softwareRunMain.detailTasks', { count: match[1] });
    match = detail.match(/^已等待 (\d+) 秒$/);
    if (match) return t('softwareRunMain.detailWaitedSeconds', { count: match[1] });
    match = detail.match(/^样本 (.+) 已结束$/);
    if (match) return t('softwareRunMain.detailSampleEnded', { key: match[1] });
    match = detail.match(/^样本 (.+)$/);
    if (match) return t('softwareRunMain.detailSample', { key: match[1] });
    match = detail.match(/^远程进程仍在运行: (.+)$/);
    if (match) return t('softwareRunMain.detailRemoteAlive', { list: match[1] });
    match = detail.match(/^样本进程仍在运行: (.+)$/);
    if (match) return t('softwareRunMain.detailSampleAlive', { list: match[1] });
    return detail;
}

function loadRunHistory() {
    try {
        const raw = localStorage.getItem(RUN_HISTORY_LS_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!parsed || parsed._v !== RUN_HISTORY_LS_VERSION) return [];
        if (!Array.isArray(parsed.items)) return [];
        return parsed.items
            .filter((item) => item && item.id)
            .slice(0, RUN_HISTORY_MAX);
    } catch {
        return [];
    }
}

function saveRunHistory(items) {
    try {
        localStorage.setItem(RUN_HISTORY_LS_KEY, JSON.stringify({
            _v: RUN_HISTORY_LS_VERSION,
            items: (items || []).slice(0, RUN_HISTORY_MAX).map((item) => ({
                id: item.id,
                name: item.name,
                action: item.action,
                at: item.at,
            })),
        }));
    } catch {
        /* ignore */
    }
}

const ACTIVE_RUN_STATUSES = new Set([
    'preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown',
]);

function isActiveRun(run) {
    return !!run && ACTIVE_RUN_STATUSES.has(run.status);
}

function FileIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 20 20" className={className} fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
            <path d="M5 2.5h7l3.5 3.5v11.5h-10.5z" />
            <path d="M12 2.5V6h3.5" />
        </svg>
    );
}

function regenerateRunIntermediate(value) {
    const text = String(value || '').replace(/\/+$/, '');
    if (!text) return value;
    const date = new Date();
    const pad = (item) => String(item).padStart(2, '0');
    const stamp = date.getFullYear()
        + pad(date.getMonth() + 1)
        + pad(date.getDate())
        + pad(date.getHours())
        + pad(date.getMinutes())
        + pad(date.getSeconds());
    const suffix = Math.random().toString(36).slice(2, 7);
    const slash = text.lastIndexOf('/');
    const base = slash > 0 ? text.slice(0, slash) : text;
    return base + '/' + stamp + '_' + suffix;
}

export default function SoftwareRunWorkspace({ visible = true, connected = true }) {
    const { t } = useTranslation();
    const [viewMode, setViewMode] = useState('card');
    const [tab, setTab] = useState('all');
    const [search, setSearch] = useState('');
    const [runHistory, setRunHistory] = useState(() => loadRunHistory());
    const [flowViewerOpen, setFlowViewerOpen] = useState(false);
    const [flowViewerPath, setFlowViewerPath] = useState([]);
    const [flowViewerKey, setFlowViewerKey] = useState(0);
    const [runSplitPct, setRunSplitPct] = useState(50);
    const [schedulerStatus, setSchedulerStatus] = useState(null);
    const [schedulerConfigOpen, setSchedulerConfigOpen] = useState(false);
    const [schedulerConfig, setSchedulerConfig] = useState({ idleExitSeconds: 60, logMaxBytes: 5 * 1024 * 1024 });
    const [schedulerConfigSaving, setSchedulerConfigSaving] = useState(false);
    const [schedulerDialogOpen, setSchedulerDialogOpen] = useState(false);
    const [schedulerLogs, setSchedulerLogs] = useState({ log: '', boot: '', structured: '', loading: false, error: '' });
    const [schedulerLogMode, setSchedulerLogMode] = useState('text');
    const [schedulerRestarting, setSchedulerRestarting] = useState(false);
    const [schedulerDiagnosticsCopying, setSchedulerDiagnosticsCopying] = useState(false);
    const [schedulerExporting, setSchedulerExporting] = useState(false);
    const [schedulerRepairing, setSchedulerRepairing] = useState(false);
    const [hoverRunHistory, setHoverRunHistory] = useState(false);
    const runSplitRef = useRef(null);
    const [selectedRunIds, setSelectedRunIds] = useState([]);
    const [lastRunId, setLastRunId] = useState(null);
    const [runSelectionBox, setRunSelectionBox] = useState(null);
    const runListRef = useRef(null);
    const runDragRef = useRef(null);
    const suppressRunClickRef = useRef(false);
    const [userUuid, setUserUuid] = useState(() => getUserId() || getCurrentUserUuid());

    useEffect(() => {
        saveRunHistory(runHistory);
    }, [runHistory]);

    useEffect(() => {
        const unsubscribe = onUserChange(({ uuid }) => {
            if (uuid) setUserUuid(uuid);
        });
        return unsubscribe;
    }, []);

    useEffect(() => {
        if (!visible) return;
        const currentUuid = getUserId() || getCurrentUserUuid();
        if (currentUuid) setUserUuid(currentUuid);
    }, [visible]);
    useEffect(() => {
        if (!visible) return undefined;
        let cancelled = false;
        const loadSchedulerStatus = async () => {
            try {
                const res = await window.electronAPI?.runSchedulerStatus?.();
                if (!cancelled) setSchedulerStatus(res?.scheduler || null);
            } catch {
                if (!cancelled) setSchedulerStatus(null);
            }
        };
        void loadSchedulerStatus();
        const timer = setInterval(() => { void loadSchedulerStatus(); }, 5000);
        return () => {
            cancelled = true;
            clearInterval(timer);
        };
    }, [visible]);

    const openSchedulerSettings = async () => {
        setSchedulerConfigOpen(true);
        try {
            const res = await window.electronAPI?.runSchedulerConfig?.();
            if (res?.config) setSchedulerConfig(res.config);
        } catch { /* keep defaults */ }
    };

    const saveSchedulerSettings = async () => {
        setSchedulerConfigSaving(true);
        try {
            const res = await window.electronAPI?.runSchedulerConfigSave?.(schedulerConfig);
            if (res?.config) setSchedulerConfig(res.config);
        } finally {
            setSchedulerConfigSaving(false);
        }
    };

    const openSchedulerDialog = async () => {
        setSchedulerDialogOpen(true);
        setSchedulerLogs((previous) => ({ ...previous, loading: true, error: '' }));
        try {
            const [statusRes, logsRes] = await Promise.all([
                window.electronAPI?.runSchedulerStatus?.(),
                window.electronAPI?.runSchedulerLogs?.(400),
            ]);
            if (statusRes?.scheduler) setSchedulerStatus(statusRes.scheduler);
            const logs = logsRes?.logs || {};
            setSchedulerLogs({
                log: logs.log || '',
                boot: logs.boot || '',
                structured: logs.structured || '',
                loading: false,
                error: logs.error || '',
            });
        } catch (error) {
            setSchedulerLogs({ log: '', boot: '', structured: '', loading: false, error: error.message || '' });
        }
    };

    const repairSchedulerConsistency = async () => {
        setSchedulerRepairing(true);
        try {
            await window.electronAPI?.runConsistencyRepair?.();
            await reloadSchedulerDetails();
        } finally {
            setSchedulerRepairing(false);
        }
    };

    const exportSchedulerDiagnostics = async () => {
        setSchedulerExporting(true);
        try {
            await window.electronAPI?.runSchedulerDiagnosticsSave?.();
        } finally {
            setSchedulerExporting(false);
        }
    };

    const copySchedulerDiagnostics = async () => {
        setSchedulerDiagnosticsCopying(true);
        try {
            const res = await window.electronAPI?.runSchedulerDiagnostics?.();
            const text = res?.diagnostics?.text || '';
            if (text) await window.electronAPI?.clipboardWriteText?.(text);
        } finally {
            setSchedulerDiagnosticsCopying(false);
        }
    };

    const restartSchedulerNow = async () => {
        setSchedulerRestarting(true);
        try {
            const res = await window.electronAPI?.runSchedulerRestart?.();
            if (res?.scheduler) setSchedulerStatus(res.scheduler);
            await reloadSchedulerDetails();
        } finally {
            setSchedulerRestarting(false);
        }
    };

    const reloadSchedulerDetails = async () => {
        setSchedulerLogs((previous) => ({ ...previous, loading: true, error: '' }));
        try {
            const [statusRes, logsRes] = await Promise.all([
                window.electronAPI?.runSchedulerStatus?.(),
                window.electronAPI?.runSchedulerLogs?.(400),
            ]);
            if (statusRes?.scheduler) setSchedulerStatus(statusRes.scheduler);
            const logs = logsRes?.logs || {};
            setSchedulerLogs({
                log: logs.log || '',
                boot: logs.boot || '',
                loading: false,
                error: logs.error || '',
            });
        } catch (error) {
            setSchedulerLogs((previous) => ({ ...previous, loading: false, error: error.message || '' }));
        }
    };

    const {
        runs,
        loading,
        error,
        setError,
        setSelectedId,
        load,
        visibleRuns,
    } = useRunList({ visible, userUuid, tab });
    const runningRuns = useMemo(
        () => (connected ? runs.filter(isActiveRun) : []),
        [runs, connected]
    );
    const schedulerBusy = Boolean(schedulerStatus?.online && (Number(schedulerStatus.activeRuns) > 0 || runningRuns.length > 0));
    const schedulerWorking = Boolean(schedulerBusy || (schedulerStatus?.online && schedulerStatus?.working));
    const displayRuns = useMemo(() => {
        if (!connected) return [];
        const keyword = search.trim().toLowerCase();
        if (!keyword) return visibleRuns;
        return visibleRuns.filter((run) => [
            run.name,
            run.command_flow_name,
            run.status,
            run.error_message,
        ].some((value) => String(value || '').toLowerCase().includes(keyword)));
    }, [visibleRuns, search, connected]);
    const effectiveHistory = connected ? runHistory : [];
    const displayLoading = connected && loading;
    const [createOpen, setCreateOpen] = useState(false);
    const [editorWin, setEditorWin] = useState({ x: 120, y: 80, w: 620, h: 430, maximized: false, minimized: false });
    const editorRef = useRef(null);
    const editorRestoreRef = useRef(null);
    const [titleBarSlot, setTitleBarSlot] = useState(null);
    const runRootRef = useRef(null);
    const [runStage, setRunStage] = useState(null);

    useEffect(() => {
        const unsubscribe = window.electronAPI?.onRunStage?.((payload) => {
            if (!payload?.stage) return;
            setRunStage({
                stage: payload.stage,
                detail: payload.detail || '',
                kind: payload.kind || 'prepare',
                sourceRunId: payload.sourceRunId || '',
                sessionId: payload.sessionId || '',
            });
            if (['finished', 'terminateFailed', 'started'].includes(payload.stage)) {
                window.dispatchEvent(new CustomEvent('bioslurm-run-stage-refresh'));
            }
        });
        return () => { unsubscribe?.(); };
    }, []);

    useEffect(() => {
        const clearPrepareStage = () => {
            setRunStage((previous) => (previous && previous.kind !== 'cancel' ? null : previous));
        };
        window.addEventListener('bioslurm-run-stage-active', clearPrepareStage);
        return () => window.removeEventListener('bioslurm-run-stage-active', clearPrepareStage);
    }, []);

    useEffect(() => {
        if (!runStage) return undefined;
        if (!['started', 'finished'].includes(runStage.stage)) return undefined;
        const timer = setTimeout(() => setRunStage(null), 4000);
        return () => clearTimeout(timer);
    }, [runStage]);

    useEffect(() => {
        if (!error) return undefined;
        const timer = setTimeout(() => setError(''), 4500);
        return () => clearTimeout(timer);
    }, [error, setError]);

    const openRunFlowViewer = useCallback((path = []) => {
        setFlowViewerPath(path);
        setFlowViewerKey((key) => key + 1);
        setFlowViewerOpen(true);
    }, []);

    const selectRun = (run, event) => {
        if (suppressRunClickRef.current) {
            suppressRunClickRef.current = false;
            return;
        }
        const ctrl = event?.ctrlKey || event?.metaKey;
        const shift = event?.shiftKey;
        let next;
        if (shift) {
            const ordered = displayRuns || [];
            const anchor = ordered.some((item) => item.id === lastRunId)
                ? lastRunId
                : (selectedRunIds[selectedRunIds.length - 1] || run.id);
            const from = ordered.findIndex((item) => item.id === anchor);
            const to = ordered.findIndex((item) => item.id === run.id);
            const range = from >= 0 && to >= 0
                ? ordered.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.id)
                : [run.id];
            next = ctrl
                ? [...new Set([...selectedRunIds, ...range])]
                : range;
        } else if (ctrl) {
            next = selectedRunIds.includes(run.id)
                ? selectedRunIds.filter((id) => id !== run.id)
                : [...selectedRunIds, run.id];
        } else {
            next = [run.id];
        }
        setSelectedRunIds(next);
        setSelectedId(next.includes(run.id) ? run.id : (next[next.length - 1] || null));
        setLastRunId(run.id);
    };

    const openRunMenu = (event, run) => {
        event.preventDefault();
        event.stopPropagation();
        setBlankRunMenu(null);
        if (!run?.id) return;
        const inSelection = selectedRunIds.includes(run.id);
        const ids = inSelection ? [...selectedRunIds] : [run.id];
        if (!inSelection) {
            setSelectedRunIds([run.id]);
            setSelectedId(run.id);
            setLastRunId(run.id);
        }
        setRunMenu({ x: event.clientX, y: event.clientY, run, ids });
    };

    const duplicateRun = async (run) => {
        if (!run?.id) return;
        setRunMenu(null);
        setError('');
        try {
            const res = await window.electronAPI?.softwareRunGet?.(run.id);
            if (!res?.success || !res.record) throw new Error(res?.error || t('sharedUi.copyFailed'));
            const source = res.record;
            const sourceConfig = source.config && typeof source.config === 'object'
                ? source.config
                : (() => { try { return JSON.parse(source.config || '{}'); } catch { return {}; } })();
            const nextDraft = makeDefaultDraft();
            const resolvedHome = homeDir || await ensureRunDirOnce();
            const intermediateDir = resolvedHome
                ? absolutizePath(nextDraft.intermediate, resolvedHome)
                : nextDraft.intermediate;
            const saved = await window.electronAPI.softwareRunSave({
                user_uuid: userUuid,
                name: `${source.name || t('softwareRunMain.untitledJob')}${t('finalUi.copySuffix')}`,
                status: 'pending',
                command_flow_id: source.command_flow_id || '',
                command_flow_name: source.command_flow_name || '',
                config: { ...sourceConfig, intermediate_dir: intermediateDir },
            });
            if (!saved?.success || !saved.record) throw new Error(saved?.error || t('sharedUi.copyFailed'));
            await load();
            setSelectedRunIds([saved.record.id]);
            setSelectedId(saved.record.id);
            setLastRunId(saved.record.id);
        } catch (e) {
            setError(e.message || t('sharedUi.copyFailed'));
        }
    };

    const openRunStorage = (runId) => {
        if (!runId) return;
        setProgressRunId(runId);
        setStorageRequest((value) => value + 1);
    };

    const openOrphanStorage = () => {
        setRunStorageModal({ open: true, mode: 'orphans', runId: '' });
    };

    const openDeleteRunsConfirm = (ids, options = {}) => {
        const unique = [...new Set(ids || [])].filter(Boolean);
        if (unique.length === 0) return;
        setDeleteRunsConfirm(unique);
        setDeleteFilesChecked(!!options.defaultDeleteFiles);
        setDeleteFolderInfo({ loading: true, bytes: 0, roots: [], error: '' });
        const seq = deleteFolderInfoSeqRef.current + 1;
        deleteFolderInfoSeqRef.current = seq;
        (async () => {
            const results = await Promise.all(unique.map(async (id) => {
                try {
                    return await window.electronAPI?.softwareRunFolderInfo?.(id);
                } catch (error) {
                    return { success: false, error: error.message };
                }
            }));
            if (deleteFolderInfoSeqRef.current !== seq) return;
            const roots = [...new Set(results.flatMap((item) => (item?.roots || [])))];
            const bytes = results.reduce((sum, item) => sum + Math.max(0, Number(item?.bytes) || 0), 0);
            const error = results.find((item) => item?.error)?.error || '';
            setDeleteFolderInfo({ loading: false, bytes, roots, error });
        })();
    };

    const deleteRuns = async (ids, options = {}) => {
        const unique = [...new Set(ids || [])].filter(Boolean);
        if (unique.length === 0) return;
        const hasActive = unique.some((id) => isActiveRun(runs.find((run) => run.id === id)));
        if (hasActive) {
            setDeleteRunsConfirm(null);
            setDeleteFilesChecked(false);
            setDeleteFolderInfo(null);
            setRunMenu(null);
            setError(t('softwareRunMain.errRunningDelete'));
            return;
        }
        setDeleteRunsConfirm(null);
        setDeleteFilesChecked(false);
        setDeleteFolderInfo(null);
        setRunMenu(null);
        const results = await Promise.all(unique.map(async (id) => {
            try {
                const res = await window.electronAPI?.softwareRunDelete?.(id, { deleteFiles: !!options.deleteFiles });
                return res?.success ? null : (res?.error || t('softwareRunMain.deleteFailed'));
            } catch (e) {
                return e.message || t('softwareRunMain.deleteFailed');
            }
        }));
        const failed = results.filter(Boolean);
        setSelectedRunIds((prev) => prev.filter((id) => !unique.includes(id)));
        setSelectedId((prev) => (unique.includes(prev) ? null : prev));
        setLastRunId((prev) => (unique.includes(prev) ? null : prev));
        setRunHistory((prev) => prev.filter((entry) => !unique.includes(entry.id)));
        setProgressRunId((prev) => (unique.includes(prev) ? '' : prev));
        await load();
        if (failed.length > 0) setError(failed[0]);
    };

    const restoreHiddenRun = async (run) => {
        if (!run?.id) return;
        setRunMenu(null);
        try {
            const res = await window.electronAPI?.softwareRunRestore?.(run.id);
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.restoreHiddenFailed'));
            await load();
        } catch (e) {
            setError(e.message || t('softwareRunMain.restoreHiddenFailed'));
        }
    };

    const cleanRunNow = async (run) => {
        if (!run?.id) return;
        setCleanRunTarget(null);
        setRunMenu(null);
        setError('');
        try {
            const res = await window.electronAPI?.softwareRunClean?.(run.id, run.session?.id || '');
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.cleanFailed'));
            await load();
            const nextRunId = res.session?.id || '';
            if (nextRunId) {
                // Force the progress modal to remount so it drops stale task/sample
                // rows from before the remote directories were deleted.
                setProgressRunId('');
                setTimeout(() => setProgressRunId(nextRunId), 0);
            } else {
                setProgressRunId('');
            }
        } catch (e) {
            setError(e.message || t('softwareRunMain.cleanFailed'));
        }
    };

    const openBlankRunMenu = (event) => {
        if (event.target.closest?.('[data-run-id]')) return;
        event.preventDefault();
        setRunMenu(null);
        setBlankRunMenu({ x: event.clientX, y: event.clientY });
    };

    const handleRunAreaMouseDown = (event) => {
        if (event.button !== 0) return;
        if (event.target.closest?.('input,textarea,select,a')) return;
        const item = event.target.closest?.('[data-run-id]');
        const baseIds = [...selectedRunIds];
        runDragRef.current = {
            down: true,
            startX: event.clientX,
            startY: event.clientY,
            baseIds,
            dragged: false,
            startedOnItem: !!item,
        };
    };

    useEffect(() => {
        const onMove = (event) => {
            const drag = runDragRef.current;
            if (!drag?.down) return;
            const dx = Math.abs(event.clientX - drag.startX);
            const dy = Math.abs(event.clientY - drag.startY);
            if (!drag.dragged && dx < 4 && dy < 4) return;
            drag.dragged = true;
            event.preventDefault();
            const left = Math.min(drag.startX, event.clientX);
            const top = Math.min(drag.startY, event.clientY);
            const width = Math.abs(event.clientX - drag.startX);
            const height = Math.abs(event.clientY - drag.startY);
            setRunSelectionBox({ left, top, width, height });
            const container = runListRef.current;
            if (!container) return;
            const hits = [];
            container.querySelectorAll('[data-run-id]').forEach((el) => {
                const rect = el.getBoundingClientRect();
                if (rect.right >= left && rect.left <= left + width && rect.bottom >= top && rect.top <= top + height) {
                    hits.push(el.getAttribute('data-run-id'));
                }
            });
            const toggle = event.ctrlKey || event.metaKey;
            const additive = event.shiftKey;
            let next;
            if (toggle) {
                next = [...drag.baseIds];
                hits.forEach((id) => {
                    const index = next.indexOf(id);
                    if (index >= 0) next.splice(index, 1);
                    else next.push(id);
                });
            } else if (additive) {
                next = [...new Set([...drag.baseIds, ...hits])];
            } else {
                next = hits;
            }
            setSelectedRunIds(next);
            setSelectedId(next[next.length - 1] || null);
            const hovered = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-run-id]');
            const hoveredId = hovered?.getAttribute('data-run-id');
            if (hoveredId && next.includes(hoveredId)) setLastRunId(hoveredId);
            else if (next.length > 0) setLastRunId(next[next.length - 1]);
        };
        const onUp = () => {
            const drag = runDragRef.current;
            if (!drag?.down) return;
            if (drag.dragged) {
                suppressRunClickRef.current = true;
                setTimeout(() => { suppressRunClickRef.current = false; }, 60);
            } else if (!drag.startedOnItem) {
                setSelectedRunIds([]);
                setSelectedId(null);
            }
            runDragRef.current = { ...drag, down: false };
            setRunSelectionBox(null);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [selectedRunIds, setSelectedId]);

    useEffect(() => {
        const onKey = (event) => {
            const tag = String(event.target?.tagName || '').toLowerCase();
            if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target?.isContentEditable) return;
            if ((event.key === 'Delete' || event.key === 'Backspace') && selectedRunIds.length > 0 && !flowViewerOpen && !createOpen) {
                event.preventDefault();
                setDeleteRunsConfirm([...selectedRunIds]);
                return;
            }
            if (!(event.ctrlKey || event.metaKey) || String(event.key).toLowerCase() !== 'a') return;
            if (flowViewerOpen || createOpen) return;
            const root = runListRef.current;
            if (!root || root.offsetParent === null) return;
            event.preventDefault();
            const ids = displayRuns.map((run) => run.id);
            setSelectedRunIds(ids);
            setSelectedId(ids[ids.length - 1] || null);
            setLastRunId(ids[ids.length - 1] || null);
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [displayRuns, setSelectedId, flowViewerOpen, createOpen, selectedRunIds]);
    const [draft, setDraft] = useState(makeDefaultDraft);
    const [draftMeta, setDraftMeta] = useState({ createdAt: '', updatedAt: '', saveCount: 0 });
    const [savePathPrompt, setSavePathPrompt] = useState(null);
    const [step, setStep] = useState(1);
    const [commandSelections, setCommandSelections] = useState({});
    const [preSelections, setPreSelections] = useState({});
    const [inputValues, setInputValues] = useState({});
    const [inputMeta, setInputMeta] = useState({});
    const [matrixModal, setMatrixModal] = useState(null);
    const [matrixLibrary, setMatrixLibrary] = useState([]);
    const [matrixMenu, setMatrixMenu] = useState(null);
    const [inputTooltip, setInputTooltip] = useState(null);
    const [commandMenu, setCommandMenu] = useState(null);
    const pendingSelectionRef = useRef({});
    const selectionFlowRef = useRef('');
    const [runMenu, setRunMenu] = useState(null);
    const [blankRunMenu, setBlankRunMenu] = useState(null);
    const [deleteRunsConfirm, setDeleteRunsConfirm] = useState(null);
    const [deleteFilesChecked, setDeleteFilesChecked] = useState(false);
    const [deleteFolderInfo, setDeleteFolderInfo] = useState(null);
    const deleteFolderInfoSeqRef = useRef(0);
    const [runStorageModal, setRunStorageModal] = useState(null);
    const [storageRequest, setStorageRequest] = useState(0);
    const [cleanRunTarget, setCleanRunTarget] = useState(null);
    const [draftId, setDraftId] = useState('');
    const planVersionRef = useRef(0);
    const savedIntermediateRef = useRef('');
    useEffect(() => { if (!draftId) planVersionRef.current = 0; }, [draftId]);
    useEffect(() => { if (!draftId) { setDraftMeta({ createdAt: '', updatedAt: '', saveCount: 0 }); savedIntermediateRef.current = ''; } }, [draftId]);
    const editorActiveRun = useMemo(() => (
        draftId
            ? runs.find((run) => run.id === draftId && run.session?.id && isActiveRun(run)) || null
            : null
    ), [runs, draftId]);
    const [flowPickerOpen, setFlowPickerOpen] = useState(false);
    const [flowSearch, setFlowSearch] = useState('');
    const [selectedFlowRecord, setSelectedFlowRecord] = useState(null);
    const [flowSnapshot, setFlowSnapshot] = useState(null);
    const [flowViewerRect, setFlowViewerRect] = useState(null);
    const [pathPicker, setPathPicker] = useState({ open: false, mode: 'dir', target: null, path: '', input: '', entries: [], loading: false, error: '', history: [], selectedPath: '' });
    const [pickerMenu, setPickerMenu] = useState(null);
    const [pickerNewFolder, setPickerNewFolder] = useState(null);
    const [pickerDelete, setPickerDelete] = useState(null);
    const [pickerFilter, setPickerFilter] = useState('');
    const [pickerShowFolders, setPickerShowFolders] = useState(true);
    const [pickerShowFiles, setPickerShowFiles] = useState(true);
    const [homeDir, setHomeDir] = useState('');
    const [intermediateWarning, setIntermediateWarning] = useState('');
    const [pickerPanelWidth, setPickerPanelWidth] = useState(170);
    const pickerScrollRef = useRef(null);
    const pickerScrollPositionsRef = useRef(new Map());
    const filteredPickerEntries = useMemo(() => {
        const keyword = pickerFilter.trim().toLowerCase();
        return pathPicker.entries.filter((entry) => {
            if (entry.isDirectory ? !pickerShowFolders : !pickerShowFiles) return false;
            if (!keyword) return true;
            return String(entry.name || '').toLowerCase().includes(keyword);
        });
    }, [pathPicker.entries, pickerFilter, pickerShowFolders, pickerShowFiles]);
    const pickerVirtualizer = useVirtualizer({
        count: filteredPickerEntries.length,
        getScrollElement: () => pickerScrollRef.current,
        estimateSize: () => 30,
        overscan: 10,
    });

    useEffect(() => {
        if (!pathPicker.open || pathPicker.loading) return undefined;
        const el = pickerScrollRef.current;
        if (!el || !pathPicker.path) return undefined;
        const restore = () => {
            const savedTop = pickerScrollPositionsRef.current.get(pathPicker.path) || 0;
            if (pickerScrollRef.current === el) {
                el.scrollTop = savedTop;
            }
        };
        const raf = requestAnimationFrame(restore);
        let resizeRaf = 0;
        const resizeObserver = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(() => {
                cancelAnimationFrame(resizeRaf);
                resizeRaf = requestAnimationFrame(restore);
            })
            : null;
        resizeObserver?.observe(el);
        return () => {
            cancelAnimationFrame(raf);
            cancelAnimationFrame(resizeRaf);
            resizeObserver?.disconnect();
        };
    }, [pathPicker.open, pathPicker.loading, pathPicker.path, filteredPickerEntries.length]);
    const [saving, setSaving] = useState(false);
    const [progressRunId, setProgressRunId] = useState('');
    const {
        visibleFlows,
        activeFlow,
        commandItems,
        inputFields,
        placeholderHints,
        preSelectFields,
        refreshSoftwareInterfaces,
    } = useSoftwareOptions({
        visible,
        userUuid,
        flowSearch,
        selectedFlowRecord,
        draftFlowId: draft.flowId,
        draftFlowName: draft.flowName,
        flowSnapshot,
        flowPickerOpen,
    });
    const totalSamples = useMemo(() => {
        const counts = inputFields.map((field) => {
            const meta = inputMeta[field.key] || {};
            if (meta.mode === 'multi_matrix') return Math.max(0, Number(meta.rows) || 0);
            if (meta.mode === 'multi_files') return Array.isArray(meta.files) ? meta.files.length : 0;
            return 1;
        }).filter((count) => count > 0);
        return Math.max(1, ...counts, 1);
    }, [inputFields, inputMeta]);
    useEffect(() => {
        if (!draft.flowId) {
            setCommandSelections({});
            setPreSelections({});
            pendingSelectionRef.current = {};
            selectionFlowRef.current = '';
            return;
        }
        const pending = pendingSelectionRef.current || {};
        const hasPending = Object.keys(pending).length > 0;
        if (hasPending && commandItems.length === 0) return;
        if (hasPending && commandItems.every((item) => (item.options || []).length === 0)) return;
        const flowKey = String(draft.flowId);
        const sameFlow = selectionFlowRef.current === flowKey;
        const matched = hasPending
            ? commandItems.filter((item) => {
                const saved = pending[item.nodeId];
                return !!saved && item.options.some((option) => option.id === saved);
            }).length
            : 0;
        // 软件接口列表是异步加载的：选项还没就绪时不要清掉待恢复的选择，
        // 否则会先清空，随后回退到默认第一个选项。
        if (hasPending && matched === 0) return;
        setCommandSelections((previous) => {
            const next = {};
            commandItems.forEach((item) => {
                if (hasPending) {
                    const saved = pending[item.nodeId];
                    if (saved && item.options.some((option) => option.id === saved)) {
                        next[item.key] = saved;
                    }
                    return;
                }
                const current = previous[item.key];
                if (sameFlow && current && item.options.some((option) => option.id === current)) {
                    next[item.key] = current;
                } else if (item.options[0]) {
                    next[item.key] = item.options[0].id;
                }
            });
            return next;
        });
        pendingSelectionRef.current = {};
        selectionFlowRef.current = flowKey;
    }, [commandItems, draft.flowId]);

    useEffect(() => {
        const frame = runRootRef.current?.closest?.('[data-sb-window-root]');
        setTitleBarSlot(frame?.querySelector?.('[data-sb-titlebar-slot]') || null);
    }, []);

    const saveRun = async (closeAfter = false, startAfter = false, openProgress = false, options = {}) => {
        const value = draft.name.trim() || t('softwareRunMain.untitledJob');
        if (saving) return false;
        const effectiveIntermediate = options.intermediateDir ?? draft.intermediate.trim();
        const existingRun = runs.find((run) => run.id === draftId);
        const previousIntermediate = String(existingRun?.config?.intermediate_dir || savedIntermediateRef.current || '').trim();
        if (!options.skipPathConfirm && draftId && previousIntermediate && effectiveIntermediate !== previousIntermediate) {
            setSavePathPrompt({
                closeAfter,
                startAfter,
                openProgress,
                oldPath: previousIntermediate,
                newPath: effectiveIntermediate,
            });
            return false;
        }
        setSaving(true);
        setError('');
        const basePlanVersion = options.asNew
            ? 0
            : Math.max(
                Number(planVersionRef.current) || 0,
                Number(existingRun?.config?.plan_version) || 0
            );
        const nextPlanVersion = basePlanVersion + 1;
        const baseSaveCount = options.asNew
            ? 0
            : Math.max(
                Number(draftMeta.saveCount) || 0,
                Number(existingRun?.config?.save_count) || 0,
                Number(existingRun?.config?.plan_version) || 0
            );
        const nextSaveCount = baseSaveCount + 1;
        const savedAt = new Date().toISOString();
        try {
            const res = await window.electronAPI.softwareRunSave({
                id: options.asNew ? undefined : (draftId || undefined),
                user_uuid: userUuid,
                name: value,
                status: 'pending',
                command_flow_id: draft.flowId,
                command_flow_name: draft.flowName,
                config: {
                    plan_version: nextPlanVersion,
                    save_count: nextSaveCount,
                    last_saved_at: savedAt,
                    intermediate_dir: effectiveIntermediate,
                    input_files: Object.values(inputValues).filter(Boolean).join('\n'),
                    inputs: inputValues,
                    input_meta: inputMeta,
                    run_mode: draft.runMode,
                    note: draft.note,
                    flow_snapshot: flowSnapshot || (activeFlow?.content_json ? JSON.parse(JSON.stringify(activeFlow.content_json)) : null),
                    node_resources: draft.nodeResourceOverrides || {},
                    commands: (() => {
                        const existingCommands = Array.isArray(existingRun?.config?.commands) ? existingRun.config.commands : [];
                        const mapped = commandItems.flatMap((item) => {
                            const software = item.options.find((option) => option.id === commandSelections[item.key]);
                            if (software) {
                                return [{
                                    node_id: item.nodeId || '',
                                    name: item.name,
                                    hierarchy: item.hierarchy,
                                    software_interface_id: software.id,
                                    path: software.check_target || software.address || '',
                                    activation_type: software.activation_type || '',
                                    activation_config: software.activation_config || '',
                                }];
                            }
                            // Do not wipe saved interfaces when the async software
                            // list has not restored the selection yet.
                            const previous = existingCommands.find((entry) => item.nodeId
                                && (entry?.node_id === item.nodeId || entry?.nodeId === item.nodeId));
                            return previous ? [previous] : [];
                        });
                        return mapped;
                    })(),
                    pre_selections: preSelections,
                    pre_selection_values: Object.fromEntries(
                        preSelectFields
                            .map((field) => [field.name, preSelections[field.key]])
                            .filter(([, value]) => value !== undefined && value !== '')
                    ),
                    max_parallel_samples: Math.min(
                        Math.max(1, Number(totalSamples) || 1),
                        Math.max(1, Number(draft.maxParallelSamples) || 1)
                    ),
                    direct: {
                        cpusPerSample: 0,
                        globalCpuBudget: Math.max(0, Number(draft.globalCpuBudget) || 0),
                    },
                    slurm: {
                        partition: draft.slurmPartition || '',
                        cpusPerSample: Math.max(1, Number(draft.slurmCpusPerSample) || 1),
                        memory: draft.slurmMemory || '',
                        time: draft.slurmTime || '',
                        extra: draft.slurmExtra || '',
                    },
                    total_samples: totalSamples,
                },
            });
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.saveJobFailed'));
            planVersionRef.current = nextPlanVersion;
            savedIntermediateRef.current = effectiveIntermediate;
            setDraftMeta((previous) => ({
                createdAt: res.record?.created_at || previous.createdAt || savedAt,
                updatedAt: res.record?.updated_at || savedAt,
                saveCount: nextSaveCount,
            }));
            const wasEditing = Boolean(draftId) && !options.asNew;
            setDraftId(res.record?.id || draftId);
            if (res.record?.id) {
                setRunHistory((prev) => [
                    {
                        id: res.record.id,
                        name: res.record.name || value,
                        action: wasEditing ? t('softwareRunMain.actionEdit') : t('softwareRunMain.actionNew'),
                        at: new Date().toISOString(),
                        run: res.record,
                    },
                    ...prev.filter((item) => item.id !== res.record.id),
                ].slice(0, 10));
            }
            if (!draft.name.trim()) setDraft((prev) => ({ ...prev, name: value }));
            await load();
            if (res.record?.id) {
                setSelectedId(res.record.id);
                setSelectedRunIds([res.record.id]);
                setLastRunId(res.record.id);
            }
            if (openProgress) {
                setProgressRunId(res.record.id);
            }
            if (startAfter) {
                const runId = res.record.id;
                setProgressRunId(runId);
                let started;
                try {
                    started = await window.electronAPI.runStart(runId);
                    if (!started?.success) throw new Error(started?.error || t('softwareRunMain.startRunFailed'));
                    setProgressRunId(started.session?.id || runId);
                } catch (startError) {
                    setProgressRunId('');
                    throw startError;
                }
                await load();
            }
            if (closeAfter) {
                setCreateOpen(false);
                setFlowViewerOpen(false);
                setDraftId('');
                setDraft(makeDefaultDraft());
                setStep(1);
                setCommandSelections({});
                setPreSelections({});
                setInputValues({});
                setInputMeta({});
                setSelectedFlowRecord(null);
                setFlowSnapshot(null);
            }
            return true;
        } catch (e) {
            setError(e.message || t('softwareRunMain.saveJobFailed'));
            return false;
        } finally {
            setSaving(false);
        }
    };

    const openCreate = () => {
        refreshSoftwareInterfaces?.();
        const next = makeDefaultDraft();
        if (homeDir) {
            next.intermediate = absolutizePath(next.intermediate, homeDir);
        }
        setDraftId('');
        setDraft(next);
        setStep(1);
        setCommandSelections({});
        setPreSelections({});
        setInputValues({});
        setInputMeta({});
        setSelectedFlowRecord(null);
        setFlowSnapshot(null);
        setFlowSearch('');
        setEditorWin((prev) => ({ ...prev, maximized: false, minimized: false }));
        setFlowViewerOpen(false);
        setIntermediateWarning('');
        setCreateOpen(true);
    };

    const openRunEditor = async (run) => {
        refreshSoftwareInterfaces?.();
        setIntermediateWarning('');
        const config = run.config || {};
        const resolvedHome = homeDir || await ensureRunDirOnce();
        if (resolvedHome && resolvedHome !== homeDir) setHomeDir(resolvedHome);
        planVersionRef.current = Number(config.plan_version) || 0;
        savedIntermediateRef.current = String(config.intermediate_dir || '').trim();
        setDraftMeta({
            createdAt: run.created_at || '',
            updatedAt: run.updated_at || '',
            saveCount: Number(config.save_count) || Number(config.plan_version) || 0,
        });
        setRunMenu(null);
        setDraftId(run.id);
        setDraft({
            name: run.name || '',
            intermediate: rebaseRunHomePath(config.intermediate_dir || '', resolvedHome),
            flowId: run.command_flow_id || '',
            flowName: run.command_flow_name || '',
            runMode: config.run_mode || 'direct',
            maxParallelSamples: Math.max(1, Number(config.max_parallel_samples) || 1),
            directCpusPerSample: Math.max(0, Number(config.direct?.cpusPerSample) || 0),
            globalCpuBudget: Math.max(0, Number(config.direct?.globalCpuBudget) || 0),
            slurmPartition: config.slurm?.partition || '',
            slurmCpusPerSample: Math.max(1, Number(config.slurm?.cpusPerSample) || 8),
            slurmMemory: config.slurm?.memory || '',
            slurmTime: config.slurm?.time || '',
            slurmExtra: config.slurm?.extra || '',
            note: config.note || '',
            nodeResourceOverrides: config.node_resources || {},
        });
        setInputValues(config.inputs || {});
        setFlowSnapshot(config.flow_snapshot || null);
        setInputMeta(config.input_meta || {});
        setMatrixLibrary(Object.entries(config.input_meta || {})
            .filter(([, meta]) => meta?.columns > 0 && meta?.matrix)
            .map(([key, meta], index) => ({
                id: meta.matrixId || `saved_${key}`,
                label: meta.path ? String(meta.path).split('/').pop() : t('softwareRunMain.matrixN', { n: index + 1 }),
                path: meta.path || '',
                text: meta.matrix,
                rows: meta.rows || 0,
                columns: meta.columns,
                warning: meta.warning || '',
                skipHeader: !!meta.skipHeader,
                skipFirstColumn: !!meta.skipFirstColumn,
                ignoreComments: meta.ignoreComments !== false,
            collapseDelimiter: meta.collapseDelimiter !== false,
                delimiter: meta.delimiter || 'auto',
                customDelimiter: meta.customDelimiter || '',
            })));
        pendingSelectionRef.current = Array.isArray(config.commands)
            ? Object.fromEntries(config.commands
                .filter((item) => (item.node_id || item.nodeId) && item.software_interface_id)
                .map((item) => [item.node_id || item.nodeId, item.software_interface_id]))
            : {};
        setCommandSelections({});
        setPreSelections(config.pre_selections || {});
        setStep(1);
        setSelectedFlowRecord(null);
        setEditorWin((prev) => ({ ...prev, maximized: false, minimized: false }));
        setCreateOpen(true);
        if (run.command_flow_id) {
            try {
                const res = await window.electronAPI.softwareCommandGet(run.command_flow_id);
                if (res?.success && res.record) {
                    setSelectedFlowRecord(res.record);
                    if (!config.flow_snapshot && res.record.content_json) {
                        setFlowSnapshot(JSON.parse(JSON.stringify(res.record.content_json)));
                    }
                }
            } catch { /* ignore */ }
        }
    };

    useEffect(() => {
        if (!runMenu) return undefined;
        const close = () => setRunMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
    }, [runMenu]);

    useEffect(() => {
        if (!blankRunMenu) return undefined;
        const close = () => setBlankRunMenu(null);
        window.addEventListener('mousedown', close);
        return () => window.removeEventListener('mousedown', close);
    }, [blankRunMenu]);

    useEffect(() => {
        if (!commandMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-command-menu]') || event?.target?.closest?.('[data-command-trigger]')) return;
            setCommandMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [commandMenu]);

    useEffect(() => {
        if (!matrixMenu) return undefined;
        const close = (event) => {
            if (event?.target?.closest?.('[data-matrix-menu]')) return;
            setMatrixMenu(null);
        };
        window.addEventListener('mousedown', close, true);
        return () => window.removeEventListener('mousedown', close, true);
    }, [matrixMenu]);

    const patchDraft = (patch) => setDraft((prev) => ({ ...prev, ...patch }));

    const ensureRunDir = useCallback(async () => {
        const home = await ensureRunDirOnce();
        if (home) setHomeDir(home);
        return home;
    }, []);

    useEffect(() => {
        if (visible) ensureRunDir();
    }, [visible, ensureRunDir]);

    useEffect(() => onUserChange(() => {
        setHomeDir('');
        void ensureRunDir();
    }), [ensureRunDir]);

    useEffect(() => {
        if (!homeDir) return;
        setDraft((prev) => {
            const intermediate = rebaseRunHomePath(absolutizePath(prev.intermediate, homeDir), homeDir);
            if (intermediate === prev.intermediate) return prev;
            return { ...prev, intermediate };
        });
    }, [homeDir]);

    const toDisplayPath = (path) => path;

    const toAbsolutePath = (path) => {
        if (homeDir && (path === '~' || path.startsWith('~/'))) {
            return `${homeDir}${path.slice(1)}`;
        }
        return path;
    };

    const loadPickerPath = async (path, pushHistory = true) => {
        const targetPath = absolutizePath(path || '~', homeDir);
        // Remember the current directory's scroll position before switching.
        if (pathPicker.path && pickerScrollRef.current) {
            pickerScrollPositionsRef.current.set(pathPicker.path, pickerScrollRef.current.scrollTop);
        }
        setPathPicker((prev) => ({
            ...prev,
            loading: true,
            error: '',
            selectedPath: '',
            input: targetPath,
            history: pushHistory && prev.path && prev.path !== targetPath
                ? [...prev.history, prev.path].slice(-20)
                : prev.history,
        }));
        try {
            const res = await window.electronAPI.sshListFiles(targetPath);
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.readDirFailed'));
            const entries = (res.files || [])
                .filter((item) => item.filename !== '.' && item.filename !== '..')
                .map((item) => ({
                    ...item,
                    name: item.name || item.filename,
                    isDirectory: !!item.isDirectory,
                    path: item.path || joinRunPath(targetPath, item.name || item.filename),
                }))
                .sort((a, b) => {
                    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
                    return String(a.name).localeCompare(String(b.name));
                });
            setPathPicker((prev) => ({ ...prev, loading: false, entries, path: targetPath, input: targetPath }));
            return true;
        } catch (e) {
            setPathPicker((prev) => ({
                ...prev,
                loading: false,
                entries: prev.entries,
                error: e.message || t('softwareRunMain.readDirFailed'),
                input: prev.path || targetPath,
            }));
            return false;
        }
    };

    const commitPickerPath = async () => {
        const raw = String(pathPicker.input || '').trim();
        if (!raw) {
            setPathPicker((prev) => ({ ...prev, input: prev.path }));
            return;
        }
        const expanded = raw === '~'
            ? homeDir
            : (raw.startsWith('~/') ? `${homeDir}${raw.slice(1)}` : raw);
        const absolute = expanded.startsWith('/') ? expanded : joinRunPath(pathPicker.path, expanded);
        if (absolute === pathPicker.path) return;
        const ok = await loadPickerPath(absolute, true);
        if (!ok) setPathPicker((prev) => ({ ...prev, input: prev.path }));
    };

    const openPathPicker = async (target) => {
        if (!homeDir) await ensureRunDir();
        const [dir] = splitRunPath(draft[target]);
        const absolute = toAbsolutePath(dir);
        setPickerFilter('');
        setPickerShowFolders(true);
        setPickerShowFiles(true);
        setPathPicker({ open: true, mode: 'dir', target, path: absolute, input: absolute, entries: [], loading: false, error: '', history: [] });
        loadPickerPath(absolute, false);
    };

    const rememberInputPickerDir = (filePath) => {
        const [dir] = splitRunPath(filePath || '');
        if (!dir) return;
        try {
            localStorage.setItem(`bioslurm_input_picker_dir_${userUuid || 'default'}`, dir);
        } catch { /* ignore */ }
    };

    const openInputPicker = async (key) => {
        if (!homeDir) await ensureRunDir();
        const current = inputValues[key] || '';
        const [currentDir] = current ? splitRunPath(current) : [homeDir || '~'];
        const fallbackDir = currentDir || homeDir || '~';
        const storageKey = `bioslurm_input_picker_dir_${userUuid || 'default'}`;
        let savedDir = '';
        try {
            savedDir = localStorage.getItem(storageKey) || '';
        } catch { /* ignore */ }
        const startDir = savedDir || fallbackDir;
        const absolute = toAbsolutePath(startDir);
        const mode = inputMetaOf(key).mode === 'multi_files' ? 'files' : 'file';
        setPickerFilter('');
        setPickerShowFolders(true);
        setPickerShowFiles(true);
        setPathPicker({ open: true, mode, target: key, path: absolute, input: absolute, entries: [], loading: false, error: '', history: [] });
        const loaded = await loadPickerPath(absolute, false);
        if (!loaded && savedDir) {
            const fallbackAbsolute = toAbsolutePath(fallbackDir);
            if (fallbackAbsolute !== absolute) {
                setPathPicker((prev) => ({ ...prev, path: fallbackAbsolute, input: fallbackAbsolute }));
                loadPickerPath(fallbackAbsolute, false);
            }
        }
    };

    const openMatrixPicker = async (key) => {
        if (!homeDir) await ensureRunDir();
        const current = matrixModal?.path || inputValues[key] || '';
        const [dir] = current ? splitRunPath(current) : [homeDir || '~'];
        const absolute = toAbsolutePath(dir);
        setPickerFilter('');
        setPickerShowFolders(true);
        setPickerShowFiles(true);
        setPathPicker({ open: true, mode: 'matrix', target: key, path: absolute, input: absolute, entries: [], loading: false, error: '', history: [] });
        loadPickerPath(absolute, false);
    };

    const openMatrixModal = (field, source = 'text', entry = null) => {
        const base = entry || null;
        setMatrixModal({
            key: field.key,
            field,
            source,
            matrixId: base?.id || '',
            path: base?.path || '',
            text: base?.text ?? '',
            rows: base?.rows ?? 0,
            columns: base?.columns ?? 0,
            error: '',
            warning: '',
            skipHeader: base ? !!base.skipHeader : false,
            skipFirstColumn: base ? !!base.skipFirstColumn : false,
            ignoreComments: base ? base.ignoreComments !== false : true,
            collapseDelimiter: base ? base.collapseDelimiter !== false : true,
            delimiter: base?.delimiter || 'auto',
            customDelimiter: base?.customDelimiter || '',
        });
        if (source === 'file') {
            setTimeout(() => openMatrixPicker(field.key), 0);
        }
    };

    const updateMatrixModalParse = (patch) => {
        setMatrixModal((prev) => {
            const next = { ...prev, ...patch };
            const parsed = parseMatrix(next.text || '', next);
            return { ...next, rows: parsed.rows, columns: parsed.columns, warning: matrixParseError(parsed), error: '' };
        });
    };

    const applyMatrixModal = () => {
        if (!matrixModal) return;
        const parsed = parseMatrix(matrixModal.text || '', matrixModal);
        if (parsed.columns <= 0) {
            setMatrixModal((prev) => ({ ...prev, error: t('softwareRunMain.matrixEmpty') }));
            return;
        }
        const matrixId = matrixModal.matrixId || `matrix_${Date.now()}`;
        const entry = {
            id: matrixId,
            label: matrixModal.path ? String(matrixModal.path).split('/').pop() : t('softwareRunMain.matrixN', { n: matrixLibrary.length + 1 }),
            path: matrixModal.path || '',
            text: matrixModal.text || '',
            rows: matrixModal.rows || parsed.rows,
            columns: parsed.columns,
            warning: matrixParseError(parsed),
            skipHeader: !!matrixModal.skipHeader,
            skipFirstColumn: !!matrixModal.skipFirstColumn,
            ignoreComments: matrixModal.ignoreComments !== false,
            collapseDelimiter: matrixModal.collapseDelimiter !== false,
            delimiter: matrixModal.delimiter || 'auto',
            customDelimiter: matrixModal.customDelimiter || '',
        };
        setMatrixLibrary((prev) => (
            prev.some((item) => item.id === matrixId)
                ? prev.map((item) => (item.id === matrixId ? entry : item))
                : [...prev, entry]
        ));
        setInputValues((prev) => ({ ...prev, [matrixModal.key]: matrixModal.path || '' }));
        applyInputMatrix(matrixModal.key, matrixModal.text || '', matrixModal.path ? 'file' : 'manual', parsed.rows, matrixModal);
        setInputMeta((prev) => {
            const next = { ...prev };
            Object.keys(next).forEach((key) => {
                if (next[key]?.matrixId !== matrixId) return;
                next[key] = {
                    ...next[key],
                    matrixId,
                    columns: entry.columns,
                    rows: entry.rows,
                    matrix: entry.text,
                    skipHeader: entry.skipHeader,
                    skipFirstColumn: entry.skipFirstColumn,
                    ignoreComments: entry.ignoreComments,
                    collapseDelimiter: entry.collapseDelimiter,
                    delimiter: entry.delimiter,
                    customDelimiter: entry.customDelimiter,
                };
            });
            next[matrixModal.key] = {
                ...(next[matrixModal.key] || {}),
                mode: 'multi_matrix',
                matrixId,
                columns: entry.columns,
                rows: entry.rows,
                matrix: entry.text,
                skipHeader: entry.skipHeader,
                skipFirstColumn: entry.skipFirstColumn,
                ignoreComments: entry.ignoreComments,
                collapseDelimiter: entry.collapseDelimiter,
                delimiter: entry.delimiter,
                customDelimiter: entry.customDelimiter,
            };
            return next;
        });
        setMatrixModal(null);
    };

    const clearMatrixForField = (field) => {
        setInputMeta((prev) => ({
            ...prev,
            [field.key]: {
                ...(prev[field.key] || {}),
                mode: 'multi_matrix',
                matrixId: '',
                matrix: '',
                rows: 0,
                columns: 0,
                column: 1,
                error: '',
            },
        }));
        setInputValues((prev) => ({ ...prev, [field.key]: '' }));
        setMatrixMenu(null);
    };

    const removeMatrixFromLibrary = (entry) => {
        setMatrixLibrary((prev) => prev.filter((item) => item.id !== entry.id));
        setInputMeta((prev) => Object.fromEntries(Object.entries(prev).map(([key, meta]) => (
            meta?.matrixId === entry.id
                ? [key, { ...meta, matrixId: '', matrix: '', rows: 0, columns: 0, column: 1, error: '' }]
                : [key, meta]
        ))));
    };

    const deleteMatrixFromModal = () => {
        if (!matrixModal?.matrixId) return;
        removeMatrixFromLibrary({ id: matrixModal.matrixId });
        setMatrixModal(null);
    };

    const chooseMatrixForField = (field, entry) => {
        const conflict = Object.entries(inputMeta).find(([key, meta]) => (
            key !== field.key
            && normalizeInputMode(meta?.mode) === 'multi_matrix'
            && meta.columns > 0
            && meta.columns !== entry.columns
        ));
        setInputValues((prev) => ({ ...prev, [field.key]: entry.path || '' }));
        setInputMeta((prev) => ({
            ...prev,
            [field.key]: {
                ...(prev[field.key] || {}),
                mode: 'multi_matrix',
                matrixId: entry.id,
                matrix: entry.text,
                rows: entry.rows,
                columns: entry.columns,
                warning: entry.warning || '',
                skipHeader: !!entry.skipHeader,
                skipFirstColumn: !!entry.skipFirstColumn,
                ignoreComments: entry.ignoreComments !== false,
                collapseDelimiter: entry.collapseDelimiter !== false,
                delimiter: entry.delimiter || 'auto',
                customDelimiter: entry.customDelimiter || '',
                column: 1,
                error: conflict ? t('softwareRunMain.multiColsMismatch', { current: entry.columns, other: conflict[1].columns }) : '',
            },
        }));
        setMatrixMenu(null);
    };

    const inputMetaOf = (key) => {
        const meta = inputMeta[key] || {};
        return {
            mode: normalizeInputMode(meta.mode),
            column: meta.column || 1,
            columns: meta.columns || 0,
            rows: meta.rows || 0,
            matrixId: meta.matrixId || '',
            matrix: meta.matrix || '',
            skipHeader: !!meta.skipHeader,
            skipFirstColumn: !!meta.skipFirstColumn,
            ignoreComments: meta.ignoreComments !== false,
            collapseDelimiter: meta.collapseDelimiter !== false,
            delimiter: meta.delimiter || 'auto',
            customDelimiter: meta.customDelimiter || '',
            files: Array.isArray(meta.files) ? meta.files : [],
            warning: meta.warning || '',
            error: meta.error || '',
        };
    };

    const applyInputMatrix = (key, text, source = 'manual', rowCount = 0, options = {}) => {
        const parsed = parseMatrix(text, options);
        const columns = parsed.columns;
        const rows = rowCount || parsed.rows;
        const conflict = Object.entries(inputMeta).find(([otherKey, meta]) => (
            otherKey !== key
            && normalizeInputMode(meta?.mode) === 'multi_matrix'
            && meta.columns > 0
            && columns > 0
            && meta.columns !== columns
        ));
        setInputMeta((prev) => ({
            ...prev,
            [key]: {
                ...(prev[key] || {}),
                mode: 'multi_matrix',
                columns,
                rows,
                matrix: text,
                source,
                skipHeader: !!options.skipHeader,
                skipFirstColumn: !!options.skipFirstColumn,
                ignoreComments: options.ignoreComments !== false,
                collapseDelimiter: options.collapseDelimiter !== false,
                delimiter: options.delimiter || 'auto',
                customDelimiter: options.customDelimiter || '',
                column: Math.min(prev[key]?.column || 1, Math.max(columns, 1)),
                warning: matrixParseError(parsed),
                error: conflict ? t('softwareRunMain.multiColsMismatch', { current: columns, other: conflict[1].columns }) : '',
            },
        }));
    };

    const selectAllPickerFolders = () => {
        const folders = filteredPickerEntries.filter((entry) => entry.isDirectory).map((entry) => entry.path);
        if (folders.length === 0) return;
        setInputMeta((prev) => {
            const current = prev[pathPicker.target]?.files || [];
            const merged = [...current, ...folders.filter((folder) => !current.includes(folder))];
            return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: merged } };
        });
    };

    const selectAllPickerFiles = () => {
        const files = filteredPickerEntries.filter((entry) => !entry.isDirectory).map((entry) => entry.path);
        if (files.length === 0) return;
        rememberInputPickerDir(pathPicker.path);
        setInputMeta((prev) => {
            const current = prev[pathPicker.target]?.files || [];
            const merged = [...current, ...files.filter((file) => !current.includes(file))];
            return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: merged } };
        });
    };

    const startPickerResize = (event) => {        event.preventDefault();
        const startX = event.clientX;
        const startWidth = pickerPanelWidth;
        const onMove = (moveEvent) => {
            const next = Math.max(120, Math.min(360, startWidth - (moveEvent.clientX - startX)));
            setPickerPanelWidth(next);
        };
        const onUp = () => {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const selectInputFile = async (entry) => {
        if (!entry || entry.isDirectory) return;
        rememberInputPickerDir(entry.path);
        const key = pathPicker.target;
        if (pathPicker.mode === 'matrix') {
            setPathPicker((prev) => ({ ...prev, open: false }));
            try {
                const res = await window.electronAPI.sshExec(`head -n 100 -- ${shellSingleQuote(entry.path)}`);
                if (!res?.success) throw new Error(res?.stderr || t('softwareRunMain.readMatrixFailed'));
                let rowCount = 0;
                try {
                    const countRes = await window.electronAPI.sshExec(`wc -l < ${shellSingleQuote(entry.path)}`);
                    rowCount = Number(String(countRes?.stdout || '').trim()) || 0;
                } catch { /* ignore */ }
                const parsed = parseMatrix(res.stdout || '');
                setMatrixModal((prev) => ({
                    ...(prev || {}),
                    key,
                    path: entry.path,
                    text: res.stdout || '',
                    rows: rowCount || parsed.rows,
                    columns: parsed.columns,
                    skipHeader: false,
                    skipFirstColumn: false,
                    ignoreComments: true,
                    collapseDelimiter: true,
                    delimiter: 'auto',
                    customDelimiter: '',
                    warning: matrixParseError(parsed),
                    error: '',
                }));
            } catch (e) {
                setMatrixModal((prev) => ({ ...(prev || {}), key, error: e.message || t('softwareRunMain.readMatrixFailed') }));
            }
            return;
        }
        setInputValues((prev) => ({ ...prev, [key]: entry.path }));
        const mode = inputMetaOf(key).mode;
        if (mode === 'multi_files') {
            setInputMeta((prev) => {
                const current = Array.isArray(prev[key]?.files) ? prev[key].files : [];
                const files = current.includes(entry.path) ? current : [...current, entry.path];
                return { ...prev, [key]: { ...(prev[key] || {}), mode: 'multi_files', files } };
            });
            return;
        }
        setPathPicker((prev) => ({ ...prev, open: false }));
        if (mode === 'multi_matrix') {
            try {
                const res = await window.electronAPI.sshExec(`head -n 100 -- ${shellSingleQuote(entry.path)}`);
                if (!res?.success) throw new Error(res?.stderr || t('softwareRunMain.readMatrixFailed'));
                let rowCount = 0;
                try {
                    const countRes = await window.electronAPI.sshExec(`wc -l < ${shellSingleQuote(entry.path)}`);
                    rowCount = Number(String(countRes?.stdout || '').trim()) || 0;
                } catch { /* ignore */ }
                applyInputMatrix(key, res.stdout || '', 'file', rowCount);
            } catch (e) {
                setInputMeta((prev) => ({
                    ...prev,
                    [key]: { ...(prev[key] || { mode: 'multi_matrix' }), mode: 'multi_matrix', error: e.message || t('softwareRunMain.readMatrixFailed') },
                }));
            }
        }
    };

    const confirmPickerSelection = (pathOverride = '') => {
        const selected = String(pathOverride || pathPicker.selectedPath || '');
        if (!selected) return;
        rememberInputPickerDir(selected);
        setInputValues((prev) => ({ ...prev, [pathPicker.target]: selected }));
        setPathPicker((prev) => ({ ...prev, selectedPath: '', open: false }));
    };

    const backPickerDirectory = () => {
        const previous = pathPicker.history[pathPicker.history.length - 1];
        if (!previous) return;
        setPathPicker((prev) => ({ ...prev, history: prev.history.slice(0, -1) }));
        loadPickerPath(previous, false);
    };

    const homePickerDirectory = () => {
        if (homeDir) loadPickerPath(homeDir);
    };

    const createPickerFolder = async () => {
        const value = String(pickerNewFolder?.name || '').trim();
        if (!value || value.includes('/') || !window.electronAPI?.sshExec) return;
        const path = joinRunPath(pathPicker.path, value);
        await window.electronAPI.sshExec(`mkdir -p -- ${shellQuotePath(path)}`);
        setPickerNewFolder(null);
        loadPickerPath(pathPicker.path, false);
    };

    const deletePickerEntry = async () => {
        const entry = pickerDelete;
        if (!entry || !window.electronAPI?.sshExec) return;
        const res = await window.electronAPI.sshExec(`rm -rf -- ${shellQuotePath(entry.path)}`);
        if (!res?.success) {
            setPathPicker((prev) => ({ ...prev, error: res?.stderr || t('softwareRunMain.deleteFailed') }));
            setPickerDelete(null);
            return;
        }
        const target = pathPicker.target;
        const normalized = String(entry.path || '').replace(/\/+$/, '');
        setInputMeta((prev) => {
            const current = prev[target]?.files;
            if (!Array.isArray(current)) return prev;
            return {
                ...prev,
                [target]: {
                    ...(prev[target] || {}),
                    files: current.filter((file) => {
                        const value = String(file || '').replace(/\/+$/, '');
                        return value !== normalized && !value.startsWith(`${normalized}/`);
                    }),
                },
            };
        });
        setInputValues((prev) => {
            if (!Object.prototype.hasOwnProperty.call(prev, target)) return prev;
            const value = String(prev[target] || '').replace(/\/+$/, '');
            if (value !== normalized && !value.startsWith(`${normalized}/`)) return prev;
            return { ...prev, [target]: '' };
        });
        setPickerDelete(null);
        setPickerMenu(null);
        loadPickerPath(pathPicker.path, false);
    };

    const choosePath = () => {
        if (!pathPicker.target) return;
        const [, base] = splitRunPath(draft[pathPicker.target]);
        patchDraft({ [pathPicker.target]: joinRunPath(toDisplayPath(pathPicker.path), base) });
        setPathPicker((prev) => ({ ...prev, open: false }));
    };

    const defaultPath = (target) => {
        const [, base] = splitRunPath(draft[target]);
        patchDraft({ [target]: joinRunPath(homeDir ? `${homeDir}/.bioslurm/run` : '~/.bioslurm/run', base) });
    };

    const validateIntermediatePath = async () => {
        const value = String(intermediateDir || '').trim();
        if (!value || !window.electronAPI?.sshExec) return;
        try {
            const res = await window.electronAPI.sshExec(`if [ -d ${shellQuotePath(value)} ]; then echo __BIOSLURM_DIR_YES__; fi`);
            if (res?.success === false) return;
            if (String(res?.stdout || '').includes('__BIOSLURM_DIR_YES__')) {
                setIntermediateWarning('');
                return;
            }
            const home = homeDir || await ensureRunDirOnce();
            const defaultBase = home ? `${home}/.bioslurm/run` : '~/.bioslurm/run';
            patchDraft({ intermediate: joinRunPath(defaultBase, intermediateBase) });
            setIntermediateWarning(t('softwareRunEditor.intermediateMissingReset'));
        } catch {
            /* keep the user's value when the check itself cannot run */
        }
    };

    const chooseRunFlow = async (record) => {
        let fresh = record;
        try {
            const res = await window.electronAPI.softwareCommandGet(record.id);
            if (res?.success && res.record) fresh = res.record;
        } catch { /* ignore */ }
        setSelectedFlowRecord(fresh);
        setFlowSnapshot(fresh?.content_json ? JSON.parse(JSON.stringify(fresh.content_json)) : null);
        setCommandSelections({});
        setPreSelections({});
        setInputValues({});
        setInputMeta({});
        patchDraft({ flowId: fresh.id, flowName: fresh.name || '' });
        setFlowPickerOpen(false);
    };

    const clearRunFlow = () => {
        setSelectedFlowRecord(null);
        setFlowSnapshot(null);
        setCommandSelections({});
        setPreSelections({});
        setInputValues({});
        setInputMeta({});
        patchDraft({ flowId: '', flowName: '' });
    };

    const goStep = (next) => {
        if (next < 1 || next > 5) return;
        setStep(next);
    };

    const startEditorDrag = (event) => {
        if (event.target.closest('button,input')) return;
        event.preventDefault();
        const bounds = runRootRef.current?.getBoundingClientRect();
        const hostWidth = bounds?.width || 800;
        const hostHeight = bounds?.height || 600;
        const startX = event.clientX;
        const startY = event.clientY;
        let base = { x: editorWin.x, y: editorWin.y, w: editorWin.w, h: editorWin.h };

        if (editorWin.maximized) {
            const restore = editorRestoreRef.current || { ...base };
            const width = Math.max(360, Math.min(restore.w, hostWidth));
            const height = Math.max(220, Math.min(restore.h, hostHeight));
            const rx = (event.clientX - (bounds?.left || 0)) / Math.max(1, hostWidth);
            const ry = (event.clientY - (bounds?.top || 0)) / Math.max(1, hostHeight);
            base = {
                x: Math.max(0, Math.min(hostWidth - width, event.clientX - (bounds?.left || 0) - rx * width)),
                y: Math.max(0, Math.min(hostHeight - height, event.clientY - (bounds?.top || 0) - ry * height)),
                w: width,
                h: height,
            };
        }
        let pendingRestore = editorWin.maximized;
        let moved = false;
        const maxX = Math.max(0, hostWidth - base.w);
        const maxY = Math.max(0, hostHeight - base.h);
        const latest = { x: base.x, y: base.y };
        let frame = null;
        const applyFrame = () => {
            frame = null;
            if (!editorRef.current) return;
            editorRef.current.style.left = `${latest.x}px`;
            editorRef.current.style.top = `${latest.y}px`;
            editorRef.current.style.width = `${base.w}px`;
            editorRef.current.style.height = `${base.h}px`;
        };
        const onMove = (ev) => {
            const dx = ev.clientX - startX;
            const dy = ev.clientY - startY;
            if (pendingRestore && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
            moved = true;
            if (pendingRestore) {
                pendingRestore = false;
                setEditorWin((prev) => ({ ...prev, ...base, maximized: false }));
            }
            latest.x = Math.max(0, Math.min(maxX, base.x + dx));
            latest.y = Math.max(0, Math.min(maxY, base.y + dy));
            if (!frame) frame = window.requestAnimationFrame(applyFrame);
        };
        const onUp = () => {
            if (frame) window.cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            if (moved) setEditorWin((prev) => ({ ...prev, ...base, ...latest, maximized: false }));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startEditorResize = (event) => {
        if (editorWin.maximized) return;
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startY = event.clientY;
        const startSize = { w: editorWin.w, h: editorWin.h };
        const bounds = runRootRef.current?.getBoundingClientRect();
        const maxW = Math.max(360, (bounds?.width || 800) - editorWin.x);
        const maxH = Math.max(220, (bounds?.height || 600) - editorWin.y);
        const latest = { w: startSize.w, h: startSize.h };
        let frame = null;
        const applyFrame = () => {
            frame = null;
            if (!editorRef.current) return;
            editorRef.current.style.width = `${latest.w}px`;
            editorRef.current.style.height = `${latest.h}px`;
        };
        const onMove = (ev) => {
            latest.w = Math.max(360, Math.min(maxW, startSize.w + ev.clientX - startX));
            latest.h = Math.max(220, Math.min(maxH, startSize.h + ev.clientY - startY));
            if (!frame) frame = window.requestAnimationFrame(applyFrame);
        };
        const onUp = () => {
            if (frame) window.cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setEditorWin((prev) => ({ ...prev, w: latest.w, h: latest.h, maximized: false }));
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const toggleEditorMaximized = () => {
        setEditorWin((prev) => {
            if (!prev.maximized) {
                editorRestoreRef.current = { x: prev.x, y: prev.y, w: prev.w, h: prev.h };
                return { ...prev, maximized: true };
            }
            return {
                ...prev,
                ...(editorRestoreRef.current || {}),
                maximized: false,
            };
        });
    };

    const startRunSplitDrag = (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const container = runSplitRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const onMove = (moveEvent) => {
            const pct = ((moveEvent.clientY - rect.top) / Math.max(1, rect.height)) * 100;
            setRunSplitPct(Math.min(80, Math.max(30, pct)));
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

    const [intermediateDir, intermediateBase] = splitRunPath(draft.intermediate);
    const pickerFolderCount = filteredPickerEntries.filter((entry) => entry.isDirectory).length;
    const pickerFileCount = filteredPickerEntries.length - pickerFolderCount;
    const stepComplete = (value) => {
        if (value === 1) return !!draft.name.trim() && !!draft.intermediate.trim();
        if (value === 2) return !!draft.flowId && commandItems.every((item) => !(item.options || []).length || !!commandSelections[item.key]);
        if (value === 3) {
            if (inputFields.length === 0) return true;
            let multiColumns = [];
            for (const field of inputFields) {
                const meta = inputMeta[field.key] || {};
                const mode = normalizeInputMode(meta.mode);
                if (mode === 'ignore') continue;
                if (mode === 'single_file' || mode === 'single_text') {
                    if (!String(inputValues[field.key] || '').trim()) return false;
                } else if (mode === 'multi_files') {
                    if (!Array.isArray(meta.files) || meta.files.length === 0) return false;
                } else if (mode === 'multi_matrix') {
                    if (!meta || meta.columns <= 0 || meta.error) return false;
                    multiColumns = [...multiColumns, meta.columns];
                }
            }
            if (preSelectFields.some((field) => !String(preSelections[field.key] || '').trim())) return false;
            return new Set(multiColumns).size <= 1;
        }
        if (value === 4) return !!draft.runMode;
        return true;
    };
    const allComplete = [1, 2, 3, 4, 5].every(stepComplete);
    const canExecute = allComplete;

    const openRunCard = (run) => {
        if (!run) return;
        if (run.session?.id) {
            setStorageRequest(0);
            setProgressRunId(run.session.id);
            return;
        }
        openRunEditor(run);
    };

    const openRunEditorFromProgress = async (sourceRunId) => {
        if (!sourceRunId) return;
        try {
            const res = await window.electronAPI.softwareRunGet(sourceRunId);
            if (!res?.success || !res.record) throw new Error(res?.error || t('softwareRunMain.jobMissing'));
            setProgressRunId('');
            await openRunEditor(res.record);
        } catch (e) {
            setError(e.message || t('softwareRunMain.openJobFailed'));
        }
    };

    const startRunFromProgress = async (sourceRunId) => {
        if (!sourceRunId) return;
        setRunStage({ stage: t('softwareRunMain.launching'), detail: '' });
        try {
            const res = await window.electronAPI.runStart(sourceRunId);
            if (!res?.success) throw new Error(res?.error || t('softwareRunMain.startRunFailed'));
            setProgressRunId(res.session?.id || '');
            await load();
        } catch (e) {
            setRunStage({ stage: 'startFailed', detail: e.message || t('softwareRunMain.startRunFailed'), kind: 'prepare' });
            setError(e.message || t('softwareRunMain.startRunFailed'));
        }
    };

    const runMenuHasActive = runMenu
        ? (runMenu.ids || []).some((id) => isActiveRun(runs.find((run) => run.id === id)))
        : false;

    return (
        <div ref={runRootRef} className="relative h-full w-full flex min-h-0 overflow-hidden bg-[#fafafa]">
            <aside className="w-64 shrink-0 border-r border-[#d0d0d0] bg-[#f0f0f0] flex flex-col min-h-0">
                <div className="p-2 pb-1 flex gap-1 flex-shrink-0">
                    <button
                        type="button"
                        onClick={connected ? openCreate : undefined}
                        disabled={!connected}
                        className={`flex-1 py-1.5 rounded text-[12px] transition-colors whitespace-nowrap shadow-sm ${connected
                            ? 'text-white bg-[#4a90d9] hover:bg-[#3a7bc8]'
                            : 'text-[#f5f5f5] bg-[#c8c8c8] cursor-not-allowed'}`}
                    >{t('softwareRunMain.newJob')}</button>
                </div>
                <div className="px-2 pb-2 flex-shrink-0">
                    <div className="relative">
                        <input
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder={t('softwareRunMain.searchJobs')}
                            className="w-full bg-white border border-[#d0d0d0] rounded px-2 pr-7 py-1 text-sm text-[#333] outline-none focus:border-[#4a90d9]"
                        />
                        {search && (
                            <button
                                type="button"
                                onClick={() => setSearch('')}
                                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center rounded-full text-[#999] hover:text-[#333] hover:bg-[#eee] text-[14px] leading-none"
                                title={t('softwareRunMain.clearSearch')}
                            >×</button>
                        )}
                    </div>
                </div>
                <div ref={runSplitRef} className="flex-1 min-h-0 flex flex-col">
                    <div
                        style={{ flex: `${runSplitPct} 1 0%` }}
                        className="border-t border-[#d0d0d0] min-h-0 flex flex-col"
                        onMouseEnter={() => setHoverRunHistory(true)}
                        onMouseLeave={() => setHoverRunHistory(false)}
                    >
                        <div className="px-3 pt-2 pb-1 flex items-center justify-between flex-shrink-0 select-none">
                            <span className="text-[11px] font-semibold text-[#666666] tracking-wide uppercase">{t('softwareRunMain.editHistory')}</span>
                        <div className="flex items-center gap-1.5">
                            <span className="text-[10px] text-[#aaaaaa]">{effectiveHistory.length}/10</span>
                            <InlineClearButton
                                visible={hoverRunHistory && effectiveHistory.length > 0}
                                label={t('softwareRunMain.clearHistory')}
                                confirmLabel={t('softwareRunMain.confirmClear')}
                                onClear={() => setRunHistory([])}
                            />
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto thin-scrollbar px-1 pb-1">
                        {effectiveHistory.length === 0 && (
                            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-8">
                                <div className="text-[12px]">{t('softwareRunMain.noHistory')}</div>
                                <div className="text-[12px] mt-1 text-center px-4">{t('softwareRunMain.historyHint')}</div>
                            </div>
                        )}
                        {effectiveHistory.map((entry) => (
                            <div
                                key={entry.id}
                                role="button"
                                tabIndex={0}
                                onClick={async () => {
                                    let run = entry.run;
                                    if (!run) {
                                        const res = await window.electronAPI.softwareRunGet(entry.id);
                                        run = res?.record;
                                    }
                                    if (run) openRunEditor(run);
                                }}
                                onKeyDown={(event) => {
                                    if (event.key === 'Enter' || event.key === ' ') {
                                        event.preventDefault();
                                        event.currentTarget.click();
                                    }
                                }}
                                className="group px-2 py-1.5 flex items-center gap-2 hover:bg-black/5 cursor-pointer transition-colors"
                                title={`${entry.action} · ${entry.name}`}
                            >
                                <span className="px-1.5 py-0.5 rounded border bg-[#e6f0fa] border-[#b3cde3] text-[11px] text-[#333] max-w-[150px] truncate">
                                    {entry.name || t('softwareRunMain.untitledJob')}
                                </span>
                                <span className="flex-1" />
                                <button
                                    type="button"
                                    onClick={(event) => {
                                        event.stopPropagation();
                                        setRunHistory((prev) => prev.filter((item) => item.id !== entry.id));
                                    }}
                                    className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[11px] opacity-0 group-hover:opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white"
                                    title={t('softwareRunMain.deleteRecord')}
                                >✕</button>
                            </div>
                        ))}
                    </div>
                    </div>

                    <div
                        onMouseDown={startRunSplitDrag}
                        className="group/divider relative h-1 flex-shrink-0 cursor-row-resize"
                        title={t('softwareRunMain.dragHeight')}
                    >
                        <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-px bg-[#d0d0d0] group-hover/divider:bg-[#4a90d9]/50 transition-colors" />
                    </div>

                    <div style={{ flex: `${100 - runSplitPct} 1 0%` }} className="min-h-[110px] flex flex-col">
                        <div className="px-3 pt-2 pb-1 flex items-center justify-between flex-shrink-0 select-none">
                            <span className="text-[11px] font-semibold text-[#666666] tracking-wide uppercase">{t('softwareRunMain.runningTitle')}</span>
                            <span className="text-[10px] text-[#aaaaaa]">{runningRuns.length}</span>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar px-1 pb-1">
                            {runningRuns.length === 0 && (
                                <div className="px-2 py-3 text-[11px] text-[#aaa] text-center">
                                    {t('softwareRunMain.noRunning')}
                                </div>
                            )}
                            {runningRuns.map((run) => (
                                <div
                                    key={run.id}
                                    role="button"
                                    tabIndex={0}
                                    onClick={() => openRunCard(run)}
                                    onKeyDown={(event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            event.currentTarget.click();
                                        }
                                    }}
                                    className="px-2 py-1.5 flex items-center gap-2 hover:bg-black/5 cursor-pointer transition-colors"
                                    title={t('softwareRunMain.runTooltip', { name: run.name || t('softwareRunMain.untitledJob') })}
                                >
                                    <StatusBadge status={run.status} />
                                    <span className="min-w-0 flex-1 text-[11px] text-[#333] truncate">
                                        {run.name || t('softwareRunMain.untitledJob')}
                                    </span>
                                    <span className="shrink-0 text-[10px] font-mono text-[#999]">
                                        {run.progress?.completedSamples || 0}/{run.progress?.totalSamples || run.session?.total_samples || 0}
                                    </span>
                                </div>
                            ))}
                        </div>
                        <div role="button" tabIndex={0} onClick={() => { void openSchedulerDialog(); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void openSchedulerDialog(); } }} className="px-3 py-1.5 flex items-center gap-1.5 border-t border-[#eeeeee] bg-[#fafafa] hover:bg-[#f2f2f2] cursor-pointer select-none" title={schedulerStatus?.version ? `${t('softwareRunMain.scheduler')} ${schedulerStatus.version}` : t('softwareRunMain.scheduler')}>
                            <span className="text-[10px] font-semibold uppercase tracking-wide text-[#888]">{t('softwareRunMain.scheduler')}</span>
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${schedulerWorking ? 'bg-[#2f9e5b]' : 'bg-[#b8b8b8]'}`} />
                            <span className={`text-[10px] font-medium ${schedulerWorking ? 'text-[#2f9e5b]' : 'text-[#888]'}`}>{schedulerWorking ? 'work' : 'sleep'}</span>
                            {schedulerStatus?.online && Number(schedulerStatus.activeRuns) > 0 && (
                                <span className="ml-auto text-[10px] text-[#999]">{t('softwareRunMain.schedulerRuns', { count: schedulerStatus.activeRuns })}</span>
                            )}
                        </div>
                        <button
                            type="button"
                            onClick={openOrphanStorage}
                            className="px-3 py-2 flex items-center gap-1.5 border-t border-[#eeeeee] bg-[#fafafa] text-left text-[11px] text-[#8a6d1d] hover:bg-[#fff8e8]"
                        >
                            <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-[#d99a1a]" />
                            <span className="truncate">{t('softwareRunMain.cleanOrphanRuns')}</span>
                        </button>
                    </div>
                </div>
            </aside>

            <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col">
                <div className="h-9 px-3 flex items-center gap-2 border-b border-[#e0e0e0] bg-[#f8f8f8] flex-shrink-0">
                    <div className="flex items-center gap-0.5 bg-[#e8e8e8] p-0.5 rounded select-none">
                        {RUN_TABS.map((item) => (
                            <button
                                key={item.value}
                                type="button"
                                onClick={() => setTab(item.value)}
                                className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${tab === item.value ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333] hover:bg-white/50'}`}
                            >{item.label}</button>
                        ))}
                    </div>
                    <span className="text-[11px] text-gray-500">{displayLoading ? t('softwareRunMain.loading') : t('softwareRunMain.items', { count: displayRuns.length })}</span>
                    <div className="ml-auto flex items-center bg-[#e8e8e8] p-0.5 rounded select-none">
                        <button
                            type="button"
                            onClick={() => setViewMode('card')}
                            className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${viewMode === 'card' ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333]'}`}
                        >{t('softwareRunMain.cards')}</button>
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${viewMode === 'list' ? 'bg-white text-[#4a90d9] shadow-sm font-medium' : 'text-[#666] hover:text-[#333]'}`}
                        >{t('softwareRunMain.list')}</button>
                    </div>
                </div>

                {error && (
                    <div className="absolute top-2 left-1/2 -translate-x-1/2 z-[300] max-w-[80%] flex items-center gap-2 rounded-md border border-[#f0c8c8] bg-white px-3 py-2 text-[12px] text-[#b03030] shadow-xl">
                        <span className="shrink-0">⚠</span>
                        <span className="min-w-0 break-words">{error}</span>
                        <button
                            type="button"
                            onClick={() => setError('')}
                            className="shrink-0 w-4 h-4 flex items-center justify-center rounded text-[#999] hover:bg-[#f5f5f5] hover:text-[#333]"
                            title={t('softwareRunMain.close')}
                        >✕</button>
                    </div>
                )}

                {runStage && (
                    <div className="group absolute bottom-9 left-2 z-[320] max-w-[min(420px,80%)] rounded-md border border-[#d8d8d8] bg-white px-3 py-2 pr-8 text-[#222] shadow-[0_6px_24px_rgba(0,0,0,0.16)]">
                        <button
                            type="button"
                            onClick={() => setRunStage(null)}
                            title={t('softwareRunMain.close')}
                            className="absolute right-1.5 top-1.5 w-5 h-5 flex items-center justify-center rounded text-[12px] text-[#999] opacity-0 group-hover:opacity-100 hover:bg-[#f2f2f2] hover:text-[#333] transition-opacity"
                        >✕</button>
                        <div className="flex items-center gap-2 text-[12px] font-medium leading-5">
                            <span className={`w-2 h-2 rounded-full shrink-0 ${['terminateFailed', 'startFailed'].includes(runStage.stage) ? 'bg-[#d9534f]' : ['started', 'finished'].includes(runStage.stage) ? 'bg-[#34c46a]' : 'bg-[#4a90d9] animate-pulse'}`} />
                            <span className="min-w-0">
                                {runStage.stage === 'started'
                                    ? t('softwareRunMain.startDone')
                                    : runStage.stage === 'finished'
                                        ? t('statusCodes.runFinished')
                                        : runStage.stage === 'terminateFailed'
                                            ? t('statusCodes.runTerminateFailed')
                                            : runStage.stage === 'startFailed'
                                                ? t('statusCodes.runStartFailed')
                                                : `${runStage.kind === 'cancel' ? t('softwareRunMain.canceling') : t('softwareRunMain.preparing')}：${localizeRunStage(runStage.stage, t)}`}
                            </span>
                        </div>
                        {runStage.detail && (
                            <div className="mt-0.5 pl-4 text-[11px] leading-4 text-[#888] break-all">{localizeRunDetail(runStage.detail, t)}</div>
                        )}
                    </div>
                )}

                <div ref={runListRef} onMouseDown={handleRunAreaMouseDown} onContextMenu={openBlankRunMenu} className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-3">
                    {!displayLoading && displayRuns.length === 0 ? (
                        <div className="h-full min-h-[180px] flex items-center justify-center text-[13px] text-[#999]">
                            {tab === 'hidden' && connected
                                ? t('softwareRunMain.noHiddenJobs')
                                : (!connected ? t('softwareRunMain.connectFirst') : (search.trim() ? t('softwareRunMain.noMatchJobs') : t('softwareRunMain.noJobs')))}
                        </div>
                    ) : viewMode === 'card' ? (
                        <div className="flex flex-wrap gap-2">
                            {displayRuns.map((run) => (
                                <RunCard key={run.id} run={run} selected={selectedRunIds.includes(run.id)} lastSelected={lastRunId === run.id} onSelect={selectRun} onOpen={openRunCard} onContextMenu={openRunMenu} />
                            ))}
                        </div>
                    ) : (
                        <>
                        <div className="bg-white border border-[#e0e0e0] rounded overflow-hidden">
                            <div className="grid grid-cols-[1fr_100px_180px_180px_220px] bg-[#f8f8f8] border-b border-[#e0e0e0] px-3 py-2 text-[11px] text-[#888]">
                                <span>{t('softwareRunMain.colJob')}</span><span>{t('softwareRunMain.colStatus')}</span><span>{t('softwareRunMain.colFlow')}</span><span>{t('softwareRunMain.colCreated')}</span><span>{t('softwareRunMain.colError')}</span>
                            </div>
                            {displayRuns.map((run) => (
                                <button
                                    key={run.id}
                                    type="button"
                                    data-run-id={run.id}
                                    onClick={(event) => selectRun(run, event)}
                                    onDoubleClick={() => openRunEditor(run)}
                                    onContextMenu={openRunMenu}
                                    style={lastRunId === run.id ? { boxShadow: 'inset 0 0 0 1px #4a90d9' } : undefined}
                                    className={`relative grid grid-cols-[1fr_100px_180px_180px_220px] w-full text-left px-3 py-2 border-b border-[#f0f0f0] last:border-0 text-[11px] hover:bg-[#f5f9ff] ${selectedRunIds.includes(run.id) ? 'bg-[#f3f8ff]' : ''}`}
                                >
                                    <span className="truncate font-medium text-[#333]">
                                        {run.name}
                                    </span>
                                    <span><StatusBadge status={run.status} /></span>
                                    <span className="truncate text-[#666]">{run.command_flow_name || '-'}</span>
                                    <span className="text-[#888]">{formatTime(run.created_at)}</span>
                                    <span className="truncate text-[#999]">{run.error_message || '-'}</span>
                                </button>
                            ))}
                        </div>
                        </>
                    )}
                </div>
            </div>

            {createOpen && editorWin.minimized && (titleBarSlot
                ? createPortal(
                    <button
                        type="button"
                        onClick={() => setEditorWin((prev) => ({ ...prev, minimized: false }))}
                        className="h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap"
                    >{draftId ? t('softwareRunEditor.editJob') : t('softwareRunEditor.newJobAction')}</button>,
                    titleBarSlot
                )
                : (
                    <button
                        type="button"
                        onClick={() => setEditorWin((prev) => ({ ...prev, minimized: false }))}
                        className="absolute top-1.5 left-1/2 -translate-x-1/2 z-[120] h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap"
                    >{draftId ? t('softwareRunEditor.editJob') : t('softwareRunEditor.newJobAction')}</button>
                )
            )}

            {createOpen && !editorWin.minimized && (
                <div
                    ref={editorRef}
                    className="absolute z-[100] bg-white border border-[#b8b8b8] rounded-lg shadow-2xl flex flex-col overflow-hidden"
                    style={{
                        left: editorWin.maximized ? 0 : editorWin.x,
                        top: editorWin.maximized ? 0 : editorWin.y,
                        width: editorWin.maximized ? '100%' : editorWin.w,
                        height: editorWin.maximized ? '100%' : editorWin.h,
                        borderRadius: editorWin.maximized ? 0 : undefined,
                    }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <div
                        className="h-8 px-2 flex items-center justify-between gap-2 bg-[#efefef] border-b border-[#d8d8d8] select-none cursor-move flex-shrink-0"
                        onMouseDown={startEditorDrag}
                        onDoubleClick={toggleEditorMaximized}
                    >
                        <div className="min-w-0 flex items-center gap-2">
                            <span className="shrink-0 text-[12px] font-semibold text-[#555]">{draftId ? t('softwareRunEditor.editJob') : t('softwareRunEditor.newJobAction')}</span>
                            {draft.name?.trim() && (
                                <span className="max-w-[260px] truncate text-[12px] text-[#2f6fd0]" title={draft.name}>
                                    [{draft.name}]
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-1" onMouseDown={(event) => event.stopPropagation()}>
                            <button type="button" onClick={() => setEditorWin((prev) => ({ ...prev, minimized: true }))} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666]" title={t('softwareRunEditor.minimize')}>
                                <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                            </button>
                            <button type="button" onClick={toggleEditorMaximized} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666]" title={editorWin.maximized ? t('softwareRunEditor.restore') : t('softwareRunEditor.maximize')}>
                                {editorWin.maximized ? (
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                                ) : (
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                                )}
                            </button>
                            <button type="button" onClick={() => setCreateOpen(false)} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666]" title={t('softwareRunMain.close')}>
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-4 flex flex-col gap-3">
                        <div className="flex items-center">
                            {RUN_STEPS.map(({ value, label }, index) => {
                                const current = step === value;
                                const complete = stepComplete(value);
                                const reachable = true;
                                return (
                                    <div
                                        key={value}
                                        onClick={() => { if (reachable && !current) goStep(value); }}
                                        className={`relative h-[34px] flex items-center justify-center pl-7 pr-5 text-[12px] font-medium -ml-1 first:ml-0 ${reachable && !current ? 'cursor-pointer' : ''}`}
                                        style={{
                                            clipPath: 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)',
                                            background: current ? '#4a90d9' : complete ? '#d7e8fa' : '#fff4d6',
                                            color: current ? '#fff' : complete ? '#2f6aa8' : '#8a6d1d',
                                            width: 112,
                                            minWidth: 112,
                                            zIndex: RUN_STEPS.length - index,
                                        }}
                                    >
                                        <span
                                            className="absolute left-[20px] text-[11px]"
                                            style={{ color: complete ? (current ? '#fff' : '#2f6aa8') : '#d99a1a' }}
                                        >{complete ? '✓' : '!'}</span>
                                        <span className="leading-[1.15] text-center">{label}</span>
                                    </div>
                                );
                            })}
                        </div>

                        <div className="flex flex-col gap-3 px-[17px]">
                        {step === 1 && (
                            <div className="flex flex-col gap-2">
                                <label className="text-[12px] text-[#666]">{t('softwareRunEditor.jobName')}</label>
                                <input
                                    autoFocus
                                    value={draft.name}
                                    onChange={(event) => patchDraft({ name: event.target.value })}
                                    placeholder={t('softwareRunEditor.jobNamePlaceholder')}
                                    className="w-full px-2 py-1.5 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                                <label className="text-[12px] text-[#666]">{t('softwareRunEditor.intermediateDir')}</label>
                                <div className="flex items-center gap-1 min-w-0">
                                    <div className="flex-1 min-w-0 flex items-center border border-[#d0d0d0] rounded bg-white overflow-hidden focus-within:border-[#4a90d9]">
                                        <input
                                            value={intermediateDir}
                                            onChange={(event) => {
                                                setIntermediateWarning('');
                                                patchDraft({ intermediate: joinRunPath(event.target.value, intermediateBase) });
                                            }}
                                            onBlur={validateIntermediatePath}
                                            onKeyDown={(event) => {
                                                if (event.key === 'Enter') {
                                                    event.preventDefault();
                                                    event.currentTarget.blur();
                                                }
                                            }}
                                            className="flex-1 min-w-0 h-[28px] px-2 text-[12px] font-mono outline-none"
                                        />
                                        <div className="shrink-0 h-[28px] px-2 flex items-center border-l border-[#e0e0e0] bg-[#f5f5f5] text-[11px] font-mono text-[#666]">{intermediateBase}</div>
                                    </div>
                                    <button type="button" onClick={() => defaultPath('intermediate')} className="shrink-0 px-2 h-[28px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap">{t('softwareRunEditor.defaultAddress')}</button>
                                    <button type="button" onClick={() => openPathPicker('intermediate')} className="shrink-0 px-2 h-[28px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:border-[#4a90d9] whitespace-nowrap">{t('softwareRunEditor.choose')}</button>
                                </div>
                                {intermediateWarning && (
                                    <div className="text-[11px] leading-4 text-[#a66a12]">{intermediateWarning}</div>
                                )}
                            </div>
                        )}

                        {step === 2 && (
                            <div className="flex flex-col gap-2">
                                {!draft.flowId ? (
                                    <button
                                        type="button"
                                        onClick={() => { setFlowSearch(''); setFlowPickerOpen(true); }}
                                        className="self-start px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]"
                                    >{t('softwareRunEditor.chooseFlow')}</button>
                                ) : (
                                    <>
                                        <div className="flex items-center gap-2 min-w-0">
                                            <span className="shrink-0 px-1 py-1.5 text-[12px] text-[#666]">{isFlowRecord(activeFlow) ? t('softwareRunEditor.flowChosen') : t('softwareRunEditor.unitChosen')}</span>
                                            <div className="relative inline-flex items-center gap-2 min-w-[180px] max-w-[280px] pl-2.5 pr-7 py-1.5 rounded border border-[#e0e0e0] bg-[#f4f8fc]">
                                                <span className="min-w-0 truncate text-[12px] text-[#333]" title={draft.flowName}>{draft.flowName || t('softwareRunEditor.untitled')}</span>
                                                <span className={`ml-auto shrink-0 px-1.5 py-0.5 rounded border text-[10px] leading-none ${isFlowRecord(activeFlow) ? 'bg-[#f3e8ff] border-[#e9d5ff] text-[#7c3aed]' : 'bg-[#d1fae5] text-[#047857] border-[#6ee7b7]'}`}>{isFlowRecord(activeFlow) ? 'flow' : 'unit'}</span>
                                                <button type="button" onClick={clearRunFlow} className="absolute top-0.5 right-0.5 w-4 h-4 flex items-center justify-center rounded text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]" title={t('softwareRunEditor.clear')}>✕</button>
                                            </div>
                                            {flowSnapshot && (
                                                <button type="button" onClick={() => openRunFlowViewer([])} className="shrink-0 px-2 h-[26px] text-[11px] rounded border border-[#4a90d9] bg-white text-[#4a90d9] hover:bg-[#eef5ff]">{t('softwareRunEditor.flowView')}</button>
                                            )}
                                        </div>
                                        <CommandConfigTable
                                            commandItems={commandItems}
                                            activeFlow={activeFlow}
                                            selections={commandSelections}
                                            onOpenMenu={(item, event) => {
                                                if (commandMenu?.item?.key === item.key) {
                                                    setCommandMenu(null);
                                                    return;
                                                }
                                                const rect = event.currentTarget.getBoundingClientRect();
                                                setCommandMenu({
                                                    item,
                                                    left: Math.max(8, Math.min(rect.left, window.innerWidth - 440)),
                                                    top: Math.min(rect.bottom + 2, window.innerHeight - 280),
                                                });
                                            }}
                                        />
                                    </>
                                )}
                            </div>
                        )}

                        {step === 3 && (
                            <InputConfigSection
                                inputFields={inputFields}
                                inputValues={inputValues}
                                setInputValues={setInputValues}
                                inputMetaOf={inputMetaOf}
                                placeholderHints={placeholderHints}
                                matrixLibrary={matrixLibrary}
                                openInputPicker={openInputPicker}
                                setMatrixMenu={setMatrixMenu}
                                setInputTooltip={setInputTooltip}
                                setInputMeta={setInputMeta}
                                preSelectFields={preSelectFields}
                                preSelections={preSelections}
                                setPreSelections={setPreSelections}
                                onOpenHierarchy={(field) => {
                                    openRunFlowViewer(field.parentIds || []);
                                    window.dispatchEvent(new CustomEvent('bioslurm-run-flow-open-path', {
                                        detail: { path: field.parentIds || [] },
                                    }));
                                }}
                            />
                        )}

                        {step === 4 && (
                            <RunModeConfig
                                draft={draft}
                                patchDraft={patchDraft}
                                totalSamples={totalSamples}
                            />
                        )}

                        {step === 5 && (
                            <div className="flex flex-col gap-2">
                                <div className="text-[12px] text-[#666]">{t('softwareRunEditor.info')}</div>
                                <div className="border border-[#e0e0e0] rounded-md bg-[#fafafa] p-2 flex flex-col gap-1 text-[11px] text-[#555] select-text">
                                    <div>{t('softwareRunEditor.nameLabel')}{draft.name || '-'}</div>
                                    <div>{t('softwareRunEditor.intermediateLabel')}{draft.intermediate || '-'}</div>
                                    <div>{t('softwareRunEditor.flowLabel')}{draft.flowName || '-'}</div>
                                    <div>{t('softwareRunEditor.inputParamsCount', { filled: Object.values(inputValues).filter(Boolean).length, total: inputFields.length })}</div>
                                    <div>{draft.runMode === 'slurm' ? t('softwareRunEditor.runModeSlurm') : t('softwareRunEditor.runModeDirect')}</div>
                                    <div>{t('softwareRunEditor.createdAtLabel')}{draftMeta.createdAt ? formatTime(draftMeta.createdAt) : t('softwareRunEditor.notSaved')}</div>
                                    <div>{t('softwareRunEditor.saveCountLabel')}{draftMeta.saveCount || 0}</div>
                                    <div>{t('softwareRunEditor.lastSavedLabel')}{draftMeta.updatedAt ? formatTime(draftMeta.updatedAt) : t('softwareRunEditor.notSaved')}</div>
                                </div>
                                <div className="text-[12px] text-[#666]">{t('softwareRunEditor.notes')}</div>
                                <textarea
                                    value={draft.note}
                                    onChange={(event) => patchDraft({ note: event.target.value })}
                                    rows={2}
                                    placeholder={t('softwareRunEditor.notesPlaceholder')}
                                    className="w-full px-2 py-1.5 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9] resize-y min-h-[58px] max-h-[240px]"
                                />
                            </div>
                        )}
                        </div>
                    </div>

                    <div className="px-4 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-end gap-2 flex-shrink-0">
                        {step > 1 && (
                            <button type="button" onClick={() => goStep(step - 1)} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunEditor.prevStep')}</button>
                        )}
                        {step < 5 && (
                            <button type="button" onClick={() => goStep(step + 1)} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareRunEditor.nextStep')}</button>
                        )}
                        <button
                            type="button"
                            onClick={() => saveRun(false)}
                            disabled={saving}
                            className="px-3 py-1.5 text-[12px] rounded border border-[#4a90d9] bg-white text-[#4a90d9] disabled:opacity-50"
                        >{saving ? t('softwareRunEditor.saving') : t('softwareRunEditor.save')}</button>
                        <button
                            type="button"
                            onClick={() => {
                                if (!draftId) return;
                                setCreateOpen(false);
                                setProgressRunId(editorActiveRun?.session?.id || draftId);
                            }}
                            disabled={saving || !draftId}
                            className="px-3 py-1.5 text-[12px] rounded bg-[#2f9e5b] text-white disabled:opacity-50"
                        >{t('softwareRunEditor.execProgress')}</button>
                        <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunEditor.cancel')}</button>
                    </div>

                    {!editorWin.maximized && (
                        <div
                            onMouseDown={startEditorResize}
                            className="absolute right-0 bottom-0 w-4 h-4 cursor-nwse-resize"
                            title={t('softwareRunEditor.resize')}
                        >
                            <div className="absolute right-1 bottom-1 w-2 h-2 border-r border-b border-[#999]" />
                        </div>
                    )}
                </div>
            )}
            {runMenu && (
                <div
                    className="fixed z-[150] w-[150px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                    style={{ left: Math.min(runMenu.x, window.innerWidth - 160), top: Math.min(runMenu.y, window.innerHeight - 230) }}
                    onMouseDown={(event) => event.stopPropagation()}
                    onClick={(event) => event.stopPropagation()}
                >
                    {runMenu.run?.hidden ? (
                        <>
                            <button
                                type="button"
                                onClick={() => { void restoreHiddenRun(runMenu.run); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#2f6fd0] hover:bg-[#eef5ff]"
                            >{t('softwareRunMain.restoreHidden')}</button>
                            <button
                                type="button"
                                onClick={() => { openDeleteRunsConfirm(runMenu.ids, { defaultDeleteFiles: true }); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee]"
                            >{t('softwareRunEditor.deleteAction')}</button>
                        </>
                    ) : (
                        <>
                    <button
                        type="button"
                        onClick={() => { openRunEditor(runMenu.run); setRunMenu(null); }}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareRunEditor.editJobBtn')}</button>
                    {runMenu.run?.session?.id && (
                        <>
                            <button
                                type="button"
                                onClick={() => { setProgressRunId(runMenu.run.session.id); setRunMenu(null); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                            >{t('softwareRunEditor.execProgressBtn')}</button>
                            {runMenu.run?.session?.remote_root && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const sourceId = runMenu.run?.id;
                                        setRunMenu(null);
                                        openRunStorage(sourceId);
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                                >{t('softwareRunEditor.storageOverviewBtn')}</button>
                            )}
                        </>
                    )}
                    <div className="h-px bg-[#eee]" />
                    <button
                        type="button"
                        onClick={() => duplicateRun(runMenu.run)}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('sharedUi.copy')}</button>
                    <button
                        type="button"
                        disabled={runMenuHasActive}
                        onClick={() => { if (!runMenuHasActive) openDeleteRunsConfirm(runMenu.ids); }}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                        title={runMenuHasActive ? t('softwareRunEditor.cannotDeleteRunning') : ''}
                    >{t('softwareRunEditor.deleteSelected')}{runMenu.ids?.length > 1 ? t('softwareRunEditor.selectedCount', { count: runMenu.ids.length }) : ''}</button>
                        </>
                    )}
                </div>
            )}

            {blankRunMenu && (
                <div
                    className="fixed z-[150] w-[120px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                    style={{ left: Math.min(blankRunMenu.x, window.innerWidth - 130), top: Math.min(blankRunMenu.y, window.innerHeight - 40) }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => { setBlankRunMenu(null); setLastRunId(null); load(); }}
                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareRunEditor.refresh')}</button>
                </div>
            )}

            {deleteRunsConfirm && (
                <ConfirmDialog
                    wide
                    title={deleteFilesChecked ? t('softwareRunEditor.deleteJobTitle') : t('softwareRunEditor.hideJobTitle')}
                    message={deleteFilesChecked
                        ? t('softwareRunEditor.deleteConfirm', { count: deleteRunsConfirm.length })
                        : t('softwareRunEditor.hideConfirm', { count: deleteRunsConfirm.length })}
                    confirmText={deleteFilesChecked ? t('softwareRunEditor.deleteAction') : t('softwareRunEditor.hideAction')}
                    danger={deleteFilesChecked}
                    content={(
                        <div className="mt-3 rounded border border-[#e5e5e5] bg-[#fafafa] p-3">
                            <label className="flex items-center gap-2 text-[12px] text-[#333] cursor-pointer select-none">
                                <input
                                    type="checkbox"
                                    checked={deleteFilesChecked}
                                    onChange={(event) => setDeleteFilesChecked(event.target.checked)}
                                    className="w-3.5 h-3.5 accent-[#d9534f]"
                                />
                                <span>{t('softwareRunEditor.deleteAllFiles')}</span>
                            </label>
                            <div className={`mt-2 text-[11px] leading-5 ${deleteFolderInfo?.error ? 'text-[#a66a12]' : 'text-[#777]'}`}>
                                {deleteFolderInfo?.loading
                                    ? t('softwareRunEditor.deleteFolderCalculating')
                                    : deleteFolderInfo?.error
                                        ? `${t('softwareRunEditor.deleteFolderSizeUnknown')}: ${deleteFolderInfo.error}`
                                        : t('softwareRunEditor.deleteFolderSize', { size: formatSize(deleteFolderInfo?.bytes || 0) })}
                            </div>
                            {!!deleteFolderInfo?.roots?.length && (
                                <div className="mt-1 text-[10px] leading-4 text-[#999] break-all max-h-[72px] overflow-y-auto thin-scrollbar">
                                    {deleteFolderInfo.roots.join('\n')}
                                </div>
                            )}
                            {deleteFilesChecked ? (
                                <div className="mt-2 text-[11px] leading-4 text-[#c0392b]">
                                    {t('softwareRunEditor.deleteFilesWarning')}
                                </div>
                            ) : (
                                <div className="mt-2 text-[11px] leading-4 text-[#8a6d1d]">
                                    {t('softwareRunEditor.hideHint')}
                                </div>
                            )}
                        </div>
                    )}
                    onCancel={() => {
                        setDeleteRunsConfirm(null);
                        setDeleteFilesChecked(false);
                        setDeleteFolderInfo(null);
                    }}
                    onConfirm={() => deleteRuns(deleteRunsConfirm, { deleteFiles: deleteFilesChecked })}
                />
            )}

            {cleanRunTarget && (
                <ConfirmDialog
                    title={t('softwareRunEditor.clearFolderTitle')}
                    message={t('softwareRunEditor.clearFolderMsg', { name: cleanRunTarget.name || cleanRunTarget.id })}
                    confirmText={t('softwareRunEditor.clearAction')}
                    danger
                    onCancel={() => setCleanRunTarget(null)}
                    onConfirm={() => cleanRunNow(cleanRunTarget)}
                />
            )}


            {schedulerDialogOpen && createPortal((
                <div
                    className="fixed inset-0 z-[2147483500] bg-black/40 flex items-center justify-center"
                    onMouseDown={(event) => { if (event.target === event.currentTarget) setSchedulerDialogOpen(false); }}
                >
                    <div className="w-[600px] max-w-[calc(100vw-40px)] max-h-[82vh] bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="px-4 py-2.5 border-b border-[#e5e5e5] bg-[#f7f7f7] flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[13px] font-semibold text-[#333]">{t('softwareRunMain.schedulerDetails')}</span>
                                <span className={`w-2 h-2 rounded-full shrink-0 ${schedulerWorking ? 'bg-[#2f9e5b]' : 'bg-[#b8b8b8]'}`} />
                                <span className={`text-[11px] font-medium ${schedulerWorking ? 'text-[#2f9e5b]' : 'text-[#888]'}`}>{schedulerWorking ? 'work' : 'sleep'}</span>
                            </div>
                            <div className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => { void openSchedulerSettings(); }}
                                    className="px-2 py-1 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2]"
                                >{t('softwareRunMain.schedulerSettings')}</button>
                                <button
                                    type="button"
                                    disabled={schedulerDiagnosticsCopying}
                                    onClick={() => { void copySchedulerDiagnostics(); }}
                                    className="px-2 py-1 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40"
                                >{schedulerDiagnosticsCopying ? '…' : t('softwareRunMain.schedulerDiagnostics')}</button>
                                <button
                                    type="button"
                                    disabled={schedulerRepairing}
                                    onClick={() => { void repairSchedulerConsistency(); }}
                                    className="px-2 py-1 text-[11px] rounded border border-[#e3c98f] bg-[#fff9ee] text-[#8a5a12] hover:bg-[#fff1d6] disabled:opacity-40"
                                >{schedulerRepairing ? '…' : t('softwareRunMain.schedulerRepair')}</button>
                                <button
                                    type="button"
                                    disabled={schedulerExporting}
                                    onClick={() => { void exportSchedulerDiagnostics(); }}
                                    className="px-2 py-1 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40"
                                >{schedulerExporting ? '…' : t('softwareRunMain.schedulerExportDiagnostics')}</button>
                                <button
                                    type="button"
                                    disabled={schedulerRestarting || schedulerBusy}
                                    onClick={() => { void restartSchedulerNow(); }}
                                    className="px-2 py-1 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-40 disabled:cursor-not-allowed"
                                >{schedulerRestarting ? '…' : t('softwareRunMain.schedulerRestart')}</button>
                                <button type="button" onClick={() => setSchedulerDialogOpen(false)} className="w-6 h-6 flex items-center justify-center rounded text-[#888] hover:bg-[#e5e5e5]">✕</button>
                            </div>
                        </div>
                        <div className="p-4 overflow-y-auto thin-scrollbar flex-1 min-h-0">
                            <div className="grid grid-cols-[96px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[12px]">
                                {[
                                    [t('softwareRunMain.schedulerStartTime'), schedulerStatus?.startedAt],
                                    [t('softwareRunMain.schedulerEndTime'), schedulerStatus?.stoppedAt || (!schedulerStatus?.online ? schedulerStatus?.lastHeartbeatAt : null)],
                                    [t('softwareRunMain.schedulerLastHeartbeat'), schedulerStatus?.lastHeartbeatAt],
                                    [t('softwareRunMain.schedulerPid'), schedulerStatus?.pid || '-'],
                                    [t('softwareRunMain.schedulerVersion'), schedulerStatus?.version || '-'],
                                    [t('softwareRunMain.schedulerControlDir'), schedulerStatus?.controlDir || '-'],
                                    [t('softwareRunMain.schedulerActiveRuns'), schedulerStatus?.activeRuns || 0],
                                ].map(([label, value]) => (
                                    <div key={label} className="contents">
                                        <span className="text-[#888] truncate">{label}</span>
                                        <span className="text-[#333] min-w-0 break-all">{value !== null && value !== undefined && value !== '' ? (typeof value === 'number' && value > 1e12 ? new Date(value).toLocaleString() : value) : '-'}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="mt-4 flex items-center justify-between">
                                <div className="flex items-center gap-1">
                                    <span className="text-[12px] font-medium text-[#555]">{t('softwareRunMain.schedulerLogs')}</span>
                                    <button type="button" onClick={() => setSchedulerLogMode('text')} className={`px-1.5 py-0.5 text-[10px] rounded ${schedulerLogMode === 'text' ? 'bg-[#4a90d9] text-white' : 'text-[#888] hover:bg-[#eee]'}`}>{t('softwareRunMain.schedulerTextLog')}</button>
                                    <button type="button" onClick={() => setSchedulerLogMode('structured')} className={`px-1.5 py-0.5 text-[10px] rounded ${schedulerLogMode === 'structured' ? 'bg-[#4a90d9] text-white' : 'text-[#888] hover:bg-[#eee]'}`}>{t('softwareRunMain.schedulerStructuredLog')}</button>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => { void reloadSchedulerDetails(); }}
                                    disabled={schedulerLogs.loading}
                                    className="px-2 py-0.5 text-[11px] rounded border border-[#c8c8c8] bg-white text-[#555] hover:bg-[#f2f2f2] disabled:opacity-50"
                                >{schedulerLogs.loading ? '…' : t('softwareRunMain.schedulerRefresh')}</button>
                            </div>
                            <pre className="mt-2 m-0 p-2 max-h-[300px] overflow-auto thin-scrollbar bg-[#1e1e1e] text-[#d4d4d4] text-[11px] leading-5 rounded whitespace-pre-wrap break-all">
                                {schedulerLogs.loading && !schedulerLogs.log && !schedulerLogs.boot && !schedulerLogs.structured
                                    ? '…'
                                    : (schedulerLogMode === 'structured'
                                        ? schedulerLogs.structured || schedulerLogs.error || t('softwareRunMain.schedulerNoLogs')
                                        : ([schedulerLogs.log, schedulerLogs.boot].filter(Boolean).join('\n') || schedulerLogs.error || t('softwareRunMain.schedulerNoLogs')))}
                            </pre>
                            {schedulerConfigOpen && (
                                <div className="mt-3 border-t border-[#eee] pt-2">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[12px] font-medium text-[#555]">{t('softwareRunMain.schedulerSettings')}</span>
                                        <button type="button" onClick={() => setSchedulerConfigOpen(false)} className="text-[11px] text-[#888] hover:text-[#333]">✕</button>
                                    </div>
                                    <label className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[#666]">
                                        <span>{t('softwareRunMain.schedulerIdleExitSeconds')}</span>
                                        <input
                                            type="number"
                                            min={10}
                                            max={3600}
                                            value={schedulerConfig.idleExitSeconds}
                                            onChange={(event) => setSchedulerConfig((previous) => ({ ...previous, idleExitSeconds: Number(event.target.value) }))}
                                            className="w-24 px-2 py-1 border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                        />
                                    </label>
                                    <label className="mt-2 flex items-center justify-between gap-3 text-[11px] text-[#666]">
                                        <span>{t('softwareRunMain.schedulerLogMaxMb')}</span>
                                        <input
                                            type="number"
                                            min={1}
                                            max={100}
                                            value={Math.round((Number(schedulerConfig.logMaxBytes) || 0) / 1024 / 1024)}
                                            onChange={(event) => setSchedulerConfig((previous) => ({ ...previous, logMaxBytes: Math.max(1, Number(event.target.value) || 1) * 1024 * 1024 }))}
                                            className="w-24 px-2 py-1 border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                        />
                                    </label>
                                    <div className="mt-2 flex items-center justify-between gap-2">
                                        <span className="text-[10px] text-[#a66a12]">{t('softwareRunMain.schedulerRestartRequired')}</span>
                                        <button
                                            type="button"
                                            disabled={schedulerConfigSaving}
                                            onClick={() => { void saveSchedulerSettings(); }}
                                            className="px-2 py-1 text-[11px] rounded bg-[#4a90d9] text-white disabled:opacity-50"
                                        >{schedulerConfigSaving ? '…' : t('softwareRunMain.schedulerSaveSettings')}</button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            ), document.body)}

            {progressRunId && (
                <RunProgressModal runId={progressRunId} storageRequest={storageRequest} containerRef={runRootRef} onEditRun={openRunEditorFromProgress} onStartRun={startRunFromProgress} onOpenRun={(runId) => setProgressRunId(runId)} onClean={(sourceRunId, runId) => {
                    const run = runs.find((item) => item.id === sourceRunId);
                    setCleanRunTarget(run ? { ...run, session: { ...(run.session || {}), id: runId || run.session?.id } } : { id: sourceRunId, name: progressRunId, session: { id: runId } });
                }} onClose={() => { setProgressRunId(''); setStorageRequest(0); }} />
            )}

            <RunStorageModal
                open={!!runStorageModal?.open}
                mode={runStorageModal?.mode || 'run'}
                runId={runStorageModal?.runId || ''}
                onClose={() => setRunStorageModal(null)}
            />

            {commandMenu && createPortal(
                <div
                    data-command-menu
                    className="fixed z-[220] w-[420px] max-h-[280px] overflow-y-auto thin-scrollbar bg-white border border-[#d0d0d0] rounded-lg shadow-2xl py-1"
                    style={{ left: commandMenu.left, top: commandMenu.top }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => { setCommandSelections((prev) => ({ ...prev, [commandMenu.item.key]: '' })); setCommandMenu(null); }}
                        className="w-full text-left px-2.5 py-1.5 text-[11px] text-[#999] hover:bg-[#eef5ff]"
                    >{t('softwareRunEditor.notConfigured')}</button>
                    {commandMenu.item.options.map((option) => (
                        <button
                            key={option.id}
                            type="button"
                            onClick={() => { setCommandSelections((prev) => ({ ...prev, [commandMenu.item.key]: option.id })); setCommandMenu(null); }}
                            className="w-full text-left px-2.5 py-1.5 hover:bg-[#eef5ff] flex flex-col gap-0.5"
                        >
                            <span className="flex items-center gap-1">
                                <span className="px-1 py-[1px] rounded border text-[10px] bg-[#eef5ff] text-[#3f7fbf] border-[#d6e6f7]">
                                    {ACTIVATION_LABELS[option.activation_type] || t('softwareRunEditor.localLabel')}
                                </span>
                                {activationSubDetail(option) && (
                                    <span className="px-1 py-[1px] rounded border text-[10px] bg-[#eaf7ee] text-[#2f7d4a] border-[#c8e6d3]">
                                        {activationSubDetail(option)}
                                    </span>
                                )}
                            </span>
                            <span className="text-[10px] font-mono text-[#666] truncate" title={option.check_target || option.address || ''}>
                                {option.check_target || option.address || t('softwareRunEditor.noPath')}
                            </span>
                        </button>
                    ))}
                </div>,
                runRootRef.current || document.body
            )}

            {savePathPrompt && createPortal((
                <div
                    className="fixed inset-0 bg-black/30 flex items-center justify-center"
                    style={{ zIndex: 2147483600 }}
                    onMouseDown={(event) => { if (event.target === event.currentTarget) setSavePathPrompt(null); }}
                >
                    <div className="w-[520px] max-w-[calc(100vw-40px)] bg-white rounded-lg border border-[#d0d0d0] shadow-2xl overflow-hidden">
                        <div className="px-4 py-3 border-b border-[#e5e5e5] text-[14px] font-semibold text-[#333]">
                            {t('softwareRunEditor.pathChangeTitle')}
                        </div>
                        <div className="px-4 py-3 text-[12px] text-[#555]">
                            <div>{t('softwareRunEditor.pathChangeMessage')}</div>
                            <div className="mt-2 space-y-1 font-mono text-[11px]">
                                <div className="break-all"><span className="text-[#999]">{t('softwareRunEditor.oldPath')}: </span>{savePathPrompt.oldPath}</div>
                                <div className="break-all"><span className="text-[#999]">{t('softwareRunEditor.newPath')}: </span><span className="text-[#a66a12]">{savePathPrompt.newPath}</span></div>
                            </div>
                        </div>
                        <div className="px-4 py-3 border-t border-[#e5e5e5] bg-[#fafafa] flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setSavePathPrompt(null)}
                                className="px-3 py-1.5 text-[12px] rounded border border-[#cfcfcf] bg-white text-[#555]"
                            >{t('softwareRunEditor.cancelSave')}</button>
                            <button
                                type="button"
                                onClick={() => {
                                    const prompt = savePathPrompt;
                                    setSavePathPrompt(null);
                                    setDraft((previous) => ({ ...previous, intermediate: prompt.oldPath }));
                                    void saveRun(prompt.closeAfter, prompt.startAfter, prompt.openProgress, {
                                        intermediateDir: prompt.oldPath,
                                        skipPathConfirm: true,
                                    });
                                }}
                                className="px-3 py-1.5 text-[12px] rounded border border-[#4a90d9] bg-white text-[#4a90d9]"
                            >{t('softwareRunEditor.discardPathChange')}</button>
                            <button
                                type="button"
                                onClick={() => {
                                    const prompt = savePathPrompt;
                                    setSavePathPrompt(null);
                                    const newPath = regenerateRunIntermediate(prompt.newPath);
                                    setDraft((previous) => ({ ...previous, intermediate: newPath }));
                                    void saveRun(prompt.closeAfter, prompt.startAfter, prompt.openProgress, {
                                        intermediateDir: newPath,
                                        asNew: true,
                                        skipPathConfirm: true,
                                    });
                                }}
                                className="px-3 py-1.5 text-[12px] rounded bg-[#2f9e5b] text-white"
                            >{t('softwareRunEditor.createNewJob')}</button>
                        </div>
                    </div>
                </div>
            ), document.body)}

            {inputTooltip && createPortal(
                <div
                    className="fixed z-[230] w-[220px] bg-white border border-[#d0d0d0] rounded shadow-xl p-2 text-[11px] text-[#444] pointer-events-none"
                    style={{ left: Math.max(8, Math.min(inputTooltip.x, window.innerWidth - 230)), top: Math.min(inputTooltip.y, window.innerHeight - 150) }}
                >
                    <div className="font-mono text-[#333]">[{inputTooltip.name}]</div>
                    <div>{t('softwareRunEditor.typeLabel')}{inputTooltip.field.shape === 'dir' ? t('softwareRunPicker.directory') : (inputTooltip.field.shape === 'path' ? t('softwareRunInputs.file') : t('softwareRunInputs.text'))}</div>
                    <div>{t('softwareRunEditor.nameFieldLabel')}{inputTooltip.field.name || t('flowExtractor.emptyValue')}</div>
                    <div className="h-px bg-[#eee] my-1.5" />
                    <div className="text-[#777]">
                        {t('softwareRunEditor.placeholderType')}{({
                            free: t('flowIOSlots.freeString'),
                            pre_select: t('flowIOSlots.preSelect'),
                            auto_match: t('flowIOSlots.autoMatch'),
                        })[placeholderHints[inputTooltip.name]?.mode] || t('flowIOSlots.freeString')}
                    </div>
                    {Array.isArray(placeholderHints[inputTooltip.name]?.choices) && placeholderHints[inputTooltip.name].choices.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1.5">
                            {placeholderHints[inputTooltip.name].choices.map((choice, index) => (
                                <span key={`${choice}-${index}`} className="px-1 py-[1px] rounded border border-[#d6e6f7] bg-[#eef5ff] text-[#3f7fbf] font-mono text-[10px]">
                                    {choice === '__EMPTY__' ? t('flowExtractor.emptyValue') : choice === '__UNSELECTED__' ? t('flowRouteSplit.none') : choice}
                                </span>
                            ))}
                        </div>
                    )}
                </div>,
                runRootRef.current || document.body
            )}

            {matrixMenu && createPortal(
                <div
                    data-matrix-menu
                    className="fixed z-[225] w-[250px] bg-white border border-[#d0d0d0] rounded-lg shadow-2xl"
                    style={{ left: matrixMenu.left, top: Math.min(matrixMenu.top, window.innerHeight - 220) }}
                    onMouseDown={(event) => event.stopPropagation()}
                >
                    <button
                        type="button"
                        onClick={() => clearMatrixForField(matrixMenu.field)}
                        className="w-full text-left px-2.5 py-0.5 text-[10px] text-[#333] hover:bg-[#eef5ff]"
                    >{t('softwareRunInputs.notSelected')}</button>
                    {matrixLibrary.length === 0 ? (
                        <div className="px-2.5 py-1.5 text-[10px] text-[#aaa]">{t('softwareRunEditor.noMatrix')}</div>
                    ) : matrixLibrary.map((entry) => (
                        <div key={entry.id} className="flex items-center gap-1 px-2.5 hover:bg-[#eef5ff]">
                            <button
                                type="button"
                                onClick={() => chooseMatrixForField(matrixMenu.field, entry)}
                                className="flex-1 min-w-0 text-left py-0.5 flex items-center gap-1"
                            >
                                <span className="min-w-0 text-[10px] text-[#333] truncate">{entry.label}</span>
                                <span className="shrink-0 px-1 rounded bg-[#eef5ff] text-[#4a90d9] text-[9px]">{entry.warning ? t('softwareRunInputs.warningColumns') : t('softwareRunInputs.rowsCols', { rows: entry.rows, cols: entry.columns })}</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { setMatrixMenu(null); openMatrixModal(matrixMenu.field, 'both', entry); }}
                                className="shrink-0 px-1 text-[9px] text-[#4a90d9] hover:underline"
                                title={t('softwareRunEditor.editMatrix')}
                            >{t('softwareRunEditor.editAction')}</button>
                            <button
                                type="button"
                                onClick={() => removeMatrixFromLibrary(entry)}
                                className="shrink-0 w-4 h-4 flex items-center justify-center rounded text-[10px] text-[#999] hover:text-[#b03030] hover:bg-[#fdecec]"
                                title={t('softwareRunEditor.deleteMatrixTitle')}
                            >✕</button>
                        </div>
                    ))}
                    <div className="h-px bg-[#eee] my-0" />
                    <button
                        type="button"
                        onClick={() => { const field = matrixMenu.field; setMatrixMenu(null); openMatrixModal(field, 'both'); }}
                        className="w-full text-left px-2.5 py-1 text-[11px] text-[#4a90d9] hover:bg-[#eef5ff]"
                    >{t('softwareRunEditor.loadNewMatrix')}</button>
                </div>,
                runRootRef.current || document.body
            )}

            {matrixModal && createPortal(
                <MatrixModal
                    modal={matrixModal}
                    onClose={() => setMatrixModal(null)}
                    onPatch={updateMatrixModalParse}
                    onOpenFile={openMatrixPicker}
                    onApply={applyMatrixModal}
                    onDelete={deleteMatrixFromModal}
                />,
                runRootRef.current || document.body
            )}

            {runSelectionBox && createPortal(
                <div
                    className="fixed border border-[#4a90d9] bg-[#4a90d9]/10 pointer-events-none z-[90000]"
                    style={{
                        left: runSelectionBox.left,
                        top: runSelectionBox.top,
                        width: runSelectionBox.width,
                        height: runSelectionBox.height,
                    }}
                />,
                document.body
            )}

            {flowViewerOpen && (
            <RunFlowViewer
                key={flowViewerKey}
                open={flowViewerOpen}
                content={flowSnapshot || activeFlow?.content_json}
                name={draft.flowName}
                titleBarSlot={titleBarSlot}
                initialPath={flowViewerPath}
                initialRect={flowViewerRect}
                onRectChange={setFlowViewerRect}
                onClose={() => setFlowViewerOpen(false)}
                slurmMode={draft.runMode === 'slurm'}
                resourceOverrides={draft.nodeResourceOverrides || {}}
                onResourceOverrideChange={(nodeId, next) => {
                    setDraft((prev) => {
                        const map = { ...(prev.nodeResourceOverrides || {}) };
                        if (next) map[nodeId] = next;
                        else delete map[nodeId];
                        return { ...prev, nodeResourceOverrides: map };
                    });
                }}
                onSaveSnapshot={(snapshot) => {
                    setFlowSnapshot(snapshot);
                    if (snapshot?.name) patchDraft({ flowName: snapshot.name });
                }}
            />
            )}

            <FlowPickerModal
                open={flowPickerOpen}
                flows={visibleFlows}
                search={flowSearch}
                onSearch={setFlowSearch}
                onClose={() => setFlowPickerOpen(false)}
                onSelect={chooseRunFlow}
                selectedId={selectedFlowRecord?.id}
            />

            {pathPicker.open && (
                <div className="absolute inset-0 z-[240] bg-black/25 flex items-center justify-center" onMouseDown={() => setPathPicker((prev) => ({ ...prev, open: false }))}>
                    <div
                        className={`${pathPicker.mode === 'files' ? 'w-[690px]' : 'w-[520px]'} h-[460px] bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden`}
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={() => setPickerMenu(null)}
                    >
                        <div className="h-9 px-3 flex items-center justify-between border-b border-[#e0e0e0] bg-[#f5f5f5] flex-shrink-0">
                            <span className="text-[12px] font-semibold text-[#555]">{pathPicker.mode === 'file' ? t('softwareRunPicker.chooseInputFile') : pathPicker.mode === 'matrix' ? t('softwareRunPicker.chooseMatrixFile') : t('softwareRunPicker.chooseDir')}</span>
                            <button type="button" onClick={() => setPathPicker((prev) => ({ ...prev, open: false }))} className="w-6 h-6 text-[#888] hover:text-[#333]">✕</button>
                        </div>

                        <div className="px-3 py-2 flex items-center gap-1.5 border-b border-[#eee] flex-shrink-0">
                            <button type="button" onClick={homePickerDirectory} className="px-2 h-[26px] text-[11px] rounded-md border border-[#cfcfcf] bg-white hover:border-[#4a90d9]" title={t('softwareRunPicker.backHomeTitle')}>{t('softwareRunPicker.homeDir')}</button>
                            <button type="button" onClick={backPickerDirectory} disabled={pathPicker.history.length === 0} className="px-2 h-[26px] text-[11px] rounded-md border border-[#cfcfcf] bg-white hover:border-[#4a90d9] disabled:opacity-40" title={t('softwareRunPicker.prevPathTitle')}>{t('softwareRunPicker.previous')}</button>
                            <button
                                type="button"
                                onClick={() => {
                                    const [parent] = splitRunPath(pathPicker.path.replace(/\/+$/, '') || '/');
                                    loadPickerPath(parent || '/');
                                }}
                                className="px-2 h-[26px] text-[11px] rounded-md border border-[#cfcfcf] bg-white hover:border-[#4a90d9]"
                            >{t('softwareRunPicker.up')}</button>
                            <input
                                value={pathPicker.input}
                                onChange={(event) => setPathPicker((prev) => ({ ...prev, input: event.target.value }))}
                                onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
                                onBlur={commitPickerPath}
                                className="flex-1 min-w-0 px-2 h-[26px] text-[11px] font-mono border border-[#e0e0e0] rounded-md bg-white focus:border-[#4a90d9] outline-none"
                            />
                            <button type="button" onClick={commitPickerPath} className="shrink-0 px-2 h-[26px] text-[11px] rounded-md border border-[#4a90d9] bg-white text-[#4a90d9] hover:bg-[#eef5ff]">{t('softwareRunPicker.go')}</button>
                            <button type="button" onClick={() => loadPickerPath(pathPicker.path, false)} className="shrink-0 px-2 h-[26px] text-[11px] rounded-md border border-[#cfcfcf] bg-white hover:border-[#4a90d9]">{t('softwareRunEditor.refresh')}</button>
                        </div>

                        <div className="flex-1 min-h-0 flex">
                        <div className="flex-1 min-w-0 flex flex-col">

                        <div className="px-3 py-1.5 flex items-center gap-1 border-b border-[#f0f0f0] flex-shrink-0">
                            <span className="text-[10px] text-[#999] shrink-0">{t('softwareRunPicker.filter')}</span>
                            <input
                                value={pickerFilter}
                                onChange={(event) => setPickerFilter(event.target.value)}
                                placeholder={t('softwareRunPicker.filterPlaceholder')}
                                className="flex-1 min-w-0 h-[24px] px-2 text-[11px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                            />
                            <label className="shrink-0 flex items-center gap-1 text-[10px] text-[#666] cursor-pointer">
                                <input type="checkbox" checked={pickerShowFolders} onChange={(event) => setPickerShowFolders(event.target.checked)} />
                                {t('softwareRunPicker.folder')}
                            </label>
                            <label className="shrink-0 flex items-center gap-1 text-[10px] text-[#666] cursor-pointer">
                                <input type="checkbox" checked={pickerShowFiles} onChange={(event) => setPickerShowFiles(event.target.checked)} />
                                {t('softwareRunPicker.file')}
                            </label>
                        </div>

                        <div
                            ref={pickerScrollRef}
                            className="flex-1 min-w-0 overflow-y-auto thin-scrollbar px-1.5 py-1"
                            onScroll={(event) => {
                                if (pathPicker.path) {
                                    pickerScrollPositionsRef.current.set(pathPicker.path, event.currentTarget.scrollTop);
                                }
                            }}
                            onContextMenu={(event) => {
                                event.preventDefault();
                                setPickerMenu({ x: event.clientX, y: event.clientY, entry: null });
                            }}
                        >
                            {pathPicker.loading && <div className="p-2 text-[11px] text-[#999]">{t('softwareRunPicker.loading')}</div>}
                            {!pathPicker.loading && pathPicker.error && <div className="p-2 text-[11px] text-[#b03030]">{pathPicker.error}</div>}
                            {!pathPicker.loading && !pathPicker.error && filteredPickerEntries.length === 0 && (
                                <div className="p-2 text-[11px] text-[#999]">{pickerFilter.trim() ? t('softwareRunPicker.noMatch') : t('softwareRunPicker.emptyDir')}</div>
                            )}
                            {!pathPicker.loading && !pathPicker.error && pathPicker.entries.length > 0 && (
                                <div style={{ height: pickerVirtualizer.getTotalSize(), position: 'relative' }}>
                                    {pickerVirtualizer.getVirtualItems().map((virtualItem) => {
                                        const entry = filteredPickerEntries[virtualItem.index];
                                        if (!entry) return null;
                                        return (
                                            <button
                                                key={entry.path || entry.name}
                                                type="button"
                                                style={{ position: 'absolute', top: virtualItem.start, left: 0, right: 0, height: virtualItem.size }}
                                                onClick={(event) => {
                                                    event.stopPropagation();
                                                    if (entry.isDirectory) {
                                                        if (pathPicker.mode === 'file') {
                                                            setPathPicker((prev) => ({ ...prev, selectedPath: entry.path }));
                                                        } else {
                                                            loadPickerPath(entry.path, true);
                                                        }
                                                    } else if (pathPicker.mode === 'file') {
                                                        setPathPicker((prev) => ({ ...prev, selectedPath: entry.path }));
                                                    } else if (pathPicker.mode === 'matrix' || pathPicker.mode === 'files') {
                                                        selectInputFile(entry);
                                                    }
                                                }}
                                                onDoubleClick={(event) => {
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    if (entry.isDirectory) {
                                                        setPathPicker((prev) => ({ ...prev, selectedPath: '' }));
                                                        loadPickerPath(entry.path, true);
                                                        return;
                                                    }
                                                    if (pathPicker.mode === 'file') {
                                                        confirmPickerSelection(entry.path);
                                                    }
                                                }}
                                                onContextMenu={(event) => {
                                                    event.preventDefault();
                                                    event.stopPropagation();
                                                    setPickerMenu({ x: event.clientX, y: event.clientY, entry });
                                                }}
                                                className={`w-full flex items-center gap-2 px-2 rounded text-[12px] text-left hover:bg-[#eef5ff] ${pathPicker.selectedPath === entry.path ? 'bg-[#e8f3ff] text-[#2f6fd0]' : ''} ${entry.isDirectory || ['file', 'matrix', 'files'].includes(pathPicker.mode) ? 'text-[#444] cursor-pointer' : 'text-[#999] cursor-default'}`}
                                            >
                                                {entry.isDirectory ? (
                                                    <FileTypeIcon file={{ ...entry, isDirectory: true }} size={16} />
                                                ) : (
                                                    <FileIcon className="w-4 h-4 shrink-0 text-[#aaa]" />
                                                )}
                                                <span className="truncate">{entry.name}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        </div>
                        {pathPicker.mode === 'files' && (
                            <>
                            <div
                                onMouseDown={startPickerResize}
                                className="w-[5px] shrink-0 cursor-col-resize bg-[#f0f0f0] hover:bg-[#dbeafe] relative group"
                                title={t('softwareRunPicker.dragWidth')}
                            >
                                <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-px bg-[#e0e0e0] group-hover:bg-[#4a90d9]" />
                            </div>
                            <div className="shrink-0 border-l border-[#e0e0e0] bg-[#fafafa] flex flex-col" style={{ width: pickerPanelWidth }}>
                                <div className="px-2 py-1.5 text-[11px] text-[#666] border-b border-[#eee] flex items-center justify-between gap-2">
                                    <span>{t('softwareRunPicker.selectedFiles', { count: (inputMeta[pathPicker.target]?.files || []).length })}</span>
                                    <div className="shrink-0 flex items-center gap-2">
                                        <button
                                            type="button"
                                            onClick={() => setInputMeta((prev) => ({ ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: [] } }))}
                                            className="text-[10px] text-[#b03030] hover:underline"
                                        >{t('softwareRunPicker.clear')}</button>
                                        <button
                                            type="button"
                                            onClick={() => setInputMeta((prev) => {
                                                const next = [...(prev[pathPicker.target]?.files || [])];
                                                next.sort((a, b) => String(a).split('/').pop().localeCompare(String(b).split('/').pop(), 'zh-CN'));
                                                return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: next } };
                                            })}
                                            className="text-[10px] text-[#4a90d9] hover:underline"
                                        >{t('softwareRunPicker.defaultSort')}</button>
                                    </div>
                                </div>
                                <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-1 flex flex-col gap-1">
                                    {(inputMeta[pathPicker.target]?.files || []).map((file, index, files) => {
                                        const isDirectory = file.endsWith('/') || pathPicker.entries.some((entry) => entry.path === file && entry.isDirectory);
                                        return (
                                        <div key={file} className="flex items-center gap-1 px-1 py-0.5 rounded bg-white border border-[#eee]">
                                            {isDirectory
                                                ? <FileTypeIcon file={{ path: file, isDirectory: true }} size={14} />
                                                : <FileIcon className="w-3.5 h-3.5 shrink-0 text-[#aaa]" />}
                                            <span className="flex-1 min-w-0 truncate text-[10px] font-mono text-[#555]" title={file}>{file}</span>
                                            <button
                                                type="button"
                                                disabled={index === 0}
                                                onClick={() => setInputMeta((prev) => {
                                                    const next = [...(prev[pathPicker.target]?.files || [])];
                                                    [next[index - 1], next[index]] = [next[index], next[index - 1]];
                                                    return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: next } };
                                                })}
                                                className="shrink-0 text-[10px] text-[#888] disabled:opacity-30"
                                            >↑</button>
                                            <button
                                                type="button"
                                                disabled={index === files.length - 1}
                                                onClick={() => setInputMeta((prev) => {
                                                    const next = [...(prev[pathPicker.target]?.files || [])];
                                                    [next[index], next[index + 1]] = [next[index + 1], next[index]];
                                                    return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files: next } };
                                                })}
                                                className="shrink-0 text-[10px] text-[#888] disabled:opacity-30"
                                            >↓</button>
                                            <button
                                                type="button"
                                                onClick={() => setInputMeta((prev) => ({
                                                    ...prev,
                                                    [pathPicker.target]: {
                                                        ...(prev[pathPicker.target] || {}),
                                                        files: (prev[pathPicker.target]?.files || []).filter((item) => item !== file),
                                                    },
                                                }))}
                                                className="shrink-0 text-[10px] text-[#b03030]"
                                            >✕</button>
                                        </div>
                                        );
                                    })}
                                    {(inputMeta[pathPicker.target]?.files || []).length === 0 && (
                                        <div className="text-[10px] text-[#aaa] p-1">{t('softwareRunPicker.noSelected')}</div>
                                    )}
                                </div>
                            </div>
                            </>
                        )}
                        </div>

                        <div className="px-3 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center gap-2 flex-shrink-0">
                            <div className="mr-auto flex items-center gap-2">
                                {pathPicker.mode === 'files' && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={selectAllPickerFolders}
                                            className="px-2 py-1.5 text-[12px] rounded border border-[#d0d0d0] bg-white text-[#555] hover:border-[#4a90d9]"
                                            title={t('softwareRunPicker.importAllFoldersTitle')}
                                        >{t('softwareRunPicker.importAllFolders', { count: pickerFolderCount })}</button>
                                        <button
                                            type="button"
                                            onClick={selectAllPickerFiles}
                                            className="px-2 py-1.5 text-[12px] rounded border border-[#d0d0d0] bg-white text-[#555] hover:border-[#4a90d9]"
                                            title={t('softwareRunPicker.importAllFilesTitle')}
                                        >{t('softwareRunPicker.importAllFiles', { count: pickerFileCount })}</button>
                                    </>
                                )}
                            </div>
                            <button type="button" onClick={() => setPathPicker((prev) => ({ ...prev, open: false }))} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunEditor.cancel')}</button>
                            {pathPicker.mode === 'file' && (
                                <button
                                    type="button"
                                    disabled={!pathPicker.selectedPath}
                                    onClick={confirmPickerSelection}
                                    className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-40 disabled:cursor-not-allowed"
                                >{t('softwareRunPicker.done')}</button>
                            )}
                            {pathPicker.mode === 'files' && (
                                <button type="button" onClick={() => setPathPicker((prev) => ({ ...prev, open: false }))} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareRunPicker.done')}</button>
                            )}
                            {pathPicker.mode === 'dir' && (
                                <button type="button" onClick={choosePath} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareRunPicker.chooseCurrentDir')}</button>
                            )}
                        </div>
                    </div>

                    {pickerMenu && (
                        <div
                            className="fixed z-[160] w-[150px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                            style={{ left: Math.min(pickerMenu.x, window.innerWidth - 160), top: Math.min(pickerMenu.y, window.innerHeight - 90) }}
                            onMouseDown={(event) => event.stopPropagation()}
                            onClick={(event) => event.stopPropagation()}
                        >
                            <button
                                type="button"
                                onClick={() => { setPickerNewFolder({ name: '' }); setPickerMenu(null); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                            >{t('softwareRunPicker.newFolder')}</button>
                            {pathPicker.mode === 'files' && pickerMenu.entry?.isDirectory && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const folder = pickerMenu.entry.path;
                                        setInputMeta((prev) => {
                                            const current = prev[pathPicker.target]?.files || [];
                                            const files = current.includes(folder) ? current : [...current, folder];
                                            return { ...prev, [pathPicker.target]: { ...(prev[pathPicker.target] || {}), files } };
                                        });
                                        setPickerMenu(null);
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                                >{t('softwareRunPicker.importRight')}</button>
                            )}
                            {pickerMenu.entry && (
                                <>
                                    <div className="h-px bg-[#eee]" />
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setPickerDelete(pickerMenu.entry);
                                            setPickerMenu(null);
                                        }}
                                        className="w-full text-left px-3 py-1.5 text-[12px] text-[#b03030] hover:bg-[#fdecec]"
                                    >{t('softwareRunPicker.deleteAction')}{pickerMenu.entry.isDirectory ? t('softwareRunPicker.folder') : t('softwareRunPicker.file')}</button>
                                </>
                            )}
                        </div>
                    )}

                    {pickerNewFolder && (
                        <div className="fixed inset-0 z-[170] bg-black/20 flex items-center justify-center" onMouseDown={(event) => { event.stopPropagation(); setPickerNewFolder(null); }}>
                            <div className="w-[320px] bg-white rounded-lg shadow-2xl p-3" onMouseDown={(event) => event.stopPropagation()}>
                                <div className="text-[12px] font-semibold text-[#555]">{t('softwareRunPicker.newFolder')}</div>
                                <input
                                    autoFocus
                                    value={pickerNewFolder.name}
                                    onChange={(event) => setPickerNewFolder({ name: event.target.value })}
                                    onKeyDown={(event) => { if (event.key === 'Enter') createPickerFolder(); }}
                                    placeholder={t('softwareRunPicker.folderName')}
                                    className="mt-2 w-full px-2 py-1.5 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                                <div className="mt-3 flex justify-end gap-2">
                                    <button type="button" onClick={() => setPickerNewFolder(null)} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunEditor.cancel')}</button>
                                    <button type="button" onClick={createPickerFolder} disabled={!pickerNewFolder.name.trim()} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white disabled:opacity-50">{t('softwareRunPicker.create')}</button>
                                </div>
                            </div>
                        </div>
                    )}

                    {pickerDelete && (
                        <div className="fixed inset-0 z-[170] bg-black/20 flex items-center justify-center" onMouseDown={(event) => { event.stopPropagation(); setPickerDelete(null); }}>
                            <div className="w-[360px] bg-white rounded-lg shadow-2xl p-3" onMouseDown={(event) => event.stopPropagation()}>
                                <div className="text-[12px] font-semibold text-[#b03030]">
                                    {t('softwareRunPicker.deleteAction')}{pickerDelete.isDirectory ? t('softwareRunPicker.folder') : t('softwareRunPicker.file')}
                                </div>
                                <div className="mt-2 text-[11px] text-[#555] break-all">
                                    {pickerDelete.path}
                                </div>
                                <div className="mt-2 text-[11px] text-[#999]">
                                    {t('softwareRunPicker.irreversible')}
                                </div>
                                <div className="mt-3 flex justify-end gap-2">
                                    <button type="button" onClick={() => setPickerDelete(null)} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunEditor.cancel')}</button>
                                    <button type="button" onClick={deletePickerEntry} className="px-3 py-1.5 text-[12px] rounded bg-[#c0392b] text-white">{t('softwareRunPicker.deleteAction')}</button>
                                </div>
                            </div>
                        </div>
                    )}

                </div>
            )}
        </div>
    );
}