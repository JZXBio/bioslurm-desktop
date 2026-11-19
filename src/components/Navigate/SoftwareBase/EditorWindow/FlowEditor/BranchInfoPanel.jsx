import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

export default function BranchInfoPanel({ title, description, anchor, getBounds, onClose }) {
    const ref = useRef(null);

    useEffect(() => {
        const onDown = (event) => {
            if (ref.current?.contains(event.target)) return;
            onClose?.();
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [onClose]);

    const bounds = getBounds?.();
    const width = 360;
    const left = bounds
        ? Math.max(bounds.left + 8, Math.min(anchor?.x || 0, bounds.left + bounds.width - width - 8))
        : Math.max(8, Math.min(anchor?.x || 0, window.innerWidth - width - 8));
    const top = bounds
        ? Math.max(bounds.top + 8, Math.min(anchor?.y || 0, bounds.top + bounds.height - 130))
        : Math.max(8, Math.min(anchor?.y || 0, window.innerHeight - 130));

    return createPortal(
        <div
            ref={ref}
            className="fixed z-[2000000] w-[360px] rounded-lg border border-[#c8c8c8] bg-white shadow-2xl"
            style={{ left, top }}
            onMouseDown={(event) => event.stopPropagation()}
        >
            <div className="flex items-center gap-2 px-3 py-1.5 border-b border-[#eee] bg-[#f7f7f7] rounded-t-lg">
                <span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[#555]">{title}</span>
                <button type="button" onClick={onClose} className="w-5 h-5 rounded text-[#888] hover:bg-[#e8e8e8]">✕</button>
            </div>
            <div className="px-3 py-3 text-[12px] leading-5 text-[#444]">
                {description}
            </div>
        </div>,
        document.body
    );
}
