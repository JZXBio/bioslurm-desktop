// src/components/MiddlePanel/CommandHistory/hooks/useToast.js
import useCommandHistoryToastStore from '../../../../store/commandHistoryToastStore';

export function useToast() {
    const pushToast = useCommandHistoryToastStore((s) => s.pushToast);
    return {
        toast: pushToast,
        success: (msg) => pushToast(msg, 'success'),
        error:   (msg) => pushToast(msg, 'error'),
        warning: (msg) => pushToast(msg, 'warning'),
        info:    (msg) => pushToast(msg, 'info'),
    };
}