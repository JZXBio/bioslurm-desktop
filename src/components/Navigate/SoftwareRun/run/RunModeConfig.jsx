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
        desc: '提交到 Slurm 队列，等待集群分配',
    },
];

export default function RunModeConfig({ draft, patchDraft, totalSamples = 1, disabled = false }) {
    const [advancedOpen, setAdvancedOpen] = useState(false);
    const direct = draft.runMode !== 'slurm';
    const parallel = Math.max(1, Number(draft.maxParallelSamples) || 1);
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

            {direct ? (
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
                            <div className="text-[#999]">资源准入</div>
                            <div className="text-[12px] text-[#666]">不启用</div>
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
            ) : (
                <div className="rounded-lg border border-dashed border-[#d9b06a] bg-[#fffaf0] p-2.5 text-[11px] text-[#8a6d1d]">
                    Slurm 运行暂未接入。当前版本只执行直接运行；Slurm 模式会保留配置入口。
                </div>
            )}
        </div>
    );
}
