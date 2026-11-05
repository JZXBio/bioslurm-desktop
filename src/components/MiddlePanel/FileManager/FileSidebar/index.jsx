// src/components/MiddlePanel/FileManager/FileSidebar/index.jsx
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { getCurrentUserUuid } from '../../../../services/userService';
import useFileManagerToastStore from '../../../../store/fileManagerToastStore';
import { DialogRootContext } from '../dialogs/DialogPortal';   // 🔥 引入

function FileSidebar({
  onNavigate,
  currentPath,
  totalCount,
  homeDir,
  showHiddenFiles,
  onToggleHiddenFiles,
  iconSize = 100,
  searchResults = [],
  isSearchMode = false,
  searchQuery = '',
}) {
  const [userName, setUserName] = useState('');
  const [copied, setCopied] = useState(false);
  const [width, setWidth] = useState(150);
  const [isDragging, setIsDragging] = useState(false);
  const containerRef = useRef(null);
  const scale = iconSize / 100;

  // 🔥 拿到文件管理器根 div 的 ref
  const dialogRootRef = React.useContext(DialogRootContext);

  // 🔥 复制浮窗
  const [copyToastVisible, setCopyToastVisible] = useState(false);
  const copyToastTimerRef = useRef(null);

  // ============================================================
  // 🔥 收藏夹
  // ============================================================
  const [favorites, setFavorites] = useState([]);
  const [favLoading, setFavLoading] = useState(false);
  const [userUuid, setUserUuid] = useState(() => getCurrentUserUuid() || '');

  const dragIndexRef = useRef(-1);
  const [dragOverIndex, setDragOverIndex] = useState(-1);

  useEffect(() => {
    const sync = () => {
      const uuid = getCurrentUserUuid() || '';
      setUserUuid((prev) => (prev === uuid ? prev : uuid));
    };
    sync();
    const timer = setInterval(sync, 1000);
    return () => clearInterval(timer);
  }, []);

  const loadFavorites = useCallback(async () => {
    if (!userUuid) {
      setFavorites([]);
      return;
    }
    setFavLoading(true);
    try {
      const res = await window.electronAPI.serverUserFavoriteList(userUuid);
      if (res && res.success) {
        setFavorites(res.records || []);
      } else {
        setFavorites([]);
      }
    } catch (e) {
      console.error('❌ 加载收藏失败:', e);
      setFavorites([]);
    } finally {
      setFavLoading(false);
    }
  }, [userUuid]);

  useEffect(() => {
    loadFavorites();
  }, [loadFavorites]);

  useEffect(() => {
    const getUserInfo = async () => {
      try {
        const homeResult = await window.electronAPI.sshExec('echo $HOME');
        if (homeResult.success && homeResult.stdout) {
          const home = homeResult.stdout.trim();
          if (home) {
            const parts = home.split('/');
            const name = parts[parts.length - 1];
            if (name && name !== 'home') {
              setUserName(name);
            }
          }
        }
      } catch (error) {
        console.error('获取用户信息失败:', error);
      }
    };
    getUserInfo();
  }, []);

  // ============================================================
  // 🔥 复制路径：保留 copied + 弹浮窗（居中）
  // ============================================================
  const handleCopyPath = async () => {
    try {
      await navigator.clipboard.writeText(currentPath);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (error) {
      console.error('复制失败:', error);
      const textarea = document.createElement('textarea');
      textarea.value = currentPath;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }

    // 🔥 显示中央浮窗
    setCopyToastVisible(true);

    if (copyToastTimerRef.current) {
      clearTimeout(copyToastTimerRef.current);
    }
    copyToastTimerRef.current = setTimeout(() => {
      setCopyToastVisible(false);
      copyToastTimerRef.current = null;
    }, 900);
  };

  // 卸载清理
  useEffect(() => {
    return () => {
      if (copyToastTimerRef.current) {
        clearTimeout(copyToastTimerRef.current);
        copyToastTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleMouseMove = (e) => {
      if (!isDragging || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const newWidth = e.clientX - rect.left;
      const clampedWidth = Math.min(Math.max(newWidth, 140), 400);
      setWidth(clampedWidth);
    };

    const handleMouseUp = () => {
      setIsDragging(false);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove);
      document.addEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';
    }

    return () => {
      document.removeEventListener('mousemove', handleMouseMove);
      document.removeEventListener('mouseup', handleMouseUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };
  }, [isDragging]);

  const handleMouseDown = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDoubleClick = useCallback((e) => {
    e.stopPropagation();
    e.preventDefault();
  }, []);

  const quickPaths = [
    { label: '家目录', sub: userName || '', path: homeDir },
    { label: '根目录', sub: '/', path: '/' },
  ];

  const isActive = (path) => currentPath === path;

  const formatNumber = (num) => {
    if (num >= 10000) return (num / 10000).toFixed(1) + '万';
    if (num >= 1000) return (num / 1000).toFixed(1) + '千';
    return num.toString();
  };

  const searchResultCount = searchResults.length;

  const getBaseName = (p) => {
    if (!p) return '';
    if (p === '/') return '/';
    const parts = p.split('/').filter(Boolean);
    return parts[parts.length - 1] || p;
  };

  const handleAddFavorite = async () => {
    if (!userUuid) {
      useFileManagerToastStore.getState().pushToast('未获取到用户信息，无法添加收藏', 'warning');
      return;
    }
    if (!currentPath) return;

    if (currentPath === '/' || (homeDir && currentPath === homeDir)) {
      useFileManagerToastStore.getState().pushToast('该目录已在快速访问中', 'warning');
      return;
    }

    const exists = favorites.some((f) => f.path === currentPath);
    if (exists) {
      useFileManagerToastStore.getState().pushToast(`"${getBaseName(currentPath)}" 已在收藏夹中`, 'warning');
      return;
    }

    try {
      const res = await window.electronAPI.serverUserFavoriteAdd(
        userUuid,
        currentPath,
        getBaseName(currentPath)
      );

      if (res && res.success) {
        if (res.existed) {
          useFileManagerToastStore.getState().pushToast(`"${getBaseName(currentPath)}" 已在收藏夹中`, 'warning');
        }
        await loadFavorites();
      } else {
        useFileManagerToastStore.getState().pushToast(res?.error || '添加收藏失败', 'error');
      }
    } catch (e) {
      useFileManagerToastStore.getState().pushToast(e.message || '添加收藏异常', 'error');
    }
  };

  const handleRemoveFavorite = async (e, fav) => {
    e.stopPropagation();
    if (!userUuid) return;
    try {
      const res = await window.electronAPI.serverUserFavoriteRemove(userUuid, { id: fav.id });
      if (res && res.success) {
        setFavorites((prev) => prev.filter((f) => f.id !== fav.id));
      } else {
        useFileManagerToastStore.getState().pushToast(res?.error || '移除收藏失败', 'error');
      }
    } catch (e2) {
      useFileManagerToastStore.getState().pushToast(e2.message || '移除收藏异常', 'error');
    }
  };

  const handleFavDragStart = (index) => (e) => {
    dragIndexRef.current = index;
    try {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(index));
    } catch (_) {}
  };

  const handleFavDragOver = (index) => (e) => {
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (_) {}
    if (dragOverIndex !== index) setDragOverIndex(index);
  };

  const handleFavDragLeave = (index) => () => {
    if (dragOverIndex === index) setDragOverIndex(-1);
  };

  const handleFavDrop = (index) => async (e) => {
    e.preventDefault();
    const from = dragIndexRef.current;
    dragIndexRef.current = -1;
    setDragOverIndex(-1);

    if (from < 0 || from === index) return;

    const next = [...favorites];
    const [moved] = next.splice(from, 1);
    next.splice(index, 0, moved);

    setFavorites(next);

    if (!userUuid) return;
    try {
      const orderedIds = next.map((f) => f.id);
      const res = await window.electronAPI.serverUserFavoriteReorder(userUuid, orderedIds);
      if (!res || !res.success) {
        await loadFavorites();
      }
    } catch (e2) {
      await loadFavorites();
    }
  };

  const handleFavDragEnd = () => {
    dragIndexRef.current = -1;
    setDragOverIndex(-1);
  };

  // 🔥 中央浮窗内容
const copyToastContent = copyToastVisible ? (
  <div
    className="absolute inset-0 pointer-events-none z-[99999]
               flex items-center justify-center"
  >
    <div
      className="text-gray-500 text-xs
                 rounded-lg
                 px-4 py-2
                 select-none"
      style={{
        backgroundColor: 'rgba(255, 255, 255, 0.55)',
        backdropFilter: 'blur(20px) saturate(180%)',
        WebkitBackdropFilter: 'blur(20px) saturate(180%)',
        border: '1px solid rgba(255, 255, 255, 0.7)',
        boxShadow: '0 8px 32px rgba(0, 0, 0, 0.08)',
        animation: 'copyToastPop 0.2s ease-out',
      }}
    >
      已复制路径

      <style>{`
        @keyframes copyToastPop {
          from { opacity: 0; transform: scale(0.94); }
          to   { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  </div>
) : null;

  return (
    <div
      ref={containerRef}
      className="bg-[#f0f0f0] border-r border-[#d0d0d0] flex flex-col overflow-hidden flex-shrink-0 relative"
      style={{ width: width + 'px' }}
      onDoubleClick={handleDoubleClick}
    >
      <div className="px-3 py-2 text-xs font-semibold text-[#555555] uppercase tracking-wider border-b border-[#d0d0d0] flex-shrink-0 select-none">
        位置
      </div>

      {/* ===================== 快速访问 ===================== */}
      <div className="flex-shrink-0 pt-1.5">
        <div className="mb-1">
          <div className="px-3 py-1 text-xs text-[#777777] select-none">
            快速访问
          </div>
          {quickPaths.map((item) => (
            <div
              key={item.path}
              className={`px-3 py-1.5 text-sm cursor-pointer transition-colors select-none leading-tight hover:bg-[#e0e0e0] ${
                isActive(item.path)
                  ? 'bg-[#d0d0d0] text-[#1a1a1a] border-l-2 border-[#4a90d9]'
                  : 'text-[#333333]'
              }`}
              style={{ fontSize: `${Math.round(14 * scale)}px` }}
              onClick={() => onNavigate(item.path)}
            >
              <span>{item.label}</span>
              {item.sub && (
                <span className="text-[#aaaaaa] ml-1.5">{item.sub}</span>
              )}
            </div>
          ))}
        </div>

        <div className="border-t border-[#d0d0d0]" />
      </div>

      {/* ===================== 收藏夹 ===================== */}
      <div className="flex-shrink min-h-0 flex flex-col">
        <div className="flex-shrink-0 px-3 py-1 text-xs text-[#777777] select-none">
          收藏夹
        </div>

        <div
          className={`flex-shrink-0 px-3 py-1 text-xs transition-colors select-none leading-tight ${
            userUuid
              ? 'cursor-pointer text-[#4a90d9]'
              : 'cursor-not-allowed text-[#bbbbbb]'
          }`}
          style={{ fontSize: `${Math.round(12 * scale)}px` }}
          onClick={handleAddFavorite}
          title={currentPath ? `添加: ${currentPath}` : '添加当前文件夹'}
        >
          <span>添加当前文件夹</span>
        </div>

        <div className="flex-shrink min-h-0 overflow-y-auto" style={{ maxHeight: '100%' }}>
          {favLoading ? (
            <div className="px-3 py-1.5 text-xs text-[#aaaaaa] select-none">
              加载中...
            </div>
          ) : favorites.length === 0 ? (
            <div className="px-3 py-1.5 text-xs text-[#aaaaaa] select-none">
              空
            </div>
          ) : (
            favorites.map((fav, index) => {
              const isOver = dragOverIndex === index;
              return (
                <div
                  key={fav.id}
                  draggable
                  onDragStart={handleFavDragStart(index)}
                  onDragOver={handleFavDragOver(index)}
                  onDragLeave={handleFavDragLeave(index)}
                  onDrop={handleFavDrop(index)}
                  onDragEnd={handleFavDragEnd}
                  className={`group px-3 py-1.5 text-sm cursor-pointer transition-colors select-none flex items-center leading-tight relative hover:bg-[#e0e0e0] ${
                    isActive(fav.path)
                      ? 'bg-[#d0d0d0] text-[#1a1a1a] border-l-2 border-[#4a90d9]'
                      : 'text-[#333333]'
                  }`}
                  style={{ fontSize: `${Math.round(14 * scale)}px` }}
                  onClick={() => onNavigate(fav.path)}
                  title={fav.path}
                >
                  {isOver && (
                    <div
                      className="absolute left-0 right-0 pointer-events-none"
                      style={{
                        top: -1,
                        height: 2,
                        background: '#4a90d9',
                        zIndex: 1,
                      }}
                    />
                  )}

                  <span className="truncate flex-1 min-w-0">{fav.name}</span>

                  <span
                    className="ml-2 text-[#999999] hover:text-red-500 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0"
                    onClick={(e) => handleRemoveFavorite(e, fav)}
                    title="移除收藏"
                  >
                    ✕
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ===================== 当前位置 ===================== */}
      <div className="flex-shrink-0 border-t border-[#d0d0d0]">
        <div className="px-3 py-1 text-xs text-[#777777] select-none">
          当前位置
        </div>

        <div
          className="px-3 py-1.5 text-xs text-[#555555] cursor-pointer select-none
                     transition-colors hover:bg-[#e0e0e0] group relative leading-tight"
          style={{ fontSize: `${Math.round(12 * scale)}px` }}
          onClick={handleCopyPath}
          title={`点击复制路径\n${currentPath}`}
        >
          <span
            className="group-hover:text-[#4a90d9]"
            style={{
              display: '-webkit-box',
              WebkitLineClamp: 3,
              WebkitBoxOrient: 'vertical',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              wordBreak: 'break-all',
            }}
          >
            {currentPath}
            <span
              className="text-[10px] text-[#4a90d9] opacity-0 group-hover:opacity-100
                         transition-opacity whitespace-nowrap ml-1"
            >
              {copied ? '✅ 已复制' : '📋 复制'}
            </span>
          </span>
        </div>

        <div
          className="px-3 py-1.5 text-xs text-[#888888] select-none leading-tight"
          style={{ fontSize: `${Math.round(12 * scale)}px` }}
        >
          共 {formatNumber(totalCount)} 项
        </div>

        {isSearchMode && searchQuery.trim() !== '' && (
          <div
            className="px-3 py-1 text-xs text-blue-400 select-none leading-tight pb-2"
            style={{ fontSize: `${Math.round(12 * scale)}px` }}
          >
            🔍 搜索结果 {formatNumber(searchResultCount)} 项
          </div>
        )}
      </div>

      <div
        className="absolute right-0 top-0 bottom-0 w-1 cursor-col-resize z-10 transition-all"
        style={{
          backgroundColor: isDragging ? 'rgba(74, 144, 217, 0.3)' : 'transparent',
          width: isDragging ? '3px' : '1px',
        }}
        onMouseDown={handleMouseDown}
        onMouseEnter={(e) => {
          if (!isDragging) {
            e.currentTarget.style.backgroundColor = 'rgba(74, 144, 217, 0.2)';
            e.currentTarget.style.width = '2px';
          }
        }}
        onMouseLeave={(e) => {
          if (!isDragging) {
            e.currentTarget.style.backgroundColor = 'transparent';
            e.currentTarget.style.width = '1px';
          }
        }}
      />

      {/* 🔥 中央浮窗：挂到文件管理器根 div */}
      {copyToastContent && dialogRootRef?.current && createPortal(
        copyToastContent,
        dialogRootRef.current
      )}

      {/* 🔥 兜底：如果拿不到 dialogRootRef，就挂 body */}
      {copyToastContent && !dialogRootRef?.current && createPortal(
        copyToastContent,
        document.body
      )}
    </div>
  );
}

export default FileSidebar;