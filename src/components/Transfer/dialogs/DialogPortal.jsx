// src/components/Transfer/dialogs/DialogPortal.jsx
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

function getDesktopRect() {
    const desktop = document.querySelector('[data-desktop-root="true"]');
    if (!desktop) return null;
    const rect = desktop.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
    };
}

/**
 * Transfer dialogs belong to the virtual desktop, not to the transfer panel:
 * portal them to document.body and place the layer exactly over the desktop
 * area so the dialog is centered in the desktop while remaining above the
 * fixed transfer panel (z-[100000]).
 */
export function DialogPortal({ children }) {
    const [rect, setRect] = useState(() => getDesktopRect());

    useEffect(() => {
        const update = () => {
            const next = getDesktopRect();
            setRect((prev) => {
                if (
                    prev && next
                    && prev.left === next.left
                    && prev.top === next.top
                    && prev.width === next.width
                    && prev.height === next.height
                ) {
                    return prev;
                }
                return next;
            });
        };

        update();
        window.addEventListener('resize', update);
        const desktop = document.querySelector('[data-desktop-root="true"]');
        let observer = null;
        if (desktop && typeof ResizeObserver !== 'undefined') {
            observer = new ResizeObserver(update);
            observer.observe(desktop);
        }
        return () => {
            window.removeEventListener('resize', update);
            if (observer) observer.disconnect();
        };
    }, []);

    if (typeof document === 'undefined') return null;
    const layerStyle = rect
        ? {
            position: 'fixed',
            left: `${rect.left}px`,
            top: `${rect.top}px`,
            width: `${rect.width}px`,
            height: `${rect.height}px`,
        }
        : {
            position: 'fixed',
            inset: 0,
        };

    return createPortal(
        <div
            data-transfer-dialog-layer="true"
            className="z-[100001]"
            style={layerStyle}
        >
            {children}
        </div>,
        document.body
    );
}
