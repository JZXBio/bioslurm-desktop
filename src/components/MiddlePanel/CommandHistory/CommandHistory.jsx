// src/components/MiddlePanel/CommandHistory/CommandHistory.jsx
import React, { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import i18n from '../../../i18n';
import CommandHistoryToolbar from './CommandHistoryToolbar';
import CommandHistoryTree from './CommandHistoryTree';
import CommandHistoryList from './CommandHistoryList';
import { useCommandHistoryData } from './hooks/useCommandHistoryData';
import { useCommandHistoryTree } from './hooks/useCommandHistoryTree';
import { getCurrentUserUuid } from '../../../services/userService';
import {
    FileManagerIcon,
    TerminalIcon,
} from '../../icons/system';
import { CommandHistoryDialogRootContext } from './dialogs/DialogRoot';
import { DialogConfirmHost } from './dialogs/DialogConfirm';
import CommandHistoryToast from './common/CommandHistoryToast';
import { useTranslation } from 'react-i18next';

const DRAG_THRESHOLD = 5;

function CommandHistory({
    onClose,
    onWindowDragStart,
    onWindowMinimize,
    onWindowMaximize,
    onWindowClose,
    onWindowClick,
    isWindowActive,
    isWindowMaximized,
}) {
    const { t } = useTranslation();
    const [userUuid, setUserUuid] = useState(() => getCurrentUserUuid() || '');

    useEffect(() => {
        const uuid = getCurrentUserUuid();
        if (uuid) setUserUuid(uuid);
    }, []);

    const [keyword, setKeyword] = useState('');
    const [terminalFilter, setTerminalFilter] = useState(null);

    // ============================================================
    // 树
    // ============================================================
    const treeData = useCommandHistoryData({
        serverUserUuid: userUuid,
        viewMode: 'all',
        selectedBootId: null,
        selectedSessionId: null,
        keyword: '',
    });

    const { tree, treeLoading, reloadTree } = treeData;

    const treeState = useCommandHistoryTree({ tree });

    useEffect(() => {
        setTerminalFilter(null);
    }, [
        treeState.selectedBootId,
        treeState.selectedSessionId,
    ]);

    // ============================================================
    // 列表
    // ============================================================
    const listData = useCommandHistoryData({
        serverUserUuid: userUuid,
        viewMode: 'all',
        selectedBootId: treeState.selectedBootId,
        selectedSessionId: treeState.selectedSessionId,
        keyword,
    });

    const { commands: rawCommands, listLoading, error, reloadList } = listData;

    // 终端命令结束后自动刷新，重新执行的命令也能立即出现在记录里
    useEffect(() => {
        let timer = null;
        const scheduleReload = () => {
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                reloadTree();
                reloadList();
            }, 350);
        };
        const off = window.electronAPI?.onShellCommandEnd?.(scheduleReload);
        window.addEventListener('focus', scheduleReload);
        return () => {
            if (timer) clearTimeout(timer);
            window.removeEventListener('focus', scheduleReload);
            off?.();
        };
    }, [reloadTree, reloadList]);

    const isSessionView = !!treeState.selectedSessionId;

    // ============================================================
    // 当前 sessions
    // ============================================================
    const currentSessions = useMemo(() => {
        const { selectedBootId, selectedSessionId } = treeState;

        if (!tree) return [];

        if (selectedSessionId) {
            const boot = tree.find((b) => b.bootId === selectedBootId);
            if (!boot) return [];
            const session = boot.sessions.find((s) => s.sessionId === selectedSessionId);
            return session ? [session] : [];
        }

        if (selectedBootId) {
            const boot = tree.find((b) => b.bootId === selectedBootId);
            return boot ? boot.sessions : [];
        }

        return tree.flatMap((b) => b.sessions);
    }, [tree, treeState.selectedBootId, treeState.selectedSessionId]);

    // ============================================================
    // 过滤选项
    // ============================================================
    const filterOptions = useMemo(() => {
        const options = [];

        let appCount = 0;
        let terminalCount = 0;
        const terminalMap = new Map();

        for (const session of currentSessions) {
            if (!session.terminals) continue;

            for (const t of session.terminals) {
                if (t.kind === 'app') {
                    appCount += t.count || 0;
                } else {
                    terminalCount += t.count || 0;

                    if (isSessionView) {
                        const did = String(t.displayId || t.terminalId);
                        const key = `t_${did}`;
                        if (!terminalMap.has(key)) {
                            terminalMap.set(key, {
                                key,
                                kind: 'terminal',
                                displayId: did,
                                label: i18n.t('commandHistory.terminal', { id: did }),
                                count: 0,
                            });
                        }
                        terminalMap.get(key).count += t.count || 0;
                    }
                }
            }
        }

        if (appCount > 0) {
            options.push({
                key: '__app__',
                kind: 'app',
                label: t('commandHistory.fileOp'),
                count: appCount,
            });
        }

        if (isSessionView) {
            const termList = Array.from(terminalMap.values());
            termList.sort((a, b) => {
                const na = parseInt(a.displayId, 10);
                const nb = parseInt(b.displayId, 10);
                if (!isNaN(na) && !isNaN(nb)) return na - nb;
                return String(a.displayId).localeCompare(String(b.displayId));
            });
            options.push(...termList);
        } else {
            if (terminalCount > 0) {
                options.push({
                    key: '__terminal__',
                    kind: 'terminal',
                    label: t('commandHistory.terminalCommands'),
                    count: terminalCount,
                });
            }
        }

        return options;
    }, [currentSessions, isSessionView]);

    // ============================================================
    // 应用过滤
    // ============================================================
    const commands = useMemo(() => {
        let list = rawCommands;

        if (terminalFilter === null) return list;

        if (terminalFilter === '__app__') {
            return list.filter((r) => r.__kind === 'h1');
        }

        if (terminalFilter === '__terminal__') {
            return list.filter((r) => r.__kind === 'h2');
        }

        if (terminalFilter.startsWith('t_')) {
            const did = terminalFilter.slice(2);
            return list.filter((r) => {
                if (r.__kind !== 'h2') return false;
                const recordDid = String(r.display_id || r.terminal_id);
                return recordDid === did;
            });
        }

        return list;
    }, [rawCommands, terminalFilter]);

    const handleReload = () => {
        reloadTree();
        reloadList();
    };

    // ============================================================
    // 标题栏拖拽
    // ============================================================
    const isDraggingWindowRef = useRef(false);
    const mouseDownPosRef = useRef({ x: 0, y: 0 });

    const handleActivateWindow = useCallback(() => {
        if (onWindowClick) onWindowClick();
    }, [onWindowClick]);

    const handleTitleMouseDown = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('select') ||
            e.target.closest('textarea') ||
            e.target.closest('a') ||
            e.target.closest('.no-drag')) {
            return;
        }

        handleActivateWindow();

        mouseDownPosRef.current = { x: e.clientX, y: e.clientY };
        isDraggingWindowRef.current = false;

        const handleGlobalMouseMove = (moveEvent) => {
            const dx = moveEvent.clientX - mouseDownPosRef.current.x;
            const dy = moveEvent.clientY - mouseDownPosRef.current.y;

            if (Math.abs(dx) > DRAG_THRESHOLD || Math.abs(dy) > DRAG_THRESHOLD) {
                if (!isDraggingWindowRef.current && onWindowDragStart) {
                    isDraggingWindowRef.current = true;
                    onWindowDragStart(e);
                }
            }
        };

        const handleGlobalMouseUp = () => {
            isDraggingWindowRef.current = false;
            document.removeEventListener('mousemove', handleGlobalMouseMove);
            document.removeEventListener('mouseup', handleGlobalMouseUp);
        };

        document.addEventListener('mousemove', handleGlobalMouseMove);
        document.addEventListener('mouseup', handleGlobalMouseUp);
    }, [onWindowDragStart, handleActivateWindow]);

    const handleTitleDoubleClick = useCallback((e) => {
        if (e.target.closest('button') ||
            e.target.closest('input') ||
            e.target.closest('select') ||
            e.target.closest('textarea') ||
            e.target.closest('a') ||
            e.target.closest('.no-drag')) {
            return;
        }
        e.stopPropagation();
        if (onWindowMaximize) onWindowMaximize();
    }, [onWindowMaximize]);

    const handleContentDoubleClick = useCallback((e) => {
        e.stopPropagation();
    }, []);

    // 🔥 弹窗挂载根
    const dialogRootRef = useRef(null);

    if (!userUuid) {
        return (
            <div className="flex items-center justify-center h-full text-gray-500 text-sm">
                {t('commandHistory.connectFirst')}
            </div>
        );
    }

    return (
        <CommandHistoryDialogRootContext.Provider value={dialogRootRef}>
            <div
                ref={dialogRootRef}
                className="flex flex-col h-full bg-[#fafafa] relative"
            >
                <div
                    className="flex-shrink-0 cursor-default select-none" data-window-titlebar="true"
                    onMouseDown={handleTitleMouseDown}
                    onDoubleClick={handleTitleDoubleClick}
                >
                    <CommandHistoryToolbar
                        onReload={handleReload}
                        loading={treeLoading || listLoading}
                        userUuid={userUuid}
                        onClose={onClose || onWindowClose}
                        onMinimize={onWindowMinimize}
                        onMaximize={onWindowMaximize}
                    />
                </div>

                <div
                    className="flex-1 flex overflow-hidden"
                    onDoubleClick={handleContentDoubleClick}
                >
                    {/* 左：树 */}
                    <div
                        className="flex-shrink-0 border-r border-[#e0e0e0] bg-[#f5f5f5] overflow-y-auto"
                        style={{ width: 260 }}
                    >
                        <CommandHistoryTree
                            tree={tree}
                            loading={treeLoading}
                            expandedBoots={treeState.expandedBoots}
                            selectedBootId={treeState.selectedBootId}
                            selectedSessionId={treeState.selectedSessionId}
                            onToggleBoot={treeState.toggleBoot}
                            onSelectBoot={treeState.selectBoot}
                            onSelectSession={treeState.selectSession}
                            onClearSelection={treeState.clearSelection}
                        />
                    </div>

                    {/* 右：过滤栏 + 列表 */}
                    <div className="flex-1 flex flex-col overflow-hidden">
                        <TerminalFilterBar
                            options={filterOptions}
                            value={terminalFilter}
                            onChange={setTerminalFilter}
                            totalCount={commands.length}
                            keyword={keyword}
                            onKeywordChange={setKeyword}
                        />

                        {error && (
                            <div className="px-4 py-1 text-xs text-red-500 flex-shrink-0">
                                {error}
                            </div>
                        )}

                        <CommandHistoryList
                            commands={commands}
                            loading={listLoading}
                        />
                    </div>
                </div>

                {/* 🔥 确认框 + toast */}
                <DialogConfirmHost />
                <CommandHistoryToast />
            </div>
        </CommandHistoryDialogRootContext.Provider>
    );
}

