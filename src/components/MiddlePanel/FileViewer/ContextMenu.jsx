// src/components/MiddlePanel/FileViewer/ContextMenu.jsx
import { useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

export function CopyToast({ message, type = 'success' }) {
    if (!message) return null;
    return (
        <div className="absolute inset-0 pointer-events-none z-[99999] flex items-center justify-center">
            <div
                className="px-4 py-2 rounded-lg shadow-2xl text-sm bg-black/75 text-white"
                style={{ backdropFilter: 'blur(4px)' }}
            >
                {type === 'success' ? '✅ ' : '❌ '}
                {message}
            </div>
        </div>
    );
}

export default function ContextMenu({ x, y, canCopy, isImage, onCopy, onRefresh, onClose }) {
    const { t } = useTranslation();
    const menuRef = useRef(null);

    useEffect(() => {
        const handleDown = (e) => {
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            onClose();
        };
        const handleKey = (e) => { if (e.key === 'Escape') onClose(); };
        const handleScroll = () => onClose();
        const handleResize = () => onClose();

        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', handleDown, true);
            document.addEventListener('keydown', handleKey, true);
            window.addEventListener('scroll', handleScroll, true);
            window.addEventListener('resize', handleResize);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', handleDown, true);
            document.removeEventListener('keydown', handleKey, true);
            window.removeEventListener('scroll', handleScroll, true);
            window.removeEventListener('resize', handleResize);
        };
    }, [onClose]);

    const menuWidth = 160;
    const menuHeight = 72;
    let left = x;
    let top = y;
    if (left + menuWidth > window.innerWidth - 8) left = window.innerWidth - menuWidth - 8;
    if (top + menuHeight > window.innerHeight - 8) top = window.innerHeight - menuHeight - 8;
    if (left < 8) left = 8;
    if (top < 8) top = 8;

    return (
        <div
            ref={menuRef}
            data-portal="true"
            className="fixed bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
            style={{ left, top, minWidth: `${menuWidth}px`, zIndex: 999999, boxShadow: '0 10px 40px rgba(0,0,0,0.25)' }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
        >
            <button
                onClick={(e) => { e.stopPropagation(); if (!canCopy) return; onCopy(); onClose(); }}
                disabled={!canCopy}
                className={`w-full text-left px-3 py-1.5 text-[13px] transition-colors flex items-center gap-2 ${
                    canCopy ? 'text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer' : 'text-[#bbbbbb] cursor-not-allowed'
                }`}
            >
                <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                    <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                </span>
                <span className="flex-1 min-w-0">{isImage ? t('fileViewerMore.copyImage') : t('fileViewerMore.copy')}</span>
            </button>

            <div className="border-t border-[#d0d0d0] my-0" />

            <button
                onClick={(e) => { e.stopPropagation(); onRefresh(); onClose(); }}
                className="w-full text-left px-3 py-1.5 text-[13px] transition-colors flex items-center gap-2 text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer"
            >
                <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                    <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" /><path d="M13.5 2.5V5.5H10.5" />
                    </svg>
                </span>
                <span className="flex-1 min-w-0">{t('fileViewerMore.refresh')}</span>
            </button>
        </div>
    );
}