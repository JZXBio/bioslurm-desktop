// src/components/Navigate/LocalCodeManager/FileTree/LocalFileTreePanel.jsx
import { useState, useEffect, useRef, memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import LocalFileTreeToolbar from './LocalFileTreeToolbar';
import LocalFileTreeContextMenu from './LocalFileTreeContextMenu';
import LocalPathBar from './LocalPathBar';
import LocalFileTreeNode from './LocalFileTreeNode';
import useLocalFileTreeStore from '../../../../store/localCodeManager/localFileTreeStore';
import useLocalCodeEditorStore from '../../../../store/localCodeManager/localCodeEditorStore';
import useLocalCodeManagerToastStore from '../../../../store/localCodeManager/localCodeManagerToastStore';

const MAX_EDITABLE_FILE_SIZE = 2 * 1024 * 1024;

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function LocalFileTreePanel() {
    const { t } = useTranslation();
    const treeData = useLocalFileTreeStore((s) => s.treeData);
    const loading = useLocalFileTreeStore((s) => s.loading);
    const rootPath = useLocalFileTreeStore((s) => s.rootPath);
    const selectedIds = useLocalFileTreeStore((s) => s.selectedIds);
    const setSelectedIds = useLocalFileTreeStore((s) => s.setSelectedIds);
    const refreshDir = useLocalFileTreeStore((s) => s.refreshDir);
    const refreshBranch = useLocalFileTreeStore((s) => s.refreshBranch);
    const refreshAll = useLocalFileTreeStore((s) => s.refreshAll);
    const startRename = useLocalFileTreeStore((s) => s.startRename);
    const initRoot = useLocalFileTreeStore((s) => s.initRoot);
    const startCreate = useLocalFileTreeStore((s) => s.startCreate);
    const creating = useLocalFileTreeStore((s) => s.creating);
    const renamingId = useLocalFileTreeStore((s) => s.renamingId);

    const pendingDelete = useLocalFileTreeStore((s) => s.pendingDelete);
    const requestDelete = useLocalFileTreeStore((s) => s.requestDelete);

    const openFileLoading = useLocalCodeEditorStore((s) => s.openFileLoading);

    const [ctxMenu, setCtxMenu] = useState(null);

    const panelRef = useRef(null);

    // ============================================================
    // 🔥 打开本地文件
    // ============================================================
    useEffect(() => {
        const handler = async (e) => {
            const { path, name } = e.detail || {};
            console.log('📄 [LocalFileTreePanel] 收到 localfiletree-open-file 事件:', path);
            if (!path) return;

            const toast = useLocalCodeManagerToastStore.getState();
            const editorStore = useLocalCodeEditorStore.getState();

            const tabId = editorStore.openFileLoading(path);

            try {
                const statRes = await window.electronAPI.localFsStat(path);
                if (!statRes || !statRes.success) {
                    toast.pushToast(t('codeFileTree.readFailed', { error: statRes?.error || t('codeFileTree.statFailed') }), 'error');
                    editorStore.closeTab(tabId);
                    return;
                }

                const size = statRes.stat?.size || 0;

                if (size > MAX_EDITABLE_FILE_SIZE) {
                    toast.pushToast(
                        t('codeFileTree.fileTooLarge', { size: formatSize(size) }),
                        'warning'
                    );
                    editorStore.closeTab(tabId);
                    return;
                }

                const res = await window.electronAPI.localFsReadFile(path);

                if (res && res.success) {
                    editorStore.setTabContent(tabId, res.content || '');
                } else {
                    const err = res?.error || t('codeFileTree.unknownError');
                    console.error('❌ 读取文件失败:', err);
                    toast.pushToast(t('codeFileTree.readFailed', { error: err }), 'error');
                    editorStore.closeTab(tabId);
                }
            } catch (err) {
                console.error('❌ 打开文件失败:', err);
                toast.pushToast(t('codeFileTree.openFailed', { error: err.message }), 'error');
                editorStore.closeTab(tabId);
            }
        };
        window.addEventListener('bioslurm-localfiletree-open-file', handler);
        return () => {
            window.removeEventListener('bioslurm-localfiletree-open-file', handler);
        };
    }, []);

    // ============================================================
    // 🔥 codemgr-goto 定位
    // ============================================================
    useEffect(() => {
        const handler = (e) => {
            const { filePath } = e.detail || {};
            if (!filePath) return;
            useLocalFileTreeStore.getState().revealPath(filePath);
        };
        window.addEventListener('bioslurm-localcodemgr-goto', handler);
        return () => {
            window.removeEventListener('bioslurm-localcodemgr-goto', handler);
        };
    }, []);

    // ============================================================
    // F2 / Delete
    // ============================================================
    useEffect(() => {
        const handleKeyDown = (e) => {
            const panel = panelRef.current;
            if (!panel) return;

            const active = document.activeElement;
            if (!active) return;

            if (
                active.tagName === 'INPUT' ||
                active.tagName === 'TEXTAREA' ||
                active.tagName === 'SELECT' ||
                active.isContentEditable
            ) {
                return;
            }

            if (!panel.contains(active)) return;

            if (creating || renamingId || pendingDelete) return;

            const ids = Array.from(selectedIds || []);
            if (ids.length === 0) return;

            if (e.key === 'F2') {
                if (ids.length !== 1) return;
                e.preventDefault();
                e.stopPropagation();
                startRename(ids[0]);
                return;
            }

            if (e.key === 'Delete' || e.key === 'Backspace') {
                e.preventDefault();
                e.stopPropagation();
                requestDelete(ids);
                return;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedIds, creating, renamingId, pendingDelete, startRename, requestDelete]);

    const handleNavigate = useCallback(async (path) => {
        try {
            const res = await window.electronAPI.localFsStat(path);
            if (!res || !res.success || !res.stat.isDirectory) {
                useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.pathNotDir', { path }), 'error');
                return;
            }
            await initRoot(path);
        } catch (e) {
            useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.switchPathFailed', { error: e.message }), 'error');
        }
    }, [initRoot]);

    const handleNewFile = () => startCreate('file');
    const handleNewFolder = () => startCreate('folder');

    const handleRefresh = useCallback(async () => {
        if (!rootPath) {
            useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.noDirLoaded'), 'warning');
            return;
        }
        const ok = await refreshAll();
        if (ok) {
            useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
        } else {
            useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
        }
    }, [rootPath, refreshAll]);

    const handleContextMenu = (e, node) => {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIds([node.id]);
        setCtxMenu({ x: e.clientX, y: e.clientY, node });
    };

    const handleContextAction = async (action, node) => {
        const isDir = node.isDirectory;
        const parent = isDir
            ? node.id
            : (() => {
                const idx = Math.max(node.id.lastIndexOf('/'), node.id.lastIndexOf('\\'));
                return idx > 0 ? node.id.slice(0, idx) : node.id;
            })();

        if (action === 'newFile') {
            setSelectedIds(new Set([node.id]));
            await startCreate('file');
        } else if (action === 'newFolder') {
            setSelectedIds(new Set([node.id]));
            await startCreate('folder');
        } else if (action === 'rename') {
            startRename(node.id);
        } else if (action === 'delete') {
            requestDelete([node.id]);
        } else if (action === 'refresh') {
            const target = isDir ? node.id : parent;
            const ok = await refreshDir(target);
            if (ok) {
                useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
            } else {
                useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
            }
        } else if (action === 'refreshBranch') {
            const ok = await refreshBranch(node.id);
            if (ok) {
                useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.branchRefreshed'), 'success');
            } else {
                useLocalCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
            }
        } else if (action === 'setAsRoot') {
            if (isDir) {
                await initRoot(node.id);
            }
        }
    };

    return (
        <div
            ref={panelRef}
            tabIndex={0}
            data-local-filetree-panel="true"
            data-localcodemgr-filetree="true"
            className="relative flex flex-col h-full bg-[var(--cm-panel-bg)] border-r border-[var(--cm-panel-border)] outline-none transition-colors"
            onMouseDown={(e) => {
                if (panelRef.current && document.activeElement !== panelRef.current) {
                    const t = e.target;
                    if (t && typeof t.closest === 'function') {
                        if (
                            t.closest('input') ||
                            t.closest('textarea') ||
                            t.closest('select') ||
                            t.closest('button')
                        ) {
                            return;
                        }
                    }
                    panelRef.current.focus({ preventScroll: true });
                }
            }}
        >
            <LocalPathBar rootPath={rootPath} onNavigate={handleNavigate} />

            <LocalFileTreeToolbar
                onNewFile={handleNewFile}
                onNewFolder={handleNewFolder}
                onRefresh={handleRefresh}
            />

            <div className="flex-1 min-h-0 overflow-auto py-1 code-filetree-scroll">
                {loading ? (
                    <div className="flex items-center justify-center h-full text-[var(--cm-toolbar-text-dim)] text-xs">
                        {t('codeFileTree.loading')}
                    </div>
                ) : treeData.length === 0 ? (
                    <div className="flex items-center justify-center h-full text-[var(--cm-toolbar-text-dim)] text-xs text-center px-4">
                        {t('codeFileTree.noDirLoaded')}
                        <br />
                        {t('codeFileTree.connectServerHint')}
                    </div>
                ) : (
                    <div className="min-w-max">
                        {treeData.map((node) => (
                            <LocalFileTreeNode
                                key={node.id}
                                node={node}
                                depth={0}
                                onContextMenu={handleContextMenu}
                                creating={creating}
                            />
                        ))}
                    </div>
                )}

                <div style={{ height: 100 }} />
            </div>

            {ctxMenu && (
                <LocalFileTreeContextMenu
                    x={ctxMenu.x}
                    y={ctxMenu.y}
                    node={{ data: ctxMenu.node }}
                    onClose={() => setCtxMenu(null)}
                    onAction={(action, wrapped) => handleContextAction(action, wrapped.data)}
                />
            )}

            <style>{`
                .code-filetree-scroll {
                    scrollbar-width: thin;
                    scrollbar-color: var(--cm-scrollbar-thumb) transparent;
                }
                .code-filetree-scroll::-webkit-scrollbar {
                    width: 8px;
                    height: 8px;
                }
                .code-filetree-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .code-filetree-scroll::-webkit-scrollbar-thumb {
                    background: var(--cm-scrollbar-thumb);
                    border-radius: 4px;
                }
                .code-filetree-scroll::-webkit-scrollbar-thumb:hover {
                    background: var(--cm-scrollbar-thumb-hover);
                }
                .code-filetree-scroll::-webkit-scrollbar-corner {
                    background: transparent;
                }
            `}</style>
        </div>
    );
}

export default memo(LocalFileTreePanel);