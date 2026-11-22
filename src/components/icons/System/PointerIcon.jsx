// src/components/icons/System/PointerIcon.jsx
function PointerIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
            {...props}
        >
            <path
                d="M512 64c-248 0-448 200-448 448s200 448 448 448 448-158.4 448-448c0-248-200-448-448-448zM699.2 476.8l-128 57.6 129.6 184c8 11.2 4.8 27.2-6.4 35.2l-27.2 17.6c-11.2 8-25.6 4.8-33.6-6.4l-132.8-180.8-91.2 110.4c-9.6 12.8-19.2 11.2-22.4-4.8l-76.8-425.6c-3.2-16 6.4-22.4 19.2-14.4L702.4 456c14.4 8 12.8 17.6-3.2 20.8z"
                fill="#052f37"
            />
        </svg>
    );
}

export default PointerIcon;
