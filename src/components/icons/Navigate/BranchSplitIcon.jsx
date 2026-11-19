function BranchSplitIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" stroke="currentColor" strokeWidth="120" strokeLinecap="round" strokeLinejoin="round">
                <path d="M64 512H250" />
                <path d="M250 512C420 512 460 280 650 280H820" />
                <path d="M250 512C420 512 460 744 650 744H820" />
            </g>
            <path d="M780 170L990 280L780 390Z" fill="currentColor" />
            <path d="M780 634L990 744L780 854Z" fill="currentColor" />
        </svg>
    );
}

export default BranchSplitIcon;
