import { useTranslation } from 'react-i18next';
// src/components/Navigate/softwareBase/MainPanel/ViewToggle.jsx

/**
 * props:
 *   value        'card' | 'list'
 *   onChange     (mode) => void
 */
export default function ViewToggle({ value, onChange }) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center bg-[#e8e8e8] p-0.5 rounded select-none">
            <button
                onClick={() => onChange?.('card')}
                className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                    value === 'card'
                        ? 'bg-white text-[#4a90d9] shadow-sm font-medium'
                        : 'text-[#666] hover:text-[#333]'
                }`}
                title={t('editorCommon.cardMode')}
            >
                {t('editorCommon.card')}
            </button>
            <button
                onClick={() => onChange?.('list')}
                className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                    value === 'list'
                        ? 'bg-white text-[#4a90d9] shadow-sm font-medium'
                        : 'text-[#666] hover:text-[#333]'
                }`}
                title={t('editorCommon.listMode')}
            >
                {t('editorCommon.list')}
            </button>
        </div>
    );
}
