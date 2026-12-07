// src/components/Navigate/SoftwareBase/history/HistoryItem.jsx
import { Fragment, useState, useCallback } from 'react';
import i18n from '../../../../../i18n';
import { SoftwareCommandIcon, SoftwareFlowIcon } from '../../../../icons/Navigate';
import { formatRelativeTime } from '../../utils/time';

function HistoryItem({ record, onSelect, onSelectSegment, onRemove }) {
    const [hovered, setHovered] = useState(false);

    const segs = Array.isArray(record.segments) && record.segments.length > 0
        ? record.segments
        : record.path.map((name, i) => ({
            name,
            nodeId: i === record.path.length - 1 ? record.nodeId : null,
            kind: i === record.path.length - 1 ? record.kind : 'flow',
        }));

    const handleClick = useCallback((e) => {
        if (e.target === e.currentTarget) {
            onSelect?.(record);
        }
    }, [onSelect, record]);

    return (
        <div
            data-sidebar-row="1"
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => setHovered(false)}
            onClick={handleClick}
            className={`px-3 py-2 flex items-start gap-2 transition-colors cursor-pointer ${
                hovered ? 'bg-black/5' : ''
            }`}
        >
            <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1 flex-wrap">
                    {segs.map((seg, i) => {
                        const Icon = seg.kind === 'command' ? SoftwareCommandIcon : SoftwareFlowIcon;
                        const isLast = i === segs.length - 1;
                        // 🔥 当前编辑的这一层统一浅蓝（不再按 command/flow 分浅蓝/浅绿）
                        const topClass = 'bg-[#e6f0fa] border-[#b3cde3]';
                        const parentClass = 'bg-white border-[#e0e0e0] hover:bg-[#f9f9f9]';

                        return (
                            <Fragment key={i}>
                                <span
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onSelectSegment?.(record, i);
                                    }}
                                    className={`flex items-center gap-1 px-1.5 py-0.5 rounded border max-w-[160px] truncate cursor-pointer select-none transition-colors text-black text-[12px] ${
                                        isLast ? topClass : parentClass
                                    }`}
                                    title={`${seg.name}\n${i18n.t('finalUi.openLayerTitle')}`}
                                >
                                    <span
                                        className="flex-shrink-0 flex items-center justify-center"
                                        style={{ width: 12, height: 12 }}
                                    >
                                        <Icon className="w-3 h-3" />
                                    </span>
                                    <span className="truncate font-mono text-black">{seg.name}</span>
                                </span>
                                {!isLast && (
                                    <span
                                        className="flex-shrink-0 text-[#cccccc]"
                                        style={{
                                            width: 0,
                                            height: 0,
                                            borderTop: '3px solid transparent',
                                            borderBottom: '3px solid transparent',
                                            borderLeft: '4px solid currentColor',
                                        }}
                                    />
                                )}
                            </Fragment>
                        );
                    })}
                </div>
            </div>

            <span className="text-[11px] text-gray-400 flex-shrink-0 leading-5">
                {formatRelativeTime(record.at)}
            </span>

            <button
                onClick={(e) => {
                    e.stopPropagation();
                    onRemove?.(record.id);
                }}
                className={`flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[10px] transition-all ${
                    hovered
                        ? 'opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white'
                        : 'opacity-0 pointer-events-none'
                }`}
                title={i18n.t('finalUi.deleteRecord')}
            >
                ✕
            </button>
        </div>
    );
}

export default HistoryItem;