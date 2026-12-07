// src/components/Navigate/softwareBase/components/LeftSidebar/CreateButtons.jsx
import { FlowFileIcon } from '../../../icons/Function';
import { useTranslation } from 'react-i18next';

export default function CreateButtons({ onCreateCommand, onCreateFlow, onOpenFlowTransfer }) {
    const { t } = useTranslation();
    return (
        <div className="p-2 pb-1 flex gap-1 bg-[#f0f0f0] flex-shrink-0">
            <button
                onClick={onCreateCommand}
                className="flex-1 h-[30px] inline-flex items-center justify-center bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-[12px] transition-colors whitespace-nowrap shadow-sm"
                title={t('softwareBaseUi.newUnit')}
            >
                {t('softwareBaseUi.unitCommand')}
            </button>
            <button
                onClick={onCreateFlow}
                className="flex-1 h-[30px] inline-flex items-center justify-center bg-[#7B61FF] hover:bg-[#6a52e8] text-white rounded text-[12px] transition-colors whitespace-nowrap shadow-sm"
                title={t('softwareBaseUi.newFlow')}
            >
                {t('softwareBaseUi.flowCommand')}
            </button>
            <button
                onClick={onOpenFlowTransfer}
                className="flex-shrink-0 w-9 self-stretch flex items-center justify-center rounded text-[#03a9b5] hover:bg-[#e3e3e3] transition-colors p-0"
                title={t('softwareBaseUi.importExport')}
                aria-label={t('softwareBaseUi.importExport')}
            >
                <FlowFileIcon className="w-6 h-6" />
            </button>
        </div>
    );
}