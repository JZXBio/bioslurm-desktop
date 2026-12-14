import { useTranslation } from 'react-i18next';

const MAX_OUTPUTS = 4;

export default function FileExtractorPanel({ node, sourceNode, onChange }) {
    const { t } = useTranslation();
    const config = node?.snapshot?.extractor || {};
    const outputList = Array.isArray(node?.snapshot?.outputList) ? node.snapshot.outputList : [];
    const limit = Math.min(MAX_OUTPUTS, Math.max(1, Number(config.limit) || 2));
    const sourceLabel = sourceNode?.snapshot?.name || sourceNode?.node_type || t('flowCanvas.unknownName');
    const update = (patch) => onChange?.({ ...config, mode: 'file', ...patch });

    return (
        <div className="h-full flex flex-col gap-2">
            <div className="bg-white border border-[#d8d8d8] rounded-lg p-2 text-[11px] text-[#333] flex items-center gap-2">
                <span className="text-[#666] shrink-0">{t('flowIOSlotsExtra.inputLabel', { defaultValue: '输入' })}</span>
                <span className="px-2 py-0.5 rounded border border-[#c8d8ea] bg-[#eef5ff] text-[#2f6fd0] truncate">{sourceLabel}</span>
                <span className="text-[10px] text-[#999]">{t('flowFileExtractor.fromStepDir', { defaultValue: '从上游步骤目录提取文件' })}</span>
            </div>

            <div className="bg-white border border-[#d8d8d8] rounded-lg p-2 flex flex-col gap-2 text-[11px]">
                <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-[#666]">{t('flowFileExtractor.pattern', { defaultValue: '文件名模式' })}</span>
                    <input
                        value={config.pattern ?? '*'}
                        onChange={(e) => update({ pattern: e.target.value })}
                        placeholder="*.fastq"
                        className="h-[24px] min-w-0 flex-1 border border-[#d8d8d8] rounded px-1.5 font-mono"
                    />
                </label>
                <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-[#666]">{t('flowFileExtractor.limit', { defaultValue: '最多提取' })}</span>
                    <select
                        value={limit}
                        onChange={(e) => update({ limit: Number(e.target.value) })}
                        className="h-[24px] border border-[#d8d8d8] rounded px-1 bg-white"
                    >
                        {Array.from({ length: MAX_OUTPUTS }).map((_, i) => (
                            <option key={i + 1} value={i + 1}>{i + 1}</option>
                        ))}
                    </select>
                    <span className="text-[10px] text-[#999]">
                        {t('flowFileExtractor.limitHint', { defaultValue: '最多输出 {{count}} 个文件', count: MAX_OUTPUTS })}
                    </span>
                </label>
            </div>

            <div className="bg-white border border-[#d8d8d8] rounded-lg p-2 flex flex-col gap-1 text-[11px]">
                <div className="text-[#666] mb-0.5">{t('flowFileExtractor.outputs', { defaultValue: '输出文件' })}</div>
                {Array.from({ length: MAX_OUTPUTS }).map((_, i) => {
                    const slot = outputList[i];
                    const enabled = i < limit;
                    return (
                        <div key={slot?.slotId || i} className={`flex items-center gap-2 ${enabled ? '' : 'opacity-40'}`}>
                            <span className="w-14 shrink-0 text-[#888]">#{i + 1}</span>
                            <span className="px-1.5 py-0.5 rounded border border-[#c8d8ea] bg-[#eef5ff] text-[#2f6fd0]">
                                {slot?.name || `file_${i + 1}`}
                            </span>
                            <span className="text-[10px] text-[#999]">
                                {enabled ? t('flowFileExtractor.enabled', { defaultValue: '启用' }) : t('flowFileExtractor.disabled', { defaultValue: '未启用' })}
                            </span>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
