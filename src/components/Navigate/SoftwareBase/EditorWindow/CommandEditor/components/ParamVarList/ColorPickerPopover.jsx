// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/ColorPickerPopover.jsx
import { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import i18n from '../../../../../../../i18n';
import { createPortal } from 'react-dom';
import { normalizeColor, colorToCss } from '../../utils';

const PALETTE_W = 220;
const PALETTE_H = 160;
const SATURATION = 95;
const L_MAX = 60;
const L_MIN = 10;
const L_SPAN = L_MAX - L_MIN;

function ColorPickerPopover({ anchorRect, color, onChange, onClose }) {
    const rootRef = useRef(null);
    const paletteRef = useRef(null);
    const [dragging, setDragging] = useState(false);
    const rafRef = useRef(null);
    const pendingRef = useRef(null);

    // 🔥 始终保存最新 color，关闭时传给外部
    const latestRef = useRef(color);
    useEffect(() => {
        latestRef.current = color;
    }, [color]);

    const cur = useMemo(() => normalizeColor(color), [color]);
    const curCss = useMemo(() => colorToCss(cur), [cur]);

    const popW = PALETTE_W + 24;
    const popH = PALETTE_H + 90;

    const { left, top } = useMemo(() => {
        let x = anchorRect.right + 8;
        let y = anchorRect.top;
        if (typeof window !== 'undefined') {
            if (x + popW > window.innerWidth - 8) {
                x = Math.max(8, anchorRect.left - popW - 8);
            }
            if (y + popH > window.innerHeight - 8) {
                y = Math.max(8, window.innerHeight - popH - 8);
            }
        }
        return { left: x, top: y };
    }, [anchorRect, popW, popH]);

    useEffect(() => {
        const onDown = (e) => {
            const target = e.target;
            if (!target) return;

            if (rootRef.current && rootRef.current.contains(target)) return;

            // 🔥 排除触发按钮（色块），避免“关闭→再打开→提交”循环
            if (target instanceof Element && target.closest('[data-color-swatch="true"]')) {
                return;
            }

            onClose?.(latestRef.current);
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
        };
    }, [onClose]);

    const flush = useCallback(() => {
        rafRef.current = null;
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (pending) {
            latestRef.current = pending;
            onChange?.(pending);
        }
    }, [onChange]);

    const schedule = useCallback((next) => {
        pendingRef.current = next;
        if (rafRef.current) return;
        rafRef.current = requestAnimationFrame(flush);
    }, [flush]);

    const applyFromEvent = useCallback((clientX, clientY) => {
        const el = paletteRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        const x = Math.max(0, Math.min(r.width, clientX - r.left));
        const y = Math.max(0, Math.min(r.height, clientY - r.top));
        const h = (x / r.width) * 360;
        const l = L_MAX - (y / r.height) * L_SPAN;
        schedule({ h, s: SATURATION, l });
    }, [schedule]);

    const onPaletteMouseDown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        setDragging(true);
        applyFromEvent(e.clientX, e.clientY);
    };

    useEffect(() => {
        if (!dragging) return;
        const onMove = (e) => applyFromEvent(e.clientX, e.clientY);
        const onUp = () => setDragging(false);
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        return () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
    }, [dragging, applyFromEvent]);

    useEffect(() => {
        return () => {
            if (rafRef.current) {
                cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
            }
        };
    }, []);

    const cursorH = dragging && pendingRef.current ? pendingRef.current.h : cur.h;
    const cursorL = dragging && pendingRef.current ? pendingRef.current.l : cur.l;
    const cursorX = (cursorH / 360) * 100;
    const cursorY = ((L_MAX - cursorL) / L_SPAN) * 100;

    const paletteBg =
        'linear-gradient(to right,' +
        ' hsl(0 95% 50%), hsl(60 95% 50%), hsl(120 95% 50%),' +
        ' hsl(180 95% 50%), hsl(240 95% 50%), hsl(300 95% 50%),' +
        ' hsl(360 95% 50%))';

    const overlay =
        'linear-gradient(to bottom,' +
        ' rgba(255,255,255,0.55) 0%,' +
        ' rgba(255,255,255,0) 40%,' +
        ' rgba(0,0,0,0) 60%,' +
        ' rgba(0,0,0,0.85) 100%)';

    return createPortal(
        <div
            ref={rootRef}
            data-portal="true"
            className="fixed z-[200000] bg-[#2d2d30] border border-[#3d3d3d]
                       rounded shadow-2xl p-2 select-none"
            style={{ left, top, width: popW }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
        >
            <div
                ref={paletteRef}
                onMouseDown={onPaletteMouseDown}
                style={{
                    position: 'relative',
                    width: PALETTE_W,
                    height: PALETTE_H,
                    background: paletteBg,
                    cursor: 'crosshair',
                    overflow: 'hidden',
                    border: '1px solid #111',
                }}
            >
                <div style={{
                    position: 'absolute', inset: 0,
                    background: overlay,
                    pointerEvents: 'none',
                }} />
                <div style={{
                    position: 'absolute',
                    left: `${cursorX}%`,
                    top: `${cursorY}%`,
                    width: 10, height: 10,
                    transform: 'translate(-50%, -50%)',
                    borderRadius: '50%',
                    border: '2px solid #fff',
                    boxShadow: '0 0 0 1px #000, 0 0 4px rgba(0,0,0,0.6)',
                    background: curCss,
                    pointerEvents: 'none',
                }} />
            </div>

            <div className="flex items-center gap-2 mt-2 text-[11px] text-gray-300">
                <span
                    className="inline-block flex-shrink-0"
                    style={{
                        width: 16, height: 16,
                        background: curCss,
                        border: '1px solid #111',
                    }}
                    title={i18n.t('paramVarList.preview')}
                />
                <span className="font-mono flex-1 min-w-0 truncate">
                    H {Math.round(cursorH)}° · S {SATURATION}% · L {Math.round(cursorL)}%
                </span>
                <button
                    onClick={() => onClose?.(latestRef.current)}
                    className="flex-shrink-0 px-2 py-0.5 rounded
                               bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300
                               text-[11px] transition-colors"
                >
                    {i18n.t('paramVarList.close')}
                </button>
            </div>
        </div>,
        document.body
    );
}

export default ColorPickerPopover;