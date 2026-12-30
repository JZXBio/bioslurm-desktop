// src/components/MiddlePanel/DesktopWindow.jsx

import React, { useState, useRef, useEffect, forwardRef, useImperativeHandle, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { SNAP_TARGET, detectSnapTarget as detectSnapTargetForPointer } from './desktopSnap';
import {
    getDevicePixelRatio,
    alignWindowPosition,
    alignWindowRect,
    getSnapWindowRect,
} from './desktopGeometry';

const MIN_WIDTH = 580;
const MIN_HEIGHT = 350;
const TASK_BAR_HEIGHT = 48;
// 标题栏下缘到窗口顶部的兜底偏移：取各窗口里最高的标题栏（FileManager
// 40px）再加 1px 窗口边框。正常情况下会实测 DOM，只有量不到时才使用。
const DEFAULT_TITLEBAR_BOTTOM = 41;

function measureTitleBarBottom(container) {
    if (!container) return DEFAULT_TITLEBAR_BOTTOM;
    const titleBar = container.querySelector('[data-window-titlebar="true"]');
    if (!titleBar) return DEFAULT_TITLEBAR_BOTTOM;
    const titleBarRect = titleBar.getBoundingClientRect();
    if (!(titleBarRect.height > 0)) return DEFAULT_TITLEBAR_BOTTOM;
    const offset = titleBarRect.bottom - container.getBoundingClientRect().top;
    return Number.isFinite(offset) && offset > 0 ? offset : DEFAULT_TITLEBAR_BOTTOM;
}
const DRAG_THRESHOLD = 5;
const RESIZE_BORDER = 6;

const DEFAULT_WIDTH = 800;
const DEFAULT_HEIGHT = 500;

const SNAP_ANIMATION_DURATION = 200;

const DesktopWindow = forwardRef(({
    id,
    title,
    icon,
    children,
    isActive,
    onFocus,
    onClose,
    onMinimize,
    canDuplicate = false,
    onDuplicate,
    isMinimized,
    windowOrderIndex = 0,   // 🔥 用于计算非激活窗口之间的层级
    defaultWidth = 500,
    defaultHeight = 300,
    defaultX = 50,
    defaultY = 50,
}, ref) => {
    const { t } = useTranslation();
    const [position, setPosition] = useState({ x: defaultX, y: defaultY });
    const [size, setSize] = useState({ width: defaultWidth, height: defaultHeight });
    const [isMaximized, setIsMaximized] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
    const [isResizing, setIsResizing] = useState(false);
    const [resizeStart, setResizeStart] = useState({ x: 0, y: 0, width: 0, height: 0 });
    const [resizeDirection, setResizeDirection] = useState('');
    const containerRef = useRef(null);
    const [titleBarMenu, setTitleBarMenu] = useState(null);
    const titleBarMenuRef = useRef(null);

    const [restoreState, setRestoreState] = useState({
        x: defaultX,
        y: defaultY,
        width: defaultWidth,
        height: defaultHeight,
    });
    const restoreStateRef = useRef(restoreState);

    const [snapTarget, setSnapTarget] = useState(SNAP_TARGET.NONE);
    const [snapPreview, setSnapPreview] = useState(null);
    const [isSnapping, setIsSnapping] = useState(false);

    const dragStartRef = useRef({ x: 0, y: 0 });
    const positionRef = useRef(position);
    const sizeRef = useRef(size);
    const snapTargetRef = useRef(SNAP_TARGET.NONE);
    const isSnappingRef = useRef(false);

    const parentRectRef = useRef(null);

    const resizeStartRef = useRef({
        mouseClientX: 0,
        mouseClientY: 0,
        x: 0,
        y: 0,
        width: 0,
        height: 0,
        dir: '',
    });

    useEffect(() => {
        restoreStateRef.current = restoreState;
    }, [restoreState]);

    useEffect(() => {
        positionRef.current = position;
    }, [position]);

    useEffect(() => {
        sizeRef.current = size;
    }, [size]);

    useEffect(() => {
        snapTargetRef.current = snapTarget;
    }, [snapTarget]);

    useEffect(() => {
        isSnappingRef.current = isSnapping;
    }, [isSnapping]);

    const isDraggingRef = useRef(false);
    const isResizingRef = useRef(false);
    const mouseDownXRef = useRef(0);
    const mouseDownYRef = useRef(0);
    const isMaximizedAtMouseDownRef = useRef(false);
    const rafRef = useRef(null);
    const pendingPositionRef = useRef(null);
    const cleaningRef = useRef(false);
    const isDraggingActiveRef = useRef(false);
    // 拖动时标题栏下缘到窗口顶部的距离（含标题栏高度、窗口上边框等），
    // 用于把标题栏下缘限制在任务栏上沿之上。
    const titleBarBottomRef = useRef(DEFAULT_TITLEBAR_BOTTOM);

    const isMaximizedRef = useRef(isMaximized);

    useEffect(() => {
        isMaximizedRef.current = isMaximized;
    }, [isMaximized]);

    useEffect(() => {
        if (isMaximized && containerRef.current) {
            containerRef.current.style.cursor = 'default';
        }
    }, [isMaximized]);

    useEffect(() => {
        if (!isMinimized) {
            const raf = requestAnimationFrame(() => {
                window.dispatchEvent(new CustomEvent('bioslurm-window-restored', {
                    detail: { windowId: id },
                }));
            });
            return () => cancelAnimationFrame(raf);
        }
    }, [isMinimized, id]);

    // ============================================================
    // 🔥 自动最大化检测
    //   改动点：原实现是 requestAnimationFrame 一次就测，父容器
    //   尺寸未稳定时（例如打开大文件被拒绝后 DesktopManager 的
    //   windows 短暂变化、ACE 窗口内容从 loading 变空）容易把
    //   availableHeight 算小，从而误判自动最大化。
    //   现在改为：连续 2 帧父容器宽高一致才认为稳定，再判定。
    // ============================================================
    const hasAutoMaximizedRef = useRef(false);

    useEffect(() => {
        if (hasAutoMaximizedRef.current) return;

        let rafId = null;
        let cancelled = false;

        let lastW = 0;
        let lastH = 0;
        let stableCount = 0;

        const check = () => {
            if (cancelled) return;

            const parent = containerRef.current?.parentElement;
            if (!parent) {
                rafId = requestAnimationFrame(check);
                return;
            }

            const parentRect = parent.getBoundingClientRect();
            const availableWidth = parentRect.width;
            const availableHeight = parentRect.height - TASK_BAR_HEIGHT;

            if (availableWidth <= 0 || availableHeight <= 0) {
                rafId = requestAnimationFrame(check);
                return;
            }

            // 连续 2 帧尺寸一致才认为布局稳定
            if (
                Math.abs(availableWidth - lastW) < 1 &&
                Math.abs(availableHeight - lastH) < 1
            ) {
                stableCount++;
            } else {
                stableCount = 0;
                lastW = availableWidth;
                lastH = availableHeight;
            }

            if (stableCount < 2) {
                rafId = requestAnimationFrame(check);
                return;
            }

            hasAutoMaximizedRef.current = true;

            if (size.width > availableWidth || size.height > availableHeight) {
                const newRestoreState = {
                    x: position.x,
                    y: position.y,
                    width: size.width,
                    height: size.height,
                };
                setRestoreState(newRestoreState);
                restoreStateRef.current = newRestoreState;

                setIsMaximized(true);
                isMaximizedRef.current = true;
            }
        };

        rafId = requestAnimationFrame(check);

        return () => {
            cancelled = true;
            if (rafId !== null) cancelAnimationFrame(rafId);
        };
    }, []);

    useEffect(() => {
        const parent = containerRef.current?.parentElement;
        if (!parent) return;

        const ro = new ResizeObserver(() => {
            // 无操作：最大化窗口由 CSS 铺满
        });
        ro.observe(parent);

        return () => {
            ro.disconnect();
        };
    }, []);

    useImperativeHandle(ref, () => ({
        toggleMaximize: () => {
            toggleMaximize();
        },
        isMaximized: () => isMaximizedRef.current,
        getContainer: () => containerRef.current,
        handleMaximize: () => {
            toggleMaximize();
        },
    }));

    const toggleMaximize = useCallback(() => {
        const currentMaximized = isMaximizedRef.current;

        if (currentMaximized) {
            const rs = restoreStateRef.current;
            const parentRect = containerRef.current?.parentElement?.getBoundingClientRect();
            const restored = parentRect
                ? alignWindowRect(
                    { x: rs.x, y: rs.y, width: rs.width, height: rs.height },
                    parentRect,
                    getDevicePixelRatio(),
                )
                : { x: rs.x, y: rs.y, width: rs.width, height: rs.height };
            setSize({ width: restored.width, height: restored.height });
            setPosition({ x: restored.x, y: restored.y });
            setIsMaximized(false);

            isMaximizedAtMouseDownRef.current = false;
            mouseDownXRef.current = 0;
            mouseDownYRef.current = 0;
        } else {
            const newRestoreState = {
                x: positionRef.current.x,
                y: positionRef.current.y,
                width: sizeRef.current.width,
                height: sizeRef.current.height,
            };
            setRestoreState(newRestoreState);
            restoreStateRef.current = newRestoreState;

            setIsMaximized(true);
        }
    }, []);

    const performSnap = useCallback((target) => {
        const parent = containerRef.current?.parentElement;
        if (!parent) return;
        const parentRect = parent.getBoundingClientRect();

        setIsSnapping(true);
        isSnappingRef.current = true;
        setSnapPreview(null);

        if (!target || target === SNAP_TARGET.NONE) {
            setIsSnapping(false);
            isSnappingRef.current = false;
            return;
        }

        const saveRestore = () => {
            const rs = {
                x: positionRef.current.x,
                y: positionRef.current.y,
                width: sizeRef.current.width,
                height: sizeRef.current.height,
            };
            setRestoreState(rs);
            restoreStateRef.current = rs;
        };

        saveRestore();

        if (target === SNAP_TARGET.MAXIMIZE) {
            setIsMaximized(true);
        } else {
            // 半屏/四分之一屏/底部小窗都按设备像素取整，避免 translate3d 层
            // 落在小数像素上导致文字发虚。
            const rect = getSnapWindowRect(target, parentRect, {
                dpr: getDevicePixelRatio(),
                taskBarHeight: TASK_BAR_HEIGHT,
                defaultWidth: DEFAULT_WIDTH,
                defaultHeight: DEFAULT_HEIGHT,
            });
            if (!rect) {
                setIsSnapping(false);
                isSnappingRef.current = false;
                return;
            }
            setIsMaximized(false);
            setSize({ width: rect.width, height: rect.height });
            setPosition({ x: rect.x, y: rect.y });
        }

        setTimeout(() => {
            setIsSnapping(false);
            isSnappingRef.current = false;
        }, SNAP_ANIMATION_DURATION);
    }, []);

    // 吸附判定放在 ./desktopSnap.js：只看鼠标指针与远程服务器页面边框的距离。
    const detectSnapTarget = useCallback(
        (mouseX, mouseY, parentRect) => detectSnapTargetForPointer(mouseX, mouseY, parentRect, TASK_BAR_HEIGHT),
        [],
    );

    const getSnapPreview = useCallback((target, parentRect) => {
        if (!target || target === SNAP_TARGET.NONE) return null;
        if (target === SNAP_TARGET.MAXIMIZE) {
            return {
                left: parentRect.left,
                top: parentRect.top,
                width: parentRect.width,
                height: parentRect.height - TASK_BAR_HEIGHT,
            };
        }
        const rect = getSnapWindowRect(target, parentRect, {
            dpr: getDevicePixelRatio(),
            taskBarHeight: TASK_BAR_HEIGHT,
            defaultWidth: DEFAULT_WIDTH,
            defaultHeight: DEFAULT_HEIGHT,
        });
        if (!rect) return null;
        return {
            left: parentRect.left + rect.x,
            top: parentRect.top + rect.y,
            width: rect.width,
            height: rect.height,
        };
    }, []);

    const exitMaximizeAndStartDrag = (e) => {
        const parent = containerRef.current?.parentElement;
        if (!parent) return;
        const parentRect = parent.getBoundingClientRect();
        parentRectRef.current = parentRect;
        titleBarBottomRef.current = measureTitleBarBottom(containerRef.current);

        const rs = restoreStateRef.current;
        const restoreWidth = rs.width || defaultWidth;
        const restoreHeight = rs.height || defaultHeight;

        const mouseX = e.clientX - parentRect.left;
        const mouseY = e.clientY - parentRect.top;

        const newX = Math.max(0, Math.min(mouseX - restoreWidth / 2, parentRect.width - restoreWidth));
        const newY = Math.max(0, Math.min(mouseY - 20, parentRect.height - restoreHeight - TASK_BAR_HEIGHT));

        const aligned = alignWindowRect(
            { x: newX, y: newY, width: restoreWidth, height: restoreHeight },
            parentRect,
            getDevicePixelRatio(),
        );

        setSize({ width: aligned.width, height: aligned.height });
        setPosition({ x: aligned.x, y: aligned.y });
        setIsMaximized(false);

        setIsDragging(true);
        isDraggingRef.current = true;
        isDraggingActiveRef.current = true;

        const start = {
            x: e.clientX - parentRect.left - aligned.x,
            y: e.clientY - parentRect.top - aligned.y,
        };
        setDragStart(start);
        dragStartRef.current = start;

        if (!isActive && onFocus) onFocus();
    };

    const isInteractiveElement = (target) => {
        return target.closest('button') ||
               target.closest('input') ||
               target.closest('select') ||
               target.closest('textarea') ||
               target.closest('a') ||
               target.closest('.window-controls') ||
               target.closest('.no-drag') ||
               target.closest('.ag-checkbox') ||
               target.closest('.settings-toggle-btn') ||
               target.closest('.thumb-handle') ||
               target.closest('.scroll-track');
    };

    const isContentArea = (target) => {
        return target.closest('.window-content') !== null;
    };

    const getResizeDirection = (e) => {
        if (!containerRef.current || isMaximizedRef.current) return '';
        const rect = containerRef.current.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        const w = rect.width;
        const h = rect.height;
        const border = RESIZE_BORDER;

        const isLeft = x < border;
        const isRight = x > w - border;
        const isTop = y < border;
        const isBottom = y > h - border;

        if (isTop && isLeft) return 'nw';
        if (isTop && isRight) return 'ne';
        if (isBottom && isLeft) return 'sw';
        if (isBottom && isRight) return 'se';

        if (isTop) return 'n';
        if (isBottom) return 's';
        if (isLeft) return 'w';
        if (isRight) return 'e';
        return '';
    };

    const getCursor = (direction) => {
        switch(direction) {
            case 'n': return 'ns-resize';
            case 's': return 'ns-resize';
            case 'w': return 'ew-resize';
            case 'e': return 'ew-resize';
            case 'nw': return 'nwse-resize';
            case 'se': return 'nwse-resize';
            case 'ne': return 'nesw-resize';
            case 'sw': return 'nesw-resize';
            default: return 'default';
        }
    };

    const handleMouseMoveForCursor = (e) => {
        if (isMaximizedRef.current) {
            if (containerRef.current) {
                containerRef.current.style.cursor = 'default';
            }
            return;
        }

        if (isDragging || isResizing) {
            return;
        }
        if (isContentArea(e.target)) {
            if (containerRef.current) {
                containerRef.current.style.cursor = 'default';
            }
            return;
        }
        const direction = getResizeDirection(e);
        const cursor = getCursor(direction);
        if (containerRef.current) {
            containerRef.current.style.cursor = cursor;
        }
    };

    const handleMouseLeave = () => {
        if (!isDragging && !isResizing && containerRef.current) {
            containerRef.current.style.cursor = 'default';
        }
    };

    const handleResizeMouseDown = (e, direction) => {
        if (e.button !== 0) return;
        if (isMaximizedRef.current) return;

        e.preventDefault();
        e.stopPropagation();

        isResizingRef.current = true;

        const rect = containerRef.current?.getBoundingClientRect();
        if (!rect) return;

        const parent = containerRef.current?.parentElement;
        if (parent) {
            parentRectRef.current = parent.getBoundingClientRect();
        }

        resizeStartRef.current = {
            mouseClientX: e.clientX,
            mouseClientY: e.clientY,
            x: positionRef.current.x,
            y: positionRef.current.y,
            width: sizeRef.current.width,
            height: sizeRef.current.height,
            dir: direction,
        };

        setIsResizing(true);
        setResizeDirection(direction);
        setResizeStart({
            x: rect.left,
            y: rect.top,
            width: rect.width,
            height: rect.height,
        });
    };

    const forceCleanup = useCallback((from = 'unknown') => {
        if (cleaningRef.current) return;
        cleaningRef.current = true;

        isDraggingRef.current = false;
        isResizingRef.current = false;
        isMaximizedAtMouseDownRef.current = false;
        isDraggingActiveRef.current = false;
        setIsDragging(false);
        setIsResizing(false);
        setResizeDirection('');
        setSnapTarget(SNAP_TARGET.NONE);
        snapTargetRef.current = SNAP_TARGET.NONE;
        setSnapPreview(null);
        setIsSnapping(false);
        isSnappingRef.current = false;

        if (rafRef.current) {
            cancelAnimationFrame(rafRef.current);
            rafRef.current = null;
        }
        pendingPositionRef.current = null;
        parentRectRef.current = null;

        resizeStartRef.current = {
            mouseClientX: 0,
            mouseClientY: 0,
            x: 0,
            y: 0,
            width: 0,
            height: 0,
            dir: '',
        };

        if (containerRef.current) {
            containerRef.current.style.cursor = 'default';
        }

        document.body.style.cursor = '';
        document.body.style.userSelect = '';

        cleaningRef.current = false;
    }, []);

    const handleMouseDown = useCallback((e) => {
        if (e.button !== 0) return;

        if (isInteractiveElement(e.target)) {
            return;
        }

        if (!isActive && onFocus) onFocus();

        if (isMaximizedRef.current) {
            mouseDownXRef.current = e.clientX;
            mouseDownYRef.current = e.clientY;
            isMaximizedAtMouseDownRef.current = true;
            titleBarBottomRef.current = measureTitleBarBottom(containerRef.current);
            return;
        }

        const rect = containerRef.current?.getBoundingClientRect();
        if (rect) {
            const parent = containerRef.current?.parentElement;
            if (parent) {
                parentRectRef.current = parent.getBoundingClientRect();
            }
            titleBarBottomRef.current = measureTitleBarBottom(containerRef.current);

            setIsDragging(true);
            isDraggingRef.current = true;
            isDraggingActiveRef.current = true;

            const start = {
                x: e.clientX - rect.left,
                y: e.clientY - rect.top,
            };
            setDragStart(start);
            dragStartRef.current = start;

            setSnapTarget(SNAP_TARGET.NONE);
            snapTargetRef.current = SNAP_TARGET.NONE;
            setSnapPreview(null);
        }
    }, [onFocus, isActive]);

    const handleDoubleClick = useCallback((e) => {
        if (isContentArea(e.target)) {
            return;
        }
        if (isInteractiveElement(e.target)) {
            return;
        }
        toggleMaximize();
    }, [toggleMaximize]);

    const handleWindowClick = useCallback(() => {
        if (!isActive && onFocus) onFocus();
    }, [isActive, onFocus]);

    useEffect(() => {
        const handleGlobalMouseUp = (e) => {
            if (e.button !== 0) return;
            if (
                isDraggingRef.current
                || isResizingRef.current
                || isDraggingActiveRef.current
                || isMaximizedAtMouseDownRef.current
            ) {
                if (isDraggingRef.current) {
                    let target = snapTargetRef.current;
                    if (target === SNAP_TARGET.NONE) {
                        // 鼠标抬起前若没有最后一次 mousemove，仍按指针位置补一次判定。
                        const parent = containerRef.current?.parentElement;
                        if (parent) {
                            const parentRect = parent.getBoundingClientRect();
                            target = detectSnapTarget(e.clientX, e.clientY, parentRect);
                        }
                    }
                    if (target !== SNAP_TARGET.NONE) {
                        // 丢弃吸附前尚未执行的拖动帧，避免它覆盖吸附结果。
                        if (rafRef.current) {
                            cancelAnimationFrame(rafRef.current);
                            rafRef.current = null;
                        }
                        pendingPositionRef.current = null;
                        setSnapTarget(SNAP_TARGET.NONE);
                        snapTargetRef.current = SNAP_TARGET.NONE;
                        performSnap(target);
                        setIsDragging(false);
                        isDraggingRef.current = false;
                        isDraggingActiveRef.current = false;
                        // 从最大化窗口拖出后吸附时也要清掉这个标记，否则下一次
                        // 普通 mousemove 会被误判为继续拖拽。
                        isMaximizedAtMouseDownRef.current = false;
                        mouseDownXRef.current = 0;
                        mouseDownYRef.current = 0;
                        parentRectRef.current = null;
                        return;
                    }
                }

                forceCleanup('mouseup');
            }
        };

        // 用 window 捕获阶段监听，避免鼠标在子元素上松开时被子元素的
        // mouseup 处理器 stopPropagation 后漏掉清理。
        window.addEventListener('mouseup', handleGlobalMouseUp, true);
        window.addEventListener('pointerup', handleGlobalMouseUp, true);

        return () => {
            window.removeEventListener('mouseup', handleGlobalMouseUp, true);
            window.removeEventListener('pointerup', handleGlobalMouseUp, true);
        };
    }, [forceCleanup, performSnap, detectSnapTarget]);

    useEffect(() => {
        const handleBlur = () => {
            if (isDraggingRef.current || isResizingRef.current || isDraggingActiveRef.current) {
                forceCleanup('blur');
            }
        };

        const handleVisibilityChange = () => {
            if (document.hidden && (isDraggingRef.current || isResizingRef.current || isDraggingActiveRef.current)) {
                forceCleanup('visibility');
            }
        };

        window.addEventListener('blur', handleBlur);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            window.removeEventListener('blur', handleBlur);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [forceCleanup]);

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                if (isDraggingRef.current || isResizingRef.current || isMaximizedAtMouseDownRef.current) {
                    forceCleanup('escape');
                }
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [forceCleanup]);

    useEffect(() => {
        const handleMouseMove = (e) => {
            // 鼠标在窗口外松开时 mouseup 可能收不到；如果下一次 mousemove
            // 时左键已经不在了，立即结束拖拽/缩放，避免“松开鼠标后窗口还跟着走”。
            const pointerActive = isDraggingRef.current
                || isResizingRef.current
                || isDraggingActiveRef.current
                || isMaximizedAtMouseDownRef.current;
            if (pointerActive && (e.buttons & 1) === 0) {
                forceCleanup('buttons-released');
                return;
            }

            let parentRect = parentRectRef.current;
            if (!parentRect) {
                const parent = containerRef.current?.parentElement;
                if (!parent) return;
                parentRect = parent.getBoundingClientRect();
                parentRectRef.current = parentRect;
            }

            if (isMaximizedAtMouseDownRef.current && !isDraggingRef.current) {
                const dx = e.clientX - mouseDownXRef.current;
                const dy = e.clientY - mouseDownYRef.current;
                if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
                    exitMaximizeAndStartDrag(e);
                }
                return;
            }

            if (isDraggingRef.current && !isMaximizedRef.current) {
                const start = dragStartRef.current;
                const currentSize = sizeRef.current;

                let newX = e.clientX - parentRect.left - start.x;
                let newY = e.clientY - parentRect.top - start.y;

                const MIN_VISIBLE = 30;

                newX = Math.min(newX, parentRect.width - MIN_VISIBLE);
                const maxLeft = -(currentSize.width - MIN_VISIBLE);
                newX = Math.max(maxLeft, newX);

                // 标题栏下缘不能进入任务栏：窗口顶部最多下移到
                // “任务栏上沿 - 标题栏下缘偏移”。
                const maxTop = Math.max(
                    0,
                    parentRect.height - TASK_BAR_HEIGHT - titleBarBottomRef.current,
                );
                newY = Math.max(0, newY);
                newY = Math.min(newY, maxTop);

                // 对齐到设备像素网格，避免小数坐标让 translate3d 层文字发虚。
                const aligned = alignWindowPosition(
                    newX,
                    newY,
                    parentRect,
                    getDevicePixelRatio(),
                );
                // 取整可能把 y 向上抬过 maxTop，这里按设备像素向下取整后
                // 再夹一次，既保证不出任务栏，也不引入小数像素。
                if (aligned.y > maxTop) {
                    const dpr = getDevicePixelRatio();
                    const maxTopAbs = parentRect.top + maxTop;
                    aligned.y = Math.floor(maxTopAbs * dpr + 1e-6) / dpr - parentRect.top;
                }
                pendingPositionRef.current = aligned;

                if (!rafRef.current) {
                    rafRef.current = requestAnimationFrame(() => {
                        rafRef.current = null;
                        if (pendingPositionRef.current) {
                            setPosition(pendingPositionRef.current);
                            pendingPositionRef.current = null;
                        }
                    });
                }

                if (!isMaximizedRef.current && !isSnappingRef.current) {
                    const target = detectSnapTarget(e.clientX, e.clientY, parentRect);

                    if (target !== snapTargetRef.current) {
                        setSnapTarget(target);
                        snapTargetRef.current = target;
                        if (target !== SNAP_TARGET.NONE) {
                            const preview = getSnapPreview(target, parentRect);
                            setSnapPreview(preview);
                        } else {
                            setSnapPreview(null);
                        }
                    }
                }
                return;
            }

            if (isResizingRef.current && !isMaximizedRef.current) {
                const snap = resizeStartRef.current;
                const dir = snap.dir;

                if (!dir) return;

                const dx = e.clientX - snap.mouseClientX;
                const dy = e.clientY - snap.mouseClientY;

                let newX = snap.x;
                let newY = snap.y;
                let newWidth = snap.width;
                let newHeight = snap.height;

                if (dir.includes('e')) {
                    newWidth = Math.max(MIN_WIDTH, snap.width + dx);
                }
                if (dir.includes('s')) {
                    newHeight = Math.max(MIN_HEIGHT, snap.height + dy);
                }
                if (dir.includes('w')) {
                    const proposedW = snap.width - dx;
                    newWidth = Math.max(MIN_WIDTH, proposedW);
                    newX = snap.x + (snap.width - newWidth);
                }
                if (dir.includes('n')) {
                    const proposedH = snap.height - dy;
                    newHeight = Math.max(MIN_HEIGHT, proposedH);
                    newY = snap.y + (snap.height - newHeight);
                }

                const MIN_VISIBLE = 30;
                newX = Math.max(
                    -(newWidth - MIN_VISIBLE),
                    Math.min(newX, parentRect.width - MIN_VISIBLE)
                );
                newY = Math.max(
                    0,
                    Math.min(newY, parentRect.height - newHeight - TASK_BAR_HEIGHT)
                );

                const aligned = alignWindowRect(
                    { x: newX, y: newY, width: newWidth, height: newHeight },
                    parentRect,
                    getDevicePixelRatio(),
                );

                if (!rafRef.current) {
                    rafRef.current = requestAnimationFrame(() => {
                        rafRef.current = null;
                        setPosition({ x: aligned.x, y: aligned.y });
                        setSize({ width: aligned.width, height: aligned.height });
                    });
                }
                return;
            }
        };

        document.addEventListener('mousemove', handleMouseMove);
        return () => {
            document.removeEventListener('mousemove', handleMouseMove);
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, [detectSnapTarget, getSnapPreview, forceCleanup]);

    const handleContentMouseDown = useCallback((e) => {
        /*if (isInteractiveElement(e.target)) {
            return;
        }*/
        if (!isActive && onFocus) {
            onFocus();
        }
    }, [isActive, onFocus]);

    const handleContentDoubleClick = useCallback((e) => {
        const target = e.target;

        if (target.closest('[data-portal="true"]')) {
            e.stopPropagation();
            e.preventDefault();
            return;
        }

        if (target.closest('.dropdown-container') ||
            target.closest('.taskbar-thumbnail-popup') ||
            target.closest('.column-menu') ||
            target.closest('.file-context-menu') ||
            target.closest('[role="menu"]') ||
            target.closest('.settings-dropdown') ||
            target.closest('.view-settings-dropdown') ||
            target.closest('.settings-toggle-btn')) {
            e.stopPropagation();
            e.preventDefault();
            return;
        }

        if (target.closest('button') ||
            target.closest('input') ||
            target.closest('select') ||
            target.closest('textarea') ||
            target.closest('.no-drag')) {
            return;
        }

        toggleMaximize();
    }, [toggleMaximize]);

    const renderResizeBorders = () => {
        if (isMaximized) return null;

        const border = RESIZE_BORDER;
        const directions = [
            { dir: 'n', style: { top: 0, left: border, right: border, height: border } },
            { dir: 's', style: { bottom: 0, left: border, right: border, height: border } },
            { dir: 'w', style: { left: 0, top: border, bottom: border, width: border } },
            { dir: 'e', style: { right: 0, top: border, bottom: border, width: border } },
            { dir: 'nw', style: { top: 0, left: 0, width: border * 2, height: border * 2 } },
            { dir: 'ne', style: { top: 0, right: 0, width: border * 2, height: border * 2 } },
            { dir: 'sw', style: { bottom: 0, left: 0, width: border * 2, height: border * 2 } },
            { dir: 'se', style: { bottom: 0, right: 0, width: border * 2, height: border * 2 } },
        ];

        return directions.map(({ dir, style }) => (
            <div
                key={dir}
                className="resize-border"
                style={{
                    position: 'absolute',
                    ...style,
                    zIndex: 999,
                    pointerEvents: 'auto',
                    cursor: getCursor(dir),
                }}
                onMouseDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    handleResizeMouseDown(e, dir);
                }}
            />
        ));
    };

    const childrenWithProps = useMemo(() => React.Children.map(children, (child) => {
        if (React.isValidElement(child)) {
            return React.cloneElement(child, {
                onWindowDragStart: handleMouseDown,
                onWindowMinimize: onMinimize,
                onWindowClose: onClose,
                onWindowMaximize: toggleMaximize,
                isWindowActive: isActive,
                isWindowMaximized: isMaximized,
                onWindowDoubleClick: handleDoubleClick,
                onWindowClick: handleWindowClick,
                windowId: id,
                className: 'window-content',
            });
        }
        return child;
    }), [children, isActive, isMaximized, handleMouseDown, toggleMaximize, handleDoubleClick, handleWindowClick, onMinimize, onClose, id]);

    // ============================================================
    // 🔥 最大化样式
    //   改动点：原实现用 position:absolute + top/left/right + bottom
    //   依赖父容器底边。父容器尺寸测量异常时（例如打开大文件被
    //   拒绝后父容器短暂高度不对），bottom 会把窗口撑到 TitleBar
    //   甚至更上面。这里改成：
    //     - 显式测父容器宽高，用 width/height 而不是 right/bottom
    //     - height 用 calc(100% - TASK_BAR_HEIGHT) 兜底
    //     - 加 maxWidth/maxHeight 保护，父容器异常时也不会溢出
    // ============================================================
    const windowStyle = isMaximized
        ? {
            position: 'absolute',
            top: 0,
            left: 0,
            width: '100%',
            height: `calc(100% - ${TASK_BAR_HEIGHT}px)`,
            maxWidth: '100%',
            maxHeight: `calc(100% - ${TASK_BAR_HEIGHT}px)`,
            zIndex: isActive ? 1000 : (50 + windowOrderIndex),
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            border: 'none',
            boxShadow: 'none',
            backgroundColor: '#fafafa',
        }
        : {
            position: 'absolute',
            transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
            // 仅在拖动/缩放期间提示合成器使用 transform 层；停稳后恢复 auto，
            // 让浏览器按对齐后的设备像素重新栅格化文字，避免长时间轻微发虚。
            willChange: (isDragging || isResizing) ? 'transform' : 'auto',
            width: size.width,
            height: size.height,
            minWidth: MIN_WIDTH,
            minHeight: MIN_HEIGHT,
            zIndex: isActive ? 1000 : (50 + windowOrderIndex),
            borderRadius: '0px',
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            border: isActive ? '1px solid #a6a6a6' : '1px solid #e6e6e6',
            boxShadow: isActive
                ? '0 8px 40px rgba(0,0,0,0.25), 0 2px 12px rgba(0,0,0,0.08)'
                : '0 4px 15px rgba(0,0,0,0.08)',
            backgroundColor: '#fafafa',
        };

    const handleTitleBarContextMenu = useCallback((e) => {
        const target = e.target;
        if (!(target instanceof Element)) return;
        // Keep native editing menus for inputs in the titlebar (e.g. file
        // manager search/path) and never hijack an open custom popup.
        if (target.closest('input, textarea, select, [contenteditable="true"]')) return;
        if (target.closest('[role="menu"], [role="dialog"], .dropdown-container, .settings-dropdown, .view-settings-dropdown')) return;

        const inTitleBar = !!target.closest('[data-window-titlebar="true"]');
        const rect = containerRef.current?.getBoundingClientRect();
        const inTopStrip = !!rect && e.clientY >= rect.top && e.clientY <= rect.top + 40;
        if (!inTitleBar && !inTopStrip) return;

        e.preventDefault();
        e.stopPropagation();
        window.dispatchEvent(new CustomEvent('bioslurm-close-file-contextmenu'));
        window.dispatchEvent(new CustomEvent('bioslurm-close-desktop-contextmenu'));
        window.dispatchEvent(new CustomEvent('bioslurm-clear-contextmenu'));
        onFocus?.();

        const menuWidth = 120;
        const menuHeight = canDuplicate ? 80 : 56;
        let x = e.clientX;
        let y = e.clientY;
        if (x + menuWidth > window.innerWidth - 4) x -= menuWidth;
        if (y + menuHeight > window.innerHeight - 4) y -= menuHeight;
        setTitleBarMenu({ x: Math.max(4, x), y: Math.max(4, y) });
    }, [canDuplicate, onFocus]);

    useEffect(() => {
        if (!titleBarMenu) return undefined;
        const handleDismiss = (event) => {
            if (titleBarMenuRef.current && titleBarMenuRef.current.contains(event.target)) return;
            setTitleBarMenu(null);
        };
        const handleKey = (event) => {
            if (event.key === 'Escape') setTitleBarMenu(null);
        };
        // Capture phase so a right-click inside another custom menu (file
        // manager, terminal, ...) that stops propagation still dismisses it.
        document.addEventListener('pointerdown', handleDismiss, true);
        document.addEventListener('mousedown', handleDismiss, true);
        document.addEventListener('contextmenu', handleDismiss, true);
        document.addEventListener('keydown', handleKey, true);
        return () => {
            document.removeEventListener('pointerdown', handleDismiss, true);
            document.removeEventListener('mousedown', handleDismiss, true);
            document.removeEventListener('contextmenu', handleDismiss, true);
            document.removeEventListener('keydown', handleKey, true);
        };
    }, [titleBarMenu]);

    const titleBarMenuPortal = titleBarMenu && createPortal(
        <div
            ref={titleBarMenuRef}
            role="menu"
            data-window-titlebar-menu="true"
            className="fixed bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-xl min-w-[120px] select-none overflow-hidden"
            style={{
                left: titleBarMenu.x,
                top: titleBarMenu.y,
                zIndex: 999999999,
                boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
        >
            <div
                role="menuitem"
                className="px-3 py-1 text-xs text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none flex items-center gap-1.5"
                onClick={() => {
                    setTitleBarMenu(null);
                    onMinimize?.();
                }}
            >
                <svg viewBox="0 0 16 16" className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M3.5 8h9" />
                </svg>
                <span>{t('appShell.minimizeWindow')}</span>
            </div>
            {canDuplicate && (
                <div
                    role="menuitem"
                    className="px-3 py-1 text-xs text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors select-none flex items-center gap-1.5"
                    onClick={() => {
                        setTitleBarMenu(null);
                        onDuplicate?.();
                    }}
                >
                    <svg viewBox="0 0 16 16" className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                        <rect x="5" y="5" width="8" height="8" rx="1" />
                        <path d="M11 5V3.8c0-.4-.3-.8-.8-.8H3.8c-.5 0-.8.3-.8.8v6.4c0 .5.3.8.8.8H5" />
                    </svg>
                    <span>{t('appShell.duplicateWindow')}</span>
                </div>
            )}
            <div
                role="menuitem"
                className="px-3 py-1 text-xs text-red-600 hover:bg-red-600 hover:text-white cursor-pointer transition-colors select-none flex items-center gap-1.5 border-t border-[#d0d0d0]"
                onClick={() => {
                    setTitleBarMenu(null);
                    onClose?.();
                }}
            >
                <svg viewBox="0 0 16 16" className="w-3 h-3 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" />
                </svg>
                <span>{t('appShell.closeWindow')}</span>
            </div>
        </div>,
        document.body
    );

    const previewPortal = snapPreview && !isSnapping && isDragging && createPortal(
        <div
            className="pointer-events-none fixed"
            style={{
                left: snapPreview.left,
                top: snapPreview.top,
                width: snapPreview.width,
                height: snapPreview.height,
                border: '4px solid rgba(74, 144, 217, 0.9)',
                backgroundColor: 'rgba(74, 144, 217, 0.15)',
                borderRadius: '2px',
                zIndex: 999999,
                transition: 'all 0.08s ease',
                boxShadow: '0 0 60px rgba(74, 144, 217, 0.3)',
            }}
        />
    , document.body);

    return (
        <div
            ref={containerRef}
            data-desktop-window="true"
            data-maximized={isMaximized ? 'true' : 'false'}
            data-dragging={isDragging ? 'true' : 'false'}
            style={{
                ...windowStyle,
                display: isMinimized ? 'none' : windowStyle.display,
            }}
            onMouseMove={handleMouseMoveForCursor}
            onMouseLeave={handleMouseLeave}
            onContextMenu={handleTitleBarContextMenu}
        >
            {!isMaximized && !isMinimized && renderResizeBorders()}

            <div
                className="flex-1 overflow-hidden bg-[#fafafa] window-content"
                onMouseDownCapture={handleContentMouseDown}
                onDoubleClick={handleContentDoubleClick}
            >
                {childrenWithProps}
            </div>

            {previewPortal}
            {titleBarMenuPortal}
        </div>
    );
});

DesktopWindow.displayName = 'DesktopWindow';

export default DesktopWindow;
