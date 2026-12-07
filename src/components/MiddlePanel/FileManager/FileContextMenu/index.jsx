// src/components/MiddlePanel/FileManager/FileContextMenu/index.jsx
import React, { useEffect, useRef, useState, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import useClipboardStore from '../../../../store/clipboardStore';
import {
    FolderOpenIcon,
    NewFolderIcon,
    NewFileIcon,
    FileOpenIcon,
    CutIcon,
    CopyIcon,
    PasteIcon,
    RenameIcon,
    CompressIcon,
    ExtractIcon,
    DeleteIcon,
    PropertiesIcon,
    RefreshIcon,
} from '../../../icons/ContextMenu';
import { TerminalIcon, FileManagerIcon, CodeManagerIcon, CodeManagerIcon2 } from '../../../icons/system';
import { WinDownload } from '../../../icons/Path';

function FileContextMenu({
  x,
  y,
  file,
  selectedFiles = [],
  currentPath,
  onClose,
  onAction,
  iconSize = 100,
  menuType = 'file',
  containerRect,
}) {
  const { t } = useTranslation();
  const menuRef = useRef(null);
  const scale = iconSize / 100;

  const [menuPosition, setMenuPosition] = useState(null);

  const selectedArray = Array.isArray(selectedFiles) ? selectedFiles : [];
  const isMultiSelect = selectedArray.length > 1;

  const clipboard = useClipboardStore();
  const hasClipboardContent = clipboard.hasContent();
  const clipboardCount = clipboard.files.length;
  const clipboardAction = clipboard.action;

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [onClose]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;

    const padding = 10;

    let baseX = x;
    let baseY = y;
    if (containerRect) {
      baseX = containerRect.left + x;
      baseY = containerRect.top + y;
    }

    const menuWidth = el.offsetWidth || 220;
    const menuHeight = el.offsetHeight || 380;

    let left = baseX + padding;
    let top = baseY + padding;

    if (left + menuWidth > window.innerWidth - padding) {
      left = baseX - menuWidth - padding;
    }
    if (top + menuHeight > window.innerHeight - padding) {
      top = baseY - menuHeight - padding;
    }

    left = Math.max(padding, left);
    top = Math.max(padding, top);
    if (left + menuWidth > window.innerWidth - padding) {
      left = Math.max(padding, window.innerWidth - menuWidth - padding);
    }
    if (top + menuHeight > window.innerHeight - padding) {
      top = Math.max(padding, window.innerHeight - menuHeight - padding);
    }

    setMenuPosition({ left, top });
  }, [x, y, containerRect]);

  const getSelectedCount = () => {
    if (isMultiSelect) return selectedArray.length;
    return 1;
  };

  const isArchiveFile = (file) => {
    if (!file || file.isDirectory) return false;
    const name = file.name || '';
    const ext = name.split('.').pop()?.toLowerCase() || '';
    const archiveExts = ['tar', 'gz', 'bz2', 'zip', 'rar', '7z', 'tgz', 'tbz2', 'xz', 'zst'];
    return archiveExts.includes(ext);
  };

  const isDir = file?.isDirectory === true;

  const showExtract = !isMultiSelect && file && !file.isDirectory && isArchiveFile(file);
  const isSingleArchive = !isMultiSelect && file && !file.isDirectory && isArchiveFile(file);
  const showCompress = !isSingleArchive;

  const canOpenTerminal =
      !isMultiSelect && (!file || file.isDirectory === true);

    const canOpenInCodeMgr =
        !isMultiSelect && file && !file.isDirectory;
    
    const canOpenInAceCodeMgr =
        !isMultiSelect && file && !file.isDirectory;

  const getOpenText = () => {
    if (isMultiSelect) return null;
    if (isDir) return t('fileContextMenu.enterFolder');
    return t('fileContextMenu.open');
  };

  const openText = getOpenText();

  const getPasteText = () => {
    if (hasClipboardContent) {
      const actionLabel = clipboardAction === 'copy' ? t('fileContextMenu.copyAction') : t('fileContextMenu.cutAction');
      return t('fileContextMenu.pasteWith', { count: clipboardCount, action: actionLabel });
    }
    return t('fileContextMenu.paste');
  };

  const iconCls = 'w-4 h-4';

  const renderFileMenu = () => (
    <>
      {isMultiSelect && (
        <div className="px-4 py-1 text-xs text-[#888888] border-b border-[#d0d0d0] select-none">
          {t('fileContextMenu.selectedCount', { count: getSelectedCount() })}
        </div>
      )}

      {openText && (
        <>
          <MenuItem
            onClick={() => onAction('open', file)}
            iconSize={scale}
            icon={isDir ? FolderOpenIcon : FileOpenIcon}
            iconCls={iconCls}
          >
            {openText}
          </MenuItem>

          {canOpenInCodeMgr && (
            <MenuItem
              onClick={() => onAction('openCodeManager', file)}
              iconSize={scale}
              icon={CodeManagerIcon}
              iconCls={iconCls}
            >
              {t('fileContextMenu.editMonaco')}
            </MenuItem>
          )}

            {canOpenInAceCodeMgr && (
                <MenuItem
                    onClick={() => onAction('openAceCodeManager', file)}
                    iconSize={scale}
                    icon={CodeManagerIcon2}
                    iconCls={iconCls}
                >
                    {t('fileContextMenu.editAce')}
                </MenuItem>
            )}

          <div className="border-t border-[#d0d0d0]" />
        </>
      )}

      <MenuItem
        onClick={() => onAction('cut', file)}
        iconSize={scale}
        icon={CutIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.cut')}
      </MenuItem>
      <MenuItem
        onClick={() => onAction('copy', file)}
        iconSize={scale}
        icon={CopyIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.copy')}
      </MenuItem>

      {/* 🔥 新增：下载到本地 */}
      <MenuItem
        onClick={() => onAction('downloadToLocal', file)}
        iconSize={scale}
        icon={WinDownload}
        iconCls={iconCls}
      >
        {t('fileContextMenu.download')}{isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
      </MenuItem>

      <div className="border-t border-[#d0d0d0]" />

      {!isMultiSelect && (
        <MenuItem
          onClick={() => onAction('rename', file)}
          iconSize={scale}
          icon={RenameIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.rename')}
        </MenuItem>
      )}

      {showCompress && (
        <MenuItem
          onClick={() => onAction('compress', file)}
          iconSize={scale}
          icon={CompressIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.compress')}{isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
        </MenuItem>
      )}

      {showExtract && (
        <MenuItem
          onClick={() => onAction('extract', file)}
          iconSize={scale}
          icon={ExtractIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.extract')}
        </MenuItem>
      )}

      <MenuItem
        onClick={() => onAction('delete', file)}
        iconSize={scale}
        icon={DeleteIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.delete')}{isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
      </MenuItem>

      {canOpenTerminal && (
        <>
          <div className="border-t border-[#d0d0d0]" />
          <MenuItem
            onClick={() => onAction('openTerminal', file)}
            iconSize={scale}
            icon={TerminalIcon}
            iconCls={iconCls}
          >
            {t('fileContextMenu.openTerminal')}
          </MenuItem>
          <MenuItem
            onClick={() => onAction('openNewFileManager', file)}
            iconSize={scale}
            icon={FileManagerIcon}
            iconCls={iconCls}
          >
            {t('fileContextMenu.openNewFolder')}
          </MenuItem>
        </>
      )}

      <div className="border-t border-[#d0d0d0]" />

      <MenuItem
        onClick={() => onAction('properties', file)}
        iconSize={scale}
        icon={PropertiesIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.properties')} {isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
      </MenuItem>
    </>
  );

  const renderBlankMenu = () => (
    <>
      <MenuItem
        onClick={() => onAction('newFolder')}
        iconSize={scale}
        icon={NewFolderIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.newFolder')}
      </MenuItem>
      <MenuItem
        onClick={() => onAction('newFile')}
        iconSize={scale}
        icon={NewFileIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.newFile')}
      </MenuItem>

      {hasClipboardContent && (
        <MenuItem
          onClick={() => onAction('paste')}
          iconSize={scale}
          icon={PasteIcon}
          iconCls={iconCls}
        >
          {getPasteText()}
        </MenuItem>
      )}

      <div className="border-t border-[#d0d0d0]" />
      <MenuItem
        onClick={() => onAction('openTerminal')}
        iconSize={scale}
        icon={TerminalIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.openTerminal')}
      </MenuItem>
      <MenuItem
        onClick={() => onAction('openNewFileManager')}
        iconSize={scale}
        icon={FileManagerIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.openNewFolder')}
      </MenuItem>
      <MenuItem
        onClick={() => onAction('refresh')}
        iconSize={scale}
        icon={RefreshIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.refresh')}
      </MenuItem>
      <div className="border-t border-[#d0d0d0]" />
      <MenuItem
        onClick={() => onAction('properties')}
        iconSize={scale}
        icon={PropertiesIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.properties')}
      </MenuItem>
    </>
  );

  const renderFindMenu = () => (
    <>
      {isMultiSelect && (
        <div className="px-4 py-1 text-xs text-[#888888] border-b border-[#d0d0d0] select-none">
          {t('fileContextMenu.selectedCount', { count: getSelectedCount() })}
        </div>
      )}

      {openText && (
        <>
          <MenuItem
            onClick={() => onAction('open', file)}
            iconSize={scale}
            icon={isDir ? FolderOpenIcon : FileOpenIcon}
            iconCls={iconCls}
          >
            {openText}
          </MenuItem>

          {canOpenInCodeMgr && (
            <MenuItem
              onClick={() => onAction('openCodeManager', file)}
              iconSize={scale}
              icon={CodeManagerIcon}
              iconCls={iconCls}
            >
              {t('fileContextMenu.editMonaco')}
            </MenuItem>
          )}

            {canOpenInAceCodeMgr && (
                <MenuItem
                    onClick={() => onAction('openAceCodeManager', file)}
                    iconSize={scale}
                    icon={CodeManagerIcon2}
                    iconCls={iconCls}
                >
                    {t('fileContextMenu.editAce')}
                </MenuItem>
            )}
          <div className="border-t border-[#d0d0d0]" />
        </>
      )}

      <MenuItem
        onClick={() => onAction('cut', file)}
        iconSize={scale}
        icon={CutIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.cut')}
      </MenuItem>
      <MenuItem
        onClick={() => onAction('copy', file)}
        iconSize={scale}
        icon={CopyIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.copy')}
      </MenuItem>

      <div className="border-t border-[#d0d0d0]" />

      {!isMultiSelect && (
        <MenuItem
          onClick={() => onAction('rename', file)}
          iconSize={scale}
          icon={RenameIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.rename')}
        </MenuItem>
      )}

      {showCompress && (
        <MenuItem
          onClick={() => onAction('compress', file)}
          iconSize={scale}
          icon={CompressIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.compress')}{isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
        </MenuItem>
      )}

      {showExtract && (
        <MenuItem
          onClick={() => onAction('extract', file)}
          iconSize={scale}
          icon={ExtractIcon}
          iconCls={iconCls}
        >
          {t('fileContextMenu.extract')}
        </MenuItem>
      )}

      <MenuItem
        onClick={() => onAction('delete', file)}
        iconSize={scale}
        icon={DeleteIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.delete')}{isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
      </MenuItem>

      {canOpenTerminal && (
        <>
          <div className="border-t border-[#d0d0d0]" />
          <MenuItem
            onClick={() => onAction('openTerminal', file)}
            iconSize={scale}
            icon={TerminalIcon}
            iconCls={iconCls}
          >
            {t('fileContextMenu.openTerminal')}
          </MenuItem>
          <MenuItem
            onClick={() => onAction('openNewFileManager', file)}
            iconSize={scale}
            icon={FileManagerIcon}
            iconCls={iconCls}
          >
            {t('fileContextMenu.openNewFolder')}
          </MenuItem>
        </>
      )}

      <div className="border-t border-[#d0d0d0]" />

      <MenuItem
        onClick={() => onAction('properties', file)}
        iconSize={scale}
        icon={PropertiesIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.properties')} {isMultiSelect && t('fileContextMenu.countSuffix', { count: getSelectedCount() })}
      </MenuItem>
    </>
  );

  const renderFindBlankMenu = () => (
    <>
      <MenuItem
        onClick={() => onAction('refresh')}
        iconSize={scale}
        icon={RefreshIcon}
        iconCls={iconCls}
      >
        {t('fileContextMenu.refresh')}
      </MenuItem>
    </>
  );

  const renderMenu = () => {
    switch (menuType) {
      case 'find':
        return renderFindMenu();
      case 'findBlank':
        return renderFindBlankMenu();
      case 'blank':
        return renderBlankMenu();
      case 'file':
      default:
        return file ? renderFileMenu() : renderBlankMenu();
    }
  };

  const padding = 10;
  let baseX = x;
  let baseY = y;
  if (containerRect) {
    baseX = containerRect.left + x;
    baseY = containerRect.top + y;
  }

  const style = menuPosition
    ? {
        left: menuPosition.left,
        top: menuPosition.top,
        position: 'fixed',
        zIndex: 99999,
        pointerEvents: 'auto',
        visibility: 'visible',
      }
    : {
        left: baseX + padding,
        top: baseY + padding,
        position: 'fixed',
        zIndex: 99999,
        pointerEvents: 'auto',
        visibility: 'hidden',
      };

  return (
    <div
      ref={menuRef}
      className="bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-xl min-w-[200px] overflow-hidden"
      style={style}
      onMouseDown={(e) => e.stopPropagation()}
    >
      {renderMenu()}
    </div>
  );
}

function MenuItem({ onClick, children, iconSize = 1, icon: Icon, iconCls = 'w-4 h-4' }) {
  return (
    <div
      className="px-4 py-1.5 text-sm cursor-pointer transition-colors select-none
                 flex items-center gap-2
                 text-[#333333] hover:bg-[#e0e0e0]"
      style={{ fontSize: `${Math.round(14 * iconSize)}px` }}
      onClick={(e) => {
        e.stopPropagation();
        e.preventDefault();
        onClick?.(e);
      }}
    >
      {Icon && (
        <span className={`${iconCls} flex items-center justify-center flex-shrink-0`}>
          <Icon className={iconCls} />
        </span>
      )}
      <span className="flex-1 min-w-0">{children}</span>
    </div>
  );
}

export default FileContextMenu;