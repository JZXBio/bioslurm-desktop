// src/components/MiddlePanel/FileManager/FileBreadcrumb/index.jsx
import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import ViewToolbar from './ViewToolbar';

function FileBreadcrumb({
  currentPath,
  onNavigate,
  onGoBack,
  onGoForward,
  canGoBack,
  canGoForward,
  homeDir,
  searchQuery,
  onSearch,
  onClearSearch,
  isSearchMode,
  viewMode,
  onViewModeChange,
  selectedViewModes,
  onViewModesChange,
  sortConfig,
  onSortChange,
  iconSize,
  onIconSizeChange,
  onIconSizeChanged,   // 🔥 新增
  onWindowMinimize,
  onWindowMaximize,
  onWindowClose,
  onWindowDragStart,
  isWindowActive,
  onWindowClick,
  showHiddenFiles = false,
  onToggleHiddenFiles,
  pageSize = 100,
  onPageSizeChange,
}) {
  const { t } = useTranslation();
  const [inputValue, setInputValue] = useState(searchQuery || '');
  const [isPathMode, setIsPathMode] = useState(false);
  const [pathError, setPathError] = useState('');
  const [isInputFocused, setIsInputFocused] = useState(false);
  const scrollContainerRef = useRef(null);
  const [showScrollbar, setShowScrollbar] = useState(false);
  const [thumbWidth, setThumbWidth] = useState(100);
  const [thumbLeft, setThumbLeft] = useState(0);
  const isDraggingThumbRef = useRef(false);
  const rafRef = useRef(null);
  const resizeTimerRef = useRef(null);
  const wasBreadcrumbOverflowRef = useRef(false);

  const [dropdownState, setDropdownState] = useState({
    isOpen: false,
    path: '',
    folders: [],
    loading: false,
    buttonRect: null,
  });
  const dropdownRef = useRef(null);

  const isDraggingWindowRef = useRef(false);
  const mouseDownPosRef = useRef({ x: 0, y: 0 });
  const dragThreshold = 5;

  const safePath = (typeof currentPath === 'string' && currentPath.length > 0) ? currentPath : '/';
  const pathParts = safePath.split('/').filter(Boolean);

  const handleActivateWindow = useCallback(() => {
    if (onWindowClick) {
      onWindowClick();
    }
  }, [onWindowClick]);

  const clearContextMenu = useCallback(() => {
    const clearEvent = new CustomEvent('bioslurm-clear-contextmenu', {});
    window.dispatchEvent(clearEvent);
  }, []);

  useEffect(() => {
    setInputValue(searchQuery || '');
  }, [searchQuery]);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    let raf1 = null;
    let raf2 = null;

    raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const node = scrollContainerRef.current;
        if (!node) return;
        node.scrollLeft = node.scrollWidth;
        wasBreadcrumbOverflowRef.current = node.scrollWidth > node.clientWidth + 1;
      });
    });

    return () => {
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
    };
  }, [currentPath, pathParts.length]);

  const clearSearchInput = useCallback(() => {
    setInputValue('');
    setIsPathMode(false);
    setPathError('');
    if (onClearSearch) {
      onClearSearch();
    }
  }, [onClearSearch]);

  const safeNavigate = useCallback((path) => {
    clearContextMenu();
    if (onNavigate) {
      clearSearchInput();
      onNavigate(path);
    }
    setDropdownState(prev => ({ ...prev, isOpen: false }));
  }, [onNavigate, clearSearchInput, clearContextMenu]);

  const handleGoBack = useCallback((e) => {
    e?.stopPropagation();
    handleActivateWindow();
    clearContextMenu();
    clearSearchInput();
    onGoBack?.();
  }, [onGoBack, clearSearchInput, clearContextMenu, handleActivateWindow]);

  const handleGoForward = useCallback((e) => {
    e?.stopPropagation();
    handleActivateWindow();
    clearContextMenu();
    clearSearchInput();
    onGoForward?.();
  }, [onGoForward, clearSearchInput, clearContextMenu, handleActivateWindow]);

  const handleHome = useCallback((e) => {
    e?.stopPropagation();
    handleActivateWindow();
    clearContextMenu();
    clearSearchInput();
    safeNavigate(homeDir);
  }, [homeDir, safeNavigate, clearSearchInput, clearContextMenu, handleActivateWindow]);

  const handleRoot = useCallback((e) => {
    e?.stopPropagation();
    handleActivateWindow();
    clearContextMenu();
    clearSearchInput();
    safeNavigate('/');
  }, [safeNavigate, clearSearchInput, clearContextMenu, handleActivateWindow]);

  const handleBreadcrumbClick = useCallback((e, path) => {
    e?.stopPropagation();
    handleActivateWindow();
    clearContextMenu();
    clearSearchInput();
    safeNavigate(path);
  }, [safeNavigate, clearSearchInput, clearContextMenu, handleActivateWindow]);

  const updateScrollbar = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (!container) {
        rafRef.current = null;
        return;
      }

      const scrollWidth = container.scrollWidth;
      const clientWidth = container.clientWidth;
      const maxScroll = scrollWidth - clientWidth;

      if (maxScroll <= 0) {
        setShowScrollbar(false);
        rafRef.current = null;
        return;
      }

      setShowScrollbar(true);
      const thumbWidthPercent = (clientWidth / scrollWidth) * 100;
      setThumbWidth(Math.max(10, thumbWidthPercent));
      const scrollPercent = maxScroll > 0 ? container.scrollLeft / maxScroll : 0;
      const thumbLeftPercent = scrollPercent * (100 - thumbWidthPercent);
      setThumbLeft(thumbLeftPercent);
      rafRef.current = null;
    });
  }, []);

  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const handleScroll = () => {
      if (!isDraggingThumbRef.current) {
        updateScrollbar();
      }
    };

    container.addEventListener('scroll', handleScroll);

    const initTimer = setTimeout(updateScrollbar, 100);

    const resizeObserver = new ResizeObserver(() => {
      if (resizeTimerRef.current) {
        cancelAnimationFrame(resizeTimerRef.current);
      }
      resizeTimerRef.current = requestAnimationFrame(() => {
        const overflow = container.scrollWidth > container.clientWidth + 1;
        if (overflow && !wasBreadcrumbOverflowRef.current) {
          // When the breadcrumb becomes scrollable (e.g. after restoring the
          // window), keep the current directory visible at the right edge.
          container.scrollLeft = container.scrollWidth;
        }
        wasBreadcrumbOverflowRef.current = overflow;
        updateScrollbar();
        resizeTimerRef.current = null;
      });
    });
    resizeObserver.observe(container);

    return () => {
      container.removeEventListener('scroll', handleScroll);
      resizeObserver.disconnect();
      clearTimeout(initTimer);
      if (resizeTimerRef.current) {
        cancelAnimationFrame(resizeTimerRef.current);
        resizeTimerRef.current = null;
      }
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [pathParts, updateScrollbar]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
        setDropdownState(prev => ({ ...prev, isOpen: false }));
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchFolders = async (path) => {
    setDropdownState(prev => ({ ...prev, loading: true, folders: [] }));
    try {
      const result = await window.electronAPI.sshListFiles(path);
      if (result && result.success) {
        const fileList = Array.isArray(result.files) ? result.files : [];
        let folders = fileList.filter(f => f.isDirectory);
        folders.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
        setDropdownState(prev => ({
          ...prev,
          folders,
          loading: false,
        }));
      } else {
        setDropdownState(prev => ({ ...prev, folders: [], loading: false }));
      }
    } catch (error) {
      console.error('获取文件夹列表失败:', error);
      setDropdownState(prev => ({ ...prev, folders: [], loading: false }));
    }
  };

  const handleDropdownClick = (e, path) => {
    e.stopPropagation();
    handleActivateWindow();
    clearContextMenu();

    const rect = e.currentTarget.getBoundingClientRect();

    if (dropdownState.isOpen && dropdownState.path === path) {
      setDropdownState(prev => ({ ...prev, isOpen: false }));
      return;
    }

    setDropdownState({
      isOpen: true,
      path: path,
      folders: [],
      loading: true,
      buttonRect: rect,
    });

    fetchFolders(path);
  };

  const handleFolderSelect = (folderPath) => {
    setDropdownState(prev => ({ ...prev, isOpen: false }));
    clearContextMenu();
    clearSearchInput();
    onNavigate(folderPath);
  };

  // Only attach a native title when the breadcrumb label is actually clipped
  // (by text truncation or by the breadcrumb scroll viewport).
  const setBreadcrumbTitleIfClipped = useCallback((e, path) => {
    const el = e.currentTarget;
    let clipped = el.scrollWidth > el.clientWidth + 1;
    const container = scrollContainerRef.current;
    if (!clipped && container) {
      const elRect = el.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      clipped = elRect.left < containerRect.left - 1
        || elRect.right > containerRect.right + 1;
    }
    if (clipped) el.title = path;
    else el.removeAttribute('title');
  }, []);

  const handleSearchChange = (e) => {
    const value = e.target.value;
    setInputValue(value);
    setPathError('');

    if (value.includes('/')) {
      setIsPathMode(true);
    } else {
      setIsPathMode(false);
      onSearch(value);
    }
  };

  const executeSearch = async () => {
    const value = inputValue.trim();
    if (!value) return;

    if (value.includes('/')) {
      let targetPath = value;
      if (!targetPath.startsWith('/')) {
        targetPath = currentPath === '/' ? '/' + targetPath : currentPath + '/' + targetPath;
      }
      targetPath = targetPath.replace(/\/+/g, '/');

      try {
        const result = await window.electronAPI.sshExec(`test -d "${targetPath}" && echo "exists" || echo "not exists"`);
        if (result.success && result.stdout.trim() === 'exists') {
          setPathError('');
          clearContextMenu();
          clearSearchInput();
          onNavigate(targetPath);
        } else {
          setPathError(t('fileManager.path.notFound', { path: targetPath }));
          setTimeout(() => setPathError(''), 3000);
        }
      } catch (error) {
        console.error('检查路径失败:', error);
        setPathError(t('fileManager.path.checkFailed', { message: error.message }));
        setTimeout(() => setPathError(''), 3000);
      }
      return;
    }

    onSearch(value);
  };

  const handleSearchKeyDown = async (e) => {
    if (e.key === 'Enter') {
      handleActivateWindow();
      await executeSearch();
    }
  };

  const handleSearchClear = () => {
    clearContextMenu();
    clearSearchInput();
  };

  const getPlaceholder = () => {
    if (isInputFocused) {
      return t('fileManager.path.placeholderFocused');
    }
    return t('fileManager.path.placeholder');
  };

  const handleThumbMouseDown = (e) => {
    e.stopPropagation();
    e.preventDefault();
    isDraggingThumbRef.current = true;

    const container = scrollContainerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const scrollWidth = container.scrollWidth;
    const clientWidth = container.clientWidth;
    const maxScroll = scrollWidth - clientWidth;
    const trackWidth = container.clientWidth;
    const thumbWidthPx = (thumbWidth / 100) * trackWidth;
    const thumbMaxLeft = trackWidth - thumbWidthPx;
    const thumbRect = e.target.getBoundingClientRect();
    const offsetX = e.clientX - thumbRect.left;

    const handleMouseMove = (moveEvent) => {
      let x = moveEvent.clientX - rect.left;
      x = Math.max(0, Math.min(trackWidth, x));
      let thumbPos = x - offsetX;
      thumbPos = Math.max(0, Math.min(thumbMaxLeft, thumbPos));
      const scrollPercent = thumbPos / thumbMaxLeft;
      container.scrollLeft = scrollPercent * maxScroll;
      const newThumbLeftPercent = (thumbPos / trackWidth) * 100;
      setThumbLeft(newThumbLeftPercent);
    };

    const handleMouseUp = () => {
      isDraggingThumbRef.current = false;
      updateScrollbar();
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
    };

    document.addEventListener('mousemove', handleMouseMove);
    document.addEventListener('mouseup', handleMouseUp);
  };

  const handleTrackClick = (e) => {
    if (isDraggingThumbRef.current) return;
    if (e.target.closest('.thumb-handle')) return;

    const container = scrollContainerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    const scrollWidth = container.scrollWidth;
    const clientWidth = container.clientWidth;
    const maxScroll = scrollWidth - clientWidth;
    const x = e.clientX - rect.left;
    const thumbWidthPx = (thumbWidth / 100) * clientWidth;
    const adjustedX = Math.max(0, Math.min(clientWidth, x - thumbWidthPx / 2));
    const percent = adjustedX / (clientWidth - thumbWidthPx);
    container.scrollLeft = Math.max(0, Math.min(maxScroll, percent * maxScroll));
    updateScrollbar();
  };

  const handleMouseDown = (e) => {
    if (e.target.closest('button') ||
      e.target.closest('input') ||
      e.target.closest('select') ||
      e.target.closest('textarea') ||
      e.target.closest('.no-drag') ||
      e.target.closest('.thumb-handle') ||
      e.target.closest('.scroll-track')) {
      return;
    }

    mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
    isDraggingWindowRef.current = false;

    const handleGlobalMouseMove = (moveEvent) => {
      const dx = moveEvent.clientX - mouseDownPosRef.current.x;
      const dy = moveEvent.clientY - mouseDownPosRef.current.y;

      if (Math.abs(dx) > dragThreshold || Math.abs(dy) > dragThreshold) {
        if (!isDraggingWindowRef.current && onWindowDragStart) {
          isDraggingWindowRef.current = true;
          onWindowDragStart(e);
        }
      }
    };

    const handleGlobalMouseUp = () => {
      isDraggingWindowRef.current = false;
      document.removeEventListener('mousemove', handleGlobalMouseMove);
      document.removeEventListener('mouseup', handleGlobalMouseUp);
    };

    document.addEventListener('mousemove', handleGlobalMouseMove);
    document.addEventListener('mouseup', handleGlobalMouseUp);
  };

  const handleToggleHiddenFiles = useCallback(() => {
    if (onToggleHiddenFiles) {
      clearContextMenu();
      onToggleHiddenFiles(!showHiddenFiles);
    }
  }, [onToggleHiddenFiles, showHiddenFiles, clearContextMenu]);

  const renderDropdown = useCallback(() => {
    if (!dropdownState.isOpen) return null;

    const { folders, loading, buttonRect, path } = dropdownState;
    const total = folders.length;
    const tooMany = total > 50;

    if (!buttonRect) return null;

    let left = buttonRect.left;
    let top = buttonRect.bottom + 4;
    const dropdownWidth = 300;
    const dropdownMaxHeight = 320;

    if (left + dropdownWidth > window.innerWidth) {
      left = window.innerWidth - dropdownWidth - 10;
    }
    if (left < 10) left = 10;
    if (top + dropdownMaxHeight > window.innerHeight) {
      top = buttonRect.top - dropdownMaxHeight - 4;
    }
    if (top < 10) top = 10;

    return createPortal(
      <div
        ref={dropdownRef}
        className="dropdown-container bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-xl"
        style={{
          position: 'fixed',
          left: left,
          top: top,
          width: dropdownWidth + 'px',
          maxHeight: dropdownMaxHeight + 'px',
          zIndex: 999999,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          boxShadow: '0 10px 40px rgba(0,0,0,0.25)',
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation();
          e.preventDefault();
        }}
      >
        <div className="px-3 py-1.5 text-xs text-[#888888] border-b border-[#d0d0d0] bg-[#e8e8e8] flex items-center justify-between flex-shrink-0">
          <div
            className="min-w-0 flex flex-1 items-center gap-1"
            onMouseEnter={(e) => {
              const pathEl = e.currentTarget.querySelector('[data-breadcrumb-path="true"]');
              if (pathEl && pathEl.scrollWidth > pathEl.clientWidth + 1) {
                e.currentTarget.title = path;
              } else {
                e.currentTarget.removeAttribute('title');
              }
            }}
            onMouseLeave={(e) => e.currentTarget.removeAttribute('title')}
          >
            <span className="flex-shrink-0">{'\uD83D\uDCC1'}</span>
            <span data-breadcrumb-path="true" className="min-w-0 truncate">{path}</span>
          </div>
          <span className="text-[10px] flex-shrink-0 ml-2">{t('fileManager.path.subdirCount', { count: total })}</span>
        </div>
        <div className="flex-1 overflow-y-auto min-h-[40px]">
          {loading ? (
            <div className="px-4 py-3 text-sm text-[#888888] text-center">{t('fileManager.path.loading')}</div>
          ) : tooMany ? (
            <div className="px-4 py-3 text-sm text-[#888888] text-center">
              {t('fileManager.path.tooMany', { count: total })}
              <br />
              <button
                className="mt-1 text-blue-500 hover:text-blue-700 text-xs underline"
                onClick={() => handleFolderSelect(path)}
              >
                {t('fileManager.path.directJump')}
              </button>
            </div>
          ) : total === 0 ? (
            <div className="px-4 py-3 text-sm text-[#888888] text-center">{t('fileManager.path.empty')}</div>
          ) : (
            folders.map((folder) => (
              <div
                key={folder.name}
                className="px-3 py-1 text-sm text-[#333333] hover:bg-[#4a90d9] hover:text-white cursor-pointer transition-colors flex items-center gap-2 min-w-0"
                onMouseEnter={(e) => {
                  const nameEl = e.currentTarget.querySelector('[data-breadcrumb-folder-name="true"]');
                  if (nameEl && nameEl.scrollWidth > nameEl.clientWidth + 1) {
                    e.currentTarget.title = folder.name;
                  } else {
                    e.currentTarget.removeAttribute('title');
                  }
                }}
                onMouseLeave={(e) => e.currentTarget.removeAttribute('title')}
                onClick={() => handleFolderSelect(`${path}/${folder.name}`.replace(/\/+/g, '/'))}
              >
                <span>📁</span>
                <span data-breadcrumb-folder-name="true" className="min-w-0 flex-1 truncate">{folder.name}</span>
              </div>
            ))
          )}
        </div>
      </div>,
      document.body
    );
  }, [dropdownState]);

  return (
    <div
      className="flex items-center h-10 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0 gap-1.5 select-none overflow-hidden relative" data-window-titlebar="true"
      style={{ overflow: 'visible' }}
      onMouseDown={handleMouseDown}
    >
      {/* 后退按钮 */}
      <button
        onClick={handleGoBack}
        disabled={!canGoBack}
        className={`w-7 h-7 flex items-center justify-center rounded transition-colors flex-shrink-0 z-10 no-drag ${
          canGoBack ? 'hover:bg-[#e0e0e0] text-[#555555] hover:text-[#1a1a1a]' : 'text-[#bbbbbb] cursor-not-allowed'
        }`}
        title={t('fileManager.nav.back')}
      >
        <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
          <path d="M10 12.5L5.5 8 10 3.5l.8.8L7.1 8l3.7 3.7-.8.8z" />
        </svg>
      </button>

      {/* 前进按钮 */}
      <button
        onClick={handleGoForward}
        disabled={!canGoForward}
        className={`w-7 h-7 flex items-center justify-center rounded transition-colors flex-shrink-0 z-10 no-drag ${
          canGoForward ? 'hover:bg-[#e0e0e0] text-[#555555] hover:text-[#1a1a1a]' : 'text-[#bbbbbb] cursor-not-allowed'
        }`}
        title={t('fileManager.nav.forward')}
      >
        <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
          <path d="M6 3.5L10.5 8 6 12.5l-.8-.8L8.9 8 5.2 4.3l.8-.8z" />
        </svg>
      </button>

      {/* 主页按钮 */}
      <button
        onClick={handleHome}
        className="w-7 h-7 flex items-center justify-center rounded hover:bg-[#e0e0e0] text-[#555555] hover:text-[#1a1a1a] transition-colors flex-shrink-0 z-10 no-drag"
        title={t('fileManager.nav.home')}
      >
        <svg viewBox="0 0 16 16" className="w-4 h-4" fill="currentColor">
          <path d="M8 1L1 7v8h4V9h6v6h4V7L8 1z" />
        </svg>
      </button>

      <div className="w-px h-6 bg-[#d0d0d0] flex-shrink-0 z-10" />

      {/* 面包屑 */}
      <div className="flex-1 relative min-w-0 h-full z-10 overflow-visible">
        <div
          ref={scrollContainerRef}
          className="flex items-center h-full overflow-x-auto gap-0.5 select-none"
          style={{
            scrollbarWidth: 'none',
            msOverflowStyle: 'none',
            overflowY: 'visible',
          }}
        >
          <style>{`
            .breadcrumb-scroll::-webkit-scrollbar { display: none; }
          `}</style>

          {/* 根目录 */}
          <button
            onClick={handleRoot}
            className="px-2 py-0.5 text-sm text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0] rounded transition-colors flex-shrink-0 select-none no-drag"
          >
            /
          </button>

          {/* 路径各部分 */}
          {pathParts.map((part, index) => {
            const path = '/' + pathParts.slice(0, index + 1).join('/');
            const isLast = index === pathParts.length - 1;
            const parentPath = '/' + pathParts.slice(0, index).join('/');

            return (
              <div key={index} className="flex items-center flex-shrink-0 select-none">
                <button
                  className="w-5 h-5 flex items-center justify-center text-[#888888] hover:text-[#1a1a1a] hover:bg-[#e0e0e0] rounded transition-colors no-drag"
                  onClick={(e) => handleDropdownClick(e, parentPath || '/')}
                  title={t('fileManager.nav.subdirs')}
                >
                  <svg viewBox="0 0 16 16" className="w-3 h-3" fill="currentColor">
                    <path d="M5 3l5 5-5 5V3z" />
                  </svg>
                </button>

                <button
                  onClick={(e) => handleBreadcrumbClick(e, path)}
                  onMouseEnter={(e) => setBreadcrumbTitleIfClipped(e, path)}
                  onMouseLeave={(e) => e.currentTarget.removeAttribute('title')}
                  className={`px-2 py-0.5 text-sm rounded transition-colors select-none whitespace-nowrap no-drag ${
                    isLast ? 'text-[#1a1a1a] bg-[#e0e0e0] font-medium' : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
                  }`}
                >
                  {part}
                </button>
              </div>
            );
          })}
        </div>

        {/* 滚动条 */}
        {showScrollbar && (
          <div
            className="absolute bottom-0 left-0 right-0 cursor-pointer group scroll-track"
            style={{
              height: '6px',
              background: 'rgba(200, 200, 200, 0.25)',
              borderRadius: '3px',
              transition: 'height 0.15s ease',
            }}
            onMouseEnter={(e) => { e.currentTarget.style.height = '8px'; }}
            onMouseLeave={(e) => { e.currentTarget.style.height = '6px'; }}
            onMouseDown={handleTrackClick}
          >
            <div
              className="thumb-handle h-full rounded-full transition-all duration-200"
              style={{
                background: '#909090',
                width: `${thumbWidth}%`,
                marginLeft: `${thumbLeft}%`,
                transition: isDraggingThumbRef.current ? 'none' : 'margin-left 0.1s ease, background 0.2s ease',
                cursor: 'pointer',
                height: '100%',
                borderRadius: '3px',
              }}
              onMouseDown={handleThumbMouseDown}
              onMouseEnter={(e) => { e.currentTarget.style.background = '#6a6a6a'; }}
              onMouseLeave={(e) => {
                if (!isDraggingThumbRef.current) {
                  e.currentTarget.style.background = '#909090';
                }
              }}
            />
          </div>
        )}
      </div>

      {/* 搜索框 */}
      <div className="flex items-center gap-1 flex-shrink-0 z-10 no-drag ml-[50px]">
        <input
          type="text"
          value={inputValue}
          onChange={handleSearchChange}
          onKeyDown={handleSearchKeyDown}
          onFocus={() => setIsInputFocused(true)}
          onBlur={() => setIsInputFocused(false)}
          placeholder={getPlaceholder()}
          className={`w-32 px-2 py-1 text-sm bg-[#fafafa] text-[#333333] border rounded focus:outline-none focus:border-[#4a90d9] transition-all focus:w-[19rem] ${
            isPathMode ? 'border-blue-400' : 'border-[#d0d0d0]'
          }`}
          spellCheck={false}
        />
        {inputValue && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleActivateWindow();
              handleSearchClear();
            }}
            className="text-xs text-[#888888] hover:text-[#333333]"
          >
            ✕
          </button>
        )}
        {isSearchMode && (
          <span className="text-xs text-blue-500 ml-1">🔍</span>
        )}
        {pathError && (
          <span className="text-xs text-red-500 ml-1">❌ {pathError}</span>
        )}
      </div>

      {/* 分隔线 */}
      <div className="w-px h-6 bg-[#d0d0d0] flex-shrink-0 z-10" />

      {/* 工具栏 */}
      <ViewToolbar
        viewMode={viewMode}
        onViewModeChange={onViewModeChange}
        selectedViewModes={selectedViewModes}
        onViewModesChange={onViewModesChange}
        sortConfig={sortConfig}
        onSortChange={onSortChange}
        iconSize={iconSize}
        onIconSizeChange={onIconSizeChange}
        onIconSizeChanged={onIconSizeChanged} 
        onActivateWindow={handleActivateWindow}
        showHiddenFiles={showHiddenFiles}
        onToggleHiddenFiles={handleToggleHiddenFiles}
        pageSize={pageSize}
        onPageSizeChange={onPageSizeChange}
      />

      {/* 窗口控制按钮 */}
      <div className="w-px h-6 bg-[#d0d0d0] ml-1 flex-shrink-0 z-10" />
      <div className="flex items-center gap-1 flex-shrink-0 z-10 no-drag">
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleActivateWindow();
            onWindowMinimize?.();
          }}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
          title={t('fileManager.nav.minimize')}
        >
          <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
            <rect width="10" height="1" y="4.5" />
          </svg>
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleActivateWindow();
            onWindowMaximize?.();
          }}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
          title={t('fileManager.nav.maximize')}
        >
          <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
            <rect x="0.5" y="0.5" width="9" height="9" />
          </svg>
        </button>
        <button
          onClick={(e) => {
            e.stopPropagation();
            handleActivateWindow();
            onWindowClose?.();
          }}
          className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 text-[#666666] hover:text-white transition-colors"
          title={t('fileManager.nav.close')}
        >
          <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
            <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
            <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
          </svg>
        </button>
      </div>

      {/* 下拉菜单 */}
      {renderDropdown()}
    </div>
  );
}

export default FileBreadcrumb;
