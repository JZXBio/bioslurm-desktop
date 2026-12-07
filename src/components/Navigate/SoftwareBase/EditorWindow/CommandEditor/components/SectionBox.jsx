import i18n from '../../../../../../i18n';
// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/SectionBox.jsx
export default function SectionBox({
    title,
    count,
    onAdd,
    addTitle = i18n.t('finalUi.addTitle'),
    children,
    className = '',
    style,
    badge = null,
}) {
    return (
        <div
            className={`flex flex-col min-h-0 overflow-hidden ${className}`}
            style={style}
        >
            <div className="flex items-center gap-1 px-1 pb-0.5 flex-shrink-0 min-w-0">
                <span className="text-[11px] font-semibold text-[#666666] truncate
                                 tracking-wide uppercase">
                    {title}
                    {typeof count === 'number' && (
                        <span className="text-[#aaaaaa] font-normal ml-1 normal-case">
                            ({count})
                        </span>
                    )}
                </span>

                {onAdd && (
                    <button
                        onClick={onAdd}
                        className="w-4 h-4 flex items-center justify-center rounded
                                   text-[#4a90d9] hover:bg-[#e8f0fe] hover:text-[#3a7bc8]
                                   text-[13px] leading-none font-bold transition-colors flex-shrink-0"
                        title={addTitle}
                    >
                        ＋
                    </button>
                )}

                {/* 🔥 徽标贴右边：先 flex-1 占位，再放 badge */}
                <span className="flex-1" />

                {badge && (
                    <span className="flex-shrink-0 flex items-center">{badge}</span>
                )}
            </div>
            <div className="flex-1 overflow-y-auto pt-1 min-h-0 thin-scrollbar">
                {children}
            </div>
        </div>
    );
}