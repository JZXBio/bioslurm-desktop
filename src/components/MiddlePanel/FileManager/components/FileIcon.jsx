// src/components/MiddlePanel/FileManager/components/FileIcon.jsx
import React from 'react';
import { getFileIcon } from '../../../icons/FileTypes';

/**
 * 纯图标：给 file + 尺寸，返回 SVG
 * 三视图共用，不管布局
 */
function FileIcon({ file, size }) {
  const IconComponent = getFileIcon(file);

  const iconSize = size ?? 28;

  if (!IconComponent) {
    return (
      <div
        className="relative flex items-center justify-center flex-shrink-0"
        style={{ width: `${iconSize}px`, height: `${iconSize}px` }}
      />
    );
  }

  return (
    <div
      className="flex items-center justify-center flex-shrink-0"
      style={{
        width: `${iconSize}px`,
        height: `${iconSize}px`,
        lineHeight: 1,
      }}
    >
      <IconComponent
        style={{ width: `${iconSize}px`, height: `${iconSize}px` }}
      />
    </div>
  );
}

export default FileIcon;