// src/components/icons/System/CodeManagerIcon2.jsx
function CodeManagerIcon2({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 64 64"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            shapeRendering="geometricPrecision"
            {...props}
        >
            <rect x="2" y="2" width="60" height="60" rx="11" fill="#5FC4FA" />
            <path
                d="M23.5 24l-11 8 11 8"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M40.5 24l11 8-11 8"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
            <path
                d="M35 18L29 46"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="3.2"
                strokeLinecap="round"
            />
        </svg>
    );
}

export default CodeManagerIcon2;
