// src/components/icons/Navigate/LocalCodeIcon.jsx
function LocalCodeIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            width="200"
            height="200"
            {...props}
        >
            <path d="M486.4 134.4L960 64v422.4H486.4v-352z" fill="#90C300" />
            <path d="M64 198.4l358.4-51.2v345.6H64V198.4z" fill="#F8672C" />
            <path d="M486.4 889.6L960 960V550.4H486.4v339.2z" fill="#FFC400" />
            <path d="M64 825.6l358.4 51.2V550.4H64v275.2z" fill="#00B4F2" />

            {/* 🔥 右下角代码符号 */}
            <text
                x="1000"
                y="1000"
                textAnchor="end"
                dominantBaseline="alphabetic"
                fontSize="600"
                fontFamily="Consolas, 'Courier New', monospace"
                fontWeight="1000"
                fill="#0000ff"
                style={{ userSelect: 'none' }}
            >
                {'</>'}
            </text>
        </svg>
    );
}

export default LocalCodeIcon;