// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/hooks/useSelectionSync.js
import { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { validateSingleField, validateArgGroup, computeLineInfo } from '../utils';

export function useSelectionSync({ textareaRef, text, tags }) {
    const lines = useMemo(() => computeLineInfo(text || ''), [text]);

    const [selectionState, setSelectionState] = useState({ start: 0, end: 0, active: false });
    const [isFocused, setIsFocused] = useState(false);
    const [selectionInfo, setSelectionInfo] = useState({
        start: 0, end: 0,
        validSingle: false,
        validArgGroup: false,
    });

    const selectionRafRef = useRef(null);
    const dragCleanupRef = useRef(null);

    const syncSelectionFromTextarea = useCallback(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        setSelectionState({ start, end, active: true });
        const validSingle = validateSingleField({ text: text || '', start, end, lines });
        const validArgGroup = validateArgGroup({ text: text || '', start, end, lines, tags });
        setSelectionInfo({ start, end, validSingle, validArgGroup });
    }, [text, tags, lines, textareaRef]);

    const scheduleSelectionSync = useCallback(() => {
        if (selectionRafRef.current) return;
        selectionRafRef.current = requestAnimationFrame(() => {
            selectionRafRef.current = null;
            syncSelectionFromTextarea();
        });
    }, [syncSelectionFromTextarea]);

    const startDragSelectionTracking = useCallback(() => {
        if (dragCleanupRef.current) {
            dragCleanupRef.current();
            dragCleanupRef.current = null;
        }
        const handleMove = () => scheduleSelectionSync();
        const handleUp = () => {
            scheduleSelectionSync();
            if (dragCleanupRef.current) {
                dragCleanupRef.current();
                dragCleanupRef.current = null;
            }
        };
        document.addEventListener('mousemove', handleMove);
        document.addEventListener('mouseup', handleUp);
        dragCleanupRef.current = () => {
            document.removeEventListener('mousemove', handleMove);
            document.removeEventListener('mouseup', handleUp);
        };
        scheduleSelectionSync();
    }, [scheduleSelectionSync]);

    useEffect(() => {
        return () => {
            if (selectionRafRef.current) { cancelAnimationFrame(selectionRafRef.current); selectionRafRef.current = null; }
            if (dragCleanupRef.current) { dragCleanupRef.current(); dragCleanupRef.current = null; }
        };
    }, []);

    const handleMouseDown = useCallback((e) => {
        if (e.detail === 2) {
            e.preventDefault();
            const ta = textareaRef.current;
            if (!ta) return;
            const pos = ta.selectionStart;
            const t = ta.value;
            let pivot = pos;
            if (pivot >= t.length) pivot = t.length - 1;
            if (pivot >= 0 && /\s/.test(t[pivot])) {
                while (pivot >= 0 && /\s/.test(t[pivot])) pivot--;
            }
            if (pivot < 0) { ta.setSelectionRange(pos, pos); scheduleSelectionSync(); return; }
            let start = pivot;
            while (start > 0 && !/\s/.test(t[start - 1])) start--;
            let end = pivot + 1;
            while (end < t.length && !/\s/.test(t[end])) end++;
            ta.setSelectionRange(start, end);
            scheduleSelectionSync();
            return;
        }
        startDragSelectionTracking();
    }, [scheduleSelectionSync, startDragSelectionTracking]);

    const handleSelect = useCallback(() => { scheduleSelectionSync(); }, [scheduleSelectionSync]);
    const handleFocus = useCallback(() => { setIsFocused(true); scheduleSelectionSync(); }, [scheduleSelectionSync]);
    const handleBlur = useCallback(() => { setIsFocused(false); }, []);

    return {
        lines,
        selectionState,
        setSelectionState,
        setSelectionInfo,
        isFocused,
        setIsFocused,
        selectionInfo,
        scheduleSelectionSync,
        handleMouseDown,
        handleSelect,
        handleFocus,
        handleBlur,
    };
}