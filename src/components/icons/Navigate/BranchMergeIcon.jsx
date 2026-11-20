function BranchMergeIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" stroke="currentColor" strokeWidth="160" strokeLinecap="round" strokeLinejoin="round">
                <path d="M64 280H240C430 280 460 512 620 512H820" />
                <path d="M64 744H240C430 744 460 512 620 512" />
            </g>
            <path d="M730 352L1015 512L730 672Z" fill="currentColor" />
        </svg>
    );
}

export default BranchMergeIcon;
