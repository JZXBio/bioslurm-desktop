// src/store/codeManager/fileTreeStore.js
import { create } from 'zustand';
import i18n from '../../i18n';
import useCodeManagerToastStore from './codeManagerToastStore';
import useCodeEditorStore from './codeEditorStore';

const toggleLocks = new Set();
// ============================================================
// 工具
// ============================================================
function joinPath(parent, name) {
    if (!parent || parent === '/') return `/${name}`;
    return `${parent}/${name}`;
}

function filterHidden(files, showHidden) {
    if (showHidden) return files;
    return files.filter((f) => !f.name.startsWith('.'));
}

function buildTreeNodes(files, parentPath, showHidden = false) {
    const visible = filterHidden(files, showHidden);
    return visible.map((f) => {
        const fullPath = f.path || joinPath(parentPath, f.name);
        return {
            id: fullPath,
            name: f.name,
            path: fullPath,
            isDirectory: !!f.isDirectory,
            isLink: !!f.isLink,
            size: f.size || 0,
            modifyTime: f.modifyTime || '',
            children: f.isDirectory ? [] : undefined,
            _loaded: !f.isDirectory,
        };
    });
}

function updateNodeById(nodes, id, updater) {
    return nodes.map((n) => {
        if (n.id === id) {
            return typeof updater === 'function' ? updater(n) : { ...n, ...updater };
        }
        if (n.children && n.children.length > 0) {
            return { ...n, children: updateNodeById(n.children, id, updater) };
        }
        return n;
    });
}

function findNodeById(nodes, id) {
    for (const n of nodes) {
        if (n.id === id) return n;
        if (n.children && n.children.length > 0) {
            const found = findNodeById(n.children, id);
            if (found) return found;
        }
    }
    return null;
}

function buildSubtree(node, expandedIds, childrenCache) {
    if (!node.isDirectory) return node;

    const isExpanded = expandedIds.has(node.id);
    if (!isExpanded) {
        return { ...node, children: [] };
    }

    const cached = childrenCache.get(node.id);
    if (!cached) {
        return { ...node, children: [], _loaded: false };
    }

    return {
        ...node,
        _loaded: true,
        children: cached.map((c) => buildSubtree(c, expandedIds, childrenCache)),
    };
}

function makeRootNode(path, children, expandedIds, cache) {
    const name = path === '/' ? '/' : path.split('/').filter(Boolean).pop() || path;
    return {
        id: path,
        name,
        path,
        isDirectory: true,
        _loaded: true,
        children: children.map((c) => buildSubtree(c, expandedIds, cache)),
    };
}

const shellQuote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

