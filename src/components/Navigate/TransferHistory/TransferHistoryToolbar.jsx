// src/components/Navigate/TransferHistory/TransferHistoryToolbar.jsx
import SoftwarePanelIcon from '../../icons/System/software_scanner/SoftwarePanelIcon';
import { useTranslation } from 'react-i18next';

function TransferHistoryToolbar({
    stats,
    loading,
    selectedCount,
    totalCount,
    allSelected,
    serverLabel,
    onToggleSelectAll,
    onReload,
    onClearAll,
    onDeleteSelected,
    onClose,
}) {
    const { t } = useTranslation();
    const total = stats.total || 0;

    return (
        <div className="flex items-center justify-between h-9 px-3
                        bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0 select-none">
            {/* 左：标题 + 统计 */}
            <div className="flex items-center gap-2 min-w-0">
                <span className="text-sm font-semibold text-[#333333] flex-shrink-0 flex items-center gap-1.5">
                    <SoftwarePanelIcon className="w-4 h-4" />
                    {t('transferHistory.historyTitle')}
                </span>
                <span
                    className="text-[11px] text-[#888888] truncate max-w-[160px]"
                    title={serverLabel}
                >
                    {serverLabel}
                </span>
                <span className="text-[11px] text-[#888888] flex-shrink-0">
                    {t('transferHistory.total', { count: total })}
                    {stats.hidden > 0 && (
                        <span className="text-[#c47a2a] ml-1">
                            {t('transferHistory.hiddenCount', { count: stats.hidden })}
                        </span>
                    )}
                </span>
                <span className="text-[11px] text-[#2d7a2d] flex-shrink-0">
                    ✅ {stats.success || 0}
                </span>
                <span className="text-[11px] text-[#b03030] flex-shrink-0">
                    ❌ {stats.failed || 0}
                </span>
                <span className="text-[11px] text-[#c47a2a] flex-shrink-0">
                    ⚠️ {stats.partial || 0}
                </span>
                <span className="text-[11px] text-[#888888] flex-shrink-0">
                    ⏹️ {stats.cancelled || 0}
                </span>
            </div>

            {/* 右：操作 */}
            <div className="flex items-center gap-1 flex-shrink-0">
                {totalCount > 0 && (
                    <button
                        onClick={onToggleSelectAll}
                        className={`px-2 h-6 text-[11px] rounded transition-colors ${
                            allSelected
                                ? 'bg-[#4a90d9] text-white'
                                : 'text-[#555555] bg-[#e8e8e8] hover:bg-[#d8d8d8]'
                        }`}
                        title={allSelected ? t('transferHistory.deselectAll') : t('transferHistory.selectAll')}
                    >
                        {allSelected ? t('transferHistory.deselectAll') : t('transferHistory.selectAll')}
                    </button>
                )}

                {selectedCount > 0 && (
                    <button
                        onClick={onDeleteSelected}
                        className="px-2 h-6 text-[11px] rounded
                                   text-white bg-red-600 hover:bg-red-700 transition-colors"
                    >
                        {t('transferHistory.deleteSelectedCount', { count: selectedCount })}
                    </button>
                )}

                <button
                    onClick={onReload}
                    disabled={loading}
                    className={`w-6 h-6 flex items-center justify-center rounded
                               transition-colors ${
                        loading
                            ? 'text-[#bbbbbb] cursor-not-allowed'
                            : 'text-[#666666] hover:text-[#333333] hover:bg-[#d0d0d0]'
                    }`}
                    title={t('transferHistory.refresh')}
                >
                    <svg viewBox="0 0 16 16"
                         className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
                         fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                        <path d="M13.5 2.5V5.5H10.5" />
                    </svg>
                </button>

                <button
                    onClick={onClearAll}
                    disabled={total === 0}
                    className={`px-2 h-6 text-[11px] rounded transition-colors ${
                        total === 0
                            ? 'text-[#bbbbbb] bg-[#e8e8e8] cursor-not-allowed'
                            : 'text-[#b03030] bg-[#f7e6e6] hover:bg-[#f0d6d6]'
                    }`}
                    title={t('transferHistory.clearAllHistory')}
                >
                    {t('transferHistory.clearEmoji')}
                </button>

                <button
                    onClick={onClose}
                    className="w-6 h-6 flex items-center justify-center rounded
                               hover:bg-red-500 hover:text-white text-[#666666]
                               transition-colors"
                    title={t('transferHistory.close')}
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3"
                         stroke="currentColor" strokeWidth="1.5" fill="none">
                        <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                        <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                    </svg>
                </button>
            </div>
        </div>
    );
}

export default TransferHistoryToolbar;