// ============================================================
// 过滤栏（含搜索框）
// ============================================================
function TerminalFilterBar({
    options,
    value,
    onChange,
    totalCount,
    keyword,
    onKeywordChange,
}) {
    const { t } = useTranslation();
    return (
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-[#e8e8e8] bg-[#fafafa] flex-shrink-0">
            {/* 左：过滤器 */}
            <div className="flex items-center gap-1.5 flex-1 min-w-0 flex-wrap">
                <span className="text-[10px] text-[#888888] flex-shrink-0 mr-1">
                    {t('commandHistory.filter')}：
                </span>

                <FilterChip
                    active={value === null}
                    onClick={() => onChange(null)}
                    label={t('commandHistory.all')}
                    count={totalCount}
                />

                {options.map((t) => {
                    const isApp = t.kind === 'app';
                    const active = value !== null && value === t.key;

                    return (
                        <FilterChip
                            key={t.key}
                            active={active}
                            onClick={() => onChange(t.key)}
                            label={t.label}
                            count={t.count}
                            Icon={isApp ? FileManagerIcon : TerminalIcon}
                        />
                    );
                })}
            </div>

            {/* 右：搜索框 */}
            <div className="relative flex-shrink-0 ml-2">
                <input
                    type="text"
                    value={keyword}
                    onChange={(e) => onKeywordChange(e.target.value)}
                    placeholder={t('commandHistory.searchPlaceholder')}
                    className="w-48 px-2 py-1 pl-7 text-xs bg-white text-[#333333]
                               border border-[#d0d0d0] rounded
                               focus:outline-none focus:border-[#4a90d9]"
                    spellCheck={false}
                />
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[#888888] text-xs">
                    🔍
                </span>
                {keyword && (
                    <button
                        onClick={() => onKeywordChange('')}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[#888888] hover:text-[#333333] text-xs"
                        title={t('commandHistory.clear')}
                    >
                        ✕
                    </button>
                )}
            </div>
        </div>
    );
}

function FilterChip({ active, onClick, label, count, Icon }) {
    return (
        <button
            onClick={onClick}
            className={`flex items-center gap-1 px-2 py-0.5 text-[11px] rounded transition-colors ${
                active
                    ? 'bg-[#4a90d9] text-white'
                    : 'text-[#555555] bg-[#ececec] hover:bg-[#e0e0e0]'
            }`}
        >
            {Icon && <Icon className="w-3 h-3" />}
            <span>{label}</span>
            {count != null && (
                <span className={`text-[9px] ${active ? 'opacity-90' : 'opacity-70'}`}>
                    {count}
                </span>
            )}
        </button>
    );
}

export default CommandHistory;