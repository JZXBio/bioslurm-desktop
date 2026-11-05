// src/components/Transfer/dialogs/DialogConfirm.jsx
import { useEffect, useRef } from 'react';
import { DialogPortal } from './DialogPortal';
import useTransferDialogStore from '../../../store/transferDialogStore';

export function DialogConfirmHost() {
    const confirmState = useTransferDialogStore((s) => s.confirmState);
    const closeConfirm = useTransferDialogStore((s) => s.closeConfirm);
    const confirmBtnRef = useRef(null);

    // 打开时聚焦确认按钮
    useEffect(() => {
        if (!confirmState) return;
        const raf = requestAnimationFrame(() => {
            confirmBtnRef.current?.focus();
        });
        return () => cancelAnimationFrame(raf);
    }, [confirmState]);

    // Esc 取消 / Enter 确认
    useEffect(() => {
        if (!confirmState) return;
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                closeConfirm(false);
            } else if (e.key === 'Enter') {
                e.preventDefault();
                e.stopPropagation();
                closeConfirm(true);
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [confirmState, closeConfirm]);

    if (!confirmState) return null;

    const {
        title,
        message,
        confirmText,
        cancelText,
        danger,
    } = confirmState;

    return (
        <DialogPortal>
            <div
                data-portal="true"
                className="absolute inset-0 bg-black/40 flex items-center justify-center z-[100000] select-none"
                onMouseDown={(e) => {
                    if (e.target === e.currentTarget) {
                        e.stopPropagation();
                        closeConfirm(false);
                    }
                }}
                onContextMenu={(e) => {
                    e.preventDefault();
                    closeConfirm(false);
                }}
            >
                <div
                    className="bg-[#2d2d30] rounded-lg shadow-2xl w-[400px] p-5 border border-[#3d3d3d]"
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <h3 className="text-base font-semibold text-gray-200 mb-2">
                        {danger ? '⚠️ ' : ''}{title}
                    </h3>

                    <p className="text-sm text-gray-400 whitespace-pre-wrap leading-relaxed mb-5">
                        {message}
                    </p>

                    <div className="flex justify-end gap-2">
                        <button
                            onClick={() => closeConfirm(false)}
                            className="px-4 py-1.5 text-sm rounded bg-[#3d3d3d] hover:bg-[#4d4d4d]
                                       text-gray-300 transition-colors"
                        >
                            {cancelText}
                        </button>
                        <button
                            ref={confirmBtnRef}
                            onClick={() => closeConfirm(true)}
                            className={`px-4 py-1.5 text-sm rounded text-white transition-colors
                                ${danger
                                    ? 'bg-red-600 hover:bg-red-700'
                                    : 'bg-[#4a90d9] hover:bg-[#3a7bc8]'}`}
                        >
                            {confirmText}
                        </button>
                    </div>
                </div>
            </div>
        </DialogPortal>
    );
}