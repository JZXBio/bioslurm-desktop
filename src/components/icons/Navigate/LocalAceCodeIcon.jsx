// src/components/icons/Navigate/LocalAceCodeIcon.jsx
function LocalAceCodeIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 64 64"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <rect x="3" y="3" width="58" height="58" rx="13" fill="#32BCEA" />
            <path
                d="M25 21L14 32l11 11M39 21l11 11-11 11"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="5"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

export default LocalAceCodeIcon;
