import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ConfirmDialog from '../../SoftwareBase/shared/ConfirmDialog';
import { FolderIcon } from '../../../icons/FileTypes';
import { NewFileIcon } from '../../../icons/ContextMenu';

function ExternalFileManagerIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 1024 1024" className={className} fill="currentColor" aria-hidden="true">
            <path d="M1024 0v417.185185l-151.703704-151.703704-417.185185 417.185186-113.777778-113.777778L758.518519 151.703704l-151.703704-151.703704h417.185185z m-113.777778 455.111111l113.777778 113.777778v379.259259a75.851852 75.851852 0 0 1-75.851852 75.851852H75.851852a75.851852 75.851852 0 0 1-75.851852-75.851852V75.851852a75.851852 75.851852 0 0 1 75.851852-75.851852h379.259259l113.777778 113.777778H113.777778v796.444444h796.444444V455.111111z" />
        </svg>
    );
}

const STATUS_LABEL = {
    queued: '排队',
    preparing: '准备中',
    running: '运行中',
    pausing: '暂停中',
    paused: '已暂停',
    resuming: '恢复中',
    canceling: '取消中',
    canceled: '已取消',
    completed: '已完成',
    failed: '失败',
    unknown: '连接中断',
    starting: '启动中',
    pending: '待执行',
    skipped: '跳过',
};

const STATUS_CLASS = {
    running: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]',
    starting: 'bg-[#e8f3ff] text-[#2f6fd0] border-[#cfe3fb]',
    completed: 'bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]',
    failed: 'bg-[#fdecec] text-[#b03030] border-[#f0c8c8]',
    canceled: 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]',
    paused: 'bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]',
    pending: 'bg-[#f5f5f5] text-[#888] border-[#e5e5e5]',
    skipped: 'bg-[#f7f7f7] text-[#999] border-[#e8e8e8]',
};

const TASK_AUX_FILES = [
    { name: 'cmd.sh', label: '命令', description: '任务实际执行脚本', group: 'shell' },
    { name: 'stdout.log', label: 'stdout', description: '标准输出日志', group: 'shell' },
    { name: 'stderr.log', label: 'stderr', description: '标准错误输出', group: 'shell' },
    { name: 'placeholders.json', label: '占位符', description: '任务占位符最终值', group: 'flow' },
    { name: 'status.json', label: '状态', description: '任务状态和退出码', group: 'flow' },
    { name: 'outputs.json', label: '输出映射', description: '分支、汇合、参数解析器的输出映射；普通命令不生成', group: 'flow' },
];

function Badge({ status }) {
    return (
        <span className={`inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap ${STATUS_CLASS[status] || STATUS_CLASS.pending}`}>
            {STATUS_LABEL[status] || status}
        </span>
    );
}

function formatStageTime(value) {
    const number = Number(value);
    if (!number) return '-';
    const timestamp = number < 1e12 ? number * 1000 : number;
    const date = new Date(timestamp);
    if (Number.isNaN(date.getTime())) return '-';
    return date.toLocaleString('zh-CN', { hour12: false });
}

