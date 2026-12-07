import i18n from '../../../../i18n';
// src/components/Navigate/softwareBase/shared/QuickUseButton.jsx

/**
 * 「加入快速使用」星标按钮。
 * active=true 时是实心星（已在素材库里）。
 */
export default function QuickUseButton({ active = false, onClick, title, size = 14, className = '' }) {
    return (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                onClick?.(e);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className={`flex items-center justify-center rounded transition-colors ${
                active
                    ? 'text-[#e8a33d] hover:text-[#c98a2b]'
                    : 'text-[#bbbbbb] hover:text-[#e8a33d]'
            } ${className}`}
            style={{ width: size + 8, height: size + 8 }}
            title={title || (active ? i18n.t('finalUi.removeQuick') : i18n.t('finalUi.addQuick'))}
        >
            <svg
                viewBox="0 0 24 24"
                width={size}
                height={size}
                fill={active ? 'currentColor' : 'none'}
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
            >
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
            </svg>
        </button>
    );
}
