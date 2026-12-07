// src/components/MiddlePanel/FileManager/components/ViewPagination.jsx

import React, { useState, useCallback, useMemo, memo } from 'react';
import { useTranslation } from 'react-i18next';

// 🔥 内置兜底默认值，避免上游漏传时渲染出零个 <option>
const DEFAULT_PAGE_SIZE_OPTIONS = [1, 100, 500, 1000, 2000, 5000, -1];

const ViewPagination = memo(({
  currentPage,
  totalPages,
  onPageChange,
  pageSize,
  onPageSizeChange,
  displaySize,
  scrollbarWidth = 0,
  totalCount = 0,
  pageSizeOptions = DEFAULT_PAGE_SIZE_OPTIONS,
}) => {
  const { t } = useTranslation();
  const [goToPage, setGoToPage] = useState('');

  const options = useMemo(() => {
    if (Array.isArray(pageSizeOptions) && pageSizeOptions.length > 0) {
      return pageSizeOptions;
    }
    return DEFAULT_PAGE_SIZE_OPTIONS;
  }, [pageSizeOptions]);

  const isNoPagination = pageSize === -1;
  const shouldShowPagination = !isNoPagination && totalCount > pageSize && totalPages > 1;

  const safePageSize = options.includes(pageSize) ? pageSize : options[0];

  const pageNumbers = useMemo(() => {
    if (isNoPagination || !shouldShowPagination) return [];
    const pages = [];
    const maxVisible = 5;
    let start = Math.max(1, currentPage - Math.floor(maxVisible / 2));
    let end = Math.min(totalPages, start + maxVisible - 1);

    if (end - start + 1 < maxVisible) {
      start = Math.max(1, end - maxVisible + 1);
    }

    for (let i = start; i <= end; i++) {
      pages.push(i);
    }
    return pages;
  }, [currentPage, totalPages, isNoPagination, shouldShowPagination]);

  const handlePageClick = useCallback((page) => {
    if (page >= 1 && page <= totalPages && page !== currentPage) {
      onPageChange(page);
    }
  }, [currentPage, totalPages, onPageChange]);

  // ============================================================
  // 🔥 跳转：超出范围不报错，自动夹到 [1, totalPages]
  // ============================================================
  const handleGoToPage = useCallback((e) => {
    e.preventDefault();

    const parsed = parseInt(goToPage, 10);
    if (isNaN(parsed)) return;

    let page = parsed;
    if (page < 1) page = 1;
    if (page > totalPages) page = totalPages;

    if (page !== currentPage) {
      onPageChange(page);
    }
    setGoToPage('');
  }, [goToPage, totalPages, currentPage, onPageChange]);

  const handlePageSizeChange = useCallback((e) => {
    const size = parseInt(e.target.value);
    onPageSizeChange(size);
    setGoToPage('');
  }, [onPageSizeChange]);

  const getPageSizeLabel = useCallback((size) => {
    if (size === -1) return t('fileItems.pagination.noPagination');
    return size;
  }, [t]);

  const fontSize = Math.round(12 * (displaySize?.scale || 1));

  const containerStyle = useMemo(() => ({
    right: `${16 + scrollbarWidth}px`,
    boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    fontSize: `${fontSize}px`,
  }), [scrollbarWidth, fontSize]);

  if (!shouldShowPagination) {
    return null;
  }

  return (
    <div
      className="absolute bottom-12 px-3 py-1.5 bg-[#f0f0f0] border border-[#d0d0d0] rounded shadow-sm flex items-center gap-1.5 z-20 select-none"
      style={containerStyle}
    >
      <button
        onClick={() => handlePageClick(1)}
        disabled={currentPage === 1}
        className={`px-1.5 py-0.5 rounded transition-colors ${
          currentPage === 1
            ? 'text-[#bbbbbb] cursor-not-allowed'
            : 'text-[#555555] hover:bg-[#e0e0e0]'
        }`}
        title={t('fileItems.pagination.first')}
      >
        «
      </button>

      <button
        onClick={() => handlePageClick(currentPage - 1)}
        disabled={currentPage === 1}
        className={`px-1.5 py-0.5 rounded transition-colors ${
          currentPage === 1
            ? 'text-[#bbbbbb] cursor-not-allowed'
            : 'text-[#555555] hover:bg-[#e0e0e0]'
        }`}
        title={t('fileItems.pagination.prev')}
      >
        ‹
      </button>

      {/* 🔥 页码按钮组：组内 gap 更小（gap-0.5 = 2px） */}
      <div className="flex items-center gap-0.5">
        {pageNumbers.map((page) => (
          <button
            key={page}
            onClick={() => handlePageClick(page)}
            className={`px-1.5 py-0.5 rounded transition-colors min-w-[24px] text-center ${
              page === currentPage
                ? 'bg-[#4a90d9] text-white'
                : 'text-[#555555] hover:bg-[#e0e0e0]'
            }`}
            style={{ fontSize: `${fontSize}px` }}
          >
            {page}
          </button>
        ))}
      </div>

      <button
        onClick={() => handlePageClick(currentPage + 1)}
        disabled={currentPage === totalPages}
        className={`px-1.5 py-0.5 rounded transition-colors ${
          currentPage === totalPages
            ? 'text-[#bbbbbb] cursor-not-allowed'
            : 'text-[#555555] hover:bg-[#e0e0e0]'
        }`}
        title={t('fileItems.pagination.next')}
      >
        ›
      </button>

      <button
        onClick={() => handlePageClick(totalPages)}
        disabled={currentPage === totalPages}
        className={`px-1.5 py-0.5 rounded transition-colors ${
          currentPage === totalPages
            ? 'text-[#bbbbbb] cursor-not-allowed'
            : 'text-[#555555] hover:bg-[#e0e0e0]'
        }`}
        title={t('fileItems.pagination.last')}
      >
        »
      </button>

      <span className="text-[#888888] mx-0.5">|</span>

      <select
        value={safePageSize}
        onChange={handlePageSizeChange}
        className="px-1 py-0.5 bg-white border border-[#d0d0d0] rounded text-sm focus:outline-none focus:border-[#4a90d9]"
        style={{ fontSize: `${fontSize}px` }}
      >
        {options.map((size) => (
          <option key={size} value={size}>{getPageSizeLabel(size)}</option>
        ))}
      </select>

      <span className="text-[#888888]">{t('fileItems.pagination.totalPages', { count: totalPages })}</span>

      {/* 🔥 noValidate：禁用浏览器原生 min/max 校验，完全交给 handleGoToPage 处理 */}
      <form onSubmit={handleGoToPage} noValidate className="flex items-center gap-0.5">
        <span className="text-[#888888] text-xs">{t('fileItems.pagination.goTo')}</span>
        <input
          type="number"
          min={1}
          max={totalPages}
          value={goToPage}
          onChange={(e) => setGoToPage(e.target.value)}
          className="w-8 px-0.5 py-0.5 bg-white border border-[#d0d0d0] rounded text-sm text-center focus:outline-none focus:border-[#4a90d9] [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          style={{ fontSize: `${fontSize}px` }}
          placeholder={t('fileItems.pagination.pagePlaceholder')}
        />
        <button
          type="submit"
          className="px-1.5 py-0.5 text-[#555555] hover:bg-[#e0e0e0] rounded transition-colors text-xs"
        >
          {t('fileItems.pagination.go')}
        </button>
      </form>
    </div>
  );
});

ViewPagination.displayName = 'ViewPagination';

export default ViewPagination;