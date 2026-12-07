// src/components/MiddlePanel/SoftwareManager/common/EmptyState.jsx
import { useTranslation } from 'react-i18next';

function EmptyState({ icon = '📭', title, desc = '', action = null, loading = false }) {
    const { t } = useTranslation();
    const resolvedTitle = title || t('softwareEmpty.noData');
    const isLoading = loading;

    return (
        <div className="flex-1 flex items-center justify-center p-6 select-none">
            <div className="text-center flex flex-col items-center">
                
                {isLoading ? (
                    // 🔥 标准通用转圈动画（Tailwind 原生，非常流畅）
                    <svg 
                        className="animate-spin h-7 w-7 text-[#4a90d9] mb-3" 
                        viewBox="0 0 24 24" 
                        fill="none" 
                        xmlns="http://www.w3.org/2000/svg"
                    >
                        <circle 
                            className="opacity-20" 
                            cx="12" cy="12" r="10" 
                            stroke="currentColor" 
                            strokeWidth="4" 
                        />
                        <path 
                            className="opacity-80" 
                            fill="currentColor" 
                            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" 
                        />
                    </svg>
                ) : (
                    // 非加载状态：展示原来的图标
                    <div className="text-4xl mb-3 text-[#d0d0d0]">{icon}</div>
                )}
                
                <div className="text-sm text-[#666666]">{resolvedTitle}</div>
                {desc && <div className="text-xs text-[#999999] mt-1">{desc}</div>}
                {action && <div className="mt-4">{action}</div>}
            </div>
        </div>
    );
}

export default EmptyState;