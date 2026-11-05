// src/components/MiddlePanel/CommandHistory/dialogs/DialogPortal.jsx
import { createPortal } from 'react-dom';
import { useCommandHistoryDialogRoot } from './DialogRoot';

/**
 * 把弹层挂到 CommandHistory 根 div 上
 * - 根 div 是 relative，弹层用 absolute inset-0 → 正好在命令记录窗口内居中
 * - 不会被 CommandHistory 的 overflow-hidden 裁切
 * - 不会全屏覆盖整个应用
 */
export function DialogPortal({ children }) {
    const rootRef = useCommandHistoryDialogRoot();
    const node = rootRef?.current;
    if (!node) return null;
    return createPortal(children, node);
}