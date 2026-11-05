// src/components/icons/Path/WinDesktop.jsx
function WinDesktop({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path d="M550.4 825.6h422.4V198.4H51.2v620.8h499.2z" fill="#0078BF" />
            <path d="M550.4 793.6h377.6V230.4H102.4v563.2h448z" fill="#12A6FF" />
            <path d="M550.4 793.6h377.6v-12.8H102.4v12.8h448z" fill="#0A0A0A" />
            <path
                d="M761.6 806.4c-12.8 0-19.2-12.8-19.2-19.2 0-12.8 12.8-19.2 19.2-19.2 12.8 0 19.2 12.8 19.2 19.2 0 12.8-6.4 19.2-19.2 19.2zM185.6 806.4c-12.8 0-19.2-12.8-19.2-19.2 0-12.8 12.8-19.2 19.2-19.2 12.8 0 19.2 12.8 19.2 19.2 0 12.8-6.4 19.2-19.2 19.2zM832 806.4c-12.8 0-19.2-12.8-19.2-19.2 0-12.8 12.8-19.2 19.2-19.2 12.8 0 19.2 12.8 19.2 19.2 6.4 12.8-6.4 19.2-19.2 19.2z"
                fill="#FFFFFF"
            />
        </svg>
    );
}

export default WinDesktop;