// src/components/Transfer/hooks/useToast.js
import { useMemo } from 'react';
import useTransferDialogStore from '../../../store/transferDialogStore';

export function useToast() {
    const pushToast = useTransferDialogStore((s) => s.pushToast);

    return useMemo(() => ({
        toast: pushToast,
        success: (msg) => pushToast(msg, 'success'),
        error:   (msg) => pushToast(msg, 'error'),
        warning: (msg) => pushToast(msg, 'warning'),
        info:    (msg) => pushToast(msg, 'info'),
    }), [pushToast]);
}