// src/components/MiddlePanel/FileManager/FileView/ListView.jsx

import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import ListItem from '../components/ListItem';
import EmptyDirectoryIcon from '../../../icons/FileTypes/EmptyDirectoryIcon';
import useClipboardStore from '../../../../store/clipboardStore';

const MemoizedListItem = memo(ListItem);

function ListView({
  files,
  selectedFiles,
  setSelectedFiles,
  onDoubleClick,
  onContextMenu,
  displaySize,
  renamingFile,
  onRename,
}) {
  const containerRef = useRef(null);
  const [selectionBox, setSelectionBox] = useState(null);
  const [focusedFile, setFocusedFile] = useState(null);

  const isDragging = useRef(false);
  const dragStartPos = useRef({ x: 0, y: 0 });
  const isMouseDown = useRef(false);
  const hasDragged = useRef(false);
  const dragStartSelection = useRef([]);
  const shiftAnchorRef = useRef(null);
  const preShiftSelectionRef = useRef([]);
  const lastHoveredFileRef = useRef(null);
  const lastSelectedFileRef = useRef(null);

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

  const selectedSet = useMemo(() => new Set(selectedFiles), [selectedFiles]);
  const fileIds = useMemo(() => files.map((f) => f.id), [files]);

  const getFileAtPosition = useCallback((clientX, clientY) => {
    const container = containerRef.current;
    if (!container) return null;

    const items = container.querySelectorAll('.file-item');
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const rect = item.getBoundingClientRect();
      if (clientX >= rect.left && clientX <= rect.right &&
          clientY >= rect.top && clientY <= rect.bottom) {
        return item.dataset.fileId || null;
      }
    }
    return null;
  }, []);

  const getFilesInBox = useCallback((box) => {
    const container = containerRef.current;
    if (!container) return [];

    const items = container.querySelectorAll('.file-item');
    const containerRect = container.getBoundingClientRect();
    const scrollTop = container.scrollTop;
    const scrollLeft = container.scrollLeft;

    const selected = [];

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const rect = item.getBoundingClientRect();
      const itemLeft = rect.left - containerRect.left + scrollLeft;
      const itemTop = rect.top - containerRect.top + scrollTop;
      const itemRight = itemLeft + rect.width;
      const itemBottom = itemTop + rect.height;

      if (itemRight > box.x && itemLeft < box.x + box.width &&
          itemBottom > box.y && itemTop < box.y + box.height) {
        const id = item.dataset.fileId;
        if (id) selected.push(id);
      }
    }
    return selected;
  }, []);

  const handleFileClick = useCallback((fileId, event) => {
    if (!fileId || !setSelectedFiles) return;

    if (isDragging.current || hasDragged.current) {
      return;
    }

    setFocusedFile(fileId);
    lastHoveredFileRef.current = fileId;
    lastSelectedFileRef.current = fileId;

    if (event?._isRightClick) {
      if (!selectedSet.has(fileId)) {
        setSelectedFiles([fileId]);
        shiftAnchorRef.current = fileId;
        preShiftSelectionRef.current = [fileId];
      }
      return;
    }

    const isCtrl = event?.ctrlKey || event?.metaKey;
    const isShift = event?.shiftKey;

    if (isShift) {
      if (shiftAnchorRef.current) {
        const fromIndex = fileIds.indexOf(shiftAnchorRef.current);
        const toIndex = fileIds.indexOf(fileId);
        if (fromIndex !== -1 && toIndex !== -1) {
          const start = Math.min(fromIndex, toIndex);
          const end = Math.max(fromIndex, toIndex);
          const range = fileIds.slice(start, end + 1);
          const combined = [...new Set([...preShiftSelectionRef.current, ...range])];
          setSelectedFiles(combined);
          lastSelectedFileRef.current = fileId;
        }
      } else {
        setSelectedFiles([fileId]);
        shiftAnchorRef.current = fileId;
        preShiftSelectionRef.current = [fileId];
        lastSelectedFileRef.current = fileId;
      }
      return;
    }

    if (isCtrl) {
      setSelectedFiles(prev => {
        const newSelection = prev.includes(fileId)
          ? prev.filter(id => id !== fileId)
          : [...prev, fileId];
        if (newSelection.length > 0) {
          lastSelectedFileRef.current = newSelection[newSelection.length - 1];
        } else {
          lastSelectedFileRef.current = fileId;
        }
        return newSelection;
      });
      shiftAnchorRef.current = fileId;
      preShiftSelectionRef.current = Array.isArray(selectedFiles) ? [...selectedFiles] : [];
      return;
    }

    setSelectedFiles([fileId]);
    shiftAnchorRef.current = fileId;
    preShiftSelectionRef.current = [fileId];
  }, [selectedFiles, setSelectedFiles, fileIds, selectedSet]);

  const handleFileContextMenu = useCallback((e, file) => {
    e.preventDefault();
    e.stopPropagation();

    const selectedArray = Array.isArray(selectedFiles) ? selectedFiles : [];

    setFocusedFile(file.id);
    lastHoveredFileRef.current = file.id;
    lastSelectedFileRef.current = file.id;

    if (!selectedArray.includes(file.id)) {
      setSelectedFiles([file.id]);
      shiftAnchorRef.current = file.id;
      preShiftSelectionRef.current = [file.id];
      if (onContextMenu) {
        onContextMenu(e, file, 'file', [file.id]);
      }
    } else {
      if (onContextMenu) {
        onContextMenu(e, file, 'file', selectedArray);
      }
    }
  }, [selectedFiles, setSelectedFiles, onContextMenu]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a')) return;

      const rect = container.getBoundingClientRect();
      const scrollTop = container.scrollTop;
      const scrollLeft = container.scrollLeft;

      isMouseDown.current = true;
      isDragging.current = false;
      hasDragged.current = false;

      dragStartSelection.current = [...selectedFiles];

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
        setSelectionBox(box);

        const selected = getFilesInBox(box);

        const hoveredId = getFileAtPosition(e.clientX, e.clientY);
        if (hoveredId) {
          lastHoveredFileRef.current = hoveredId;
          setFocusedFile(hoveredId);
        }

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        let result = [];

        if (isCtrl) {
          const base = dragStartSelection.current;
          const toggled = [...base];
          for (let i = 0; i < selected.length; i++) {
            const id = selected[i];
            const idx = toggled.indexOf(id);
            if (idx >= 0) {
              toggled.splice(idx, 1);
            } else {
              toggled.push(id);
            }
          }
          result = toggled;
        } else if (isShift && shiftAnchorRef.current) {
          const anchorIndex = fileIds.indexOf(shiftAnchorRef.current);
          if (anchorIndex !== -1) {
            const selectedIndices = selected.map(id => fileIds.indexOf(id)).filter(idx => idx !== -1);
            if (selectedIndices.length > 0) {
              const minSelected = Math.min(...selectedIndices);
              const maxSelected = Math.max(...selectedIndices);
              const start = Math.min(anchorIndex, minSelected);
              const end = Math.max(anchorIndex, maxSelected);
              const range = fileIds.slice(start, end + 1);
              const combined = [...new Set([...preShiftSelectionRef.current, ...range])];
              result = combined;
            } else {
              result = preShiftSelectionRef.current;
            }
          } else {
            result = selected;
          }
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

      if (isDragging.current && selectionBox) {
        const selected = getFilesInBox(selectionBox);

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        let result = [];

        if (isCtrl) {
          const base = dragStartSelection.current;
          const toggled = [...base];
          for (let i = 0; i < selected.length; i++) {
            const id = selected[i];
            const idx = toggled.indexOf(id);
            if (idx >= 0) {
              toggled.splice(idx, 1);
            } else {
              toggled.push(id);
            }
          }
          result = toggled;
        } else if (isShift && shiftAnchorRef.current) {
          const anchorIndex = fileIds.indexOf(shiftAnchorRef.current);
          if (anchorIndex !== -1) {
            const selectedIndices = selected.map(id => fileIds.indexOf(id)).filter(idx => idx !== -1);
            if (selectedIndices.length > 0) {
              const minSelected = Math.min(...selectedIndices);
              const maxSelected = Math.max(...selectedIndices);
              const start = Math.min(anchorIndex, minSelected);
              const end = Math.max(anchorIndex, maxSelected);
              const range = fileIds.slice(start, end + 1);
              const combined = [...new Set([...preShiftSelectionRef.current, ...range])];
              result = combined;
            } else {
              result = preShiftSelectionRef.current;
            }
          } else {
            result = selected;
          }
        } else {
          result = selected;
        }

        setSelectedFiles(result);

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

        if (result.length > 0) {
          shiftAnchorRef.current = result[result.length - 1];
          preShiftSelectionRef.current = [...result];
        }
      }

      isMouseDown.current = false;
      isDragging.current = false;
      setSelectionBox(null);
    };

    container.addEventListener('mousedown', onMouseDown);
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);

    return () => {
      container.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
    };
  }, [getFilesInBox, getFileAtPosition, setSelectedFiles, selectedFiles, fileIds]);

  const handleContainerClick = useCallback((e) => {
    if (hasDragged.current) {
      hasDragged.current = false;
      return;
    }
    if (e.target.closest('.file-item')) {
      return;
    }
    if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a')) {
      return;
    }

    setSelectedFiles([]);
    shiftAnchorRef.current = null;
    preShiftSelectionRef.current = [];
    if (lastSelectedFileRef.current) {
      setFocusedFile(lastSelectedFileRef.current);
    }
  }, [setSelectedFiles]);

  if (!files || files.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
        <div className="text-center">
          <EmptyDirectoryIcon className="w-20 h-20 mx-auto mb-2" />
          <p className="text-[#555555]">此目录为空</p>
        </div>
      </div>
    );
  }

  const selectionBoxStyle = selectionBox ? {
    position: 'absolute',
    left: selectionBox.x,
    top: selectionBox.y,
    width: selectionBox.width,
    height: selectionBox.height,
    border: '1px solid #4a90d9',
    backgroundColor: 'rgba(74, 144, 217, 0.15)',
    pointerEvents: 'none',
    zIndex: 10,
  } : null;

  const listItemHeight = displaySize?.listItemHeight || 28;
  const rowGap = 2;

  const [containerWidth, setContainerWidth] = useState(0);
  const [containerHeight, setContainerHeight] = useState(0);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const updateSize = () => {
      const rect = container.getBoundingClientRect();
      setContainerWidth(rect.width);
      setContainerHeight(rect.height);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(container);

    return () => observer.disconnect();
  }, []);

  const rowsPerColumn = Math.max(1, Math.floor((containerHeight - 16) / (listItemHeight + rowGap)));

  const groupedFiles = useMemo(() => {
    if (files.length === 0) return [];

    const result = [];
    let currentColumn = [];

    for (const file of files) {
      if (currentColumn.length >= rowsPerColumn) {
        result.push(currentColumn);
        currentColumn = [];
      }
      currentColumn.push(file);
    }

    if (currentColumn.length > 0) {
      result.push(currentColumn);
    }

    return result;
  }, [files, rowsPerColumn]);

  const columnWidths = useMemo(() => {
    if (!files || files.length === 0) return {};

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const fontSize = displaySize?.listFontSize || displaySize?.fontSize || 13;
    ctx.font = `${fontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;

    const iconSize = displaySize?.listIconSize || Math.round(fontSize * 0.9);
    const padding = 16;

    const widths = {};
    for (const file of files) {
      const metrics = ctx.measureText(file.name);
      const width = Math.ceil(metrics.width + iconSize + padding + 8);
      widths[file.id] = Math.max(width, 50);
    }
    return widths;
  }, [files, displaySize]);

  const columnMaxWidths = useMemo(() => {
    const maxWidths = [];
    for (const column of groupedFiles) {
      let max = 0;
      for (const file of column) {
        const w = columnWidths[file.id] || 60;
        if (w > max) max = w;
      }
      maxWidths.push(Math.max(max, 50));
    }
    return maxWidths;
  }, [groupedFiles, columnWidths]);

  return (
    <div className="relative flex flex-col h-full bg-[#fafafa]">
      <div
        ref={containerRef}
        className="flex-1 overflow-x-auto overflow-y-hidden p-2 bg-[#fafafa] relative select-none"
        style={{ cursor: 'default' }}
        onClick={handleContainerClick}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (e.target.closest('.file-item')) return;
          if (onContextMenu) {
            onContextMenu(e, null, 'blank');
          }
        }}
      >
        <div
          className="flex gap-x-3 h-full"
          style={{
            minWidth: '100%',
          }}
        >
          {groupedFiles.map((columnFiles, colIndex) => {
            const columnWidth = columnMaxWidths[colIndex] || 60;

            return (
              <div
                key={colIndex}
                className="flex flex-col gap-y-0.5 flex-shrink-0"
                style={{
                  width: `${columnWidth}px`,
                  minWidth: `${columnWidth}px`,
                }}
              >
                {columnFiles.map((file) => {
                  const isSelected = selectedSet.has(file.id);
                  const isFocused = focusedFile === file.id;
                  const isRenaming = renamingFile === file.id;
                  const isCut = cutPaths ? cutPaths.has(file.id) : false;
                  return (
                    <MemoizedListItem
                      key={file.id}
                      file={file}
                      selected={isSelected}
                      focused={isFocused}
                      onSelect={handleFileClick}
                      onDoubleClick={onDoubleClick}
                      onContextMenu={handleFileContextMenu}
                      displaySize={displaySize}
                      isRenaming={isRenaming}
                      onRename={onRename}
                      isCut={isCut}
                    />
                  );
                })}
              </div>
            );
          })}
        </div>

        {selectionBoxStyle && <div style={selectionBoxStyle} />}
      </div>
    </div>
  );
}

export default React.memo(ListView);