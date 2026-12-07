// src/components/Navigate/softwareBase/MainPanel/index.jsx
import { useEffect, useRef, useState } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import FilterTabs from './FilterTabs';
import ViewToggle from './ViewToggle';
import CardView from './CardView';
import ListView from './ListView';
import EmptyState from '../shared/EmptyState';

export default function MainPanel({
    rows,
    loading,
    filterTab,
    onFilterTabChange,
    viewMode,
    onViewModeChange,
    activeId,
    lastSavedId,
    multiSelectEnabled = false,
    selectedIds = [],
    lastSelectedId = null,
    onSelectionChange,
    onClearSelection,
    onSelect,
    onOpen,
    onContextMenu,
    onBlankContextMenu,
}) {
    const viewRef = useRef(null);
    const selectedRef = useRef(selectedIds);
    const lastSelectedRef = useRef(lastSelectedId);
    const dragRef = useRef({ down: false, dragged: false, startedOnItem: false, base: [], lastResult: [] });
    const [selectionBox, setSelectionBox] = useState(null);

    useEffect(() => { selectedRef.current = selectedIds; }, [selectedIds]);
    useEffect(() => { lastSelectedRef.current = lastSelectedId; }, [lastSelectedId]);

    useEffect(() => {
        const container = viewRef.current;
        if (!container || !multiSelectEnabled) return undefined;
        const getHoveredId = (x, y) => document.elementFromPoint(x, y)?.closest?.('[data-command-id]')?.getAttribute('data-command-id') || null;
        const onDown = (event) => {
            if (event.button !== 0) return;
            const item = event.target.closest('[data-command-id]');
            const interactive = event.target.closest('button,input,a,select,textarea,[role="button"]');
            if (interactive && !item) return;
            dragRef.current = {
                down: true,
                dragged: false,
                startedOnItem: !!item,
                startX: event.clientX,
                startY: event.clientY,
                base: [...selectedRef.current],
                lastResult: [],
            };
            setSelectionBox({ left: event.clientX, top: event.clientY, width: 0, height: 0 });
        };
        const onMove = (event) => {
            const drag = dragRef.current;
            if (!drag.down) return;
            if (!drag.dragged && Math.abs(event.clientX - drag.startX) < 4 && Math.abs(event.clientY - drag.startY) < 4) return;
            drag.dragged = true;
            const left = Math.min(drag.startX, event.clientX);
            const top = Math.min(drag.startY, event.clientY);
            const width = Math.abs(event.clientX - drag.startX);
            const height = Math.abs(event.clientY - drag.startY);
            setSelectionBox({ left, top, width, height });
            const hovered = [];
            container.querySelectorAll('[data-command-id]').forEach((el) => {
                const rect = el.getBoundingClientRect();
                if (rect.right >= left && rect.left <= left + width && rect.bottom >= top && rect.top <= top + height) {
                    const id = el.getAttribute('data-command-id');
                    if (id) hovered.push(id);
                }
            });
            let next;
            if (event.ctrlKey || event.metaKey) {
                next = [...drag.base];
                hovered.forEach((id) => {
                    const index = next.indexOf(id);
                    if (index >= 0) next.splice(index, 1);
                    else next.push(id);
                });
            } else {
                next = hovered;
            }
            drag.lastResult = next;
            onSelectionChange?.(next, getHoveredId(event.clientX, event.clientY) || lastSelectedRef.current);
        };
        const onUp = (event) => {
            const drag = dragRef.current;
            if (!drag.down) return;
            if (drag.dragged) {
                const hoveredId = getHoveredId(event.clientX, event.clientY);
                if (hoveredId && (drag.lastResult || []).includes(hoveredId)) {
                    onSelectionChange?.(drag.lastResult || [], hoveredId);
                }
            } else if (!drag.startedOnItem) {
                onSelectionChange?.([], lastSelectedRef.current);
            }
            drag.down = false;
            setSelectionBox(null);
        };
        container.addEventListener('mousedown', onDown);
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            container.removeEventListener('mousedown', onDown);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [rows, onSelectionChange, viewMode, multiSelectEnabled]);

    const handleClick = (event) => {
        if (dragRef.current.dragged) {
            dragRef.current.dragged = false;
            return;
        }
        const item = event.target.closest('[data-command-id]');
        if (!item) {
            if (!event.target.closest('button,input,a,select,textarea,[role="button"]')) onClearSelection?.();
            return;
        }
        if (!multiSelectEnabled) return;
        if (event.target.closest('button,[role="button"]')) return;
        const id = item.getAttribute('data-command-id');
        const ids = (rows || []).map((row) => row.rowKey || row.id);
        if (event.shiftKey && lastSelectedId) {
            const from = ids.indexOf(lastSelectedId);
            const to = ids.indexOf(id);
            if (from >= 0 && to >= 0) {
                onSelectionChange?.(ids.slice(Math.min(from, to), Math.max(from, to) + 1), id);
                return;
            }
        }
        if (event.ctrlKey || event.metaKey) {
            const next = selectedRef.current.includes(id)
                ? selectedRef.current.filter((itemId) => itemId !== id)
                : [...selectedRef.current, id];
            onSelectionChange?.(next, id);
            return;
        }
        onSelectionChange?.([id], id);
    };

    return (
        <div onContextMenuCapture={onBlankContextMenu} className="flex-1 flex flex-col overflow-hidden bg-[#fafafa] min-w-0">
            <div className="h-9 px-3 bg-[#f8f8f8] border-b border-[#e0e0e0] flex items-center justify-between flex-shrink-0 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <FilterTabs value={filterTab} onChange={onFilterTabChange} />
                    <span className="text-[11px] text-gray-500 flex-shrink-0">
                        {loading ? i18n.t('finalUi.loading') : i18n.t('finalUi.items', { count: rows?.length || 0 })}
                    </span>
                    {multiSelectEnabled && selectedIds.length > 0 && (
                        <span className="text-[11px] text-[#4a90d9] flex-shrink-0">{i18n.t('finalUi.selectedCount', { count: selectedIds.length })}</span>
                    )}
                </div>
                <ViewToggle value={viewMode} onChange={onViewModeChange} />
            </div>

            <div ref={viewRef} onClick={handleClick} onContextMenu={onBlankContextMenu} className="flex-1 min-h-0 overflow-hidden flex flex-col">
                {loading ? (
                    <div className="flex items-center justify-center h-full text-sm text-gray-500">
                        {i18n.t('finalUi.loading')}
                    </div>
                ) : !rows || rows.length === 0 ? (
                    <EmptyState />
                ) : viewMode === 'card' ? (
                    <CardView
                        rows={rows}
                        activeId={activeId}
                        lastSavedId={lastSavedId}
                        selectedIds={selectedIds}
                        lastSelectedId={lastSelectedId}
                        onSelect={onSelect}
                        onOpen={onOpen}
                        onContextMenu={onContextMenu}
                    />
                ) : (
                    <ListView
                        rows={rows}
                        activeId={activeId}
                        lastSavedId={lastSavedId}
                        selectedIds={selectedIds}
                        lastSelectedId={lastSelectedId}
                        onSelect={onSelect}
                        onOpen={onOpen}
                        onContextMenu={onContextMenu}
                    />
                )}
            </div>
            {selectionBox && createPortal(
                <div
                    className="fixed z-[2000002] pointer-events-none border border-[#4a90d9] bg-[#4a90d9]/10"
                    style={{ left: selectionBox.left, top: selectionBox.top, width: selectionBox.width, height: selectionBox.height }}
                />,
                document.body
            )}
        </div>
    );
}
