// src/components/MiddlePanel/FileManager/FileView/useFileSelectionController.js
import { useCallback, useEffect, useMemo, useRef } from 'react';

function sameIds(a, b) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    for (let index = 0; index < a.length; index += 1) {
        if (a[index] !== b[index]) return false;
    }
    return true;
}

export function useFileSelectionController({ files, selectedFiles, setSelectedFiles }) {
    const anchorRef = useRef(null);
    const expectedSelectionRef = useRef([]);
    const filesRef = useRef([]);
    const selectedFilesRef = useRef([]);

    filesRef.current = files || [];
    selectedFilesRef.current = selectedFiles || [];

    const applySelection = useCallback((next) => {
        const value = Array.isArray(next) ? next : [];
        expectedSelectionRef.current = value;
        selectedFilesRef.current = value;
        setSelectedFiles(value);
        return value;
    }, [setSelectedFiles]);

    const handleSelect = useCallback((fileId, event, options = {}) => {
        if (!fileId || !setSelectedFiles) return undefined;

        const ids = (filesRef.current || []).map((file) => file.id);
        if (!ids.includes(fileId)) return undefined;
        const current = Array.isArray(selectedFilesRef.current) ? selectedFilesRef.current : [];
        const isShift = !!event?.shiftKey;
        const isCtrl = !!(event?.ctrlKey || event?.metaKey);
        const fromCheckbox = !!options.fromCheckbox;

        if (isShift) {
            let anchor = anchorRef.current;
            if (!anchor || !ids.includes(anchor)) {
                const visibleSelected = current.filter((id) => ids.includes(id));
                anchor = visibleSelected[visibleSelected.length - 1] || null;
                anchorRef.current = anchor;
            }
            if (!anchor) {
                anchorRef.current = fileId;
                return applySelection([fileId]);
            }

            const fromIndex = ids.indexOf(anchor);
            const toIndex = ids.indexOf(fileId);
            if (fromIndex === -1 || toIndex === -1) {
                anchorRef.current = fileId;
                return applySelection([fileId]);
            }

            const start = Math.min(fromIndex, toIndex);
            const end = Math.max(fromIndex, toIndex);
            const range = ids.slice(start, end + 1);
            let next;
            if (isCtrl) {
                next = [...new Set([...current, ...range])];
            } else if (current.includes(fileId)) {
                const rangeSet = new Set(range);
                next = current.filter((id) => !rangeSet.has(id));
            } else {
                next = [...new Set([...current, ...range])];
            }
            anchorRef.current = fileId;
            return applySelection(next);
        }

        if (isCtrl) {
            // Ctrl 只切换当前项，不改变 Shift 基准
            const next = current.includes(fileId)
                ? current.filter((id) => id !== fileId)
                : [...current, fileId];
            return applySelection(next);
        }

        if (fromCheckbox) {
            const next = current.includes(fileId)
                ? current.filter((id) => id !== fileId)
                : [...current, fileId];
            anchorRef.current = fileId;
            return applySelection(next);
        }

        anchorRef.current = fileId;
        return applySelection([fileId]);
    }, [setSelectedFiles, applySelection]);

    const selectForContextMenu = useCallback((fileId, wasSelected) => {
        const current = Array.isArray(selectedFilesRef.current) ? selectedFilesRef.current : [];
        if (wasSelected) {
            anchorRef.current = fileId;
            expectedSelectionRef.current = current;
            return current;
        }
        anchorRef.current = fileId;
        return applySelection([fileId]);
    }, [applySelection]);

    const clearSelection = useCallback(() => {
        anchorRef.current = null;
        return applySelection([]);
    }, [applySelection]);

    const selectAll = useCallback(() => {
        const next = (filesRef.current || []).map((file) => file.id);
        anchorRef.current = next[next.length - 1] || null;
        return applySelection(next);
    }, [applySelection]);

    const applyBoxSelection = useCallback((selectedIds, { shift = false, additive = false, baseSelection = null } = {}) => {
        const ids = (filesRef.current || []).map((file) => file.id);
        const current = Array.isArray(baseSelection)
            ? baseSelection
            : (Array.isArray(selectedFilesRef.current) ? selectedFilesRef.current : []);
        const boxIds = (Array.isArray(selectedIds) ? selectedIds : []).filter((id) => ids.includes(id));
        let next;

        if (shift) {
            let anchor = anchorRef.current;
            if (!anchor || !ids.includes(anchor)) {
                const visibleSelected = current.filter((id) => ids.includes(id));
                anchor = visibleSelected[visibleSelected.length - 1] || null;
                anchorRef.current = anchor;
            }
            const boxIndices = boxIds.map((id) => ids.indexOf(id)).filter((index) => index !== -1);
            if (anchor && boxIndices.length > 0) {
                const anchorIndex = ids.indexOf(anchor);
                const start = Math.min(anchorIndex, ...boxIndices);
                const end = Math.max(anchorIndex, ...boxIndices);
                const range = ids.slice(start, end + 1);
                next = additive ? [...new Set([...current, ...range])] : range;
            } else {
                next = boxIds;
            }
        } else if (additive) {
            // Ctrl + 圈选：与当前选择做交叉取消
            const boxSet = new Set(boxIds);
            const currentSet = new Set(current);
            next = [
                ...current.filter((id) => !boxSet.has(id)),
                ...boxIds.filter((id) => !currentSet.has(id)),
            ];
        } else {
            next = boxIds;
        }

        anchorRef.current = next[next.length - 1] || null;
        return applySelection(next);
    }, [applySelection]);

    useEffect(() => {
        const current = Array.isArray(selectedFiles) ? selectedFiles : [];
        if (current.length === 0) {
            anchorRef.current = null;
            expectedSelectionRef.current = [];
            return;
        }
        if (sameIds(current, expectedSelectionRef.current)) return;
        anchorRef.current = current[current.length - 1];
        expectedSelectionRef.current = current;
    }, [selectedFiles]);

    return useMemo(() => ({
        handleSelect,
        selectForContextMenu,
        clearSelection,
        selectAll,
        applyBoxSelection,
    }), [handleSelect, selectForContextMenu, clearSelection, selectAll, applyBoxSelection]);
}
