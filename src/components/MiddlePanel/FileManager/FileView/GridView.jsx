// src/components/MiddlePanel/FileManager/FileView/GridView.jsx

import React, { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';
import GridItem from '../components/GridItem';
import EmptyDirectoryIcon from '../../../icons/FileTypes/EmptyDirectoryIcon';
import useClipboardStore from '../../../../store/clipboardStore';

const MemoizedGridItem = memo(GridItem);

function GridView({
  files,
  selectedFiles,
  setSelectedFiles,
  onDoubleClick,
  onContextMenu,
  displaySize,
  renamingFile,
  onRename,
  selectionController,
}) {
  const { t } = useTranslation();
  const containerRef = useRef(null);
  const [selectionBox, setSelectionBox] = useState(null);
  const selectionBoxRef = useRef(null);
  const selectionRafRef = useRef(null);
  const [focusedFile, setFocusedFile] = useState(null);
  // ============================================================
  // 🧪 临时调试：验证滚动容器是否被卸载重挂
  // ============================================================
  useEffect(() => {
    console.log('🔄 GridView mounted');
    return () => console.log('🔄 GridView unmounted');
  }, []);
  const isDragging = useRef(false);
  const dragStartPos = useRef({ x: 0, y: 0 });
  const isMouseDown = useRef(false);
  const hasDragged = useRef(false);
  const dragStartSelection = useRef([]);
  const shiftAnchorRef = useRef(null);
  const preShiftSelectionRef = useRef([]);

  // 🔥 记录鼠标最后扫过的文件 ID
  const lastHoveredFileRef = useRef(null);
  // 🔥 记录最后选中的文件（用于取消选择后保留 Focus）
  const lastSelectedFileRef = useRef(null);

  // ============================================================
  // 🔥 剪切路径集合：被剪切的文件加半透明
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
  const selectedFilesRef = useRef(selectedFiles);
  const fileIdsRef = useRef(fileIds);
  const selectionControllerRef = useRef(selectionController);
  selectedFilesRef.current = selectedFiles;
  fileIdsRef.current = fileIds;
  selectionControllerRef.current = selectionController;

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

  const handleFileClick = useCallback((fileId, event, options) => {
    if (!fileId || !setSelectedFiles) return;
    if (isDragging.current || hasDragged.current) return;

    setFocusedFile(fileId);
    lastHoveredFileRef.current = fileId;
    lastSelectedFileRef.current = fileId;

    if (selectionController?.handleSelect) {
      selectionController.handleSelect(fileId, event, options);
      return;
    }
    setSelectedFiles([fileId]);
  }, [selectionController, setSelectedFiles]);

  const handleFileContextMenu = useCallback((e, file) => {
    e.preventDefault();
    e.stopPropagation();

    const selectedArray = Array.isArray(selectedFiles) ? selectedFiles : [];

    setFocusedFile(file.id);
    lastHoveredFileRef.current = file.id;
    lastSelectedFileRef.current = file.id;

    if (selectionController?.selectForContextMenu) {
      selectionController.selectForContextMenu(file.id, selectedArray.includes(file.id));
    } else if (!selectedArray.includes(file.id)) {
      setSelectedFiles([file.id]);
      shiftAnchorRef.current = file.id;
      preShiftSelectionRef.current = [file.id];
    }

    if (onContextMenu) {
      onContextMenu(e, file, 'file', selectedArray.includes(file.id) ? selectedArray : [file.id]);
    }
  }, [selectedFiles, setSelectedFiles, onContextMenu, selectionController]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const onMouseDown = (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('button') || e.target.closest('input') || e.target.closest('a')) return;

      const rect = container.getBoundingClientRect();
      // Clicking/dragging the scrollbars must not start a marquee selection:
      // a selection box near the scrollbar can create horizontal overflow and
      // randomly pop up a horizontal scrollbar while dragging vertically.
      const inVerticalScrollbar = e.clientX >= rect.left + container.clientWidth;
      const inHorizontalScrollbar = e.clientY >= rect.top + container.clientHeight;
      if (inVerticalScrollbar || inHorizontalScrollbar) return;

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
          const boxSet = new Set(selected);
          const baseSet = new Set(base);
          result = [
            ...base.filter((id) => !boxSet.has(id)),
            ...selected.filter((id) => !baseSet.has(id)),
          ];
        } else if (isShift && shiftAnchorRef.current) {
          const anchorIndex = fileIdsRef.current.indexOf(shiftAnchorRef.current);
          if (anchorIndex !== -1) {
            const selectedIndices = selected.map(id => fileIdsRef.current.indexOf(id)).filter(idx => idx !== -1);
            if (selectedIndices.length > 0) {
              const minSelected = Math.min(...selectedIndices);
              const maxSelected = Math.max(...selectedIndices);
              const start = Math.min(anchorIndex, minSelected);
              const end = Math.max(anchorIndex, maxSelected);
              const range = fileIdsRef.current.slice(start, end + 1);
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

      if (isDragging.current && (selectionBoxRef.current || selectionBox)) {
        const activeBox = selectionBoxRef.current || selectionBox;
        const selected = getFilesInBox(activeBox);

        const isCtrl = e.ctrlKey || e.metaKey;
        const isShift = e.shiftKey;
        let result = [];

        if (selectionControllerRef.current?.applyBoxSelection) {
          result = selectionControllerRef.current.applyBoxSelection(selected, {
            shift: isShift,
            additive: isCtrl,
            baseSelection: dragStartSelection.current,
          }) || [];
        } else {
          if (isCtrl) {
          const base = dragStartSelection.current;
          const boxSet = new Set(selected);
          const baseSet = new Set(base);
          result = [
            ...base.filter((id) => !boxSet.has(id)),
            ...selected.filter((id) => !baseSet.has(id)),
          ];
          } else if (isShift && shiftAnchorRef.current) {
            const anchorIndex = fileIdsRef.current.indexOf(shiftAnchorRef.current);
            if (anchorIndex !== -1) {
              const selectedIndices = selected.map(id => fileIdsRef.current.indexOf(id)).filter(idx => idx !== -1);
              if (selectedIndices.length > 0) {
                const minSelected = Math.min(...selectedIndices);
                const maxSelected = Math.max(...selectedIndices);
                const start = Math.min(anchorIndex, minSelected);
                const end = Math.max(anchorIndex, maxSelected);
                const range = fileIdsRef.current.slice(start, end + 1);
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

        if (result.length > 0) {
          shiftAnchorRef.current = result[result.length - 1];
          preShiftSelectionRef.current = [...result];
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
  }, [getFilesInBox, getFileAtPosition, setSelectedFiles]);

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

    if (selectionController?.clearSelection) {
      selectionController.clearSelection();
    } else {
      setSelectedFiles([]);
      shiftAnchorRef.current = null;
      preShiftSelectionRef.current = [];
    }
    if (lastSelectedFileRef.current) {
      setFocusedFile(lastSelectedFileRef.current);
    }
  }, [setSelectedFiles, selectionController]);

  if (!files || files.length === 0) {
    return (
      <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
        <div className="text-center">
          <EmptyDirectoryIcon className="w-20 h-20 mx-auto mb-2" />
          <p className="text-[#555555]">{t('fileView.empty')}</p>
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

  return (
    <div className="relative flex flex-col h-full bg-[#fafafa]">
      {/* 🔥 网格滚动容器：
          - scrollbar-gutter: stable → 永远给滚动条预留空间，
            滚动条出现/消失都不会改变可用横向宽度，避免格子换行位置抖动
          - 自定义滚动条（12px），便于抓取且不突兀 */}
      <style>{`
        .gridview-scroll {
          scrollbar-gutter: stable;
          overflow-x: hidden;
        }
        .gridview-scroll::-webkit-scrollbar {
          width: 12px;
          height: 12px;
        }
        .gridview-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .gridview-scroll::-webkit-scrollbar-thumb {
          background: #b8b8b8;
          border-radius: 0;
        }
        .gridview-scroll::-webkit-scrollbar-thumb:hover {
          background: #989898;
        }
        .gridview-scroll::-webkit-scrollbar-corner {
          background: transparent;
        }
        .gridview-scroll::-webkit-scrollbar-button {
          display: none;
          width: 0;
          height: 0;
        }
      `}</style>

      <div
        ref={containerRef}
        data-file-scroll-root="true"
        className="gridview-scroll fv-scrollbar-cursor flex-1 overflow-y-auto overflow-x-hidden p-1 bg-[#fafafa] relative select-none"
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
        <div className="flex flex-wrap gap-0.5 p-1">
          {files.map((file) => {
            const isSelected = selectedSet.has(file.id);
            const isFocused = focusedFile === file.id;
            const isRenaming = renamingFile === file.id;
            const isCut = cutPaths ? cutPaths.has(file.id) : false;
            return (
              <MemoizedGridItem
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

        {selectionBoxStyle && <div style={selectionBoxStyle} />}
      </div>
    </div>
  );
}

export default React.memo(GridView);
