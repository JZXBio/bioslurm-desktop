// src/components/MiddlePanel/FileManager/core/useFileViewData.js
import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import i18n from '../../../../i18n';

const PAGE_SIZE_OPTIONS = [1, 100, 500, 1000, 2000, 5000, -1];
const DEFAULT_PAGE_SIZE = 100;

// ============================================================
// 🔥 三个视图各自的两套系数（硬编码，HMR 可调）
// ============================================================
const GRID_VIEW_SCALE  = 1;
const GRID_ICON_SCALE  = 2.5;

const TABLE_VIEW_SCALE = 1.0;
const TABLE_ICON_SCALE = 1.8;

const LIST_VIEW_SCALE  = 0.9;
const LIST_ICON_SCALE  = 1.4;

// 🔥 Grid 视图 item 内边距基础值（原 8 → 改为 5，整体更紧凑）
const GRID_ITEM_PADDING_BASE = 3;

// 文字基准（再乘视图整体系数）
const BASE_FONT_SIZE   = 13;
// ListView 文字比 Grid/Table 稍大
const LIST_FONT_RATIO  = 1.2;

export function useFileViewData({
  files,
  currentView,
  setCurrentView,
  iconSize,
  setIconSize,
  selectedFiles,
  setSelectedFiles,
  sortConfig: globalSortConfig,
  setSortConfig: setGlobalSortConfig,
  selectedViewModes,
  setSelectedViewModes,
  visibleColumns,
  setVisibleColumns,
  currentPath,
  isSearchMode,
}) {
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => {
    try {
      const saved = parseInt(localStorage.getItem('bioslurm_page_size'));
      if (!isNaN(saved) && PAGE_SIZE_OPTIONS.includes(saved)) {
        return saved;
      }
    } catch (_) {}
    return DEFAULT_PAGE_SIZE;
  });
  const [tempSortConfig, setTempSortConfig] = useState(null);

  const prevPathRef = useRef(currentPath);

  useEffect(() => {
    if (prevPathRef.current !== currentPath) {
      prevPathRef.current = currentPath;
      setCurrentPage(1);
      setTempSortConfig(null);
    }
  }, [currentPath]);

  useEffect(() => {
    const totalPages = Math.max(1, Math.ceil(files.length / pageSize));
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [files.length, pageSize, currentPage]);

  const effectiveSortConfig = tempSortConfig || globalSortConfig;

  // ---------- 排序（原样保留）----------
  const sortedFiles = useMemo(() => {
    if (!files || files.length === 0) return [];

    const sorted = [...files];
    const { key, direction } = effectiveSortConfig;

    if (key === 'default' || !key || direction === 'none') {
      sorted.sort((a, b) => {
        if (a.isDirectory && !b.isDirectory) return -1;
        if (!a.isDirectory && b.isDirectory) return 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
      return sorted;
    }

    const dir = direction === 'asc' ? 1 : -1;

    sorted.sort((a, b) => {
      if (key === 'name') {
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase()) * dir;
      }
      if (key === 'path') {
        const pathA = a.path || a.name || '';
        const pathB = b.path || b.name || '';
        return pathA.localeCompare(pathB) * dir;
      }
      if (key === 'size') {
        if (a.isDirectory === b.isDirectory) {
          return ((a.size || 0) - (b.size || 0)) * dir;
        }
        if (a.isDirectory) return 1 * dir;
        if (b.isDirectory) return -1 * dir;
        return 0;
      }
      if (key === 'modified') {
        const timeA = a.modifyTime || '';
        const timeB = b.modifyTime || '';
        if (!timeA && !timeB) return 0;
        if (!timeA) return 1 * dir;
        if (!timeB) return -1 * dir;
        return timeA.localeCompare(timeB) * dir;
      }
      if (key === 'type') {
        const getTypeKey = (item) => {
          if (item.isDirectory) return `📁_${i18n.t('miscUi.folderLabel')}`;
          const parts = item.name.split('.');
          if (parts.length <= 1) return `📄_${i18n.t('miscUi.noExtension')}`;
          return parts[parts.length - 1].toLowerCase();
        };
        return getTypeKey(a).localeCompare(getTypeKey(b)) * dir;
      }
      if (key === 'owner') {
        return (a.owner || '').localeCompare(b.owner || '') * dir;
      }
      if (key === 'group') {
        return (a.group || '').localeCompare(b.group || '') * dir;
      }
      if (key === 'permissions') {
        return (a.permissions || '').localeCompare(b.permissions || '') * dir;
      }
      return 0;
    });

    return sorted;
  }, [files, effectiveSortConfig]);

  const totalCount = sortedFiles.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);

  const currentPageData = useMemo(() => {
    const start = (safeCurrentPage - 1) * pageSize;
    const end = Math.min(start + pageSize, totalCount);
    return sortedFiles.slice(start, end);
  }, [sortedFiles, safeCurrentPage, pageSize, totalCount]);

  if (currentPage !== safeCurrentPage && safeCurrentPage > 0) {
    setCurrentPage(safeCurrentPage);
  }

  // ============================================================
  // 🔥 displaySize：三视图各自独立
  //
  //   iconSize（全局滑块 75~200）→ 公共基准
  //   每个视图再叠自己的 整体系数 + 图标相对系数
  // ============================================================
  const displaySize = useMemo(() => {
    // 全局基准缩放：iconSize 以 100 为 1.0
    const globalScale = iconSize / 100;

    // ---------- GridView ----------
    const gridScale      = globalScale * GRID_VIEW_SCALE;
    const gridFontSize   = Math.round(BASE_FONT_SIZE * gridScale);
    const gridIconSize   = Math.round(gridFontSize * GRID_ICON_SCALE);

    // ---------- ListView ----------
    const listScale      = globalScale * LIST_VIEW_SCALE;
    const listFontSize   = Math.round(BASE_FONT_SIZE * listScale * LIST_FONT_RATIO);
    const listIconSize   = Math.round(listFontSize * LIST_ICON_SCALE);

    // ---------- TableView ----------
    const tableScale     = globalScale * TABLE_VIEW_SCALE;
    const tableFontSize  = Math.round(BASE_FONT_SIZE * tableScale);
    const tableIconSize  = Math.round(tableFontSize * TABLE_ICON_SCALE);

    return {
      iconSize,
      scale: globalScale,

      // 通用：不给视图专用的地方（Toolbar 等）用这个
      fontSize: gridFontSize,

      // ---- GridView ----
      gridFontSize,
      gridIconSize,
      gridItemWidth:  Math.round(90  * gridScale),
      gridItemHeight: Math.round(100 * gridScale),
      itemPadding:    Math.round(GRID_ITEM_PADDING_BASE * gridScale),

      // ---- ListView ----
      listFontSize,
      listIconSize,
      listItemHeight: Math.round(28 * listScale),

      // ---- TableView ----
      tableFontSize,
      tableIconSize,
      tableRowHeight: Math.round(24 * tableScale),
    };
  }, [iconSize]);

  const handleViewModeChange = useCallback((view) => {
    setCurrentView(view);
    setCurrentPage(1);
    setTempSortConfig(null);
  }, [setCurrentView]);

  const handleTempSortChange = useCallback((key, direction) => {
    if (key === 'default' || direction === 'none') {
      setTempSortConfig(null);
      return;
    }
    if (globalSortConfig.key === key && globalSortConfig.direction === direction) {
      setTempSortConfig(null);
      return;
    }
    setTempSortConfig({ key, direction });
    setCurrentPage(1);
  }, [globalSortConfig]);

  const clearTempSort = useCallback(() => {
    setTempSortConfig(null);
    setCurrentPage(1);
  }, []);

  const handlePageChange = useCallback((page) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page);
    }
  }, [totalPages]);

  const handlePageSizeChange = useCallback((size) => {
    setPageSize(size);
    setCurrentPage(1);
    try {
      localStorage.setItem('bioslurm_page_size', String(size));
    } catch (_) {}
  }, []);

  const handleNavigate = useCallback(() => {
    setTempSortConfig(null);
    setCurrentPage(1);
  }, []);

  return {
    currentPageData,
    totalCount,
    totalPages,
    currentPage,
    pageSize,
    onPageChange: handlePageChange,
    onPageSizeChange: handlePageSizeChange,
    pageSizeOptions: PAGE_SIZE_OPTIONS,
    displaySize,
    handleViewModeChange,
    sortConfig: effectiveSortConfig,
    globalSortConfig,
    setGlobalSortConfig,
    tempSortConfig,
    handleTempSortChange,
    clearTempSort,
    handleNavigate,
  };
}