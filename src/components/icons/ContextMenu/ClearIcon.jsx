// src/components/icons/ContextMenu/ClearIcon.jsx
function ClearIcon({ className = 'w-4 h-4', ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path d="M640 128V0h-256v128H102.4v179.2h25.6L166.4 230.4h691.2l38.4 76.8h25.6V128z m-51.2 0H435.211429V51.2h153.6z" fill="#2069A7" />
            <path d="M179.2 281.6L230.4 1024h563.211429l51.2-742.4z m230.4 563.2H358.4V563.2h51.2z m128 51.2H486.4V512h51.2z m128-51.2H614.4V563.2h51.2z" fill="#73C3EE" />
        </svg>
    );
}

export default ClearIcon;
