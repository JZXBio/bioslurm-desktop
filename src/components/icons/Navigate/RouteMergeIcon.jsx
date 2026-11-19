function RouteMergeIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" stroke="currentColor" strokeWidth="160" strokeLinecap="round" strokeLinejoin="miter">
                <path d="M64 280H300L560 512H820" />
                <path d="M64 744H300L420 636" />
                <path d="M510 562L560 512" />
            </g>
            <path d="M730 352L1015 512L730 672Z" fill="currentColor" />
        </svg>
    );
}

export default RouteMergeIcon;
