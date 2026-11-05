// src/components/Navigate/softwareBase/shared/dragState.js
// 全局拖拽状态：拖拽期间禁止浮出 hover tooltip（避免挡住/打断拖拽）
import { hideTooltip } from './tooltip';

let dragging = false;
const listeners = new Set();

export function setDragging(value) {
    const next = !!value;
    if (dragging === next) return;
    dragging = next;
    if (next) hideTooltip();
    listeners.forEach((fn) => {
        try {
            fn(next);
        } catch (_) {
            /* ignore */
        }
    });
}

export function isDragging() {
    return dragging;
}

export function onDragStateChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
}