// ============================================================
// Store
// ============================================================
const useFileTreeStore = create((set, get) => ({
    rootPath: '',
    treeData: [],
    loading: false,

    selectedIds: new Set(),

    expandedIds: new Set(),
    childrenCache: new Map(),
    loadingIds: new Set(),

    showHiddenFiles: false,

    creating: null,
    renamingId: null,

    pendingDelete: null,

    _addLoadingId: (id) => {
        set((s) => {
            if (s.loadingIds.has(id)) return s;
            const next = new Set(s.loadingIds);
            next.add(id);
            return { loadingIds: next };
        });
    },

    _removeLoadingId: (id) => {
        set((s) => {
            if (!s.loadingIds.has(id)) return s;
            const next = new Set(s.loadingIds);
            next.delete(id);
            return { loadingIds: next };
        });
    },

    // ----------------------------------------------------------
    // 开始创建
    // ----------------------------------------------------------
    startCreate: async (type = 'file') => {
        const state = get();
        const root = state.rootPath;
        if (!root) return;

        set({ renamingId: null, pendingDelete: null });

        const selectedIds = state.selectedIds;
        let parentPath = root;

        if (selectedIds && selectedIds.size > 0) {
            const firstId = Array.from(selectedIds)[0];
            const node = findNodeById(state.treeData, firstId);
            if (node) {
                if (node.isDirectory) {
                    parentPath = node.id;
                } else {
                    parentPath = node.id.split('/').slice(0, -1).join('/') || '/';
                }
            }
        }

        const parentNode = findNodeById(get().treeData, parentPath);
        if (parentNode && parentNode.isDirectory && !parentNode._loaded) {
            await get().loadChildren(parentPath);
        }

        set((s) => {
            const next = new Set(s.expandedIds);
            next.add(parentPath);
            return { expandedIds: next };
        });

        set({
            creating: {
                parentPath,
                type: type === 'folder' ? 'folder' : 'file',
            },
        });
    },

    // ----------------------------------------------------------
    // 提交创建
    // ----------------------------------------------------------
    commitCreate: async (name) => {
        const creating = get().creating;
        if (!creating) return;
        const { parentPath, type } = creating;
        const trimmed = (name || '').trim();

        set({ creating: null });

        if (!trimmed) return;

        if (trimmed.includes('/') || trimmed.includes('\\')) {
            useCodeManagerToastStore.getState().pushToast(i18n.t('fileTreeStore.nameInvalidSlash'), 'warning');
            return;
        }

        const isFolder = type === 'folder';
        const r = await get().createItem(parentPath, trimmed, isFolder);

        const toast = useCodeManagerToastStore.getState();
        if (r.success) {
            toast.pushToast(i18n.t('fileTreeStore.created', { kind: isFolder ? i18n.t('fileTreeStore.folder') : i18n.t('fileTreeStore.file'), name: trimmed }), 'success');
        } else {
            toast.pushToast(r.error || i18n.t('fileTreeStore.createFailed'), 'error');
        }
    },

    cancelCreate: () => {
        set({ creating: null });
    },

    // ----------------------------------------------------------
    // 重命名
    // ----------------------------------------------------------
    startRename: (id) => {
        if (!id) return;
        set({ creating: null, pendingDelete: null, renamingId: id, selectedIds: new Set([id]) });
    },

    cancelRename: () => {
        set({ renamingId: null });
    },

    commitRename: async (newName) => {
        const id = get().renamingId;
        set({ renamingId: null });
        if (!id) return;

        const trimmed = (newName || '').trim();
        const node = findNodeById(get().treeData, id);
        const oldName = node?.name || id.split('/').filter(Boolean).pop() || '';

        if (!trimmed || trimmed === oldName) return;

        if (trimmed.includes('/') || trimmed.includes('\\')) {
            useCodeManagerToastStore.getState().pushToast(i18n.t('fileTreeStore.nameInvalidSlash'), 'warning');
            return;
        }

        const r = await get().renameItem(id, trimmed);
        const toast = useCodeManagerToastStore.getState();
        if (r.success) {
            toast.pushToast(i18n.t('fileTreeStore.renamedTo', { name: trimmed }), 'success');
            set({ selectedIds: new Set([r.path]) });

            try {
                const editorStore = useCodeEditorStore.getState();
                const tabs = editorStore.tabs || [];
                const oldPath = id;
                const newPath = r.path;
                const affected = tabs.filter(
                    (t) => t.path === oldPath || t.path.startsWith(oldPath + '/')
                );
                if (affected.length > 0) {
                    editorStore.closeTabsByPaths([oldPath]);
                }
            } catch (e) {
                console.warn('⚠️ [fileTreeStore] 同步重命名 tab 失败:', e);
            }
        } else {
            toast.pushToast(r.error || i18n.t('fileTreeStore.renameFailed'), 'error');
        }
    },

    // ----------------------------------------------------------
    // 删除
    // ----------------------------------------------------------
    requestDelete: (ids) => {
        const arr = Array.isArray(ids) ? ids : [ids];
        if (arr.length === 0) return;

        const names = [];
        const walk = (nodes) => {
            for (const n of nodes) {
                if (arr.includes(n.id)) names.push(n.name);
                if (n.children && n.children.length > 0) walk(n.children);
            }
        };
        walk(get().treeData);

        set({
            pendingDelete: { ids: arr, names },
            creating: null,
            renamingId: null,
        });
    },

    cancelDelete: () => {
        set({ pendingDelete: null });
    },

    confirmDelete: async () => {
        const pending = get().pendingDelete;
        set({ pendingDelete: null });
        if (!pending || pending.ids.length === 0) return;

        const ids = pending.ids;
        const r = await get().deleteItems(ids);

        const toast = useCodeManagerToastStore.getState();
        if (r && r.success) {
            toast.pushToast(i18n.t('fileTreeStore.deletedCount', { count: ids.length }), 'success');

            try {
                useCodeEditorStore.getState().closeTabsByPaths(ids);
            } catch (e) {
                console.warn('⚠️ [fileTreeStore] 关闭残留 tab 失败:', e);
            }
        } else {
            toast.pushToast(r?.error || i18n.t('fileTreeStore.deleteFailed'), 'error');
        }
    },

    // ----------------------------------------------------------
    // 切换显示隐藏文件夹
    // ----------------------------------------------------------
    setShowHiddenFiles: async (show) => {
        const next = !!show;
        if (get().showHiddenFiles === next) return;

        set({
            showHiddenFiles: next,
            renamingId: null,
            pendingDelete: null,
            childrenCache: new Map(),
        });

        const root = get().rootPath;
        if (!root) return;

        set({ loading: true });

        try {
            const res = await window.electronAPI.sshListFiles(root);
            if (!res || !res.success) {
                set({ loading: false });
                return;
            }
            const rootChildren = buildTreeNodes(res.files || [], root, next);

            const expanded = get().expandedIds;
            const newCache = new Map();
            newCache.set(root, rootChildren);

            set({
                treeData: [makeRootNode(root, rootChildren, expanded, newCache)],
                childrenCache: newCache,
                loading: false,
            });

            const toReload = Array.from(expanded)
                .filter((id) => id !== root)
                .sort((a, b) => a.split('/').length - b.split('/').length);

            for (const dir of toReload) {
                try {
                    const r = await window.electronAPI.sshListFiles(dir);
                    if (!r || !r.success) continue;
                    const childNodes = buildTreeNodes(r.files || [], dir, next);

                    const cache = new Map(get().childrenCache);
                    cache.set(dir, childNodes);

                    set((s) => ({
                        childrenCache: cache,
                        treeData: updateNodeById(s.treeData, dir, {
                            children: childNodes.map((c) => buildSubtree(c, s.expandedIds, cache)),
                            _loaded: true,
                        }),
                    }));
                } catch (e) {
                    console.warn('⚠️ [setShowHiddenFiles] 重新加载失败:', dir, e.message);
                }
            }
        } catch (e) {
            console.error('❌ [fileTreeStore] setShowHiddenFiles 失败:', e);
            set({ loading: false });
        }
    },

    // ----------------------------------------------------------
    // 初始化
    // ----------------------------------------------------------
    initRoot: async (path) => {
        if (!path) return;
        console.log('🌳 [fileTreeStore] initRoot:', path);
        set({ loading: true, creating: null, renamingId: null, pendingDelete: null });

        const showHidden = get().showHiddenFiles;

        try {
            const res = await window.electronAPI.sshListFiles(path);
            if (!res || !res.success) {
                throw new Error(res?.message || i18n.t('fileTreeStore.sshListFailed'));
            }
            const children = buildTreeNodes(res.files || [], path, showHidden);

            const newCache = new Map();
            newCache.set(path, children);

            const expanded = new Set([path]);

            set({
                rootPath: path,
                treeData: [makeRootNode(path, children, expanded, newCache)],
                loading: false,
                selectedIds: new Set(),
                expandedIds: expanded,
                childrenCache: newCache,
                loadingIds: new Set(),
            });
        } catch (e) {
            console.error('❌ [fileTreeStore] initRoot 失败:', e);
            set({ loading: false });
        }
    },

    // ----------------------------------------------------------
    // 上一层
    // ----------------------------------------------------------
    goToParent: async () => {
        const { rootPath, childrenCache, expandedIds, showHiddenFiles } = get();
        if (!rootPath || rootPath === '/') return;

        const parentPath = rootPath.split('/').slice(0, -1).join('/') || '/';

        let cache = childrenCache;
        const newExpanded = new Set(expandedIds);

        if (!cache.has(parentPath)) {
            set({ loading: true });
            try {
                const res = await window.electronAPI.sshListFiles(parentPath);
                if (!res || !res.success) throw new Error(res?.message || i18n.t('fileTreeStore.sshListFailed'));
                cache = new Map(cache);
                cache.set(parentPath, buildTreeNodes(res.files || [], parentPath, showHiddenFiles));
            } catch (e) {
                console.error('❌ [fileTreeStore] goToParent 失败:', e);
                set({ loading: false });
                return;
            }
        }

        newExpanded.add(parentPath);

        const parentChildren = cache.get(parentPath) || [];

        set({
            rootPath: parentPath,
            treeData: [makeRootNode(parentPath, parentChildren, newExpanded, cache)],
            loading: false,
            selectedIds: new Set(),
            expandedIds: newExpanded,
            childrenCache: cache,
            creating: null,
            renamingId: null,
            pendingDelete: null,
        });
    },

    // ----------------------------------------------------------
    // 🔥 懒加载
    //   - 未加载：从远端拉，写入 cache
    //   - 已加载：按当前 expandedIds 重建子树（确保展开状态生效）
    // ----------------------------------------------------------
    loadChildren: async (nodeId) => {
        const node = findNodeById(get().treeData, nodeId);
        if (!node || !node.isDirectory) return;

        const cache = get().childrenCache;
        const showHidden = get().showHiddenFiles;

        // 🔥 已加载：直接按当前 expandedIds 重建子树
        if (node._loaded) {
            if (cache.has(nodeId)) {
                const cached = cache.get(nodeId);
                set((s) => ({
                    treeData: updateNodeById(s.treeData, nodeId, {
                        children: cached.map((c) => buildSubtree(c, s.expandedIds, cache)),
                        _loaded: true,
                    }),
                }));
            }
            return;
        }

        // 🔥 有缓存但节点标记为未加载：直接用缓存重建
        if (cache.has(nodeId)) {
            const cached = cache.get(nodeId);
            set((s) => ({
                treeData: updateNodeById(s.treeData, nodeId, {
                    children: cached.map((c) => buildSubtree(c, s.expandedIds, cache)),
                    _loaded: true,
                }),
            }));
            return;
        }

        // 🔥 全新加载
        get()._addLoadingId(nodeId);

        try {
            const res = await window.electronAPI.sshListFiles(nodeId);
            if (!res || !res.success) {
                get()._removeLoadingId(nodeId);
                return;
            }

            const children = buildTreeNodes(res.files || [], nodeId, showHidden);

            const newCache = new Map(get().childrenCache);
            newCache.set(nodeId, children);

            set((s) => ({
                childrenCache: newCache,
                treeData: updateNodeById(s.treeData, nodeId, {
                    children: children.map((c) => buildSubtree(c, s.expandedIds, newCache)),
                    _loaded: true,
                }),
            }));
        } catch (e) {
            console.error('❌ [fileTreeStore] loadChildren 失败:', e);
        } finally {
            get()._removeLoadingId(nodeId);
        }
    },

    // ----------------------------------------------------------
    // 展开 / 收起
    // ----------------------------------------------------------
    toggleNode: async (nodeId) => {
        if (toggleLocks.has(nodeId)) return;
        toggleLocks.add(nodeId);

        try {
            const node = findNodeById(get().treeData, nodeId);
            if (!node) return;

            const willOpen = !get().expandedIds.has(nodeId);

            set((s) => {
                const next = new Set(s.expandedIds);
                if (willOpen) next.add(nodeId);
                else next.delete(nodeId);
                return { expandedIds: next };
            });

            if (willOpen && node.isDirectory && !node._loaded) {
                await get().loadChildren(nodeId);
            }
        } finally {
            toggleLocks.delete(nodeId);
        }
    },

    // ----------------------------------------------------------
    // 顶部刷新
    // ----------------------------------------------------------
    refreshAll: async () => {
        const root = get().rootPath;
        if (!root) return false;

        const showHidden = get().showHiddenFiles;

        get()._addLoadingId(root);

        try {
            const res = await window.electronAPI.sshListFiles(root);
            if (!res || !res.success) {
                console.warn('⚠️ [fileTreeStore] refreshAll 失败:', res?.message);
                return false;
            }

            const children = buildTreeNodes(res.files || [], root, showHidden);

            const newCache = new Map();
            newCache.set(root, children);

            const newExpanded = new Set([root]);

            set({
                treeData: [makeRootNode(root, children, newExpanded, newCache)],
                childrenCache: newCache,
                expandedIds: newExpanded,
                selectedIds: new Set(),
                loadingIds: new Set(),
                creating: null,
                renamingId: null,
                pendingDelete: null,
            });

            return true;
        } catch (e) {
            console.error('❌ [fileTreeStore] refreshAll 失败:', e);
            return false;
        } finally {
            get()._removeLoadingId(root);
        }
    },

    // ----------------------------------------------------------
    // 右键「刷新此分支」
    // ----------------------------------------------------------
    refreshBranch: async (dirPath) => {
        if (!dirPath) return false;

        const expanded = get().expandedIds;
        const showHidden = get().showHiddenFiles;
        const prefix = dirPath === '/' ? '/' : dirPath + '/';

        const targets = [dirPath];
        for (const id of expanded) {
            if (id !== dirPath && id.startsWith(prefix)) {
                targets.push(id);
            }
        }

        targets.sort((a, b) => a.split('/').length - b.split('/').length);

        for (const id of targets) {
            get()._addLoadingId(id);
        }

        const newCache = new Map(get().childrenCache);
        let allOk = true;

        try {
            for (const dir of targets) {
                try {
                    const res = await window.electronAPI.sshListFiles(dir);
                    if (!res || !res.success) {
                        console.warn(`⚠️ [refreshBranch] 拉取失败: ${dir}`);
                        allOk = false;
                        continue;
                    }
                    newCache.set(dir, buildTreeNodes(res.files || [], dir, showHidden));
                } catch (e) {
                    console.warn(`⚠️ [refreshBranch] 异常: ${dir}`, e.message);
                    allOk = false;
                }
            }

            const root = get().rootPath;
            const rootChildren = newCache.get(root) || [];

            set({
                treeData: [makeRootNode(root, rootChildren, expanded, newCache)],
                childrenCache: newCache,
            });

            return allOk;
        } catch (e) {
            console.error('❌ [fileTreeStore] refreshBranch 失败:', e);
            return false;
        } finally {
            for (const id of targets) {
                get()._removeLoadingId(id);
            }
        }
    },

    // ----------------------------------------------------------
    // 刷新单个目录
    // ----------------------------------------------------------
    refreshDir: async (dirPath, { deep = false } = {}) => {
        get()._addLoadingId(dirPath);

        const showHidden = get().showHiddenFiles;

        try {
            const res = await window.electronAPI.sshListFiles(dirPath);
            if (!res || !res.success) {
                console.warn('⚠️ [fileTreeStore] refreshDir 失败:', res?.message);
                return false;
            }

            const children = buildTreeNodes(res.files || [], dirPath, showHidden);

            const newCache = new Map(get().childrenCache);
            newCache.set(dirPath, children);

            if (deep) {
                const prefix = dirPath === '/' ? '/' : dirPath + '/';
                for (const key of Array.from(newCache.keys())) {
                    if (key !== dirPath && key.startsWith(prefix)) {
                        newCache.delete(key);
                    }
                }
            }

            const expanded = get().expandedIds;

            if (dirPath === get().rootPath) {
                set({
                    treeData: [makeRootNode(dirPath, children, expanded, newCache)],
                    childrenCache: newCache,
                });
            } else {
                set((s) => ({
                    childrenCache: newCache,
                    treeData: updateNodeById(s.treeData, dirPath, {
                        children: children.map((c) => buildSubtree(c, expanded, newCache)),
                        _loaded: true,
                    }),
                }));
            }
            return true;
        } catch (e) {
            console.error('❌ [fileTreeStore] refreshDir 失败:', e);
            return false;
        } finally {
            get()._removeLoadingId(dirPath);
        }
    },

    // ----------------------------------------------------------
    // 展开所有
    // ----------------------------------------------------------
    expandAll: async () => {
        const root = get().rootPath;
        if (!root) return;

        const showHidden = get().showHiddenFiles;

        set({ loading: true });

        try {
            const expanded = new Set(get().expandedIds);
            const cache = new Map(get().childrenCache);

            const queue = [root];
            while (queue.length > 0) {
                const dir = queue.shift();
                expanded.add(dir);

                let children = cache.get(dir);
                if (!children) {
                    const res = await window.electronAPI.sshListFiles(dir);
                    if (!res || !res.success) continue;
                    children = buildTreeNodes(res.files || [], dir, showHidden);
                    cache.set(dir, children);
                }

                for (const c of children) {
                    if (c.isDirectory) queue.push(c.id);
                }
            }

            const rootChildren = cache.get(root) || [];

            set({
                treeData: [makeRootNode(root, rootChildren, expanded, cache)],
                expandedIds: expanded,
                childrenCache: cache,
                loading: false,
            });
        } catch (e) {
            console.error('❌ [fileTreeStore] expandAll 失败:', e);
            set({ loading: false });
        }
    },

    // ----------------------------------------------------------
    // 收起所有
    // ----------------------------------------------------------
    collapseAll: () => {
        const root = get().rootPath;
        if (!root) return;

        const newCache = new Map();
        const rootChildren = get().childrenCache.get(root);
        if (rootChildren) newCache.set(root, rootChildren);

        const newExpanded = new Set([root]);

        const rootChildren2 = newCache.get(root) || [];

        set({
            treeData: [makeRootNode(root, rootChildren2, newExpanded, newCache)],
            expandedIds: newExpanded,
            childrenCache: newCache,
        });
    },

    // ----------------------------------------------------------
    // 选中
    // ----------------------------------------------------------
    setSelectedIds: (ids) => {
        const arr = Array.isArray(ids) ? ids : Array.from(ids || []);
        set({ selectedIds: new Set(arr) });
    },

    // ----------------------------------------------------------
    // 新建（实际创建）
    // ----------------------------------------------------------
    createItem: async (parentPath, name, isFolder) => {
        const fullPath = joinPath(parentPath, name);
        const escaped = shellQuote(fullPath);

        try {
            const checkRes = await window.electronAPI.sshExec(
                `test -e ${escaped} && echo "exists" || echo "not exists"`
            );
            const stdout = (checkRes.stdout || '').trim();
            if (stdout === 'exists') {
                return {
                    success: false,
                    error: i18n.t('fileTreeStore.exists', { name }),
                };
            }
        } catch (e) {
            return { success: false, error: i18n.t('fileTreeStore.checkFailed', { error: e.message }) };
        }

        const cmd = isFolder
            ? `mkdir -p ${escaped}`
            : `touch ${escaped}`;

        try {
            const res = await window.electronAPI.sshExec(cmd);
            const exitCode = typeof res.code === 'number' ? res.code : 0;
            const stderrText = (res.stderr || '').trim();

            if (exitCode !== 0) {
                return {
                    success: false,
                    error: stderrText || i18n.t('fileTreeStore.createFailedExit', { code: exitCode }),
                };
            }

            await get().refreshDir(parentPath);
            return { success: true, path: fullPath };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 重命名
    // ----------------------------------------------------------
    renameItem: async (oldPath, newName) => {
        const parentPath = oldPath.split('/').slice(0, -1).join('/') || '/';
        const newPath = joinPath(parentPath, newName);

        try {
            const checkRes = await window.electronAPI.sshExec(
                `test -e ${shellQuote(newPath)} && echo "exists" || echo "not exists"`
            );
            if ((checkRes.stdout || '').trim() === 'exists') {
                return { success: false, error: i18n.t('fileTreeStore.exists', { name: newName }) };
            }
        } catch (e) {
            return { success: false, error: i18n.t('fileTreeStore.checkFailed', { error: e.message }) };
        }

        try {
            const res = await window.electronAPI.sshExec(
                `mv ${shellQuote(oldPath)} ${shellQuote(newPath)}`
            );
            const exitCode = typeof res.code === 'number' ? res.code : 0;
            const stderrText = (res.stderr || '').trim();

            if (exitCode !== 0) {
                return { success: false, error: stderrText || i18n.t('fileTreeStore.renameFailedExit', { code: exitCode }) };
            }

            await get().refreshDir(parentPath);
            return { success: true, path: newPath };
        } catch (e) {
            return { success: false, error: e.message };
        }
    },

    // ----------------------------------------------------------
    // 删除
    // ----------------------------------------------------------
    deleteItems: async (ids) => {
        for (const id of ids) {
            await window.electronAPI.sshExec(`rm -rf ${shellQuote(id)}`);
        }
        const parents = new Set(
            ids.map((id) => id.split('/').slice(0, -1).join('/') || '/')
        );
        for (const p of parents) {
            await get().refreshDir(p);
        }
        return { success: true };
    },

    // ============================================================
    // 🔥 revealPath：把树根设为「目标路径与当前根的最近共同祖先」，
    //   逐级展开到目标文件/目录，选中它，并滚动到可见。
    // ============================================================
     revealPath: async (targetPath) => {
        if (!targetPath) return;

        const state = get();
        const currentRoot = state.rootPath;

        const commonAncestor = (() => {
            if (!currentRoot) {
                const idx = targetPath.lastIndexOf('/');
                return idx > 0 ? targetPath.substring(0, idx) : '/';
            }
            const a = currentRoot.split('/').filter(Boolean);
            const b = targetPath.split('/').filter(Boolean);
            const common = [];
            const len = Math.min(a.length, b.length);
            for (let i = 0; i < len; i++) {
                if (a[i] === b[i]) common.push(a[i]);
                else break;
            }
            return common.length === 0 ? '/' : '/' + common.join('/');
        })();

        console.log(`🌳 [fileTreeStore] revealPath: 当前根=${currentRoot || '(空)'} 目标=${targetPath} 共同祖先=${commonAncestor}`);

        if (commonAncestor !== currentRoot || !currentRoot) {
            await get()._resetRoot(commonAncestor);
        }

        const parentPath = (() => {
            const idx = targetPath.lastIndexOf('/');
            if (idx > 0) return targetPath.substring(0, idx);
            if (idx === 0) return '/';
            return targetPath;
        })();

        const buildChain = (path) => {
            const parts = path.split('/').filter(Boolean);
            const chain = [];
            let acc = '';
            for (const p of parts) {
                acc += '/' + p;
                chain.push(acc);
            }
            return chain;
        };

        const chain = buildChain(parentPath).filter(
            (p) => p !== commonAncestor
        );

        set((s) => {
            const next = new Set(s.expandedIds);
            next.add(commonAncestor);
            for (const p of chain) next.add(p);
            return { expandedIds: next };
        });

        for (const p of chain) {
            await get().loadChildren(p);
        }

        // 🔥 强制重建 treeData，让 expandedIds 生效
        {
            const s = get();
            const cache = s.childrenCache;
            const expanded = s.expandedIds;
            const root = s.rootPath;
            if (root) {
                const rootChildren = cache.get(root) || [];
                set({
                    treeData: [makeRootNode(root, rootChildren, expanded, cache)],
                });
            }
        }

        set({ selectedIds: new Set([targetPath]) });

        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                // 🔥 限定在 Monaco 文件树面板里查，避免和 ACE 文件树串
                const panel = document.querySelector('[data-codemgr-filetree="true"]');
                const root = panel || document;

                let el = root.querySelector(
                    `[data-tree-node-id="${CSS.escape(targetPath)}"]`
                );
                if (!el && parentPath) {
                    el = root.querySelector(
                        `[data-tree-node-id="${CSS.escape(parentPath)}"]`
                    );
                }
                if (el && typeof el.scrollIntoView === 'function') {
                    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            });
        });

        console.log(`✅ [fileTreeStore] revealPath 完成: ${targetPath}`);
    },

    _resetRoot: async (path) => {
        set({ loading: true, creating: null, renamingId: null, pendingDelete: null });

        const showHidden = get().showHiddenFiles;
        const prevExpanded = get().expandedIds;

        try {
            const res = await window.electronAPI.sshListFiles(path);
            if (!res || !res.success) throw new Error(res?.message || i18n.t('fileTreeStore.sshListFailed'));

            const children = buildTreeNodes(res.files || [], path, showHidden);

            const newCache = new Map();
            newCache.set(path, children);

            const newExpanded = new Set(prevExpanded);
            newExpanded.add(path);

            set({
                rootPath: path,
                treeData: [makeRootNode(path, children, newExpanded, newCache)],
                loading: false,
                expandedIds: newExpanded,
                childrenCache: newCache,
                loadingIds: new Set(),
                selectedIds: new Set(),
            });
        } catch (e) {
            console.error('❌ [fileTreeStore] _resetRoot 失败:', e);
            set({ loading: false });
        }
    },

    reset: () => {
        set({
            rootPath: '',
            treeData: [],
            loading: false,
            selectedIds: new Set(),
            expandedIds: new Set(),
            childrenCache: new Map(),
            loadingIds: new Set(),
            creating: null,
            renamingId: null,
            pendingDelete: null,
        });
    },
}));

export default useFileTreeStore;