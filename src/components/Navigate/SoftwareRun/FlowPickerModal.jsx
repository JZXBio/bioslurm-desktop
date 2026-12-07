import { isFlowRecord } from './runModel';
import { useTranslation } from 'react-i18next';

export default function FlowPickerModal({
    open,
    flows = [],
    search = '',
    onSearch,
    onClose,
    onSelect,
    selectedId,
}) {
    const { t } = useTranslation();
    if (!open) return null;
    return (
        <div className="absolute inset-0 z-[145] bg-black/25 flex items-center justify-center" onMouseDown={onClose}>
            <div className="w-[640px] h-[420px] bg-white rounded-lg shadow-2xl flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                <div className="h-9 px-3 flex items-center gap-2 border-b border-[#e0e0e0] bg-[#f5f5f5] flex-shrink-0">
                    <span className="text-[12px] font-semibold text-[#555] shrink-0">{t('softwareRunMisc.chooseFlow')}</span>
                    <input
                        autoFocus
                        value={search}
                        onChange={(event) => onSearch(event.target.value)}
                        placeholder={t('softwareRunMisc.searchFlow')}
                        className="flex-1 min-w-0 h-[22px] px-2 text-[11px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9] bg-white"
                    />
                    <button type="button" onClick={onClose} className="w-6 h-6 text-[#888] hover:text-[#333] shrink-0">✕</button>
                </div>
                <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-2 bg-[#f3f4f6]">
                    {flows.length === 0 ? (
                        <div className="px-2 py-4 text-[11px] text-[#999] text-center">{t('softwareRunMisc.noMatchingFlow')}</div>
                    ) : (
                        <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-1.5">
                            {flows.map((record) => {
                                const flow = isFlowRecord(record);
                                return (
                                    <button
                                        key={record.id}
                                        type="button"
                                        onClick={() => onSelect(record)}
                                        className={`w-full h-[32px] text-left px-2 rounded border flex items-center gap-2 hover:border-[#4a90d9] hover:bg-[#eef5ff] ${selectedId === record.id ? 'bg-[#e5f0fa] border-[#4a90d9]' : 'bg-white border-[#e0e0e0]'}`}
                                    >
                                        <span className="flex-1 min-w-0 text-[12px] text-[#333] truncate">{record.name || t('softwareRunMisc.untitled')}</span>
                                        <span className={`shrink-0 px-1.5 py-[1px] rounded border text-[10px] ${flow ? 'bg-[#e2d9ff] text-[#7B61FF] border-[#cdb8ff]' : 'bg-[#d1fae5] text-[#047857] border-[#6ee7b7]'}`}>{flow ? 'flow' : 'unit'}</span>
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
