import i18n from '../../../../i18n';
// src/components/MiddlePanel/FileManager/utils/fileHelpers.js

// 数字权限 → 符号权限
export const convertToSymbolic = (num, isDir) => {
  if (!num || num.length < 3) return isDir ? 'd---------' : '----------';
  const chars = ['---', '--x', '-w-', '-wx', 'r--', 'r-x', 'rw-', 'rwx'];
  const u = parseInt(num[0]) || 0;
  const g = parseInt(num[1]) || 0;
  const o = parseInt(num[2]) || 0;
  const type = isDir ? 'd' : '-';
  return type + chars[u] + chars[g] + chars[o];
};

// 判断是否为压缩文件
export const isArchiveFile = (file) => {
  if (!file || file.isDirectory) return false;
  const name = file.name || '';
  const ext = name.split('.').pop()?.toLowerCase() || '';
  const archiveExts = ['tar', 'gz', 'bz2', 'zip', 'rar', '7z', 'tgz', 'tbz2', 'xz', 'zst'];
  return archiveExts.includes(ext);
};

// 格式化大小
export const formatSize = (bytes) => {
  if (!bytes || bytes === 0) return '0 B';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KB';
  if (bytes < 1073741824) return (bytes / 1048576).toFixed(1) + ' MB';
  return (bytes / 1073741824).toFixed(2) + ' GB';
};

// 解析人类可读大小
export const parseHumanSize = (str) => {
  if (!str) return null;
  const match = str.match(/^([\d.]+)\s*([KMGTP]?)/i);
  if (!match) return null;
  const num = parseFloat(match[1]);
  const unit = match[2].toUpperCase();
  const multipliers = { '': 1, 'K': 1024, 'M': 1048576, 'G': 1073741824, 'T': 1099511627776 };
  return Math.round(num * (multipliers[unit] || 1));
};

// 格式化时间
export const formatTime = (isoString) => {
  if (!isoString) return i18n.t('miscUi.unknown');
  try {
    return new Date(isoString).toLocaleString('zh-CN');
  } catch {
    return i18n.t('miscUi.unknown');
  }
};