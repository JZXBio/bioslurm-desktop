// src/components/icons/System/PencilIcon.jsx
function PencilIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path
                d="M1024 300.748891l-602.406389 602.406389-300.748891-300.748891 602.406389-602.406389zM0 723.251109l300.748891 300.748891-300.748891 0 0-300.748891z"
                fill="currentColor"
            />
        </svg>
    );
}

export default PencilIcon;
