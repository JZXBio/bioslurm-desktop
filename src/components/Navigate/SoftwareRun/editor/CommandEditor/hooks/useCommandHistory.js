// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/hooks/useCommandHistory.js
import { useRef, useCallback } from 'react';
import { HISTORY_MAX } from '../constants';
import { cloneFormData } from '../utils';

function briefSnapshot(s) {
    if (!s) return null;
    return {
        text: JSON.stringify((s.raw_command || '').slice(0, 60)),
        tags: (s.tags || []).map(t => `${t.type}@${t.start}-${t.end}:${t.var_name || ''}`),
        ph: (s.placeholders || []).map(p => `${p.name || '?'}@${p.start}-${p.end}`),
        in: (s.inputList || []).length,
        out: (s.outputList || []).length,
        res: s.resources || null,
    };
}

function isSnapshotEqual(a, b) {
    if (a === b) return true;
    if (!a || !b) return false;

    if ((a.raw_command || '') !== (b.raw_command || '')) return false;

    const at = a.tags || [];
    const bt = b.tags || [];
    if (at.length !== bt.length) return false;
    for (let i = 0; i < at.length; i++) {
        if (!isTagEqual(at[i], bt[i])) return false;
    }

    const ap = a.placeholders || [];
    const bp = b.placeholders || [];
    if (ap.length !== bp.length) return false;
    for (let i = 0; i < ap.length; i++) {
        if (!isPlaceholderEqual(ap[i], bp[i])) return false;
    }

    if (!isListEqual(a.inputList, b.inputList)) return false;
    if (!isListEqual(a.outputList, b.outputList)) return false;

    const as = a.scripts || [];
    const bs = b.scripts || [];
    if (as.length !== bs.length) return false;
    for (let i = 0; i < as.length; i++) {
        const x = as[i] || {};
        const y = bs[i] || {};
        if ((x.id || '') !== (y.id || '')) return false;
        if ((x.name || '') !== (y.name || '')) return false;
        if ((x.content || '') !== (y.content || '')) return false;
    }

    const ar = a.resources || {};
    const br = b.resources || {};
    if ((ar.cpu ?? 1) !== (br.cpu ?? 1)) return false;
    if ((ar.memoryGb ?? 0) !== (br.memoryGb ?? 0)) return false;
    if ((ar.gpu ?? 0) !== (br.gpu ?? 0)) return false;

    return true;
}

function isTagEqual(x, y) {
    if (x === y) return true;
    if (!x || !y) return false;

    const scalarKeys = ['id', 'type', 'start', 'end', 'text', 'var_name', 'note', 'noteMode', 'manual'];
    for (const k of scalarKeys) {
        if ((x[k] ?? null) !== (y[k] ?? null)) return false;
    }

    const xv = x.versionRequirement || {};
    const yv = y.versionRequirement || {};
    if ((xv.mode || 'any') !== (yv.mode || 'any')) return false;
    if ((xv.value || '') !== (yv.value || '')) return false;

    if (x.type === 'param_var') {
        const xd = x.defaultValue || {};
        const yd = y.defaultValue || {};
        if ((xd.text || '') !== (yd.text || '')) return false;
        const xr = xd.ranges || [];
        const yr = yd.ranges || [];
        if (xr.length !== yr.length) return false;
        for (let i = 0; i < xr.length; i++) {
            const a = xr[i] || {};
            const b = yr[i] || {};
            if ((a.name || '') !== (b.name || '')) return false;
            if ((a.start ?? -1) !== (b.start ?? -1)) return false;
            if ((a.end ?? -1) !== (b.end ?? -1)) return false;
        }

        const xo = x.options || [];
        const yo = y.options || [];
        if (xo.length !== yo.length) return false;
        for (let i = 0; i < xo.length; i++) {
            if (String(xo[i]) !== String(yo[i])) return false;
        }
    }

    return true;
}

