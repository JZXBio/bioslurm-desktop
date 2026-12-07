// src/components/MiddlePanel/AceCodeManager/FileTree/AceFileTreePanel.jsx
import { useState, useEffect, useRef, memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import AceFileTreeToolbar from './AceFileTreeToolbar';
import AceFileTreeContextMenu from './AceFileTreeContextMenu';
import AcePathBar from './AcePathBar';
import AceFileTreeNode from './AceFileTreeNode';
import useAceFileTreeStore from '../../../../store/aceCodeManager/aceFileTreeStore';
import useAceCodeEditorStore from '../../../../store/aceCodeManager/aceCodeEditorStore';
import useAceCodeManagerToastStore from '../../../../store/aceCodeManager/aceCodeManagerToastStore';
import '../../../../styles/ace-editor.css';

const MAX_EDITABLE_FILE_SIZE = 2 * 1024 * 1024;

function formatSize(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function AceFileTreePanel() {
    const { t } = useTranslation();
    const treeData = useAceFileTreeStore((s) => s.treeData);
    const loading = useAceFileTreeStore((s) => s.loading);
    const rootPath = useAceFileTreeStore((s) => s.rootPath);
    const selectedIds = useAceFileTreeStore((s) => s.selectedIds);
    const setSelectedIds = useAceFileTreeStore((s) => s.setSelectedIds);
    const refreshDir = useAceFileTreeStore((s) => s.refreshDir);
    const refreshBranch = useAceFileTreeStore((s) => s.refreshBranch);
    const refreshAll = useAceFileTreeStore((s) => s.refreshAll);
    const startRename = useAceFileTreeStore((s) => s.startRename);
    const initRoot = useAceFileTreeStore((s) => s.initRoot);
    const startCreate = useAceFileTreeStore((s) => s.startCreate);
    const creating = useAceFileTreeStore((s) => s.creating);
    const renamingId = useAceFileTreeStore((s) => s.renamingId);

    const pendingDelete = useAceFileTreeStore((s) => s.pendingDelete);
    const requestDelete = useAceFileTreeStore((s) => s.requestDelete);

    const openFileLoading = useAceCodeEditorStore((s) => s.openFileLoading);

    const [ctxMenu, setCtxMenu] = useState(null);

    const panelRef = useRef(null);

    useEffect(() => {
        const handler = async (e) => {
            const { path, name } = e.detail || {};
            console.log('📄 [AceFileTreePanel] 收到 acefiletree-open-file 事件:', path);
            if (!path) return;
    
            const toast = useAceCodeManagerToastStore.getState();
            const editorStore = useAceCodeEditorStore.getState();
    
            const tabId = editorStore.openFileLoading(path);
    
            try {
                const escaped = String(path).replace(/'/g, "'\\''");
    
                // ============================================================
                // 🔥 第一步：先 stat 拿文件大小（不读内容）
                //    对齐远程 Monaco 版，避免大文件把 stdout 撑爆
                // ============================================================
                console.log('📄 [AceFileTreePanel] 调用 sshExec stat...');
                const statRes = await window.electronAPI.sshExec(
                    `stat -c%s '${escaped}' 2>/dev/null || echo "0"`
                );
    
                const statExitCode = typeof statRes?.code === 'number' ? statRes.code : 0;
                if (statExitCode !== 0) {
                    const err = (statRes?.stderr || '').trim() || t('codeFileTree.statFailed');
                    console.error('❌ stat 文件失败:', err);
                    toast.pushToast(t('codeFileTree.readFailed', { error: err }), 'error');
                    editorStore.closeTab(tabId);
                    return;
                }
    
                const size = parseInt((statRes?.stdout || '0').trim(), 10) || 0;
                console.log('📄 [AceFileTreePanel] 文件大小 =', size);
    
                // ============================================================
                // 🔥 第二步：超过上限直接拒绝，绝不执行 cat
                // ============================================================
                if (size > MAX_EDITABLE_FILE_SIZE) {
                    toast.pushToast(
                        t('codeFileTree.fileTooLarge', { size: formatSize(size) }),
                        'warning'
                    );
                    editorStore.closeTab(tabId);
                    return;
                }
    
                // ============================================================
                // 🔥 第三步：只有确认大小 OK，才真正读取内容
                // ============================================================
                console.log('📄 [AceFileTreePanel] 调用 sshExec cat...');
                const res = await window.electronAPI.sshExec(`cat '${escaped}'`);
                console.log('📄 [AceFileTreePanel] sshExec 返回:', {
                    code: res?.code,
                    stdoutLen: (res?.stdout || '').length,
                    stderr: res?.stderr,
                });
    
                const exitCode = typeof res.code === 'number' ? res.code : 0;
    
                if (exitCode !== 0) {
                    const err = (res.stderr || '').trim() || t('codeFileTree.unknownError');
                    console.error('❌ 读取文件失败:', err);
                    toast.pushToast(t('codeFileTree.readFailed', { error: err }), 'error');
                    editorStore.closeTab(tabId);
                    return;
                }
    
                const text = res.stdout || '';
    
                // 兜底：stat 与实际读到的长度不一致时再判一次
                const actualSize = new Blob([text]).size;
                if (actualSize > MAX_EDITABLE_FILE_SIZE) {
                    toast.pushToast(
                        t('codeFileTree.fileTooLarge', { size: formatSize(actualSize) }),
                        'warning'
                    );
                    editorStore.closeTab(tabId);
                    return;
                }
    
                console.log('📄 [AceFileTreePanel] 调用 setTabContent, len =', text.length);
                editorStore.setTabContent(tabId, text);
            } catch (err) {
                console.error('❌ [AceFileTreePanel] 打开文件失败:', err);
                useAceCodeManagerToastStore.getState().pushToast(
                    t('codeFileTree.openFailed', { error: err.message }),
                    'error'
                );
                editorStore.closeTab(tabId);
            }
        };
        window.addEventListener('bioslurm-acefiletree-open-file', handler);
        return () => {
            window.removeEventListener('bioslurm-acefiletree-open-file', handler);
        };
    }, []);

    useEffect(() => {
        const handler = (e) => {
            const { filePath, dirPath } = e.detail || {};
            console.log('🌳 [AceFileTreePanel] 收到 acecodemgr-goto 事件:', {
                filePath,
                dirPath,
            });
            if (!filePath) {
                console.warn('⚠️ [AceFileTreePanel] filePath 为空，跳过');
                return;
            }
            useAceFileTreeStore.getState().revealPath(filePath);
        };
        window.addEventListener('bioslurm-acecodemgr-goto', handler);
        return () => {
            window.removeEventListener('bioslurm-acecodemgr-goto', handler);
        };
    }, []);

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
            const escaped = String(path).replace(/'/g, "'\\''");
            const res = await window.electronAPI.sshExec(
                `test -d '${escaped}' && echo "ok" || echo "no"`
            );
            const ok = res?.stdout?.trim() === 'ok';
            if (!ok) {
                useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.pathNotDir', { path }), 'error');
                return;
            }
            await initRoot(path);
        } catch (e) {
            useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.switchPathFailed', { error: e.message }), 'error');
        }
    }, [initRoot]);

    const handleNewFile = () => startCreate('file');
    const handleNewFolder = () => startCreate('folder');

    const handleRefresh = useCallback(async () => {
        if (!rootPath) {
            useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.noDirLoaded'), 'warning');
            return;
        }
        const ok = await refreshAll();
        if (ok) {
            useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
        } else {
            useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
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
                useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshed'), 'success');
            } else {
                useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
            }
        } else if (action === 'refreshBranch') {
            const ok = await refreshBranch(node.id);
            if (ok) {
                useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.branchRefreshed'), 'success');
            } else {
                useAceCodeManagerToastStore.getState().pushToast(t('codeFileTree.refreshFailed'), 'error');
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
            data-acecodemgr-filetree="true"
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
            <AcePathBar rootPath={rootPath} onNavigate={handleNavigate} />

            <AceFileTreeToolbar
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
                            <AceFileTreeNode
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
                <AceFileTreeContextMenu
                    x={ctxMenu.x}
                    y={ctxMenu.y}
                    node={{ data: ctxMenu.node }}
                    onClose={() => setCtxMenu(null)}
                    onAction={(action, wrapped) => handleContextAction(action, wrapped.data)}
                />
            )}
        </div>
    );
}

export default memo(AceFileTreePanel);