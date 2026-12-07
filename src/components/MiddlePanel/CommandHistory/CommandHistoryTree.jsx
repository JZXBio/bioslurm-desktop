// src/components/MiddlePanel/CommandHistory/CommandHistoryTree.jsx
import React from 'react';
import CommandHistoryTreeNode from './CommandHistoryTreeNode';
import { useTranslation } from 'react-i18next';

function CommandHistoryTree({
    tree,
    loading,
    expandedBoots,
    selectedBootId,
    selectedSessionId,
    onToggleBoot,
    onSelectBoot,
    onSelectSession,
    onClearSelection,
}) {
    const { t } = useTranslation();
    if (loading) {
        return (
            <div className="flex items-center justify-center h-32 text-[#888888] text-xs">
                <svg className="animate-spin h-4 w-4 mr-2 text-[#4a90d9]" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                {t('commandHistory.loading')}
            </div>
        );
    }

    if (!tree || tree.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-40 text-[#888888] text-xs px-4">
                <div className="text-3xl mb-2">📭</div>
                <div className="text-center leading-relaxed">
                    {t('commandHistory.noRecords')}
                    <br />
                    <span className="text-[10px] text-[#aaaaaa]">
                        {t('commandHistory.autoHint')}
                    </span>
                </div>
            </div>
        );
    }

    // 🔥 当前是否有任何选中项
    const hasAnySelection = !!selectedBootId;

    return (
        <div className="py-2">
            {/* 全部记录 */}
            <div
                className={`flex items-center gap-2 px-3 py-1.5 mx-2 rounded cursor-pointer transition-colors ${
                    !selectedBootId
                        ? 'bg-[#e5f0fa] text-[#1a1a1a]'
                        : 'text-[#555555] hover:bg-[#ececec]'
                }`}
                onClick={onClearSelection}
                title={t('commandHistory.showAll')}
            >
                <span className="text-sm font-medium">{t('commandHistory.allRecords')}</span>
            </div>

            <div className="border-t border-[#e0e0e0] my-2 mx-2" />

            {tree.map((boot) => (
                <CommandHistoryTreeNode
                    key={boot.bootId || boot.bootLabel}
                    boot={boot}
                    isExpanded={expandedBoots.has(boot.bootId)}
                    onToggle={() => onToggleBoot(boot.bootId)}
                    hasAnySelection={hasAnySelection}
                    selectedBootId={selectedBootId}
                    selectedSessionId={selectedSessionId}
                    onSelectBoot={onSelectBoot}
                    onSelectSession={onSelectSession}
                />
            ))}
        </div>
    );
}

export default CommandHistoryTree;