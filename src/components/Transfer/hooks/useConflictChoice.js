// src/components/Transfer/hooks/useConflictChoice.js
import useTransferDialogStore from '../../../store/transferDialogStore';

export function useConflictChoice() {
    const openConflictChoice = useTransferDialogStore((s) => s.openConflictChoice);

    return async function conflictChoice(options) {
        return openConflictChoice(options);
    };
}