// src/components/icons/System/software_scanner/PackageIcon.jsx
function PackageIcon({ className = 'w-3.5 h-3.5', ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            preserveAspectRatio="xMidYMid meet"
            aria-hidden="true"
            {...props}
        >
            <path d="M111.304348 310.272h801.391304v567.652174a22.26087 22.26087 0 0 1-22.260869 22.260869H133.565217a22.26087 22.26087 0 0 1-22.260869-22.260869v-567.652174z" fill="#DB913E" />
            <path d="M111.304348 310.272L211.144348 123.102609A22.26087 22.26087 0 0 1 230.800696 111.304348H793.6a22.26087 22.26087 0 0 1 19.656348 11.798261L912.695652 310.294261H111.304348z" fill="#EDB860" />
            <path d="M439.652174 310.272H578.782609v589.913043h-139.130435z" fill="#EDB261" />
            <path d="M439.652174 310.272L464.740174 111.304348h85.704348L578.782609 310.272z" fill="#FACB6F" />
            <path d="M165.220174 210.810435h693.136696l-15.293218-31.232H183.385043z" fill="#FDD473" />
        </svg>
    );
}

export default PackageIcon;
