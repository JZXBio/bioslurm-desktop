import { useTranslation } from 'react-i18next';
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
    const { t } = useTranslation();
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
                `${t('softwareInterfaceList.commandLabel')}${record.name || t('softwareInterfaceList.notFilled')}`,
                `${t('softwareInterfaceList.versionLabel')}${record.version || t('softwareInterfaceList.unknown')}`,
                `${t('softwareInterfaceList.pathLabel')}${record.check_target || record.address || 'PATH'}`,
                `${t('softwareInterfaceList.envLabel')}${ACTIVATION_LABELS[record.activation_type] || t('softwareInterfaceList.local')}${subDetail ? ` · ${subDetail}` : ''}`,
                `${t('softwareInterfaceList.checkLabel')}${badge.label}${record.check_message ? ` · ${record.check_message}` : ''}`,
                `${t('softwareInterfaceList.noteField')}${record.note || t('softwareInterfaceList.none')}`,
            ].join('\n')}
            style={{
                ...(selected ? { backgroundColor: '#f3f8ff' } : {}),
                ...(lastSelected ? { borderColor: '#4a90d9' } : {}),
            }}
            className={`relative w-[260px] min-h-[116px] text-left border rounded-lg p-2.5 hover:border-[#4a90d9] hover:shadow-sm flex flex-col overflow-hidden ${selected ? 'border-[#4a90d9]' : 'bg-white border-[#d8d8d8]'}`}
        >
            <div className="flex items-center justify-between gap-2 w-full min-w-0">
                <span className="text-[12px] font-semibold text-[#333] truncate flex-1 min-w-0">{record.name}</span>
                {getHelpCommands(record).length > 0 && (
                    <span
                        role="button"
                        tabIndex={0}
                        onClick={(event) => { event.preventDefault(); event.stopPropagation(); onHelp?.(record); }}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); onHelp?.(record); } }}
                        className="shrink-0 px-1 py-0.5 rounded border border-[#d0d0d0] text-[10px] text-[#666] hover:border-[#4a90d9] hover:text-[#4a90d9] cursor-pointer"
                    >{t('softwareInterfaceList.help')}</span>
                )}
            </div>
            <div className="flex items-center gap-2 mt-1 w-full min-w-0">
                <span className="text-[10px] text-[#999] truncate flex-1 min-w-0">{t('softwareInterfaceList.versionLabel')}{record.version || t('softwareInterfaceList.unknown')}</span>
            </div>
            <div className="flex items-center gap-1.5 mt-1 min-w-0">
                <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#eef5ff] text-[#3f7fbf] text-[10px]">
                    {ACTIVATION_LABELS[record.activation_type] || t('softwareInterfaceList.local')}
                </span>
                {subDetail && <span className="text-[10px] text-[#777] truncate">{subDetail}</span>}
            </div>
            <div className="text-[11px] text-[#666] truncate mt-1 font-mono w-full max-w-full overflow-hidden" title={record.check_target || record.address || ''}>
                {record.check_target || record.address || t('softwareInterfaceList.pathLookup')}
            </div>
            <div className="flex items-center gap-2 mt-auto pt-1.5 min-w-0">
                <span className="text-[10px] text-[#aaa] truncate flex-1" title={record.note || ''}>{record.note || t('softwareInterfaceList.noNote')}</span>
                <span className="text-[10px] text-[#999] shrink-0">
                    {record.last_checked_at ? formatCompactDateTime(record.last_checked_at) : t('softwareInterfaceList.notChecked')}
                </span>
            </div>
        </button>
    );
}
