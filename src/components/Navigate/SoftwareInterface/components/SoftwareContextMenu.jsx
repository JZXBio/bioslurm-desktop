import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { RenameIcon, DeleteIcon } from '../../../icons/ContextMenu';

export default function SoftwareContextMenu({ menu, onClose, onEdit, onDelete }) {
    const { t } = useTranslation();
    if (!menu) return null;
    const ids = menu.ids || [menu.record?.id];
    return createPortal(
        <div
            className="fixed z-[2000003] w-[140px] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
            style={{
                left: Math.min(menu.x, window.innerWidth - 148),
                top: Math.min(menu.y, window.innerHeight - 88),
            }}
            onMouseDown={(event) => event.stopPropagation()}
            onContextMenu={(event) => event.preventDefault()}
        >
            {ids.length === 1 && (
                <button
                    type="button"
                    onClick={() => { onClose?.(); onEdit?.(menu.record); }}
                    className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                >
                    <span className="w-4 h-4 flex items-center justify-center"><RenameIcon className="w-3.5 h-3.5" /></span>
                    {t('softwareInterfaceActions.edit')}
                </button>
            )}
            <button
                type="button"
                onClick={() => { onClose?.(); onDelete?.(menu.record, ids); }}
                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 whitespace-nowrap hover:bg-[#4a90d9] hover:text-white"
            >
                <span className="w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                {t('softwareInterfaceActions.delete')}{ids.length > 1 ? `(${ids.length})` : ''}
            </button>
        </div>,
        document.body
    );
}
