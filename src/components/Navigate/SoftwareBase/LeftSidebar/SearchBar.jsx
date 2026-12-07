// src/components/Navigate/softwareBase/components/LeftSidebar/SearchBar.jsx
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

export default function SearchBar({
    keyword,
    onKeywordChange,
    depthMode = 'deep',
    onDepthChange,
}) {
    const { t } = useTranslation();
    const handleInput = useCallback((e) => {
        onKeywordChange?.(e.target.value);
    }, [onKeywordChange]);

    const handleClear = useCallback(() => {
        onKeywordChange?.('');
    }, [onKeywordChange]);

    const isShallow = depthMode === 'shallow';

    return (
        <div className="flex flex-col gap-2 px-2 pb-2 bg-[#f0f0f0] flex-shrink-0">
            {/* 单一搜索框：命令 + 流程 */}
            <div className="relative">
                <input
                    type="text"
                    placeholder={t('softwareBaseUi.searchPlaceholder')}
                    value={keyword}
                    onChange={handleInput}
                    className="w-full bg-white border border-[#d0d0d0] rounded px-2 py-1 pr-7 text-sm focus:outline-none focus:border-[#4a90d9]"
                />
                {keyword && (
                    <button
                        onClick={handleClear}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded text-[11px] text-[#888] hover:bg-[#e0e0e0] hover:text-[#333] transition-colors"
                        title={t('softwareBaseUi.clear')}
                    >
                        ✕
                    </button>
                )}
            </div>

            {/* 浅层 / 深层滑块：只有搜索框有内容时显示 */}
            {keyword.trim().length > 0 && (
            <div className="flex items-center justify-between gap-2 px-1 select-none">
                <span
                    className={`text-[11px] transition-colors cursor-pointer ${
                        isShallow ? 'text-[#4a90d9] font-medium' : 'text-[#999]'
                    }`}
                    onClick={() => onDepthChange?.('shallow')}
                >
                    {t('softwareBaseUi.shallow')}
                </span>

                <button
                    type="button"
                    onClick={() => onDepthChange?.(isShallow ? 'deep' : 'shallow')}
                    className={`relative flex-shrink-0 w-9 h-4 rounded-full transition-colors ${
                        isShallow ? 'bg-[#b8cfe8]' : 'bg-[#4a90d9]'
                    }`}
                    title={isShallow ? t('softwareBaseUi.shallowTitle') : t('softwareBaseUi.deepTitle')}
                >
                    <span
                        className={`absolute top-[1px] w-[14px] h-[14px] rounded-full bg-white shadow transition-transform ${
                            isShallow ? 'left-[1px]' : 'left-[21px]'
                        }`}
                    />
                </button>

                <span
                    className={`text-[11px] transition-colors cursor-pointer ${
                        !isShallow ? 'text-[#4a90d9] font-medium' : 'text-[#999]'
                    }`}
                    onClick={() => onDepthChange?.('deep')}
                >
                    {t('softwareBaseUi.deep')}
                </span>
            </div>
            )}
        </div>
    );
}