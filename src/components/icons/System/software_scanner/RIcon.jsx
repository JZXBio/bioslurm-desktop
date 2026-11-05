// src/components/icons/System/software_scanner/RIcon.jsx
function RIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <circle cx="512" cy="512" r="448" fill="#276DC3" />
            <path d="M363 725V299h171c77 0 128 43 128 107s-51 102-128 102H363" stroke="#FFFFFF" strokeWidth="48" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <path d="M469 530l149 195" stroke="#FFFFFF" strokeWidth="48" strokeLinecap="round" fill="none" />
        </svg>
    );
}

export default RIcon;