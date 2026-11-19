function RouteSplitIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" strokeWidth="160" strokeLinecap="round" strokeLinejoin="miter">
                <path d="M64 512H360" stroke="currentColor" />
                <path d="M360 512L640 280H820" stroke="currentColor" />
                <path d="M360 512L640 744H820" stroke="#9fc5e8" />
            </g>
            <path d="M730 120L1015 280L730 440Z" fill="currentColor" />
            <path d="M730 584L1015 744L730 904Z" fill="#9fc5e8" />
        </svg>
    );
}

export default RouteSplitIcon;
