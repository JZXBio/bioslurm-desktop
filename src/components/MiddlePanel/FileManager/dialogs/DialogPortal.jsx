// src/components/MiddlePanel/FileManager/dialogs/DialogPortal.jsx
import { createContext, useContext } from 'react';
import { createPortal } from 'react-dom';

// 🔥 FileManager 根 div 的 ref，供弹层 portal 用
export const DialogRootContext = createContext(null);

/**
 * 把弹层挂到 FileManager 根 div 上
 * - 根 div 是 relative，弹层用 absolute inset-0 → 正好在文件管理器窗口内居中
 * - 不再受 FileView 的 overflow-hidden 裁切
 * - 不再全屏 fixed 覆盖整个应用
 */
export function DialogPortal({ children }) {
    const rootRef = useContext(DialogRootContext);
    const node = rootRef?.current;

    if (!node) return null;
    return createPortal(children, node);
}