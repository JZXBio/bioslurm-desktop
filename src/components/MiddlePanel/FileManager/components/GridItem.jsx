// src/components/MiddlePanel/FileManager/components/GridItem.jsx
import React, { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import FileIcon from './FileIcon';

function GridItem({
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
      const ta = inputRef.current;
      ta.style.height = 'auto';
      ta.style.height = ta.scrollHeight + 'px';
    }
  }, [isRenaming, file.name]);

  useEffect(() => {
    if (isRenaming && inputRef.current) {
      const ta = inputRef.current;
      ta.style.height = 'auto';
      ta.style.height = ta.scrollHeight + 'px';
    }
  }, [editValue, isRenaming]);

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
        console.log(`✏️ [GridItem] commitRename(${from}) → 确认:`, trimmed);
        onRename(trimmed);
        return;
      }
    }
    console.log(`✏️ [GridItem] commitRename(${from}) → 取消 (值="${trimmed}")`);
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
      if (e.shiftKey) return;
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

  // ============================================================
  // 🔥 布局稳定性：焦点框用 box-shadow inset 表达，不占布局
  //    - 所有状态统一 border 1px transparent（宽度恒定）
  //    - focused && !isRenaming → 叠一层 inset shadow 显示焦点框
  //    这样选中/聚焦/非选中切换时，格子外框尺寸完全一致，
  //    不会因为 1px 抖动导致 flex-wrap 提前/延后换行
  // ============================================================
  const focusRingStyle =
    (!isRenaming && focused)
      ? { boxShadow: 'inset 0 0 0 1px rgba(74,144,217,0.3)' }
      : { boxShadow: 'none' };

  const bgColor = selected
    ? 'bg-[#e5f0fa]'
    : (isHovered ? 'bg-[#f0f0f0]' : 'bg-transparent');

  // 🔥 软链接文字颜色：未选中 #0099cc，选中 #006699（更深，保证对比度）
  const textColor = selected
    ? (file.isLink ? 'text-[#006699]' : 'text-[#1a1a1a]')
    : file.isLink
      ? 'text-[#0099cc]'
      : (isHovered ? 'text-[#1a1a1a]' : 'text-[#333333]');

  // 🔥 被剪切 → 半透明
  const cutClass = isCut ? 'opacity-50' : '';

  // 🔥 重命名态
  if (isRenaming) {
    return (
      <div
        className="flex flex-col items-center rounded py-1.5 border border-transparent"
        data-file-id={file.id}
        style={{
          width: `${displaySize.gridItemWidth}px`,
          padding: `${displaySize.itemPadding}px`,
          ...focusRingStyle,
        }}
      >
        <FileIcon file={file} size={displaySize.gridIconSize} />
        <div className="w-full relative mt-1">
          <textarea
            ref={inputRef}
            className="w-full bg-white text-black border-2 rounded px-1 py-0.5 focus:outline-none border-[#4a90d9] resize-none overflow-hidden"
            style={{
              fontSize: `${displaySize.gridFontSize}px`,
              textAlign: 'center',
              lineHeight: 1.4,
              minHeight: '28px',
              maxHeight: '120px',
            }}
            value={editValue}
            onChange={handleEditChange}
            onKeyDown={handleEditKeyDown}
            onBlur={handleEditBlur}
            onClick={handleEditClick}
            onMouseDown={(e) => e.stopPropagation()}
            rows={1}
            spellCheck={false}
          />
          {error && (
            <div className="absolute left-0 top-full mt-0.5 text-red-500 text-xs whitespace-nowrap">
              {error}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 🔥 普通态
  return (
    <div
      className={`file-item flex flex-col items-center rounded cursor-pointer transition-colors duration-150 py-1.5 border border-transparent ${bgColor} ${textColor} ${cutClass}`}
      data-file-id={file.id}
      onClick={handleClick}
      onDoubleClick={handleDoubleClickAction}
      onContextMenu={handleContextMenuAction}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      style={{
        width: `${displaySize.gridItemWidth}px`,
        padding: `${displaySize.itemPadding}px`,
        ...focusRingStyle,
      }}
    >
      <FileIcon file={file} size={displaySize.gridIconSize} />
      <div
        className="text-center w-full overflow-hidden px-0.5 leading-tight mt-0.5"
        style={{
          fontSize: `${displaySize.gridFontSize}px`,
          wordBreak: 'break-all',
          lineHeight: 1.3,
          maxWidth: `${displaySize.gridItemWidth - 10}px`,
        }}
      >
        {file.name}
      </div>
    </div>
  );
}

export default React.memo(GridItem, (prev, next) => {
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
  if (ps?.gridIconSize !== ns?.gridIconSize) return false;
  if (ps?.gridFontSize !== ns?.gridFontSize) return false;
  if (ps?.gridItemWidth !== ns?.gridItemWidth) return false;
  if (ps?.itemPadding !== ns?.itemPadding) return false;

  return true;
});