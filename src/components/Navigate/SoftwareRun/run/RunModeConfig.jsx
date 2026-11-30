import { useState } from 'react';

const MODE_CARDS = [
    {
        value: 'direct',
        title: '直接运行',
        desc: '在远端节点启动 Controller，按样本自动排队执行',
    },
    {
        value: 'slurm',
        title: 'Slurm',
        desc: '每个样本提交一个 Slurm 作业，申请固定 CPU 和内存',
    },
];

const inputClass = 'w-full h-[28px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]';

export default function RunModeConfig({ draft, patchDraft, totalSamples = 1, disabled = false }) {
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const isSlurm = draft.runMode === 'slurm';
    const parallel = Math.max(1, Number(draft.maxParallelSamples) || 1);
    const cpus = Math.max(1, Number(draft.slurmCpusPerSample) || 1);
    const directCpus = Math.max(0, Number(draft.directCpusPerSample) || 0);

    return (
        <div className="flex flex-col gap-3">
            <div className="text-[12px] text-[#666]">运行方式</div>
            <div className="grid grid-cols-2 gap-2">
                {MODE_CARDS.map((mode) => {
                    const active = draft.runMode === mode.value;
                    return (
                        <button
                            key={mode.value}
                            type="button"
                            disabled={disabled}
                            onClick={() => patchDraft({ runMode: mode.value })}
                            className={`text-left rounded-lg border p-2.5 transition-colors ${active ? 'border-[#4a90d9] bg-[#f3f8ff]' : 'border-[#e0e0e0] bg-white hover:border-[#b8cfe8]'}`}
                        >
                            <div className="flex items-center justify-between">
                                <span className="text-[12px] font-semibold text-[#333]">{mode.title}</span>
                                {active && <span className="text-[9px] text-[#4a90d9]">当前</span>}
                            </div>
                            <div className="mt-1 text-[10px] leading-4 text-[#888]">{mode.desc}</div>
                        </button>
                    );
                })}
            </div>

            {isSlurm ? (
                <div className="rounded-lg border border-[#e0e0e0] bg-white p-2.5 flex flex-col gap-2.5">
                    <div className="grid grid-cols-2 gap-2">
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">每个样本 CPU</span>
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
                            <span className="text-[10px] text-[#777]">同时提交样本数</span>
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
                            <span className="text-[10px] text-[#777]">分区</span>
                            <input
                                value={draft.slurmPartition || ''}
                                onChange={(event) => patchDraft({ slurmPartition: event.target.value })}
                                placeholder="partition"
                                className={inputClass}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">内存</span>
                            <input
                                value={draft.slurmMemory || ''}
                                onChange={(event) => patchDraft({ slurmMemory: event.target.value })}
                                placeholder="32G"
                                className={inputClass}
                            />
                        </label>
                        <label className="flex flex-col gap-1">
                            <span className="text-[10px] text-[#777]">时限</span>
                            <input
                                value={draft.slurmTime || ''}
                                onChange={(event) => patchDraft({ slurmTime: event.target.value })}
                                placeholder="24:00:00"
                                className={inputClass}
                            />
                        </label>
                    </div>
                    <label className="flex flex-col gap-1">
                        <span className="text-[10px] text-[#777]">额外 sbatch 参数</span>
                        <input
                            value={draft.slurmExtra || ''}
                            onChange={(event) => patchDraft({ slurmExtra: event.target.value })}
                            placeholder="--qos=normal --account=xxx"
                            className={inputClass}
                        />
                    </label>
                    <div className="grid grid-cols-3 gap-2 text-[10px]">
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">总样本</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">每样本 CPU</div>
                            <div className="text-[13px] font-mono text-[#333]">{cpus}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">提交作业</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                    </div>
                    <div className="text-[10px] text-[#888] leading-4">
                        每个样本单独提交一个 sbatch 作业，按样本申请 {cpus} 个 CPU；样本内任务由该作业执行。
                    </div>
                </div>
            ) : (
                <div className="rounded-lg border border-[#e0e0e0] bg-white p-2.5 flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <div className="text-[11px] text-[#555]">同时执行样本数</div>
                            <div className="text-[10px] text-[#999]">完成一个样本后自动补入下一个样本</div>
                        </div>
                        <input
                            type="number"
                            min={1}
                            max={64}
                            value={parallel}
                            onChange={(event) => patchDraft({ maxParallelSamples: Math.max(1, Math.min(64, Number(event.target.value) || 1)) })}
                            className="w-[72px] h-[26px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                        />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        <div>
                            <div className="text-[11px] text-[#555]">每样本 CPU 预算</div>
                            <div className="text-[10px] text-[#999]">0 表示自动使用主机 CPU；并行任务按该预算准入</div>
                        </div>
                        <input
                            type="number"
                            min={0}
                            max={512}
                            value={directCpus}
                            onChange={(event) => patchDraft({ directCpusPerSample: Math.max(0, Math.min(512, Number(event.target.value) || 0)) })}
                            className="w-[72px] h-[26px] px-2 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                        />
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[10px]">
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">总样本</div>
                            <div className="text-[13px] font-mono text-[#333]">{totalSamples}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">并行</div>
                            <div className="text-[13px] font-mono text-[#333]">{parallel}</div>
                        </div>
                        <div className="rounded bg-[#f7f7f7] p-1.5">
                            <div className="text-[#999]">CPU 预算</div>
                            <div className="text-[12px] text-[#666]">{directCpus || '自动'}</div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setAdvancedOpen((value) => !value)}
                        className="self-start text-[10px] text-[#4a90d9] hover:underline"
                    >
                        {advancedOpen ? '收起目录结构' : '查看目录结构'}
                    </button>
                    {advancedOpen && (
                        <div className="rounded bg-[#1f2937] p-2 text-[10px] leading-5 font-mono text-[#d1d5db] overflow-x-auto">
                            <div>{'<中间目录>/samples/0001/'}</div>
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
