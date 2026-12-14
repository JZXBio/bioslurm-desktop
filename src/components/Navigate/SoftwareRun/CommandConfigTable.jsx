import { ACTIVATION_LABELS, activationSubDetail } from '../SoftwareInterface/utils/softwareMeta';
import { useTranslation } from 'react-i18next';
import { isFlowRecord } from './runModel';

export default function CommandConfigTable({ commandItems = [], activeFlow, selections = {}, onOpenMenu }) {
    const { t } = useTranslation();
    return (
        <div className="rounded-lg border border-[#e0e0e0] bg-white p-2">
            <div className="grid grid-cols-[minmax(0,1fr)_320px_84px] gap-1 px-1 pb-1.5 mb-1 border-b border-[#eee] text-[11px] text-[#888]">
                <span>{t('softwareRunMisc.mainCommandHierarchy')}</span>
                <span>{t('softwareRunMisc.interfaceConfig')}</span>
                <span className="whitespace-nowrap">{t('softwareRunMisc.currentStatus')}</span>
            </div>
            <div className="flex flex-col gap-1 max-h-[210px] overflow-y-auto thin-scrollbar p-0.5">
                {commandItems.length === 0 ? (
                    <div className="px-2.5 py-3 text-[11px] text-[#999]">{t('softwareRunMisc.noDetectableCommands')}</div>
                ) : commandItems.map((item) => {
                    const selected = item.options.find((option) => option.id === selections[item.key]);
                    return (
                        <div key={item.key} className="grid grid-cols-[minmax(0,1fr)_320px_84px] items-center gap-1 px-0.5 text-[11px]">
                            <div className="min-w-0 flex items-center gap-1">
                                <div className="inline-block max-w-full px-2 py-0.5 rounded bg-[#1f1f1f] text-white">
                                    <span className="font-medium text-[11px] truncate block" title={item.name}>{item.name}</span>
                                </div>
                                <div className="min-w-0 flex-1 px-2 py-0.5 rounded border border-[#e4edf5] bg-[#f4f8fc]">
                                    <span className="text-[11px] text-[#666] truncate block" title={item.parentHierarchy}>{item.parentHierarchy || (isFlowRecord(activeFlow) ? t('softwareRunMisc.rootFlow') : t('softwareRunMisc.atomicCommand'))}</span>
                                </div>
                            </div>
                            <button
                                type="button"
                                data-command-trigger
                                title={selected ? (selected.check_target || selected.address || '') : ''}
                                onClick={(event) => onOpenMenu(item, event)}
                                className="min-w-0 w-full px-1 py-0 rounded border border-[#e4edf5] bg-[#f4f8fc] h-[20px] flex items-center gap-1 text-left overflow-hidden"
                            >
                                {selected ? (
                                    <>
                                        <span className="shrink-0 px-1 py-[1px] rounded border text-[10px] bg-[#eef5ff] text-[#3f7fbf] border-[#d6e6f7]">
                                            {ACTIVATION_LABELS[selected.activation_type] || t('softwareRunMisc.localLabel')}
                                        </span>
                                        {activationSubDetail(selected) && (
                                            <span className="shrink-0 px-1 py-[1px] rounded border text-[10px] bg-[#eaf7ee] text-[#2f7d4a] border-[#c8e6d3]">
                                                {activationSubDetail(selected)}
                                            </span>
                                        )}
                                        <span className="min-w-0 truncate text-[10px] font-mono text-[#666]" title={selected.check_target || selected.address || ''}>
                                            {selected.check_target || selected.address || t('softwareRunMisc.noPath')}
                                        </span>
                                    </>
                                ) : (
                                    <span className="text-[10px] text-[#999]">{t('softwareRunMisc.notConfigured')}</span>
                                )}
                                <svg viewBox="0 0 10 10" className="ml-auto w-2.5 h-2.5 shrink-0 text-[#888]" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="2,3.5 5,6.5 8,3.5" /></svg>
                            </button>
                            <div className="flex justify-start">
                                {selections[item.key] ? (
                                    <span className="whitespace-nowrap px-1.5 py-[1px] rounded border text-[10px] bg-[#e8f7ee] text-[#2f7d4a] border-[#c8e6d3]">{t('softwareRunMisc.configured')}</span>
                                ) : (
                                    <span className="whitespace-nowrap px-1.5 py-[1px] rounded border text-[10px] bg-[#fff4d6] text-[#8a6d1d] border-[#f0dca8]">{t('softwareRunMisc.pendingConfig')}</span>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
