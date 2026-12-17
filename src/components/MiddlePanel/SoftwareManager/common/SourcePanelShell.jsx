// src/components/MiddlePanel/SoftwareManager/common/SourcePanelShell.jsx
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import PathManagerBar from './PathManagerBar';

function SourcePanelShell({
    title,
    pathTitle,
    pathAddLabel,
    pathAddButtonClass,
    pathExtraTagClass,
    pathExtraActiveTagClass,
    pathPlaceholder,
    pathStatusMap,
    headerContent,
    hidePathBar = false,
    icon,
    data,
    pathConfig,
    onRefresh,
    onAddPath,
    onRemovePath,
    onClose,
    onMinimize,
    onWindowDragStart,
    onWindowDoubleClick,
    onWindowMaximize,
    disabledPaths = [],
    onTogglePath,
    onInvalidPath,
    onShowAllPaths,
    onShowOnlyDefaults,
    dropdownItems,
    dropdownColumns,
    onDropdownItemClick,
    activeItem,
    children,
}) {
    const { t } = useTranslation();
    const [isDragging, setIsDragging] = useState(false);
    const isDraggingRef = useRef(false);
    const mouseDownPosRef = useRef({ x: 0, y: 0 });
    const dragThreshold = 5;

    const handleMouseDown = (e) => {
        if (e.target.closest('button') || e.target.closest('input')) {
            return;
        }

        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
        isDraggingRef.current = false;

        const handleGlobalMouseMove = (moveEvent) => {
            const dx = moveEvent.clientX - mouseDownPosRef.current.x;
            const dy = moveEvent.clientY - mouseDownPosRef.current.y;

            if (Math.abs(dx) > dragThreshold || Math.abs(dy) > dragThreshold) {
                if (!isDraggingRef.current) {
                    isDraggingRef.current = true;
                    setIsDragging(true);
                    if (onWindowDragStart) onWindowDragStart(e);
                }
            }
        };

        const handleGlobalMouseUp = () => {
            isDraggingRef.current = false;
            setIsDragging(false);

            document.removeEventListener('mousemove', handleGlobalMouseMove);
            document.removeEventListener('mouseup', handleGlobalMouseUp);
        };

        document.addEventListener('mousemove', handleGlobalMouseMove);
        document.addEventListener('mouseup', handleGlobalMouseUp);
    };

    return (
        <div className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa]">
            {/* 标题栏 */}
            <div
                className="flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] select-none flex-shrink-0 cursor-default" data-window-titlebar="true"
                onMouseDown={handleMouseDown}
                onDoubleClick={onWindowDoubleClick}
            >
                <div className="flex items-center gap-2 min-w-0">
                    <span className="flex-shrink-0 flex items-center justify-center" style={{ width: 20, height: 20 }}>
                        {icon || '📦'}
                    </span>
                    <span className="text-sm font-semibold text-[#333333] truncate">
                        {title}
                    </span>
                    {data?.scanned && (
                        <span className="text-xs text-[#888888] flex-shrink-0">
                            {t('softwareShared.itemCount', { count: data?.items?.length || 0 })}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                    {/* 最小化 */}
                    <button
                        onClick={(e) => { e.stopPropagation(); onMinimize?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                        title={t('softwareShared.minimize')}
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                            <rect width="10" height="1" y="4.5" />
                        </svg>
                    </button>
                    {/* 最大化 */}
                    <button
                        onClick={(e) => { e.stopPropagation(); onWindowMaximize?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                        title={t('softwareShared.maximizeRestore')}
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                            <rect x="0.5" y="0.5" width="9" height="9" />
                        </svg>
                    </button>
                    {/* 关闭 */}
                    <button
                        onClick={(e) => { e.stopPropagation(); onClose?.(); }}
                        className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#666666] transition-colors"
                        title={t('softwareShared.close')}
                    >
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
                            <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                            <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                        </svg>
                    </button>
                </div>
            </div>

            {/* 主体：路径栏（固定） + 内容（相对定位） */}
            <div
                className="flex-1 min-h-0 flex flex-col overflow-hidden relative"
                style={{ pointerEvents: isDragging ? 'none' : 'auto' }}
            >
                {/* 窗口自定义顶栏（如 Apptainer 引擎） */}
                {headerContent}
                {/* 顶部的路径标签栏 */}
                {!hidePathBar && (
                    <PathManagerBar
                    title={pathTitle || t('softwareShared.engine')}
                    addLabel={pathAddLabel || t('softwareShared.addEngine')}
                    addButtonClass={pathAddButtonClass || 'text-xs text-[#4a90d9] hover:underline'}
                    extraTagClass={pathExtraTagClass || ''}
                    extraActiveTagClass={pathExtraActiveTagClass || ''}
                    placeholder={pathPlaceholder || t('softwareShared.enginePlaceholder')}
                    statusMap={pathStatusMap}
                    defaults={pathConfig?.defaults || []}
                    extra={pathConfig?.extra || []}
                    onAdd={onAddPath}
                    onRemove={onRemovePath}
                    onRefresh={onRefresh}
                    loading={data?.loading}
                    disabledPaths={disabledPaths}
                    onTogglePath={onTogglePath}
                    onInvalidPath={onInvalidPath}
                    onShowAllPaths={onShowAllPaths}
                    onShowOnlyDefaults={onShowOnlyDefaults}
                    dropdownItems={dropdownItems}
                    dropdownColumns={dropdownColumns}
                    onDropdownItemClick={onDropdownItemClick}
                    activeItem={activeItem}
                />
                )}

                {/* 下方内容区 */}
                <div className="flex-1 relative overflow-hidden">
                    {children}
                </div>
            </div>
        </div>
    );
}

export default SourcePanelShell;