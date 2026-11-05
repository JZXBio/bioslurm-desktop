// src/components/icons/Server/FileTableViewIcon.jsx
function FileTableViewIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg viewBox="0 0 1024 1024" className={className} fill="currentColor" {...props}>
            {/* 左侧两个粗方块 */}
            <rect x="62" y="62" width="280" height="280" rx="20" />
            <rect x="62" y="682" width="280" height="280" rx="20" />
            {/* 右侧两条超粗横线 */}
            <rect x="400" y="120" width="560" height="160" rx="16" />
            <rect x="400" y="740" width="560" height="160" rx="16" />
        </svg>
    );
}

export default FileTableViewIcon;