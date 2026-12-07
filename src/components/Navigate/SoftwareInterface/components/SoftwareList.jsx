import { useTranslation } from 'react-i18next';
import { formatCompactDateTime } from '../../SoftwareBase/utils/time';
import { ACTIVATION_LABELS, activationSubDetail, checkBadge, getHelpCommands } from '../utils/softwareMeta';

export default function SoftwareList({
    records,
    columns,
    widths,
    sort,
    tableWidth,
    selectedIds = [],
    lastSelectedId = null,
    onSort,
    onResizeStart,
    onSelect,
    onOpen,
    onContextMenu,
    onHelp,
}) {
    const { t } = useTranslation();
    return (
        <div className="flex-1 min-h-0 flex flex-col bg-white">
            <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden">
                <div className="h-full flex flex-col" style={{ width: tableWidth, minWidth: '100%' }}>
                    <div className="flex bg-[#f8f8f8] border-b border-[#e0e0e0] select-none flex-shrink-0 py-2">
                        {columns.map((column) => {
                            const active = sort.key === column.key;
                            return (
                                <div key={column.key} className="relative flex items-center group" style={{ width: widths[column.key] }}>
                                    <button
                                        type="button"
                                        onClick={() => onSort?.(column.key)}
                                        className={`flex items-center gap-1 text-xs w-full px-3 justify-start ${active ? 'text-[#4a90d9] font-semibold' : 'text-[#888]'}`}
                                    >
                                        <span className="truncate">{column.label}</span>
                                        <span className={`text-[10px] ${active ? 'opacity-100' : 'opacity-30'}`}>
                                            {active ? (sort.direction === 'asc' ? '↑' : '↓') : '⇅'}
                                        </span>
                                    </button>
                                    <div
                                        className="absolute right-0 top-0 bottom-0 w-[6px] cursor-col-resize hover:bg-[#4a90d9]/30 z-20 flex items-center justify-center"
                                        onMouseDown={(event) => onResizeStart?.(column.key, event)}
                                    >
                                        <div className="w-[1px] h-3 bg-[#d0d0d0] group-hover:bg-[#a0a0a0]" />
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="flex-1 min-h-0 overflow-y-auto">
                        {records.length === 0 && <div className="p-2 text-[12px] text-[#999]">{t('softwareInterfaceList.noInterfaces')}</div>}
                        {records.map((record) => {
                            const badge = checkBadge(record);
                            const detail = activationSubDetail(record);
                            return (
                                <div
                                    key={record.id}
                                    data-software-id={record.id}
                                    onClick={(event) => onSelect?.(event, record)}
                                    onDoubleClick={() => onOpen?.('software', record)}
                                    onContextMenu={(event) => onContextMenu?.(event, record)}
                                    title={[
                                        `${t('softwareInterfaceList.commandLabel')}${record.name || t('softwareInterfaceList.notFilled')}`,
                                        `${t('softwareInterfaceList.versionLabel')}${record.version || t('softwareInterfaceList.unknown')}`,
                                        `${t('softwareInterfaceList.pathLabel')}${record.check_target || record.address || 'PATH'}`,
                                        `${t('softwareInterfaceList.envLabel')}${detail || ACTIVATION_LABELS[record.activation_type] || t('softwareInterfaceList.local')}`,
                                        `${t('softwareInterfaceList.checkLabel')}${badge.label}${record.check_message ? ` · ${record.check_message}` : ''}`,
                                        `${t('softwareInterfaceList.noteField')}${record.note || t('softwareInterfaceList.none')}`,
                                    ].join('\n')}
                                    style={{
                                        ...(selectedIds.includes(record.id) ? { backgroundColor: '#f3f8ff' } : {}),
                                        ...(lastSelectedId === record.id ? { boxShadow: 'inset 0 0 0 1px #4a90d9' } : {}),
                                    }}
                                    className="relative flex items-center border-b border-[#f0f0f0] last:border-0 hover:bg-[#f5f9ff] cursor-pointer h-[37px]"
                                >
                                    <div className="px-3 min-w-0" style={{ width: widths.name }}>
                                        <span className="text-[13px] font-medium text-[#1a1a1a] truncate block">{record.name || t('softwareInterfaceList.untitled')}</span>
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.env }}>
                                        <span className="inline-block px-1.5 py-[1px] rounded border bg-[#eef5ff] text-[#3f7fbf] border-[#d6e6f7] text-[10px] whitespace-nowrap">
                                            {ACTIVATION_LABELS[record.activation_type] || t('softwareInterfaceList.local')}
                                        </span>
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.env_detail }}>
                                        <span className="text-[11px] text-[#666] truncate block" title={detail}>{detail}</span>
                                    </div>
                                    <div className="px-3 min-w-0 flex items-center gap-1" style={{ width: widths.version }}>
                                        <span className="text-[11px] text-[#666] truncate flex-1 min-w-0">{record.version || t('softwareInterfaceList.unknown')}</span>
                                        {getHelpCommands(record).length > 0 && (
                                            <button
                                                type="button"
                                                onClick={(event) => { event.stopPropagation(); onHelp?.(record); }}
                                                className="shrink-0 px-1 py-[1px] rounded border border-[#d0d0d0] text-[10px] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9]"
                                            >{t('softwareInterfaceList.help')}</button>
                                        )}
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.target }}>
                                        <span className="text-[11px] text-[#666] font-mono truncate block">{record.check_target || record.address || t('softwareInterfaceList.pathLookup')}</span>
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.check }}>
                                        <span className={`inline-block px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}`}>{badge.label}</span>
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.time }}>
                                        <span className="text-[11px] text-[#888] font-mono truncate block">
                                            {record.last_checked_at ? formatCompactDateTime(record.last_checked_at) : t('softwareInterfaceList.notChecked')}
                                        </span>
                                    </div>
                                    <div className="px-3 min-w-0" style={{ width: widths.note }}>
                                        <span className="text-[11px] text-[#999] truncate block" title={record.note || ''}>{record.note || t('softwareInterfaceList.noNote')}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
}
