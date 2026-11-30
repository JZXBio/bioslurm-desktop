import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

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

function Badge({ status }) {
    return (
        <span className={`inline-flex px-1.5 py-[1px] rounded border text-[10px] whitespace-nowrap ${STATUS_CLASS[status] || STATUS_CLASS.pending}`}>
            {STATUS_LABEL[status] || status}
        </span>
    );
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

export default function RunProgressModal({ runId, onClose }) {
    const [detail, setDetail] = useState(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState('');
    const [expanded, setExpanded] = useState('');
    const [logTask, setLogTask] = useState(null);
    const [logs, setLogs] = useState({ stdout: '', stderr: '' });
    const [logTab, setLogTab] = useState('stdout');
    const [logLoading, setLogLoading] = useState(false);
    const [eventsOpen, setEventsOpen] = useState(false);
    const [dirBrowse, setDirBrowse] = useState(null);
    const [win, setWin] = useState(() => {
        const width = typeof window === 'undefined' ? 760 : Math.min(760, window.innerWidth - 40);
        const height = typeof window === 'undefined' ? 560 : Math.min(560, window.innerHeight - 60);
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
        const wasMaximized = win.maximized;
        const base = wasMaximized && restoreWin
            ? { ...restoreWin, maximized: false }
            : { ...win, maximized: false };
        dragRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            base,
            wasMaximized,
            moved: false,
        };
        const onMove = (moveEvent) => {
            const drag = dragRef.current;
            if (!drag) return;
            const dx = moveEvent.clientX - drag.startX;
            const dy = moveEvent.clientY - drag.startY;
            if (!drag.moved && Math.abs(dx) < 3 && Math.abs(dy) < 3) return;
            drag.moved = true;
            if (drag.wasMaximized) {
                setWin({ ...drag.base, maximized: false });
                drag.wasMaximized = false;
                drag.startX = moveEvent.clientX;
                drag.startY = moveEvent.clientY;
                return;
            }
            const nextX = Math.max(0, Math.min(window.innerWidth - 120, drag.base.x + dx));
            const nextY = Math.max(0, Math.min(window.innerHeight - 40, drag.base.y + dy));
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
        return () => {
            disposed = true;
            clearInterval(timer);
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
    const current = useMemo(() => {
        const task = tasks.find((item) => item.status === 'running');
        if (task) return { label: task.logical_path || task.node_id, sample: samples.find((item) => item.id === task.sample_id) };
        const sample = samples.find((item) => ['running', 'starting'].includes(item.status));
        return sample ? { label: sample.sample_key, sample } : null;
    }, [tasks, samples]);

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

    const loadDirectory = useCallback(async (remotePath) => {
        if (!remotePath) return;
        setDirBrowse((previous) => ({ ...(previous || {}), path: remotePath, loading: true, error: '' }));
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
            setDirBrowse({ path: remotePath, files, loading: false, error: '' });
        } catch (e) {
            setDirBrowse({ path: remotePath, files: [], loading: false, error: e.message || '读取目录失败' });
        }
    }, []);

    const openSampleDir = (sample) => {
        const root = String(detail?.session?.remote_root || '').replace(/\/+$/, '');
        if (!root) return;
        const relative = String(sample?.workdir || '').replace(/^\/+/, '');
        const cwd = relative ? `${root}/${relative}` : root;
        void loadDirectory(cwd);
    };

    const openRunDir = () => {
        const root = String(detail?.session?.remote_root || '').replace(/\/+$/, '');
        if (!root) return;
        void loadDirectory(root);
    };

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

    return (
        <div className="fixed inset-0 z-[220] bg-black/20" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
            <div
                className="absolute bg-white border border-[#b8b8b8] shadow-2xl flex flex-col overflow-hidden"
                style={{
                    left: win.maximized ? 0 : win.x,
                    top: win.maximized ? 0 : win.y,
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
                        <span className="text-[12px] font-semibold text-[#555] truncate">{session?.name || '运行进度'}</span>
                        {session && <Badge status={session.status} />}
                    </div>
                    <div className="flex items-center gap-1" onMouseDown={(event) => event.stopPropagation()}>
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

                <div className="px-3 pt-2 pb-1 border-b border-[#f0f0f0] flex items-center gap-2 text-[10px] text-[#999] flex-shrink-0">
                    <span>{session?.mode === 'direct' ? '直接运行' : session?.mode === 'slurm' ? 'Slurm' : session?.mode || '-'}</span>
                    <span className="truncate" title={session?.remote_root || ''}>{session?.remote_root || '等待启动'}</span>
                </div>

                <div className="p-3 flex flex-col gap-3 overflow-y-auto thin-scrollbar flex-1 min-h-0">
                    {error && <div className="rounded border border-[#f0c8c8] bg-[#fdecec] px-2 py-1.5 text-[11px] text-[#b03030]">{error}</div>}
                    {!session ? (
                        <div className="py-8 text-center text-[12px] text-[#999]">加载中...</div>
                    ) : (
                        <>
                            <div className="rounded-lg border border-[#e5e5e5] p-2.5">
                                <div className="flex items-center justify-between text-[11px] text-[#555]">
                                    <span>样本进度</span>
                                    <span className="font-mono">{completed}/{session.total_samples || samples.length}</span>
                                </div>
                                <div className="mt-1.5 h-[7px] rounded-full bg-[#eee] overflow-hidden">
                                    <div className="h-full bg-[#2f9e5b]" style={{ width: `${pct(completed, session.total_samples || samples.length)}%` }} />
                                </div>
                                <div className="mt-1 flex gap-3 text-[10px] text-[#888]">
                                    <span>运行中 {running}</span>
                                    <span>失败 {failed}</span>
                                    <span>并行上限 {session.max_parallel_samples || 1}</span>
                                </div>
                                {current && (
                                    <div className="mt-2 rounded bg-[#f4f8ff] border border-[#dce9f8] px-2 py-1.5 text-[10px] text-[#3f6f9f] truncate">
                                        当前：{current.sample?.sample_key ? `${current.sample.sample_key} · ` : ''}{current.label}
                                    </div>
                                )}
                            </div>

                            {session.mode === 'slurm' && slurmJobs.length > 0 && (
                                <div className="rounded-lg border border-[#e5e5e5] bg-[#fafafa] px-2.5 py-2">
                                    <div className="flex items-center justify-between text-[10px] text-[#666]">
                                        <span>Slurm 作业</span>
                                        <span className="font-mono">{slurmJobs.length}</span>
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-[#888]">
                                        <span>排队 {slurmCounts.queued || 0}</span>
                                        <span>已提交 {slurmCounts.submitted || 0}</span>
                                        <span>运行 {slurmCounts.running || 0}</span>
                                        <span>完成 {slurmCounts.completed || 0}</span>
                                        <span>失败 {slurmCounts.failed || 0}</span>
                                        <span>取消 {slurmCounts.canceled || 0}</span>
                                    </div>
                                    <div className="mt-1 text-[10px] text-[#999]">
                                        分区 {slurmJobs[0].partition || '-'} · 每样本 CPU {slurmJobs[0].cpus || '-'} · 并行上限 {session.max_parallel_samples || 1}
                                    </div>
                                </div>
                            )}

                            <div className="flex items-center gap-1.5">
                                {session.status === 'running' && session.mode !== 'slurm' && <button type="button" disabled={!!busy} onClick={() => control('runPause')} className="px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-50">暂停</button>}
                                {session.status === 'paused' && session.mode !== 'slurm' && <button type="button" disabled={!!busy} onClick={() => control('runResume')} className="px-2 h-[24px] text-[11px] rounded border border-[#4a90d9] bg-white text-[#4a90d9] disabled:opacity-50">继续</button>}
                                {active && <button type="button" disabled={!!busy} onClick={() => control('runCancel')} className="px-2 h-[24px] text-[11px] rounded border border-[#e0b0b0] bg-white text-[#b03030] disabled:opacity-50">全部终止</button>}
                                <button type="button" disabled={!!busy} onClick={openRunDir} className="px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-50">运行目录</button>
                                <button type="button" disabled={!!busy} onClick={load} className="px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-50">刷新</button>
                                <button type="button" onClick={() => setEventsOpen((value) => !value)} className="px-2 h-[24px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666]">事件 {events.length}</button>
                            </div>

                            {eventsOpen && (
                                <div className="rounded-lg border border-[#e5e5e5] bg-white overflow-hidden">
                                    <div className="max-h-[160px] overflow-y-auto thin-scrollbar divide-y divide-[#f0f0f0]">
                                        {events.length === 0 ? (
                                            <div className="px-2.5 py-2 text-[10px] text-[#999]">暂无事件</div>
                                        ) : events.slice(0, 40).map((event) => (
                                            <div key={event.id} className="px-2.5 py-1.5 flex items-center gap-2 text-[10px]">
                                                <span className="font-mono text-[#999] shrink-0">{formatEventTime(event.created_at)}</span>
                                                <span className="font-medium text-[#555] truncate">{event.type}</span>
                                                {event.sample_id && <span className="text-[#999] shrink-0">{String(event.sample_id).slice(-8)}</span>}
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            <div className="rounded-lg border border-[#e5e5e5] overflow-hidden">
                                <div className="grid grid-cols-[90px_minmax(0,1fr)_90px_80px] gap-2 px-2 py-1.5 bg-[#fafafa] border-b border-[#eee] text-[10px] text-[#888]">
                                    <span>样本</span>
                                    <span>当前步骤</span>
                                    <span>状态</span>
                                    <span>任务</span>
                                </div>
                                <div className="max-h-[280px] overflow-y-auto thin-scrollbar">
                                    {samples.map((sample) => {
                                        const sampleTasks = tasks.filter((task) => task.sample_id === sample.id);
                                        const done = sampleTasks.filter((task) => task.status === 'completed').length;
                                        const runningTask = sampleTasks.find((task) => task.status === 'running');
                                        const slurmJob = slurmJobs.find((job) => job.sample_id === sample.id || job.sample_key === sample.sample_key);
                                        const isOpen = expanded === sample.id;
                                        return (
                                            <div key={sample.id} className="border-b border-[#f0f0f0] last:border-b-0">
                                                <button
                                                    type="button"
                                                    onClick={() => setExpanded(isOpen ? '' : sample.id)}
                                                    className="w-full grid grid-cols-[90px_minmax(0,1fr)_90px_80px] gap-2 items-center px-2 py-1.5 text-left hover:bg-[#fafafa]"
                                                >
                                                    <span className="font-mono text-[10px] text-[#555] min-w-0">
                                                        <span className="block truncate">{sample.sample_key}</span>
                                                        {slurmJob?.slurm_job_id && (
                                                            <span className="block text-[9px] text-[#8a6d1d] truncate">#{slurmJob.slurm_job_id}</span>
                                                        )}
                                                    </span>
                                                    <span className="truncate text-[10px] text-[#777]">
                                                        {runningTask?.logical_path || runningTask?.node_id
                                                            || (slurmJob && !['completed'].includes(sample.status) ? slurmJobLabel(slurmJob) : '')
                                                            || (sample.status === 'completed' ? '完成' : '等待')}
                                                    </span>
                                                    <Badge status={sample.status} />
                                                    <span className="font-mono text-[10px] text-[#888]">{done}/{sampleTasks.length}</span>
                                                </button>
                                                {isOpen && (
                                                    <div className="bg-[#fcfcfc] border-t border-[#f0f0f0] px-3 py-1.5 flex flex-col gap-0.5">
                                                        <div className="flex items-center gap-2 pb-1">
                                                            <button
                                                                type="button"
                                                                disabled={!!busy || ['completed', 'canceled', 'failed'].includes(sample.status)}
                                                                onClick={() => cancelSample(sample.sample_key)}
                                                                className="px-2 h-[22px] text-[10px] rounded border border-[#e0b0b0] bg-white text-[#b03030] disabled:opacity-40"
                                                            >终止样本</button>
                                                            {['failed', 'canceled'].includes(sample.status) && (
                                                                <button
                                                                    type="button"
                                                                    disabled={!!busy}
                                                                    onClick={() => retrySample(sample.sample_key)}
                                                                    className="px-2 h-[22px] text-[10px] rounded border border-[#4a90d9] bg-white text-[#4a90d9] disabled:opacity-40"
                                                                >重试样本</button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                disabled={!detail?.session?.remote_root}
                                                                onClick={() => openSampleDir(sample)}
                                                                className="px-2 h-[22px] text-[10px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-40"
                                                            >打开目录</button>
                                                        </div>
                                                        {sampleTasks.length === 0 ? <span className="text-[10px] text-[#aaa]">无任务</span> : sampleTasks.map((task) => (
                                                            <button
                                                                key={task.id}
                                                                type="button"
                                                                onClick={() => openLogs(task)}
                                                                className="w-full grid grid-cols-[minmax(0,1fr)_72px_32px] gap-2 items-center text-[10px] py-0.5 text-left rounded hover:bg-[#eef5ff] px-1"
                                                                title="查看该步骤的 stdout / stderr 日志"
                                                            >
                                                                <span className="truncate text-[#555]" title={task.logical_path}>
                                                                    {task.logical_path || task.node_id}
                                                                    {task.branch_no ? ` · 分支 ${task.branch_no}` : ''}
                                                                </span>
                                                                <Badge status={task.status} />
                                                                <span className="text-right text-[#4a90d9]">日志</span>
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                    {samples.length === 0 && <div className="px-2 py-6 text-center text-[11px] text-[#999]">暂无样本</div>}
                                </div>
                            </div>

                            {dirBrowse && (
                                <div className="rounded-lg border border-[#e5e5e5] overflow-hidden bg-white">
                                    <div className="flex items-center gap-2 px-2 py-1.5 bg-[#fafafa] border-b border-[#eee]">
                                        <button
                                            type="button"
                                            onClick={() => loadDirectory(parentRemotePath(dirBrowse.path))}
                                            disabled={dirBrowse.path === '/'}
                                            className="px-1.5 h-[22px] text-[10px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-40"
                                            title="上一级"
                                        >↑</button>
                                        <span className="min-w-0 flex-1 truncate font-mono text-[10px] text-[#555]" title={dirBrowse.path}>{dirBrowse.path}</span>
                                        <button
                                            type="button"
                                            onClick={() => loadDirectory(dirBrowse.path)}
                                            disabled={dirBrowse.loading}
                                            className="px-1.5 h-[22px] text-[10px] rounded border border-[#d0d0d0] bg-white text-[#666] disabled:opacity-40"
                                        >刷新</button>
                                        <button type="button" onClick={() => setDirBrowse(null)} className="text-[#999] px-1">✕</button>
                                    </div>
                                    <div className="max-h-[220px] overflow-y-auto thin-scrollbar">
                                        {dirBrowse.loading && <div className="px-2 py-2 text-[10px] text-[#999]">加载目录...</div>}
                                        {!dirBrowse.loading && dirBrowse.error && <div className="px-2 py-2 text-[10px] text-[#b03030]">{dirBrowse.error}</div>}
                                        {!dirBrowse.loading && !dirBrowse.error && dirBrowse.files.length === 0 && <div className="px-2 py-2 text-[10px] text-[#999]">空目录</div>}
                                        {!dirBrowse.loading && !dirBrowse.error && dirBrowse.files.map((file) => {
                                            const filePath = file.path || `${dirBrowse.path.replace(/\/+$/, '')}/${file.name}`;
                                            return (
                                                <button
                                                    key={filePath}
                                                    type="button"
                                                    onClick={() => { if (file.isDirectory) void loadDirectory(filePath); }}
                                                    className={`w-full grid grid-cols-[18px_minmax(0,1fr)_80px] gap-2 items-center px-2 py-1 text-left text-[10px] border-b border-[#f4f4f4] last:border-b-0 ${file.isDirectory ? 'hover:bg-[#eef5ff]' : 'cursor-default'}`}
                                                    title={filePath}
                                                >
                                                    <span className="text-[12px]">{file.isDirectory ? '📁' : '📄'}</span>
                                                    <span className="truncate text-[#555]">{file.name}</span>
                                                    <span className="text-right font-mono text-[#999]">{file.isDirectory ? '目录' : formatFileSize(file.size)}</span>
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>
                            )}

                            {logTask && (
                                <div className="rounded-lg border border-[#e5e5e5] overflow-hidden">
                                    <div className="flex items-center gap-2 px-2 py-1.5 bg-[#fafafa] border-b border-[#eee]">
                                        <span className="min-w-0 flex-1 truncate text-[10px] text-[#555]" title={logTask.logical_path}>
                                            {logTask.logical_path || logTask.node_id} · 步骤日志
                                        </span>
                                        <button type="button" onClick={() => setLogTab('stdout')} className={`px-1.5 py-0.5 text-[10px] rounded ${logTab === 'stdout' ? 'bg-[#4a90d9] text-white' : 'text-[#777]'}`}>stdout{logs.stdout ? ` (${logs.stdout.split(/\r?\n/).length})` : ''}</button>
                                        <button type="button" onClick={() => setLogTab('stderr')} className={`px-1.5 py-0.5 text-[10px] rounded ${logTab === 'stderr' ? 'bg-[#4a90d9] text-white' : 'text-[#777]'}`}>stderr{logs.stderr ? ` (${logs.stderr.split(/\r?\n/).length})` : ''}</button>
                                        <button type="button" onClick={() => setLogTask(null)} className="text-[#999] px-1">✕</button>
                                    </div>
                                    <pre className="max-h-[220px] overflow-auto thin-scrollbar bg-[#1f2937] text-[#d1d5db] text-[10px] leading-4 p-2 whitespace-pre-wrap">
                                        {logLoading
                                            ? '加载日志...'
                                            : (logs[logTab] || (logTask.error ? `任务错误: ${logTask.error}` : '该步骤没有 stdout/stderr 日志'))}
                                    </pre>
                                </div>
                            )}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
