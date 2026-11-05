// src/components/icons/ContextMenu/BlockUnfoldIcon.jsx
function BlockUnfoldIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 16 16"
            className={className}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            {/* 上面两条横线 = 外层块 */}
            <line x1="2" y1="2.5" x2="14" y2="2.5" />
            <line x1="2" y1="5.5" x2="14" y2="5.5" />

            {/* 柄：原 6.5~12 → 8~13.5 */}
            <line x1="8" y1="8" x2="8" y2="13.5" />

            {/* 箭头三角：原 (5,9)(8,12)(11,9) → (5,10.5)(8,13.5)(11,10.5) */}
            <polyline points="5 10.5 8 13.5 11 10.5" />
        </svg>
    );
}

export default BlockUnfoldIcon;