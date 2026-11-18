import { STATUS_META, formatTime } from './runModel';

export function StatusBadge({ status }) {
    const meta = STATUS_META[status] || STATUS_META.pending;
    return <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] whitespace-nowrap ${meta.cls}`}>{meta.label}</span>;
}

export default function RunCard({ run, selected, lastSelected, onSelect, onOpen, onContextMenu }) {
    const status = STATUS_META[run.status] || STATUS_META.pending;
    return (
        <button
            type="button"
            data-run-id={run.id}
            onClick={(event) => onSelect?.(run, event)}
            onDoubleClick={() => onOpen?.(run)}
            onContextMenu={(event) => { event.preventDefault(); onContextMenu?.(event, run); }}
            style={lastSelected ? { borderColor: '#4a90d9' } : undefined}
            className={`relative w-[260px] min-h-[116px] text-left border rounded-lg p-2.5 flex flex-col hover:border-[#4a90d9] hover:shadow-sm ${selected ? 'bg-[#f3f8ff] border-[#4a90d9]' : 'bg-white border-[#d8d8d8]'}`}
        >
            <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[12px] font-semibold text-[#333] truncate flex-1 min-w-0">{run.name}</span>
                <StatusBadge status={run.status} />
            </div>
            <div className="text-[10px] text-[#999] mt-1 truncate">流程：{run.command_flow_name || '未关联命令流程'}</div>
            <div className="text-[10px] text-[#999] mt-1 truncate">开始：{formatTime(run.started_at)}</div>
            <div className="text-[10px] text-[#999] mt-1 truncate">结束：{formatTime(run.finished_at)}</div>
            <div className="flex items-center justify-between gap-2 mt-auto pt-1.5 text-[10px] text-[#aaa]">
                <span className="truncate" title={run.error_message || ''}>{run.error_message || '无错误信息'}</span>
                <span className="shrink-0">{status.label}</span>
            </div>
        </button>
    );
}
