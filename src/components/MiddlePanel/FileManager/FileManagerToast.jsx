// src/components/MiddlePanel/FileManager/FileManagerToast.jsx
import { memo, useEffect, useState } from 'react';
import useFileManagerToastStore from '../../../store/fileManagerToastStore';

// ============================================================
// 类型样式（白色底纹 + 彩色描边/文字）
// ============================================================
const TYPE_STYLES = {
    success: 'bg-white border-[#4a9d4a] text-[#2d7a2d]',
    error:   'bg-white border-[#9d4a4a] text-[#b03030]',
    info:    'bg-white border-[#4a7a9d] text-[#2c5a7a]',
    warning: 'bg-white border-[#c89a3a] text-[#a07420]',
};

const TYPE_ICONS = {
    success: '✅',
    error:   '❌',
    info:    'ℹ️',
    warning: '⚠️',
};

const TOAST_WIDTH = 300;
const TOAST_GAP = 8;

// ============================================================
// 单个 toast：外层管位置，内层管淡入淡出
// ============================================================
function ToastItem({ toast }) {
    const type = toast.type || 'info';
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
//   - 绝对定位在文件管理器窗口正中央
//   - 多个消息向上下两方向挤开
// ============================================================
function FileManagerToast() {
    const toasts = useFileManagerToastStore((s) => s.toasts);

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

export default memo(FileManagerToast);