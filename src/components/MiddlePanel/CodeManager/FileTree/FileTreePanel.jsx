// src/components/MiddlePanel/CodeManager/FileTree/FileTreePanel.jsx
import { useState, useEffect, useRef, memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import FileTreeToolbar from './FileTreeToolbar';
import FileTreeContextMenu from './FileTreeContextMenu';
import PathBar from './PathBar';
import FileTreeNode from './FileTreeNode';
import useFileTreeStore from '../../../../store/codeManager/fileTreeStore';
import useCodeEditorStore from '../../../../store/codeManager/codeEditorStore';
import useCodeManagerToastStore from '../../../../store/codeManager/codeManagerToastStore';

const MAX_EDITABLE_FILE_SIZE = 2 * 1024 * 1024;

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function FileTreePanel() {
    const { t } = useTranslation();
    const treeData = useFileTreeStore((s) => s.treeData);
    const loading = useFileTreeStore((s) => s.loading);
    const rootPath = useFileTreeStore((s) => s.rootPath);
    const selectedIds = useFileTreeStore((s) => s.selectedIds);
    const setSelectedIds = useFileTreeStore((s) => s.setSelectedIds);
    const refreshDir = useFileTreeStore((s) => s.refreshDir);
    const refreshBranch = useFileTreeStore((s) => s.refreshBranch);
    const refreshAll = useFileTreeStore((s) => s.refreshAll);
    const startRename = useFileTreeStore((s) => s.startRename);
    const initRoot = useFileTreeStore((s) => s.initRoot);
    const startCreate = useFileTreeStore((s) => s.startCreate);
    const creating = useFileTreeStore((s) => s.creating);
    const renamingId = useFileTreeStore((s) => s.renamingId);

    const pendingDelete = useFileTreeStore((s) => s.pendingDelete);
    const requestDelete = useFileTreeStore((s) => s.requestDelete);

    const openFileLoading = useCodeEditorStore((s) => s.openFileLoading);
    const setTabContent = useCodeEditorStore((s) => s.setTabContent);

    const [ctxMenu, setCtxMenu] = useState(null);

    const panelRef = useRef(null);

    // ============================================================
    // 🔥 打开文件事件
    // ============================================================
    useEffect(() => {
        const handler = async (e) => {
            const { path, name } = e.detail || {};
            console.log('📄 [FileTreePanel] 收到 filetree-open-file 事件:', path);
            if (!path) return;

            const toast = useCodeManagerToastStore.getState();
            const editorStore = useCodeEditorStore.getState();

            const tabId = editorStore.openFileLoading(path);

            try {
                const escaped = String(path).replace(/'/g, "'\\''");

                const statRes = await window.electronAPI.sshExec(
                    `stat -c%s '${escaped}' 2>/dev/null || echo "0"`
                );
                const size = parseInt((statRes.stdout || '0').trim(), 10) || 0;

                if (size > MAX_EDITABLE_FILE_SIZE) {
                    toast.pushToast(
                        t('codeFileTree.fileTooLarge', { size: formatSize(size) }),
                        'warning'
                    );
                    editorStore.closeTab(tabId);
                    return;
                }

                const res = await window.electronAPI.sshExec(`cat "${path}"`);
                const exitCode = typeof res.code === 'number' ? res.code : 0;

                if (exitCode === 0) {
                    editorStore.setTabContent(tabId, res.stdout || '');
                } else {
                    const err = (res.stderr || '').trim() || t('codeFileTree.unknownError');
                    console.error('❌ 读取文件失败:', err);
                    toast.pushToast(t('codeFileTree.readFailed', { error: err }), 'error');
                    editorStore.closeTab(tabId);
                }
            } catch (err) {
                console.error('❌ 打开文件失败:', err);
                useCodeManagerToastStore.getState().pushToast(
                    t('codeFileTree.openFailed', { error: err.message }),
                    'error'
                );
                editorStore.closeTab(tabId);
            }
        };
        window.addEventListener('bioslurm-filetree-open-file', handler);
        return () => {
            window.removeEventListener('bioslurm-filetree-open-file', handler);
        };
    }, []);

    // ============================================================
    // 🔥 codemgr-goto：定位到文件树位置
    // ============================================================
    useEffect(() => {
        const handler = (e) => {
            const { filePath, dirPath } = e.detail || {};
            console.log('🌳 [FileTreePanel] 收到 codemgr-goto 事件:', {
                filePath,
                dirPath,
            });

            if (!filePath) {
                console.warn('⚠️ [FileTreePanel] filePath 为空，跳过');
                return;
            }

            console.log('🌳 [FileTreePanel] 调用 revealPath:', filePath);
            useFileTreeStore.getState().revealPath(filePath);
        };

        window.addEventListener('bioslurm-codemgr-goto', handler);
        return () => {
            window.removeEventListener('bioslurm-codemgr-goto', handler);
        };
    }, []);

    // ============================================================
    // F2 重命名 / Delete 删除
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

            if (!panel.contains(active)) {
                return;
            }

            if (creating || renamingId || pendingDelete) {
                return;
            }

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
            const escaped = String(path).replace(/'/g, "'\\''");
            const res = await window.electronAPI.sshExec(
                `test -d '${escaped}' && echo "ok" || echo "no"`
            );
            const ok = res?.stdout?.trim() === 'ok';
            if (!ok) {
                useCodeManagerToastStore.getState().pushToast(t('codeFileTree.pathNotDir', { path }), 'error');
                return;
            }
            await initRoot(path);
        } catch (e) {
            useCodeManagerToastStore.getState().pushToast(t('codeFileTree.switchPathFailed', { error: e.message }), 'error');
        }
    }, [initRoot]);

    const handleNewFile = () => startCreate('file');
    const handleNewFolder = () => startCreate('folder');

    const handleRefresh = useCallback(async () => {
        if (!rootPath) {
            useCodeManagerToastStore.getState().pushToast(t('codeFileTree.noDirLoaded'), 'warning');
            return;
        }
        const ok = await refreshAll();
        if (ok) {
            useCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
        } else {
            useCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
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
            : node.id.split('/').slice(0, -1).join('/') || '/';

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
                useCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
            } else {
                useCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
            }
        } else if (action === 'refreshBranch') {
            const ok = await refreshBranch(node.id);
            if (ok) {
                useCodeManagerToastStore.getState().pushToast(t('codeFileTree.branchRefreshed'), 'success');
            } else {
                useCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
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
            data-codemgr-filetree="true"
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
            <PathBar rootPath={rootPath} onNavigate={handleNavigate} />

            <FileTreeToolbar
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
                            <FileTreeNode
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
                <FileTreeContextMenu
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

export default memo(FileTreePanel);