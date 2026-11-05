// src/components/MiddlePanel/CommandHistory/hooks/useConfirm.js
import useTransferDialogStore from '../../../../store/transferDialogStore';

export function useConfirm() {
    const openConfirm = useTransferDialogStore((s) => s.openConfirm);

    return async function confirm(options) {
        const opts = typeof options === 'string'
            ? { message: options }
            : (options || {});

        return openConfirm(opts);
    };
}