// src/components/MiddlePanel/FileManager/FileView/TableView.jsx

import React, { useState, useMemo, useCallback, useRef, useEffect, memo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import TableRow from '../components/TableRow';
import EmptyDirectoryIcon from '../../../icons/FileTypes/EmptyDirectoryIcon';
import useClipboardStore from '../../../../store/clipboardStore';

const COLUMN_ORDER = ['name', 'path', 'size', 'type', 'owner', 'group', 'permissions', 'modified'];

const COLUMNS = {
  name: { key: 'name', labelKey: 'fileView.columns.name', width: 200, minWidth: 100, sortable: true },
  path: { key: 'path', labelKey: 'fileView.columns.path', width: 250, minWidth: 150, sortable: true },
  size: { key: 'size', labelKey: 'fileView.columns.size', width: 90, minWidth: 60, sortable: true },
  type: { key: 'type', labelKey: 'fileView.columns.type', width: 90, minWidth: 60, sortable: true },
  modified: { key: 'modified', labelKey: 'fileView.columns.modified', width: 170, minWidth: 130, sortable: true },
  owner: { key: 'owner', labelKey: 'fileView.columns.owner', width: 90, minWidth: 60, sortable: true },
  group: { key: 'group', labelKey: 'fileView.columns.group', width: 90, minWidth: 60, sortable: true },
  permissions: { key: 'permissions', labelKey: 'fileView.columns.permissions', width: 100, minWidth: 70, sortable: true },
};

const DEFAULT_VISIBLE_COLUMNS = ['name', 'size', 'modified'];

const MemoizedTableRow = memo(TableRow);

const TableView = memo(({
  files,
  selectedFiles,
  setSelectedFiles,
  onDoubleClick,
  onContextMenu,
  displaySize,
  sortConfig,
  onSortChange,
  visibleColumns: externalVisibleColumns,
  onVisibleColumnsChange,
  renamingFile,
  onRename,
  currentPath,
  columnMenu,
  setColumnMenu,
  onNavigate,
  onCalculateSize,
  isSearchMode = false,
  selectionController,
}) => {
  const { t } = useTranslation();
  const [contextMenuColumn, setContextMenuColumn] = useState(null);
  const [focusedFile, setFocusedFile] = useState(null);
  const [columnWidths, setColumnWidths] = useState({});
  const [resizingColumn, setResizingColumn] = useState(null);
  const resizeRef = useRef(null);
  const [isResizing, setIsResizing] = useState(false);
  const containerRef = useRef(null);
  const tableRef = useRef(null);
  const lastHoveredFileRef = useRef(null);
  const lastSelectedFileRef = useRef(null);

  const [selectionBox, setSelectionBox] = useState(null);
  const selectionBoxRef = useRef(null);
  const selectionRafRef = useRef(null);
  const isDragging = useRef(false);
  const dragStartPos = useRef({ x: 0, y: 0 });
  const isMouseDown = useRef(false);
  const hasDragged = useRef(false);
  const dragStartSelection = useRef([]);

  // ============================================================
  // 🔥 剪切路径集合
  // ============================================================
  const clipboardAction = useClipboardStore((s) => s.action);
  const clipboardFiles = useClipboardStore((s) => s.files);

  const cutPaths = useMemo(() => {
    if (clipboardAction !== 'cut') return null;
    if (!Array.isArray(clipboardFiles) || clipboardFiles.length === 0) return null;
    return new Set(clipboardFiles.map((f) => f.path).filter(Boolean));
  }, [clipboardAction, clipboardFiles]);

  const visibleColumns = externalVisibleColumns || DEFAULT_VISIBLE_COLUMNS;

  const selectedSet = useMemo(() => new Set(selectedFiles), [selectedFiles]);
  const selectedFilesRef = useRef(selectedFiles);
  const columnMenuRef = useRef(columnMenu);
  const selectionControllerRef = useRef(selectionController);
  selectedFilesRef.current = selectedFiles;
  columnMenuRef.current = columnMenu;
  selectionControllerRef.current = selectionController;

  const columnWidthsRef = useRef(columnWidths);
  useEffect(() => {
    columnWidthsRef.current = columnWidths;
  }, [columnWidths]);

  const getColumnWidth = useCallback((key) => {
    if (tableRef.current) {
      const value = getComputedStyle(tableRef.current).getPropertyValue(`--col-${key}`).trim();
      if (value) {
        const parsed = parseInt(value);
        if (!isNaN(parsed) && parsed > 0) {
          return parsed;
        }
      }
    }
    return columnWidthsRef.current[key] || COLUMNS[key]?.width || 100;
  }, []);

  const updateColumnWidthCSS = useCallback((columnKey, newWidth) => {
    if (tableRef.current) {
      tableRef.current.style.setProperty(`--col-${columnKey}`, newWidth + 'px');
    }
  }, []);

  const columnList = useMemo(() => {
    let keys = COLUMN_ORDER.filter(key => visibleColumns.includes(key));

    if (isSearchMode) {
      if (!keys.includes('path')) {
        const nameIndex = keys.indexOf('name');
        if (nameIndex !== -1) {
          keys = [
            ...keys.slice(0, nameIndex + 1),
            'path',
            ...keys.slice(nameIndex + 1)
          ];
        } else {
          keys = ['path', ...keys];
        }
      }
    } else {
      keys = keys.filter(key => key !== 'path');
    }

    return keys.map(key => {
      const col = COLUMNS[key];
      if (!col) return null;
      return {
        ...col,
        width: `var(--col-${key}, ${col.width}px)`,
        _minWidth: col.minWidth,
        _defaultWidth: col.width,
      };
    }).filter(Boolean);
  }, [visibleColumns, isSearchMode]);

  const handleResizeStart = useCallback((e, columnKey) => {
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidth = getColumnWidth(columnKey);
    const minWidth = COLUMNS[columnKey]?.minWidth || 50;

    setResizingColumn(columnKey);
    setIsResizing(true);
    resizeRef.current = { columnKey, startX, startWidth, minWidth };

    document.addEventListener('mousemove', handleResizeMove);
    document.addEventListener('mouseup', handleResizeEnd);
  }, [getColumnWidth]);

  const handleResizeMove = useCallback((e) => {
    if (!resizeRef.current) return;

    const { columnKey, startX, startWidth, minWidth } = resizeRef.current;
    const diff = e.clientX - startX;
    const newWidth = Math.max(minWidth, startWidth + diff);

    updateColumnWidthCSS(columnKey, newWidth);

    setColumnWidths(prev => ({
      ...prev,
      [columnKey]: newWidth,
    }));
  }, [updateColumnWidthCSS]);

  const handleResizeEnd = useCallback(() => {
    setResizingColumn(null);
    setIsResizing(false);
    resizeRef.current = null;
    document.removeEventListener('mousemove', handleResizeMove);
    document.removeEventListener('mouseup', handleResizeEnd);
  }, [handleResizeMove]);

  const handleColumnContextMenu = useCallback((e, columnKey) => {
    e.preventDefault();
    e.stopPropagation();

    setSelectedFiles([]);

    if (typeof setColumnMenu === 'function') {
      setColumnMenu(null);
    }

    setContextMenuColumn({ x: e.clientX, y: e.clientY, key: columnKey });
  }, [setSelectedFiles, setColumnMenu]);

  const handleToggleColumn = useCallback((key) => {
    const current = visibleColumns;
    if (current.length <= 1 && current.includes(key)) return;
    const newColumns = current.includes(key)
      ? current.filter(k => k !== key)
      : [...current, key];
    onVisibleColumnsChange?.(newColumns);
    setContextMenuColumn(null);
    if (typeof setColumnMenu === 'function') {
      setColumnMenu(null);
    }
  }, [visibleColumns, onVisibleColumnsChange, setColumnMenu]);

  const handleResetColumns = useCallback(() => {
    onVisibleColumnsChange?.([...DEFAULT_VISIBLE_COLUMNS]);
    setContextMenuColumn(null);
    if (typeof setColumnMenu === 'function') {
      setColumnMenu(null);
    }
  }, [onVisibleColumnsChange, setColumnMenu]);

  const handleSelectAllColumns = useCallback(() => {
    const allKeys = COLUMN_ORDER.filter(key => key !== 'path');
    onVisibleColumnsChange?.(allKeys);
    setContextMenuColumn(null);
    if (typeof setColumnMenu === 'function') {
      setColumnMenu(null);
    }
  }, [onVisibleColumnsChange, setColumnMenu]);

  const closeColumnMenu = useCallback(() => {
    setContextMenuColumn(null);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (contextMenuColumn && !e.target.closest('.column-menu')) {
        closeColumnMenu();
      }
    };
    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [contextMenuColumn, closeColumnMenu]);

  const handleSort = useCallback((key) => {
    if (!COLUMNS[key]?.sortable) return;

    const currentKey = sortConfig?.key;
    const currentDirection = sortConfig?.direction;

    let nextState;

    if (!currentKey || currentKey === 'default' || currentDirection === 'none') {
      nextState = 'asc';
    } else if (currentKey === key && currentDirection === 'asc') {
      nextState = 'desc';
    } else if (currentKey === key && currentDirection === 'desc') {
      nextState = 'none';
    } else {
      nextState = 'asc';
    }

    if (nextState === 'none') {
      if (typeof onSortChange === 'function') {
        onSortChange('default', 'none');
      }
    } else {
      if (typeof onSortChange === 'function') {
        onSortChange(key, nextState);
      }
    }

    if (typeof setColumnMenu === 'function') {
      setColumnMenu(null);
    }
  }, [sortConfig, onSortChange, setColumnMenu]);

  const handleRowClick = useCallback((fileId, event, options) => {
    if (!fileId || !setSelectedFiles) return;
    if (hasDragged.current) return;

    if (event) event.stopPropagation();

    setFocusedFile(fileId);
    lastHoveredFileRef.current = fileId;
    lastSelectedFileRef.current = fileId;

    if (selectionController?.handleSelect) {
      selectionController.handleSelect(fileId, event, options);
    } else {
      setSelectedFiles([fileId]);
    }

    if (columnMenuRef.current) {
      setColumnMenu(null);
    }
  }, [setSelectedFiles, columnMenu, setColumnMenu, selectionController]);

  const handleRowContextMenu = useCallback((e, file) => {
    e.preventDefault();
    e.stopPropagation();

    if (columnMenuRef.current) {
      setColumnMenu(null);
    }

    const selectedArray = Array.isArray(selectedFiles) ? selectedFiles : [];

    setFocusedFile(file.id);
    lastHoveredFileRef.current = file.id;
    lastSelectedFileRef.current = file.id;

    if (selectionController?.selectForContextMenu) {
      selectionController.selectForContextMenu(file.id, selectedArray.includes(file.id));
    } else if (!selectedArray.includes(file.id)) {
      setSelectedFiles([file.id]);
    }

    if (onContextMenu) {
      onContextMenu(e, file, 'file', selectedArray.includes(file.id) ? selectedArray : [file.id]);
    }
  }, [selectedFiles, setSelectedFiles, onContextMenu, columnMenu, setColumnMenu, selectionController]);

  const getRowsInBox = useCallback((box) => {
    const container = containerRef.current;
    if (!container) return [];

    const rows = container.querySelectorAll('tr.table-row');
    const containerRect = container.getBoundingClientRect();
    const scrollTop = container.scrollTop;
    const scrollLeft = container.scrollLeft;

    const selected = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rect = row.getBoundingClientRect();
      const rowLeft = rect.left - containerRect.left + scrollLeft;
      const rowTop = rect.top - containerRect.top + scrollTop;
      const rowRight = rowLeft + rect.width;
      const rowBottom = rowTop + rect.height;

      if (rowRight > box.x && rowLeft < box.x + box.width &&
          rowBottom > box.y && rowTop < box.y + box.height) {
        const id = row.dataset.fileId;
        if (id) selected.push(id);
      }
    }

    return selected;
  }, []);

  const getRowAtPosition = useCallback((clientX, clientY) => {
    const container = containerRef.current;
    if (!container) return null;

    const rows = container.querySelectorAll('tr.table-row');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rect = row.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right &&
          clientY >= rect.top && clientY <= rect.bottom) {
        return row.dataset.fileId || null;
      }
    }
    return null;
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.table-header')) return;
      if (e.target.closest('.cursor-col-resize')) return;
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a')) return;

      if (columnMenuRef.current) {
        setColumnMenu(null);
      }

      const rect = container.getBoundingClientRect();
      const scrollTop = container.scrollTop;
      const scrollLeft = container.scrollLeft;

      isMouseDown.current = true;
      isDragging.current = false;
      hasDragged.current = false;

      dragStartSelection.current = [...selectedFilesRef.current];

      dragStartPos.current = {
        x: e.clientX - rect.left + scrollLeft,
        y: e.clientY - rect.top + scrollTop
      };

      setSelectionBox({
        x: dragStartPos.current.x,
        y: dragStartPos.current.y,
        width: 0,
        height: 0
      });
    };

    const onMouseMove = (e) => {
      if (!isMouseDown.current) return;

      const rect = container.getBoundingClientRect();
      const scrollTop = container.scrollTop;
      const scrollLeft = container.scrollLeft;

      const currentX = e.clientX - rect.left + scrollLeft;
      const currentY = e.clientY - rect.top + scrollTop;

      const dx = Math.abs(currentX - dragStartPos.current.x);
      const dy = Math.abs(currentY - dragStartPos.current.y);

      if (dx > 5 || dy > 5) {
        isDragging.current = true;
        hasDragged.current = true;
      }

      if (isDragging.current) {
        const x = Math.min(dragStartPos.current.x, currentX);
        const y = Math.min(dragStartPos.current.y, currentY);
        const width = Math.abs(currentX - dragStartPos.current.x);
        const height = Math.abs(currentY - dragStartPos.current.y);

        const box = { x, y, width, height };
        selectionBoxRef.current = box;
        if (!selectionRafRef.current) {
          selectionRafRef.current = requestAnimationFrame(() => {
            selectionRafRef.current = null;
            setSelectionBox(selectionBoxRef.current);
          });
        }

        const selected = getRowsInBox(box);

        const hoveredId = getRowAtPosition(e.clientX, e.clientY);
        if (hoveredId) {
          lastHoveredFileRef.current = hoveredId;
          setFocusedFile(hoveredId);
        }

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        let result = [];

        if (isCtrl) {
          const base = dragStartSelection.current;
          const boxSet = new Set(selected);
          const baseSet = new Set(base);
          result = [
            ...base.filter((id) => !boxSet.has(id)),
            ...selected.filter((id) => !baseSet.has(id)),
          ];
        } else if (isShift) {
          const current = Array.isArray(selectedFilesRef.current) ? selectedFilesRef.current : [];
          result = [...new Set([...current, ...selected])];
        } else {
          result = selected;
        }

        setSelectedFiles(result);
        if (result.length > 0) {
          lastSelectedFileRef.current = result[result.length - 1];
        }
      }
    };

    const onMouseUp = (e) => {
      if (!isMouseDown.current) return;

      if (isDragging.current && (selectionBoxRef.current || selectionBox)) {
        const activeBox = selectionBoxRef.current || selectionBox;
        const selected = getRowsInBox(activeBox);

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        let result = [];

        if (selectionControllerRef.current?.applyBoxSelection) {
          result = selectionControllerRef.current.applyBoxSelection(selected, {
            shift: isShift,
            additive: isCtrl,
            baseSelection: dragStartSelection.current,
          }) || [];
        } else if (isCtrl) {
          const base = dragStartSelection.current;
          const boxSet = new Set(selected);
          const baseSet = new Set(base);
          result = [
            ...base.filter((id) => !boxSet.has(id)),
            ...selected.filter((id) => !baseSet.has(id)),
          ];
        } else if (isShift) {
          const current = Array.isArray(selectedFilesRef.current) ? selectedFilesRef.current : [];
          result = [...new Set([...current, ...selected])];
        } else {
          result = selected;
        }

        if (!selectionController?.applyBoxSelection) {
          setSelectedFiles(result);
        }

        if (lastHoveredFileRef.current && result.includes(lastHoveredFileRef.current)) {
          setFocusedFile(lastHoveredFileRef.current);
          lastSelectedFileRef.current = lastHoveredFileRef.current;
        } else if (result.length > 0) {
          setFocusedFile(result[result.length - 1]);
          lastSelectedFileRef.current = result[result.length - 1];
        } else {
          if (lastSelectedFileRef.current) {
            setFocusedFile(lastSelectedFileRef.current);
          }
        }
      }

      isMouseDown.current = false;
      isDragging.current = false;
      if (selectionRafRef.current) {
        cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
      selectionBoxRef.current = null;
      setSelectionBox(null);
    };

    container.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    return () => {
      if (selectionRafRef.current) {
        cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
      container.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
  }, [getRowsInBox, getRowAtPosition, setSelectedFiles, setColumnMenu]);

  const handleContainerContextMenu = useCallback((e) => {
    if (e.target.closest('.table-header') || e.target.closest('.table-row')) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (columnMenuRef.current) {
      setColumnMenu(null);
    }

    if (onContextMenu) {
      onContextMenu(e, null, 'blank');
    }
  }, [onContextMenu, columnMenu, setColumnMenu]);

  const handleContainerClick = useCallback((e) => {
    if (hasDragged.current) {
      hasDragged.current = false;
      return;
    }
    if (e.target.closest('.table-header') || e.target.closest('.table-row')) {
      return;
    }
    if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a')) {
      return;
    }
    if (selectionController?.clearSelection) {
      selectionController.clearSelection();
    } else {
      setSelectedFiles([]);
    }
    if (lastSelectedFileRef.current) {
      setFocusedFile(lastSelectedFileRef.current);
    }
    if (columnMenuRef.current) {
      setColumnMenu(null);
    }
  }, [setSelectedFiles, columnMenu, setColumnMenu, selectionController]);

  if (!files || files.length === 0) {
    return (
      <div
        ref={containerRef}
        className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none"
        onContextMenu={handleContainerContextMenu}
        onClick={handleContainerClick}
      >
        <div className="text-center">
          <EmptyDirectoryIcon className="w-20 h-20 mx-auto mb-2" />
          <p className="text-[#555555]">{t('fileView.empty')}</p>
        </div>
      </div>
    );
  }

  const fontSize = displaySize?.tableFontSize || displaySize?.fontSize || 13;
  const rowHeight = displaySize?.tableRowHeight || 22;

  const renderColumnMenu = useCallback(() => {
    if (!contextMenuColumn) return null;

    const allColumnKeys = COLUMN_ORDER.filter(key => key !== 'path');

    const isDefault = visibleColumns.length === DEFAULT_VISIBLE_COLUMNS.length &&
      DEFAULT_VISIBLE_COLUMNS.every(key => visibleColumns.includes(key));

    return createPortal(
      <div
        className="column-menu bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-lg py-0 min-w-[160px]"
        style={{
          position: 'fixed',
          left: contextMenuColumn.x + 10,
          top: contextMenuColumn.y + 10,
          zIndex: 99999,
          pointerEvents: 'auto',
          boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.preventDefault()}
      >
        <div className="px-3 py-1 text-xs text-[#888888] border-b border-[#d0d0d0] select-none flex items-center justify-between">
          <span>{t('fileView.showColumns')}</span>
          <div className="flex items-center gap-2">
            <button
              onClick={handleSelectAllColumns}
              className="text-xs text-[#4a90d9] hover:text-[#3a7bc8] hover:underline transition-colors"
            >
              {t('fileView.selectAll')}
            </button>
            <button
              onClick={handleResetColumns}
              className="text-xs text-[#4a90d9] hover:text-[#3a7bc8] hover:underline transition-colors"
              disabled={isDefault}
              style={{ opacity: isDefault ? 0.4 : 1, cursor: isDefault ? 'not-allowed' : 'pointer' }}
            >
              {t('fileView.resetDefault')}
            </button>
          </div>
        </div>
        {allColumnKeys.map((key) => {
          const col = COLUMNS[key];
          const isVisible = visibleColumns.includes(key);
          return (
            <div
              key={key}
              className="px-3 py-1.5 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors flex items-center justify-between select-none"
              onClick={() => {
                handleToggleColumn(key);
                if (typeof setColumnMenu === 'function') {
                  setColumnMenu(null);
                }
              }}
            >
              <span>{t(col.labelKey)}</span>
              <span className="text-xs">{isVisible ? '☑' : '☐'}</span>
            </div>
          );
        })}
      </div>,
      document.body
    );
  }, [contextMenuColumn, visibleColumns, handleSelectAllColumns, handleResetColumns, handleToggleColumn, setColumnMenu]);

  const getSortIcon = useCallback((key) => {
    if (sortConfig.key === key && sortConfig.key !== 'default' && sortConfig.direction !== 'none') {
      return sortConfig.direction === 'asc' ? '↑' : '↓';
    }
    return null;
  }, [sortConfig]);

  const selectionBoxStyle = selectionBox ? {
    position: 'absolute',
    left: selectionBox.x,
    top: selectionBox.y,
    width: selectionBox.width,
    height: selectionBox.height,
    border: '1px solid #4a90d9',
    backgroundColor: 'rgba(74, 144, 217, 0.15)',
    pointerEvents: 'none',
    zIndex: 20,
  } : null;

  const isAllSelected = files.length > 0 && selectedFiles.length === files.length;

  return (
    <div
      ref={containerRef}
      data-file-scroll-root="true"
      className="w-full h-full overflow-auto bg-[#fafafa] select-none relative"
      style={{ fontSize: `${fontSize}px` }}
      onContextMenu={handleContainerContextMenu}
      onClick={handleContainerClick}
    >
      <table ref={tableRef} className="border-collapse" style={{ fontSize: `${fontSize}px` }}>
        <thead className="sticky top-0 z-10">
          <tr
            className="bg-[#e8e8e8] border-b border-[#d0d0d0]"
            style={{ height: `${rowHeight}px` }}
          >
            <th className="px-2 align-middle text-center" style={{ width: '28px', minWidth: '28px' }}>
              <input
                type="checkbox"
                checked={isAllSelected}
                onChange={(e) => {
                  if (e.target.checked) {
                    if (selectionController?.selectAll) selectionController.selectAll();
                    else setSelectedFiles(files.map(f => f.id));
                  } else {
                    if (selectionController?.clearSelection) selectionController.clearSelection();
                    else setSelectedFiles([]);
                  }
                }}
                className="w-3 h-3 accent-[#4a90d9] cursor-pointer"
              />
            </th>

            {columnList.map((col) => {
              const sortIcon = getSortIcon(col.key);

              return (
                <th
                  key={col.key}
                  className={`px-2 align-middle relative select-none font-semibold ${
                    col.sortable ? 'cursor-pointer hover:text-[#1a1a1a]' : ''
                  }`}
                  style={{
                    width: col.width,
                    minWidth: `${col._minWidth || 50}px`,
                    fontWeight: 600,
                    color: '#333',
                    textAlign: 'left',
                  }}
                  onClick={() => col.sortable && handleSort(col.key)}
                  onContextMenu={(e) => handleColumnContextMenu(e, col.key)}
                >
                  <div className="flex items-center gap-1 justify-start">
                    <span className="truncate text-sm">{t(col.labelKey)}</span>
                    {col.sortable && sortIcon && (
                      <span className="text-xs text-[#4a90d9]">
                        {sortIcon}
                      </span>
                    )}
                  </div>
                  <div
                    className={`absolute right-0 top-0 h-full w-2 cursor-col-resize flex items-center justify-center ${
                      isResizing && resizingColumn === col.key ? 'bg-[#4a90d9]/20' : ''
                    }`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      handleResizeStart(e, col.key);
                    }}
                    onClick={(e) => e.stopPropagation()}
                    style={{
                      cursor: 'col-resize',
                      zIndex: 5,
                      right: '-1px',
                    }}
                  >
                    <div className={`w-px h-2/3 ${isResizing && resizingColumn === col.key ? 'bg-[#4a90d9]' : 'bg-[#d0d0d0]'}`} />
                  </div>
                </th>
              );
            })}
          </tr>
        </thead>

        <tbody>
          {files.map((file, index) => {
            const isSelected = selectedSet.has(file.id);
            const isFocused = focusedFile === file.id;
            const isLastRow = index === files.length - 1;
            const isRenaming = renamingFile === file.id;
            const isCut = cutPaths ? cutPaths.has(file.id) : false;
            return (
              <MemoizedTableRow
                key={file.id}
                file={file}
                selected={isSelected}
                focused={isFocused}
                onSelect={handleRowClick}
                onDoubleClick={onDoubleClick}
                onContextMenu={handleRowContextMenu}
                columnList={columnList}
                displaySize={displaySize}
                isRenaming={isRenaming}
                onRename={onRename}
                currentPath={currentPath}
                isLastRow={isLastRow}
                onCalculateSize={onCalculateSize}
                isSearchMode={isSearchMode}
                onNavigate={onNavigate}
                isCut={isCut}
              />
            );
          })}
        </tbody>
      </table>

      {selectionBoxStyle && <div style={selectionBoxStyle} />}

      <div className="h-4" />

      {renderColumnMenu()}
    </div>
  );
});

TableView.displayName = 'TableView';

export default TableView;