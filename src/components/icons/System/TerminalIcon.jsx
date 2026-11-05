// src/components/icons/System/TerminalIcon.jsx
function TerminalIcon({ className = "w-4 h-4", ...props }) {
    return (
        <svg
            viewBox="0 0 1024 1024"
            className={className}
            xmlns="http://www.w3.org/2000/svg"
            {...props}
        >
            <path d="M962.377143 1024H61.622857C27.611429 1024 0 989.44 0 946.651429V77.348571C0 34.56 27.611429 0 61.622857 0H961.828571C995.84 0 1024 34.56 1024 77.165714v869.485715c0 42.788571-27.611429 77.348571-61.622857 77.348571z" fill="#36435C" />
            <path d="M128 127.268571h768v769.645715H128z" fill="#36435C" />
            <path d="M313.051429 673.097143l-66.377143-66.377143 103.68-103.68-103.68-104.411429 66.377143-66.925714 170.605714 170.605714z m192.914285-74.788572h271.36v93.988572H505.965714z" fill="#FFFFFF" />
        </svg>
    );
}

export default TerminalIcon;