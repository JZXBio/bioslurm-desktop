// src/components/MiddlePanel/desktopSnap.js
//
// 远程服务器页面（桌面内容区）的窗口拖拽吸附判定。
//
// 规则：只看鼠标指针与“远程服务器页面边框”的距离。
// 指针进入页面边框 2cm（CSS 96dpi 下约 75.6px）以内才触发吸附，
// 窗口自身离边界多近都不再作为触发条件；拖到页面外超过 2cm 也不触发。

export const SNAP_EDGE_THRESHOLD = (2 / 2.54) * 96;

export const SNAP_TARGET = {
    NONE: 'none',
    LEFT: 'left',
    RIGHT: 'right',
    MAXIMIZE: 'maximize',
    TOP_LEFT: 'top_left',
    TOP_RIGHT: 'top_right',
    BOTTOM_LEFT: 'bottom_left',
    BOTTOM_RIGHT: 'bottom_right',
    BOTTOM: 'bottom',
};

/**
 * @param {number} mouseX       鼠标 clientX
 * @param {number} mouseY       鼠标 clientY
 * @param {{left:number, top:number, right:number, bottom:number}} parentRect
 *        远程服务器页面内容区的视口坐标
 * @param {number} [taskBarHeight] 底部任务栏高度（任务栏顶部视为可用的下边界）
 */
export function detectSnapTarget(mouseX, mouseY, parentRect, taskBarHeight = 48) {
    const pLeft = parentRect.left;
    const pTop = parentRect.top;
    const pRight = parentRect.right;
    const pBottom = parentRect.bottom - taskBarHeight;

    const availW = pRight - pLeft;
    const availH = pBottom - pTop;
    const edgeThreshold = SNAP_EDGE_THRESHOLD;

    // 指针必须位于“页面范围向外扩 2cm”的区域内；拖到更远的位置不触发。
    const withinPageX = mouseX >= pLeft - edgeThreshold && mouseX <= pRight + edgeThreshold;
    const withinPageY = mouseY >= pTop - edgeThreshold && mouseY <= pBottom + edgeThreshold;
    if (!withinPageX || !withinPageY) return SNAP_TARGET.NONE;

    // 只看鼠标指针是否进入页面边框的 2cm 范围，不再参考窗口自身边缘位置。
    let nearLeft = mouseX <= pLeft + edgeThreshold;
    let nearRight = mouseX >= pRight - edgeThreshold;
    let nearTop = mouseY <= pTop + edgeThreshold;
    let nearBottom = mouseY >= pBottom - edgeThreshold;

    // 指针同时落在两侧/上下阈值内时（例如页面很小），按指针所在半边决定方向。
    if (nearLeft && nearRight) {
        const leftHalf = mouseX < pLeft + availW / 2;
        nearLeft = leftHalf;
        nearRight = !leftHalf;
    }
    if (nearTop && nearBottom) {
        const topHalf = mouseY < pTop + availH / 2;
        nearTop = topHalf;
        nearBottom = !topHalf;
    }

    if (nearLeft && nearTop) return SNAP_TARGET.TOP_LEFT;
    if (nearRight && nearTop) return SNAP_TARGET.TOP_RIGHT;
    if (nearLeft && nearBottom) return SNAP_TARGET.BOTTOM_LEFT;
    if (nearRight && nearBottom) return SNAP_TARGET.BOTTOM_RIGHT;

    if (nearBottom) return SNAP_TARGET.BOTTOM;
    if (nearTop) return SNAP_TARGET.MAXIMIZE;
    if (nearLeft) return SNAP_TARGET.LEFT;
    if (nearRight) return SNAP_TARGET.RIGHT;

    return SNAP_TARGET.NONE;
}
