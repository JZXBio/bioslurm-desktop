// src/components/icons/System/software_scanner/ModuleIcon.jsx
function ModuleIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <rect x="149" y="149" width="298" height="298" rx="60" fill="#E8A33D" />
            <rect x="576" y="149" width="298" height="298" rx="60" fill="#E8A33D" />
            <rect x="149" y="576" width="298" height="298" rx="60" fill="#E8A33D" />
            <rect x="576" y="576" width="298" height="298" rx="60" fill="#E8A33D" />
        </svg>
    );
}

export default ModuleIcon;