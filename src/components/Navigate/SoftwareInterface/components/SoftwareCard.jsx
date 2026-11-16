import { formatCompactDateTime } from '../../SoftwareBase/utils/time';
import { ACTIVATION_LABELS, activationSubDetail, checkBadge, getHelpCommands } from '../utils/softwareMeta';

export default function SoftwareCard({
    record,
    selected = false,
    lastSelected = false,
    onSelect,
    onOpen,
    onContextMenu,
    onHelp,
}) {
    const badge = checkBadge(record);
    const subDetail = activationSubDetail(record);
    return (
        <button
            type="button"
            data-software-id={record.id}
            onClick={(event) => onSelect?.(event, record)}
            onDoubleClick={() => onOpen?.('software', record)}
            onContextMenu={(event) => onContextMenu?.(event, record)}
            title={[
                `命令：${record.name || '未填写'}`,
                `版本：${record.version || '未知'}`,
                `地址：${record.check_target || record.address || 'PATH'}`,
                `环境：${record.activation_type || 'local'}${subDetail ? ` · ${subDetail}` : ''}`,
                `检测：${badge.label}${record.check_message ? ` · ${record.check_message}` : ''}`,
                `备注：${record.note || '无'}`,
            ].join('\n')}
            style={selected ? { backgroundColor: '#f3f8ff' } : undefined}
            className={`relative w-[260px] min-h-[116px] text-left border rounded-lg p-2.5 hover:border-[#4a90d9] hover:shadow-sm flex flex-col overflow-hidden ${selected ? 'border-[#4a90d9]' : 'bg-white border-[#d8d8d8]'}`}
        >
            {lastSelected && (
                <span className="absolute top-1.5 left-1.5 w-1.5 h-1.5 rounded-full bg-[#4a90d9]/65" title="最后选择" />
            )}
            <div className="flex items-center justify-between gap-2 w-full min-w-0">
                <span className="text-[12px] font-semibold text-[#333] truncate flex-1 min-w-0">{record.name}</span>
                {getHelpCommands(record).length > 0 && (
                    <span
                        role="button"
                        tabIndex={0}
                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); onHelp?.(record); }}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); onHelp?.(record); } }}
                        className="shrink-0 px-1 py-0.5 rounded border border-[#d0d0d0] text-[10px] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9] cursor-pointer"
                    >帮助</span>
                )}
            </div>
            <div className="flex items-center gap-2 mt-1 w-full min-w-0">
                <span className="text-[10px] text-[#999] truncate flex-1 min-w-0">版本 {record.version || '未知'}</span>
            </div>
            <div className="flex items-center gap-1.5 mt-1 min-w-0">
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#eef5ff] text-[#3f7fbf] text-[10px]">
                    {ACTIVATION_LABELS[record.activation_type] || '本地'}
                </span>
                {subDetail && <span className="text-[10px] text-[#777] truncate">{subDetail}</span>}
            </div>
            <div className="text-[11px] text-[#666] truncate mt-1 font-mono w-full max-w-full overflow-hidden" title={record.check_target || record.address || ''}>
                {record.check_target || record.address || 'PATH 中查找'}
            </div>
            <div className="flex items-center gap-2 mt-auto pt-1.5 min-w-0">
                <span className="text-[10px] text-[#aaa] truncate flex-1" title={record.note || ''}>{record.note || '无备注'}</span>
                <span className="text-[10px] text-[#999] shrink-0">
                    {record.last_checked_at ? formatCompactDateTime(record.last_checked_at) : '未检测'}
                </span>
            </div>
        </button>
    );
}
