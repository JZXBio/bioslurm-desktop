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
      setFiles,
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
    // 排序本身是前端行为；只有 basic ↔ full 模式变化时才由
    // useFileManager 的 listMode effect 重新加载完整元数据。
  }, [setSortConfig]);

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

  // 从终端/其他窗口切回文件管理器时自动刷新当前目录。
  // 新文件往往是终端里的流程刚刚生成的；之前只能手动刷新/Ctrl+R。
  // 做过短暂失焦保护（<1.5s 不刷新），避免快速 Alt-Tab 或点选文件时反复请求。
  const autoRefreshPrevActiveRef = useRef(isWindowActive);
  const autoRefreshInactiveAtRef = useRef(0);
  useEffect(() => {
    const wasActive = autoRefreshPrevActiveRef.current;
    autoRefreshPrevActiveRef.current = isWindowActive;

    if (wasActive && !isWindowActive) {
      autoRefreshInactiveAtRef.current = Date.now();
      return;
    }
    if (!wasActive && isWindowActive && autoRefreshInactiveAtRef.current) {
      const inactiveFor = Date.now() - autoRefreshInactiveAtRef.current;
      autoRefreshInactiveAtRef.current = 0;
      if (inactiveFor < 1500) return;
      if (!sshConnected || !currentPath || isSearchMode) return;
      console.log('📂 [FileManager] 窗口重新激活，自动刷新当前目录:', currentPath);
      loadDirectory(currentPath, { keepSelection: true, forceAgent: true, silent: true });
    }
  }, [isWindowActive, sshConnected, currentPath, isSearchMode, loadDirectory]);

  // 网格 basic 列表不携带 size；选中后再按路径取大小，恢复右下角总大小，
  // 避免为了 14 个选中文件重扫整个目录。最多一次补 1000 个文件。
  const sizeFetchInFlightRef = useRef(new Set());
  useEffect(() => {
    if (isSearchMode || !selectedFiles.length || !files?.length) return;
    const basicSelected = selectedFiles
      .map(id => files.find(f => f.id === id))
      .filter(f => f && !f.isDirectory && f.__basic && !f.__sizeKnown && !sizeFetchInFlightRef.current.has(f.path));
    if (!basicSelected.length) return;
    const paths = [...new Set(basicSelected.map(f => f.path).filter(Boolean))].slice(0, 1000);
    if (!paths.length) return;
    paths.forEach(p => sizeFetchInFlightRef.current.add(p));
    let cancelled = false;
    window.electronAPI?.sshGetFileSizes?.(paths).then((res) => {
      if (cancelled || !res?.success) return;
      const sizeMap = res.sizes || {};
      setFiles(prev => prev.map(f => {
        if (!f.__basic || f.isDirectory || f.__sizeKnown) return f;
        if (!Object.prototype.hasOwnProperty.call(sizeMap, f.path)) return f;
        return { ...f, size: Number(sizeMap[f.path]) || 0, __sizeKnown: true };
      }));
    }).catch((err) => {
      console.warn('⚠️ [FileManager] 获取选中文件大小失败:', err?.message || err);
    }).finally(() => {
      paths.forEach(p => sizeFetchInFlightRef.current.delete(p));
    });
    return () => { cancelled = true; };
  }, [selectedFiles, files, isSearchMode, setFiles]);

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
