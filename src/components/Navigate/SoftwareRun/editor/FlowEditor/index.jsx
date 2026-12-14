// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/index.jsx
// flow node editor
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import NodePalette from './NodePalette';
import FlowCanvas from './FlowCanvas';
import FlowMetaPanel from './FlowMetaPanel';
import useFlowGraph from './hooks/useFlowGraph';
import useSoftwareCommandStore from '../../../../../store/softwareCommandStore';
import useQuickUseStore from '../../../../../store/quickUseStore';
import { useDeleteInEditor } from '../../hooks/useDeleteInEditor';
import { registerSave } from '../saveRegistry';
import { sanitizeFlowGraph } from './utils/sanitizeFlowGraph';
import { ExtractRecordIcon } from '../../../../icons/Navigate';
import { addExtractedHistory } from '../../history';

import ConfirmDialog from '../../shared/ConfirmDialog';

import { phNumber, nextPlaceholderNumber, makeUniquePlaceholderName } from '../CommandEditor/utils/naming';
import { renamePlaceholder } from '../CommandEditor/utils/placeholderIndex';
import { ensureSlotId, makeSlotId } from '../CommandEditor/utils/slots';

function findNodeById(nodes, nodeId) {
    if (!Array.isArray(nodes)) return null;
    for (const n of nodes) {
        if (n.id === nodeId) return n;
        if (n.snapshot?.nodes) {
            const found = findNodeById(n.snapshot.nodes, nodeId);
            if (found) return found;
        }
    }
    return null;
}

// 只保留仍然存在的连线对应的元数据（对应关系 / 行顺序）
// 清理节点上失效的手写覆盖：占位符被删、改名，或不再是“执行前手动选择”
function pruneNodeOverrides(node, flowInputList = [], flowOutputList = []) {
    if (!node || !node.overrides) return node;
    const placeholders = Array.isArray(node.snapshot?.placeholders) ? node.snapshot.placeholders : [];
    const allowed = new Set(
        placeholders
            .filter((p) => String(p?.mode || '') === 'pre_select' || String(p?.mode || '') === 'preSelect')
            .map((p) => p.name)
    );

    const values = node.overrides.placeholders || {};
    const modes = node.overrides.placeholderModes || {};
    const nextValues = {};
    const nextModes = {};
    let changed = false;

    Object.keys(values).forEach((k) => {
        if (allowed.has(k)) nextValues[k] = values[k];
        else changed = true;
    });
    Object.keys(modes).forEach((k) => {
        if (allowed.has(k)) nextModes[k] = modes[k];
        else changed = true;
    });

    const overrides = { ...node.overrides };
    if (Object.keys(nextValues).length > 0) overrides.placeholders = nextValues;
    else delete overrides.placeholders;
    if (Object.keys(nextModes).length > 0) overrides.placeholderModes = nextModes;
    else delete overrides.placeholderModes;

    const keepIndexedItems = (items, length) => (Array.isArray(items) ? items : [])
        .filter((item) => item && Number.isInteger(item.index) && item.index >= 0 && item.index < length);
    const inputItems = keepIndexedItems(node.overrides.inputList, (flowInputList || []).length);
    const outputItems = keepIndexedItems(node.overrides.outputList, (flowOutputList || []).length);
    if (JSON.stringify(inputItems) !== JSON.stringify(node.overrides.inputList || [])) changed = true;
    if (JSON.stringify(outputItems) !== JSON.stringify(node.overrides.outputList || [])) changed = true;
    if (inputItems.length > 0) overrides.inputList = inputItems;
    else delete overrides.inputList;
    if (outputItems.length > 0) overrides.outputList = outputItems;
    else delete overrides.outputList;

    return changed ? { ...node, overrides } : node;
}

async function dropMissingSourceRefs(nodes) {
    const ids = [...new Set((nodes || []).map((node) => node?.source?.id).filter(Boolean))];
    if (ids.length === 0 || !window.electronAPI?.softwareCommandGet) return nodes;
    const results = await Promise.all(ids.map(async (id) => {
        try {
            const res = await window.electronAPI.softwareCommandGet(id);
            return { id, missing: res?.success === true && !res?.record };
        } catch {
            return { id, missing: false };
        }
    }));
    const missing = new Set(results.filter((item) => item.missing).map((item) => item.id));
    if (missing.size === 0) return nodes;
    return (nodes || []).map((node) => {
        if (!missing.has(node?.source?.id)) return node;
        return {
            ...node,
            source: {
                ...node.source,
                id: null,
                sourceId: null,
                rootSourceId: null,
            },
        };
    });
}

function parseCategoryLabel(raw) {
    if (!raw) return '';
    if (typeof raw === 'string') {
        const text = raw.trim();
        if (!text) return '';
        try {
            const parsed = JSON.parse(text);
            // 兼容旧格式：category 列里存的是 {"category":"xxx", ...}
            if (parsed && typeof parsed === 'object' && parsed.category) {
                return String(parsed.category);
            }
        } catch {
            // 不是 JSON，本身就是分类名
        }
        // 🔥 关键：像 "2222" / "123" 这种分类名本身是合法 JSON（会解析成数字），
        //    以前这里直接走到 return ''，导致列表有分类、编辑器分类却显示空。原样返回即可。
        return raw;
    }
    if (typeof raw === 'object' && raw.category) {
        return String(raw.category);
    }
    return '';
}

