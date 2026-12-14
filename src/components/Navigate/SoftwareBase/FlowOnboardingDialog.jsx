import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FlowFileIcon } from '../../icons/Function';

export default function FlowOnboardingDialog({
    open,
    busy = false,
    error = '',
    onLoadSample,
    onClose,
    onNeverShow,
}) {
    const { t } = useTranslation();
    if (!open) return null;
    return createPortal(
        <div className="fixed inset-0 z-[95000] bg-black/35 flex items-center justify-center px-4">
            <div className="w-[460px] max-w-[calc(100vw-32px)] bg-white rounded-xl shadow-2xl overflow-hidden">
                <div className="px-5 pt-5 pb-3 flex items-start gap-3">
                    <div className="w-10 h-10 rounded-lg bg-[#e6f7f8] text-[#03a9b5] flex items-center justify-center shrink-0">
                        <FlowFileIcon className="w-6 h-6" />
                    </div>
                    <div className="min-w-0">
                        <div className="text-[15px] font-semibold text-[#333]">{t('flowSample.emptyTitle')}</div>
                        <div className="mt-1.5 text-[12px] leading-5 text-[#666]">{t('flowSample.emptyDesc')}</div>
                    </div>
                </div>

                {error && (
                    <div className="mx-5 mb-3 rounded border border-[#f0c8c8] bg-[#fdecec] px-2.5 py-1.5 text-[11px] text-[#b03030]">
                        {error}
                    </div>
                )}

                <div className="px-5 py-3 flex items-center justify-end gap-2 bg-[#fafafa] border-t border-[#eee]">
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={busy}
                        className="px-3.5 h-[30px] text-[12px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f2f2f2] disabled:opacity-50"
                    >
                        {t('flowSample.emptyLater')}
                    </button>
                    <button
                        type="button"
                        onClick={onLoadSample}
                        disabled={busy}
                        className="px-4 h-[30px] text-[12px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8] disabled:opacity-50"
                    >
                        {busy ? t('flowSample.emptyLoading') : t('flowSample.emptyLoad')}
                    </button>
                </div>

                <div className="px-5 py-3 border-t border-[#eee] flex items-center justify-between gap-3">
                    <div className="flex items-center gap-1.5 min-w-0 text-[11px] text-[#888]">
                        <button
                            type="button"
                            onClick={onLoadSample}
                            disabled={busy}
                            title={t('flowSample.emptyLoad')}
                            className="shrink-0 w-6 h-6 rounded flex items-center justify-center text-[#03a9b5] hover:bg-[#e6f7f8] disabled:opacity-50"
                        >
                            <FlowFileIcon className="w-4 h-4" />
                        </button>
                        <span className="truncate">{t('flowSample.emptyHint')}</span>
                    </div>
                    <button
                        type="button"
                        onClick={onNeverShow}
                        disabled={busy}
                        className="shrink-0 text-[11px] text-[#999] hover:text-[#b03030] disabled:opacity-50"
                    >
                        {t('flowSample.emptyDontShow')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
