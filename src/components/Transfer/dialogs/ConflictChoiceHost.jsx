// src/components/Transfer/dialogs/ConflictChoiceHost.jsx
import useTransferDialogStore from '../../../store/transferDialogStore';
import ConflictChoiceDialog from './ConflictChoiceDialog';

export function ConflictChoiceHost() {
    const state = useTransferDialogStore((s) => s.conflictChoiceState);
    const close = useTransferDialogStore((s) => s.closeConflictChoice);

    if (!state) return null;

    return (
        <ConflictChoiceDialog
            isOpen={!!state.isOpen}
            conflicts={state.conflicts}
            action={state.action}
            targetPath={state.targetPath}
            onConfirm={(choice) => close(choice)}
            onCancel={() => close(null)}
        />
    );
}
