// src/components/icons/System/software_scanner/SifIcon.jsx
function SifIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <rect x="128" y="213" width="768" height="598" rx="86" fill="#7A5AF8" />
            <rect x="128" y="426" width="768" height="64" fill="#FFFFFF" opacity="0.35" />
            <circle cx="278" cy="320" r="38" fill="#FFFFFF" />
            <path d="M341 597l85 85 171-171" stroke="#FFFFFF" strokeWidth="48" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </svg>
    );
}

export default SifIcon;