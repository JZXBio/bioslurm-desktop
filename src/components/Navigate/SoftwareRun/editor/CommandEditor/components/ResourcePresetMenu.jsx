import { useEffect, useRef, useState } from 'react';
import i18n from '../../../../../../i18n';
import { DEFAULT_RESOURCES, RESOURCE_FIELDS, normalizeResources } from '../utils/resources';

export default function ResourcePresetMenu({ resources, onChange, onInsert }) {
    const [open, setOpen] = useState(false);
    const rootRef = useRef(null);
    const current = normalizeResources(resources || DEFAULT_RESOURCES);

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (event) => {
            if (rootRef.current?.contains(event.target)) return;
            setOpen(false);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [open]);

    const update = (key, raw) => {
        const next = normalizeResources({ ...current, [key]: raw });
        onChange?.(next);
    };

    return (
        <div ref={rootRef} className="relative shrink-0 flex items-center gap-1">
            <span className="text-[11px] text-[#777] whitespace-nowrap">{i18n.t('commandEditorComponents.perfPreset')}</span>
            <button
                type="button"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpen((value) => !value)}
                className="px-2 py-0.5 text-[11px] rounded border border-[#c8c8c8] bg-[#f3f3f3] text-[#555] hover:bg-[#e9e9e9] whitespace-nowrap"
                title={i18n.t('commandEditorComponents.presetTitle')}
            >
                CPU {current.cpu} · RAM {current.memoryGb > 0 ? `${current.memoryGb}G` : 0} · GPU {Number(current.gpu) >= 1 ? 1 : 0}
            </button>
            {open && (
                <div className="absolute right-0 top-full mt-1 z-[2000002] w-[300px] rounded-lg border border-[#c8c8c8] bg-white shadow-xl p-2">
                    <div className="text-[11px] font-semibold text-[#555] mb-1.5">{i18n.t('commandEditorComponents.perfPresetTitle')}</div>
                    <div className="flex flex-col gap-1.5">
                        {RESOURCE_FIELDS.map((field) => (
                            <div key={field.key} className="grid grid-cols-[56px_minmax(0,1fr)_96px] items-center gap-1.5">
                                <span className="inline-flex items-center justify-center h-[20px] rounded border border-[#d4d4d4] bg-[#ececec] text-[10px] text-[#555] whitespace-nowrap">
                                    {field.label}
                                </span>
                                <div className="flex items-center gap-1 min-w-0">
                                    {field.type === 'toggle' ? (
                                        <>
                                            <button
                                                type="button"
                                                role="switch"
                                                aria-checked={current[field.key] > 0}
                                                onMouseDown={(event) => event.preventDefault()}
                                                onClick={() => update(field.key, current[field.key] > 0 ? 0 : 1)}
                                                className={`relative h-[20px] w-[38px] rounded-full border transition-colors ${current[field.key] > 0 ? 'bg-[#4a90d9] border-[#4a90d9]' : 'bg-[#e5e5e5] border-[#cfcfcf]'}`}
                                            >
                                                <span
                                                    className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-all ${current[field.key] > 0 ? 'left-[20px]' : 'left-[2px]'}`}
                                                />
                                            </button>
                                            <span className="text-[10px] text-[#777] whitespace-nowrap">
                                                {current[field.key] > 0 ? i18n.t('commandEditorComponents.need') : i18n.t('commandEditorComponents.noNeed')}
                                            </span>
                                        </>
                                    ) : (
                                        <>
                                            <input
                                                type="number"
                                                min={field.min}
                                                step={field.step}
                                                value={field.optional && !current[field.key] ? 0 : current[field.key]}
                                                placeholder="0"
                                                onChange={(event) => update(field.key, event.target.value)}
                                                className="w-full h-[22px] px-1 text-[11px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                            />
                                            {field.suffix && field.key !== 'memoryGb' && (!field.optional || current[field.key] > 0) && <span className="text-[10px] text-[#888] shrink-0">{field.suffix}</span>}
                                        </>
                                    )}
                                </div>
                                {field.insertable ? (
                                    <button
                                        type="button"
                                        onMouseDown={(event) => event.preventDefault()}
                                        onClick={() => { onInsert?.(field.token); setOpen(false); }}
                                        className="h-[22px] px-2 text-[10px] rounded bg-[#2f6fd0] text-white hover:bg-[#245aa8] whitespace-nowrap"
                                        title={i18n.t('commandEditorComponents.insertPlaceholderTitle', { label: field.label })}
                                    >{i18n.t('commandEditorComponents.insertPlaceholderBtn')}</button>
                                ) : field.key === 'memoryGb' ? (
                                    <span className="text-[9px] text-[#999] whitespace-nowrap">
                                        {current.memoryGb > 0 ? 'GB' : i18n.t('commandEditorComponents.autoZero')}
                                    </span>
                                ) : <span />}
                            </div>
                        ))}
                    </div>
                    <div className="mt-1.5 pt-1 border-t border-[#eee] text-[10px] text-[#999] leading-4">
                        {i18n.t('commandEditorComponents.grayHint')}
                    </div>
                </div>
            )}
        </div>
    );
}
