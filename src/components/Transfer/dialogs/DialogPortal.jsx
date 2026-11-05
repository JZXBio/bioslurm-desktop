// src/components/Transfer/dialogs/DialogPortal.jsx
import { createPortal } from 'react-dom';
import { useTransferDialogRoot } from './DialogRoot';

/**
 * 把弹层挂到 TransferPanel 根 div 上
 * - 根 div 是 fixed，弹层用 absolute inset-0 → 正好在面板内居中
 * - 不会被 TransferPanel 的 overflow-hidden 裁切
 * - 不会全屏覆盖整个应用
 */
export function DialogPortal({ children }) {
    const rootRef = useTransferDialogRoot();
    const node = rootRef?.current;
    if (!node) return null;
    return createPortal(children, node);
}