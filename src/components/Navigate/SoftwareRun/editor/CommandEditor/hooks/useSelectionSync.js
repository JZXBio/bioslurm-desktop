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

    const applySelectionOffsets = useCallback((start, end) => {
        const safeStart = Math.max(0, Math.min(Number(start) || 0, (text || '').length));
        const safeEnd = Math.max(safeStart, Math.min(Number(end) || safeStart, (text || '').length));
        setSelectionState({ start: safeStart, end: safeEnd, active: true });
        const validSingle = validateSingleField({ text: text || '', start: safeStart, end: safeEnd, lines });
        const validArgGroup = validateArgGroup({ text: text || '', start: safeStart, end: safeEnd, lines, tags });
        setSelectionInfo({ start: safeStart, end: safeEnd, validSingle, validArgGroup });
    }, [text, tags, lines]);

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
        // 双击选词由 TokenEditor 统一处理，避免这里先改隐藏选区导致工具栏状态不同步。
        if (e.detail === 2) return;
        startDragSelectionTracking();
    }, [startDragSelectionTracking]);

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
        applySelectionOffsets,
    };
}