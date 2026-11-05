// src/components/icons/System/software_scanner/SoftwareDiscoveryIcon.jsx
function SoftwareDiscoveryIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <circle cx="448" cy="448" r="256" stroke="#4a90d9" strokeWidth="48" fill="none" />
            <path d="M640 640l213 213" stroke="#4a90d9" strokeWidth="48" strokeLinecap="round" fill="none" />
            <path d="M341 448h213M448 341v213" stroke="#4a90d9" strokeWidth="48" strokeLinecap="round" fill="none" />
        </svg>
    );
}

export default SoftwareDiscoveryIcon;