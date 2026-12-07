import { useTranslation } from 'react-i18next';
import i18n, { LANGUAGES } from '../../i18n';

function LanguageSetting() {
    const { t } = useTranslation();
    const current = LANGUAGES.some((item) => item.code === i18n.language) ? i18n.language : 'zh-CN';

    return (
        <div>
            <h3 className="text-base font-semibold mb-1" style={{ color: '#d4d4d4' }}>
                {t('settings.language.title')}
            </h3>
            <p className="text-xs mb-4" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                {t('settings.language.description')}
            </p>
            <label className="block text-xs mb-1.5" style={{ color: '#b8b8b8' }}>
                {t('settings.language.label')}
            </label>
            <select
                value={current}
                onChange={(event) => i18n.changeLanguage(event.target.value)}
                className="w-full max-w-[320px] rounded border border-[#4a4a4a] bg-[#252526] px-3 py-2 text-sm text-gray-200 outline-none focus:border-[#4a90d9]"
            >
                {LANGUAGES.map((language) => (
                    <option key={language.code} value={language.code}>{language.label}</option>
                ))}
            </select>
        </div>
    );
}

export default LanguageSetting;
