// src/components/Navigate/LocalAceCodeManager/Toolbar/ToolbarTextBtn.jsx
function ToolbarTextBtn({ label, title, disabled, onClick }) {
    return (
        <button
            onClick={(e) => { e.stopPropagation(); onClick?.(); }}
            onMouseDown={(e) => e.stopPropagation()}
            disabled={disabled}
            title={title}
            className={`no-drag px-2 h-6 flex items-center justify-center rounded text-xs transition-colors flex-shrink-0 whitespace-nowrap ${
                disabled
                    ? 'text-[var(--cm-toolbar-btn-disabled)] cursor-not-allowed'
                    : 'text-[var(--cm-toolbar-btn-text)] hover:text-[var(--cm-toolbar-btn-hover-text)] hover:bg-[var(--cm-toolbar-btn-hover-bg)]'
            }`}
        >
            {label}
        </button>
    );
}

export default ToolbarTextBtn;