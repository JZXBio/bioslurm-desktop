// src/hooks/useEditorClipboardToast.js
// 代码编辑器复制/剪切后的轻提示：Ctrl/Cmd+C/X、原生复制事件、
// 以及自定义右键菜单的复制都走同一套提示；keydown 与 copy 事件做短时间去重。
import { useCallback, useEffect, useRef } from 'react';
import i18n from '../i18n';

export default function useEditorClipboardToast({ containerRef, getSelectedText, pushToast }) {
    const lastToastAtRef = useRef(0);

    const notify = useCallback((kind) => {
        const now = Date.now();
        if (now - lastToastAtRef.current < 220) return;
        lastToastAtRef.current = now;
        const key = kind === 'cut' ? 'codeEditorStatusBar.cutDone' : 'codeEditorStatusBar.copied';
        pushToast?.(i18n.t(key), 'success');
    }, [pushToast]);

    const hasSelection = useCallback(() => {
        try {
            return String(getSelectedText?.() || '').length > 0;
        } catch (_) {
            return false;
        }
    }, [getSelectedText]);

    useEffect(() => {
        const el = containerRef?.current;
        if (!el || !pushToast) return undefined;

        const onCopy = () => {
            if (hasSelection()) notify('copy');
        };
        const onCut = () => {
            if (hasSelection()) notify('cut');
        };
        const onKeyDown = (e) => {
            if (e.altKey || e.shiftKey) return;
            if (!(e.ctrlKey || e.metaKey)) return;
            const key = String(e.key || '').toLowerCase();
            if (key !== 'c' && key !== 'x') return;
            if (!hasSelection()) return;
            notify(key === 'x' ? 'cut' : 'copy');
        };

        el.addEventListener('copy', onCopy, true);
        el.addEventListener('cut', onCut, true);
        el.addEventListener('keydown', onKeyDown, true);
        return () => {
            el.removeEventListener('copy', onCopy, true);
            el.removeEventListener('cut', onCut, true);
            el.removeEventListener('keydown', onKeyDown, true);
        };
    }, [containerRef, hasSelection, notify, pushToast]);

    return {
        notifyCopy: useCallback(() => notify('copy'), [notify]),
        notifyCut: useCallback(() => notify('cut'), [notify]),
    };
}
