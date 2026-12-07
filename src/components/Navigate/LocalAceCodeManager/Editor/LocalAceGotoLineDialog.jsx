// src/components/Navigate/LocalAceCodeManager/Editor/LocalAceGotoLineDialog.jsx
import { useEffect, useRef, useState } from 'react';
import i18n from '../../../../i18n';

/**
 * 自定义跳转行模态框（对齐 ACE 的 Ctrl+G 体验）
 *
 * props:
 *   open       {boolean}   是否显示
 *   totalLines {number}    总行数（用于校验和显示）
 *   defaultLine{number}    默认行号（一般传当前光标行）
 *   onClose    {function}  关闭
 *   onSubmit   {function}  (line:number) => void   行号已校验（1-based）
 */
function LocalAceGotoLineDialog({
    open,
    totalLines = 0,
    defaultLine = 1,
    onClose,
    onSubmit,
}) {
    const [value, setValue] = useState('');
    const inputRef = useRef(null);

    // 打开时：填默认值 + 聚焦 + 全选
    useEffect(() => {
        if (!open) return;
        const init = String(defaultLine || 1);
        setValue(init);

        const raf = requestAnimationFrame(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            el.select();
        });
        return () => cancelAnimationFrame(raf);
    }, [open, defaultLine]);

    if (!open) return null;

    const commit = () => {
        const raw = String(value || '').trim();
        if (!raw) {
            onClose?.();
            return;
        }

        let n = parseInt(raw, 10);
        if (isNaN(n)) {
            onClose?.();
            return;
        }

        // 夹到 [1, totalLines]
        const max = totalLines > 0 ? totalLines : n;
        if (n < 1) n = 1;
        if (n > max) n = max;

        onSubmit?.(n);
    };

    const handleKeyDown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            commit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            onClose?.();
        }
    };

    return (
        <div
            className="absolute inset-0 z-[10050] flex items-start justify-center pt-[80px]"
            style={{ background: 'rgba(0,0,0,0.35)' }}
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose?.();
            }}
        >
            <div
                className="w-[360px] rounded-md shadow-2xl border"
                style={{
                    background: '#252526',
                    borderColor: '#3d3d3d',
                    color: '#e5e5e5',
                }}
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div
                    className="px-3 py-2 text-[12px] border-b"
                    style={{ borderColor: '#3d3d3d', color: '#9a9a9a' }}
                >
                    {i18n.t('finalUi.gotoLine')}
                </div>

                <div className="flex items-center gap-2 px-3 py-3">
                    <input
                        ref={inputRef}
                        type="text"
                        inputMode="numeric"
                        value={value}
                        onChange={(e) => {
                            // 只允许数字
                            const v = e.target.value.replace(/[^\d]/g, '');
                            setValue(v);
                        }}
                        onKeyDown={handleKeyDown}
                        className="flex-1 min-w-0 h-[28px] px-2 text-[13px]
                                   rounded outline-none border"
                        style={{
                            background: '#1e1e1e',
                            color: '#e5e5e5',
                            borderColor: '#4a90d9',
                        }}
                        placeholder={i18n.t('codeManagerMisc.lineNumberPlaceholder')}
                        spellCheck={false}
                        autoComplete="off"
                    />
                    <span className="text-[12px] whitespace-nowrap" style={{ color: '#7a7a7a' }}>
                        / {totalLines > 0 ? totalLines : '?'}
                    </span>
                </div>

                <div
                    className="px-3 py-2 text-[11px] border-t flex items-center justify-end gap-3"
                    style={{ borderColor: '#3d3d3d', color: '#8a8a8a' }}
                >
                    <span>{i18n.t('codeManagerMisc.enterJump')}</span>
                    <span>{i18n.t('codeManagerMisc.escCancel')}</span>
                </div>
            </div>
        </div>
    );
}

export default LocalAceGotoLineDialog;