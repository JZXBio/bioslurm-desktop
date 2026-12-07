// src/components/MiddlePanel/CommandHistory/CommandHistoryList.jsx
import React from 'react';
import CommandHistoryItem from './CommandHistoryItem';
import { useTranslation } from 'react-i18next';

function CommandHistoryList({ commands, loading }) {
    const { t } = useTranslation();
    if (loading) {
        return (
            <div className="flex items-center justify-center flex-1 text-[#888888] text-sm">
                <svg className="animate-spin h-5 w-5 mr-2 text-[#4a90d9]" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                {t('commandHistory.loading')}
            </div>
        );
    }

    if (!commands || commands.length === 0) {
        return (
            <div className="flex items-center justify-center flex-1 text-[#888888] text-sm">
                <div className="text-center">
                    <div className="text-4xl mb-2">📭</div>
                    <p>{t('commandHistory.noRecords')}</p>
                    <p className="text-xs text-[#aaaaaa] mt-1">{t('commandHistory.autoHint')}</p>
                </div>
            </div>
        );
    }

    return (
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {commands.map((record, idx) => (
                <CommandHistoryItem
                    key={`${record.__kind}_${record.id || idx}`}
                    record={record}
                />
            ))}
        </div>
    );
}

export default CommandHistoryList;