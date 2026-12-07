// src/components/Navigate/softwareBase/shared/EmptyState.jsx
import { EmptyStateIcon } from '../../../icons/Navigate';
import i18n from '../../../../i18n';

export default function EmptyState() {
    return (
        <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none">
            <EmptyStateIcon className="w-16 h-16 mb-3" />
            <div className="text-base">{i18n.t('finalUi.noContent')}</div>
        </div>
    );
}