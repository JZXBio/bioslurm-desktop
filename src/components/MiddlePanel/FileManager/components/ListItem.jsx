// src/components/MiddlePanel/FileManager/components/ListItem.jsx
import React, { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import FileIcon from './FileIcon';

function ListItem({
  file,
  selected,
  focused,
  onSelect,
  onDoubleClick,
  onContextMenu,
  displaySize,
  isRenaming,
  onRename,
  isCut = false,
}) {
  const { t } = useTranslation();
  const [isHovered, setIsHovered] = useState(false);
  const [editValue, setEditValue] = useState('');
  const [error, setError] = useState('');
  const inputRef = useRef(null);
  const doubleClickFlag = useRef(false);
  const isConfirmingRef = useRef(false);

  const validateFileName = (name) => {
    if (!name || name.trim() === '') return t('fileItems.rename.empty');
    if (name.includes('/')) return t('fileItems.rename.slash');
    if (name.includes('\\')) return t('fileItems.rename.backslash');
    return '';
  };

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
        console.log(`✏️ [ListItem] commitRename(${from}) → 确认:`, trimmed);
        onRename(trimmed);
        return;
      }
    }
    console.log(`✏️ [ListItem] commitRename(${from}) → 取消 (值="${trimmed}")`);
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

  const handleClick = (e) => {
    e.stopPropagation();
    if (isRenaming) return;
    if (doubleClickFlag.current) {
      doubleClickFlag.current = false;
      return;
    }
    if (onSelect) onSelect(file.id, e);
  };

  const handleDoubleClickAction = (e) => {
    e.stopPropagation();
    if (isRenaming) return;
    doubleClickFlag.current = true;
    setTimeout(() => { doubleClickFlag.current = false; }, 100);
    if (onDoubleClick) onDoubleClick(file);
  };

  const handleContextMenuAction = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (onContextMenu) {
      onContextMenu(e, file, 'file', selected ? [file.id] : []);
    }
  };

  const focusBorderClass = (!isRenaming && focused)
    ? 'border border-[rgba(74,144,217,0.3)]'
    : 'border border-transparent';

  // 🔥 行级背景 / 文字颜色：保持原样（软链接只染名称 span）
  const bgColor = selected
    ? 'bg-[#e5f0fa]'
    : (isHovered ? 'bg-[#f0f0f0]' : 'bg-transparent');
  const textColor = selected
    ? 'text-[#1a1a1a]'
    : (isHovered ? 'text-[#1a1a1a]' : 'text-[#333333]');

  // 🔥 被剪切 → 半透明
  const cutClass = isCut ? 'opacity-50' : '';

  const rowHeight = Math.round((displaySize.listItemHeight || 28) * 0.85);

  // 🔥 重命名态
  if (isRenaming) {
    return (
      <div
        className={`flex items-center gap-1.5 rounded px-1.5 py-0.5 ${focusBorderClass}`}
        data-file-id={file.id}
        style={{ height: `${rowHeight}px`, alignItems: 'center' }}
      >
        <FileIcon file={file} size={displaySize.listIconSize} />
        <input
          ref={inputRef}
          type="text"
          className={`flex-1 bg-white text-black border rounded px-1 py-0.5 focus:outline-none ${
            error ? 'border-red-500' : 'border-[#4a90d9]'
          }`}
          style={{
            fontSize: `${displaySize.listFontSize}px`,
            height: '28px',
          }}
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

  // 🔥 普通态
  return (
    <div
      className={`file-item flex items-center gap-1.5 rounded cursor-pointer transition-colors duration-100 px-1.5 ${bgColor} ${textColor} ${focusBorderClass} ${cutClass}`}
      data-file-id={file.id}
      onClick={handleClick}
      onDoubleClick={handleDoubleClickAction}
      onContextMenu={handleContextMenuAction}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{ height: `${rowHeight}px`, alignItems: 'center' }}
    >
      <FileIcon file={file} size={displaySize.listIconSize} />
      <span
        className={`whitespace-nowrap flex-shrink-0 ${
          file.isLink
            ? (selected ? 'text-[#006699]' : 'text-[#0099cc]')
            : ''
        }`}
        style={{
          fontSize: `${displaySize.listFontSize}px`,
          lineHeight: 1.2,
        }}
      >
        {file.name}
      </span>
    </div>
  );
}

export default React.memo(ListItem, (prev, next) => {
  if (prev.selected !== next.selected) return false;
  if (prev.onSelect !== next.onSelect) return false;
  if (prev.focused !== next.focused) return false;
  if (prev.isRenaming !== next.isRenaming) return false;
  if (prev.isCut !== next.isCut) return false;

  const pf = prev.file;
  const nf = next.file;
  if (pf.id !== nf.id) return false;
  if (pf.name !== nf.name) return false;
  if (pf.size !== nf.size) return false;
  if (pf.isDirectory !== nf.isDirectory) return false;
  if (pf.isLink !== nf.isLink) return false;          // 🔥 新增
  if (pf.modifyTime !== nf.modifyTime) return false;
  if (pf.permissions !== nf.permissions) return false;
  if (pf.owner !== nf.owner) return false;
  if (pf.group !== nf.group) return false;

  const ps = prev.displaySize;
  const ns = next.displaySize;
  if (ps?.listIconSize !== ns?.listIconSize) return false;
  if (ps?.listFontSize !== ns?.listFontSize) return false;
  if (ps?.listItemHeight !== ns?.listItemHeight) return false;

  return true;
});