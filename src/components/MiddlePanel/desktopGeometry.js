// src/components/MiddlePanel/desktopGeometry.js
//
// 窗口几何坐标对齐。
//
// 非最大化窗口用 transform: translate3d(...) 定位；只要位置或尺寸落在小数
// 像素上，Chromium 的合成层就会把文字重新采样，表现为“偶尔有点模糊”。
// 最大化窗口走 left/top + 100% 尺寸，不经过 translate 层，所以一直清晰。
//
// 这里把所有窗口位置/尺寸对齐到设备像素网格（DPR=1 时就是整数像素），
// 既是吸附计算也是拖动、缩放、还原时的统一出口。
import { SNAP_TARGET } from './desktopSnap.js';

export function getDevicePixelRatio() {
    if (typeof window === 'undefined') return 1;
    const dpr = Number(window.devicePixelRatio);
    return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

export function snapToDevicePx(value, dpr = 1) {
    const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    return Math.round(value * ratio) / ratio;
}

/**
 * 对齐父容器内的窗口左上角，使窗口在视口中的绝对坐标落在设备像素网格上。
 * 返回相对于父容器的 x/y。
 */
export function alignWindowPosition(x, y, parentRect, dpr = 1) {
    const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    return {
        x: snapToDevicePx(parentRect.left + x, ratio) - parentRect.left,
        y: snapToDevicePx(parentRect.top + y, ratio) - parentRect.top,
    };
}

/**
 * 对齐父容器内窗口的四条边，同时修正可能因小数尺寸造成发虚的宽度/高度。
 * 返回相对于父容器的 x/y/width/height。
 */
export function alignWindowRect(rect, parentRect, dpr = 1) {
    const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
    const left = snapToDevicePx(parentRect.left + rect.x, ratio);
    const top = snapToDevicePx(parentRect.top + rect.y, ratio);
    const right = snapToDevicePx(parentRect.left + rect.x + rect.width, ratio);
    const bottom = snapToDevicePx(parentRect.top + rect.y + rect.height, ratio);
    return {
        x: left - parentRect.left,
        y: top - parentRect.top,
        width: Math.max(0, right - left),
        height: Math.max(0, bottom - top),
    };
}

/**
 * 计算某个吸附目标对应的最终窗口矩形（相对父容器），所有边都在设备像素网格上。
 * 半屏/四分之一屏按实际设备像素拆分，左右或上下两半相加严格等于可用区域，
 * 不会出现 0.5px 尺寸或空隙。
 */
export function getSnapWindowRect(target, parentRect, options = {}) {
    const {
        dpr = 1,
        taskBarHeight = 48,
        defaultWidth = 800,
        defaultHeight = 500,
    } = options;
    const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;

    if (!target || target === SNAP_TARGET.NONE) return null;

    const leftAbs = snapToDevicePx(parentRect.left, ratio);
    const topAbs = snapToDevicePx(parentRect.top, ratio);
    const rightAbs = snapToDevicePx(parentRect.left + parentRect.width, ratio);
    const bottomAbs = snapToDevicePx(parentRect.top + parentRect.height - taskBarHeight, ratio);

    const usableW = Math.max(0, rightAbs - leftAbs);
    const usableH = Math.max(0, bottomAbs - topAbs);
    const totalWDev = Math.round(usableW * ratio);
    const totalHDev = Math.round(usableH * ratio);
    const leftW = Math.floor(totalWDev / 2) / ratio;
    const rightW = (totalWDev - Math.floor(totalWDev / 2)) / ratio;
    const topH = Math.floor(totalHDev / 2) / ratio;
    const bottomH = (totalHDev - Math.floor(totalHDev / 2)) / ratio;

    const relLeft = leftAbs - parentRect.left;
    const relTop = topAbs - parentRect.top;
    const relBottom = bottomAbs - parentRect.top;

    switch (target) {
        case SNAP_TARGET.LEFT:
            return { x: relLeft, y: relTop, width: leftW, height: usableH };
        case SNAP_TARGET.RIGHT:
            return { x: relLeft + leftW, y: relTop, width: rightW, height: usableH };
        case SNAP_TARGET.TOP_LEFT:
            return { x: relLeft, y: relTop, width: leftW, height: topH };
        case SNAP_TARGET.TOP_RIGHT:
            return { x: relLeft + leftW, y: relTop, width: rightW, height: topH };
        case SNAP_TARGET.BOTTOM_LEFT:
            return { x: relLeft, y: relTop + topH, width: leftW, height: bottomH };
        case SNAP_TARGET.BOTTOM_RIGHT:
            return { x: relLeft + leftW, y: relTop + topH, width: rightW, height: bottomH };
        case SNAP_TARGET.BOTTOM: {
            const width = snapToDevicePx(defaultWidth, ratio);
            const height = snapToDevicePx(defaultHeight, ratio);
            const centeredOffset = Math.round(((usableW - width) * ratio) / 2) / ratio;
            return {
                x: Math.max(0, relLeft + centeredOffset),
                y: Math.max(0, relBottom - height - 20),
                width,
                height,
            };
        }
        case SNAP_TARGET.MAXIMIZE:
            return { x: relLeft, y: relTop, width: usableW, height: usableH };
        default:
            return null;
    }
}
