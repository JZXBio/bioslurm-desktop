// src/components/Transfer/dialogs/DialogRoot.jsx
import { createContext, useContext } from 'react';

export const TransferDialogRootContext = createContext(null);

export function useTransferDialogRoot() {
    return useContext(TransferDialogRootContext);
}