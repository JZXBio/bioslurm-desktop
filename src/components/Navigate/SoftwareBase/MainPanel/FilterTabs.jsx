// src/components/Navigate/softwareBase/MainPanel/FilterTabs.jsx
import { FILTER_TABS } from '../constants';

/**
 * props:
 *   value       当前过滤 tab（'all' | 'unit' | 'flow' | 'inside-unit' | 'inside-flow'）
 *   onChange    (tab) => void
 */
export default function FilterTabs({ value, onChange }) {
    return (
        <div className="flex items-center gap-0.5 bg-[#e8e8e8] p-0.5 rounded select-none">
            {FILTER_TABS.map((tab) => {
                const isActive = value === tab.value;
                return (
                    <button
                        key={tab.value}
                        onClick={() => onChange?.(tab.value)}
                        className={`px-2.5 py-1 text-[11px] rounded transition-colors whitespace-nowrap ${
                            isActive
                                ? 'bg-white text-[#4a90d9] shadow-sm font-medium'
                                : 'text-[#666] hover:text-[#333] hover:bg-white/50'
                        }`}
                    >
                        {tab.label}
                    </button>
                );
            })}
        </div>
    );
}
