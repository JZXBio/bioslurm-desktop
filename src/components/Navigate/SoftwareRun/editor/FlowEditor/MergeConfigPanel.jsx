import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { makeSlotId } from '../CommandEditor/utils/slots';

export default function MergeConfigPanel({ node, mergeInfo, onChange, anchor, getBounds, onClose }) {
    const { t } = useTranslation();
    const ref = useRef(null);
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        const onDown = (event) => {
            if (ref.current?.contains(event.target)) return;
            onClose?.();
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [onClose]);

    const bounds = getBounds?.();
    const width = 420;
    const left = bounds
        ? Math.max(bounds.left + 8, Math.min(anchor?.x || 0, bounds.left + bounds.width - width - 8))
        : Math.max(8, Math.min(anchor?.x || 0, window.innerWidth - width - 8));
    const top = bounds
        ? Math.max(bounds.top + 8, Math.min(anchor?.y || 0, bounds.top + bounds.height - 260))
        : Math.max(8, Math.min(anchor?.y || 0, window.innerHeight - 260));

    const snapshot = node?.snapshot || {};
    const outputs = Array.isArray(snapshot.outputList) ? snapshot.outputList : [];
    const inputs = Array.isArray(snapshot.inputList) ? snapshot.inputList : [];
    const completeKeys = new Set((mergeInfo?.keys || []).filter((item) => item.complete).map((item) => item.slotId));

    const update = (nextKeys, nextName = '') => {
        const nextInputs = nextKeys.map((item) => ({ ...item }));
        const nextOutputs = nextKeys.map((item) => ({ ...item }));
        onChange?.({ ...snapshot, inputList: nextInputs, outputList: nextOutputs, name: nextName || snapshot.name });
    };

    const submit = () => {
        const keyName = name.trim();
        if (!keyName) { setError('参数名不能为空'); return; }
        if (outputs.some((item) => item.name === keyName)) { setError('参数名已存在'); return; }
        const slotId = makeSlotId('merge');
        update([...outputs, { name: keyName, slotId, type: 'literal', shape: 'scalar', value: '' }]);
        setName('');
        setError('');
    };

    const remove = (slotId) => {
        update(outputs.filter((item) => item.slotId !== slotId));
    };

    return createPortal(
        <div
            ref={ref}
            className="fixed z-[2000000] w-[420px] rounded-lg border border-[#c8c8c8] bg-white shadow-2xl"
            style={{ left, top }}
            onMouseDown={(event) => event.stopPropagation()}
        >
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#eee] bg-[#f7f7f7] rounded-t-lg">
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[#555]">{node?.snapshot?.name || t('flowCanvas.mergeTitle')} · {t('flowCanvas.mergeParams')}</span>
                <button type="button" onClick={onClose} className="w-5 h-5 rounded text-[#888] hover:bg-[#e8e8e8]">×</button>
            </div>
            <div className="px-3 py-2.5 flex flex-col gap-2">
                <div className="text-[11px] text-[#777]">
                    入线属性把上游值映射到 key，出线属性把 key 映射到下游内容。
                </div>
                <div className="max-h-[260px] overflow-y-auto thin-scrollbar flex flex-col gap-1">
                    {outputs.length === 0 ? (
                        <div className="px-2 py-4 text-center text-[11px] text-[#aaa] border border-dashed border-[#ddd] rounded">暂无参数 key</div>
                    ) : outputs.map((item) => {
                        const input = inputs.find((row) => row.slotId === item.slotId);
                        return (
                            <div key={item.slotId} className="flex items-center gap-2 rounded border border-[#e5e5e5] px-2 py-1">
                                <input
                                    value={item.name || ''}
                                    onChange={(event) => {
                                        const nextName = event.target.value;
                                        const next = outputs.map((row) => (row.slotId === item.slotId
                                            ? { ...row, name: nextName }
                                            : row));
                                        update(next);
                                    }}
                                    className="h-[22px] min-w-0 flex-1 rounded border border-[#d8d8d8] px-1.5 text-[11px]"
                                    placeholder="key"
                                />
                                <span className="text-[10px] text-[#888]">{input ? '入/出' : '仅出'}</span>
                                {completeKeys.has(item.slotId) && <span className="text-[12px] font-semibold text-[#2e8b57]">✓✓</span>}
                                <button type="button" onClick={() => remove(item.slotId)} className="text-[12px] text-[#c0392b] hover:text-[#922b21]">×</button>
                            </div>
                        );
                    })}
                </div>
                {(mergeInfo?.incoming || []).length > 0 && (
                    <div className="flex flex-col gap-1 border-t border-[#eee] pt-2">
                        <div className="text-[10px] text-[#888]">入线</div>
                        {mergeInfo.incoming.map((item) => (
                            <div key={item.edgeId} className={`flex items-center gap-2 rounded px-2 py-0.5 text-[10px] ${item.complete ? 'bg-[#f2faf5] text-[#2e8b57]' : 'bg-[#fdf0ee] text-[#c0392b]'}`}>
                                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                                <span>{item.complete ? '✓✓ 全部 key' : '未覆盖全部 key'}</span>
                            </div>
                        ))}
                    </div>
                )}
                {error && <div className="text-[10px] text-[#c0392b]">{error}</div>}
                <div className="flex items-center gap-1 border-t border-[#eee] pt-2">
                    <input
                        value={name}
                        onChange={(event) => { setName(event.target.value); setError(''); }}
                        onKeyDown={(event) => { if (event.key === 'Enter') submit(); }}
                        placeholder="参数 key，例如 bam / gtf / sample"
                        className="h-[24px] min-w-0 flex-1 rounded border border-[#d8d8d8] px-1.5 text-[11px]"
                    />
                    <button type="button" onClick={submit} className="h-[24px] rounded bg-[#4a90d9] px-3 text-[11px] text-white hover:bg-[#3a7bc8]">新建</button>
                </div>
            </div>
        </div>,
        document.body
    );
}
