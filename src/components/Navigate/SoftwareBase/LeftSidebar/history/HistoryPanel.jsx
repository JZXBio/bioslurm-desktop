// src/components/Navigate/SoftwareBase/history/HistoryPanel.jsx
import HistoryItem from './HistoryItem';
import i18n from '../../../../../i18n';

function HistoryPanel({
    historyGroups,
    onSelect,
    onSelectSegment,
    onRemoveRecord,
}) {
    if (!Array.isArray(historyGroups) || historyGroups.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-8">
                <div className="text-[12px]">{i18n.t('finalUi.noHistory')}</div>
                <div className="text-[11px] text-gray-400 mt-1 text-center px-4">
                    {i18n.t('finalUi.historyHint')}
                </div>
            </div>
        );
    }

    return (
        <div className="h-full flex flex-col">
            <div className="flex-1 overflow-y-auto">
                <div className="flex flex-col">
                    {historyGroups.map((group, gIdx) => {
                        if (!group || !Array.isArray(group.records)) return null;
                        const isLastGroup = gIdx === historyGroups.length - 1;

                        return (
                            <div
                                key={group.rootFlowId || `unknown_${gIdx}`}
                                className={`flex flex-col py-0.5 ${!isLastGroup ? 'border-b border-[#e5e5e5]' : ''}`}
                            >
                                {group.records.map(record => {
                                    if (!record || !Array.isArray(record.path)) return null;
                                    return (
                                        <HistoryItem
                                            key={record.id}
                                            record={record}
                                            onSelect={onSelect}
                                            onSelectSegment={onSelectSegment}
                                            onRemove={onRemoveRecord}
                                        />
                                    );
                                })}
                            </div>
                        );
                    })}
                </div>
            </div>
        </div>
    );
}

export default HistoryPanel;
