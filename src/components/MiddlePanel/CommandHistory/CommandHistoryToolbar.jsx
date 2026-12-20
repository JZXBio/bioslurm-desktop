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
import { useTranslation } from 'react-i18next';

function CommandHistoryToolbar({
    onReload,
    loading,
    userUuid,
    onClose,
    onMinimize,
    onMaximize,
}) {
    const { t } = useTranslation();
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
            which === 'h1'  ? t('commandHistory.fileKeep', { count: KEEP_H1 }) :
            which === 'h2'  ? t('commandHistory.terminalKeep', { count: KEEP_H2 }) :
                              t('commandHistory.allKeep', { h1: KEEP_H1, h2: KEEP_H2 });

        const ok = await confirm({
            title: t('commandHistory.cleanTitle'),
            message: t('commandHistory.cleanMessage', { label }),
            confirmText: t('commandHistory.cleanConfirm'),
            cancelText: t('commandHistory.cancel'),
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
            toast.error(t('commandHistory.cleanFailed', { error: e.message }));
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
            which === 'h1'  ? t('commandHistory.fileAll') :
            which === 'h2'  ? t('commandHistory.terminalAll') :
                              t('commandHistory.allAll');

        const ok = await confirm({
            title: t('commandHistory.dangerTitle'),
            message: t('commandHistory.dangerMessage', { label }),
            confirmText: t('commandHistory.deleteAll'),
            cancelText: t('commandHistory.cancel'),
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
            toast.error(t('commandHistory.clearFailed', { error: e.message }));
        } finally {
            setCleaning(false);
        }
    }, [cleaning, confirm, toast, userUuid, onReload]);

    return (
        <div className="flex items-center justify-between h-9 px-3 bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0 select-none cursor-default">
            {/* 左：标题 */}
            <div className="flex items-center gap-2 min-w-0">
                <CommandHistoryIcon className="w-4 h-4 flex-shrink-0" />
                <span className="text-sm font-semibold text-[#333333] truncate">{t('commandHistory.title')}</span>
            </div>

            {/* 右：刷新 + 清理 + 关闭 */}
            <div className="flex items-center gap-1 flex-shrink-0 no-drag">
                <button
                    onClick={onReload}
                    disabled={loading}
                    className={`px-2.5 py-1 text-xs rounded transition-colors ${
                        loading
                            ? 'text-[#bbbbbb] cursor-not-allowed bg-[#e8e8e8]'
                            : 'text-[#555555] hover:text-[#1a1a1a] hover:bg-[#e0e0e0]'
                    }`}
                    title={t('commandHistory.refresh')}
                >
                    {loading ? t('commandHistory.refreshing') : t('commandHistory.refresh')}
                </button>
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
                        title={t('commandHistory.cleanTitle')}
                    >
                        {cleaning ? t('commandHistory.cleaning') : t('commandHistory.clean')}
                    </button>

                    {menuOpen && (
                        <div
                            ref={menuRef}
                            className="absolute right-0 top-full mt-1 z-50 bg-white border border-[#d0d0d0]
                                       rounded shadow-xl py-0 min-w-[260px]"
                        >
                            {/* 保留型 */}
                            <MenuSection>{t('commandHistory.cleanMenu')}</MenuSection>

                            <CleanupItem onClick={() => handleCleanup('h1')}>
                                <FileManagerIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.cleanFile')}</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.keep500')}
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleCleanup('h2')}>
                                <TerminalIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.cleanTerminal')}</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.keep1000')}
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleCleanup('all')}>
                                <span className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.cleanAll')}</span>
                                <span className="text-[10px] text-[#888888] group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.keepRecent')}
                                </span>
                            </CleanupItem>

                            <div className="border-t border-[#e0e0e0] my-0" />

                            {/* 清空型 */}
                            <MenuSection>{t('commandHistory.clearMenu')}</MenuSection>

                            <CleanupItem onClick={() => handleClearAll('h1')} danger>
                                <FileManagerIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.clearFile')}</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.deleteAll')}
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleClearAll('h2')} danger>
                                <TerminalIcon className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.clearTerminal')}</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.deleteAll')}
                                </span>
                            </CleanupItem>
                            <CleanupItem onClick={() => handleClearAll('all')} danger>
                                <span className="w-3.5 h-3.5 flex-shrink-0" />
                                <span>{t('commandHistory.clearAll')}</span>
                                <span className="text-[10px] text-red-500 group-hover:text-white ml-auto transition-colors">
                                    {t('commandHistory.deleteAll')}
                                </span>
                            </CleanupItem>
                        </div>
                    )}
                </div>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onMinimize}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                    title={t('commandHistory.minimize')}
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor">
                        <rect width="10" height="1" y="4.5" />
                    </svg>
                </button>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onMaximize}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#666666] hover:text-[#333333] transition-colors"
                    title={t('commandHistory.maximize')}
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                        <rect x="0.5" y="0.5" width="9" height="9" />
                    </svg>
                </button>

                <button
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={onClose}
                    className="w-6 h-6 flex items-center justify-center rounded
                               hover:bg-red-500 hover:text-white text-[#666666] transition-colors"
                    title={t('commandHistory.close')}
                >
                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.5" fill="none">
                        <line x1="1.5" y1="1.5" x2="8.5" y2="8.5" />
                        <line x1="8.5" y1="1.5" x2="1.5" y2="8.5" />
                    </svg>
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