function isPlaceholderEqual(x, y) {
    if (x === y) return true;
    if (!x || !y) return false;

    if ((x.id || '') !== (y.id || '')) return false;
    if ((x.name || '') !== (y.name || '')) return false;
    if ((x.value || '') !== (y.value || '')) return false;
    if ((x.start ?? -1) !== (y.start ?? -1)) return false;
    if ((x.end ?? -1) !== (y.end ?? -1)) return false;
    if ((x.mode || 'free') !== (y.mode || 'free')) return false;

    const xc = x.color || {};
    const yc = y.color || {};
    if ((xc.h ?? 0) !== (yc.h ?? 0)) return false;
    if ((xc.s ?? 0) !== (yc.s ?? 0)) return false;
    if ((xc.l ?? 0) !== (yc.l ?? 0)) return false;

    const xch = Array.isArray(x.choices) ? x.choices : [];
    const ych = Array.isArray(y.choices) ? y.choices : [];
    if (xch.length !== ych.length) return false;
    for (let i = 0; i < xch.length; i++) {
        if (String(xch[i]) !== String(ych[i])) return false;
    }

    return true;
}

function isListEqual(x, y) {
    const xa = x || [];
    const ya = y || [];
    if (xa.length !== ya.length) return false;
    for (let i = 0; i < xa.length; i++) {
        const a = xa[i] || {};
        const b = ya[i] || {};
        if ((a.type || '') !== (b.type || '')) return false;
        if ((a.value ?? '') !== (b.value ?? '')) return false;
        if ((a.name ?? '') !== (b.name ?? '')) return false;
    }
    return true;
}

export function useCommandHistory(initialFormData, textKey) {
    const historyRef = useRef({
        stack: [cloneFormData(initialFormData)],
        index: 0,
    });

    const formDataRef = useRef(initialFormData);

    // 🔥 syncRef：调用方 setFormData 时同步刷 ref
    const syncRef = useCallback((next) => {
        formDataRef.current = next;
    }, []);

    const pushHistory = useCallback((snapshot) => {
        const h = historyRef.current;
        const before = h.index;
        const beforeLen = h.stack.length;

        h.stack = h.stack.slice(0, h.index + 1);
        // 编辑器全部采用不可变更新，这里直接存引用即可（避免每次深拷贝造成卡顿）
        h.stack.push(snapshot);
        if (h.stack.length > HISTORY_MAX) {
            h.stack = h.stack.slice(h.stack.length - HISTORY_MAX);
        }
        h.index = h.stack.length - 1;

    }, []);

    const pushHistoryIfChanged = useCallback((snapshot) => {
        const h = historyRef.current;
        const top = h.stack[h.index];

        if (top && isSnapshotEqual(top, snapshot)) {
            return;
        }

        h.stack = h.stack.slice(0, h.index + 1);
        // 编辑器全部采用不可变更新，这里直接存引用即可（避免每次深拷贝造成卡顿）
        h.stack.push(snapshot);
        if (h.stack.length > HISTORY_MAX) {
            h.stack = h.stack.slice(h.stack.length - HISTORY_MAX);
        }
        h.index = h.stack.length - 1;
    }, []);

    const applySnapshot = useCallback((snapshot, {
        setFormData,
        prevValueRef,
        setHoveredTagId,
        setEditingArgGroupId,
        setSelectionState,
        setSelectionInfo,
    }) => {
        const cloned = cloneFormData(snapshot);
        setFormData(cloned);
        formDataRef.current = cloned;
        prevValueRef.current = cloned[textKey] || '';
        setHoveredTagId(null);
        setEditingArgGroupId(null);
        setSelectionState({ start: 0, end: 0, active: false });
        setSelectionInfo({ start: 0, end: 0, validSingle: false, validArgGroup: false });
    }, [textKey]);

    const undo = useCallback((applyFn) => {
        const h = historyRef.current;
        if (h.index <= 0) return false;
        h.index--;
        applyFn(h.stack[h.index]);
        return true;
    }, []);

    const redo = useCallback((applyFn) => {
        const h = historyRef.current;
        if (h.index >= h.stack.length - 1) return false;
        h.index++;
        applyFn(h.stack[h.index]);
        return true;
    }, []);

    return {
        historyRef,
        formDataRef,
        syncRef,
        pushHistory,
        pushHistoryIfChanged,
        applySnapshot,
        undo,
        redo,
    };
}