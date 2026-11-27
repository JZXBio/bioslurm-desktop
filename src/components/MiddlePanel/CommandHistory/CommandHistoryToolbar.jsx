// src/components/MiddlePanel/CommandHistory/CommandHistoryToolbar.jsx
import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
    cleanupHistory,
    cleanupHistory2,
    clearHistory2,
} from '../../../services/commandHistory';
import {
    CommandHistoryIcon,
    FileManagerIcon,
    TerminalIcon,
} from '../../icons/system';
import useTransferDialogStore from '../../../store/transferDialogStore';
import { useConfirm } from './hooks/useConfirm';
import { useToast } from './hooks/useToast';

function CommandHistoryToolbar({
    onReload,
    loading,
    userUuid,
    onClose,
    onMinimize,
    onMaximize,
    isMaximized = false,
}) {
    const [menuOpen, setMenuOpen] = useState(false);
    const [cleaning, setCleaning] = useState(false);
    const menuRef = useRef(null);
    const triggerRef = useRef(null);

    const confirm = useConfirm();
    const toast = useToast();

    useEffect(() => {
        if (!menuOpen) return;
        const handleClickOutside = (e) => {
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            if (triggerRef.current && triggerRef.current.contains(e.target)) return;
            setMenuOpen(false);
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [menuOpen]);

    // ============================================================
    // 保留型清理
    // ============================================================
    const handleCleanup = useCallback(async (which) => {
        if (cleaning) return;
        setMenuOpen(false);

        const KEEP_H1 = 500;
        const KEEP_H2 = 1000;

        const label =
            which === 'h1'  ? `文件操作记录（保留最近 ${KEEP_H1} 条）` :
            which === 'h2'  ? `终端命令记录（保留最近 ${KEEP_H2} 条）` :
                              `全部记录（文件操作保留 ${KEEP_H1} 条、终端命令保留 ${KEEP_H2} 条）`;

        const ok = await confirm({
            title: '清理旧记录',
            message: `确定要清理旧记录吗？\n\n${label}\n其余旧记录将被永久删除。此操作不可恢复。`,
            confirmText: '清理',
            cancelText: '取消',
            danger: true,
        });
        if (!ok) return;

        setCleaning(true);
        try {
            if (which === 'h1') {
                await cleanupHistory(userUuid, KEEP_H1);
            } else if (which === 'h2') {
                await cleanupHistory2(userUuid, KEEP_H2);
            } else {
                await Promise.all([
                    cleanupHistory(userUuid, KEEP_H1),
                    cleanupHistory2(userUuid, KEEP_H2),
                ]);
            }
            onReload?.();
        } catch (e) {
            toast.error(`清理失败: ${e.message}`);
        } finally {
            setCleaning(false);
        }
    }, [cleaning, confirm, toast, userUuid, onReload]);

    // ============================================================
    // 清空型（全删）—— 合并双重 confirm
    // ============================================================
    const handleClearAll = useCallback(async (which) => {
        if (cleaning) return;
        setMenuOpen(false);

        const label =
            which === 'h1'  ? '全部文件操作记录' :
            which === 'h2'  ? '全部终端命令记录' :
                              '全部命令记录（文件操作 + 终端命令）';

        const ok = await confirm({
            title: '⚠️ 危险操作',
            message: `将永久删除${label}，不可恢复！\n\n确定要继续吗？`,
            confirmText: '全部删除',
            cancelText: '取消',
            danger: true,
        });
        if (!ok) return;

        setCleaning(true);
        try {
            if (which === 'h1') {
                await cleanupHistory(userUuid, 0);
            } else if (which === 'h2') {
                await clearHistory2(userUuid);
            } else {
                await Promise.all([
                    cleanupHistory(userUuid, 0),
                    clearHistory2(userUuid),
                ]);
            }
            onReload?.();
        } catch (e) {
            toast.error(`清空失败: ${e.message}`);
        } finally {
            setCleaning(false);
        }
    }, [cleaning, confirm, toast, userUuid, onReload]);

    return (
        <div className="flex items-center justify-between px-4 py-2 bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0">
            {/* 左：标题 + 刷新 */}
            <div className="flex items-center gap-2">
                <CommandHistoryIcon className="w-5 h-5" />
                <h3 className="text-base font-semibold text-[#333333]">命令记录</h3>

                <button
                    onClick={onReload}
                    disabled={loading}
                    className={`ml-2 w-6 h-6 flex items-center justify-center rounded transition-colors ${
                        loading
                            ? 'text-[#bbbbbb] cursor-not-allowed'
                            : 'text-[#666666] hover:text-[#333333] hover:bg-[#e0e0e0]'
                    }`}
                    title="刷新"
                >
                    <svg
                        viewBox="0 0 16 16"
                        className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.5"
                    >
                        <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9" />
                        <path d="M13.5 2.5V5.5H10.5" />
                    </svg>
                </button>
            </div>

            {/* 右：清理 + 关闭 */}
            <div className="flex items-center gap-2">
                <div className="relative">
                    <button
                        ref={triggerRef}
                        onClick={() => setMenuOpen((v) => !v)}
                        disabled={cleaning}
                        className={`px-2.5 py-1 text-xs rounded transition-colors ${
                            cleaning
                                ? 'text-[#bbbbbb] cursor-not-allowed bg-[#e8e8e8]'
                                : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
                        }`}
                        title="清理旧记录"
                    >
                        {cleaning ? '处理中...' : '清理'}
                    </button>

                    {menuOpen && (
                        <div
                            ref={menuRef}
                            className="absolute right-0 top-full mt-1 z-50 bg-white border border-[#d0d0d0]
                                       rounded shadow-xl py-0 min-w-[260px]"
                        >
                            {/* 保留型 */}
                            <MenuSection>清理旧记录（保留最近）</MenuSection>

                            <CleanupItem onClick={() => handleCleanup('h1')}>
                                <FileManagerIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清理文件操作</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    保留 500 条
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleCleanup('h2')}>
                                <TerminalIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清理终端命令</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    保留 1000 条
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleCleanup('all')}>
                                <span className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清理全部</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    保留最近
                                </span>
                            </CleanupItem>

                            <div className="border-t border-[#e0e0e0] my-0" />

                            {/* 清空型 */}
                            <MenuSection>⚠️ 清空全部（不可恢复）</MenuSection>

                            <CleanupItem onClick={() => handleClearAll('h1')} danger>
                                <FileManagerIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清空文件操作</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    全部删除
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleClearAll('h2')} danger>
                                <TerminalIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清空终端命令</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    全部删除
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleClearAll('all')} danger>
                                <span className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>清空全部</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    全部删除
                                </span>
                            </CleanupItem>
                        </div>
                    )}
                </div>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onMinimize}
                    className="w-7 h-7 flex items-center justify-center rounded
                               hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                    title="最小化"
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                        <rect width="10" height="1" y="4.5" />
                    </svg>
                </button>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onMaximize}
                    className="w-7 h-7 flex items-center justify-center rounded
                               hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                    title={isMaximized ? '还原' : '最大化'}
                >
                    {isMaximized ? (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                            <rect x="1" y="1" width="8" height="8" />
                            <rect x="0.5" y="0.5" width="6" height="6" />
                        </svg>
                    ) : (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                            <rect x="0.5" y="0.5" width="9" height="9" />
                        </svg>
                    )}
                </button>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onClose}
                    className="w-7 h-7 flex items-center justify-center rounded
                               hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                    title="关闭"
                >
                    ✕
                </button>
            </div>
        </div>
    );
}

function MenuSection({ children, danger = false }) {
    return (
        <div
            className={`px-3 py-1 text-[10px] uppercase tracking-wider select-none ${
                danger ? 'text-red-500' : 'text-[#999999]'
            }`}
        >
            {children}
        </div>
    );
}

function CleanupItem({ onClick, children, danger = false }) {
    return (
        <button
            onClick={onClick}
            className={`group w-full text-left px-3 py-1.5 text-xs transition-colors
                       flex items-center gap-1.5 ${
                danger
                    ? 'text-red-600 hover:bg-red-500 hover:text-white'
                    : 'text-[#333333] hover:bg-[#4a90d9] hover:text-white'
            }`}
        >
            {children}
        </button>
    );
}

export default CommandHistoryToolbar;