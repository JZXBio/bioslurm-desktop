// src/components/icons/System/UpdateIcon.jsx
function UpdateIcon({ className = 'w-4 h-4', active = false, ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            fill="currentColor"
            className={className}
            aria-hidden="true"
            {...props}
        >
            {/* 圆形底 */}
            <path
                fill={active ? '#FFE3C2' : 'currentColor'}
                opacity={active ? 1 : 0.35}
                d="M512 1024A512 512 0 1 1 512 0a512 512 0 0 1 0 1024z"
            />
            {/* 向上箭头 */}
            <path
                fill={active ? '#F97316' : 'currentColor'}
                d="M614.4 512h163.584a17.088 17.088 0 0 0 12.096-29.12L524.096 216.896a17.088 17.088 0 0 0-24.192 0L233.92 482.88A17.088 17.088 0 0 0 246.016 512H409.6v256c0 9.408 7.68 17.088 17.088 17.088h170.624c9.472 0 17.088-7.68 17.088-17.088V512z"
            />
        </svg>
    );
}

export default UpdateIcon;
