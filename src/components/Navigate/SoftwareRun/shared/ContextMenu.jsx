// src/components/Navigate/softwareBase/shared/ContextMenu.jsx
import { useEffect, useRef } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import { CopyIcon, DeleteIcon, RenameIcon } from '../../../icons/ContextMenu';


export default function ContextMenu({ x, y, row, ids = [], onClose, onEdit, onDuplicate, onDelete }) {
    const rootRef = useRef(null);

    useEffect(() => {
        if (x === null && y === null) return;
        const onDown = (e) => {
            if (rootRef.current && rootRef.current.contains(e.target)) return;
            onClose?.();
        };
        const onKey = (e) => { if (e.key === 'Escape') onClose?.(); };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
            document.addEventListener('keydown', onKey, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [x, y, onClose]);

    if (x === null || y === null || !row) return null;

    const menuWidth = 140;
    const menuHeight = 108;
    let left = x, top = y;
    if (typeof window !== 'undefined') {
        if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
        if (top + menuHeight > window.innerHeight - 8) top = window.innerHeight - menuHeight - 8;
    }

    const handle = (fn) => (e) => {
        e.stopPropagation();
        onClose?.();
        fn?.(row, ids);
    };
    const selectedCount = Array.isArray(ids) ? ids.length : 0;

    return createPortal(
        <div
            ref={rootRef}
            data-portal="true"
            className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
            style={{ left, top, minWidth: menuWidth }}
            onMouseDown={(e) => e.stopPropagation()}
        >
            {selectedCount <= 1 && (
                <>
                    <button onClick={handle(onEdit)} className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white">
                        <span className="w-4 h-4 flex items-center justify-center"><RenameIcon className="w-3.5 h-3.5" /></span> {i18n.t('sharedUi.edit')}
                    </button>
                    <button onClick={handle(onDuplicate)} className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white">
                        <span className="w-4 h-4 flex items-center justify-center"><CopyIcon className="w-3.5 h-3.5" /></span> {i18n.t('sharedUi.copy')}
                    </button>
                </>
            )}
            <button onClick={handle(onDelete)} className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 whitespace-nowrap hover:bg-[#4a90d9] hover:text-white">
                <span className="w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span> {selectedCount > 1 ? i18n.t('sharedUi.deleteWithCount', { count: selectedCount }) : i18n.t('sharedUi.deleteLabel')}
            </button>
        </div>,
        document.body
    );
}
