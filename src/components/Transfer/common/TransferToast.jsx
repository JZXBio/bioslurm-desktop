// src/components/Transfer/common/TransferToast.jsx
import { memo, useEffect, useState } from 'react';
import useTransferDialogStore from '../../../store/transferDialogStore';

const TYPE_STYLES = {
    success: 'bg-[#1e3a1e] border-[#4a9d4a] text-[#a8e6a8]',
    error:   'bg-[#3a1e1e] border-[#9d4a4a] text-[#e6a8a8]',
    info:    'bg-[#1e2a3a] border-[#4a7a9d] text-[#a8c8e6]',
    warning: 'bg-[#3a2e1e] border-[#9d7a4a] text-[#e6d0a8]',
};

const TYPE_ICONS = {
    success: '✅',
    error:   '❌',
    info:    'ℹ️',
    warning: '⚠️',
};

const TOAST_WIDTH = 320;
const TOAST_GAP = 8;

function ToastItem({ toast }) {
    const type = toast.type || 'info';
    const styleClass = TYPE_STYLES[type] || TYPE_STYLES.info;
    const icon = TYPE_ICONS[type] || 'ℹ️';

    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const raf = requestAnimationFrame(() => setVisible(true));
        const timer = setTimeout(() => setVisible(false), 2000);
        return () => {
            cancelAnimationFrame(raf);
            clearTimeout(timer);
        };
    }, []);

    return (
        <div
            className={`
                px-4 py-2 rounded-lg border shadow-2xl
                flex items-start gap-2 text-sm font-medium select-none
                transition-all duration-200 ease-out
                ${styleClass}
                ${visible ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}
            `}
            style={{
                width: `${TOAST_WIDTH}px`,
                wordBreak: 'break-all',
                whiteSpace: 'normal',
                lineHeight: 1.4,
            }}
        >
            <span className="flex-shrink-0 mt-0.5">{icon}</span>
            <span className="flex-1 min-w-0">{toast.message}</span>
        </div>
    );
}

function TransferToast() {
    const toasts = useTransferDialogStore((s) => s.toasts);

    return (
        <div className="absolute inset-0 pointer-events-none z-[99999] flex items-center justify-center">
            <div className="flex flex-col items-center" style={{ gap: `${TOAST_GAP}px` }}>
                {toasts.map((t) => (
                    <ToastItem key={t.id} toast={t} />
                ))}
            </div>
        </div>
    );
}

export default memo(TransferToast);