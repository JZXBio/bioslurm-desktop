// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/hooks/useSplitLayout.js
import { useState, useEffect, useRef, useCallback } from 'react';

export const DIVIDER_HEIGHT = 8;

export function useSplitLayout({ bodyRef, portalTarget }) {
    // 🔥 直接使用像素（px）状态保存上方命令区的高度
    const [topHeight, setTopHeight] = useState(260); 
    const isDraggingRef = useRef(false);
    const startYRef = useRef(0);
    const startHeightRef = useRef(0);

    // 如果容器高度发生变化，自动修复一下超出的情况
    useEffect(() => {
        if (!bodyRef.current) return;
        const observer = new ResizeObserver(() => {
            if (!bodyRef.current) return;
            const containerHeight = bodyRef.current.getBoundingClientRect().height;
            if (containerHeight > 0) {
                const maxH = Math.max(100, containerHeight - 120 - DIVIDER_HEIGHT);
                setTopHeight(prev => Math.min(prev, maxH));
            }
        });
        observer.observe(bodyRef.current);
        return () => observer.disconnect();
    }, [bodyRef]);

    const handleSplitMouseDown = useCallback((e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        
        isDraggingRef.current = true;
        startYRef.current = e.clientY;
        startHeightRef.current = topHeight;
        
        document.body.style.cursor = 'row-resize';
        document.body.style.userSelect = 'none';
        
        const onMouseMove = (ev) => {
            if (!isDraggingRef.current) return;
            const dy = ev.clientY - startYRef.current;
            let newHeight = startHeightRef.current + dy;
            
            const containerHeight = bodyRef.current ? bodyRef.current.getBoundingClientRect().height : 800;
            const maxH = Math.max(100, containerHeight - 120 - DIVIDER_HEIGHT);
            
            if (newHeight < 100) newHeight = 100;
            if (newHeight > maxH) newHeight = maxH;
            
            setTopHeight(newHeight);
        };

        const onMouseUp = () => {
            isDraggingRef.current = false;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            document.removeEventListener('mousemove', onMouseMove);
            document.removeEventListener('mouseup', onMouseUp);
        };

        document.addEventListener('mousemove', onMouseMove);
        document.addEventListener('mouseup', onMouseUp);
    }, [topHeight, bodyRef]);

    // 返回五列布局的宽高给外部使用（为了不让你改其他列宽代码，保留部分兼容返回）
    return {
        topHeight,
        handleSplitMouseDown,
        // 下方的列宽相关如果不需要拖拽，给个默认假数据防止报错
        leftColWidth: 240,
        handleLeftColMouseDown: () => {},
        quadTopRatio: 0.5,
        quadTopH: '50%',
        handleQuadRowDrag: () => {},
    };
}