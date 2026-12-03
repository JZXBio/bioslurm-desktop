import { STATUS_META, formatTime } from './runModel';

export function StatusBadge({ status }) {
    const meta = STATUS_META[status] || STATUS_META.pending;
    return <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${meta.cls}`}>{meta.label}</span>;
}

export default function RunCard({ run, selected, lastSelected, onSelect, onOpen, onContextMenu }) {
    const status = STATUS_META[run.status] || STATUS_META.pending;
    const progress = run.progress || null;
    const totalSamples = progress?.totalSamples || run.session?.total_samples || 0;
    const completedSamples = progress?.completedSamples || 0;
    const totalTasks = progress?.totalTasks || 0;
    const completedTasks = progress?.completedTasks || 0;
    const samplePct = totalSamples > 0 ? Math.round((completedSamples / totalSamples) * 100) : 0;
    return (
        <button
            type="button"
            data-run-id={run.id}
            onClick={(event) => onSelect?.(run, event)}
            onDoubleClick={() => onOpen?.(run)}
            onContextMenu={(event) => { event.preventDefault(); onContextMenu?.(event, run); }}
            style={lastSelected ? { borderColor: '#4a90d9' } : undefined}
            className={`relative w-[300px] min-h-[148px] text-left border rounded-lg p-2.5 flex flex-col hover:border-[#4a90d9] hover:shadow-sm ${selected ? 'bg-[#f3f8ff] border-[#4a90d9]' : 'bg-white border-[#d8d8d8]'}`}
        >
            <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[12px] font-semibold text-[#333] truncate flex-1 min-w-0">{run.name}</span>
                <StatusBadge status={run.status} />
            </div>
            <div className="text-[11px] text-[#999] mt-1 truncate">流程：{run.command_flow_name || '未关联命令流程'}</div>

            <div className="mt-1.5">
                <div className="flex items-center justify-between text-[10px] text-[#888]">
                    <span>样本进度</span>
                    <span className="font-mono">{completedSamples}/{totalSamples}</span>
                </div>
                <div className="mt-1 h-[5px] rounded-full bg-[#eee] overflow-hidden">
                    <div className="h-full bg-[#4a90d9] transition-all" style={{ width: `${samplePct}%` }} />
                </div>
            </div>

            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-[#888]">
                <span>任务</span>
                <span className="font-mono">{completedTasks}/{totalTasks}</span>
            </div>
            <div className="text-[10px] text-[#888] mt-1 truncate" title={progress?.currentTask || ''}>
                当前步骤：{progress?.currentTask || '等待任务'}
            </div>
            <div className="text-[10px] text-[#999] mt-1 truncate">开始：{formatTime(run.started_at || run.session?.started_at)}</div>
            <div className="flex items-center justify-end gap-2 mt-auto pt-1.5 text-[10px] text-[#aaa]">
                <span className="shrink-0">完成：{formatTime(run.finished_at || run.session?.finished_at)}</span>
            </div>
        </button>
    );
}
