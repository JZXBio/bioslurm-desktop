// src/components/Navigate/softwareBase/LeftSidebar/QuickUseList.jsx
import { ArrowRightIcon, SoftwareCommandIcon, SoftwareFlowIcon } from '../../../icons/Navigate';
import useQuickUseStore from '../../../../store/quickUseStore';
import EllipsisText from '../shared/EllipsisText';

/**
 * 左侧栏「素材库 · 快速使用」列表。
 * props: onSelect(item)
 */
export default function QuickUseList({ onSelect }) {
    const items = useQuickUseStore((s) => s.items);
    const remove = useQuickUseStore((s) => s.remove);

    if (!Array.isArray(items) || items.length === 0) {
        return (
            <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none py-6 px-3">
                <div className="text-[12px]">还没有快速使用的素材</div>
                <div className="text-[11px] text-gray-400 mt-1 text-center leading-relaxed">
                    在卡片右上角或列表最后一列点星标加入
                </div>
            </div>
        );
    }

    return (
        <div className="h-full overflow-y-auto">
            <div className="flex flex-col py-0.5">
                {items.map((item) => {
                    const Icon = item.kind === 'flow' ? SoftwareFlowIcon : SoftwareCommandIcon;
                    return (
                        <div
                            key={item.key}
                            data-sidebar-row="1"
                            onClick={() => onSelect?.(item)}
                            className="group px-3 py-1.5 flex items-center gap-1.5 cursor-pointer transition-colors hover:bg-black/5"
                        >
                            <span className="flex-shrink-0 flex items-center gap-[1px]" title={item.nodeId ? '内部节点' : undefined}>
                                {item.nodeId && <ArrowRightIcon className="w-2.5 h-2.5" />}
                                <Icon className="w-3 h-3" />
                            </span>
                            <EllipsisText
                                text={item.name}
                                className="flex-1 min-w-0 text-[12px] text-[#333] font-mono"
                            />
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    remove(item.key);
                                }}
                                className="flex-shrink-0 w-4 h-4 flex items-center justify-center rounded text-[10px] opacity-0 group-hover:opacity-100 bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white transition-all"
                                title="从快速使用移除"
                            >
                                ✕
                            </button>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
