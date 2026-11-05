// src/components/icons/System/ServerBootIcon.jsx
function ServerBootIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path
                d="M742.4 716.8l-241.4592 307.2L281.6 716.8l219.3408 139.4688L742.4 716.8zM512 0l354.7136 204.8v409.6L512 819.2 157.2864 614.4V204.8L512 0z m153.6 204.8H460.8L358.4 436.6336h88.4224L384 665.6l256-276.1728H546.1504L665.6 204.8z"
                fill="#00AAA6"
            />
        </svg>
    );
}

export default ServerBootIcon;