// src/components/icons/ContextMenu/CopyIcon.jsx
function CopyIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="130 150 700 700"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path
                d="M334.5 704.5V331.4H191v499.8h499.9V704.5H386.3z"
                fill="#3E88C8"
            />
            <path
                d="M386.3 204.7V652.8h448.1V204.7z"
                fill="#3E88C8"
            />
        </svg>
    );
}

export default CopyIcon;