// src/components/Transfer/hooks/useConfirm.js
import { useCallback } from 'react';
import useTransferDialogStore from '../../../store/transferDialogStore';

export function useConfirm() {
    const openConfirm = useTransferDialogStore((s) => s.openConfirm);

    return useCallback(async function confirm(options) {
        // 兼容旧签名：confirm('字符串')
        const opts = typeof options === 'string'
            ? { message: options }
            : (options || {});

        return openConfirm(opts);
    }, [openConfirm]);
}