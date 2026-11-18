export default function MatrixModal({ modal, onClose, onPatch, onOpenFile, onApply, onDelete }) {
    if (!modal) return null;
    return (
        <div className="fixed inset-0 z-[210] bg-black/25 flex items-center justify-center" onMouseDown={onClose}>
            <div className="w-[520px] bg-white rounded-lg shadow-2xl overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                <div className="h-9 px-3 flex items-center justify-between border-b border-[#e0e0e0] bg-[#f5f5f5]">
                    <span className="text-[12px] font-semibold text-[#555]">载入矩阵</span>
                    <button type="button" onClick={onClose} className="w-6 h-6 text-[#888] hover:text-[#333]">✕</button>
                </div>
                <div className="p-3 flex flex-col gap-2">
                    {modal.source !== 'text' && (
                        <div className="flex items-center gap-1">
                            <input
                                value={modal.path || ''}
                                readOnly
                                placeholder="选择矩阵文件，或在下方手动输入"
                                className="flex-1 min-w-0 h-[26px] px-2 text-[11px] font-mono border border-[#d0d0d0] rounded bg-[#fafafa] outline-none"
                            />
                            <button type="button" onClick={() => onOpenFile(modal.key)} className="shrink-0 px-2 h-[26px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:border-[#4a90d9]">选择文件</button>
                        </div>
                    )}
                    <textarea
                        value={modal.text || ''}
                        onChange={(event) => onPatch({ text: event.target.value })}
                        rows={5}
                        placeholder="每行一条，列用空格 / Tab / 逗号分隔"
                        className="order-2 w-full min-h-[44px] px-2 py-1.5 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9] resize-y"
                    />
                    <div className="order-3 flex items-center gap-3 text-[11px] text-[#666]">
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={!!modal.skipHeader} onChange={(event) => onPatch({ skipHeader: event.target.checked })} />
                            首行为标题
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={!!modal.skipFirstColumn} onChange={(event) => onPatch({ skipFirstColumn: event.target.checked })} />
                            首列为行号
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={modal.ignoreComments !== false} onChange={(event) => onPatch({ ignoreComments: event.target.checked })} />
                            忽略 # 注释行
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={modal.collapseDelimiter !== false} onChange={(event) => onPatch({ collapseDelimiter: event.target.checked })} />
                            合并连续分隔符
                        </label>
                        <label className="flex items-center gap-1">
                            分隔符
                            <select
                                value={modal.delimiter || 'auto'}
                                onChange={(event) => onPatch({ delimiter: event.target.value })}
                                className="h-[22px] px-1 text-[10px] border border-[#d0d0d0] rounded bg-white outline-none"
                            >
                                <option value="auto">自动</option>
                                <option value="space">空格</option>
                                <option value="tab">Tab</option>
                                <option value="comma">逗号</option>
                                <option value="custom">自定义</option>
                            </select>
                            {modal.delimiter === 'custom' && (
                                <input
                                    value={modal.customDelimiter || ''}
                                    onChange={(event) => onPatch({ customDelimiter: event.target.value })}
                                    placeholder="如 ;"
                                    className="w-[44px] h-[22px] px-1 text-[10px] text-center border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                            )}
                        </label>
                    </div>
                    <div className="order-4 text-[11px] text-[#777]">
                        {modal.error
                            ? '矩阵格式有误'
                            : (modal.columns > 0
                                ? `解析结果：${modal.rows || 0} 行 × ${modal.columns} 列`
                                : '尚未解析出有效矩阵')}
                    </div>
                    {modal.error && <div className="order-5 text-[11px] text-[#b03030]">{modal.error}</div>}
                    {modal.warning && !modal.error && <div className="order-5 text-[11px] text-[#b8860b]">{modal.warning}，存在空白值</div>}
                </div>
                <div className="px-3 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-between gap-2">
                    <div>
                        {modal.matrixId && (
                            <button type="button" onClick={onDelete} className="px-3 py-1.5 text-[12px] rounded-md border border-[#d9534f] bg-white text-[#d9534f] hover:bg-[#fdecec]">删除矩阵</button>
                        )}
                    </div>
                    <div className="flex justify-end gap-2">
                        <button type="button" onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">取消</button>
                        <button type="button" onClick={onApply} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">应用矩阵</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