function formatStageDuration(startedAt, finishedAt) {
    const start = Number(startedAt);
    const end = Number(finishedAt);
    if (!start || !end || end < start) return '-';
    const totalSeconds = Math.max(0, Math.round((end - start) / 1000));
    if (totalSeconds < 60) return `${totalSeconds} 秒`;
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    if (minutes < 60) return `${minutes} 分 ${seconds} 秒`;
    const hours = Math.floor(minutes / 60);
    return `${hours} 小时 ${minutes % 60} 分 ${seconds} 秒`;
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
    const [detail, setDetail] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState('');
    const [expanded, setExpanded] = useState('');
    const [selectedSampleId, setSelectedSampleId] = useState('');
    const [selectedTaskId, setSelectedTaskId] = useState('');
    const [contentMode, setContentMode] = useState('logs');
    const [filePreview, setFilePreview] = useState(null);
    const [selectedFilePath, setSelectedFilePath] = useState('');
    const [auxTab, setAuxTab] = useState('shell');
    const [logTask, setLogTask] = useState(null);
    const [logs, setLogs] = useState({ stdout: '', stderr: '' });
    const [logTab, setLogTab] = useState('stdout');
    const [logLoading, setLogLoading] = useState(false);
    const [eventsOpen, setEventsOpen] = useState(false);
    const [sampleMenu, setSampleMenu] = useState(null);
    const sampleMenuRef = useRef(null);
    const [taskMenu, setTaskMenu] = useState(null);
    const taskMenuRef = useRef(null);
    const [contentMenu, setContentMenu] = useState(null);
    const contentMenuRef = useRef(null);
    const previewRef = useRef(null);
    const [confirmTerminate, setConfirmTerminate] = useState(false);
    const [confirmTerminateSample, setConfirmTerminateSample] = useState(null);
    const [confirmRerunSample, setConfirmRerunSample] = useState(null);
    const [confirmRerunTask, setConfirmRerunTask] = useState(null);
    const [starting, setStarting] = useState(false);
    const [dirBrowse, setDirBrowse] = useState(null);
    const missingDirRef = useRef(new Map());
    const [win, setWin] = useState(() => {
        const width = typeof window === 'undefined' ? 1000 : Math.min(1000, window.innerWidth - 40);
        const height = typeof window === 'undefined' ? 650 : Math.min(650, window.innerHeight - 60);
        return {
            x: typeof window === 'undefined' ? 40 : Math.max(8, Math.round((window.innerWidth - width) / 2)),
            y: typeof window === 'undefined' ? 30 : Math.max(8, Math.round((window.innerHeight - height) / 2)),
            w: width,
            h: height,
            maximized: false,
        };
    });
    const [restoreWin, setRestoreWin] = useState(null);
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
        if (event.button !== 0 || event.target.closest('button')) return;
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
            pendingRestore: win.maximized,
            moved: false,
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
            const nextX = Math.max(boundsLeft, Math.min(boundsRight - 120, drag.base.x + dx));
            const nextY = Math.max(boundsTop, Math.min(boundsBottom - 40, drag.base.y + dy));
            setWin((previous) => ({ ...previous, x: nextX, y: nextY, maximized: false }));
        };
        const onUp = () => {
            dragRef.current = null;
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const load = useCallback(async () => {
        if (!runId) return;
        try {
            await window.electronAPI.runRefresh(runId);
            const res = await window.electronAPI.runGet(runId);
            if (!res?.success) throw new Error(res?.error || '读取运行状态失败');
            setDetail(res.detail);
            setError('');
            if (res.detail?.session?.status === 'running') {
                window.dispatchEvent(new CustomEvent('bioslurm-run-stage-active'));
            }
        } catch (e) {
            setError(e.message || '读取运行状态失败');
        }
    }, [runId]);

    useEffect(() => {
        let disposed = false;
        const tick = async () => {
            if (disposed) return;
            await load();
        };
        queueMicrotask(() => { void tick(); });
        const timer = setInterval(() => { void tick(); }, 2000);
        const onStageRefresh = () => { void load(); };
        window.addEventListener('bioslurm-run-stage-refresh', onStageRefresh);
        return () => {
            disposed = true;
            clearInterval(timer);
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
            if (!res?.success) throw new Error(res?.error || '读取日志失败');
            const nextLogs = res.logs || { stdout: '', stderr: '' };
            setLogs(nextLogs);
            if (!String(nextLogs.stdout || '').trim() && String(nextLogs.stderr || '').trim()) {
                setLogTab('stderr');
            }
        } catch (e) {
            setLogs({ stdout: '', stderr: `读取日志失败: ${e.message}` });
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
    const isCompleted = session?.status === 'completed';
    const current = useMemo(() => {
        const task = tasks.find((item) => item.status === 'running');
        if (task) return { label: task.logical_path || task.node_id, sample: samples.find((item) => item.id === task.sample_id) };
        const sample = samples.find((item) => ['running', 'starting'].includes(item.status));
        return sample ? { label: sample.sample_key, sample } : null;
    }, [tasks, samples]);
    const statusSummary = useMemo(() => parseStatusSummary(filePreview), [filePreview]);

    const control = async (action) => {
        setBusy(action);
        try {
            const targetId = detail?.session?.id || runId;
            const res = await window.electronAPI[action](targetId);
            if (!res?.success) throw new Error(res?.error || '操作失败');
            await load();
        } catch (e) {
            setError(e.message || '操作失败');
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
            if (!res?.success) throw new Error(res?.error || '终止样本失败');
            await load();
        } catch (e) {
            setError(e.message || '终止样本失败');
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
            if (!res?.success) throw new Error(res?.error || '重试样本失败');
            await load();
        } catch (e) {
            setError(e.message || '重试样本失败');
        } finally {
            setBusy('');
        }
    };

    const rerunSampleAction = async (sample) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key) return;
        setBusy('rerun-sample');
        setError('');
        try {
            const res = await window.electronAPI.runRerunSample(targetId, sample.sample_key);
            if (!res?.success) throw new Error(res?.error || '重新运行样本失败');
            await load();
        } catch (e) {
            setError(e.message || '重新运行样本失败');
        } finally {
            setBusy('');
        }
    };

    const rerunTaskAction = async (sample, task) => {
        const targetId = detail?.session?.id || runId;
        if (!targetId || !sample?.sample_key || !task?.task_key) return;
        setBusy('rerun-task');
        setError('');
        try {
            const res = await window.electronAPI.runRerunTask(targetId, sample.sample_key, task.task_key);
            if (!res?.success) throw new Error(res?.error || '重新运行步骤失败');
            await load();
        } catch (e) {
            setError(e.message || '重新运行步骤失败');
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
            if (!window.electronAPI?.sshListFiles) throw new Error('当前版本没有目录浏览接口');
            const res = await window.electronAPI.sshListFiles(remotePath);
            if (!res?.success) throw new Error(res?.message || res?.error || '读取目录失败');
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
            const message = missing ? '目录尚未创建' : (e.message || '读取目录失败');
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
    const selectedFileTask = selectedTask ? resolveTaskFileTask(selectedTask) : null;
    const taskDirReady = !!selectedFileTask
        && ['running', 'starting', 'completed', 'failed', 'canceled'].includes(selectedFileTask.status);
    const sampleStarted = !!selectedSample && !['pending', 'queued'].includes(selectedSample.status);
    const isReferenceTask = selectedTask?.kind === 'reference';
    const stepDirBase = isReferenceTask
        ? (taskDirReady ? pathUnderRoot(selectedFileTask.workdir) : '')
        : (selectedFileTask
            ? (taskDirReady ? pathUnderRoot(selectedFileTask.workdir) : '')
            : (sampleStarted && selectedSample?.workdir ? pathUnderRoot(selectedSample.workdir) : ''));
    const stepDirNotice = selectedTask && !stepDirBase
        ? (selectedTask.status === 'skipped'
            ? '该步骤已跳过，没有执行文件'
            : (selectedTask.kind === 'reference'
                ? `引用 ${selectedTask.referenceSampleKey || 'sample_1'}，对应步骤尚未生成文件`
                : (selectedSample?.status === 'pending' ? '样本尚未开始，暂无文件' : '该步骤尚未开始，暂无文件')))
        : '';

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
        return !TASK_AUX_FILES.some((aux) => aux.name === file.name);
    });

    const renderAuxFileButton = (aux) => {
        const auxPath = `${stepDirBase}/${aux.name}`;
        const auxFile = (dirBrowse?.files || []).find((file) => file.name === aux.name);
        const exists = isStepRoot ? !!auxFile : true;
        const isEmpty = isStepRoot && !!auxFile && !auxFile.isDirectory && Number(auxFile.size) === 0;
        const disabled = !exists || isEmpty;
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
                title={`${auxPath}${isEmpty ? '\n空文件' : ''}\n${aux.description}`}
            >
                <span className="min-w-0 flex items-center justify-center gap-1">
                    <span className="truncate">{aux.label}</span>
                </span>
            </button>
        );
    };

    const openTaskFiles = (task) => {
        if (!task || !remoteRoot) return;
        const target = resolveTaskFileTask(task);
        const ready = target && ['running', 'starting', 'completed', 'failed', 'canceled'].includes(target.status);
        if (!ready) {
            const notice = task.status === 'skipped'
                ? '该步骤已跳过，没有执行文件'
                : (task.kind === 'reference'
                    ? `引用 ${task.referenceSampleKey || 'sample_1'}，对应步骤尚未生成文件`
                    : '该步骤尚未开始，暂无文件');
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
            const res = await window.electronAPI.sshExec(`head -c 262144 -- ${shellQuoteValue(filePath)} 2>/dev/null`);
            setFilePreview({
                path: filePath,
                name: file?.name || filePath.split('/').pop() || '',
                content: String(res?.stdout || ''),
                loading: false,
                error: res?.success === false ? (res?.error || '读取文件失败') : '',
            });
        } catch (e) {
            setFilePreview({
                path: filePath,
                name: file?.name || filePath.split('/').pop() || '',
                content: '',
                loading: false,
                error: e.message || '读取文件失败',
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
        if (job.status === 'queued') return '等待提交';
        if (job.status === 'submitted') return 'Slurm 排队';
        if (job.status === 'running') return 'Slurm 运行';
        if (job.status === 'completed') return 'Slurm 完成';
        if (job.status === 'failed') return 'Slurm 失败';
        if (job.status === 'canceled') return 'Slurm 已取消';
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
                        <span className="text-[13px] font-semibold text-[#555] shrink-0">执行进度</span>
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
                            title="编辑作业定义"
                        >编辑作业</button>
                        <button
                            type="button"
                            disabled={!session?.source_run_id || !onClean || canTerminate}
                            onClick={() => onClean?.(session?.source_run_id, session?.id)}
                            className="h-6 px-2 text-[11px] rounded border border-[#e3c98f] bg-[#fff9ee] text-[#8a5a12] hover:bg-[#fff1d6] disabled:opacity-40 disabled:cursor-not-allowed"
                            title={canTerminate ? '当前仍有运行中的任务，全部结束或终止后才能清空' : '停止当前运行并清空远端任务文件夹，不会自动启动'}
                        >清空任务文件夹</button>
                        <button type="button" onClick={toggleMaximize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666]" title={win.maximized ? '还原' : '最大化'}>
                            {win.maximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                            )}
                        </button>
                        <button type="button" onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666]" title="关闭">
                            <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" /><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" /></svg>
                        </button>
                    </div>
                </div>

                <div className="flex-1 min-h-0 flex flex-col">
                    {error && <div className="mx-2 mt-2 rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}

                    <div className="flex-1 min-h-0 flex">
                        {/* 样本列表 */}
                        <aside className="w-[165px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-[#fcfcfc]">
                            <div className="p-1.5 border-b border-[#eee] flex items-center gap-1 flex-shrink-0">
                                <button
                                    type="button"
                                    disabled={!!busy || !session?.source_run_id || startBlocked || isCompleted}
                                    title={isCompleted ? '本次运行已完成；如需重新运行请先点“清空任务文件夹”' : '开始执行：失败/取消时继续未完成任务；需要全量重跑请先点“清空任务文件夹”'}
                                    onClick={async () => {
                                        if (startBlocked) return;
                                        setStarting(true);
                                        try {
                                            await onStartRun?.(session?.source_run_id);
                                        } finally {
                                            setStarting(false);
                                        }
                                    }}
                                    className="flex-1 h-[24px] text-[11px] rounded border border-[#8fc5a8] bg-[#eef9f2] text-[#2f7d4a] hover:bg-[#e2f4e9] disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                    {isCompleted
                                        ? '已完成'
                                        : startBlocked
                                            ? ((starting || session?.status === 'preparing')
                                                ? '准备中...'
                                                : (['pausing', 'paused', 'canceling'].includes(session?.status) ? '处理中...' : '执行中...'))
                                            : '开始执行'}
                                </button>
                                <button
                                    type="button"
                                    disabled={!!busy || !canTerminate}
                                    onClick={() => setConfirmTerminate(true)}
                                    className="flex-1 h-[24px] text-[11px] rounded border border-[#e0b0b0] bg-white text-[#b03030] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed"
                                >全部终止</button>
                            </div>
                            <div className="px-2 py-1 border-b border-[#eee] flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] flex-shrink-0">
                                <span className="text-[#2f7d4a]">完成 {completed}</span>
                                <span className="text-[#2f6fd0]">运行中 {running}</span>
                                <span className="text-[#b03030]">失败 {failed}</span>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {samples.map((sample) => {
                                    const sampleTasks = tasks.filter((task) => task.sample_id === sample.id);
                                    const done = sampleTasks.filter((task) => task.status === 'completed' && task.kind !== 'reference').length;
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
                                                    <span className="inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap bg-[#fff4e5] text-[#a66a12] border-[#f1d7ab]">终止中</span>
                                                ) : <Badge status={sample.status} />}
                                            </div>
                                            <div className="mt-0.5 flex items-center justify-between text-[10px] text-[#999]">
                                                <span>{done}/{sampleTasks.length}</span>
                                                <span className="truncate">{cancelling ? '终止中' : (sample.status === 'completed' ? '完成' : sample.status === 'running' ? '运行中' : '')}</span>
                                            </div>
                                        </button>
                                    );
                                })}
                                {samples.length === 0 && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">暂无样本</div>}
                            </div>
                        </aside>

                        {/* 当前样本节点进度 */}
                        <aside className="w-[285px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-white">
                            <div className="h-8 px-2 flex items-center justify-between border-b border-[#eee] flex-shrink-0 text-[11px] text-[#888] select-none">
                                <span className="truncate">节点进度</span>
                                <span className="font-mono">{selectedSampleTasks.length}</span>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {selectedSampleTasks.map((task) => {
                                    const active = task.id === selectedTaskId;
                                    const isReference = task.kind === 'reference';
                                    const branchNo = Number(task.branch_no) || 0;
                                    const branchValue = String(task.branch_value || '')
                                        .replace(/\\/g, '/')
                                        .split('/')
                                        .filter(Boolean)
                                        .pop() || '';
                                    const isMergeRow = String(task.logical_path || '').includes('汇合');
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
                                            className={`w-full px-2 py-1.5 text-left border-b border-[#f4f4f4] transition-colors ${active ? 'bg-[#eef5ff]' : 'hover:bg-[#f8fbff]'}`}
                                            title={task.logical_path || task.node_id}
                                        >
                                            <div className="flex items-start gap-1.5">
                                                <span className="min-w-0 flex-1 text-[12px] text-[#333] leading-5 break-words">{task.logical_path || task.node_id}</span>
                                                {isReference ? (
                                                    <span className="inline-flex px-1.5 py-[1px] rounded border text-[11px] whitespace-nowrap bg-[#f4f8ff] text-[#4a90d9] border-[#cfe3fb]">
                                                        引用 {task.referenceSampleKey || 'sample_1'}
                                                    </span>
                                                ) : <Badge status={task.status} />}
                                            </div>
                                            {!isReference && branchNo > 0 && (
                                                <div className="mt-0.5 flex items-center gap-1 text-[11px]" title={task.branch_value || ''}>
                                                    <span className="text-[#4a90d9]">已选路线 {branchNo}</span>
                                                    {branchValue && <span className="truncate text-[#999]">· {branchValue}</span>}
                                                </div>
                                            )}
                                            {branchNo === 0 && isMergeRow && selectedSplitTask && (
                                                <div className="mt-0.5 flex items-center gap-1 text-[11px]" title={selectedSplitTask.branch_value || ''}>
                                                    <span className="text-[#4a90d9]">汇入路线 {selectedSplitTask.branch_no}</span>
                                                    {selectedSplitTask.branch_value && (
                                                        <span className="truncate text-[#999]">
                                                            · {String(selectedSplitTask.branch_value).replace(/\\/g, '/').split('/').filter(Boolean).pop()}
                                                        </span>
                                                    )}
                                                </div>
                                            )}
                                        </button>
                                    );
                                })}
                                {!selectedSample && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">选择样本</div>}
                                {selectedSample && selectedSampleTasks.length === 0 && <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">暂无节点</div>}
                            </div>
                        </aside>

                        {/* 文件目录 */}
                        <aside className="w-[235px] shrink-0 border-r border-[#e5e5e5] flex flex-col min-h-0 bg-[#fcfcfc]">
                            <div className="h-7 px-1.5 flex items-center gap-1 flex-shrink-0">
                                <button
                                    type="button"
                                    onClick={() => setAuxTab('shell')}
                                    className={`relative h-4 px-1 text-[11px] transition-colors ${auxTab === 'shell' ? 'text-[#4a90d9]' : 'text-[#888] hover:text-[#555]'}`}
                                >
                                    shell
                                    {auxTab === 'shell' && <span className="absolute left-0 right-0 -bottom-[2px] h-[2px] rounded-full bg-[#4a90d9]" />}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setAuxTab('flow')}
                                    className={`relative h-4 px-1 text-[11px] transition-colors ${auxTab === 'flow' ? 'text-[#4a90d9]' : 'text-[#888] hover:text-[#555]'}`}
                                >
                                    流程标记
                                    {auxTab === 'flow' && <span className="absolute left-0 right-0 -bottom-[2px] h-[2px] rounded-full bg-[#4a90d9]" />}
                                </button>
                                <span className="flex-1" />
                                <button
                                    type="button"
                                    onClick={() => dirBrowse?.path && loadDirectory(dirBrowse.path)}
                                    className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e5e5e5]"
                                    title="刷新"
                                >
                                    <svg viewBox="0 0 1026 1024" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                                        <path d="M103.78571416 338.42857168a392.78571416 392.78571416 0 0 0 185.78571416 529.07142832L242 962 512 897.71428584 390.5 666.28571416l-49.5 98.35714336a299.57142832 299.57142832 0 0 1-143.35714248-177.42857168A270.64285752 270.64285752 0 0 1 216.28571416 383.42857168a321.42857168 321.42857168 0 0 1 251.35714336-167.78571416L411.71428584 109.57142832A443.57142832 443.57142832 0 0 0 103.14285752 338.42857168z m578.57142832-82.92857168a298.28571416 298.28571416 0 0 1 146.5714292 178.07142832 270.64285752 270.64285752 0 0 1-18.64285752 201.21428584 321.42857168 321.42857168 0 0 1-257.14285664 171l55.9285708 106.71428584a444.21428584 444.21428584 0 0 0 314.35714336-230.14285752 379.92857168 379.92857168 0 0 0 25.71428584-278.35714248 418.5 418.5 0 0 0-217.28571504-252l45.64285752-90L505.57142832 126.28571416l122.78571416 232.71428584 51.42857168-104.14285752z" />
                                    </svg>
                                </button>
                                <button
                                    type="button"
                                    onClick={openInFileManager}
                                    className="w-6 h-6 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#e5e5e5]"
                                    title="在文件管理器中打开当前目录"
                                >
                                    <ExternalFileManagerIcon className="w-3 h-3" />
                                </button>
                            </div>
                            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
                                {!!stepDirBase && (
                                    <div className="p-1 border-b border-[#eee] grid grid-cols-3 gap-1">
                                        {TASK_AUX_FILES.filter((aux) => aux.group === auxTab).map(renderAuxFileButton)}
                                    </div>
                                )}
                                <div className="px-2 pt-1 pb-0 flex items-center gap-1 text-[10px] text-[#aaa] select-none">
                                    <span>文件</span>
                                    {isInSubdir && (
                                        <button
                                            type="button"
                                            onClick={() => loadDirectory(parentRemotePath(dirBrowse.path))}
                                            className="w-5 h-5 flex items-center justify-center rounded text-[#4a90d9] hover:bg-[#eef5ff]"
                                            title="返回上一级"
                                        >
                                            <svg viewBox="0 0 20 20" className="w-4 h-4" fill="currentColor" aria-hidden="true">
                                                <path d="M10.6 4.2 4.8 10l5.8 5.8v-4.1h7.2V8.3h-7.2V4.2z" />
                                            </svg>
                                        </button>
                                    )}
                                </div>
                                {dirBrowse?.loading && <div className="px-2 py-2 text-[11px] text-[#999]">加载中...</div>}
                                {!dirBrowse?.loading && dirBrowse?.error && <div className="px-2 py-2 text-[11px] text-[#b03030]">{dirBrowse.error}</div>}
                                {!dirBrowse?.loading && !dirBrowse?.error && dirBrowse?.notice && (
                                    <div className="px-2 py-4 text-center text-[11px] leading-5 text-[#999]">{dirBrowse.notice}</div>
                                )}
                                {!dirBrowse?.loading && !dirBrowse?.error && !dirBrowse?.notice && stepDirNotice && (
                                    <div className="px-2 py-4 text-center text-[11px] leading-5 text-[#999]">{stepDirNotice}</div>
                                )}
                                {!dirBrowse?.loading && !dirBrowse?.error && !dirBrowse?.notice && !stepDirNotice && visibleDirFiles.length === 0 && (
                                    <div className="px-2 py-4 text-center text-[11px] text-[#aaa]">空目录</div>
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
                                            title={filePath}
                                        >
                                            <span className="w-4 flex items-center justify-center flex-shrink-0">
                                                {file.isDirectory
                                                    ? <FolderIcon className="w-4 h-4" />
                                                    : <NewFileIcon className="w-3.5 h-3.5" />}
                                            </span>
                                            <span className={`min-w-0 flex-1 truncate ${selectedFilePath === filePath ? 'text-[#2f6fd0] font-medium' : 'text-[#555]'}`}>{file.name}</span>
                                            <span className="text-[10px] text-[#aaa] shrink-0">{file.isDirectory ? '' : formatFileSize(file.size)}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </aside>

                        {/* 内容区域 */}
                        <section className="flex-1 min-w-0 min-h-0 flex flex-col bg-white">
                            <div className="h-8 px-2 flex items-center gap-1.5 border-b border-[#eee] flex-shrink-0 bg-[#fafafa]">
                                <span
                                    className="min-w-0 flex-1 truncate text-[11px] text-[#555]"
                                    title={filePreview?.path || filePreview?.name || ''}
                                >
                                    {filePreview?.name || '内容区域'}
                                </span>
                                {filePreview && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setFilePreview(null);
                                            setSelectedFilePath('');
                                        }}
                                        className="w-5 h-5 flex items-center justify-center rounded text-[#888] hover:bg-[#e5e5e5] hover:text-[#333]"
                                        title="关闭内容"
                                    >✕</button>
                                )}
                            </div>
                            {filePreview ? (
                                <div
                                    ref={previewRef}
                                    className="flex-1 min-h-0 overflow-auto thin-scrollbar bg-white"
                                    onContextMenu={(event) => {
                                        event.preventDefault();
                                        setContentMenu({
                                            x: Math.min(event.clientX, window.innerWidth - 130),
                                            y: Math.min(event.clientY, window.innerHeight - 90),
                                        });
                                    }}
                                >
                                    <pre className="m-0 p-2 text-[#333] text-[12px] leading-5 whitespace-pre-wrap">
                                        {filePreview.loading
                                            ? '读取文件...'
                                            : (filePreview.error
                                                ? <span className="text-[#b03030]">{filePreview.error}</span>
                                                : (filePreview.content
                                                    ? filePreview.content
                                                    : <span className="text-[#aaaaaa]">空文件</span>))}
                                    </pre>
                                    {statusSummary && !filePreview.loading && !filePreview.error && (
                                        <div className="px-2 pb-3">
                                            <div className="mb-1 mt-1 text-[11px] font-medium text-[#666]">状态摘要</div>
                                            <table className="border-collapse text-[11px] leading-5 text-[#333]">
                                                <tbody>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">状态</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{STATUS_LABEL[statusSummary.status] || statusSummary.status || '-'}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">开始时间</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageTime(statusSummary.startedAt)}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">完成时间</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageTime(statusSummary.finishedAt)}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">耗时</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{formatStageDuration(statusSummary.startedAt, statusSummary.finishedAt)}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">退出码</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{statusSummary.exitCode ?? '-'}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">尝试次数</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{statusSummary.attempt ?? '-'}</td>
                                                    </tr>
                                                    <tr>
                                                        <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap">PID</th>
                                                        <td className="border border-[#e5e5e5] px-2 py-0.5 whitespace-nowrap">{statusSummary.pid ?? '-'}</td>
                                                    </tr>
                                                    {statusSummary.error && (
                                                        <tr>
                                                            <th className="border border-[#e5e5e5] bg-[#fafafa] px-2 py-0.5 text-left font-normal text-[#888] whitespace-nowrap align-top">错误</th>
                                                            <td className="border border-[#e5e5e5] px-2 py-0.5 text-[#b03030] whitespace-pre-wrap break-all">{statusSummary.error}</td>
                                                        </tr>
                                                    )}
                                                </tbody>
                                            </table>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className="flex-1 min-h-0 flex items-center justify-center text-[12px] text-[#aaa]">
                                    点击文件查看内容
                                </div>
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
                        >全选</button>
                        <button
                            type="button"
                            onClick={() => { void copyPreview(false); setContentMenu(null); }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >复制</button>
                        <button
                            type="button"
                            onClick={() => { void copyPreview(true); setContentMenu(null); }}
                            className="w-full text-left px-3 py-1 text-[12px] text-[#333] hover:bg-[#eef5ff]"
                        >复制全部</button>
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
                                >重新运行该样本</button>
                            )}
                            {['failed', 'canceled'].includes(sample.status) && (
                                <button
                                    type="button"
                                    disabled={!!busy}
                                    onClick={() => { setSampleMenu(null); retrySample(sample.sample_key); }}
                                    className="w-full text-left px-3 py-1.5 text-[12px] text-[#2f6fd0] hover:bg-[#eef5ff] disabled:opacity-40 disabled:cursor-not-allowed"
                                >重试该样本</button>
                            )}
                            <button
                                type="button"
                                disabled={!!busy || ['completed', 'canceled', 'failed'].includes(sample.status)}
                                onClick={() => { setSampleMenu(null); setConfirmTerminateSample(sample); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#c0392b] hover:bg-[#fdf0ee] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                            >终止该样本</button>
                        </div>
                    );
                })()}

                {taskMenu && (
                    <div
                        ref={taskMenuRef}
                        className="fixed z-[230] w-[160px] bg-white border border-[#d0d0d0] rounded shadow-2xl py-0"
                        style={{ left: Math.min(taskMenu.x, window.innerWidth - 170), top: Math.min(taskMenu.y, window.innerHeight - 50) }}
                        onMouseDown={(event) => event.stopPropagation()}
                    >
                        {taskMenu.task?.status === 'completed'
                            && taskMenu.task?.kind !== 'reference'
                            && ['completed', 'running', 'starting'].includes(taskMenu.sample?.status) && (
                            <button
                                type="button"
                                disabled={!!busy}
                                onClick={() => { setTaskMenu(null); setConfirmRerunTask(taskMenu); }}
                                className="w-full text-left px-3 py-1.5 text-[12px] text-[#a66a12] hover:bg-[#fff7e8] disabled:opacity-40 disabled:cursor-not-allowed"
                            >重新运行该步骤</button>
                        )}
                        {!(taskMenu.task?.status === 'completed'
                            && taskMenu.task?.kind !== 'reference'
                            && ['completed', 'running', 'starting'].includes(taskMenu.sample?.status)) && (
                            <div className="px-3 py-1.5 text-[11px] text-[#aaa]">
                                {taskMenu.task?.kind === 'reference' ? '引用步骤无需重跑' : '该步骤暂不能重跑'}
                            </div>
                        )}
                    </div>
                )}

                {confirmRerunSample && (
                    <ConfirmDialog
                        title="重新运行样本"
                        message={`将删除样本 ${confirmRerunSample.sample_key} 的全部生成文件，并重新运行该样本的所有步骤。确定继续吗？`}
                        confirmText="重新运行"
                        danger
                        onCancel={() => setConfirmRerunSample(null)}
                        onConfirm={() => {
                            const sample = confirmRerunSample;
                            setConfirmRerunSample(null);
                            void rerunSampleAction(sample);
                        }}
                    />
                )}

                {confirmRerunTask && (
                    <ConfirmDialog
                        title="重新运行步骤"
                        message={`将删除步骤「${confirmRerunTask.task?.logical_path || confirmRerunTask.task?.node_id || ''}」以及依赖它的后续步骤生成的文件，并重新运行。确定继续吗？`}
                        confirmText="重新运行"
                        danger
                        onCancel={() => setConfirmRerunTask(null)}
                        onConfirm={() => {
                            const target = confirmRerunTask;
                            setConfirmRerunTask(null);
                            void rerunTaskAction(target.sample, target.task);
                        }}
                    />
                )}

                {confirmTerminateSample && (
                    <ConfirmDialog
                        title="终止样本"
                        message={`确定终止样本 ${confirmTerminateSample.sample_key} 吗？该样本正在执行的任务也会被终止。`}
                        confirmText="终止"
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
                        title="终止运行"
                        message="确定终止整次运行吗？正在执行的样本任务也会被终止。"
                        confirmText="终止"
                        danger
                        onCancel={() => setConfirmTerminate(false)}
                        onConfirm={() => {
                            setConfirmTerminate(false);
                            control('runCancel');
                        }}
                    />
                )}

            </div>
        </div>
    );
}
