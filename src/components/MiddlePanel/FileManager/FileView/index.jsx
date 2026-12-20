// src/components/MiddlePanel/FileManager/FileView/index.jsx
import React, { useMemo, useCallback, useState, useEffect, memo, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import GridView from './GridView';
import ListView from './ListView';
import TableView from './TableView';
import EmptyDirectoryIcon from '../../../icons/FileTypes/EmptyDirectoryIcon';
import ViewPagination from '../components/ViewPagination';
import FileContextMenu from '../FileContextMenu';
import DialogNewItem from '../dialogs/DialogNewItem';
import DialogDelete from '../dialogs/DialogDelete';
import DialogProperties from '../dialogs/DialogProperties';
import DialogCompress from '../dialogs/DialogCompress';
import DialogExtract from '../dialogs/DialogExtract';
import DialogConflict from '../dialogs/DialogConflict';
import DialogPermissions from '../dialogs/DialogPermissions';
import { formatSize } from '../utils/fileHelpers';
import { useFileSelectionController } from './useFileSelectionController';

const FileView = memo(({
  files,
  totalCount,
  loading,
  isSearchMode,
  isSearching,
  searchQuery,
  viewMode,
  selectedFiles,
  setSelectedFiles,
  displaySize,
  onDoubleClick,
  onContextMenu,
  renamingFile,
  onRename,
  currentPage,
  pageSize,
  totalPages,
  onPageChange,
  onPageSizeChange,
  sortConfig,
  onSortChange,
  visibleColumns,
  onVisibleColumnsChange,
  columnMenu,
  setColumnMenu,
  openNewItemDialog,
  openPropertiesDialog,
  openDeleteDialog,
  openCompressDialog,
  openExtractDialog,
  newItemDialog,
  propertiesDialog,
  deleteDialog,
  compressDialog,
  extractDialog,
  conflictDialog,
  onConflictConfirm,
  onConflictCancel,
  closeNewItemDialog,
  closePropertiesDialog,
  closeDeleteDialog,
  closeCompressDialog,
  closeExtractDialog,
  confirmNewItem,
  calculateSize,
  handleDelete,
  handleCompress,
  handleExtract,
  contextMenu,
  setContextMenu,
  onContextMenuAction,
  currentPath,
  onNavigate,
  pageSizeOptions = [],
  permissionsDialog,
  openPermissionsDialog,
  closePermissionsDialog,
  handlePermissionsConfirm,
  iconSize,
  onIconSizeChange,
  onIconSizeChanged,
}) => {
  const { t } = useTranslation();
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const containerRef = useRef(null);
  const scrollPositionsRef = useRef(new Map());
  const selectionController = useFileSelectionController({
    files,
    selectedFiles,
    setSelectedFiles,
  });

  useEffect(() => {
    const outer = document.createElement('div');
    outer.style.visibility = 'hidden';
    outer.style.overflow = 'scroll';
    document.body.appendChild(outer);
    const inner = document.createElement('div');
    outer.appendChild(inner);
    const width = outer.offsetWidth - inner.offsetWidth;
    document.body.removeChild(outer);
    setScrollbarWidth(width || 0);
  }, []);

  // Remember scroll offset per directory/page/view. The actual scrolling
  // element differs between grid/list/table, so views mark their root with
  // data-file-scroll-root.
  useEffect(() => {
    const scrollEl = containerRef.current?.querySelector('[data-file-scroll-root]');
    if (!scrollEl) return undefined;
    const key = `${currentPath || ''}|${viewMode}|${currentPage || 1}|${isSearchMode ? 'search' : 'files'}`;
    const save = () => {
      // During a directory switch the old Grid/List/Table may already be
      // detached; its scrollTop reads as 0 and must not overwrite the value
      // captured by the scroll listener.
      if (!scrollEl.isConnected) return;
      // Maximizing the window can temporarily remove the scrollbar and clamp
      // scrollTop to 0. Keep the remembered offset so restoring the window
      // returns to the previous position instead of jumping to the top.
      const hasScrollRange = scrollEl.scrollHeight - scrollEl.clientHeight > 1;
      if (!hasScrollRange) return;
      scrollPositionsRef.current.set(key, {
        top: scrollEl.scrollTop,
        left: scrollEl.scrollLeft,
      });
    };
    const restore = () => {
      if (!scrollEl.isConnected) return;
      const saved = scrollPositionsRef.current.get(key);
      if (!saved) return;
      if (scrollEl.scrollTop !== saved.top) scrollEl.scrollTop = saved.top;
      if (scrollEl.scrollLeft !== saved.left) scrollEl.scrollLeft = saved.left;
    };
    scrollEl.addEventListener('scroll', save, { passive: true });
    const raf = requestAnimationFrame(restore);
    let resizeRaf = 0;
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          cancelAnimationFrame(resizeRaf);
          resizeRaf = requestAnimationFrame(restore);
        })
      : null;
    resizeObserver?.observe(scrollEl);
    return () => {
      save();
      cancelAnimationFrame(raf);
      cancelAnimationFrame(resizeRaf);
      resizeObserver?.disconnect();
      scrollEl.removeEventListener('scroll', save);
    };
  }, [currentPath, viewMode, currentPage, isSearchMode, loading, files.length]);

  // Ctrl + 滚轮 控制图标大小
  useEffect(() => {
    const handleWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;

      const activeElement = document.activeElement;
      if (activeElement && (activeElement.tagName === 'INPUT' ||
                            activeElement.tagName === 'TEXTAREA' ||
                            activeElement.tagName === 'SELECT')) {
        return;
      }

      const container = containerRef.current;
      if (container && !container.contains(e.target)) {
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      const delta = e.deltaY > 0 ? -5 : 5;
      const newSize = Math.min(200, Math.max(75, (iconSize || 100) + delta));

      if (onIconSizeChange) {
        onIconSizeChange(newSize);
      }
      if (onIconSizeChanged) {
        onIconSizeChanged(newSize);
      }
    };

    document.addEventListener('wheel', handleWheel, { passive: false, capture: true });

    return () => {
      document.removeEventListener('wheel', handleWheel, { capture: true });
    };
  }, [iconSize, onIconSizeChange, onIconSizeChanged]);

  // 监听清除右键菜单事件
  useEffect(() => {
    const handleClearContextMenu = () => {
      if (contextMenu) setContextMenu(null);
      if (columnMenu) setColumnMenu(null);
    };

    window.addEventListener('bioslurm-clear-contextmenu', handleClearContextMenu);

    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (contextMenu) setContextMenu(null);
        if (columnMenu) setColumnMenu(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('bioslurm-clear-contextmenu', handleClearContextMenu);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu, columnMenu, setContextMenu, setColumnMenu]);

  const handleViewDoubleClick = useCallback((e) => {
    e.stopPropagation();
    e.preventDefault();
  }, []);

  // ============================================================
  // 🔥 修复：selectedFiles 是 id 数组，必须用 f.id 匹配
  // ============================================================
  const selectedStats = useMemo(() => {
    let folders = 0;
    let filesCount = 0;
    let totalSize = 0;
    let hasUnknownSize = false;
    const target = Array.isArray(selectedFiles) ? selectedFiles : [];
    if (target && target.length > 0) {
      target.forEach(id => {
        const file = files.find(f => f.id === id);
        if (file) {
          if (file.isDirectory) {
            folders++;
          } else {
            filesCount++;
            totalSize += file.size || 0;
            if (file.__basic && !file.__sizeKnown) hasUnknownSize = true;
          }
        }
      });
    }
    return { folders, filesCount, totalSize, hasUnknownSize, total: target.length };
  }, [selectedFiles, files]);

  const renderContent = useCallback(() => {
    if (loading) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
          <div className="text-center">
            <svg className="animate-spin h-10 w-10 mx-auto mb-3 text-[#4a90d9]" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <p className="text-[#4a90d9]">{t('fileView.loading')}</p>
          </div>
        </div>
      );
    }

    if (isSearching) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
          <div className="text-center">
            <svg className="animate-spin h-10 w-10 mx-auto mb-3 text-[#4a90d9]" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            <p className="text-[#4a90d9]">{t('fileView.searching')}</p>
          </div>
        </div>
      );
    }

    if (isSearchMode && searchQuery && files.length === 0) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
          <div className="text-center">
            <div className="text-4xl mb-2 text-[#999999]">🔍</div>
            <p className="text-[#555555]">{t('fileView.noResults')}</p>
            <p className="text-sm text-[#888888]">{t('fileView.searchLabel', { query: searchQuery })}</p>
          </div>
        </div>
      );
    }

    if (files.length === 0) {
      return (
        <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
          <div className="text-center">
            <EmptyDirectoryIcon className="w-20 h-20 mx-auto mb-2" />
            <p className="text-[#555555]">{t('fileView.empty')}</p>
          </div>
        </div>
      );
    }

    switch (viewMode) {
      case 'grid':
        return (
          <GridView
            files={files}
            selectedFiles={selectedFiles}
            setSelectedFiles={setSelectedFiles}
            selectionController={selectionController}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
            displaySize={displaySize}
            renamingFile={renamingFile}
            onRename={onRename}
          />
        );
      case 'list':
        return (
          <ListView
            files={files}
            selectedFiles={selectedFiles}
            setSelectedFiles={setSelectedFiles}
            selectionController={selectionController}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
            displaySize={displaySize}
            renamingFile={renamingFile}
            onRename={onRename}
          />
        );
      case 'table':
        return (
          <TableView
            files={files}
            selectedFiles={selectedFiles}
            setSelectedFiles={setSelectedFiles}
            selectionController={selectionController}
            onDoubleClick={onDoubleClick}
            onContextMenu={onContextMenu}
            displaySize={displaySize}
            sortConfig={sortConfig}
            onSortChange={onSortChange}
            visibleColumns={visibleColumns}
            onVisibleColumnsChange={onVisibleColumnsChange}
            renamingFile={renamingFile}
            onRename={onRename}
            currentPath={currentPath}
            columnMenu={columnMenu}
            setColumnMenu={setColumnMenu}
            onNavigate={onNavigate}
            onCalculateSize={calculateSize}
            isSearchMode={isSearchMode}
          />
        );
      default:
        return (
          <div className="w-full h-full flex items-center justify-center bg-[#fafafa] select-none">
            <div className="text-center text-[#888888]">{t('fileView.unknownView')}</div>
          </div>
        );
    }
  }, [
    loading, isSearching, isSearchMode, searchQuery, files,
    viewMode, selectedFiles, setSelectedFiles, onDoubleClick,    onContextMenu, displaySize, renamingFile, onRename,
    selectionController,
    sortConfig, onSortChange, visibleColumns, onVisibleColumnsChange,
    columnMenu, setColumnMenu, currentPath, onNavigate,
    calculateSize
  ]);

  const handleContentContextMenu = useCallback((e) => {
    if (e.target.closest('.file-item') || e.target.closest('.ag-row')) {
      return;
    }
    if (e.target.closest('.ag-header')) {
      return;
    }
    if (e.target.closest('button') ||
        e.target.closest('input') ||
        e.target.closest('select') ||
        e.target.closest('textarea')) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    if (columnMenu) setColumnMenu(null);

    if (onContextMenu) {
      const menuType = isSearchMode ? 'findBlank' : 'blank';
      onContextMenu(e, null, menuType);
    }
  }, [onContextMenu, columnMenu, setColumnMenu, isSearchMode]);

  return (
    <div
      ref={containerRef}
      id="file-view-container"
      data-file-view-container="true"
      tabIndex={0}
      className="relative flex flex-col w-full h-full bg-[#fafafa] overflow-hidden outline-none"
      onMouseDown={(e) => {
        if (containerRef.current && document.activeElement !== containerRef.current) {
          const t = e.target;
          if (t && typeof t.closest === 'function') {
            if (
              t.closest('input') ||
              t.closest('textarea') ||
              t.closest('select') ||
              t.closest('button')
            ) {
              return;
            }
          }
          containerRef.current.focus({ preventScroll: true });
        }
      }}
      onDoubleClick={handleViewDoubleClick}
    >
      <div
        className="flex-1 min-h-0 w-full overflow-hidden"
        onContextMenu={handleContentContextMenu}
      >
        {renderContent()}
      </div>

      <ViewPagination
        currentPage={currentPage}
        totalPages={totalPages}
        onPageChange={onPageChange}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
        displaySize={displaySize}
        scrollbarWidth={scrollbarWidth}
        totalCount={totalCount}
        pageSizeOptions={pageSizeOptions}
      />

      {selectedStats.total > 0 && (
        <div
          className="absolute bottom-4 px-3 py-1.5 bg-[#f0f0f0] border border-[#d0d0d0] rounded shadow-sm text-xs text-[#555555] pointer-events-none z-20 select-none"
          style={{
            right: `${16 + scrollbarWidth}px`,
            boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
            fontSize: `${Math.round(12 * (displaySize?.scale || 1))}px`,
          }}
        >
          {t('fileView.selectedCount', { count: selectedStats.total })}
          {selectedStats.folders > 0 && selectedStats.filesCount > 0 && (
            ` ${t('fileView.selectedFolders', { count: selectedStats.folders })} ${t('fileView.selectedFiles', { count: selectedStats.filesCount })}`
          )}
          {selectedStats.folders > 0 && selectedStats.filesCount === 0 && (
            ` ${t('fileView.selectedFolders', { count: selectedStats.folders })}`
          )}
          {selectedStats.folders === 0 && selectedStats.filesCount > 0 && (
            ` ${t('fileView.selectedFiles', { count: selectedStats.filesCount })}`
          )}
          {selectedStats.filesCount > 0 && !selectedStats.hasUnknownSize && ` ${formatSize(selectedStats.totalSize)}`}
        </div>
      )}

      {contextMenu && createPortal(
        <FileContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          file={contextMenu.file}
          selectedFiles={contextMenu.selectedFiles || []}
          currentPath={currentPath}
          onClose={() => setContextMenu(null)}
          onAction={onContextMenuAction}
          iconSize={displaySize.iconSize}
          menuType={contextMenu.menuType}
          containerRect={contextMenu.containerRect}
        />,
        document.body
      )}

      <DialogNewItem
        isOpen={!!newItemDialog}
        type={newItemDialog?.type || 'folder'}
        currentPath={currentPath}
        existingNames={newItemDialog?.existingNames || { files: [], folders: [] }}
        onConfirm={(name) => confirmNewItem(name, newItemDialog?.type || 'folder')}
        onCancel={closeNewItemDialog}
      />

      <DialogProperties
        isOpen={!!propertiesDialog}
        mode={propertiesDialog?.mode || 'single'}
        file={propertiesDialog?.file || null}
        selectedFiles={propertiesDialog?.selectedFiles || []}
        currentPath={currentPath}
        files={propertiesDialog?.files || []}
        searchResults={propertiesDialog?.searchResults || []}
        onClose={closePropertiesDialog}
        onCalculateSize={calculateSize}
        onOpenPermissions={openPermissionsDialog}
      />

      <DialogDelete
        isOpen={!!deleteDialog}
        files={deleteDialog?.files || []}
        onConfirm={() => handleDelete(deleteDialog?.files || [])}
        onCancel={closeDeleteDialog}
      />

      <DialogCompress
        isOpen={!!compressDialog}
        files={compressDialog?.files || []}
        onConfirm={handleCompress}
        onCancel={closeCompressDialog}
      />

      <DialogExtract
        isOpen={!!extractDialog}
        file={extractDialog?.file || null}
        currentPath={currentPath}
        onConfirm={handleExtract}
        onCancel={closeExtractDialog}
      />

      <DialogConflict
        isOpen={!!conflictDialog}
        conflicts={conflictDialog?.conflicts || []}
        targetPath={conflictDialog?.targetPath || ''}
        onConfirm={onConflictConfirm}
        onCancel={onConflictCancel}
      />

      <DialogPermissions
        isOpen={!!permissionsDialog}
        files={permissionsDialog?.files || []}
        currentPath={permissionsDialog?.path || currentPath}
        onConfirm={handlePermissionsConfirm}
        onCancel={closePermissionsDialog}
      />
    </div>
  );
});

FileView.displayName = 'FileView';

export default FileView;
