function BranchSplitIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg className={className} viewBox="0 0 1024 1024" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...props}>
            <g fill="none" stroke="currentColor" strokeWidth="56" strokeLinecap="round" strokeLinejoin="round">
                <path d="M64 512H250" />
                <path d="M250 512C420 512 460 280 650 280H820" />
                <path d="M250 512C420 512 460 744 650 744H820" />
            </g>
            <path d="M820 230L930 280L820 330Z" fill="currentColor" />
            <path d="M820 694L930 744L820 794Z" fill="currentColor" />
        </svg>
    );
}

export default BranchSplitIcon;
