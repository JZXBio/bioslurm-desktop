// src/components/MiddlePanel/AceCodeManager/FileTree/AceFileTreeNode.jsx
import { memo, useMemo, useState, useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { getFileIcon } from '../../../icons/FileTypes';
import useAceFileTreeStore from '../../../../store/aceCodeManager/aceFileTreeStore';
import useAceCodeEditorStore from '../../../../store/aceCodeManager/aceCodeEditorStore';
import SpinnerIcon from './SpinnerIcon';
import NewItemPlaceholder from './NewItemPlaceholder';

const AceFileTreeNode = memo(function AceFileTreeNode({ node, depth, onContextMenu, creating }) {
    const { isExpanded, isSelected, isLoading, isRenaming } = useAceFileTreeStore(
        useShallow((s) => ({
            isExpanded: s.expandedIds.has(node.id),
            isSelected: s.selectedIds.has(node.id),
            isLoading: s.loadingIds.has(node.id),
            isRenaming: s.renamingId === node.id,
        }))
    );
    const setSelectedIds = useAceFileTreeStore((s) => s.setSelectedIds);
    const toggleNode = useAceFileTreeStore((s) => s.toggleNode);
    const commitRename = useAceFileTreeStore((s) => s.commitRename);
    const cancelRename = useAceFileTreeStore((s) => s.cancelRename);

    const tabs = useAceCodeEditorStore((s) => s.tabs);
    const activeTabId = useAceCodeEditorStore((s) => s.activeTabId);

    const openedPaths = useMemo(
        () => new Set(tabs.map((t) => t.path)),
        [tabs]
    );

    const activeTab = useMemo(
        () => tabs.find((t) => t.id === activeTabId) || null,
        [tabs, activeTabId]
    );
    const activePath = activeTab ? activeTab.path : null;

    const isDir = node.isDirectory;
    const isOpened = !isDir && openedPaths.has(node.id);
    const isActiveFile = !isDir && activePath === node.id;
    const isCreatingHere = creating && creating.parentPath === node.id;

    const IconComponent = getFileIcon({
        name: node.name,
        isDirectory: isDir,
        isLink: node.isLink,
    });

    // ============================================================
    // 🔥 行内重命名编辑态
    // ============================================================
    const inputRef = useRef(null);
    const committedRef = useRef(false);
    const [editValue, setEditValue] = useState(node.name);

    useEffect(() => {
        if (!isRenaming) return;
        setEditValue(node.name);
        committedRef.current = false;

        const raf = requestAnimationFrame(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            const name = node.name;
            if (!isDir) {
                const dot = name.lastIndexOf('.');
                if (dot > 0) {
                    el.setSelectionRange(0, dot);
                    return;
                }
            }
            el.setSelectionRange(0, name.length);
        });

        return () => cancelAnimationFrame(raf);
    }, [isRenaming, node.name, isDir]);

    const handleRenameCommit = () => {
        if (committedRef.current) return;
        committedRef.current = true;
        commitRename(editValue);
    };

    const handleRenameCancel = () => {
        if (committedRef.current) return;
        committedRef.current = true;
        cancelRename();
    };

    const handleRenameKeyDown = (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
            e.preventDefault();
            handleRenameCommit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            handleRenameCancel();
        }
    };

    const handleRenameBlur = () => {
        setTimeout(() => handleRenameCommit(), 100);
    };

    const handleClick = (e) => {
        e.stopPropagation();

        if (isRenaming) return;

        const current = useAceFileTreeStore.getState().selectedIds;
        if (e.ctrlKey || e.metaKey) {
            const next = new Set(current);
            if (isSelected) next.delete(node.id);
            else next.add(node.id);
            setSelectedIds(next);
        } else {
            setSelectedIds(new Set([node.id]));
        }

        if (!isDir) {
            const state = useAceCodeEditorStore.getState();
            const tab = state.tabs.find((t) => t.path === node.id);
            if (tab) {
                state.setActiveTab(tab.id);
            }
        }
    };

    const handleDoubleClick = (e) => {
        e.stopPropagation();
        if (isRenaming) return;

        if (isDir) {
            toggleNode(node.id);
        } else {
            window.dispatchEvent(
                new CustomEvent('bioslurm-acefiletree-open-file', {
                    detail: { path: node.id, name: node.name },
                })
            );
        }
    };

    const handleToggleClick = (e) => {
        e.stopPropagation();
        if (isRenaming) return;
        if (isDir) toggleNode(node.id);
    };

    // ============================================================
    // 颜色逻辑（优先级从高到低）：
    //   - isActiveFile → accent（当前右侧展示的文件）
    //   - isOpened     → opened 色
    //   - isSelected   → 选中背景
    //   - 其它         → 灰色
    // ============================================================
    const rowClass = isRenaming
        ? 'bg-[var(--cm-node-selected-bg)] text-[var(--cm-node-selected-text)]'
        : isActiveFile
            ? 'text-[var(--cm-tab-text-active)] hover:bg-[var(--cm-node-hover-bg)]'
            : isOpened
                ? 'text-[var(--cm-node-opened-text)] hover:bg-[var(--cm-node-hover-bg)]'
                : isSelected
                    ? 'bg-[var(--cm-node-selected-bg)] text-[var(--cm-node-selected-text)]'
                    : 'text-[var(--cm-node-text)] hover:bg-[var(--cm-node-hover-bg)]';

    return (
        <div data-tree-node-id={node.id}>
            <div
                className={`flex items-center gap-1 pr-2 cursor-pointer select-none text-sm transition-colors whitespace-nowrap ${rowClass}`}
                style={{
                    paddingLeft: `${8 + depth * 14}px`,
                    height: 24,
                }}
                onClick={handleClick}
                onDoubleClick={handleDoubleClick}
                onContextMenu={(e) => {
                    if (isRenaming) {
                        e.preventDefault();
                        e.stopPropagation();
                        return;
                    }
                    onContextMenu(e, node);
                }}
                title={isRenaming ? undefined : node.name}
            >
                <span
                    onClick={handleToggleClick}
                    className="flex-shrink-0 flex items-center justify-center"
                    style={{ width: 14, height: 14 }}
                >
                    {isDir ? (
                        isLoading ? (
                            <SpinnerIcon size={12} />
                        ) : (
                            <span
                                style={{
                                    display: 'inline-block',
                                    width: 0,
                                    height: 0,
                                    borderStyle: 'solid',
                                    borderWidth: '4px 0 4px 6px',
                                    borderColor: 'transparent transparent transparent var(--cm-node-arrow)',
                                    transform: isExpanded ? 'rotate(90deg)' : 'rotate(0deg)',
                                    transition: 'transform 0.12s ease, border-color 0.12s ease',
                                }}
                                onMouseEnter={(e) => {
                                    e.currentTarget.style.borderLeftColor = 'var(--cm-node-arrow-hover)';
                                }}
                                onMouseLeave={(e) => {
                                    e.currentTarget.style.borderLeftColor = 'var(--cm-node-arrow)';
                                }}
                            />
                        )
                    ) : null}
                </span>

                <span
                    className="flex-shrink-0 flex items-center justify-center"
                    style={{ width: 16, height: 16 }}
                >
                    <IconComponent style={{ width: 14, height: 14 }} />
                </span>

                {isRenaming ? (
                    <input
                        ref={inputRef}
                        type="text"
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onKeyDown={handleRenameKeyDown}
                        onBlur={handleRenameBlur}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className="flex-1 min-w-[80px] bg-white text-black text-sm
                                   border border-[var(--cm-placeholder-border)] rounded px-1 py-0
                                   focus:outline-none"
                        style={{ lineHeight: '18px', height: '20px' }}
                        spellCheck={false}
                        autoComplete="off"
                    />
                ) : (
                    <span className="whitespace-nowrap">{node.name}</span>
                )}
            </div>

            {isDir && isExpanded && (
                <div>
                    {isCreatingHere && (
                        <NewItemPlaceholder
                            type={creating.type}
                            depth={depth + 1}
                        />
                    )}

                    {node.children && node.children.length > 0 && (
                        node.children.map((child) => (
                            <AceFileTreeNode
                                key={child.id}
                                node={child}
                                depth={depth + 1}
                                onContextMenu={onContextMenu}
                                creating={creating}
                            />
                        ))
                    )}
                </div>
            )}
        </div>
    );
});

export default AceFileTreeNode;