// src/components/MiddlePanel/FileManager/components/IconSizeToast.jsx
import { memo } from 'react';
import i18n from '../../../../i18n';

function IconSizeToast({ visible, value }) {
    if (!visible) return null;

    // 75% ~ 200% 映射到 0% ~ 100%
    const barPercent = Math.max(
        0,
        Math.min(100, ((value - 75) / (200 - 75)) * 100)
    );

    return (
        <div
            className="absolute inset-0 flex items-center justify-center pointer-events-none select-none"
            style={{ zIndex: 9999 }}
        >
            <div
                className="px-6 py-4 rounded-lg shadow-2xl
                           bg-black/75 text-white
                           flex flex-col items-center gap-2"
                style={{
                    minWidth: '140px',
                    backdropFilter: 'blur(4px)',
                }}
            >
                <div className="text-xs text-white/70 tracking-wider">
                    {i18n.t('finalUi.showSize')}
                </div>

                <div className="text-2xl font-semibold tabular-nums">
                    {value}%
                </div>

                <div className="w-full h-1 rounded-full bg-white/20 overflow-hidden mt-1">
                    <div
                        className="h-full bg-[#4a90d9] rounded-full transition-all duration-150"
                        style={{ width: `${barPercent}%` }}
                    />
                </div>
            </div>
        </div>
    );
}

export default memo(IconSizeToast);