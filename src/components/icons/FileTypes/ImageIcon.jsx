// src/components/icons/FileTypes/ImageIcon.jsx
function ImageIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="-30 -19 1050 1055"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path
                d="M713.824 1.312l237.784 237.664v705.144c0 43.216-35.968 78.568-79.92 78.568H152.32c-43.96 0-79.928-35.36-79.928-78.56V79.872c0-43.216 35.968-78.568 79.92-78.568h561.512z"
                fill="#5FC4FA"
            />
            <path
                d="M711.824 1.312l239.784 235.704H791.76c-43.96 0-79.928-35.36-79.928-78.568V1.312z"
                fill="#FFFFFF"
                fillOpacity=".551"
            />
            <path
                d="M650.184 496.936L562.712 655.52 408.512 376 232 696h528zM576 372a36 36 0 1 0 71.984 0.008A36 36 0 0 0 576 372z"
                fill="#FFFFFF"
            />
        </svg>
    );
}

export default ImageIcon;