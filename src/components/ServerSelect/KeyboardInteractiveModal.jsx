import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

export default function KeyboardInteractiveModal({ prompt, onSubmit, onCancel }) {
    const { t } = useTranslation();
    const [answers, setAnswers] = useState([]);
    const firstInputRef = useRef(null);

    const requestId = prompt?.requestId || null;

    useEffect(() => {
        if (!requestId) return undefined;
        const prompts = prompt?.prompts || [];
        setAnswers(prompts.map(() => ''));
        const timer = setTimeout(() => {
            try { firstInputRef.current?.focus(); } catch (_) {}
        }, 60);
        return () => clearTimeout(timer);
    }, [requestId]);

    useEffect(() => {
        if (!requestId) return undefined;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onCancel?.(requestId);
            }
        };
        document.addEventListener('keydown', onKeyDown, true);
        return () => document.removeEventListener('keydown', onKeyDown, true);
    }, [requestId, onCancel]);

    if (!prompt || !requestId) return null;

    const prompts = Array.isArray(prompt.prompts) ? prompt.prompts : [];
    const submit = () => onSubmit?.(requestId, answers);
    const cancel = () => onCancel?.(requestId);

    return createPortal(
        <div
            className="fixed inset-0 z-[100001] bg-black/50 flex items-center justify-center p-4"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) cancel();
            }}
            onContextMenu={(e) => e.preventDefault()}
        >
            <div
                role="dialog"
                aria-modal="true"
                aria-label={t('serverEditor.keyboardInteractiveTitle')}
                className="w-[440px] max-w-full rounded-lg border border-[#d0d0d0] bg-[#f7f7f7] shadow-2xl overflow-hidden"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="px-5 pt-4 pb-2">
                    <h3 className="text-base font-semibold text-[#1a1a1a]">
                        {t('serverEditor.keyboardInteractiveTitle')}
                    </h3>
                    {prompt.label && (
                        <div className="mt-1 text-xs text-[#666666] break-all">{prompt.label}</div>
                    )}
                    <p className="mt-2 text-sm text-[#555555]">
                        {t('serverEditor.keyboardInteractiveHint')}
                    </p>
                    {prompt.instructions && (
                        <div className="mt-2 text-xs text-[#666666] whitespace-pre-wrap break-words bg-[#eeeeee] rounded p-2 max-h-32 overflow-auto">
                            {prompt.instructions}
                        </div>
                    )}
                </div>

                <div className="px-5 py-2 space-y-2.5 max-h-[50vh] overflow-y-auto">
                    {prompts.map((item, index) => (
                        <div key={index}>
                            <label className="block text-sm text-[#333333] mb-1 break-words">
                                {item.prompt || `Input ${index + 1}`}
                            </label>
                            <input
                                ref={index === 0 ? firstInputRef : undefined}
                                type={item.echo ? 'text' : 'password'}
                                value={answers[index] || ''}
                                onChange={(e) => {
                                    const value = e.target.value;
                                    setAnswers((prev) => {
                                        const next = [...prev];
                                        next[index] = value;
                                        return next;
                                    });
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                        e.preventDefault();
                                        submit();
                                    }
                                }}
                                className="w-full h-9 px-3 text-sm text-[#333333] bg-white border border-[#c8c8c8] rounded outline-none focus:border-[#4a90d9]"
                                autoComplete="off"
                                spellCheck={false}
                            />
                        </div>
                    ))}
                </div>

                <div className="px-5 py-3 bg-[#eeeeee] border-t border-[#dddddd] flex items-center justify-end gap-2">
                    <button
                        type="button"
                        onClick={cancel}
                        className="px-4 h-8 rounded text-sm bg-white border border-[#c8c8c8] hover:bg-[#e8e8e8] text-[#333333] transition-colors"
                    >
                        {t('serverEditor.keyboardInteractiveCancel')}
                    </button>
                    <button
                        type="button"
                        onClick={submit}
                        className="px-4 h-8 rounded text-sm bg-[#4a90d9] hover:bg-[#3a7bc8] text-white transition-colors"
                    >
                        {t('serverEditor.keyboardInteractiveSubmit')}
                    </button>
                </div>
            </div>
        </div>,
        document.body
    );
}
