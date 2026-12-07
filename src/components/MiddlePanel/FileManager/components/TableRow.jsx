// src/components/MiddlePanel/FileManager/components/TableRow.jsx

import React, { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import FileIcon from './FileIcon';
import { formatSize } from '../utils/fileHelpers';

function TableRow({
  file,
  selected,
  focused,
  onSelect,
  onDoubleClick,
  onContextMenu,
  columnList,
  displaySize,
  isRenaming,
  onRename,
  currentPath,
  isLastRow,
  onCalculateSize,
  isSearchMode = false,
  onNavigate,
  isCut = false,
}) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const [folderSize, setFolderSize] = useState(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const isConfirmingRef = useRef(false);

  useEffect(() => {
    if (isRenaming && inputRef.current) {
      setEditValue(file.name);
      setError('');
      isConfirmingRef.current = false;
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      inputRef.current.setSelectionRange(len, len);
    }
  }, [isRenaming, file.name]);

  const validateFileName = (name) => {
    if (!name || name.trim() === '') return t('fileItems.rename.empty');
    if (name.includes('/')) return t('fileItems.rename.slash');
    if (name.includes('\\')) return t('fileItems.rename.backslash');
    return '';
  };

  const handleEditChange = (e) => {
    const value = e.target.value;
    setEditValue(value);
    setError(validateFileName(value));
  };

  const commitRename = (from = 'unknown') => {
    if (!isRenaming || !onRename) return;
    if (isConfirmingRef.current) return;
    isConfirmingRef.current = true;

    const trimmed = editValue.trim();
    if (trimmed && trimmed !== file.name) {
      const err = validateFileName(trimmed);
      if (!err) {
        console.log(`✏️ [TableRow] commitRename(${from}) → 确认:`, trimmed);
        onRename(trimmed);
        return;
      }
    }
    console.log(`✏️ [TableRow] commitRename(${from}) → 取消 (值="${trimmed}")`);
    onRename(null);
  };

  const handleEditBlur = () => {
    setTimeout(() => commitRename('blur'), 150);
  };

  const handleEditKeyDown = (e) => {
    if (e.key === 'F2') {
      e.preventDefault();
      e.stopPropagation();
      if (onRename) onRename(null);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const trimmed = editValue.trim();
      const err = validateFileName(trimmed);
      if (err) {
        setError(err);
        return;
      }
      isConfirmingRef.current = true;
      if (onRename) onRename(trimmed);
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      isConfirmingRef.current = true;
      if (onRename) onRename(null);
      return;
    }
  };

  const handleEditClick = (e) => e.stopPropagation();

  const handleRowClick = (e) => {
    if (isRenaming) return;
    if (e.target.closest('input[type="checkbox"]')) return;
    if (onSelect) onSelect(file.id, e);
  };

  const handleDoubleClickAction = (e) => {
    if (e.target.closest('.path-cell')) return;
    if (isRenaming) return;
    if (e.target.closest('input[type="checkbox"]')) return;
    if (onDoubleClick) onDoubleClick(file);
  };

  const handleContextMenuAction = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target.closest('input[type="checkbox"]')) return;
    if (onContextMenu) onContextMenu(e, file);
  };

  const handleSizeClick = async (e) => {
    e.stopPropagation();
    if (!file.isDirectory) return;
    if (isCalculating) return;

    setIsCalculating(true);
    try {
      const fullPath = currentPath === '/' ? `/${file.name}` : `${currentPath}/${file.name}`;
      const result = await onCalculateSize?.(fullPath, true, true);
      if (result) setFolderSize(result.size || 0);
    } catch (error) {
      console.error('计算文件夹大小失败:', error);
    } finally {
      setIsCalculating(false);
    }
  };

  const getDirectoryPath = (filePath) => {
    if (!filePath) return '—';
    const lastSlash = filePath.lastIndexOf('/');
    if (lastSlash <= 0) return '/';
    return filePath.substring(0, lastSlash);
  };

  const handlePathDoubleClick = (e) => {
    e.stopPropagation();
    e.preventDefault();
    if (!file.path) return;
    const dirPath = getDirectoryPath(file.path);
    if (dirPath && dirPath !== '—' && onNavigate) {
      const targetPath = dirPath.startsWith('/') ? dirPath : '/' + dirPath;
      onNavigate(targetPath);
    }
  };

  const getColumnValue = (colKey) => {
    switch (colKey) {
      case 'name':
        return file.name;
      case 'path':
        return getDirectoryPath(file.path);
      case 'size':
        if (file.isDirectory) {
          if (isCalculating) {
            if (folderSize !== null) return `${formatSize(folderSize)}...`;
            return t('fileItems.calc.calculating');
          }
          if (folderSize !== null) return formatSize(folderSize);
          return t('fileItems.calc.calculate');
        }
        return file.size !== undefined ? formatSize(file.size) : '—';
      case 'type': {
        // 🔥 软链接优先显示为「链接」
        if (file.isLink) return t('fileItems.type.link');
        if (file.isDirectory) return t('fileItems.type.folder');
        const ext = file.name.split('.').pop() || '';
        return ext.toUpperCase() || t('fileItems.type.file');
      }
      case 'modified': {
        const timeStr = file.modifyTime || '';
        if (!timeStr || timeStr === '—') return '—';
        try {
          const date = new Date(timeStr);
          if (isNaN(date.getTime())) return timeStr;
          const year = date.getFullYear();
          const month = String(date.getMonth() + 1).padStart(2, '0');
          const day = String(date.getDate()).padStart(2, '0');
          const hours = String(date.getHours()).padStart(2, '0');
          const minutes = String(date.getMinutes()).padStart(2, '0');
          const seconds = String(date.getSeconds()).padStart(2, '0');
          return `${year}-${month}-${day} ${hours}:${minutes}:${seconds}`;
        } catch {
          return timeStr;
        }
      }
      case 'owner':
        return file.owner || '—';
      case 'group':
        return file.group || '—';
      case 'permissions':
        return file.permissions || '—';
      default:
        return '—';
    }
  };

  const renderNameCell = () => {
    const iconSize = displaySize?.tableIconSize
      || displaySize?.gridIconSize
      || 28;

    const fontSize = displaySize?.tableFontSize || displaySize?.fontSize || 13;

    if (isRenaming) {
      return (
        <div className="flex items-center gap-2 w-full" style={{ alignItems: 'center' }}>
          <FileIcon file={file} size={iconSize} />
          <input
            ref={inputRef}
            type="text"
            className={`flex-1 bg-white text-black border-2 rounded px-1 py-0.5 focus:outline-none ${
              error ? 'border-red-500' : 'border-[#4a90d9]'
            }`}
            style={{ fontSize: `${fontSize}px`, height: '24px' }}
            value={editValue}
            onChange={handleEditChange}
            onKeyDown={handleEditKeyDown}
            onBlur={handleEditBlur}
            onClick={handleEditClick}
            onMouseDown={(e) => e.stopPropagation()}
            spellCheck={false}
          />
          {error && <span className="text-red-500 text-xs flex-shrink-0">{error}</span>}
        </div>
      );
    }

    return (
      <div className="flex items-center gap-2 w-full overflow-hidden" style={{ alignItems: 'center' }}>
        <FileIcon file={file} size={iconSize} />
        <span
          className={`truncate ${
            file.isLink
              ? (selected ? 'text-[#006699]' : 'text-[#0099cc]')
              : ''
          }`}
          title={file.name}
          style={{ fontSize: `${fontSize}px`, lineHeight: 1.4 }}
        >
          {file.name}
        </span>
      </div>
    );
  };

  const renderSizeCell = () => {
    if (!file.isDirectory) {
      const sizeStr = file.size !== undefined ? formatSize(file.size) : '—';
      return <span className="text-[#2c3e6b]">{sizeStr}</span>;
    }

    if (isCalculating) {
      if (folderSize !== null) {
        return <span className="text-[#2c3e6b]">{formatSize(folderSize)}...</span>;
      }
      return <span className="text-[#2c3e6b]">{t('fileItems.calc.calculating')}</span>;
    }

    if (folderSize !== null) {
      return (
        <button
          onClick={handleSizeClick}
          className="text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer text-sm transition-colors"
          title={t('fileItems.calc.refreshTitle')}
        >
          {formatSize(folderSize)}
        </button>
      );
    }

    return (
      <button
        onClick={handleSizeClick}
        className="text-[#2c3e6b] hover:text-[#1a2a4a] hover:underline cursor-pointer text-sm transition-colors"
        title={t('fileItems.calc.folderTitle')}
      >
        {t('fileItems.calc.calculate')}
      </button>
    );
  };

  const bgColor = selected ? 'bg-[#e5f0fa]' : (isHovered ? 'bg-[#f0f0f0]' : 'bg-transparent');

  // 🔥 行级文字颜色：保持原样（软链接只染名称列，见 renderNameCell）
  const textColor = selected ? 'text-[#1a1a1a]' : 'text-[#333333]';

  const borderLeftColor = selected
    ? 'border-l-2 border-[#0078d7]'
    : focused
      ? 'border-l-2 border-[#4a90d9]'
      : 'border-l-2 border-transparent';

  const fontSize = displaySize?.tableFontSize || displaySize?.fontSize || 13;
  const rowHeight = displaySize?.tableRowHeight || 28;

  // 🔥 被剪切 → 半透明
  const cutOpacity = isCut ? 0.5 : 1;

  return (
    <tr
      className={`table-row ${bgColor} ${textColor} ${borderLeftColor}`}
      data-file-id={file.id}
      style={{
        height: `${rowHeight}px`,
        fontSize: `${fontSize}px`,
        cursor: 'pointer',
        transition: 'background-color 0.1s',
        opacity: cutOpacity,   // 🔥 加在 style 上，因为 <tr> 用 class 的 opacity 部分浏览器表现不一致
      }}
      onClick={handleRowClick}
      onDoubleClick={handleDoubleClickAction}
      onContextMenu={handleContextMenuAction}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      <td className="px-2 align-middle text-center" style={{ width: '28px', minWidth: '28px' }}>
        <input
          type="checkbox"
          checked={selected}
          onChange={() => {}}
          onClick={(e) => {
            e.stopPropagation();
            if (onSelect) onSelect(file.id, e, { fromCheckbox: true });
          }}
          onKeyDown={(e) => {
            if (e.key === ' ' || e.key === 'Enter') {
              e.preventDefault();
              e.stopPropagation();
              if (onSelect) onSelect(file.id, e, { fromCheckbox: true });
            }
          }}
          className="w-3 h-3 accent-[#4a90d9] cursor-pointer"
        />
      </td>

      {columnList.map((col, index) => {
        if (col.key === 'path') {
          const dirPath = getDirectoryPath(file.path);
          return (
            <td
              key={col.key}
              className="path-cell px-2 align-middle truncate cursor-pointer hover:bg-[#e5f0fa] transition-colors"
              style={{
                width: `${col.width}px`,
                minWidth: `${col.minWidth || 50}px`,
                maxWidth: `${col.width}px`,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
              title={t('fileItems.jumpTitle', { path: dirPath })}
              onDoubleClick={handlePathDoubleClick}
            >
              <span className="text-[#2c3e6b] font-mono text-xs hover:underline">{dirPath}</span>
            </td>
          );
        }

        if (col.key === 'size' && file.isDirectory) {
          return (
            <td
              key={col.key}
              className="px-2 align-middle truncate"
              style={{
                width: `${col.width}px`,
                minWidth: `${col.minWidth || 50}px`,
                maxWidth: `${col.width}px`,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {index === 0 ? renderNameCell() : renderSizeCell()}
            </td>
          );
        }

        const value = getColumnValue(col.key);
        return (
          <td
            key={col.key}
            className="px-2 align-middle truncate"
            style={{
              width: `${col.width}px`,
              minWidth: `${col.minWidth || 50}px`,
              maxWidth: `${col.width}px`,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
            title={value}
          >
            {index === 0 ? renderNameCell() : value}
          </td>
        );
      })}
    </tr>
  );
}

export default React.memo(TableRow, (prevProps, nextProps) => {
  if (prevProps.selected !== nextProps.selected) return false;
  if (prevProps.onSelect !== nextProps.onSelect) return false;
  if (prevProps.focused !== nextProps.focused) return false;
  if (prevProps.isRenaming !== nextProps.isRenaming) return false;
  if (prevProps.isCut !== nextProps.isCut) return false;

  const prevFile = prevProps.file;
  const nextFile = nextProps.file;
  if (prevFile.id !== nextFile.id) return false;
  if (prevFile.name !== nextFile.name) return false;
  if (prevFile.size !== nextFile.size) return false;
  if (prevFile.isDirectory !== nextFile.isDirectory) return false;
  if (prevFile.isLink !== nextFile.isLink) return false;   // 🔥 新增
  if (prevFile.modifyTime !== nextFile.modifyTime) return false;
  if (prevFile.permissions !== nextFile.permissions) return false;
  if (prevFile.owner !== nextFile.owner) return false;
  if (prevFile.group !== nextFile.group) return false;
  if (prevFile.path !== nextFile.path) return false;

  const prevSize = prevProps.displaySize;
  const nextSize = nextProps.displaySize;
  if (prevSize?.tableFontSize !== nextSize?.tableFontSize) return false;
  if (prevSize?.tableRowHeight !== nextSize?.tableRowHeight) return false;
  if (prevSize?.tableIconSize !== nextSize?.tableIconSize) return false;
  if (prevSize?.gridIconSize !== nextSize?.gridIconSize) return false;

  const prevColumns = prevProps.columnList;
  const nextColumns = nextProps.columnList;
  if (prevColumns?.length !== nextColumns?.length) return false;
  for (let i = 0; i < (prevColumns?.length || 0); i++) {
    if (prevColumns[i]?.key !== nextColumns[i]?.key) return false;
    if (prevColumns[i]?.width !== nextColumns[i]?.width) return false;
  }

  if (prevProps.currentPath !== nextProps.currentPath) return false;

  return true;
});