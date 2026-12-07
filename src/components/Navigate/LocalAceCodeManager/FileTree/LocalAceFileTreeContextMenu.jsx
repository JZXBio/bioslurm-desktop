// src/components/Navigate/LocalAceCodeManager/FileTree/LocalAceFileTreeContextMenu.jsx
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import {
    SetRootIcon,
    NewFolderIcon,
    NewFileIcon,
    RenameIcon,
    DeleteIcon,
    RefreshIcon,
} from '../../../icons/ContextMenu';

function LocalAceFileTreeContextMenu({ x, y, node, onClose, onAction }) {
    const { t } = useTranslation();
    const ref = useRef(null);

    useEffect(() => {
        const handleClick = (e) => {
            if (ref.current && !ref.current.contains(e.target)) onClose();
        };
        const handleEsc = (e) => e.key === 'Escape' && onClose();

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleClick, true);
            document.addEventListener('keydown', handleEsc, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleClick, true);
            document.removeEventListener('keydown', handleEsc, true);
        };
    }, [onClose]);

    const isDir = node?.data?.isDirectory;

    const items = [];
    if (isDir) {
        items.push({ key: 'newFile', label: t('codeFileTree.newFile'), Icon: NewFileIcon });
        items.push({ key: 'newFolder', label: t('codeFileTree.newFolder'), Icon: NewFolderIcon });
        items.push({ key: 'divider' });
        items.push({ key: 'setAsRoot', label: t('codeFileTree.setAsRoot'), Icon: SetRootIcon });
        items.push({ key: 'refreshBranch', label: t('codeFileTree.refreshBranch'), Icon: RefreshIcon });
    } else {
        items.push({ key: 'refresh', label: t('codeFileTree.refreshParentDir'), Icon: RefreshIcon });
    }

    items.push({ key: 'divider' });
    items.push({ key: 'rename', label: t('codeFileTree.rename'), Icon: RenameIcon });
    items.push({ key: 'delete', label: t('codeFileTree.delete'), Icon: DeleteIcon });

    const menuWidth = 190;
    const itemHeight = 28;
    let left = x, top = y;
    if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
    if (top + items.length * itemHeight > window.innerHeight - 8) top = window.innerHeight - items.length * itemHeight - 8;

    return createPortal(
        <div
            ref={ref}
            className="fixed z-[999999] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
            style={{ left, top, minWidth: menuWidth }}
            onContextMenu={(e) => e.preventDefault()}
        >
            {items.map((item, i) =>
                item.key === 'divider' ? (
                    <div key={`d_${i}`} className="border-t border-[#d0d0d0] my-0" />
                ) : (
                    <button
                        key={item.key}
                        onClick={() => { onAction(item.key, node); onClose(); }}
                        className="w-full text-left px-3 py-1 text-[13px] leading-5 transition-colors
                                   flex items-center gap-2
                                   text-[#333333] hover:bg-[#4a90d9] hover:text-white"
                    >
                        <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                            <item.Icon className="w-4 h-4" />
                        </span>
                        <span className="flex-1 min-w-0 truncate">{item.label}</span>
                    </button>
                )
            )}
        </div>,
        document.body
    );
}

export default LocalAceFileTreeContextMenu;