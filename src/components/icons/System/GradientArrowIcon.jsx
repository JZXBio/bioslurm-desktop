import { useId } from 'react';

function GradientArrowIcon({ className = 'w-3.5 h-3.5' }) {
    const gradientId = `bioslurm-arrow-${useId().replace(/:/g, '')}`;

    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
            aria-hidden="true"
        >
            <defs>
                <linearGradient id={gradientId} x1="0%" y1="0%" x2="100%" y2="0%">
                    <stop offset="0%" stopColor="#4a90d9" />
                    <stop offset="50%" stopColor="#a855f7" />
                    <stop offset="100%" stopColor="#f59e0b" />
                    <animate
                        attributeName="x1"
                        values="0%;100%;0%"
                        dur="1.8s"
                        repeatCount="indefinite"
                    />
                    <animate
                        attributeName="x2"
                        values="100%;200%;100%"
                        dur="1.8s"
                        repeatCount="indefinite"
                    />
                </linearGradient>
            </defs>
            <path
                d="M4 12h14M12 6l6 6-6 6"
                stroke={`url(#${gradientId})`}
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

export default GradientArrowIcon;
