// src/components/Navigate/softwareBase/shared/InlineClearButton.jsx
import { useEffect, useRef, useState } from 'react';
import i18n from '../../../../i18n';

/**
 * 行内「清空」按钮：
 *   - 一个垃圾桶图标，hover 时在下方浮出文字
 *   - 第一次点击变成「确认清空？」状态（2.5s 后自动取消）
 *   - 再点一次才真正清空
 */
export default function InlineClearButton({
    onClear,
    label = i18n.t('sharedUi.clear'),
    confirmLabel = i18n.t('sharedUi.confirmClear'),
    visible = true,
}) {
    const [armed, setArmed] = useState(false);
    const timerRef = useRef(null);

    useEffect(() => () => {
        if (timerRef.current) clearTimeout(timerRef.current);
    }, []);

    useEffect(() => {
        if (!visible) setArmed(false);
    }, [visible]);

    if (!visible) return null;

    const handleClick = (e) => {
        e.stopPropagation();
        if (!armed) {
            setArmed(true);
            if (timerRef.current) clearTimeout(timerRef.current);
            timerRef.current = setTimeout(() => setArmed(false), 2500);
            return;
        }
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = null;
        setArmed(false);
        onClear?.();
    };

    return (
        <button
            type="button"
            onClick={handleClick}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`group relative flex items-center justify-center h-4 transition-colors ${
                armed ? 'text-[#b03030]' : 'text-[#9a9a9a] hover:text-[#b03030]'
            }`}
            title={armed ? confirmLabel : label}
        >
            {armed ? (
                <span className="text-[10px] leading-none px-1.5 py-0.5 rounded bg-red-600 text-white whitespace-nowrap">
                    {confirmLabel}
                </span>
            ) : (
                <>
                    <svg
                        viewBox="0 0 24 24"
                        width="13"
                        height="13"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                    >
                        <polyline points="3 6 5 6 21 6" />
                        <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                        <path d="M10 11v6M14 11v6" />
                        <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
                    </svg>
                    <span className="absolute right-0 top-full mt-1 hidden group-hover:block whitespace-nowrap bg-[#333]/92 text-white text-[10px] leading-none px-1.5 py-1 rounded shadow-lg z-[1002]">
                        {label}
                    </span>
                </>
            )}
        </button>
    );
}
