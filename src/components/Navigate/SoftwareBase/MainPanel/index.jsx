// src/components/Navigate/softwareBase/MainPanel/index.jsx
import FilterTabs from './FilterTabs';
import ViewToggle from './ViewToggle';
import CardView from './CardView';
import ListView from './ListView';
import EmptyState from '../shared/EmptyState';

/**
 * 右侧主面板：顶部工具条（FilterTabs + 计数 + ViewToggle）+ 卡片/列表视图
 *
 * props:
 *   rows               过滤后的行数组（useSoftwareList 产出）
 *   loading
 *   filterTab / onFilterTabChange
 *   viewMode / onViewModeChange   'card' | 'list'
 *   activeId
 *   lastSavedId
 *   onSelect(row)
 *   onOpen(row)
 *   onContextMenu(e, row)
 */
export default function MainPanel({
    rows,
    loading,
    filterTab,
    onFilterTabChange,
    viewMode,
    onViewModeChange,
    activeId,
    lastSavedId,
    onSelect,
    onOpen,
    onContextMenu,
}) {
    return (
        <div className="flex-1 flex flex-col overflow-hidden bg-[#fafafa] min-w-0">
            {/* 顶部工具条 */}
            <div className="h-9 px-3 bg-[#f8f8f8] border-b border-[#e0e0e0] flex items-center justify-between flex-shrink-0 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <FilterTabs value={filterTab} onChange={onFilterTabChange} />
                    <span className="text-[11px] text-gray-500 flex-shrink-0">
                        {loading ? '加载中...' : `${rows?.length || 0} 项`}
                    </span>
                </div>
                <ViewToggle value={viewMode} onChange={onViewModeChange} />
            </div>

            {/* 主体 */}
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
                {loading ? (
                    <div className="flex items-center justify-center h-full text-sm text-gray-500">
                        加载中...
                    </div>
                ) : !rows || rows.length === 0 ? (
                    <EmptyState />
                ) : viewMode === 'card' ? (
                    <CardView
                        rows={rows}
                        activeId={activeId}
                        lastSavedId={lastSavedId}
                        onSelect={onSelect}
                        onOpen={onOpen}
                        onContextMenu={onContextMenu}
                    />
                ) : (
                    <ListView
                        rows={rows}
                        activeId={activeId}
                        lastSavedId={lastSavedId}
                        onSelect={onSelect}
                        onOpen={onOpen}
                        onContextMenu={onContextMenu}
                    />
                )}
            </div>
        </div>
    );
}
