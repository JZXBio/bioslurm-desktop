// src/components/icons/Path/RootIcon.jsx
function RootIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path
                d="M864 1024h-704A160.128 160.128 0 0 1 0 864v-704C0 71.744 71.744 0 160 0h704C952.256 0 1024 71.744 1024 160v704c0 88.256-71.744 160-160 160zM160 64C107.072 64 64 107.072 64 160v704c0 52.928 43.072 96 96 96h704c52.928 0 96-43.072 96-96v-704c0-52.928-43.072-96-96-96h-704z m256 768a32.064 32.064 0 0 1-30.4-42.112l192-576a32.064 32.064 0 0 1 60.8 20.224l-192 576A32.128 32.128 0 0 1 416 832z"
                fill="currentColor"
            />
        </svg>
    );
}

export default RootIcon;