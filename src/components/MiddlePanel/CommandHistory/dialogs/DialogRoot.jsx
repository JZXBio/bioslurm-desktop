// src/components/MiddlePanel/CommandHistory/dialogs/DialogRoot.jsx
import { createContext, useContext } from 'react';

export const CommandHistoryDialogRootContext = createContext(null);

export function useCommandHistoryDialogRoot() {
    return useContext(CommandHistoryDialogRootContext);
}