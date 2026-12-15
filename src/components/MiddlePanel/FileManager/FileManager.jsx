// src/components/MiddlePanel/FileManager/FileManager.jsx
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useFileManager } from './hooks';
import { useFileViewData } from './core/useFileViewData';
import FileBreadcrumb from './FileBreadcrumb';
import FileSidebar from './FileSidebar';
import FileView from './FileView';
import IconSizeToast from './components/IconSizeToast';
import FileManagerToast from './FileManagerToast';
import { DialogRootContext } from './dialogs/DialogPortal';
import { useWindowPath } from '../../../store/windowPathStore';

function FileManager({
  sshConnected,
  onDisconnect,
  server,
  userUuid,
  isDesktopMode = false,
  initialCwd = '',
  onWindowMinimize,
  onWindowMaximize,
  onWindowClose,
  onWindowDragStart,
  isWindowActive = true,
  onWindowClick,
  windowId,
}) {
  const {
    directory: {
      currentPath,
      files,
      loading,
      homeDir,
      isInitialized,
      showHiddenFiles,
      history,
      historyIndex,
    },
    navigation: {
      navigateTo,
      goBack,
      goForward,
      loadDirectory,
      setShowHiddenFiles,
    },
    search: {
      searchQuery,
      setSearchQuery,
      searchResults,
      setSearchResults,
      isSearching,
    },
    ui: {
      currentView,
      setCurrentView,
      iconSize,
      setIconSize,
      selectedFiles,
      setSelectedFiles,
      renamingFile,
      setRenamingFile,
      contextMenu,
      setContextMenu,
      selectedViewModes,
      setSelectedViewModes,
      sortConfig,
      setSortConfig,
      visibleColumns,
      setVisibleColumns,
      columnMenu,
      setColumnMenu,
    },
    operations: {
      handleRenameConfirm,
      confirmNewItem,
      calculateSize,
      handleContextMenuAction,
      setDeleteDialog,
      setCompressDialog,
      setExtractDialog,
      openNewItemDialog,
      openPropertiesDialog,
      openDeleteDialog,
      openCompressDialog,
      openExtractDialog,
      closeNewItemDialog,
      closePropertiesDialog,
      closeDeleteDialog,
      closeCompressDialog,
      closeExtractDialog,
      clearSelection,
      handleDelete,
      handleCompress,
      handleExtract,
    },
    dialogs: {
      newItemDialog,
      propertiesDialog,
      deleteDialog,
      compressDialog,
      extractDialog,
      conflictDialog,
      handleConflictConfirm,
      handleConflictCancel,
    },
    handlers: {
      handleContextMenu,
      handleDoubleClick,
    },
    refs: {
      containerRef,
    },
    permissions: {
      permissionsDialog,
      openPermissionsDialog,
      closePermissionsDialog,
      handlePermissionsConfirm,
    },
  } = useFileManager({ sshConnected, userUuid, initialCwd });

  useWindowPath(windowId, currentPath);

  const isSearchMode = isSearching || searchResults.length > 0 || searchQuery.trim().length > 0;
  const sourceFiles = isSearchMode ? searchResults : files;

  // ============================================================
  // 🔥 图标大小浮窗（本 FileManager 实例私有）
  // ============================================================
  const [sizeToastVisible, setSizeToastVisible] = useState(false);
  const [sizeToastValue, setSizeToastValue] = useState(100);
  const sizeToastTimerRef = useRef(null);

  const showSizeToast = useCallback((value) => {
    setSizeToastValue(value);
    setSizeToastVisible(true);

    if (sizeToastTimerRef.current) {
      clearTimeout(sizeToastTimerRef.current);
    }
    sizeToastTimerRef.current = setTimeout(() => {
      setSizeToastVisible(false);
      sizeToastTimerRef.current = null;
    }, 1200);
  }, []);

  // 卸载时清理
  useEffect(() => {
    return () => {
      if (sizeToastTimerRef.current) {
        clearTimeout(sizeToastTimerRef.current);
        sizeToastTimerRef.current = null;
      }
    };
  }, []);

  const handleSortChange = useCallback((key, direction) => {
    console.log('📊 FileManager handleSortChange:', key, direction);
    setSortConfig({ key, direction });
    if (sshConnected && currentPath) {
      setTimeout(() => {
        loadDirectory(currentPath);
      }, 50);
    }
  }, [setSortConfig, sshConnected, currentPath, loadDirectory]);

  const wrappedHandleContextMenu = useCallback((e, file, menuType = 'file', customSelected = null) => {
    if (isSearchMode && menuType === 'blank') {
      handleContextMenu(e, file, 'findBlank', customSelected);
    } else {
      handleContextMenu(e, file, menuType, customSelected);
    }
  }, [handleContextMenu, isSearchMode]);

  const viewData = useFileViewData({
    files: sourceFiles,
    currentView,
    setCurrentView,
    iconSize,
    setIconSize,
    selectedFiles,
    setSelectedFiles,
    sortConfig,
    setSortConfig,
    selectedViewModes,
    setSelectedViewModes,
    visibleColumns,
    setVisibleColumns,
    currentPath,
    isSearchMode,
  });

  const prevIsActiveRef = useRef(isWindowActive);
  useEffect(() => {
    if (prevIsActiveRef.current === true && isWindowActive === false) {
      if (contextMenu) {
        setContextMenu(null);
      }
      if (columnMenu) {
        setColumnMenu(null);
      }
    }
    prevIsActiveRef.current = isWindowActive;
  }, [isWindowActive, contextMenu, setContextMenu, columnMenu, setColumnMenu]);

  // ============================================================
  // 🔥 FileManager 根 div ref
  //    供 7 个 Dialog 用 portal 挂载 → 弹层在文件管理器窗口内居中
  // ============================================================
  const dialogRootRef = useRef(null);
  return (
    <DialogRootContext.Provider value={dialogRootRef}>
      <div
        ref={(el) => {
          dialogRootRef.current = el;
          // 保留原有 containerRef 的语义（如果 hooks 里用了）
          if (containerRef) containerRef.current = el;
        }}
        className="flex-1 flex flex-col overflow-hidden h-full bg-[#fafafa] relative"
        data-filemanager-path={currentPath || ''}
        data-filemanager-active={isWindowActive ? 'true' : 'false'}
        onClick={() => {
          if (contextMenu) {
            setContextMenu(null);
          }
          if (columnMenu) {
            setColumnMenu(null);
          }
        }}
      >
        <FileBreadcrumb
          currentPath={currentPath}
          onNavigate={navigateTo}
          onGoBack={goBack}
          onGoForward={goForward}
          canGoBack={historyIndex > 0}
          canGoForward={historyIndex < history.length - 1}
          homeDir={homeDir}
          searchQuery={searchQuery}
          onSearch={setSearchQuery}
          onClearSearch={() => {
            setSearchQuery('');
            setSearchResults([]);
            clearSelection();
          }}
          isSearchMode={isSearchMode}
          viewMode={currentView}
          onViewModeChange={viewData.handleViewModeChange}
          selectedViewModes={selectedViewModes}
          onViewModesChange={setSelectedViewModes}
          sortConfig={sortConfig}
          onSortChange={handleSortChange}
          iconSize={iconSize}
          onIconSizeChange={setIconSize}
          onIconSizeChanged={showSizeToast}
          onWindowMinimize={onWindowMinimize}
          onWindowMaximize={onWindowMaximize}
          onWindowClose={onWindowClose}
          onWindowDragStart={onWindowDragStart}
          isWindowActive={isWindowActive}
          onWindowClick={onWindowClick}
          showHiddenFiles={showHiddenFiles}
          onToggleHiddenFiles={setShowHiddenFiles}
          pageSize={viewData.pageSize}
          onPageSizeChange={viewData.onPageSizeChange}
        />

        <div className="flex-1 flex overflow-hidden">
          <FileSidebar
            onNavigate={navigateTo}
            currentPath={currentPath}
            totalCount={files.length}
            homeDir={homeDir}
            showHiddenFiles={showHiddenFiles}
            onToggleHiddenFiles={setShowHiddenFiles}
            iconSize={iconSize}
            searchResults={searchResults}
            isSearchMode={isSearchMode}
            searchQuery={searchQuery}
          />

          <div className="flex-1 overflow-hidden">
            <FileView
              files={viewData.currentPageData}
              totalCount={viewData.totalCount}
              loading={loading}
              isSearchMode={isSearchMode}
              isSearching={isSearching}
              searchQuery={searchQuery}
              viewMode={currentView}
              selectedFiles={selectedFiles}
              setSelectedFiles={setSelectedFiles}
              displaySize={viewData.displaySize}
              onDoubleClick={handleDoubleClick}
              onContextMenu={wrappedHandleContextMenu}
              renamingFile={renamingFile}
              onRename={handleRenameConfirm}
              currentPage={viewData.currentPage}
              pageSize={viewData.pageSize}
              totalPages={viewData.totalPages}
              onPageChange={viewData.onPageChange}
              onPageSizeChange={viewData.onPageSizeChange}
              pageSizeOptions={viewData.pageSizeOptions}
              sortConfig={sortConfig}
              onSortChange={handleSortChange}
              visibleColumns={visibleColumns}
              onVisibleColumnsChange={setVisibleColumns}
              columnMenu={columnMenu}
              setColumnMenu={setColumnMenu}
              openNewItemDialog={openNewItemDialog}
              openPropertiesDialog={openPropertiesDialog}
              openDeleteDialog={openDeleteDialog}
              openCompressDialog={openCompressDialog}
              openExtractDialog={openExtractDialog}
              newItemDialog={newItemDialog}
              propertiesDialog={propertiesDialog}
              deleteDialog={deleteDialog}
              compressDialog={compressDialog}
              extractDialog={extractDialog}
              conflictDialog={conflictDialog}
              onConflictConfirm={handleConflictConfirm}
              onConflictCancel={handleConflictCancel}
              closeNewItemDialog={closeNewItemDialog}
              closePropertiesDialog={closePropertiesDialog}
              closeDeleteDialog={closeDeleteDialog}
              closeCompressDialog={closeCompressDialog}
              closeExtractDialog={closeExtractDialog}
              confirmNewItem={confirmNewItem}
              calculateSize={calculateSize}
              handleDelete={handleDelete}
              handleCompress={handleCompress}
              handleExtract={handleExtract}
              contextMenu={contextMenu}
              setContextMenu={setContextMenu}
              onContextMenuAction={handleContextMenuAction}
              currentPath={currentPath}
              onNavigate={navigateTo}
              permissionsDialog={permissionsDialog}
              openPermissionsDialog={openPermissionsDialog}
              closePermissionsDialog={closePermissionsDialog}
              handlePermissionsConfirm={handlePermissionsConfirm}
              iconSize={iconSize}
              onIconSizeChange={setIconSize}
              onIconSizeChanged={showSizeToast}
            />
          </div>
        </div>

        {/* 🔥 图标大小浮窗 */}
        <IconSizeToast visible={sizeToastVisible} value={sizeToastValue} />

        {/* 🔥 文件管理器专用 toast（已存在、失败提示等） */}
        <FileManagerToast />
      </div>
    </DialogRootContext.Provider>
  );
}

export default FileManager;
