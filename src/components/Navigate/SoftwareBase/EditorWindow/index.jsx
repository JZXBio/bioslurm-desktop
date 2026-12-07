// src/components/Navigate/softwareBase/EditorWindow/index.jsx
import { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import EditorTabBar from './EditorTabBar';
import EditorContent from './EditorContent';

const MIN_W = 760;
const MIN_H = 420;

// 同一次会话内记住上次的窗口位置/大小
let lastRect = null;

function clamp(v, min, max) {
    if (max < min) return min;
    return Math.min(Math.max(v, min), max);
}

const RESIZE_HANDLES = [
    { dir: 'n',  cls: 'top-0 left-3 right-3 h-1.5 cursor-ns-resize' },
    { dir: 's',  cls: 'bottom-0 left-3 right-3 h-1.5 cursor-ns-resize' },
    { dir: 'w',  cls: 'top-3 bottom-3 left-0 w-1.5 cursor-ew-resize' },
    { dir: 'e',  cls: 'top-3 bottom-3 right-0 w-1.5 cursor-ew-resize' },
    { dir: 'nw', cls: 'top-0 left-0 w-3 h-3 cursor-nwse-resize' },
    { dir: 'ne', cls: 'top-0 right-0 w-3 h-3 cursor-nesw-resize' },
    { dir: 'sw', cls: 'bottom-0 left-0 w-3 h-3 cursor-nesw-resize' },
    { dir: 'se', cls: 'bottom-0 right-0 w-3 h-3 cursor-nwse-resize' },
];

/**
 * 编辑器浮窗外壳。
 *
 * 🔥 关键点：
 *   1. portal 到「命令流程」工作区根节点（data-sb-workspace-root）里，
 *      页面隐藏 / 切走时编辑器跟着不可见；最大化也只能盖住这个页面。
 *   2. 非最大化时可拖动（标题栏左侧手柄）、四边 + 四角可缩放。
 *   3. 最大化 = 当前页面铺满（完全盖住命令流程页面内容）。
 */
export default function EditorWindow({
    tabs,
    activeTabId,
    onSelectTab,
    onCloseTab,
    highlightSaveTabId,
    onTabNameChange,
    onTabSaved,
    minimized,
    maximized,
    onMinimize,
    onToggleMaximize,
    visible = true,
    onCloseWindow,
    onTabDirtyChange,
    onOpenSegment,
    onTabDraftChange,
    hostRef,
}) {
    const [host, setHost] = useState(null);
    const [offset, setOffset] = useState({ x: 0, y: 0 });
    const [hostSize, setHostSize] = useState({ w: 0, h: 0 });
    const [rect, setRect] = useState(null);

    // 🔥 编辑器属于「命令流程」页面：
    //    portal 到窗口根节点（data-sb-window-root），所以页面隐藏时编辑器一起隐藏；
    //    坐标仍按页面内容区（data-sb-workspace-root）计算，最大化时铺满整个窗口（连标题栏一起盖住）。
    useEffect(() => {
        if (!visible) return;
        // 用页面自己的 ref 作为 portal 宿主，绝不全局 query 第一个窗口：
        // 软件接口窗口也有 data-sb-window-root，全局查询会把编辑器挂错窗口。
        const page = hostRef?.current || document.querySelector('[data-sb-workspace-root]');
        setHost(page || document.body);
        setOffset({ x: 0, y: 0 });
    }, [visible, hostRef]);

    const isBody = host === document.body;

    useEffect(() => {
        if (!host || !visible) return undefined;
        const measure = () => {
            if (host === document.body) {
                setHostSize({ w: window.innerWidth, h: window.innerHeight });
            } else {
                setHostSize({ w: host.clientWidth, h: host.clientHeight });
            }
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [host, visible]);

    useEffect(() => {
        if (rect || !hostSize.w || !hostSize.h) return;
        if (lastRect && lastRect.w <= hostSize.w && lastRect.h <= hostSize.h) {
            setRect({
                ...lastRect,
                x: clamp(lastRect.x, 0, hostSize.w - lastRect.w),
                y: clamp(lastRect.y, 0, hostSize.h - 40),
            });
            return;
        }
        const w = Math.min(1300, Math.max(MIN_W, hostSize.w - 40));
        const h = Math.min(Math.max(MIN_H, Math.round(hostSize.h * 0.9)), hostSize.h - 16);
        setRect({
            x: Math.max(8, Math.round((hostSize.w - w) / 2)),
            y: Math.max(8, Math.round((hostSize.h - h) / 2)),
            w,
            h,
        });
    }, [hostSize, rect]);

    useEffect(() => {
        if (rect && !maximized) lastRect = rect;
    }, [rect, maximized]);

    // 拖动时先只用 transform 跟随，松手才写回 rect，避免每帧整棵编辑器重渲染
    const wrapperRef = useRef(null);
    const lastPosRef = useRef(null);

    // 拖动：移动超过阈值才算拖拽；全屏状态下一拖就先退出全屏，再继续跟随鼠标
    // 窗口标题栏下沿相对宿主的高度：最大化 / 拖拽都不应超过这里
    // 页面隐藏时测量会得到 0，用缓存保持上一次有效值，避免重新显示时跳一下
    const titleBarInsetRef = useRef(0);
    const getTitleBarInset = useCallback(() => {
        try {
            if (!host || !host.querySelector) return titleBarInsetRef.current;
            const bar = host.querySelector('[data-sb-titlebar-slot]');
            if (!bar) return titleBarInsetRef.current;
            const hr = host.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const inset = Math.max(0, Math.round(br.bottom - hr.top));
            if (inset > 0) titleBarInsetRef.current = inset;
            return inset > 0 ? inset : titleBarInsetRef.current;
        } catch (_) {
            return titleBarInsetRef.current;
        }
    }, [host]);

    const startDrag = useCallback((e) => {
        if (!rect || e.button !== 0) return;
        e.preventDefault();
        const sx = e.clientX;
        const sy = e.clientY;
        let started = false;
        let orig = { ...rect };

        let layoutSettled = false;
        const settle = () => { layoutSettled = true; };

        const begin = () => {
            started = true;
            document.body.style.userSelect = 'none';
            document.body.style.cursor = 'move';

            if (maximized) {
                const base = (lastRect && lastRect.w <= hostSize.w && lastRect.h <= hostSize.h)
                    ? lastRect
                    : { w: Math.min(1300, hostSize.w - 40), h: Math.min(Math.round(hostSize.h * 0.9), hostSize.h - 16) };
                // 让鼠标在还原后的标题栏上保持相同相对位置
                // 最大化时 rect 还是旧的浮窗位置，必须用窗口真实的屏幕矩形换算
                const wr = wrapperRef.current?.getBoundingClientRect?.();
                const srcRect = wr && wr.width > 0
                    ? { x: wr.left, y: wr.top, w: wr.width, h: wr.height }
                    : { x: 0, y: 0, w: hostSize.w, h: hostSize.h };
                const rx = (sx - srcRect.x) / Math.max(1, srcRect.w);
                const ry = (sy - srcRect.y) / Math.max(1, srcRect.h);
                // rect 是相对宿主的坐标，实际渲染位置是 rect + offset，这里要减掉 offset
                // 不按宿主高度夹取：直接跟随鼠标，松手时再做可见性夹取
                const minTop = getTitleBarInset();
                const parentRect = host && host.getBoundingClientRect
                    ? host.getBoundingClientRect()
                    : { left: 0, top: 0, width: hostSize.w, height: hostSize.h };
                // 统一换成父容器坐标
                const mouseX = sx - parentRect.left;
                const mouseY = sy - parentRect.top;
                orig = {
                    x: clamp(mouseX - rx * base.w, 0, Math.max(0, hostSize.w - base.w)),
                    y: clamp(mouseY - ry * base.h, minTop, Math.max(minTop, hostSize.h - 40)),
                    w: base.w,
                    h: base.h,
                };
                onToggleMaximize?.();
                setRect(orig);
                // 等 React 把还原后的位置渲染出来，再切到 transform 跟随
                requestAnimationFrame(settle);
            }
        };

        let fromMaximized = false;
        const onMove = (ev) => {
            if (!started) {
                if (Math.abs(ev.clientX - sx) < 3 && Math.abs(ev.clientY - sy) < 3) return;
                fromMaximized = !!maximized;
                begin();
            }
            const x = clamp(orig.x + ev.clientX - sx, 0, hostSize.w - 120);
            const y = clamp(orig.y + ev.clientY - sy, 0, hostSize.h - 40);
            lastPosRef.current = { x, y };

            // 从全屏还原的第一帧布局还没更新，先按状态走；之后用 transform
            if (fromMaximized && !layoutSettled) {
                setRect((r) => (r ? { ...r, x, y } : r));
                return;
            }
            if (wrapperRef.current) {
                wrapperRef.current.style.transform = `translate(${x - orig.x}px, ${y - orig.y}px)`;
            }
        };
        const onUp = () => {
            document.body.style.userSelect = '';
            document.body.style.cursor = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);

            const el = wrapperRef.current;
            if (el) el.style.transform = '';
            const p = lastPosRef.current;
            lastPosRef.current = null;
            if (started && p) {
                const minTop = getTitleBarInset();
                const clamped = {
                    x: clamp(p.x, 0, Math.max(0, hostSize.w - 80)),
                    y: clamp(p.y, minTop, Math.max(minTop, hostSize.h - 40)),
                };
                setRect((r) => (r ? { ...r, x: clamped.x, y: clamped.y } : r));
            }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    }, [rect, maximized, hostSize, onToggleMaximize, offset, host, getTitleBarInset]);

    // 缩放（四边 + 四角）
    const startResize = useCallback((dir) => (e) => {
        if (maximized || !rect || e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        const sx = e.clientX;
        const sy = e.clientY;
        const orig = { ...rect };
        const latest = { ...orig };
        let frame = 0;
        const apply = () => {
            frame = 0;
            const el = wrapperRef.current;
            if (!el) return;
            el.style.left = `${latest.x}px`;
            el.style.top = `${latest.y}px`;
            el.style.width = `${latest.w}px`;
            el.style.height = `${latest.h}px`;
        };
        document.body.style.userSelect = 'none';
        const onMove = (ev) => {
            const dx = ev.clientX - sx;
            const dy = ev.clientY - sy;
            let { x, y, w, h } = orig;
            if (dir.includes('e')) w = orig.w + dx;
            if (dir.includes('s')) h = orig.h + dy;
            if (dir.includes('w')) { w = orig.w - dx; x = orig.x + dx; }
            if (dir.includes('n')) { h = orig.h - dy; y = orig.y + dy; }
            if (w < MIN_W) { if (dir.includes('w')) x = orig.x + orig.w - MIN_W; w = MIN_W; }
            if (h < MIN_H) { if (dir.includes('n')) y = orig.y + orig.h - MIN_H; h = MIN_H; }
            if (x < 0) { w += x; x = 0; }
            if (y < 0) { h += y; y = 0; }
            w = clamp(w, MIN_W, hostSize.w - x);
            h = clamp(h, MIN_H, hostSize.h - y);
            latest.x = x;
            latest.y = y;
            latest.w = w;
            latest.h = h;
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setRect({ x: latest.x, y: latest.y, w: latest.w, h: latest.h });
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    }, [rect, maximized, hostSize]);

    if (!host) return null;
    if (!tabs || tabs.length === 0) return null;
    if (!rect) return null;

    const titleBarInset = getTitleBarInset();

    const boxStyle = maximized
        ? {
            position: isBody ? 'fixed' : 'absolute',
            top: titleBarInset,
            left: 0,
            right: 0,
            bottom: 0,
            zIndex: 80000,
        }
        : {
            position: isBody ? 'fixed' : 'absolute',
            left: rect.x,
            top: rect.y,
            width: rect.w,
            height: rect.h,
            zIndex: 80000,
        };

    return createPortal(
        <div
            ref={wrapperRef}
            style={{ ...boxStyle, display: (visible && !minimized) ? undefined : 'none' }}
            className="flex"
        >
            <div data-editor-window="1" className="relative flex flex-col w-full h-full bg-[#ececec] border border-[#b8b8b8] shadow-2xl overflow-hidden">
                <EditorTabBar
                    tabs={tabs}
                    activeTabId={activeTabId}
                    onSelectTab={onSelectTab}
                    onCloseTab={onCloseTab}
                    onMinimize={onMinimize}
                    onToggleMaximize={onToggleMaximize}
                    maximized={maximized}
                    onCloseWindow={onCloseWindow}
                    onDragStart={startDrag}
                    onToggleBarMaximize={onToggleMaximize}
                    onOpenSegment={onOpenSegment}
                />

                <EditorContent
                    tabs={tabs}
                    activeTabId={activeTabId}
                    highlightSaveTabId={highlightSaveTabId}
                    onTabNameChange={onTabNameChange}
                    onTabSaved={onTabSaved}
                    onCloseTab={onCloseTab}
                    onTabDirtyChange={onTabDirtyChange}
                    onTabDraftChange={onTabDraftChange}
                />

                {!maximized && RESIZE_HANDLES.map((h) => (
                    <div
                        key={h.dir}
                        onMouseDown={startResize(h.dir)}
                        className={`absolute z-20 ${h.cls}`}
                    />
                ))}
            </div>
        </div>,
        host
    );
}
