function RemoteHostIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            {...props}
        >
            <rect x="3" y="4" width="18" height="6" rx="1.5" />
            <rect x="3" y="14" width="18" height="6" rx="1.5" />
            <circle cx="7" cy="7" r="0.9" fill="currentColor" stroke="none" />
            <circle cx="7" cy="17" r="0.9" fill="currentColor" stroke="none" />
        </svg>
    );
}

export default RemoteHostIcon;
