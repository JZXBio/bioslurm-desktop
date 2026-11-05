// src/components/MiddlePanel/CodeManager/common/CodeEditorToast.jsx
import { memo, useEffect, useState } from 'react';
import useCodeManagerToastStore from '../../../../store/codeManager/codeManagerToastStore';
// ============================================================
// 类型样式
// ============================================================
const TYPE_STYLES = {
    success: 'bg-[#2d4a2d] border-[#4a9d4a] text-[#a8e6a8]',
    error:   'bg-[#4a2d2d] border-[#9d4a4a] text-[#e6a8a8]',
    info:    'bg-[#2d3a4a] border-[#4a7a9d] text-[#a8c8e6]',
    warning: 'bg-[#4a3d2d] border-[#9d7a4a] text-[#e6d0a8]',
};

const TYPE_ICONS = {
    success: '✅',
    error:   '❌',
    info:    'ℹ️',
    warning: '⚠️',
};

// ============================================================
// 固定宽度 + 高度自适应的间距
// ============================================================
const TOAST_WIDTH = 300;
const TOAST_GAP = 8;

// ============================================================
// 单个 toast：外层管位置，内层管淡入淡出
// ============================================================
function ToastItem({ toast }) {
    const type = toast.type || 'success';
    const styleClass = TYPE_STYLES[type] || TYPE_STYLES.info;
    const icon = TYPE_ICONS[type] || 'ℹ️';

    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const raf = requestAnimationFrame(() => setVisible(true));
        const timer = setTimeout(() => setVisible(false), 1800);
        return () => {
            cancelAnimationFrame(raf);
            clearTimeout(timer);
        };
    }, []);

    return (
        <div
            className={`
                px-4 py-2 rounded-lg border shadow-2xl
                flex items-start gap-2
                text-sm font-medium
                select-none
                transition-all duration-200 ease-out
                ${styleClass}
                ${visible ? 'opacity-100 scale-100' : 'opacity-0 scale-90'}
            `}
            style={{
                width: `${TOAST_WIDTH}px`,
                wordBreak: 'break-all',
                whiteSpace: 'normal',
                lineHeight: 1.4,
            }}
        >
            <span className="flex-shrink-0 mt-0.5">{icon}</span>
            <span className="flex-1 min-w-0">{toast.message}</span>
        </div>
    );
}

// ============================================================
// 浮动提示容器
// ============================================================
function CodeEditorToast() {
    const toasts = useCodeManagerToastStore((s) => s.toasts);

    return (
        <div className="absolute inset-0 pointer-events-none z-[9999] flex items-center justify-center">
            <div
                className="flex flex-col items-center"
                style={{ gap: `${TOAST_GAP}px` }}
            >
                {toasts.map((toast) => (
                    <ToastItem key={toast.id} toast={toast} />
                ))}
            </div>
        </div>
    );
}

export default memo(CodeEditorToast);