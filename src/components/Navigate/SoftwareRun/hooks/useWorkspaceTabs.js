// src/components/Navigate/SoftwareBase/hooks/useWorkspaceTabs.js
import { useState, useEffect, useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import useSoftwareCommandStore from '../../../../store/softwareCommandStore';
import { findNodeById, findNodePathWithIds } from '../utils/tree';

let tabSeq = 0;
function nextTabId() {
    return `tab_${Date.now()}_${++tabSeq}`;
}

// 修正路径中每一层的 kind（根据当前真实 nodes）
function fixPathKinds(nodes, pathSegments) {
    return pathSegments.map(seg => {
        if (!seg.nodeId) return seg;
        const node = findNodeById(nodes, seg.nodeId);
        if (!node) return seg;
        const isFlow = node.node_type === 'flow' || Array.isArray(node.snapshot?.nodes);
        return { ...seg, kind: isFlow ? 'flow' : 'command' };
    });
}

// 递归签名：id + name + pos + 子节点签名，覆盖任意层级
function signNodes(nds) {
    if (!Array.isArray(nds)) return '[]';
    return JSON.stringify(
        nds.map(n => ({
            id: n.id,
            name: n.snapshot?.name || n.source?.name || '',
            pos: [n.pos_x, n.pos_y],
            // 🔥 快照内容也纳入签名：子节点只改了输入/输出列表等内容时，
            //    父 tab 也要能识别到变化并刷新（否则大小/属性面板/连线信息都是旧的）
            snap: n.snapshot ? JSON.stringify(n.snapshot) : '',
            nodeType: n.node_type || '',
        }))
    );
}

// 🔥 本层有未保存修改时：保留本层的节点集合/位置/连线，
//    只把库里“同 id 节点”的内容（snapshot/source）合并进来。
//    这样既能看到子节点被别处改名后的新名字，又不会丢掉本层没保存的编辑。
function mergeChildSnapshots(localNodes, dbNodes) {
    if (!Array.isArray(localNodes)) return localNodes || [];
    const dbMap = new Map((dbNodes || []).map(n => [n && n.id, n]).filter(([id]) => !!id));
    return localNodes.map(n => {
        const dbNode = dbMap.get(n && n.id);
        if (!dbNode) return n;
        return {
            ...n,
            snapshot: dbNode.snapshot !== undefined ? dbNode.snapshot : n.snapshot,
            source: dbNode.source !== undefined ? dbNode.source : n.source,
            node_type: dbNode.node_type !== undefined ? dbNode.node_type : n.node_type,
            snapshot_hash: dbNode.snapshot_hash !== undefined ? dbNode.snapshot_hash : n.snapshot_hash,
        };
    });
}

/**
 * 编辑器 tab 管理 hook。
 *
 * 入参：
 *   pushHistory             来自 useHistory 的 pushHistory
 *   onHistoryRootRename     (rootFlowId, newName) => void，用于改名同步历史
 *   onToast                 (message, type) => void，用于提示
 *
 * 返回：
 *   {
 *     editorTabs,
 *     activeTabId,
 *     setActiveTabId,
 *     openEditorTab,
 *     closeTab,
 *     handleTabNameChange,
 *     handleTabSaved,
 *     highlightSaveTabId,
 *     triggerHighlightSave,
 *     openCommandFromList,     // 从列表打开命令（含内部节点）
 *     openFlowFromList,        // 从列表打开流程（含内部节点）
 *     openHistoryRecord,       // 从历史打开
 *     openHistorySegment,      // 从历史面包屑点某一层打开
 *   }
 */
export function useWorkspaceTabs({
    pushHistory,
    onHistoryRootRename,
    onHistoryRename,
    onToast,
}) {
    const { t } = useTranslation();
    const [editorTabs, setEditorTabs] = useState([]);
    const [activeTabId, setActiveTabId] = useState(null);
    const [highlightSaveTabId, setHighlightSaveTabId] = useState(null);

    const highlightTimerRef = useRef(null);

    const editorTabsRef = useRef(editorTabs);
    const activeTabIdRef = useRef(activeTabId);
    useEffect(() => { editorTabsRef.current = editorTabs; }, [editorTabs]);
    useEffect(() => { activeTabIdRef.current = activeTabId; }, [activeTabId]);

    // 🔥 兜底：activeTabId 必须指向一个真实存在的 tab，
    //    否则 EditorContent 里所有 tab 都是 display:none，编辑器区域会显示空白。
    useEffect(() => {
        if (editorTabs.length === 0) {
            if (activeTabId !== null) setActiveTabId(null);
            return;
        }
        if (!editorTabs.some(t => t.id === activeTabId)) {
            setActiveTabId(editorTabs[editorTabs.length - 1].id);
        }
    }, [editorTabs, activeTabId]);

    useEffect(() => {
        return () => {
            if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        };
    }, []);

    const showToast = useCallback((message, type = 'error') => {
        onToast?.(message, type);
    }, [onToast]);

    // 本层是否有未保存修改（由编辑器上报）
    const markTabDirty = useCallback((tabId, dirty) => {
        if (!tabId) return;
        setEditorTabs(prev => {
            const cur = prev.find(t => t.id === tabId);
            if (!cur || !!cur.dirty === !!dirty) return prev;
            return prev.map(t => (t.id === tabId ? { ...t, dirty: !!dirty } : t));
        });
    }, []);

    // 编辑器把未保存的草稿回写到 tab，切 tab / 重挂载都不丢
    const updateTabDraft = useCallback((tabId, patch) => {
        if (!tabId || !patch) return;
        setEditorTabs(prev => prev.map(t => (
            t.id === tabId ? { ...t, editData: { ...(t.editData || {}), ...patch } } : t
        )));
    }, []);

    const triggerHighlightSave = useCallback((tabId) => {
        if (!tabId) return;
        if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        setHighlightSaveTabId(tabId);
        highlightTimerRef.current = setTimeout(() => {
            setHighlightSaveTabId(null);
            highlightTimerRef.current = null;
        }, 2500);
    }, []);

    const fetchCommands = useSoftwareCommandStore((s) => s.fetchCommands);

    // ============================================================
    // 打开编辑器 tab（底层）
    // ============================================================
    const openEditorTab = useCallback(({
        kind, rootFlowId, nodeId, title, editData, path, segments,
    }) => {
        // 从列表双击 / 素材库点击打开时，若编辑器处于最小化，先恢复
        try {
            window.dispatchEvent(new CustomEvent('bioslurm-workspace-restore-window'));
        } catch (_) { /* ignore */ }
        const tabKey = (rootFlowId || nodeId)
            ? `${rootFlowId || ''}::${nodeId || ''}`
            : `new::${title || t('workspaceTabs.untitled')}::${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

        const finalSegments = (Array.isArray(segments) && segments.length > 0)
            ? segments
            : (path || [title || t('workspaceTabs.untitled')]).map((name, i, arr) => ({
                name,
                nodeId: i === arr.length - 1 ? nodeId : null,
                kind: i === arr.length - 1 ? kind : 'flow',
            }));

        // 先按 key 找已提交的 tab（editorTabsRef 在 effect 里同步，点击时一定是最新）
        const existingTab = editorTabsRef.current.find(t => t.key === tabKey);
        const tabId = existingTab ? existingTab.id : nextTabId();

        setEditorTabs(prev => {
            const existing = prev.find(t => t.key === tabKey);
            if (existing) {
                const needsUpdate =
                    (path && !existing.path) ||
                    (finalSegments && !existing.segments) ||
                    (!existing.title && title);

                if (needsUpdate) {
                    return prev.map(t =>
                        t.id === existing.id
                            ? {
                                ...t,
                                path: t.path || path,
                                segments: t.segments || finalSegments,
                                title: t.title || title || t.title,
                            }
                            : t
                    );
                }
                return prev;
            }

            const newTab = {
                id: tabId,
                key: tabKey,
                kind,
                rootFlowId,
                nodeId,
                title: title || editData?.name || (kind === 'flow' ? t('workspaceTabs.untitledFlow') : t('workspaceTabs.untitledCommand')),
                editData,
                path: path || null,
                segments: finalSegments,
            };
            return [...prev, newTab];
        });

        // 🔥 立即激活：原来用 setTimeout(0) 读 editorTabsRef，拿到的是提交前的旧数组，
        //    activeTabId 会指向不存在的 id → 编辑器一片空白，必须手点标签才显示。
        setActiveTabId(tabId);

        // 🔥 只是打开不写历史：历史只记录“保存过”的东西（见 handleTabSaved）
    }, []);

    // ============================================================
    // 关闭 tab
    // ============================================================
    const closeTab = useCallback((tabId) => {
        setEditorTabs(prev => {
            const idx = prev.findIndex(t => t.id === tabId);
            if (idx < 0) return prev;

            const next = prev.filter(t => t.id !== tabId);

            setActiveTabId(currActive => {
                if (currActive !== tabId) return currActive;
                if (next.length === 0) return null;
                const fallbackIdx = Math.max(0, idx - 1);
                return next[fallbackIdx]?.id || null;
            });

            return next;
        });
    }, []);

    // 🔥 关闭整个编辑器窗口：关闭所有标签
    const closeAllTabs = useCallback(() => {
        setEditorTabs([]);
        setActiveTabId(null);
    }, []);

    // ============================================================
    // tab 切换校验刷新
    //
    // 🔥 区分两类变化：
    //    - 子节点内容变化（别处改了子节点）→ 可以合并进来
    //    - 本层自己的未保存编辑（名称/分类/节点增删/位置/连线）→ 必须保留
    //    之前是无条件用库里的覆盖 editData，切一次 tab 就丢一次未保存内容。
    // ============================================================
    useEffect(() => {
        if (!activeTabId) return;

        const currentTab = editorTabsRef.current.find(t => t.id === activeTabId);
        if (!currentTab || !currentTab.rootFlowId) return;

        let isCancelled = false;

        const validateAndRefresh = async () => {
            try {
                const res = await window.electronAPI.softwareCommandGet(currentTab.rootFlowId);
                if (isCancelled) return;

                if (!res?.success || !res.record) {
                    showToast(t('workspaceTabs.rootDeleted'));
                    setEditorTabs(prev => prev.filter(t => t.id !== currentTab.id));
                    if (activeTabIdRef.current === currentTab.id) setActiveTabId(null);
                    return;
                }

                const rootRec = res.record;
                const isDirty = !!currentTab.dirty;

                if (currentTab.nodeId) {
                    const targetNode = findNodeById(rootRec.content_json.nodes, currentTab.nodeId);
                    if (!targetNode) {
                        showToast(t('workspaceTabs.parentRemoved'));
                        setEditorTabs(prev => prev.filter(t => t.id !== currentTab.id));
                        if (activeTabIdRef.current === currentTab.id) setActiveTabId(null);
                        return;
                    }

                    const latestChildren = targetNode.snapshot?.nodes || [];
                    const localChildren = currentTab.editData?.nodes || [];
                    const nextChildren = isDirty
                        ? mergeChildSnapshots(localChildren, latestChildren)
                        : JSON.parse(JSON.stringify(latestChildren));

                    if (signNodes(nextChildren) !== signNodes(localChildren)) {
                        setEditorTabs(prev => prev.map(t =>
                            t.id === currentTab.id
                                ? {
                                    ...t,
                                    editData: {
                                        ...t.editData,
                                        nodes: nextChildren,
                                        _sync_structure_only: Date.now(),
                                    },
                                }
                                : t
                        ));
                    }
                    return;
                }

                // 根 tab 且有未保存修改：只合并子节点内容，本层字段全部保留
                if (isDirty) {
                    const localNodes = currentTab.editData?.nodes || [];
                    const merged = mergeChildSnapshots(localNodes, rootRec.content_json?.nodes || []);
                    if (signNodes(merged) !== signNodes(localNodes)) {
                        setEditorTabs(prev => prev.map(t =>
                            t.id === currentTab.id
                                ? {
                                    ...t,
                                    editData: { ...t.editData, nodes: merged, _sync_structure_only: Date.now() },
                                }
                                : t
                        ));
                    }
                    return;
                }

                const newEditData = {
                    ...rootRec.content_json,
                    id: rootRec.id,
                    name: rootRec.name,
                    category: rootRec.category,
                    _sync_v: Date.now(),
                };

                const oldJson = JSON.stringify(currentTab.editData || {});
                const newJson = JSON.stringify(newEditData);

                if (oldJson !== newJson) {
                    setEditorTabs(prev => prev.map(t =>
                        t.id === currentTab.id
                            ? {
                                ...t,
                                editData: newEditData,
                                title: rootRec.name,
                                path: [rootRec.name],
                                segments: [{ name: rootRec.name, nodeId: null, kind: t.kind }],
                            }
                            : t
                    ));
                }
            } catch (e) {
                console.warn('⚠️ 校验 Tab 状态失败:', e.message);
            }
        };

        const timer = setTimeout(validateAndRefresh, 100);
        return () => {
            isCancelled = true;
            clearTimeout(timer);
        };
    }, [activeTabId, showToast]);

    // ============================================================
    // 监听父流程结构变化
    // ============================================================
    useEffect(() => {
        const handleRefreshRoot = async (e) => {
            const rootFlowId = e.detail?.rootFlowId;
            if (!rootFlowId) return;

            let res;
            try {
                res = await window.electronAPI.softwareCommandGet(rootFlowId);
            } catch (err) {
                console.warn('⚠️ [refresh-root] 拉取失败:', err.message);
                return;
            }
            if (!res?.success || !res.record) return;

            const rootRec = res.record;

            setEditorTabs(prev => {
                let anyChanged = false;

                const next = prev.map(t => {
                    if (t.rootFlowId !== rootFlowId) return t;
                    anyChanged = true;

                    // 🔥 有未保存修改的 tab：只合并子节点内容，绝不覆盖本层编辑
                    if (t.dirty) {
                        const dbNodes = t.nodeId
                            ? (findNodeById(rootRec.content_json?.nodes, t.nodeId)?.snapshot?.nodes || [])
                            : (rootRec.content_json?.nodes || []);
                        const localNodes = t.editData?.nodes || [];
                        const merged = mergeChildSnapshots(localNodes, dbNodes);
                        if (signNodes(merged) === signNodes(localNodes)) return t;
                        return {
                            ...t,
                            editData: {
                                ...t.editData,
                                nodes: merged,
                                _sync_structure_only: Date.now(),
                            },
                        };
                    }

                    if (t.nodeId) {
                        const targetNode = findNodeById(rootRec.content_json?.nodes, t.nodeId);
                        if (!targetNode) return t;
                        return {
                            ...t,
                            editData: {
                                ...t.editData,
                                nodes: JSON.parse(JSON.stringify(targetNode.snapshot?.nodes || [])),
                                _sync_structure_only: Date.now(),
                            },
                        };
                    }

                    return {
                        ...t,
                        editData: {
                            ...rootRec.content_json,
                            id: rootRec.id,
                            name: rootRec.name,
                            category: rootRec.category,
                            _sync_v: Date.now(),
                        },
                        title: rootRec.name,
                    };
                });

                return anyChanged ? next : prev;
            });
        };

        window.addEventListener('bioslurm-workspace-refresh-root', handleRefreshRoot);
        return () => window.removeEventListener('bioslurm-workspace-refresh-root', handleRefreshRoot);
    }, []);

    // ============================================================
    // 新建命令 / 新建流程
    // ============================================================
    const createCommand = useCallback(() => {
        openEditorTab({
            kind: 'command',
            rootFlowId: null,
            nodeId: null,
            title: t('workspaceTabs.newCommand'),
            editData: {
                id: '', name: '', category: '', kind: 'command',
                raw_command: '', tags: [], placeholders: [],
                inputList: [], outputList: [], scripts: [],
            },
            path: [t('workspaceTabs.newCommand')],
            segments: [{ name: t('workspaceTabs.newCommand'), nodeId: null, kind: 'command' }],
        });
    }, [openEditorTab]);

    const createFlow = useCallback(() => {
        openEditorTab({
            kind: 'flow',
            rootFlowId: null,
            nodeId: null,
            title: t('workspaceTabs.newFlow'),
            editData: {
                id: '', name: '', category: '', kind: 'flow',
                nodes: [], edges: [], script_header: 'set -euo pipefail',
                placeholders: [], inputList: [], outputList: [],
            },
            path: [t('workspaceTabs.newFlow')],
            segments: [{ name: t('workspaceTabs.newFlow'), nodeId: null, kind: 'flow' }],
        });
    }, [openEditorTab]);

    // ============================================================
    // 列表打开：Flow
    // ============================================================
    const openFlowFromList = useCallback(async (flowId, nodeId = null) => {
        const res = await window.electronAPI.softwareCommandGet(flowId);
        if (!res?.success || !res.record) {
            showToast(t('workspaceTabs.flowDeleted'));
            return;
        }
        const rec = res.record;

        if (nodeId) {
            const aContent = rec.content_json || {};
            let pathSegments = findNodePathWithIds(aContent.nodes, nodeId, [
                { name: rec.name, nodeId: null, kind: 'flow' }
            ]);

            if (!pathSegments) {
                showToast(t('workspaceTabs.nodeRemoved'));
                return;
            }

            pathSegments = fixPathKinds(aContent.nodes, pathSegments);

            const targetNode = findNodeById(aContent.nodes, nodeId);
            if (!targetNode) return;

            openEditorTab({
                kind: targetNode.snapshot?.kind === 'flow' || Array.isArray(targetNode.snapshot?.nodes)
                    ? 'flow' : 'command',
                rootFlowId: flowId,
                nodeId,
                title: targetNode.snapshot?.name || t('workspaceTabs.untitled'),
                editData: { ...targetNode.snapshot, _nodeId: nodeId, _rootFlowId: flowId },
                path: pathSegments.map(s => s.name),
                segments: pathSegments,
            });
            return;
        }

        openEditorTab({
            kind: 'flow',
            rootFlowId: flowId,
            nodeId: null,
            title: rec.name,
            editData: { ...rec.content_json, id: rec.id, name: rec.name, category: rec.category },
            path: [rec.name],
            segments: [{ name: rec.name, nodeId: null, kind: 'flow' }],
        });
    }, [openEditorTab, showToast]);

    // ============================================================
    // 列表打开：Command
    // ============================================================
    const openCommandFromList = useCallback(async (commandId, nodeId = null) => {
        const res = await window.electronAPI.softwareCommandGet(commandId);
        if (!res?.success || !res.record) {
            showToast(t('workspaceTabs.commandDeleted'));
            return;
        }
        const rec = res.record;

        if (nodeId) {
            const aContent = rec.content_json || {};
            let pathSegments = findNodePathWithIds(aContent.nodes, nodeId, [
                { name: rec.name, nodeId: null, kind: 'flow' }
            ]);

            if (!pathSegments) {
                showToast(t('workspaceTabs.nodeRemoved'));
                return;
            }

            pathSegments = fixPathKinds(aContent.nodes, pathSegments);

            const targetNode = findNodeById(aContent.nodes, nodeId);
            if (!targetNode) return;

            openEditorTab({
                kind: 'command',
                rootFlowId: commandId,
                nodeId,
                title: targetNode.snapshot?.name || t('workspaceTabs.untitled'),
                editData: { ...targetNode.snapshot, _nodeId: nodeId, _rootFlowId: commandId },
                path: pathSegments.map(s => s.name),
                segments: pathSegments,
            });
            return;
        }

        openEditorTab({
            kind: 'command',
            rootFlowId: commandId,
            nodeId: null,
            title: rec.name,
            editData: { ...rec.content_json, id: rec.id, name: rec.name, category: rec.category },
            path: [rec.name],
            segments: [{ name: rec.name, nodeId: null, kind: 'command' }],
        });
    }, [openEditorTab, showToast]);

    // ============================================================
    // tooltip 里点某一层：打开/切换到对应 tab
    // ============================================================
    const openTabSegment = useCallback(async (tabId, segIdx) => {
        const tab = editorTabsRef.current.find(t => t.id === tabId);
        if (!tab || !tab.rootFlowId) return;

        const segs = (Array.isArray(tab.segments) && tab.segments.length > 0)
            ? tab.segments
            : (Array.isArray(tab.path) ? tab.path : []).map((name, i, arr) => ({
                name,
                nodeId: i === arr.length - 1 ? tab.nodeId : null,
                kind: i === arr.length - 1 ? tab.kind : 'flow',
            }));

        const seg = segs[segIdx];
        if (!seg) return;

        await openFlowFromList(tab.rootFlowId, seg.nodeId || null);
    }, [openFlowFromList]);

    // ============================================================
    // 监听画布双击打开子节点
    // ============================================================
    useEffect(() => {
        const handleOpenChild = async (e) => {
            const { nodeId, rootFlowId, kind } = e.detail || {};
            if (!nodeId) return;

            if (!rootFlowId) {
                showToast(t('workspaceTabs.saveParentFirst'));
                const activeTab = editorTabsRef.current.find(t => t.id === activeTabIdRef.current);
                if (activeTab?.id) triggerHighlightSave(activeTab.id);
                return;
            }

            const activeTab = editorTabsRef.current.find(t => t.id === activeTabIdRef.current);
            let memoryNode = null;
            if (activeTab?.editData?.nodes) {
                memoryNode = findNodeById(activeTab.editData.nodes, nodeId);
            }

            let dbNode = null;
            let aRecord = null;
            try {
                const res = await window.electronAPI.softwareCommandGet(rootFlowId);
                if (res?.success && res.record) {
                    aRecord = res.record;
                    dbNode = findNodeById(aRecord.content_json.nodes, nodeId);
                }
            } catch (err) {
                console.warn('⚠️ [handleOpenChild] 拉 rootFlow 失败:', err.message);
            }

            if (memoryNode && dbNode) {
                const rootKind = aRecord?.content_json?.kind === 'flow' ? 'flow' : 'command';
                const rootName = aRecord?.name || t('workspaceTabs.untitled');
                let pathSegments = findNodePathWithIds(aRecord.content_json.nodes, nodeId, [
                    { name: rootName, nodeId: null, kind: rootKind },
                ]) || [{ name: rootName, nodeId: null, kind: rootKind }];

                pathSegments = fixPathKinds(aRecord.content_json.nodes, pathSegments);

                openEditorTab({
                    kind,
                    rootFlowId,
                    nodeId,
                    title: memoryNode.snapshot?.name || dbNode.snapshot?.name || t('workspaceTabs.untitled'),
                    editData: { ...memoryNode.snapshot, _nodeId: nodeId, _rootFlowId: rootFlowId },
                    path: pathSegments.map(s => s.name),
                    segments: pathSegments,
                });
                return;
            }

            if (memoryNode && !dbNode) {
                showToast(t('workspaceTabs.canvasMissing'));
                if (activeTab?.id) triggerHighlightSave(activeTab.id);
                return;
            }
            if (!memoryNode && dbNode) {
                const rootKind = aRecord?.content_json?.kind === 'flow' ? 'flow' : 'command';
                const rootName = aRecord?.name || t('workspaceTabs.untitled');
                let pathSegments = findNodePathWithIds(aRecord.content_json.nodes, nodeId, [
                    { name: rootName, nodeId: null, kind: rootKind },
                ]) || [{ name: rootName, nodeId: null, kind: rootKind }];

                pathSegments = fixPathKinds(aRecord.content_json.nodes, pathSegments);

                openEditorTab({
                    kind,
                    rootFlowId,
                    nodeId,
                    title: dbNode.snapshot?.name || t('workspaceTabs.untitled'),
                    editData: { ...dbNode.snapshot, _nodeId: nodeId, _rootFlowId: rootFlowId },
                    path: pathSegments.map(s => s.name),
                    segments: pathSegments,
                });
                return;
            }

            showToast(t('workspaceTabs.nodeRemoved'));
        };

        window.addEventListener('bioslurm-workspace-open-child', handleOpenChild);
        return () => window.removeEventListener('bioslurm-workspace-open-child', handleOpenChild);
    }, [openEditorTab, showToast, triggerHighlightSave]);

    // ============================================================
    // 历史点击打开
    // ============================================================
    const openHistoryRecord = useCallback(async (record) => {
        if (!record || !Array.isArray(record.path) || record.path.length === 0) return;

        if (!record.nodeId) {
            const targetId = (record.rootId || record.rootFlowId);
            if (!targetId) return showToast(t('workspaceTabs.historyNoRoot'));
            const res = await window.electronAPI.softwareCommandGet(targetId);
            if (!res?.success || !res.record) return showToast(t('workspaceTabs.targetDeleted'));
            const rec = res.record;

            openEditorTab({
                kind: record.kind,
                rootFlowId: targetId,
                nodeId: null,
                title: rec.name,
                editData: { ...rec.content_json, id: rec.id, name: rec.name, category: rec.category },
                path: record.path,
                segments: record.segments,
                skipHistory: true,
            });
            return;
        }

        const rootId = (record.rootId || record.rootFlowId);
        if (!rootId) return showToast(t('workspaceTabs.historyNoRoot'));
        const res = await window.electronAPI.softwareCommandGet(rootId);
        if (!res?.success || !res.record) return showToast(t('workspaceTabs.rootFlowDeleted'));
        const aContent = res.record.content_json;
        const targetNode = findNodeById(aContent.nodes, record.nodeId);
        if (!targetNode) return showToast(t('workspaceTabs.nodeRemovedOpen'));

        openEditorTab({
            kind: record.kind,
            rootFlowId: rootId,
            nodeId: record.nodeId,
            title: targetNode.snapshot?.name || record.title || t('workspaceTabs.untitled'),
            editData: { ...targetNode.snapshot, _nodeId: record.nodeId, _rootFlowId: rootId },
            path: record.path,
            segments: record.segments,
            skipHistory: true,
        });
    }, [openEditorTab, showToast]);

    const openHistorySegment = useCallback(async (record, segIdx) => {
        if (!record || !Array.isArray(record.segments)) return;
        const seg = record.segments[segIdx];
        if (!seg) return;

        if (seg.nodeId === null) {
            const targetId = (record.rootId || record.rootFlowId);
            if (!targetId) return showToast(t('workspaceTabs.historyNoRoot'));
            const res = await window.electronAPI.softwareCommandGet(targetId);
            if (!res?.success || !res.record) return showToast(t('workspaceTabs.targetDeleted'));
            const rec = res.record;
            const rootKind = rec.content_json?.kind === 'flow' ? 'flow' : 'command';

            openEditorTab({
                kind: rootKind,
                rootFlowId: targetId,
                nodeId: null,
                title: rec.name,
                editData: { ...rec.content_json, id: rec.id, name: rec.name, category: rec.category },
                path: [rec.name],
                segments: [{ name: rec.name, nodeId: null, kind: rootKind }],
                skipHistory: true,
            });
            return;
        }

        const rootId = (record.rootId || record.rootFlowId);
        if (!rootId) return showToast(t('workspaceTabs.historyNoRoot'));
        const res = await window.electronAPI.softwareCommandGet(rootId);
        if (!res?.success || !res.record) return showToast(t('workspaceTabs.rootFlowDeleted'));
        const aContent = res.record.content_json;
        const targetNode = findNodeById(aContent.nodes, seg.nodeId);
        if (!targetNode) return showToast(t('workspaceTabs.nodeRemovedOpen'));

        const subSegments = record.segments.slice(0, segIdx + 1);
        const subPathNames = subSegments.map(s => s.name);
        const segKind = targetNode.snapshot?.kind === 'flow' || Array.isArray(targetNode.snapshot?.nodes)
            ? 'flow' : 'command';

        openEditorTab({
            kind: segKind,
            rootFlowId: rootId,
            nodeId: seg.nodeId,
            title: targetNode.snapshot?.name || seg.name,
            editData: { ...targetNode.snapshot, _nodeId: seg.nodeId, _rootFlowId: rootId },
            path: subPathNames,
            segments: subSegments,
            skipHistory: true,
        });
    }, [openEditorTab, showToast]);

    // ============================================================
    // 改名广播（只在保存成功时调用）
    //   1. 所有 tab 的 segments/path 里对应那一层（tooltip 跟着变）
    //   2. 历史记录里的同名层级
    //   3. 画布上的节点名字（事件通知 FlowEditor）
    // ============================================================
    const broadcastRename = useCallback((rootId, nodeId, name) => {
        const trimmed = String(name || '').trim();
        if (!trimmed) return;

        const isNode = !!nodeId;

        setEditorTabs(prev => prev.map(t => {
            const segs = Array.isArray(t.segments) ? t.segments : [];
            const paths = Array.isArray(t.path) ? t.path : [];

            let idx = -1;
            if (isNode) {
                idx = segs.findIndex(s => s && s.nodeId === nodeId);
            } else if (t.rootFlowId === rootId || !t.rootFlowId) {
                idx = segs.findIndex(s => s && s.nodeId === null);
            }

            const isTargetTab = isNode
                ? t.nodeId === nodeId
                : (!!(rootId && t.rootFlowId === rootId && !t.nodeId));

            const nextTitle = isTargetTab ? trimmed : t.title;

            let changed = nextTitle !== t.title;
            let nextSegs = segs;
            let nextPaths = paths;

            if (idx >= 0 && segs[idx] && segs[idx].name !== trimmed) {
                nextSegs = segs.map((s, i) => (i === idx ? { ...s, name: trimmed } : s));
                changed = true;
            }
            if (idx >= 0 && paths[idx] !== undefined && paths[idx] !== trimmed) {
                nextPaths = [...paths];
                nextPaths[idx] = trimmed;
                changed = true;
            }

            if (!changed) return t;
            return { ...t, title: nextTitle, segments: nextSegs, path: nextPaths };
        }));

        if (rootId) {
            onHistoryRename?.(rootId, isNode ? nodeId : null, trimmed);
        }

        try {
            window.dispatchEvent(new CustomEvent('bioslurm-workspace-entity-renamed', {
                detail: { rootFlowId: rootId, nodeId: isNode ? nodeId : null, name: trimmed },
            }));
        } catch (_) {}
    }, [onHistoryRename]);

    // 输入过程中只改编辑器自己，不同步到 tab 标题 / tooltip / 历史；
    // 等保存成功由 handleTabSaved 调 broadcastRename 统一同步。
    const handleTabNameChange = useCallback(() => {
        // 故意留空
    }, []);

    // ============================================================
    // 保存成功
    // ============================================================
    const handleTabSaved = useCallback((tab, savedInfo) => {
        if (!savedInfo?.id) return;
        markTabDirty(tab.id, false);
        // 节点保存走的是裸 IPC（不经过 store），这里补一次列表刷新
        try { fetchCommands?.(); } catch (_) {}

        const newName = savedInfo.name || tab.title || t('workspaceTabs.untitled');
        const rootId = tab.rootFlowId || savedInfo.id;
        // 节点保存时 content_json 是“这个节点自己的内容”，
        // root_content_json 才是更新后的整棵父流程内容。
        const rootContent = savedInfo.root_content_json || (!tab.nodeId ? savedInfo.content_json : null);

        // 🔥 保存成功才广播改名（tab 标题 / tooltip / 历史 / 画布节点名）
        broadcastRename(rootId, tab.nodeId || null, newName);

        if (tab.nodeId) {
            setEditorTabs(prev => prev.map(t => {
                if (t.id !== tab.id) return t;

                const nextSegments = Array.isArray(t.segments) && t.segments.length > 0
                    ? t.segments.map((s, i) =>
                        i === t.segments.length - 1 ? { ...s, name: newName } : s
                    )
                    : t.segments;

                const nextPath = Array.isArray(t.path) && t.path.length > 0
                    ? [...t.path.slice(0, -1), newName]
                    : t.path;

                return {
                    ...t,
                    title: newName,
                    path: nextPath,
                    segments: nextSegments,
                    editData: {
                        ...t.editData,
                        ...(savedInfo.content_json || {}),
                        name: savedInfo.name || t.editData?.name || '',
                    },
                };
            }));

            onHistoryRename?.(rootId, tab.nodeId, newName);

            // 🔥 保存即顶到历史最前（同一节点会被去重后更新 at）
            const historySegments = Array.isArray(tab.segments) && tab.segments.length > 0
                ? tab.segments.map((s, i) =>
                    i === tab.segments.length - 1 ? { ...s, name: newName } : s
                )
                : [{ name: newName, nodeId: tab.nodeId, kind: tab.kind }];
            const historyPath = Array.isArray(tab.path) && tab.path.length > 0
                ? [...tab.path.slice(0, -1), newName]
                : [newName];

            pushHistory({
                rootId,
                rootName: historySegments[0]?.name || newName,
                rootKind: historySegments[0]?.kind || 'flow',
                path: historyPath,
                segments: historySegments,
                kind: tab.kind,
                nodeId: tab.nodeId,
                title: newName,
            });
        } else {
            setEditorTabs(prev => prev.map(t => {
                if (t.id !== tab.id) return t;
                return {
                    ...t,
                    rootFlowId: savedInfo.id,
                    title: newName,
                    path: [newName],
                    segments: [{ name: newName, nodeId: null, kind: t.kind }],
                    editData: {
                        ...t.editData,
                        ...(savedInfo.content_json || {}),
                        id: savedInfo.id,
                        name: savedInfo.name || t.editData?.name || '',
                    },
                };
            }));

            onHistoryRename?.(savedInfo.id, null, newName);

            // 🔥 每次保存都写一条（同样的记录会被去重并刷新 at → 自动排到最前）
            pushHistory({
                rootId: savedInfo.id,
                rootName: newName,
                rootKind: tab.kind,
                path: [newName],
                segments: [{ name: newName, nodeId: null, kind: tab.kind }],
                kind: tab.kind,
                nodeId: null,
                title: newName,
            });
        }

        // 🔥 保存后按最新内容对齐同一 root 下的其它 tab：
        //    - 节点已经不存在（画布上删掉并保存了）→ 直接把对应 tab 关掉
        //    - 节点还在 → 名字 / 路径同步成最新的
        if (rootContent && Array.isArray(rootContent.nodes)) {
            setEditorTabs(prev => {
                let changed = false;
                const next = [];

                for (const t of prev) {
                    if (t.rootFlowId !== rootId || !t.nodeId) {
                        next.push(t);
                        continue;
                    }

                    const node = findNodeById(rootContent.nodes, t.nodeId);
                    if (!node) {
                        changed = true;
                        continue;
                    }

                    const segs = findNodePathWithIds(rootContent.nodes, t.nodeId, [
                        {
                            name: rootContent.name || '',
                            nodeId: null,
                            kind: rootContent.kind === 'command' ? 'command' : 'flow',
                        },
                    ]);
                    if (!segs) {
                        next.push(t);
                        continue;
                    }

                    const name = node.snapshot?.name || t.title;
                    const nextPath = segs.map(s => s.name);

                    if (name !== t.title || JSON.stringify(nextPath) !== JSON.stringify(t.path)) {
                        changed = true;
                        next.push({ ...t, title: name, path: nextPath, segments: segs });
                    } else {
                        next.push(t);
                    }
                }

                return changed ? next : prev;
            });
        }

        // 🔥 子节点保存后，同步所有已打开的祖先 tab：
        //    父 flow 的 editData 里保存的是 node.snapshot，如果不更新，
        //    切回父 tab 时画布仍然是旧快照，看不到子节点修改。
        if (tab.nodeId && rootContent && Array.isArray(rootContent.nodes)) {
            const ancestorIds = [];
            const segs = Array.isArray(tab.segments) ? tab.segments : [];
            for (let i = 0; i < segs.length - 1; i += 1) {
                ancestorIds.push(segs[i]?.nodeId || null);
            }
            if (ancestorIds.length === 0) ancestorIds.push(null);

            const ancestorSet = new Set(ancestorIds);
            setEditorTabs(prev => prev.map((t) => {
                if (t.id === tab.id || t.rootFlowId !== rootId) return t;
                const tabNodeId = t.nodeId || null;
                if (!ancestorSet.has(tabNodeId)) return t;

                if (tabNodeId === null) {
                    return {
                        ...t,
                        editData: {
                            ...t.editData,
                            ...rootContent,
                            _sync_structure_only: Date.now(),
                        },
                    };
                }

                const ancestorNode = findNodeById(rootContent.nodes, tabNodeId);
                if (!ancestorNode?.snapshot) return t;
                return {
                    ...t,
                    editData: {
                        ...ancestorNode.snapshot,
                        _nodeId: tabNodeId,
                        _rootFlowId: rootId,
                        _sync_structure_only: Date.now(),
                    },
                };
            }));
        }
    }, [pushHistory, onHistoryRename, markTabDirty, fetchCommands, broadcastRename]);

    // 素材库 / 其它页面请求打开某条记录
    useEffect(() => {
        const handler = (e) => {
            const { id, kind, nodeId } = e.detail || {};
            if (!id) return;
            if (kind === 'flow') openFlowFromList(id, nodeId || null);
            else openCommandFromList(id, nodeId || null);
        };
        window.addEventListener('bioslurm-workspace-open-record', handler);
        return () => window.removeEventListener('bioslurm-workspace-open-record', handler);
    }, [openFlowFromList, openCommandFromList]);

    return {
        editorTabs,
        activeTabId,
        setActiveTabId,
        openEditorTab,
        closeTab,
        closeAllTabs,
        markTabDirty,
        openTabSegment,
        updateTabDraft,
        handleTabNameChange,
        handleTabSaved,
        highlightSaveTabId,
        triggerHighlightSave,
        createCommand,
        createFlow,
        openCommandFromList,
        openFlowFromList,
        openHistoryRecord,
        openHistorySegment,
    };
}

export default useWorkspaceTabs;