function RouteSplitIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" stroke="currentColor" strokeWidth="84" strokeLinecap="round" strokeLinejoin="miter">
                <path d="M64 512H360" />
                <path d="M360 512L640 280H820" />
                <path d="M360 512L470 618" />
                <path d="M566 700L640 744H820" />
            </g>
            <path d="M800 205L960 280L800 355Z" fill="currentColor" />
            <path d="M800 669L960 744L800 819Z" fill="currentColor" />
        </svg>
    );
}

export default RouteSplitIcon;
