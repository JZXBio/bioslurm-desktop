// src/components/icons/ContextMenu/PasteIcon.jsx
function PasteIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1331 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            {/* 🔥 箭头：指向左 */}
            <path
                d="M0 512L600 1024V0z"
                fill="#31BBC4"
            />

            {/* 🔥 三个等宽方块，间隙 40，紧跟在箭头右侧 */}
            <path
                d="M640 716.8h180V307.2h-180zM860 716.8h180V307.2h-180zM1080 716.8h180V307.2h-180z"
                fill="#31BBC4"
            />
        </svg>
    );
}

export default PasteIcon;