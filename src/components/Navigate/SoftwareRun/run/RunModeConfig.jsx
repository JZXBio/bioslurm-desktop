import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { detectSlurmAvailability } from '../../../../services/slurmAvailability';

const MODE_CARDS = [
    {
        value: 'direct',
        titleKey: 'runModeConfig.directTitle',
        descKey: 'runModeConfig.directDesc',
    },
    {
        value: 'slurm',
        titleKey: 'runModeConfig.slurmTitle',
        descKey: 'runModeConfig.slurmDesc',
    },
];

const inputClass = 'w-full h-[28px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]';

export default function RunModeConfig({ draft, patchDraft, totalSamples = 1, disabled = false }) {
    const { t } = useTranslation();
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const [slurmAvailable, setSlurmAvailable] = useState(null);
    const isSlurm = draft.runMode === 'slurm';
    const maxParallel = Math.max(1, Math.min(64, Number(totalSamples) || 1));
    const parallel = Math.min(maxParallel, Math.max(1, Number(draft.maxParallelSamples) || 1));
    const cpus = Math.max(1, Number(draft.slurmCpusPerSample) || 1);
    const defaultAppliedForRef = useRef(null);

    useEffect(() => {
        if (defaultAppliedForRef.current === totalSamples) return;
        defaultAppliedForRef.current = totalSamples;
        if (totalSamples >= 1 && totalSamples <= 3 && Number(draft.maxParallelSamples || 1) === 1) {
            patchDraft({ maxParallelSamples: totalSamples });
        }
    }, [totalSamples, draft.maxParallelSamples, patchDraft]);

    useEffect(() => {
        if (Number(draft.maxParallelSamples) > maxParallel) {
            patchDraft({ maxParallelSamples: maxParallel });
        }
    }, [draft.maxParallelSamples, maxParallel, patchDraft]);

    useEffect(() => {
        let cancelled = false;
        detectSlurmAvailability()
            .then((available) => {
                if (!cancelled) setSlurmAvailable(available);
            })
            .catch(() => {
                if (!cancelled) setSlurmAvailable(false);
            });
        return () => { cancelled = true; };
    }, []);

    useEffect(() => {
        if (slurmAvailable === false && draft.runMode === 'slurm') {
            patchDraft({ runMode: 'direct' });
        }
    }, [slurmAvailable, draft.runMode, patchDraft]);

    return (
        <div className="flex flex-col gap-3">
            <div className="text-[12px] text-[#666]">{t('runModeConfig.runMode')}</div>
            <div className="grid grid-cols-2 gap-2">
                {MODE_CARDS.map((mode) => {
                    const active = draft.runMode === mode.value;
                    const unavailable = mode.value === 'slurm' && slurmAvailable === false;
                    const cardDisabled = disabled || unavailable;
                    return (
                        <button
                            key={mode.value}
                            type="button"
                            disabled={cardDisabled}
                            title={unavailable ? t('runModeConfig.slurmUnavailable') : undefined}
                            onClick={() => { if (!cardDisabled) patchDraft({ runMode: mode.value }); }}
                            className={`text-left rounded-lg border p-2.5 transition-colors ${unavailable
                                ? 'border-[#e0e0e0] bg-[#f5f5f5] opacity-60 cursor-not-allowed'
                                : (active ? 'border-[#4a90d9] bg-[#f3f8ff]' : 'border-[#e0e0e0] bg-white hover:border-[#b8cfe8]')}`}
                        >
                            <div className="flex items-center justify-between">
                                <span className={`text-[12px] font-semibold ${unavailable ? 'text-[#aaa]' : 'text-[#333]'}`}>{t(mode.titleKey)}</span>
                                {active && !unavailable && <span className="text-[9px] text-[#4a90d9]">{t('runModeConfig.current')}</span>}
                            </div>
                            <div className="mt-1 text-[10px] leading-4 text-[#888]">{t(mode.descKey)}</div>
                        </button>
                    );
                })}
            </div>

            {isSlurm ? (
                <div className="rounded-lg border border-[#e0e0e0] bg-white p-2.5 flex flex-col gap-2.5">
                    <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">{t('runModeConfig.cpuPerSample')}</span>
                            <input
                                type="number"
                                min={1}
                                max={512}
                                value={cpus}
                                onChange={(event) => patchDraft({ slurmCpusPerSample: Math.max(1, Math.min(512, Number(event.target.value) || 1)) })}
                                className={inputClass}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">{t('runModeConfig.parallelSamples')}</span>
                            <input
                                type="number"
                                min={1}
                                max={64}
                                value={parallel}
                                onChange={(event) => patchDraft({ maxParallelSamples: Math.max(1, Math.min(64, Number(event.target.value) || 1)) })}
                                className={inputClass}
                            />
                        </label>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">{t('runModeConfig.partition')}</span>
                            <input
                                value={draft.slurmPartition || ''}
                                onChange={(event) => patchDraft({ slurmPartition: event.target.value })}
                                placeholder="partition"
                                className={inputClass}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">{t('runModeConfig.memory')}</span>
                            <input
                                value={draft.slurmMemory || ''}
                                onChange={(event) => patchDraft({ slurmMemory: event.target.value })}
                                placeholder="32G"
                                className={inputClass}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">{t('runModeConfig.time')}</span>
                            <input
                                value={draft.slurmTime || ''}
                                onChange={(event) => patchDraft({ slurmTime: event.target.value })}
                                placeholder="24:00:00"
                                className={inputClass}
                            />
                        </label>
                    </div>
                    <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#777]">{t('runModeConfig.extraSbatch')}</span>
                        <input
                            value={draft.slurmExtra || ''}
                            onChange={(event) => patchDraft({ slurmExtra: event.target.value })}
                            placeholder="--qos=normal --account=xxx"
                            className={inputClass}
                        />
                    </label>
                    <div className="grid grid-cols-3 gap-2 text-[10px]">
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">{t('runModeConfig.totalSamples')}</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">{t('runModeConfig.cpuPerSample')}</div>
                            <div className="text-[13px] font-mono text-[#333]">{cpus}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">{t('runModeConfig.submitJobs')}</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                    </div>
                    <div className="text-[10px] text-[#888] leading-4">
                        {t('runModeConfig.slurmHint', { cpus })}
                    </div>
                </div>
            ) : (
                <div className="rounded-lg border border-[#e0e0e0] bg-white p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <div className="text-[11px] text-[#555]">{t('runModeConfig.parallelRun')}</div>
                            <div className="text-[10px] text-[#999]">{t('runModeConfig.parallelHint')}</div>
                        </div>
                        <input
                            type="number"
                            min={1}
                            max={maxParallel}
                            value={parallel}
                            onChange={(event) => patchDraft({ maxParallelSamples: Math.max(1, Math.min(maxParallel, Number(event.target.value) || 1)) })}
                            className="w-[72px] h-[26px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-[10px]">
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">{t('runModeConfig.totalSamples')}</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">{t('runModeConfig.parallelLabel')}</div>
                            <div className="text-[13px] font-mono text-[#333]">{parallel}</div>
                        </div>
                    </div>
                    <label className="flex items-center justify-between gap-2 text-[10px] text-[#777]">
                        <span>
                            {t('runModeConfig.globalCpuBudget')}
                            <span className="ml-1 text-[#aaa]">{t('runModeConfig.unlimited')}</span>
                        </span>
                        <input
                            type="number"
                            min={0}
                            max={256}
                            value={Number(draft.globalCpuBudget) || 0}
                            onChange={(event) => patchDraft({ globalCpuBudget: Math.max(0, Math.min(256, Number(event.target.value) || 0)) })}
                            className="w-[72px] h-[26px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                        />
                    </label>
                    <button
                        type="button"
                        onClick={() => setAdvancedOpen((value) => !value)}
                        className="self-start text-[10px] text-[#4a90d9] hover:underline"
                    >
                        {advancedOpen ? t('runModeConfig.collapseDir') : t('runModeConfig.viewDir')}
                    </button>
                    {advancedOpen && (
                        <div className="rounded bg-[#1f2937] p-2 text-[10px] leading-5 font-mono text-[#d1d5db] overflow-x-auto">
                            <div>{t('finalUi.middleDirExample')}</div>
                            <div className="pl-4">sample.json</div>
                            <div className="pl-4">tasks/0001__&lt;node_id&gt;/</div>
                            <div className="pl-8">cmd.sh · stdout.log · stderr.log · status.json</div>
                            <div className="pl-4">tasks/0002__&lt;node_id&gt;/</div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
