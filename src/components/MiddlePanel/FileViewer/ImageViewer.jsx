// src/components/MiddlePanel/FileViewer/ImageViewer.jsx
import { useState, useRef, useEffect, useCallback } from 'react';

const MIN_SCALE = 0.02;
const MAX_SCALE = 30;
const WHEEL_ZOOM_FACTOR = 1.3;

export default function ImageViewer({ blobUrl, fileName }) {
    const [scale, setScale] = useState(1);
    const [tx, setTx] = useState(0);
    const [ty, setTy] = useState(0);
    const [imgNatural, setImgNatural] = useState({ w: 0, h: 0 });
    const [wrapSize, setWrapSize] = useState({ w: 0, h: 0 });
    const [isDragging, setIsDragging] = useState(false);

    const wrapRef = useRef(null);
    const imgRef = useRef(null);
    
    const scaleRef = useRef(scale);
    const txRef = useRef(tx);
    const tyRef = useRef(ty);
    const imgNaturalRef = useRef(imgNatural);
    const wrapSizeRef = useRef(wrapSize);
    const hasUserZoomedRef = useRef(false);

    const dragRef = useRef({ active: false, startX: 0, startY: 0, startTx: 0, startTy: 0, moved: false });

    useEffect(() => { scaleRef.current = scale; }, [scale]);
    useEffect(() => { txRef.current = tx; }, [tx]);
    useEffect(() => { tyRef.current = ty; }, [ty]);
    useEffect(() => { imgNaturalRef.current = imgNatural; }, [imgNatural]);
    useEffect(() => { wrapSizeRef.current = wrapSize; }, [wrapSize]);

    // 监听容器尺寸
    useEffect(() => {
        let ro = null; let el = null;
        const handleResize = () => {
            if (!el) return;
            const r = el.getBoundingClientRect();
            setWrapSize(prev => (Math.abs(prev.w - r.width) < 1 && Math.abs(prev.h - r.height) < 1) ? prev : { w: r.width, h: r.height });
        };
        const attach = () => {
            el = wrapRef.current;
            if (!el) return;
            handleResize();
            ro = new ResizeObserver(handleResize);
            ro.observe(el);
        };
        attach();
        return () => ro?.disconnect();
    }, []);

    // 重置
    useEffect(() => {
        setImgNatural({ w: 0, h: 0 });
        setScale(1); setTx(0); setTy(0);
        hasUserZoomedRef.current = false;
    }, [blobUrl]);

    const clampPosition = useCallback((nextTx, nextTy, nextScale) => {
        const cW = wrapSizeRef.current.w; const cH = wrapSizeRef.current.h;
        const nat = imgNaturalRef.current;
        if (!cW || !cH || !nat.w || !nat.h) return { tx: nextTx, ty: nextTy };

        const dispW = nat.w * nextScale; const dispH = nat.h * nextScale;
        let x = nextTx; let y = nextTy;

        if (dispW <= cW) x = (cW - dispW) / 2; else x = Math.max(cW - dispW, Math.min(0, x));
        if (dispH <= cH) y = (cH - dispH) / 2; else y = Math.max(cH - dispH, Math.min(0, y));

        return { tx: x, ty: y };
    }, []);

    // 适应窗口
    useEffect(() => {
        const cW = wrapSize.w; const cH = wrapSize.h;
        const nat = imgNatural;
        if (!cW || !cH || !nat.w || !nat.h) return;

        const containScale = Math.min(cW / nat.w, cH / nat.h);
        let nextScale = scaleRef.current;
        if (!hasUserZoomedRef.current) {
            nextScale = containScale;
            setScale(containScale);
        }
        const dispW = nat.w * nextScale; const dispH = nat.h * nextScale;
        if (dispW <= cW) setTx((cW - dispW) / 2); else setTx(prev => Math.max(cW - dispW, Math.min(0, prev)));
        if (dispH <= cH) setTy((cH - dispH) / 2); else setTy(prev => Math.max(cH - dispH, Math.min(0, prev)));
    }, [imgNatural.w, imgNatural.h, wrapSize.w, wrapSize.h]);

    // Ctrl+滚轮
    useEffect(() => {
        const onWheel = (e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            const container = wrapRef.current;
            if (!container || !container.contains(e.target)) return;
            e.preventDefault(); e.stopPropagation();
            
            const nat = imgNaturalRef.current; if (!nat.w || !nat.h) return;
            const oldScale = scaleRef.current; const oldTx = txRef.current; const oldTy = tyRef.current;
            const factor = e.deltaY > 0 ? (1 / WHEEL_ZOOM_FACTOR) : WHEEL_ZOOM_FACTOR;
            let newScale = oldScale * factor;
            newScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, newScale));
            if (Math.abs(newScale - oldScale) < 1e-6) return;

            const cRect = container.getBoundingClientRect();
            const mx = e.clientX - cRect.left; const my = e.clientY - cRect.top;
            const ratio = newScale / oldScale;
            hasUserZoomedRef.current = true;
            
            const { tx: newTx, ty: newTy } = clampPosition(mx - (mx - oldTx) * ratio, my - (my - oldTy) * ratio, newScale);
            setScale(newScale); setTx(newTx); setTy(newTy);
        };
        document.addEventListener('wheel', onWheel, { passive: false, capture: true });
        return () => document.removeEventListener('wheel', onWheel, { capture: true });
    }, [clampPosition]);

    // 拖拽平移
    const handleMouseDown = (e) => {
        if (e.button !== 0) return;
        const nat = imgNaturalRef.current;
        if (!nat.w || !nat.h) return;
        e.preventDefault(); e.stopPropagation();
        dragRef.current = { active: true, startX: e.clientX, startY: e.clientY, startTx: txRef.current, startTy: tyRef.current, moved: false };
        setIsDragging(true);
    };

    useEffect(() => {
        if (!isDragging) return;
        const onMove = (e) => {
            const d = dragRef.current;
            if (!d.active) return;
            const dx = e.clientX - d.startX; const dy = e.clientY - d.startY;
            if (!d.moved) { if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return; d.moved = true; }
            const { tx: nx, ty: ny } = clampPosition(d.startTx + dx, d.startTy + dy, scaleRef.current);
            setTx(nx); setTy(ny);
        };
        const onUp = () => { dragRef.current.active = false; dragRef.current.moved = false; setIsDragging(false); };
        document.addEventListener('mousemove', onMove); document.addEventListener('mouseup', onUp);
        return () => { document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
    }, [isDragging, clampPosition]);

    const dispW = imgNatural.w * scale; const dispH = imgNatural.h * scale;
    const canDrag = wrapSize.w > 0 && wrapSize.h > 0 && imgNatural.w > 0 && (dispW > wrapSize.w || dispH > wrapSize.h);

    return (
        <div
            ref={wrapRef} className="absolute inset-0 overflow-hidden bg-[#f0f0f0] z-20"
            style={{ cursor: isDragging ? 'grabbing' : (canDrag ? 'grab' : 'default') }}
            onMouseDown={handleMouseDown}
        >
            <img
                ref={imgRef} src={blobUrl} alt={fileName} draggable={false}
                onLoad={(e) => {
                    const img = e.currentTarget;
                    if (img.naturalWidth) setImgNatural({ w: img.naturalWidth, h: img.naturalHeight });
                }}
                className="select-none shadow-md bg-white"
                style={{
                    position: 'absolute', left: 0, top: 0,
                    width: imgNatural.w ? `${imgNatural.w}px` : 'auto',
                    height: imgNatural.h ? `${imgNatural.h}px` : 'auto',
                    maxWidth: 'none', maxHeight: 'none',
                    transform: `translate3d(${tx}px, ${ty}px, 0) scale(${scale})`,
                    transformOrigin: '0 0', willChange: 'transform',
                    pointerEvents: 'none', userSelect: 'none', display: 'block',
                }}
            />
        </div>
    );
}