export default function FlowEditor({
    initialData,
    rootFlowId,
    nodeId,
    inlineMode = false,
    highlightSave = false,
    minimized = false,
    maximized = false,
    tabActive = true,
    onMinimize,
    onToggleMaximize,
    onClose,
    onSaved,
    onNameChange,
    tabId,
    onDirtyChange,
    onDraftChange,
    tabDirty = false,
    runMode = false,
    slurmMode = false,
    resourceOverrides = {},
    onResourceOverrideChange,
    onSaveSnapshot,
    onOpenChild,
}) {
    const { t } = useTranslation();
    // 🔥 局部状态实例
    const flowGraph = useFlowGraph();
    const { nodes, edges, edgeMeta, initGraph, replaceNodes, replaceEdgeMeta, mapNodes, addNode, addInputNode, removeInputNodes, addOutputNode, removeOutputNodes } = flowGraph;    const { saveCommand, deleteCommand } = useSoftwareCommandStore();
    const quickItems = useQuickUseStore(s => s.items);

    const [formData, setFormData] = useState({
        id: initialData?.id || '',
        name: initialData?.name || '',
        category: parseCategoryLabel(initialData?.category),
        note: String(initialData?.note || ''),
    });
    const layoutRef = useRef(null);
    const [panelWidths, setPanelWidths] = useState({ left: 240, right: 260 });

    const startPanelResize = (side) => (e) => {
        e.preventDefault();
        e.stopPropagation();
        const startX = e.clientX;
        const startWidth = panelWidths[side];
        const total = layoutRef.current?.clientWidth || 1200;
        const other = side === 'left' ? panelWidths.right : panelWidths.left;
        const onMove = (ev) => {
            const delta = side === 'left' ? ev.clientX - startX : startX - ev.clientX;
            const max = Math.max(180, total - other - 360);
            const next = Math.max(180, Math.min(max, startWidth + delta));
            setPanelWidths((prev) => ({ ...prev, [side]: next }));
        };
        const onUp = () => {
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    // Flow 层的元数据（和原子命令的三项一致）
    const [placeholders, setPlaceholders] = useState(() => (Array.isArray(initialData?.placeholders) ? initialData.placeholders : []));
    const [flowInputList, setFlowInputList] = useState(() => (Array.isArray(initialData?.inputList) ? initialData.inputList : []));
    const [flowOutputList, setFlowOutputList] = useState(() => (Array.isArray(initialData?.outputList) ? initialData.outputList : []));
    const [cleanupOutputs, setCleanupOutputs] = useState(() => (Array.isArray(initialData?.cleanupOutputs) ? initialData.cleanupOutputs : []));

    const [saving, setSaving] = useState(false);
    const [checkOpen, setCheckOpen] = useState(false);
    const [checkIssues, setCheckIssues] = useState([]);
    const [canvasIssues, setCanvasIssues] = useState([]);
    const [pendingDelete, setPendingDelete] = useState(null); // { name, isInside } | null
    const [formError, setFormError] = useState('');
    const [noteOpen, setNoteOpen] = useState(false);
    const noteRef = useRef(null);

    useEffect(() => {
        if (!noteOpen) return undefined;
        const onDown = (e) => {
            if (noteRef.current && noteRef.current.contains(e.target)) return;
            setNoteOpen(false);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [noteOpen]);


    // ---- 本层是否有未保存修改 ----
    //   只算本层：名称、分类、节点集合（增删/移动）、连线集合。
    //   子节点内部的改名/改内容不算（那属于子节点自己的 tab）。
    const dirtySignature = useMemo(() => JSON.stringify({
        name: formData.name || '',
        category: formData.category || '',
        note: formData.note || '',
        nodes: (nodes || []).map(n => [n.id, Math.round(n.pos_x || 0), Math.round(n.pos_y || 0), (n.node_type === 'extractor' || n.snapshot?.kind === 'branch') ? JSON.stringify(n.snapshot?.extractor || null) : null]),
        edges: (edges || []).map(e => [e.from_node_id, e.to_node_id]),
        edge_meta: edgeMeta || {},
        placeholders: JSON.stringify(placeholders || []),
        inputList: JSON.stringify(flowInputList || []),
        outputList: JSON.stringify(flowOutputList || []),
    }), [formData.name, formData.category, formData.note, nodes, edges, edgeMeta, placeholders, flowInputList, flowOutputList]);

    const latestSignatureRef = useRef(dirtySignature);
    latestSignatureRef.current = dirtySignature;
    const cleanSignatureRef = useRef(dirtySignature);
    const isDirtyRef = useRef(false);

    const [dirtyReady, setDirtyReady] = useState(false);
    const [isDirty, setIsDirty] = useState(false);

    // 等 initGraph 之类的异步初始化稳定后再建立“干净”基线
    useEffect(() => {
        const id = setTimeout(() => {
            cleanSignatureRef.current = latestSignatureRef.current;
            isDirtyRef.current = false;
            setIsDirty(false);
            setDirtyReady(true);
        }, 0);
        return () => clearTimeout(id);
    }, []);

    useEffect(() => {
        if (!dirtyReady) return;
        const nextDirty = dirtySignature !== cleanSignatureRef.current;
        isDirtyRef.current = nextDirty;
        setIsDirty(nextDirty);
    }, [dirtySignature, dirtyReady]);

    // 只在真的脏了之后才上报，避免重挂载时把父级的 dirty 标记清掉
    const reportedDirtyRef = useRef(false);
    useEffect(() => {
        if (!dirtyReady) return;
        if (isDirty) {
            reportedDirtyRef.current = true;
            onDirtyChange?.(true);
        } else if (reportedDirtyRef.current) {
            reportedDirtyRef.current = false;
            onDirtyChange?.(false);
        }
    }, [isDirty, onDirtyChange, dirtyReady]);

    // ---- 全局占位符 / 输入输出列表 的编辑操作 ----
    const addFlowPlaceholder = useCallback(() => {
        setPlaceholders((prev) => {
            // 占位符数字全局唯一：p_ / s_ / a_ 共用编号，删除后优先补最小空号
            const n = nextPlaceholderNumber(prev);

            return [
                ...prev,
                {
                    id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    name: `p_${n}`,
                    value: '',
                    display: '_____',
                    color: { h: (n * 47) % 360, s: 95, l: 45 },
                    mode: 'free',
                    choices: [],
                },
            ];
        });
    }, []);

    const patchFlowPlaceholder = useCallback((id, patch) => {
        setPlaceholders((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    }, []);

    const removeFlowPlaceholder = useCallback((id) => {
        setPlaceholders((prev) => prev.filter((p) => p.id !== id));
    }, []);

    const updateFlowPlaceholderMode = useCallback((id, mode) => {
        const nextMode = (mode === 'FREE') ? 'free' : mode;
        const target = (placeholders || []).find((p) => p.id === id);
        const oldName = target && target.name ? String(target.name) : '';
        const num = phNumber(oldName);
        const newName = oldName
            ? makeUniquePlaceholderName(placeholders, nextMode, num, id)
            : oldName;
        const nextChoices = nextMode === 'free'
            ? []
            : [];

        patchFlowPlaceholder(id, { mode: nextMode, choices: nextChoices, name: newName || undefined });

        // 名字变了：走索引，只重写真正引用旧名字的位置（含节点快照）
        if (oldName && newName && oldName !== newName) {
            const res = renamePlaceholder(
                {
                    nodes,
                    placeholders,
                    inputList: flowInputList,
                    outputList: flowOutputList,
                },
                oldName,
                newName
            );
            if (res.changedOwners.length > 0) {
                const c = res.content;
                if (c.placeholders !== placeholders) setPlaceholders(c.placeholders);
                if (c.inputList !== flowInputList) setFlowInputList(c.inputList);
                if (c.outputList !== flowOutputList) setFlowOutputList(c.outputList);
                if (c.nodes !== nodes) replaceNodes(c.nodes);
            }
        }
    }, [placeholders, patchFlowPlaceholder, replaceNodes, nodes, flowInputList, flowOutputList]);
    const updateFlowPlaceholderChoices = useCallback((id, choices) => patchFlowPlaceholder(id, { choices }), [patchFlowPlaceholder]);
    const updateFlowPlaceholderDisplay = useCallback((id, display) => patchFlowPlaceholder(id, { display }), [patchFlowPlaceholder]);
    const setFlowPlaceholderColor = useCallback((id, color) => patchFlowPlaceholder(id, { color }), [patchFlowPlaceholder]);
    const commitFlowPlaceholderColor = useCallback((id, color) => patchFlowPlaceholder(id, { color }), [patchFlowPlaceholder]);

    const viewportCenterRef = useRef(null);
    const centerForNewNode = useCallback((order = 0) => {
        const c = viewportCenterRef.current?.();
        const cx = c?.x ?? 400;
        const cy = c?.y ?? 300;
        // 组件宽高 64，放在中心略偏左上；多个同时新增时轻微错开
        return {
            x: Math.round(cx - 32 + (order % 3) * 26),
            y: Math.round(cy - 32 + Math.floor(order / 3) * 26),
        };
    }, []);

    const flowListAdd = useCallback((listKey, item) => {
        const isOutput = listKey === 'outputList';
        const current = isOutput ? flowOutputList : flowInputList;
        const wasEmpty = (current || []).length === 0;
        const setter = isOutput ? setFlowOutputList : setFlowInputList;
        setter((prev) => ([...prev, ensureSlotId({
            ...item,
            shape: item?.shape || 'path',
        }, isOutput ? 'out' : 'in')]));

        // 左侧加号：只往列表里加；只有列表原本为空、画布上也还没有对应元素时，
        // 加第一条的同时才在画布上放一个输入/输出元素。
        if (wasEmpty) {
            const hasNode = (nodes || []).some((n) => n.node_type === (isOutput ? 'output' : 'input'));
            if (!hasNode) {
                const p = centerForNewNode(0);
                if (isOutput) addOutputNode(p.x, p.y);
                else addInputNode(p.x, p.y);
            }
        }
    }, [flowInputList, flowOutputList, nodes, addInputNode, addOutputNode, centerForNewNode]);

    // 右侧“画布组件 ＋”：始终往画布放一个新元素；
    // 如果对应列表是空的，再顺便补一条列表条目（默认 literal）。
    const addCanvasComponent = useCallback((listKey) => {
        const isOutput = listKey === 'outputList';
        const p = centerForNewNode((nodes || []).length);
        if (isOutput) addOutputNode(p.x, p.y);
        else addInputNode(p.x, p.y);

        const current = isOutput ? flowOutputList : flowInputList;
        if ((current || []).length === 0) {
            const setter = isOutput ? setFlowOutputList : setFlowInputList;
            setter((prev) => ([...prev, { type: 'literal', value: '', shape: 'path', slotId: makeSlotId(isOutput ? 'out' : 'in') }]));
        }
    }, [nodes, flowInputList, flowOutputList, addInputNode, addOutputNode, centerForNewNode]);

    const addBlankNodeAt = useCallback(async (kind, x, y) => {
        const isFlow = kind === 'flow';
        const isFileExtractor = kind === 'file_extractor';
        const isExtractor = kind === 'extractor' || isFileExtractor;
        const isBranch = ['route_split', 'route_merge', 'branch_split', 'branch_merge'].includes(kind);
        const branchMode = kind.includes('merge') ? 'merger' : 'generator';
        const branchLabel = {
            route_split: t('flowEditor.routeSplit'),
            route_merge: t('flowEditor.routeMerge'),
            branch_split: t('flowEditor.branchSplit'),
            branch_merge: t('flowEditor.branchMerge'),
        }[kind];
        const numberedBranchLabel = (() => {
            if (!isBranch) return branchLabel;
            const used = new Set((nodes || [])
                .filter((node) => String(node?.snapshot?.branchKind || '') === kind)
                .map((node) => {
                    const match = String(node?.snapshot?.name || '').match(/(\d+)\s*$/);
                    return match ? Number(match[1]) : 0;
                }));
            let index = 1;
            while (used.has(index)) index += 1;
            return `${branchLabel} ${index}`;
        })();
        const content_json = isBranch
            ? {
                kind: 'branch',
                name: numberedBranchLabel,
                branchKind: kind,
                branchMode,
                rules: [],
            }
            : isExtractor
            ? {
                kind: 'extractor',
                name: isFileExtractor ? t('flowEditor.fileExtractor', { defaultValue: '文件提取器' }) : t('flowEditor.extractor'),
                inputList: [{ type: 'literal', value: '', name: t('flowEditor.input'), shape: 'scalar', slotId: makeSlotId('in') }],
                outputList: isFileExtractor
                    ? Array.from({ length: 4 }).map((_, i) => ({ name: `file_${i + 1}`, value: '', type: 'literal', shape: 'path', slotId: makeSlotId('out') }))
                    : [],
                extractor: isFileExtractor ? { mode: 'file', pattern: '*', limit: 2 } : undefined,
            }
            : (isFlow
                ? { kind: 'flow', nodes: [], edges: [], placeholders: [], inputList: [], outputList: [], script_header: 'set -euo pipefail' }
                : { kind: 'command', raw_command: '', tags: [], placeholders: [], inputList: [], outputList: [], scripts: [] });
        await addNode({
            id: null,
            name: isBranch
                ? numberedBranchLabel
                : (isExtractor
                    ? (isFileExtractor ? t('flowEditor.fileExtractor', { defaultValue: '文件提取器' }) : t('flowEditor.extractor'))
                    : (isFlow ? t('flowEditor.blankFlow') : t('flowEditor.blankCommand'))),
            category: '',
            content_json,
        }, x, y);
    }, [addNode]);

    const flowListRemove = useCallback((listKey, index) => {
        const setter = listKey === 'outputList' ? setFlowOutputList : setFlowInputList;
        setter((prev) => prev.filter((_, i) => i !== index));
    }, []);

    const flowListUpdate = useCallback((listKey, index, item) => {
        const setter = listKey === 'outputList' ? setFlowOutputList : setFlowInputList;
        setter((prev) => prev.map((x, i) => (i === index
            ? { ...item, shape: item?.shape || 'path', slotId: item?.slotId || x.slotId || makeSlotId(listKey === 'outputList' ? 'out' : 'in') }
            : x)));
    }, []);

    // 输入列表 ↔ 输入元素：只在“列表从非空变成空”时移除元素与相关连线。
    // 列表本来就是空的时候，右侧加号仍然可以往画布上放新元素。
    const prevInputLenRef = useRef((flowInputList || []).length);
    useEffect(() => {
        const prev = prevInputLenRef.current;
        const cur = (flowInputList || []).length;
        prevInputLenRef.current = cur;
        if (prev > 0 && cur === 0) {
            const inputNodes = (nodes || []).filter((n) => n.node_type === 'input');
            if (inputNodes.length > 0) removeInputNodes();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [flowInputList.length, nodes.length]);

    // 输出列表 ↔ 输出元素（同上）
    const prevOutputLenRef = useRef((flowOutputList || []).length);
    useEffect(() => {
        const prev = prevOutputLenRef.current;
        const cur = (flowOutputList || []).length;
        prevOutputLenRef.current = cur;
        if (prev > 0 && cur === 0) {
            const outputNodes = (nodes || []).filter((n) => n.node_type === 'output');
            if (outputNodes.length > 0) removeOutputNodes();
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [flowOutputList.length, nodes.length]);

    const markClean = useCallback(() => {
        cleanSignatureRef.current = latestSignatureRef.current;
        isDirtyRef.current = false;
        setIsDirty(false);
    }, []);

    // 🔥 外部同步（切 tab 刷新、别的 tab 改了子节点）后把当前状态当作“干净”基线。
    //    只有本 tab 确实还有未保存编辑（tabDirty）时才保留脏标记，
    //    否则“删了个孙子”这种外部变化会把父 tab 误标成未保存。
    const parentDirtyRef = useRef(!!tabDirty);
    parentDirtyRef.current = !!tabDirty;

    const resetBaselineSoon = () => {
        if (parentDirtyRef.current) return;
        setTimeout(() => {
            cleanSignatureRef.current = latestSignatureRef.current;
            isDirtyRef.current = false;
            setIsDirty(false);
        }, 0);
    };

    // 草稿回写到 tab（防抖）：切 tab 回来画布还在，双击未保存节点也能在内存里找到
    const draftCbRef = useRef(onDraftChange);
    draftCbRef.current = onDraftChange;
    const draftTimerRef = useRef(null);
    useEffect(() => {
        if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        draftTimerRef.current = setTimeout(() => {
            draftCbRef.current?.({
                name: formData.name,
                category: formData.category,
                note: formData.note || '',
                nodes,
                edges,
                edge_meta: edgeMeta || {},
                placeholders,
                inputList: flowInputList,
                outputList: flowOutputList,
            });
        }, 150);
        return () => {
            if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        };
    }, [formData.name, formData.category, nodes, edges, edgeMeta, placeholders, flowInputList, flowOutputList]);

    // 名字实时上报
    const lastReportedNameRef = useRef(formData.name || '');
    useEffect(() => {
        const cur = formData.name || '';
        if (cur === lastReportedNameRef.current) return;
        lastReportedNameRef.current = cur;
        onNameChange?.(cur);
    }, [formData.name, onNameChange]);

    // 保存高亮动画
    const [showHighlight, setShowHighlight] = useState(false);
    const highlightTimerRef = useRef(null);
    useEffect(() => {
        if (highlightSave) {
            setShowHighlight(true);
            if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
            highlightTimerRef.current = setTimeout(() => {
                setShowHighlight(false);
                highlightTimerRef.current = null;
            }, 2500);
        } else {
            setShowHighlight(false);
        }
        return () => {
            if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
        };
    }, [highlightSave]);

    useEffect(() => {
        if (!formError) return;
        const t = setTimeout(() => setFormError(''), 3000);
        return () => clearTimeout(t);
    }, [formError]);

    const nameMeasureRef = useRef(null);
    const [nameInputWidth, setNameInputWidth] = useState(200);

    useEffect(() => {
        if (nameMeasureRef.current) {
            const textWidth = nameMeasureRef.current.getBoundingClientRect().width;
            setNameInputWidth(Math.min(1000, Math.max(200, textWidth + 40)));
        }
    }, [formData.name]);

    // 防止初始化时多次清空画布
    const initializedDataIdRef = useRef(null);
    const initializedStructureRef = useRef(null);   // 🔥 结构刷新用的戳
    const suppressSyncUntilRef = useRef(0);          // 删除后短暂忽略外部结构同步，避免被旧数据重新加回
    const markLocalStructureChange = useCallback(() => {
        isDirtyRef.current = true;
        suppressSyncUntilRef.current = Date.now() + 2000;
    }, []);

    useEffect(() => {
        const dataId = initialData?.id || initialData?._nodeId || 'new';
        const syncVersion = initialData?._sync_v;
        const structureVersion = initialData?._sync_structure_only;

        // Tab 校验/外部刷新可能在用户刚删完节点时到达；有未保存本地修改时
        // 不能被库里的旧数据 re-init 覆盖，否则表现就是“第一次删不掉，再删一次才行”。
        const hasLocalChanges =
            isDirtyRef.current ||
            latestSignatureRef.current !== cleanSignatureRef.current;

        // 1. 全量刷新（切换 Tab 拉取了全新数据）
        if (syncVersion && initializedDataIdRef.current !== syncVersion) {
            initializedDataIdRef.current = syncVersion;
            if (Date.now() < suppressSyncUntilRef.current) return;
            if (hasLocalChanges) return;
            const initNodes = initialData?.nodes || initialData?.content_json?.nodes || [];
            const initEdges = initialData?.edges || initialData?.content_json?.edges || [];
            const initMeta = initialData?.edge_meta || initialData?.content_json?.edge_meta || {};
            resetBaselineSoon();
            initGraph(initNodes, initEdges, initMeta);
            setFormData(prev => ({
                id: initialData?.id || '',
                name: initialData?.name || '',
                category: parseCategoryLabel(initialData?.category),
                note: prev.note !== undefined ? prev.note : String(initialData?.note || ''),
            }));
            return;
        }

        // 2. 仅结构刷新（别的页面把当前节点的子节点改名/删了），只更新画布，不重置表单
        if (structureVersion && initializedStructureRef.current !== structureVersion) {
            initializedStructureRef.current = structureVersion;
            if (Date.now() < suppressSyncUntilRef.current) return;
            if (hasLocalChanges) {
                // 父 Flow 有本地未保存修改时不能整图重载，但子节点保存后的
                // snapshot（尤其是输入/输出列表）必须合并进来，否则属性面板一直是旧的。
                const incoming = new Map((initialData?.nodes || []).map((n) => [n.id, n]));
                mapNodes((n) => {
                    const db = incoming.get(n.id);
                    if (!db) return n;
                    const nextSnapshot = db.snapshot !== undefined ? db.snapshot : n.snapshot;
                    const nextSource = db.source !== undefined ? db.source : n.source;
                    if (JSON.stringify(nextSnapshot) === JSON.stringify(n.snapshot)
                        && JSON.stringify(nextSource) === JSON.stringify(n.source)) {
                        return n;
                    }
                    return {
                        ...n,
                        snapshot: nextSnapshot,
                        source: nextSource,
                        node_type: db.node_type !== undefined ? db.node_type : n.node_type,
                        snapshot_hash: db.snapshot_hash !== undefined ? db.snapshot_hash : n.snapshot_hash,
                    };
                });
                return;
            }
            const initNodes = initialData?.nodes || [];
            const initEdges = initialData?.edges || [];
            const initMeta = initialData?.edge_meta || initialData?.content_json?.edge_meta || {};
            resetBaselineSoon();
            initGraph(initNodes, initEdges, initMeta);
            return;
        }

        // 3. 初次挂载
        if (initializedDataIdRef.current === dataId) return;
        initializedDataIdRef.current = dataId;

        const initNodes = initialData?.nodes || initialData?.content_json?.nodes || [];
        const initEdges = initialData?.edges || initialData?.content_json?.edges || [];
        const initMeta = initialData?.edge_meta || initialData?.content_json?.edge_meta || {};
        initGraph(initNodes, initEdges, initMeta);

        setFormData(prev => ({
            id: initialData?.id || '',
            name: initialData?.name || '',
            category: parseCategoryLabel(initialData?.category),
            note: prev.note !== undefined ? prev.note : String(initialData?.note || ''),
        }));
    }, [initialData, initGraph, mapNodes]);

    // 别处改名 → 画布上的节点名同步（tooltip/历史由 useWorkspaceTabs 统一处理）
    useEffect(() => {
        const handler = (e) => {
            const d = e.detail || {};
            if (!d.nodeId || !d.name) return;
            if (!rootFlowId || d.rootFlowId !== rootFlowId) return;
            flowGraph.renameNode(d.nodeId, d.name);
        };
        window.addEventListener('bioslurm-workspace-entity-renamed', handler);
        return () => window.removeEventListener('bioslurm-workspace-entity-renamed', handler);
    }, [rootFlowId, flowGraph.renameNode]);

    // 提取当前流程为一条独立记录（不改当前记录）
    // 素材库 · 快速使用
    const quickRootId = nodeId ? rootFlowId : (formData.id || rootFlowId || '');
    const quickNodeId = nodeId || null;
    const quickKey = quickRootId ? `${quickRootId}::${quickNodeId || 'root'}` : '';
    const quickKind = nodeId && initialData?.kind === 'command' ? 'command' : 'flow';
    const inQuickUse = !!quickKey && (quickItems || []).some((it) => it.key === quickKey);
    const handleAddToQuickUse = useCallback(() => {
        if (!quickRootId) return;
        useQuickUseStore.getState().toggle({
            key: quickKey,
            rootId: quickRootId,
            nodeId: quickNodeId,
            name: formData.name || t('flowEditor.untitled'),
            kind: quickKind,
            category: formData.category || '',
            addedAt: Date.now(),
        });
    }, [formData.name, formData.category, quickKey, quickNodeId, quickKind, quickRootId]);

    const handleExtractRecord = useCallback(async () => {
        try {
            const sourceNodes = await dropMissingSourceRefs(nodes);
            const clean = sanitizeFlowGraph({ nodes: sourceNodes, edges, edgeMeta, flowInputList, flowOutputList });
            const snapshot = {
                kind: 'flow',
                name: formData.name || t('flowEditor.untitled'),
                category: formData.category || '',
                nodes: (clean.nodes || []).map((node) => pruneNodeOverrides(node, flowInputList, flowOutputList)),
                edges,
                edge_meta: clean.edgeMeta,
                script_header: initialData?.script_header || 'set -euo pipefail',
                placeholders,
                inputList: flowInputList,
                outputList: flowOutputList,
            };
            const res = await saveCommand({
                id: undefined,
                // 提取出来的是一条复制记录，名字带上“(复制)”
                name: `${snapshot.name || t('flowEditor.untitled')}${t('flowEditor.copiedName')}`,
                category: snapshot.category,
                command_type: 'software',
                content_json: snapshot,
                data_source: 'copy',
            });
            if (res?.success) {
                useSoftwareCommandStore.getState().fetchCommands?.();
                addExtractedHistory({
                    id: res.id || res.record?.id,
                    name: res.name || `${snapshot.name || t('flowEditor.untitled')}${t('flowEditor.copiedName')}`,
                    kind: 'flow',
                });
                setFormError(t('flowEditor.extractedOk'));
            } else {
                setFormError(t('flowEditor.extractFailed', { error: res?.error || t('softwareCondaPython.unknown') }));
            }
        } catch (e) {
            setFormError(t('flowEditor.extractError', { error: e.message }));
        }
    }, [formData, nodes, edges, edgeMeta, initialData, saveCommand]);

    const runFlowCheck = () => {
        const issues = [];
        const isBranchNode = (node) => node?.node_type === 'branch' || node?.snapshot?.kind === 'branch';
        const branchKindOf = (node) => node?.snapshot?.branchKind || (node?.snapshot?.branchMode === 'merger' ? 'branch_merge' : 'branch_split');
        const hasExtractorConfig = (snapshot) => {
            const extractor = snapshot?.extractor;
            if (!extractor || typeof extractor !== 'object') return false;
            return (extractor.branches || []).some((branch) => (branch?.extractions || []).some((extraction) => (
                (extraction?.judgments || []).length > 0
                || (extraction?.filePatterns || []).length > 0
                || String(extraction?.filePattern || '').trim()
            )));
        };
        const routeSplitOptionCount = (node) => {
            let count = 0;
            for (const branch of node?.snapshot?.extractor?.branches || []) {
                const extractions = Array.isArray(branch?.extractions) ? branch.extractions : [];
                for (const extraction of extractions) count += (extraction?.judgments || []).length;
            }
            return count;
        };
        const scan = (content, parents = []) => {
            const nodeList = Array.isArray(content?.nodes) ? content.nodes : [];
            const graphEdges = Array.isArray(content?.edges) ? content.edges : [];
            const graphMeta = content?.edge_meta && typeof content.edge_meta === 'object' ? content.edge_meta : {};
            const nodeIds = new Set(nodeList.map((node) => node.id));
            const displayName = (name) => [...parents, name].filter(Boolean).join(' / ');
            const edgeMetaFor = (fromId, toId) => {
                const direct = graphMeta?.[`${fromId}|${toId}`];
                if (direct) return direct;
                for (const [key, value] of Object.entries(graphMeta || {})) {
                    const parts = String(key).split('|');
                    let from = parts[0] || '';
                    let to = parts[1] || '';
                    try { from = decodeURIComponent(from); } catch { /* ignore */ }
                    try { to = decodeURIComponent(to); } catch { /* ignore */ }
                    if (from === fromId && to === toId) return value;
                }
                return null;
            };
            if (nodeList.length === 0 && parents.length === 0) issues.push(t('flowEditor.checkFlowEmpty'));
            for (const edge of graphEdges) {
                if (!nodeIds.has(edge.from_node_id) || !nodeIds.has(edge.to_node_id)) {
                    issues.push(t('flowEditor.checkDanglingEdge'));
                    break;
                }
            }
            const mergeOptionValues = new Set();
            for (const node of nodeList) {
                if (!isBranchNode(node) || branchKindOf(node) !== 'route_split') continue;
                const count = routeSplitOptionCount(node);
                for (let ruleNo = 1; ruleNo <= count; ruleNo += 1) mergeOptionValues.add(`${node.id}:${ruleNo}`);
            }
            for (const node of nodeList) {
                const snapshot = node.snapshot || {};
                const name = displayName(node?.snapshot?.name || node?.source?.name || node?.name || node?.id || '');
                const incoming = graphEdges.filter((edge) => edge.to_node_id === node.id);
                const outgoing = graphEdges.filter((edge) => edge.from_node_id === node.id);
                if (node.node_type === 'command') {
                    if (!String(snapshot.raw_command || '').trim()) issues.push(t('flowEditor.checkEmptyCommand', { name }));
                    const incomingSlots = new Set();
                    for (const edge of incoming) {
                        const meta = edgeMetaFor(edge.from_node_id, edge.to_node_id);
                        for (const mapping of meta?.mapping || []) {
                            if (mapping?.toSlotId) incomingSlots.add(mapping.toSlotId);
                        }
                        if (edge.to_slot && Number.isInteger(edge.to_slot.index)) {
                            const slot = (snapshot.inputList || [])[edge.to_slot.index];
                            if (slot?.slotId) incomingSlots.add(slot.slotId);
                        }
                    }
                    for (const input of snapshot.inputList || []) {
                        const text = String(input?.value?.text || '');
                        if (!text.includes('[')) continue;
                        if (!incomingSlots.has(input.slotId)) {
                            issues.push(t('flowEditor.checkInputUnconnected', { name, input: input.name || text }));
                        }
                    }
                }
                if (node.node_type === 'input' && outgoing.length === 0) issues.push(t('flowEditor.checkInputNoOutput', { name }));
                if (node.node_type === 'output' && incoming.length === 0) issues.push(t('flowEditor.checkOutputUnconnected', { name }));
                if (node.node_type === 'extractor' && !hasExtractorConfig(snapshot)) issues.push(t('flowEditor.checkExtractorUnconfigured', { name }));
                if (node.node_type === 'branch' && snapshot.kind === 'branch' && snapshot.branchKind === 'route_split' && !hasExtractorConfig(snapshot)) {
                    issues.push(t('flowEditor.checkBranchUnconfigured', { name }));
                }
                if (isBranchNode(node) && branchKindOf(node) === 'route_split') {
                    const count = routeSplitOptionCount(node);
                    for (const edge of outgoing) {
                        const meta = edgeMetaFor(edge.from_node_id, edge.to_node_id);
                        const branchNo = Number(meta?.branchNo) || (edge.from_slot?.index != null ? Number(edge.from_slot.index) + 1 : 0);
                        if (!branchNo || branchNo > count) issues.push(t('flowEditor.checkSplitEdgeInvalid', { name }));
                    }
                }
                if (isBranchNode(node) && branchKindOf(node) === 'route_merge') {
                    const hasKeys = (snapshot.inputList || []).length > 0;
                    for (const edge of incoming) {
                        const meta = edgeMetaFor(edge.from_node_id, edge.to_node_id);
                        const branchKey = String(meta?.branchKey || '');
                        if (branchKey) {
                            const [splitNodeId, branchNo] = branchKey.split(':');
                            const splitNode = nodeList.find((item) => item.id === splitNodeId);
                            const splitValid = isBranchNode(splitNode) && branchKindOf(splitNode) === 'route_split'
                                && Number(branchNo) > 0;
                            if (!splitValid) issues.push(t('flowEditor.checkMergeEdgeInvalid', { name }));
                        }
                        if (hasKeys) {
                            const mapped = new Set((meta?.mapping || []).map((item) => item?.toSlotId).filter(Boolean));
                            if ((snapshot.inputList || []).some((slot) => slot?.slotId && !mapped.has(slot.slotId))) {
                                issues.push(t('flowEditor.checkMergeIncomplete', { name }));
                            }
                        }
                    }
                }
                if (node.node_type === 'flow' && node.snapshot && Array.isArray(node.snapshot.nodes)) {
                    scan(node.snapshot, [...parents, node?.snapshot?.name || node?.name || node?.id || '']);
                }
            }
        };
        const rootFlowName = String(formData?.name || initialData?.name || '').trim();
        scan({ nodes, edges, edge_meta: edgeMeta }, rootFlowName ? [rootFlowName] : []);
        for (const issue of canvasIssues) {
            const issueName = rootFlowName ? `${rootFlowName} / ${issue.name}` : issue.name;
            issues.push(t('flowEditor.checkMergeEdgeInvalid', { name: issueName }));
        }
        setCheckIssues([...new Set(issues)]);
        setCheckOpen(true);
    };
    const handleSave = async () => {
        if (!formData.name.trim()) return;
        setSaving(true);

        try {
            const sourceNodes = await dropMissingSourceRefs(nodes);
            const clean = sanitizeFlowGraph({ nodes: sourceNodes, edges, edgeMeta, flowInputList, flowOutputList });
            const applySavedGraph = () => {
                replaceNodes(clean.nodes || []);
                replaceEdgeMeta(clean.edgeMeta || {});
                setTimeout(markClean, 0);
            };
            const newNodeData = {
                kind: 'flow',
                name: formData.name,
                category: formData.category,
                note: formData.note || '',
                nodes: (clean.nodes || []).map((node) => pruneNodeOverrides(node, flowInputList, flowOutputList)),
                edges,
                edge_meta: clean.edgeMeta,
                script_header: initialData?.script_header || 'set -euo pipefail',
                placeholders,
                inputList: flowInputList,
                outputList: flowOutputList,
                cleanupOutputs: (cleanupOutputs || []).filter((item) => {
                    const node = (nodes || []).find((entry) => entry.id === item.nodeId);
                    if (!node) return false;
                    return (node.snapshot?.outputList || []).some((output) => String(output?.slotId || output?.name || '') === String(item.slotId || ''));
                }),
            };

            if (runMode) {
                await onSaveSnapshot?.(newNodeData);
                applySavedGraph();
                setFormError(t('flowEditor.savedToJob'));
                return;
            }

            // 情况 1：新建
            if (!rootFlowId) {
                const res = await saveCommand({
                    id: undefined,
                    name: formData.name,
                    category: formData.category,
                    command_type: 'software',
                    content_json: newNodeData,
                });

                if (!res.success) {
                    setFormError(t('flowEditor.saveFailed', { error: res.error || t('softwareCondaPython.unknown') }));
                    return;
                }

                const newId = res.id || '';
                if (newId && !formData.id) {
                    setFormData(prev => ({ ...prev, id: newId }));
                }

                applySavedGraph();
                setFormError(t('flowEditor.saved'));
                onSaved?.({ id: newId, name: formData.name, content_json: newNodeData });
                return;
            }

            // 情况 2：编辑根 flow
            if (rootFlowId && !nodeId) {
                const resA = await window.electronAPI.softwareCommandGet(rootFlowId);
                if (!resA?.success || !resA.record) {
                    setFormError(t('flowEditor.rootDeleted'));
                    return;
                }
                const aRecord = resA.record;
                const aContent = aRecord.content_json || {};

                // 🔥 以“库里这份内容”为权威：内部节点编辑器保存时是直接写回根流程内容的，
                //    本地画布里的 snapshot 很可能是旧的。这里如果再用来源记录 / 本地旧快照覆盖，
                //    刚保存的子节点编辑就会立刻丢失。
                const dbNodeMap = new Map((aContent.nodes || []).map(n => [n.id, n]));
                const syncedNodes = (nodes || []).map((node) => {
                    const dbNode = dbNodeMap.get(node.id);
                    if (!dbNode) return node;   // 本地新增、库里还没有 → 保留本地
                    // 解析器配置是本层本地编辑，库里没有；不能被旧快照覆盖。
                    if (node.node_type === 'extractor' || node.snapshot?.kind === 'extractor' || node.snapshot?.kind === 'branch') {
                        return node;
                    }
                    return {
                        ...node,
                        snapshot: dbNode.snapshot ?? node.snapshot,
                        source: dbNode.source ?? node.source,
                        snapshot_hash: dbNode.snapshot_hash ?? node.snapshot_hash,
                        node_type: dbNode.node_type ?? node.node_type,
                    };
                });

                const updated = {
                    ...aContent,
                    ...newNodeData,
                    nodes: syncedNodes,
                };

                const res = await saveCommand({
                    id: rootFlowId,
                    name: formData.name,
                    category: formData.category,
                    command_type: 'software',
                    content_json: updated,
                });

                if (!res.success) {
                    setFormError(t('flowEditor.saveFailed', { error: res.error || t('softwareCondaPython.unknown') }));
                    return;
                }

                applySavedGraph();
                setFormError(t('flowEditor.saved'));
                onSaved?.({ id: rootFlowId, name: formData.name, content_json: updated });
                return;
            }

            // 情况 3：编辑嵌套节点
            const resA = await window.electronAPI.softwareCommandGet(rootFlowId);
            if (!resA?.success || !resA.record) {
                setFormError(t('flowEditor.parentDeleted'));
                return;
            }
            const aRecord = resA.record;
            const aContent = aRecord.content_json || {};
            const targetNode = findNodeById(aContent.nodes, nodeId);

            if (!targetNode) {
                setFormError(t('flowEditor.nodeRemoved'));
                return;
            }

            // 🔥 子节点快照同样以库里的为准（它可能刚被自己的编辑器更新过）
            const dbChildMap = new Map((targetNode.snapshot?.nodes || []).map(n => [n.id, n]));
            const mergedChildNodes = (newNodeData.nodes || []).map((n) => {
                const db = dbChildMap.get(n.id);
                if (!db) return n;
                if (n.node_type === 'extractor' || n.snapshot?.kind === 'extractor' || n.snapshot?.kind === 'branch') return n;
                return {
                    ...n,
                    snapshot: db.snapshot ?? n.snapshot,
                    source: db.source ?? n.source,
                    snapshot_hash: db.snapshot_hash ?? n.snapshot_hash,
                    node_type: db.node_type ?? n.node_type,
                };
            });

            targetNode.snapshot = {
                ...targetNode.snapshot,
                ...newNodeData,
                nodes: mergedChildNodes,
            };

            // 🔥 同步 node_type，避免 snapshot.kind 与 node_type 分叉
            targetNode.node_type = newNodeData.kind;

            const res = await window.electronAPI.softwareCommandSave({
                id: rootFlowId,
                name: aRecord.name,
                category: aRecord.category,
                command_type: 'software',
                content_json: aContent,
            });

            if (!res?.success) {
                setFormError(t('flowEditor.saveFailed', { error: res?.error || t('softwareCondaPython.unknown') }));
                return;
            }

            applySavedGraph();
            setFormError(t('flowEditor.saved'));
            // content_json 是当前节点自己的内容；root_content_json 是整棵父流程，
            // 供父 tab 同步画布快照。
            onSaved?.({
                id: rootFlowId,
                name: formData.name,
                content_json: newNodeData,
                root_content_json: aContent,
            });
        } catch (e) {
            console.error(e);
            setFormError(t('flowEditor.saveError', { error: e.message }));
        } finally {
            setSaving(false);
        }
    };

    // 注册“保存”句柄，供关闭窗口时“保存全部”调用
    const saveRef = useRef(null);
    saveRef.current = handleSave;
    useEffect(() => {
        if (!tabId) return undefined;
        return registerSave(tabId, () => saveRef.current?.());
    }, [tabId]);

    // ============================================================
    // 删除（左下角按钮）
    // ============================================================
    const { doDelete: doDeleteInEditor } = useDeleteInEditor({
        rootFlowId,
        nodeId,
        formData,
        deleteCommand,
        onClose,
        setError: setFormError,
    });

    const handleDeleteClick = useCallback(() => {
        const canDelete = (rootFlowId && nodeId) || formData.id;
        if (!canDelete) return;
        setPendingDelete({
            name: formData.name || t('flowEditor.untitled'),
            isInside: !!(rootFlowId && nodeId),
        });
    }, [rootFlowId, nodeId, formData.id, formData.name]);

    const handleConfirmDelete = useCallback(async () => {
        setPendingDelete(null);
        await doDeleteInEditor();
    }, [doDeleteInEditor]);

    const outerStyle = inlineMode
        ? { position: 'absolute', inset: 0 }
        : maximized
            ? { position: 'absolute', inset: 0, zIndex: 50 }
            : {
                position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
                zIndex: 50, width: '1300px', maxWidth: 'calc(100vw - 40px)',
            };

    const outerClass = inlineMode
        ? 'w-full h-full flex flex-col'
        : 'bg-black/40 flex items-center justify-center';

    const innerStyle = inlineMode
        ? { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }
        : (maximized ? { height: '100%' } : { height: '90vh', maxHeight: '95%' });

    const innerWidthClass = inlineMode
        ? 'w-full h-full'
        : (maximized ? 'w-full h-full' : 'w-full rounded-sm');

    if (minimized && !inlineMode) {
        return null;
    }

    const saveButtonStyle = showHighlight
        ? {
            boxShadow: '0 0 0 2px #ef4444, 0 0 16px rgba(239, 68, 68, 0.7)',
            borderColor: '#ef4444',
        }
        : {
            boxShadow: 'none',
            borderColor: 'transparent',
        };

    return (
        <>
            <div className={outerClass} style={outerStyle}>
                <div
                    className={`bg-[#ececec] shadow-2xl flex flex-col border border-[#c8c8c8] ${innerWidthClass}`}
                    style={innerStyle}
                >
                    <div data-editor-header="1" className="h-8 px-3 border-b border-[#c8c8c8] flex justify-between items-center bg-[#e6e6e6] flex-shrink-0 gap-4">
                        <div className="flex items-center gap-2 flex-1 min-w-0">
                            <span
                                ref={nameMeasureRef}
                                className="invisible absolute px-2 py-0.5 text-sm font-semibold whitespace-pre pointer-events-none"
                                style={{ fontFamily: 'inherit' }}
                            >
                                {formData.name || t('flowEditor.newFlowRequired')}
                            </span>
                            <div className="flex-shrink-0 flex items-center relative">
                                <input
                                    type="text"
                                    placeholder={t('flowEditor.newFlowRequired')}
                                    value={formData.name}
                                    onChange={(e) => {
                                        const val = e.target.value || '';
                                        if (val.length > 100) return;
                                        setFormData(prev => ({ ...prev, name: val }));
                                        onNameChange?.(val);
                                    }}
                                    style={{ width: `${nameInputWidth}px` }}
                                    className={`bg-transparent rounded px-2 py-0.5 text-sm font-semibold text-[#1a1a1a] focus:outline-none transition-colors
                                        ${formData.name.trim() === ''
                                            ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200'
                                            : 'border border-transparent hover:border-[#c8c8c8] focus:border-[#4a90d9] focus:bg-white'}`}
                                />
                            </div>
                            <div className="flex-shrink-0 flex items-center w-[120px] ml-2">
                                <input
                                    type="text"
                                    placeholder={t('flowEditor.addCategory')}
                                    value={formData.category}
                                    onChange={(e) => setFormData(prev => ({ ...prev, category: e.target.value }))}
                                    className="w-full bg-transparent hover:bg-white/50 focus:bg-white border border-transparent hover:border-[#c8c8c8] focus:border-[#4a90d9] rounded px-2 py-0.5 text-xs text-[#666] focus:outline-none transition-colors"
                                />
                            </div>
                            <div ref={noteRef} className="relative flex-shrink-0 ml-2">
                                <button
                                    type="button"
                                    onClick={() => setNoteOpen((prev) => !prev)}
                                    title={formData.note || t('flowEditor.addNote', { defaultValue: '备注信息...' })}
                                    className={`w-[200px] truncate text-left bg-transparent hover:bg-white/50 border border-transparent hover:border-[#c8c8c8] rounded px-2 py-0.5 text-xs focus:outline-none ${formData.note ? 'text-[#666]' : 'text-[#aaa]'}`}
                                >
                                    {formData.note || t('flowEditor.addNote', { defaultValue: '备注信息' })}
                                </button>
                                {noteOpen && (
                                    <div className="absolute left-0 top-full mt-1 z-[70] w-[200px] bg-white border border-[#c8c8c8] rounded shadow-xl p-2">
                                        <textarea
                                            autoFocus
                                            rows={4}
                                            maxLength={1000}
                                            value={formData.note}
                                            onChange={(e) => setFormData(prev => ({ ...prev, note: e.target.value.slice(0, 1000) }))}
                                            placeholder={t('flowEditor.notePlaceholder', { defaultValue: '输入备注，最多 1000 字' })}
                                            className="w-full resize-none rounded border border-[#d0d0d0] px-1.5 py-1 text-[11px] text-[#333] focus:outline-none focus:border-[#4a90d9]"
                                        />
                                        <div className="mt-1 flex items-center justify-between text-[10px] text-[#999]">
                                            <button
                                                type="button"
                                                onMouseDown={(e) => e.preventDefault()}
                                                onClick={() => setFormData(prev => ({ ...prev, note: '' }))}
                                                className="hover:text-[#4a90d9]"
                                            >清空</button>
                                            <span>{String(formData.note || '').length}/1000</span>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="flex items-center gap-1 flex-shrink-0">
                            {!inlineMode && onMinimize && (
                                <button onClick={onMinimize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555555]">
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                                </button>
                            )}
                            {!inlineMode && onToggleMaximize && (
                                <button onClick={onToggleMaximize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555555]">
                                    {maximized ? (
                                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                                    ) : (
                                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                                    )}
                                </button>
                            )}
                            <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#555555]">✕</button>
                        </div>
                    </div>

                    <div ref={layoutRef} className="flex-1 flex overflow-hidden">
                        {!runMode && (
                            <>
                        <NodePalette currentFlowId={rootFlowId} width={panelWidths.left} />
                        <div
                            onMouseDown={startPanelResize('left')}
                            className="w-[5px] flex-shrink-0 cursor-col-resize bg-transparent hover:bg-[#4a90d9]/30 transition-colors relative z-10"
                            title={t('flowEditor.dragLeftWidth')}
                        />
                            </>
                        )}
                        {/* 🔥 传入实例 */}
                        <FlowCanvas
                            rootFlowId={rootFlowId}
                            flowGraph={flowGraph}
                            registerViewportCenter={viewportCenterRef}
                            flowInputList={flowInputList}
                            flowOutputList={flowOutputList}
                            cleanupOutputs={cleanupOutputs}
                            onCleanupChange={(nodeId, slotId, checked) => setCleanupOutputs((prev) => {
                                const key = String(slotId || '');
                                const filtered = (prev || []).filter((item) => !(item.nodeId === nodeId && String(item.slotId || '') === key));
                                return checked ? [...filtered, { nodeId, slotId: key }] : filtered;
                            })}
                            onValidationChange={setCanvasIssues}
                            flowPlaceholders={placeholders}
                            onBeforeStructureChange={markLocalStructureChange}
                            onAddBlankAt={addBlankNodeAt}
                            isActive={tabActive !== false}
                            onOpenChild={onOpenChild}
                            runMode={runMode}
                            slurmMode={slurmMode}
                            resourceOverrides={resourceOverrides}
                            onResourceOverrideChange={onResourceOverrideChange}
                        />
                        <div
                            onMouseDown={startPanelResize('right')}
                            className="w-[5px] flex-shrink-0 cursor-col-resize bg-transparent hover:bg-[#4a90d9]/30 transition-colors relative z-10"
                            title={t('flowEditor.dragRightWidth')}
                        />
                        <FlowMetaPanel
                            width={panelWidths.right}
                            onAddInputNode={() => addCanvasComponent('inputList')}
                            onAddOutputNode={() => addCanvasComponent('outputList')}
                            placeholders={placeholders}
                            inputList={flowInputList}
                            outputList={flowOutputList}
                            onAddPlaceholder={addFlowPlaceholder}
                            onUpdatePlaceholderMode={updateFlowPlaceholderMode}
                            onUpdatePlaceholderChoices={updateFlowPlaceholderChoices}
                            onUpdatePlaceholderDisplay={updateFlowPlaceholderDisplay}
                            onRemovePlaceholder={removeFlowPlaceholder}
                            onSetPlaceholderColor={setFlowPlaceholderColor}
                            onCommitPlaceholderColor={commitFlowPlaceholderColor}
                            onListAdd={flowListAdd}
                            onListRemove={flowListRemove}
                            onListUpdate={flowListUpdate}
                        />
                    </div>

                    <div data-editor-footer="1" className="px-4 py-3 border-t border-[#c8c8c8] flex justify-between items-center gap-2 bg-[#e6e6e6] flex-shrink-0">
                        <div className="flex items-center gap-2">
                            {(!runMode && !nodeId && formData.id) ? (
                                <button
                                    onClick={handleDeleteClick}
                                    className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] text-[#333] rounded hover:bg-[#f0f0f0] transition-colors"
                                >
                                    {t('flowEditor.delete')}
                                </button>
                            ) : nodeId ? (
                                <button
                                    type="button"
                                    title={t('flowEditor.internalDeleteTitle')}
                                    className="px-4 py-1.5 text-sm bg-[#eeeeee] border border-[#d8d8d8] text-[#9a9a9a] rounded cursor-not-allowed"
                                    onClick={(e) => e.preventDefault()}
                                >
                                    {t('flowEditor.delete')}
                                </button>
                            ) : null}
                            <button
                                onClick={handleExtractRecord}
                                className="px-3 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0] inline-flex items-center gap-1.5"
                                title={t('flowEditor.extractTitle')}
                            >
                                <ExtractRecordIcon className="w-3.5 h-3.5" />
                                {t('flowEditor.extractRecord')}
                            </button>
                            {!runMode && (
                            <button
                                onClick={handleAddToQuickUse}
                                disabled={!quickRootId}
                                className={`px-3 py-1.5 text-sm border rounded inline-flex items-center gap-1.5 ${
                                    inQuickUse
                                        ? 'bg-white border-[#c8c8c8] text-[#333] hover:bg-[#f0f0f0]'
                                        : (!quickRootId
                                            ? 'bg-[#f5f5f5] border-[#d8d8d8] text-[#bbb] cursor-not-allowed'
                                            : 'bg-white border-[#c8c8c8] text-[#333] hover:bg-[#f0f0f0]')
                                }`}
                                title={!quickRootId ? t('flowEditor.quickUseSaveFirst') : (inQuickUse ? t('flowEditor.quickUseRemove') : t('flowEditor.quickUseAdd'))}
                            >
                                <span className={inQuickUse ? 'text-[#e8a33d]' : 'text-[#bbbbbb]'} style={{ fontSize: 13 }}>
                                    {inQuickUse ? '★' : '☆'}
                                </span>
                                {inQuickUse ? t('flowEditor.addedToLibrary') : t('flowEditor.addToLibrary')}
                            </button>
                            )}
                        </div>

                        <div className="flex gap-2">
                            <button onClick={onClose} className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0]">{t('flowEditor.close')}</button>
                            <button onClick={runFlowCheck} className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0]">{t('flowEditor.check')}</button>
                            <button
                                onClick={handleSave}
                                disabled={saving || !formData.name.trim()}
                                className={`px-4 py-1.5 text-sm rounded transition-all duration-500 ${
                                    (saving || !formData.name.trim())
                                        ? 'bg-[#c8c8c8] text-[#888888] cursor-not-allowed'
                                        : 'bg-[#4a90d9] text-white hover:bg-[#3a7bc8]'
                                }`}
                                style={saveButtonStyle}
                            >
                                {saving ? t('flowEditor.saving') : (runMode ? t('flowEditor.saveSnapshot') : t('flowEditor.save'))}
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {formError && (
                <div className="fixed inset-0 z-[3000000] flex items-center justify-center pointer-events-none">
                    <div
                        className={`px-4 py-2 rounded-lg shadow-2xl text-sm max-w-[420px] whitespace-pre-wrap break-words
                            ${formError.startsWith('✅')
                                ? 'bg-[#1e3a1e] border border-[#4a9d4a] text-[#a8e6a8]'
                                : 'bg-black/75 text-white'}`}
                        style={{ backdropFilter: 'blur(4px)' }}
                    >
                        {!formError.startsWith('✅') && '⚠️ '}
                        {formError}
                    </div>
                </div>
            )}

            {checkOpen && (
                <div className="absolute inset-0 z-[180] bg-black/30 flex items-center justify-center p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setCheckOpen(false); }}>
                    <div className="w-[min(520px,92%)] max-h-[75%] bg-white rounded-lg shadow-2xl border border-[#c8c8c8] flex flex-col overflow-hidden" onMouseDown={(event) => event.stopPropagation()}>
                        <div className="h-9 shrink-0 px-3 flex items-center justify-between bg-[#f4f4f4] border-b border-[#d8d8d8]">
                            <span className="text-[12px] font-semibold text-[#444]">{t('flowEditor.checkTitle')}</span>
                            <button type="button" onClick={() => setCheckOpen(false)} className="w-6 h-6 rounded text-[#666] hover:bg-[#e0e0e0]">×</button>
                        </div>
                        <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar p-3">
                            {checkIssues.length === 0 ? (
                                <div className="rounded border border-[#c8e6d3] bg-[#f0faf2] px-3 py-4 text-[12px] text-[#2f7d4a]">{t('flowEditor.checkNoIssues')}</div>
                            ) : (
                                <div className="flex flex-col gap-1.5">
                                    <div className="text-[11px] text-[#a66a12]">{t('flowEditor.checkIssues', { count: checkIssues.length })}</div>
                                    {checkIssues.map((issue, index) => (
                                        <div key={index} className="rounded border border-[#f1d7ab] bg-[#fff7e8] px-2.5 py-1.5 text-[11px] leading-5 text-[#7a5a17]">{issue}</div>
                                    ))}
                                </div>
                            )}
                        </div>
                        <div className="h-10 shrink-0 px-3 flex items-center justify-end border-t border-[#e5e5e5] bg-[#fafafa]">
                            <button type="button" onClick={() => setCheckOpen(false)} className="h-7 px-3 text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]">{t('flowEditor.checkClose')}</button>
                        </div>
                    </div>
                </div>
            )}
            {pendingDelete && (
                <ConfirmDialog
                    title={pendingDelete.isInside ? t('flowEditor.removeFromFlow') : t('flowEditor.deleteFlow')}
                    message={
                        pendingDelete.isInside
                            ? t('flowEditor.removeNodeMessage', { name: pendingDelete.name })
                            : t('flowEditor.deleteFlowMessage', { name: pendingDelete.name })
                    }
                    onConfirm={handleConfirmDelete}
                    onCancel={() => setPendingDelete(null)}
                />
            )}
        </>
    );
}