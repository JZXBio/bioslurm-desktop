import { useTranslation } from 'react-i18next';
export default function MatrixModal({ modal, onClose, onPatch, onOpenFile, onApply, onDelete }) {
    const { t } = useTranslation();
    if (!modal) return null;
    return (
        <div className="fixed inset-0 z-[210] bg-black/25 flex items-center justify-center" onMouseDown={onClose}>
            <div className="w-[520px] bg-white rounded-lg shadow-2xl overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                <div className="h-9 px-3 flex items-center justify-between border-b border-[#e0e0e0] bg-[#f5f5f5]">
                    <span className="text-[12px] font-semibold text-[#555]">{t('softwareRunInputs.loadMatrix')}</span>
                    <button type="button" onClick={onClose} className="w-6 h-6 text-[#888] hover:text-[#333]">✕</button>
                </div>
                <div className="p-3 flex flex-col gap-2">
                    {modal.source !== 'text' && (
                        <div className="flex items-center gap-1">
                            <input
                                value={modal.path || ''}
                                readOnly
                                placeholder={t('softwareRunInputs.matrixPlaceholder')}
                                className="flex-1 min-w-0 h-[26px] px-2 text-[11px] font-mono border border-[#d0d0d0] rounded bg-[#fafafa] outline-none"
                            />
                            <button type="button" onClick={() => onOpenFile(modal.key)} className="shrink-0 px-2 h-[26px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:border-[#4a90d9]">{t('softwareRunInputs.selectFile')}</button>
                        </div>
                    )}
                    <textarea
                        value={modal.text || ''}
                        onChange={(event) => onPatch({ text: event.target.value })}
                        rows={5}
                        placeholder={t('softwareRunInputs.matrixRowsHint')}
                        className="order-2 w-full min-h-[44px] px-2 py-1.5 text-[11px] font-mono border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9] resize-y"
                    />
                    <div className="order-3 flex items-center gap-3 text-[11px] text-[#666]">
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={!!modal.skipHeader} onChange={(event) => onPatch({ skipHeader: event.target.checked })} />
                            {t('softwareRunInputs.firstRowHeader')}
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={!!modal.skipFirstColumn} onChange={(event) => onPatch({ skipFirstColumn: event.target.checked })} />
                            {t('softwareRunInputs.firstColIndex')}
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={modal.ignoreComments !== false} onChange={(event) => onPatch({ ignoreComments: event.target.checked })} />
                            {t('softwareRunInputs.ignoreComments')}
                        </label>
                        <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={modal.collapseDelimiter !== false} onChange={(event) => onPatch({ collapseDelimiter: event.target.checked })} />
                            {t('softwareRunInputs.mergeSeparators')}
                        </label>
                        <label className="flex items-center gap-1">
                            {t('softwareRunInputs.separator')}
                            <select
                                value={modal.delimiter || 'auto'}
                                onChange={(event) => onPatch({ delimiter: event.target.value })}
                                className="h-[22px] px-1 text-[10px] border border-[#d0d0d0] rounded bg-white outline-none"
                            >
                                <option value="auto">{t('softwareRunInputs.auto')}</option>
                                <option value="space">{t('softwareRunInputs.space')}</option>
                                <option value="tab">Tab</option>
                                <option value="comma">{t('softwareRunInputs.comma')}</option>
                                <option value="custom">{t('softwareRunInputs.custom')}</option>
                            </select>
                            {modal.delimiter === 'custom' && (
                                <input
                                    value={modal.customDelimiter || ''}
                                    onChange={(event) => onPatch({ customDelimiter: event.target.value })}
                                    placeholder={t('softwareRunInputs.customPlaceholder')}
                                    className="w-[44px] h-[22px] px-1 text-[10px] text-center border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                />
                            )}
                        </label>
                    </div>
                    <div className="order-4 text-[11px] text-[#777]">
                        {modal.error
                            ? t('softwareRunInputs.invalidMatrix')
                            : (modal.columns > 0
                                ? t('softwareRunInputs.parseResult', { rows: modal.rows || 0, cols: modal.columns })
                                : t('softwareRunInputs.notParsed'))}
                    </div>
                    {modal.error && <div className="order-5 text-[11px] text-[#b03030]">{modal.error}</div>}
                    {modal.warning && !modal.error && <div className="order-5 text-[11px] text-[#b8860b]">{t('softwareRunInputs.blankWarning', { warning: modal.warning })}</div>}
                </div>
                <div className="px-3 py-2 border-t border-[#e0e0e0] bg-[#fafafa] flex items-center justify-between gap-2">
                    <div>
                        {modal.matrixId && (
                            <button type="button" onClick={onDelete} className="px-3 py-1.5 text-[12px] rounded-md border border-[#d9534f] bg-white text-[#d9534f] hover:bg-[#fdecec]">{t('softwareRunInputs.deleteMatrix')}</button>
                        )}
                    </div>
                    <div className="flex justify-end gap-2">
                        <button type="button" onClick={onClose} className="px-3 py-1.5 text-[12px] rounded-md border border-[#cfcfcf] bg-white">{t('softwareRunInputs.cancel')}</button>
                        <button type="button" onClick={onApply} className="px-3 py-1.5 text-[12px] rounded bg-[#4a90d9] text-white">{t('softwareRunInputs.applyMatrix')}</button>
                    </div>
                </div>
            </div>
        </div>
    );
}
