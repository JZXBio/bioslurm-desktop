// src/components/MiddlePanel/FileManager/FileBreadcrumb/ViewToolbar.jsx

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import {
  FileGridViewIcon,
  FileListViewIcon,
  FileTableViewIcon,
  FileSettingIcon,
} from '../../../icons/Server';

const VIEW_ICONS = {
  grid: FileGridViewIcon,
  list: FileListViewIcon,
  table: FileTableViewIcon,
};

const VIEW_LABELS = {
  grid: 'fileManager.view.grid',
  list: 'fileManager.view.list',
  table: 'fileManager.view.table',
};

const VIEW_ORDER = ['grid', 'table', 'list'];

const SORT_OPTIONS = [
  { key: 'default', labelKey: 'fileManager.sort.default' },
  { key: 'name', labelKey: 'fileManager.sort.name' },
  { key: 'size', labelKey: 'fileManager.sort.size' },
  { key: 'type', labelKey: 'fileManager.sort.type' },
  { key: 'modified', labelKey: 'fileManager.sort.modified' },
];

const PAGE_SIZE_OPTIONS = [1, 100, 500, 1000, 2000, 5000, -1];

function ViewToolbar({
  viewMode,
  onViewModeChange,
  selectedViewModes,
  onViewModesChange,
  sortConfig,
  onSortChange,
  iconSize,
  onIconSizeChange,
  onIconSizeChanged,   // 🔥 新增
  onActivateWindow,
  showHiddenFiles = false,
  onToggleHiddenFiles,
  pageSize = 100,
  onPageSizeChange,
}) {
  const { t } = useTranslation();
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const settingsRef = useRef(null);
  const buttonRef = useRef(null);
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });

  const clearContextMenu = useCallback(() => {
    const clearEvent = new CustomEvent('bioslurm-clear-contextmenu', {});
    window.dispatchEvent(clearEvent);
  }, []);

  const computeDropdownPosition = useCallback(() => {
    if (!buttonRef.current) return null;

    const rect = buttonRef.current.getBoundingClientRect();
    const dropdownWidth = 220;
    let left = rect.right - dropdownWidth;
    let top = rect.bottom + 4;

    if (left < 10) left = 10;
    if (left + dropdownWidth > window.innerWidth - 10) {
      left = window.innerWidth - dropdownWidth - 10;
    }

    if (top + 420 > window.innerHeight - 10) {
      top = rect.top - 420;
    }
    if (top < 10) top = 10;

    return { top, left };
  }, []);

  const updateDropdownPosition = useCallback(() => {
    const pos = computeDropdownPosition();
    if (pos) {
      setDropdownPosition(pos);
    }
  }, [computeDropdownPosition]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (buttonRef.current && buttonRef.current.contains(e.target)) {
        return;
      }

      if (settingsRef.current && settingsRef.current.contains(e.target)) {
        return;
      }

      setIsSettingsOpen(false);
    };

    if (isSettingsOpen) {
      document.addEventListener('mousedown', handleClickOutside, true);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside, true);
    };
  }, [isSettingsOpen]);

  useEffect(() => {
    if (!isSettingsOpen) return;

    const handleResize = () => updateDropdownPosition();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [isSettingsOpen, updateDropdownPosition]);

  const handleViewClick = (mode, e) => {
    if (e) e.stopPropagation();
    clearContextMenu();
    if (onActivateWindow) onActivateWindow();
    onViewModeChange(mode);
  };

  const handleSortChange = (key, e) => {
    if (e) e.stopPropagation();
    clearContextMenu();
    if (onActivateWindow) onActivateWindow();
    console.log('🔄 ViewToolbar 排序点击:', key, '当前 sortConfig:', sortConfig);

    if (key === 'default') {
      onSortChange('default', 'none');
      return;
    }

    if (sortConfig.key === key) {
      if (sortConfig.direction === 'asc') {
        onSortChange(key, 'desc');
        return;
      }
      if (sortConfig.direction === 'desc') {
        onSortChange('default', 'none');
        return;
      }
    }

    onSortChange(key, 'asc');
  };

  const handleSettingsToggle = (e) => {
    e.stopPropagation();
    clearContextMenu();
    if (onActivateWindow) onActivateWindow();

    if (isSettingsOpen) {
      setIsSettingsOpen(false);
      return;
    }

    const pos = computeDropdownPosition();
    if (pos) {
      setDropdownPosition(pos);
    }
    setIsSettingsOpen(true);
  };

  const handleToggleHiddenFiles = (e) => {
    e.stopPropagation();
    clearContextMenu();
    if (onActivateWindow) onActivateWindow();
    if (onToggleHiddenFiles) {
      onToggleHiddenFiles(!showHiddenFiles);
    }
  };

  const getSortArrow = () => {
    if (sortConfig.key === 'default' || sortConfig.direction === 'none') return null;
    return sortConfig.direction === 'asc' ? '↑' : '↓';
  };

  const handleViewToggle = (mode, e) => {
    if (e) e.stopPropagation();
    clearContextMenu();
    if (onActivateWindow) onActivateWindow();
    const current = selectedViewModes || ['grid', 'table'];

    if (current.includes(mode)) {
      if (current.length <= 1) return;
      onViewModesChange(current.filter(m => m !== mode));
    } else {
      const newModes = [...current, mode];
      newModes.sort((a, b) => VIEW_ORDER.indexOf(a) - VIEW_ORDER.indexOf(b));
      onViewModesChange(newModes);
    }
  };

  const activeViewModes = selectedViewModes || ['grid', 'table'];

  const isSortActive = (optionKey) => {
    if (optionKey === 'default') {
      return sortConfig.key === 'default' || sortConfig.direction === 'none';
    }
    return sortConfig.key === optionKey && sortConfig.direction !== 'none';
  };

  const dropdownContent = isSettingsOpen && createPortal(
    <div
      ref={settingsRef}
      className="view-settings-dropdown bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-lg min-w-[210px] py-2 px-3 select-none"
      style={{
        position: 'fixed',
        top: dropdownPosition.top,
        left: dropdownPosition.left,
        zIndex: 9999999,
        boxShadow: '0 10px 50px rgba(0,0,0,0.3)',
        maxHeight: '420px',
        overflowY: 'auto',
        width: '220px',
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
    >
      {/* 排序 */}
      <div className="text-xs text-[#777777] mb-1">{t('fileManager.sort.title')}</div>
      <div className="flex flex-wrap gap-1">
        {SORT_OPTIONS.map((option) => {
          const isActive = isSortActive(option.key);
          const arrow = isActive && option.key !== 'default' ? getSortArrow() : null;
          return (
            <button
              key={option.key}
              onClick={(e) => handleSortChange(option.key, e)}
              className={`px-2 py-0.5 text-sm rounded transition-colors whitespace-nowrap ${
                isActive
                  ? 'text-[#4a90d9] font-medium bg-[#e8f0fe]'
                  : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
              }`}
              style={{
                minWidth: '36px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '2px',
              }}
            >
              <span>{t(option.labelKey)}</span>
              {isActive && option.key !== 'default' && (
                <span className="text-[10px] flex-shrink-0" style={{ minWidth: '10px' }}>
                  {arrow}
                </span>
              )}
              {(!isActive || option.key === 'default') && (
                <span className="text-[10px] flex-shrink-0" style={{ minWidth: '10px', opacity: 0 }}>
                  ↑
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div className="border-t border-[#d0d0d0] my-2" />

      {/* 视图选择 */}
      <div className="text-xs text-[#777777] mb-1">{t('fileManager.toolbar.view')}</div>
      <div className="flex flex-wrap gap-1">
        {VIEW_ORDER.map((mode) => {
          const IconComponent = VIEW_ICONS[mode];
          const isActive = activeViewModes.includes(mode);
          return (
            <button
              key={mode}
              onClick={(e) => handleViewToggle(mode, e)}
              className={`flex items-center gap-1 px-2 py-0.5 text-sm rounded transition-colors whitespace-nowrap ${
                isActive
                  ? 'text-[#4a90d9] font-medium bg-[#e8f0fe]'
                  : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
              }`}
              style={{
                minWidth: '52px',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <IconComponent className="w-3.5 h-3.5 flex-shrink-0" />
              <span>{t(VIEW_LABELS[mode])}</span>
            </button>
          );
        })}
      </div>

      <div className="border-t border-[#d0d0d0] my-2" />

      {/* 显示隐藏文件 */}
      <label
        className="flex items-center gap-2 px-2 py-1.5 text-sm text-[#333333] rounded cursor-pointer hover:bg-[#e0e0e0] transition-colors"
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <input
          type="checkbox"
          checked={showHiddenFiles}
          onChange={handleToggleHiddenFiles}
          className="accent-[#4a90d9] cursor-pointer"
          onClick={(e) => e.stopPropagation()}
        />
        <span>{t('fileManager.toolbar.showHidden')}</span>
      </label>

      <div className="border-t border-[#d0d0d0] my-2" />

      {/* 分页设置 */}
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs text-[#777777] whitespace-nowrap">{t('fileManager.toolbar.pagination')}</span>
        <select
          value={pageSize}
          onChange={(e) => {
            e.stopPropagation();
            const size = parseInt(e.target.value);
            onPageSizeChange?.(size);
            try {
              localStorage.setItem('bioslurm_page_size', String(size));
            } catch (_) {}
          }}
          className="flex-1 px-1 py-0.5 bg-white border border-[#d0d0d0] rounded text-xs focus:outline-none focus:border-[#4a90d9] min-w-[70px]"
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
        >
          {PAGE_SIZE_OPTIONS.map((size) => (
            <option key={size} value={size}>
              {size === -1 ? t('fileManager.toolbar.noPagination') : String(size)}
            </option>
          ))}
        </select>
      </div>

      <div className="border-t border-[#d0d0d0] my-2" />

      {/* 图标大小 - 范围 75-200 */}
      <div className="flex items-center justify-between">
        <span className="text-xs text-[#777777]">{t('fileManager.toolbar.iconSize')}</span>
        <span className="text-xs text-[#4a90d9] font-medium">{iconSize}%</span>
      </div>
      <input
        type="range"
        min="75"
        max="200"
        step="5"
        value={iconSize}
        onChange={(e) => {
          e.stopPropagation();
          const next = parseInt(e.target.value);
          onIconSizeChange?.(next);
          // 🔥 通知上层弹浮窗
          onIconSizeChanged?.(next);
        }}
        className="w-full h-1.5 bg-[#d0d0d0] rounded-lg appearance-none cursor-pointer accent-[#4a90d9] mt-1"
        style={{
          background: `linear-gradient(to right, #4a90d9 0%, #4a90d9 ${(iconSize - 75) / 125 * 100}%, #d0d0d0 ${(iconSize - 75) / 125 * 100}%, #d0d0d0 100%)`,
        }}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      />
      <div className="flex justify-between text-[10px] text-[#888888] mt-0.5">
        <span>75%</span>
        <span>140%</span>
        <span>200%</span>
      </div>
    </div>,
    document.body
  );

  return (
    <div className="flex items-center gap-1 z-10 no-drag">
      {VIEW_ORDER.map((mode) => {
        if (!activeViewModes.includes(mode)) return null;
        const IconComponent = VIEW_ICONS[mode];
        return (
          <button
            key={mode}
            onClick={(e) => handleViewClick(mode, e)}
            className={`w-7 h-7 flex items-center justify-center rounded transition-colors ${
              viewMode === mode
                ? 'bg-[#d0d0d0] text-[#1a1a1a]'
                : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
            }`}
            title={VIEW_LABELS[mode] ? t(VIEW_LABELS[mode]) : mode}
          >
            <IconComponent className="w-4 h-4" />
          </button>
        );
      })}

      <div className="relative">
        <button
          ref={buttonRef}
          className={`settings-toggle-btn w-7 h-7 flex items-center justify-center rounded transition-colors ${
            isSettingsOpen ? 'bg-[#d0d0d0] text-[#1a1a1a]' : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
          }`}
          onClick={handleSettingsToggle}
          title={t('fileManager.toolbar.settings')}
        >
          <FileSettingIcon className="w-4 h-4" />
        </button>

        {dropdownContent}
      </div>
    </div>
  );
}

export default ViewToolbar;