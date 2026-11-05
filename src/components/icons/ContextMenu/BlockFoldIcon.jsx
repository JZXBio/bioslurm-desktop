// src/components/icons/ContextMenu/BlockFoldIcon.jsx
function BlockFoldIcon({ className = "w-4 h-4", ...props }) {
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
            {/* 向上箭头 = 往内收（折叠） */}
            <polyline points="5 12 8 9 11 12" />
            <line x1="8" y1="9" x2="8" y2="14.5" />
        </svg>
    );
}

export default BlockFoldIcon;