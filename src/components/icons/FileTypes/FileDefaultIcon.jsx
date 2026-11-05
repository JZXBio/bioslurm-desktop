// src/components/icons/FileTypes/FileDefaultIcon.jsx
function FileDefaultIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg viewBox="-10 -20 1000 1050" className={className}
             xmlns="http://www.w3.org/2000/svg" {...props}>
            <path d="M133.907692 0a63.015385 63.015385 0 0 0-63.015384 63.015385v897.96923a63.015385 63.015385 0 0 0 63.015384 63.015385h740.43077a63.015385 63.015385 0 0 0 63.015384-63.015385V267.815385L669.538462 0H133.907692z" fill="#5A6B7D" />

            <path d="M937.353846 269.690092l-267.815384-1.890461L671.413169 0l265.924923 269.690092z" fill="#7A8694" />
            <path d="M670.483692 268.760615h267.815385v267.815385l-267.815385-267.815385z" fill="#7A8694" fillOpacity=".24" />
        </svg>
    );
}

export default FileDefaultIcon;