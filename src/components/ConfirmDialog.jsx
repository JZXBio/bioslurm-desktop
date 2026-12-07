import { useTranslation } from 'react-i18next';
// src/components/ConfirmDialog.jsx
function ConfirmDialog({ title, message, onConfirm, onCancel }) {
    const { t } = useTranslation();
    return (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-[9998]">
            <div className="bg-[#2d2d30] rounded-lg shadow-2xl w-[400px] p-6">
                <h3 className="text-lg font-semibold text-gray-300 mb-2">{title || t('commonDialogs.confirmTitle')}</h3>
                <p className="text-gray-400 text-sm mb-6">{message}</p>
                <div className="flex gap-3 justify-end">
                    <button
                        onClick={onCancel}
                        className="px-4 py-2 bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded text-sm transition-colors"
                    >
                        {t('commonDialogs.cancel')}
                    </button>
                    <button
                        onClick={onConfirm}
                        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded text-sm transition-colors"
                    >
                        {t('commonDialogs.confirm')}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default ConfirmDialog;