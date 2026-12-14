// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/FlowCanvas.jsx
// flow canvas
import { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../../i18n';
import { findNodeById } from '../../utils/tree';
import { ArrowRightIcon, ExtractRecordIcon, EditPageIcon, SoftwareCommandIcon, SoftwareFlowIcon, ExtractorIcon, BranchMergeIcon, BranchSplitIcon, RouteMergeIcon, RouteSplitIcon } from '../../../../icons/Navigate';
import IOSlotsPanel from './IOSlotsPanel';
import MergeConfigPanel from './MergeConfigPanel';
import EllipsisText from '../../shared/EllipsisText';
import { setDragging } from '../../shared/dragState';
import ConfirmDialog from '../../shared/ConfirmDialog';
import { makeEdgeKey, edgeKeyTo } from './utils/edgeKey';
import { localizeNodeName } from './utils/nodeName';
import { mappingSlotIndex, outputSlotsOf, inputSlotsOf, makeSlotId } from '../CommandEditor/utils/slots';
import { CopyIcon, DeleteIcon, PropertiesIcon } from '../../../../icons/ContextMenu';
import { KeyboardIcon, PencilIcon } from '../../../../icons/System';
import useSoftwareCommandStore from '../../../../../store/softwareCommandStore';

const NODE_W = 220;
const INPUT_NODE_W = 64;
const EXTRACTOR_NODE_W = 64;
const EXTRACTOR_PORT_GAP = 18;
const BRANCH_NODE_W = 104;
const BRANCH_NODE_H = 84;
const BRANCH_PORT_GAP = 22;

const nodeOutputCount = () => 1;

const isBranchNode = (n) => n?.node_type === 'branch' || n?.snapshot?.kind === 'branch';
const branchModeOf = (n) => n?.snapshot?.branchMode || n?.source?.branchMode || 'generator';
const branchKindOf = (n) => n?.snapshot?.branchKind || n?.source?.branchKind || (branchModeOf(n) === 'merger' ? 'branch_merge' : 'branch_split');
const branchLabelOf = (kind) => ({
    route_split: i18n.t('flowEditor.routeSplit'),
    route_merge: i18n.t('flowEditor.routeMerge'),
    branch_split: i18n.t('flowEditor.branchSplit'),
    branch_merge: i18n.t('flowEditor.branchMerge'),
}[kind] || i18n.t('flowCanvas.branch'));
const routeBranchOptions = (node) => {
    const branches = Array.isArray(node?.snapshot?.extractor?.branches) ? node.snapshot.extractor.branches : [];
    const nodeName = node?.snapshot?.name || i18n.t('flowEditor.routeSplit');
    const options = [];
    let ruleNo = 0;
    for (const branch of branches) {
        const ex = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
        const judgments = Array.isArray(ex?.judgments) ? ex.judgments : [];
        for (const jd of judgments) {
            ruleNo += 1;
            options.push({
                value: ruleNo,
                label: `${nodeName}-${ruleNo}${jd?.note ? ` · ${jd.note}` : ''}`,
            });
        }
    }
    return options;
};
const routeMergeBranchOptions = (nodes) => {
    const options = [];
    const seen = new Set();
    (nodes || []).forEach((node) => {
        if (!isBranchNode(node) || branchKindOf(node) !== 'route_split') return;
        routeBranchOptions(node).forEach((option) => {
            if (seen.has(option.value)) return;
            seen.add(option.value);
            options.push({
                value: `${node.id}:${option.value}`,
                label: option.label,
            });
        });
    });
    return options;
};
const branchSplitPortCount = (node) => Math.max(1, routeBranchOptions(node).length);
// Route merge keeps the original single input point.
const branchMergePortCount = () => 1;
const branchPortCount = (node, edges, side) => {
    const kind = branchKindOf(node);
    if (kind === 'route_split' && side === 'out') return branchSplitPortCount(node);
    if (kind === 'route_merge' && side === 'in') return branchMergePortCount(node, edges);
    return 1;
};
const branchNodeHeight = (node, edges) => {
    const count = Math.max(
        branchPortCount(node, edges, 'in'),
        branchPortCount(node, edges, 'out')
    );
    return BRANCH_NODE_H + Math.max(0, count - 1) * BRANCH_PORT_GAP;
};
const branchPortOffsetTop = (node, edges, count, index) => (
    branchNodeHeight(node, edges) / 2 + (index - (count - 1) / 2) * BRANCH_PORT_GAP - 6
);
const branchPortTop = (node, edges, count, index) => (
    (node.pos_y || 0) + branchPortOffsetTop(node, edges, count, index)
);
const edgeMappingCount = (edge, fromNode, toNode, edgeMeta, flowInputList, flowOutputList) => {
    if (!edge || !fromNode || !toNode) return 0;
    const fromList = outputSlotsOf(fromNode, flowInputList);
    const toList = inputSlotsOf(toNode, flowOutputList);
    const mappings = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)]?.mapping || [];
    return mappings.filter((item) => (
        mappingSlotIndex(item, 'from', fromList) >= 0
        && mappingSlotIndex(item, 'to', toList) >= 0
    )).length;
};
const nodeWidth = (n) => {
    if (n?.node_type === 'input') return INPUT_NODE_W;
    if (isBranchNode(n)) return BRANCH_NODE_W;
    if (n?.node_type === 'extractor') {
        return EXTRACTOR_NODE_W + Math.max(0, nodeOutputCount(n) - 1) * EXTRACTOR_PORT_GAP;
    }
    return NODE_W;
};
const NODE_H = 64;
const ROW2_H = 30;
const DOT = 12;
const MIN_SCALE = 0.2;
const MAX_SCALE = 2;
const SCALE_STEP = 0.1;
const PAD = 240;

// 画布视图设置（星点开关/间距/大小/灰度）持久化
const VIEW_LS_KEY = 'bioslurm_flow_canvas_view';
const DEFAULT_VIEW = {
    showGrid: true,
    gridSize: 20,
    gridDot: 1,
    gridColor: '#cfcfcf',
    bgColor: '#fafafa',
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function loadCanvasView() {
    try {
        const raw = localStorage.getItem(VIEW_LS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || typeof parsed !== 'object') return DEFAULT_VIEW;
        return {
            showGrid: parsed.showGrid !== false,
            gridSize: Number.isFinite(parsed.gridSize) ? Math.min(96, Math.max(8, parsed.gridSize)) : DEFAULT_VIEW.gridSize,
            gridDot: Number.isFinite(parsed.gridDot) ? Math.min(10, Math.max(1, parsed.gridDot)) : DEFAULT_VIEW.gridDot,
            gridColor: HEX_RE.test(String(parsed.gridColor || '')) ? parsed.gridColor : DEFAULT_VIEW.gridColor,
            bgColor: HEX_RE.test(String(parsed.bgColor || '')) ? parsed.bgColor : DEFAULT_VIEW.bgColor,
        };
    } catch {
        return DEFAULT_VIEW;
    }
}

// kind 推导（五级）
function deriveNodeKind(node) {
    if (node?.source?.kind === 'branch' || node?.snapshot?.kind === 'branch' || node?.node_type === 'branch') {
        return 'branch';
    }
    if (node?.source?.kind === 'flow' || node?.source?.kind === 'command' || node?.source?.kind === 'extractor') {
        return node.source.kind;
    }
    if (node?.snapshot?.kind === 'flow' || node?.snapshot?.kind === 'command' || node?.snapshot?.kind === 'extractor') {
        return node.snapshot.kind;
    }
    const cat = node?.source?.category;
    if (cat) {
        try {
            const parsed = typeof cat === 'string' ? JSON.parse(cat) : cat;
            if (parsed?.kind === 'flow') return 'flow';
        } catch {}
    }
    if (Array.isArray(node?.snapshot?.nodes)) return 'flow';
    return 'command';
}

function clamp(v, min, max) {
    if (max < min) return min;
    return Math.min(Math.max(v, min), max);
}

// 快照体积缓存：同一个 snapshot 对象只序列化一次
const sizeCache = new WeakMap();
function snapshotBytes(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return 0;
    const hit = sizeCache.get(snapshot);
    if (hit != null) return hit;
    let bytes = 0;
    try {
        bytes = new Blob([JSON.stringify(snapshot)]).size;
    } catch {
        bytes = 0;
    }
    sizeCache.set(snapshot, bytes);
    return bytes;
}

function boundsOf(list) {
    if (!Array.isArray(list) || list.length === 0) return null;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const n of list) {
        const x = n.pos_x || 0;
        const y = n.pos_y || 0;
        minX = Math.min(minX, x);
        maxX = Math.max(maxX, x + NODE_W);
        minY = Math.min(minY, y);
        maxY = Math.max(maxY, y + NODE_H);
    }
    return { minX, minY, maxX, maxY };
}

// 圆点中心（世界坐标）
const inDot = (n, index = 0, count = 1, edges = []) => {
    if (isBranchNode(n)) {
        if (branchKindOf(n) === 'route_merge') {
            return { x: (n.pos_x || 0) + 20, y: branchPortTop(n, edges, count, index) + 6 };
        }
        return { x: (n.pos_x || 0) + 20, y: (n.pos_y || 0) + branchNodeHeight(n, edges) / 2 };
    }
    return { x: (n.pos_x || 0) + 6 + DOT / 2, y: (n.pos_y || 0) + NODE_H - ROW2_H / 2 };
};
const outDot = (n, index = 0, count = 1, edges = []) => {
    if (isBranchNode(n)) {
        if (branchKindOf(n) === 'route_split') {
            return { x: (n.pos_x || 0) + BRANCH_NODE_W - 20, y: branchPortTop(n, edges, count, index) + 6 };
        }
        return { x: (n.pos_x || 0) + BRANCH_NODE_W - 20, y: (n.pos_y || 0) + branchNodeHeight(n, edges) / 2 };
    }
    if (n?.node_type === 'extractor') {
        const total = Math.max(1, nodeOutputCount(n));
        const i = Math.max(0, Math.min(index, total - 1));
        return {
            x: (n.pos_x || 0) + nodeWidth(n) - 12 - i * EXTRACTOR_PORT_GAP,
            y: (n.pos_y || 0) + NODE_H - ROW2_H / 2,
        };
    }
    return { x: (n.pos_x || 0) + nodeWidth(n) - 6 - DOT / 2, y: (n.pos_y || 0) + NODE_H - ROW2_H / 2 };
};

export default function FlowCanvas({ rootFlowId, flowGraph, flowInputList = [], flowOutputList = [], cleanupOutputs = [], onCleanupChange, flowPlaceholders = [], onBeforeStructureChange, onAddBlankAt, registerViewportCenter, isActive = true, onOpenChild, runMode = false, slurmMode = false, resourceOverrides = {}, onResourceOverrideChange, onValidationChange }) {
    const { t } = useTranslation();
    const {
        nodes, edges, addNode, updateNodesPositions, addEdge,
        setSelectedNode, setSelectedEdge, clearSelection,
        removeNodes, removeEdge, removeEdges, removeEdgesBetween, duplicateNode, selectedNodeId, selectedEdgeId,
        edgeMeta, updateEdgeMeta, updateNodeOverrides, mapNodes,
    } = flowGraph;

    const containerRef = useRef(null);
    const { saveCommand: saveCommandRecord, fetchCommands } = useSoftwareCommandStore();

    // 节点堆叠顺序：数组末尾在最上层（数量有限，不会无限增长）
    const [zOrder, setZOrder] = useState([]);

    useEffect(() => {
        const ids = (nodes || []).map((n) => n.id);
        setZOrder((prev) => {
            const idSet = new Set(ids);
            const kept = prev.filter((id) => idSet.has(id));
            const known = new Set(kept);
            const added = ids.filter((id) => !known.has(id));
            if (kept.length === prev.length && added.length === 0) return prev;
            return [...kept, ...added];   // 新节点追加到末尾 = 最上层
        });
    }, [nodes]);

    const zIndexById = useMemo(() => {
        const map = new Map();
        zOrder.forEach((id, i) => map.set(id, 10 + i));
        return map;
    }, [zOrder]);

    const bringToFront = useCallback((id) => {
        setZOrder((prev) => {
            if (prev[prev.length - 1] === id) return prev;
            return [...prev.filter((x) => x !== id), id];
        });
    }, []);

    const scrollRef = useRef(null);
    const canvasRef = useRef(null);

    const [scale, setScale] = useState(1);
    const [viewSize, setViewSize] = useState({ w: 0, h: 0 });
    const [draggingNode, setDraggingNode] = useState(null);

    const [dragConn, setDragConn] = useState(null);
    const [preview, setPreview] = useState(null);
    // 单击输出点后的“已选中”状态（输出点显示红色边框），再点另一个元素即可连线
    const [armedFrom, setArmedFrom] = useState(null);
    const [armedFromIndex, setArmedFromIndex] = useState(0);
    const [flowToast, setFlowToast] = useState('');
    const flowToastTimerRef = useRef(null);
    // 拖拽连线时悬停到的可接收元素（用于加阴影）
    const [dropHoverId, setDropHoverId] = useState(null);

    const [panning, setPanning] = useState(null);
    const [menu, setMenu] = useState(null);
    const menuRef = useRef(null);

    // 输入/输出浮窗
    const [ioPanel, setIoPanel] = useState(null);
    // 浮窗位置也算编辑状态：切 tab 回来要回到原处
    const [ioPanelPos, setIoPanelPos] = useState(null);

    // 画布设置：星点开关 / 间距 / 大小 / 灰度（localStorage 持久化）
    const [initialView] = useState(loadCanvasView);
    const [showGrid, setShowGrid] = useState(initialView.showGrid);
    const [gridSize, setGridSize] = useState(initialView.gridSize);
    const [gridDot, setGridDot] = useState(initialView.gridDot);
    const [gridColor, setGridColor] = useState(initialView.gridColor);
    const [bgColor, setBgColor] = useState(initialView.bgColor);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [shortcutOpen, setShortcutOpen] = useState(false);
    const [showResources, setShowResources] = useState(true);
    const [resourceEditor, setResourceEditor] = useState(null);
    const [noteEditor, setNoteEditor] = useState(null);
    const noteRef = useRef(null);
    const settingsRef = useRef(null);

    const nodeResourceInfo = useCallback((node) => {
        const base = node?.snapshot?.resources || {};
        const override = resourceOverrides?.[node?.id] || {};
        return {
            cpu: Math.max(1, Number(override.cpu ?? base.cpu) || 1),
            gpu: Math.max(0, Number(override.gpu ?? base.gpu) || 0),
            memoryGb: Math.max(0, Number(override.memoryGb ?? base.memoryGb) || 0),
            partition: String(override.partition || ''),
            time: String(override.time || ''),
        };
    }, [resourceOverrides]);

    const openResourceEditor = (event, node) => {
        event.stopPropagation();
        event.preventDefault();
        if (!onResourceOverrideChange) return;
        const info = nodeResourceInfo(node);
        setResourceEditor({
            nodeId: node.id,
            x: event.clientX,
            y: event.clientY,
            ...info,
        });
    };

    const commitResourceEditor = () => {
        if (!resourceEditor || !onResourceOverrideChange) return;
        const next = {
            cpu: Math.max(1, Number(resourceEditor.cpu) || 1),
            gpu: Math.max(0, Number(resourceEditor.gpu) || 0),
            memoryGb: Math.max(0, Number(resourceEditor.memoryGb) || 0),
            partition: String(resourceEditor.partition || '').trim(),
            time: String(resourceEditor.time || '').trim(),
        };
        onResourceOverrideChange(resourceEditor.nodeId, next);
        setResourceEditor(null);
    };

    const resetResourceEditor = () => {
        if (!resourceEditor || !onResourceOverrideChange) return;
        onResourceOverrideChange(resourceEditor.nodeId, null);
        setResourceEditor(null);
    };

    useEffect(() => {
        try {
            localStorage.setItem(VIEW_LS_KEY, JSON.stringify({
                showGrid, gridSize, gridDot, gridColor, bgColor,
            }));
        } catch { /* ignore */ }
    }, [showGrid, gridSize, gridDot, gridColor, bgColor]);

    useEffect(() => {
        if (!settingsOpen) return undefined;
        const close = (e) => {
            if (settingsRef.current && settingsRef.current.contains(e.target)) return;
            setSettingsOpen(false);
        };
        document.addEventListener('mousedown', close, true);
        return () => document.removeEventListener('mousedown', close, true);
    }, [settingsOpen]);

    // 圈选 / 批量删除
    const [selectedIds, setSelectedIds] = useState([]);
    const [selectedEdgeIds, setSelectedEdgeIds] = useState([]);
    const [activeEdgeId, setActiveEdgeId] = useState(null);
    const [marquee, setMarquee] = useState(null);
    const [pendingDelete, setPendingDelete] = useState(null);   // { type:'nodes', ids } | { type:'edge', edgeId }

    const dragConnRef = useRef(null);
    dragConnRef.current = dragConn;
    const previewRef = useRef(null);
    previewRef.current = preview;
    const armedRef = useRef(null);
    armedRef.current = armedFrom;
    const armedIndexRef = useRef(0);
    armedIndexRef.current = armedFromIndex;
    const connHandledRef = useRef(false);
    const scaleRef = useRef(scale);
    scaleRef.current = scale;

    const showFlowToast = useCallback((message) => {
        setFlowToast(message);
        if (flowToastTimerRef.current) clearTimeout(flowToastTimerRef.current);
        flowToastTimerRef.current = setTimeout(() => setFlowToast(''), 2400);
    }, []);

    useEffect(() => () => {
        if (flowToastTimerRef.current) clearTimeout(flowToastTimerRef.current);
    }, []);

    const tryAddEdge = useCallback((fromNodeId, fromSlot, toNodeId, toSlot) => {
        const sourceNode = (nodes || []).find((n) => n.id === fromNodeId);
        const targetNode = (nodes || []).find((n) => n.id === toNodeId);
        if (sourceNode?.node_type === 'input' && targetNode?.node_type === 'output') {
            showFlowToast(t('flowCanvas.directInputOutput'));
            return false;
        }
        if (sourceNode?.node_type === 'input' && isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge') {
            showFlowToast(t('flowCanvas.directInputMerge'));
            return false;
        }
        const directRouteEdge = isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split'
            && isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge';
        if (isBranchNode(sourceNode) && isBranchNode(targetNode) && !directRouteEdge) {
            showFlowToast(t('flowCanvas.mergeDirectMerge'));
            return false;
        }
        if (isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split'
            && (targetNode?.node_type === 'command' || targetNode?.node_type === 'flow')
            && (edges || []).some((edge) => {
                if (edge.to_node_id !== toNodeId) return false;
                const otherFrom = (nodes || []).find((n) => n.id === edge.from_node_id);
                return isBranchNode(otherFrom) && branchKindOf(otherFrom) === 'route_split';
            })) {
            showFlowToast(t('flowCanvas.normalTwoRoutes'));
            return false;
        }
        if (sourceNode?.node_type === 'extractor' && isBranchNode(targetNode)) {
            showFlowToast(t('flowCanvas.parserOnlyNormal'));
            return false;
        }
        if (isBranchNode(sourceNode) && targetNode?.node_type === 'extractor'
            && branchKindOf(sourceNode) !== 'route_split') {
            showFlowToast(t('flowCanvas.parserOnlyNormal'));
            return false;
        }
        if (targetNode?.node_type === 'extractor') {
            const sourceAllowed = sourceNode?.node_type === 'command'
                || sourceNode?.node_type === 'flow'
                || sourceNode?.node_type === 'input'
                || (isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split');
            if (!sourceAllowed) {
                showFlowToast(t('flowCanvas.parserOnlyNormal'));
                return false;
            }
            if ((edges || []).some((e) => e.to_node_id === toNodeId)) {
                showFlowToast(t('flowCanvas.parserOneInput'));
                return false;
            }
        }
        if (sourceNode?.node_type === 'extractor' && targetNode?.node_type === 'extractor') {
            showFlowToast(t('flowCanvas.parserNoParser'));
            return false;
        }
        if (isBranchNode(targetNode) && branchModeOf(targetNode) === 'generator'
            && (edges || []).some((e) => e.to_node_id === toNodeId)) {
            showFlowToast(t('flowCanvas.generatorOneInput'));
            return false;
        }
        if (isBranchNode(sourceNode) && branchModeOf(sourceNode) === 'merger'
            && branchKindOf(sourceNode) !== 'route_merge'
            && (edges || []).some((e) => e.from_node_id === fromNodeId)) {
            showFlowToast(t('flowCanvas.mergerOneOutput'));
            return false;
        }
        const sourceIsRouteSplit = isBranchNode(sourceNode) && branchKindOf(sourceNode) === 'route_split';
        const edgeKey = makeEdgeKey(fromNodeId, toNodeId);
        const existed = (edges || []).some((edge) => edge.from_node_id === fromNodeId && edge.to_node_id === toNodeId);
        const result = addEdge(fromNodeId, fromSlot, toNodeId, toSlot);
        if (sourceIsRouteSplit && !existed) {
            // The output-port index is the branch number; keep edgeMeta.branchNo in
            // sync so the existing runtime branch gating keeps working.
            const branchNo = Number(fromSlot?.index || 0) + 1;
            const targetIsRouteMerge = isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge';
            updateEdgeMeta(edgeKey, {
                ...(edgeMeta?.[edgeKey] || {}),
                branchNo,
                ...(targetIsRouteMerge ? { branchKey: `${fromNodeId}:${branchNo}` } : {}),
            });
        }
        return result;
    }, [nodes, edges, addEdge, updateEdgeMeta, edgeMeta, showFlowToast]);

    const nodeMovedRef = useRef(false);
    const connMovedRef = useRef(false);    const dragBoundsRef = useRef(null);
    const clickTimerRef = useRef(null);

    useEffect(() => () => {
        if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    }, []);

    // ---------- 视口尺寸 ----------
    useEffect(() => {
        const el = scrollRef.current;
        if (!el) return undefined;
        const measure = () => setViewSize({ w: el.clientWidth, h: el.clientHeight });
        measure();
        let ro = null;
        if (typeof ResizeObserver !== 'undefined') {
            ro = new ResizeObserver(measure);
            ro.observe(el);
        }
        window.addEventListener('resize', measure);
        return () => {
            if (ro) ro.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, []);

    // 节点 id → 节点，避免在连线循环里反复 find
    const nodeMap = useMemo(() => {
        const map = new Map();
        (nodes || []).forEach((n) => map.set(n.id, n));
        return map;
    }, [nodes]);

    const routeSplitOrdinals = useMemo(() => {
        const map = new Map();
        let ordinal = 0;
        (nodes || []).forEach((n) => {
            if (!isBranchNode(n) || branchKindOf(n) !== 'route_split') return;
            ordinal += 1;
            map.set(n.id, ordinal);
        });
        return map;
    }, [nodes]);
    const routePortLabel = useCallback((node, portIndex) => {
        const rawName = String(node?.snapshot?.name || '').trim();
        const base = /^[A-Za-z0-9_.-]+$/.test(rawName)
            ? rawName
            : `Split${routeSplitOrdinals.get(node?.id) || 1}`;
        return `${base}-${portIndex + 1}`;
    }, [routeSplitOrdinals]);

    // ---------- 动态画布边界（拖动节点时冻结，画布不动） ----------
    const liveBounds = useMemo(() => boundsOf(nodes), [nodes]);
    const bounds = draggingNode ? (dragBoundsRef.current || liveBounds) : liveBounds;

    const canvas = useMemo(() => {
        if (!bounds) {
            return { w: Math.max(1, viewSize.w), h: Math.max(1, viewSize.h), ox: 0, oy: 0 };
        }
        const ox = Math.max(0, PAD - bounds.minX);
        const oy = Math.max(0, PAD - bounds.minY);
        return {
            w: Math.max(bounds.maxX + ox + PAD, viewSize.w),
            h: Math.max(bounds.maxY + oy + PAD, viewSize.h),
            ox,
            oy,
        };
    }, [bounds, viewSize]);

    // 原点变化时补偿滚动（拖动过程中边界冻结，所以拖拽时不会动）
    const prevOriginRef = useRef({ ox: 0, oy: 0 });
    useLayoutEffect(() => {
        const prev = prevOriginRef.current;
        const el = scrollRef.current;
        if (!draggingNode && el && (prev.ox !== canvas.ox || prev.oy !== canvas.oy)) {
            el.scrollLeft += (canvas.ox - prev.ox) * (scaleRef.current || 1);
            el.scrollTop += (canvas.oy - prev.oy) * (scaleRef.current || 1);
        }
        prevOriginRef.current = { ox: canvas.ox, oy: canvas.oy };
    }, [canvas.ox, canvas.oy, draggingNode]);

    const toCanvasPoint = useCallback((clientX, clientY) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return { x: 0, y: 0 };
        return {
            x: (clientX - rect.left) / (scaleRef.current || 1) - canvas.ox,
            y: (clientY - rect.top) / (scaleRef.current || 1) - canvas.oy,
        };
    }, [canvas.ox, canvas.oy]);

    // 供外部使用：当前视口中心对应的画布坐标（新增组件时用来居中）
    useEffect(() => {
        if (!registerViewportCenter) return undefined;
        registerViewportCenter.current = () => {
            const el = scrollRef.current;
            if (!el) return { x: 400, y: 300 };
            const rect = el.getBoundingClientRect();
            return toCanvasPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
        };
        return () => { registerViewportCenter.current = null; };
    }, [registerViewportCenter, toCanvasPoint]);

    // ---------- 缩放 ----------
    const applyScale = useCallback((next) => {
        const clamped = clamp(Math.round(next * 100) / 100, MIN_SCALE, MAX_SCALE);
        const el = scrollRef.current;
        if (el) {
            const cx = el.scrollLeft + el.clientWidth / 2;
            const cy = el.scrollTop + el.clientHeight / 2;
            const ratio = clamped / (scaleRef.current || 1);
            requestAnimationFrame(() => {
                el.scrollLeft = cx * ratio - el.clientWidth / 2;
                el.scrollTop = cy * ratio - el.clientHeight / 2;
            });
        }
        setScale(clamped);
    }, []);

    // 以鼠标位置为中心缩放
    const zoomAt = useCallback((next, clientX, clientY) => {
        const el = scrollRef.current;
        if (!el) return;
        const clamped = clamp(Math.round(next * 100) / 100, MIN_SCALE, MAX_SCALE);
        if (clamped === scaleRef.current) return;

        const rect = el.getBoundingClientRect();
        const px = clientX - rect.left;
        const py = clientY - rect.top;
        const cx = (el.scrollLeft + px) / (scaleRef.current || 1);
        const cy = (el.scrollTop + py) / (scaleRef.current || 1);

        setScale(clamped);
        requestAnimationFrame(() => {
            el.scrollLeft = cx * clamped - px;
            el.scrollTop = cy * clamped - py;
        });
    }, []);

    // 🔥 滚轮 = 缩放（不触发纵向滚动条）
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return undefined;
        let frame = 0;
        let pending = null;
        const flush = () => {
            frame = 0;
            if (!pending) return;
            const { steps, x, y } = pending;
            pending = null;
            zoomAt(scaleRef.current + steps * SCALE_STEP, x, y);
        };
        const onWheel = (e) => {
            // 只有 Ctrl（Mac 上 Cmd）+ 滚轮才缩放；普通滚轮保持默认滚动
            if (!(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            const dir = e.deltaY > 0 ? -1 : 1;
            if (pending) {
                pending.steps += dir;
                pending.x = e.clientX;
                pending.y = e.clientY;
            } else {
                pending = { steps: dir, x: e.clientX, y: e.clientY };
            }
            if (!frame) frame = requestAnimationFrame(flush);
        };
        el.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            if (frame) cancelAnimationFrame(frame);
            el.removeEventListener('wheel', onWheel);
        };
    }, [zoomAt]);

    // ---------- 右键菜单 ----------
    useEffect(() => {
        if (!menu) return undefined;
        const close = (e) => {
            if (menuRef.current && menuRef.current.contains(e.target)) return;
            setMenu(null);
        };
        const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
        document.addEventListener('mousedown', close, true);
        document.addEventListener('keydown', onKey, true);
        return () => {
            document.removeEventListener('mousedown', close, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [menu]);

    // ---------- 平移（按住空白） ----------
    useEffect(() => {
        if (!panning) return undefined;
        const el = scrollRef.current;
        const onMove = (e) => {
            if (!el) return;
            el.scrollLeft = panning.left - (e.clientX - panning.startX);
            el.scrollTop = panning.top - (e.clientY - panning.startY);
        };
        const onUp = () => setPanning(null);
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [panning]);

    // ---------- 拖动节点（画布不动） ----------
    useEffect(() => {
        if (!draggingNode) return undefined;
        let frame = 0;
        let latest = null;
        const flush = () => {
            frame = 0;
            if (!latest) return;
            const { dx, dy } = latest;
            // 多选时整组一起移动（连线按节点新位置自动重画）
            updateNodesPositions(
                (draggingNode.positions || []).map((p) => [p.id, p.x + dx, p.y + dy])
            );
        };
        const onMove = (e) => {
            const dx = (e.clientX - draggingNode.startX) / (scaleRef.current || 1);
            const dy = (e.clientY - draggingNode.startY) / (scaleRef.current || 1);
            if (Math.abs(dx) + Math.abs(dy) > 4) nodeMovedRef.current = true;
            latest = { dx, dy };
            if (!frame) frame = requestAnimationFrame(flush);
        };
        const onUp = () => {
            if (frame) {
                cancelAnimationFrame(frame);
                frame = 0;
            }
            flush();
            dragBoundsRef.current = null;
            setDragging(false);
            setDraggingNode(null);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            if (frame) cancelAnimationFrame(frame);
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [draggingNode, updateNodesPositions]);

    // ---------- 连线 ----------
    useEffect(() => {
        if (!dragConn) return undefined;
        const onMove = (e) => {
            const p = toCanvasPoint(e.clientX, e.clientY);
            if (!previewRef.current) {
                const r = dragConn.nodeRect;
                const inside = r
                    && e.clientX >= r.left && e.clientX <= r.right
                    && e.clientY >= r.top && e.clientY <= r.bottom;
                if (inside) return;
                connMovedRef.current = true;
            }
            setPreview(p);
        };
        const onUp = () => {
            const dc = dragConnRef.current;
            const handled = connHandledRef.current;
            const moved = !!previewRef.current;
            setDragConn(null);
            setPreview(null);
            connHandledRef.current = false;
            // 只是单击输出点（没拖动、也没连上）→ 进入选中态
            if (dc && !moved && !handled) {
                setArmedFrom(dc.nodeId);
                setArmedFromIndex(dc.fromIndex || 0);
            }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [dragConn, toCanvasPoint]);

    const handleOutputMouseDown = useCallback((e, node, portIndex = 0) => {
        e.stopPropagation();
        e.preventDefault();
        if (e.button !== 0) return;

        // 已经选中了某个输出点（红圈）：点另一个元素的输出点也算完成连线
        if (armedRef.current && armedRef.current !== node.id) {
            tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: 0 });
            connHandledRef.current = true;
            setArmedFrom(null);
            return;
        }
        connMovedRef.current = false;
        connHandledRef.current = false;
        setArmedFrom(null);
        setArmedFromIndex(portIndex);

        const nodeEl = e.currentTarget.closest('[data-node-id]');
        const nodeRect = nodeEl ? nodeEl.getBoundingClientRect() : null;
        const portRect = e.currentTarget.getBoundingClientRect();
        const start = toCanvasPoint(
            portRect.left + portRect.width / 2,
            portRect.top + portRect.height / 2
        );

        setSelectedNode(node.id);
        setDragConn({ nodeId: node.id, fromIndex: portIndex, start, nodeRect });
        setPreview(null);
    }, [setSelectedNode, toCanvasPoint]);

    const handleInputMouseUp = useCallback((e, node, portIndex = 0) => {
        e.stopPropagation();
        const dc = dragConnRef.current;
        if (!dc) return;
        if (dc.nodeId === node.id) {
            setDragConn(null);
            setPreview(null);
            return;
        }
        tryAddEdge(dc.nodeId, { kind: 'output', index: dc.fromIndex || 0 }, node.id, { kind: 'input', index: portIndex });
        connHandledRef.current = true;
        setDragConn(null);
        setPreview(null);
        setDropHoverId(null);
    }, [addEdge]);

    // ---------- 拖入素材 ----------
    const handleDrop = async (e) => {
        e.preventDefault();
        const raw = e.dataTransfer.getData('application/bioslurm-node');
        if (!raw) return;
        try {
            let cmd = JSON.parse(raw);
            const p = toCanvasPoint(e.clientX, e.clientY);

            if (cmd && cmd.__blank) {
                const kind = cmd.kind === 'flow' ? 'flow' : (cmd.kind === 'extractor' ? 'extractor' : 'command');
                const content_json = kind === 'extractor'
                    ? {
                        kind: 'extractor',
                        name: t('flowEditor.extractor'),
                        inputList: [{ type: 'literal', value: '', name: t('flowIOSlotsExtra.inputLabel'), shape: 'scalar', slotId: makeSlotId('in') }],
                        outputList: [],
                    }
                    : (kind === 'flow'
                        ? { kind: 'flow', nodes: [], edges: [], placeholders: [], inputList: [], outputList: [], script_header: 'set -euo pipefail' }
                        : { kind: 'command', raw_command: '', tags: [], placeholders: [], inputList: [], outputList: [], scripts: [] });
                await addNode({
                    id: null,
                    name: kind === 'extractor' ? t('flowEditor.extractor') : (kind === 'flow' ? t('flowEditor.blankFlow') : t('flowEditor.blankCommand')),
                    category: '',
                    content_json,
                }, p.x - (kind === 'extractor' ? EXTRACTOR_NODE_W : NODE_W) / 2, p.y - NODE_H / 2);
                return;
            }

            if (cmd && cmd.__nodeRef) {
                const res = await window.electronAPI.softwareCommandGet(cmd.rootId);
                if (!res?.success || !res.record) return;
                const node = findNodeById(res.record.content_json?.nodes, cmd.nodeId);
                if (!node) return;
                cmd = {
                    id: node.source?.id || cmd.rootId,
                    __nodeId: cmd.nodeId,
                    name: node.snapshot?.name || cmd.name,
                    category: node.snapshot?.category || '',
                    content_json: node.snapshot,
                    root_source_id: node.source?.rootSourceId || cmd.rootId,
                };
            }

            await addNode(cmd, p.x - NODE_W / 2, p.y - NODE_H / 2);
        } catch (err) {
            console.error('拖入节点失败', err);
        }
    };

    const handleNodeMouseDown = (e, node) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        bringToFront(node.id);

        if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            setSelectedIds((prev) => (prev.includes(node.id) ? prev.filter((x) => x !== node.id) : [...prev, node.id]));
            return;
        }

        // 输入元素只有输出，不接受连线（但依然可以拖动/选中）
        const isInputTarget = node.node_type === 'input';
        if (isInputTarget && armedRef.current) setArmedFrom(null);

        // 🔥 已经单击选中了某个输出点：点另一个元素就直接连线
        if (!isInputTarget && armedRef.current && armedRef.current !== node.id) {
            tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: 0 });
            connHandledRef.current = true;
            setArmedFrom(null);
            setTimeout(() => { connHandledRef.current = false; }, 400);
            return;
        }
        if (armedRef.current === node.id) setArmedFrom(null);

        nodeMovedRef.current = false;
        setDragging(true);
        setActiveEdgeId(null);

        // 已在多选里：保持选择，整组拖动；否则只选它自己
        const inGroup = selectedIds.includes(node.id) && selectedIds.length > 1;
        const groupIds = inGroup ? [...selectedIds] : [node.id];
        if (!inGroup) {
            setSelectedIds([node.id]);
            setSelectedEdgeIds([]);
        }

        setSelectedNode(node.id);
        dragBoundsRef.current = liveBounds;
        setDraggingNode({
            ids: groupIds,
            startX: e.clientX,
            startY: e.clientY,
            positions: groupIds.map((id) => {
                const n = nodes.find((x) => x.id === id);
                return { id, x: n?.pos_x || 0, y: n?.pos_y || 0 };
            }),
        });
    };

    // 拖拽输出点时，松手落在元素上（不要求落在输入圆点）也算连线
    const handleNodeMouseUp = (e, node) => {
        if (node.node_type === 'input') return;
        const fromId = dragConnRef.current?.nodeId;
        if (!fromId || fromId === node.id) return;
        e.stopPropagation();
        tryAddEdge(fromId, { kind: 'output', index: dragConnRef.current?.fromIndex || 0 }, node.id, { kind: 'input', index: 0 });
        connHandledRef.current = true;
        setDragConn(null);
        setPreview(null);
        setDropHoverId(null);
    };

    // 把画布上的某个组件提取成一条独立记录（以该组件为根）
    const extractNodeAsRecord = useCallback(async (node) => {
        if (!node) return;
        try {
            const snapshot = JSON.parse(JSON.stringify(node.snapshot || {}));
            const nextName = `${snapshot.name || t('flowEditor.untitled')}${t('flowEditor.copiedName')}`;
            const res = await saveCommandRecord({
                id: undefined,
                name: nextName,
                category: snapshot.category || '',
                command_type: 'software',
                content_json: snapshot,
            });
            if (res?.success) {
                await fetchCommands?.();
                // 通知外层：这条是刚产生的新记录，需要打“新”标签并写入历史
                try {
                    window.dispatchEvent(new CustomEvent('bioslurm-record-extracted', {
                        detail: {
                            id: res?.id || null,
                            name: nextName,
                            isFlow: snapshot.kind === 'flow',
                        },
                    }));
                } catch { /* ignore */ }
            }
        } catch (err) {
            console.error('提取组件失败', err);
        }
    }, [saveCommandRecord, fetchCommands]);


    const getPath = (x1, y1, x2, y2) => {
        const dx = Math.abs(x2 - x1) * 0.5;
        return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
    };

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (!isActive) return;                       // 只有当前 tab 才响应
            const el = e.target;
            const tag = el?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || el?.isContentEditable) return;   // 正在输入时不响应

            if (e.key === 'Escape') {
                setArmedFrom(null);
                setDragConn(null);
                setPreview(null);
                return;
            }
            if (e.key === 'Delete' || e.key === 'Backspace') {
                if (selectedIds.length > 0 || selectedEdgeIds.length > 0) {
                    setPendingDelete({ type: 'selection', nodeIds: [...selectedIds], edgeIds: [...selectedEdgeIds] });
                    return;
                }
                if (selectedNodeId) {
                    setPendingDelete({ type: 'nodes', ids: [selectedNodeId] });
                    return;
                }
                if (selectedEdgeId) {
                    setPendingDelete({ type: 'edge', edgeId: selectedEdgeId });
                }
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [isActive, selectedNodeId, selectedEdgeId, selectedIds, selectedEdgeIds]);

    // 连线被删除后，清掉本地“当前选中连线”
    useEffect(() => {
        if (!activeEdgeId) return;
        if (!(edges || []).some((e) => e.id === activeEdgeId)) setActiveEdgeId(null);
    }, [edges, activeEdgeId]);

    useEffect(() => {
        if (!noteEditor) return undefined;
        const saveAndClose = () => {
            const id = noteEditor.nodeId;
            const value = String(noteEditor.value || '').slice(0, 1000);
            setNoteEditor(null);
            mapNodes((node) => node.id === id ? { ...node, snapshot: { ...(node.snapshot || {}), note: value } } : node);
        };
        const onDown = (e) => {
            if (noteRef.current && noteRef.current.contains(e.target)) return;
            saveAndClose();
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [noteEditor, mapNodes]);

    const handleViewportMouseDown = (e) => {
        // 点在线条（SVG 内容）上时不当作空白
        if (e.target && e.target.closest && e.target.closest('svg')) return;
        const isBlank = e.target === e.currentTarget || e.target === canvasRef.current;
        if (!isBlank) return;

        const wantsMarquee = e.button === 0 && e.shiftKey;

        if (!wantsMarquee) {
            // 空白处左键 / 中键 = 拖拽画布（并清掉选择、收起浮窗）
            if (e.button === 0 || e.button === 1) {
                e.preventDefault();
                const el = scrollRef.current;
                if (!el) return;
                setPanning({ startX: e.clientX, startY: e.clientY, left: el.scrollLeft, top: el.scrollTop });
                setSelectedIds([]);
                setSelectedEdgeIds([]);
                setActiveEdgeId(null);
                setArmedFrom(null);
                clearSelection();
                setIoPanel(null);
                setMenu(null);
            }
            return;
        }

        const p = toCanvasPoint(e.clientX, e.clientY);
        setMarquee({ x1: p.x, y1: p.y, x2: p.x, y2: p.y });
        setSelectedIds([]);
        setSelectedEdgeIds([]);
        setActiveEdgeId(null);
        setArmedFrom(null);
        clearSelection();
        setIoPanel(null);
        setMenu(null);
        setDragging(true);

        let frame = 0;
        let latestPoint = null;
        const flushMarquee = () => {
            frame = 0;
            if (!latestPoint) return;
            const { x, y } = latestPoint;
            setMarquee((m) => (m ? { ...m, x2: x, y2: y } : m));
        };
        const onMove = (ev) => {
            latestPoint = toCanvasPoint(ev.clientX, ev.clientY);
            if (!frame) frame = requestAnimationFrame(flushMarquee);
        };
        const onUp = (ev) => {
            if (frame) {
                cancelAnimationFrame(frame);
                frame = 0;
            }
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setDragging(false);

            const q = toCanvasPoint(ev.clientX, ev.clientY);
            const x1 = Math.min(p.x, q.x);
            const x2 = Math.max(p.x, q.x);
            const y1 = Math.min(p.y, q.y);
            const y2 = Math.max(p.y, q.y);
            setMarquee(null);

            if (Math.abs(x2 - x1) < 3 && Math.abs(y2 - y1) < 3) return;   // 只是点了一下空白

            const hits = (nodes || []).filter((n) => {
                const nx1 = n.pos_x || 0;
                const ny1 = n.pos_y || 0;
                return nx1 < x2 && nx1 + NODE_W > x1 && ny1 < y2 && ny1 + NODE_H > y1;
            }).map((n) => n.id);

            const edgeHits = (edges || []).filter((e) => {
                const a = nodeMap.get(e.from_node_id);
                const b = nodeMap.get(e.to_node_id);
                if (!a || !b) return false;
                const mx = ((a.pos_x || 0) + (b.pos_x || 0) + NODE_W) / 2;
                const my = ((a.pos_y || 0) + (b.pos_y || 0) + NODE_H) / 2;
                return mx >= x1 && mx <= x2 && my >= y1 && my <= y2;
            }).map((e) => e.id);

            setSelectedIds(hits);
            setSelectedEdgeIds(edgeHits);
            if (hits.length === 1) setSelectedNode(hits[0]);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const openParserPanel = useCallback((node, x, y) => {
        const inputEdge = (edges || []).find((e) => e.to_node_id === node.id);
        setIoPanel((cur) => (
            cur && cur.mode === 'extractor' && cur.nodeId === node.id
                ? null
                : {
                    mode: 'extractor',
                    nodeId: node.id,
                    sourceNodeId: inputEdge?.from_node_id || null,
                    x,
                    y,
                }
        ));
    }, [edges]);

    const openBranchMergePanel = useCallback((node, x, y) => {
        setIoPanel((cur) => (
            cur && cur.mode === 'branch-merge' && cur.nodeId === node.id
                ? null
                : { mode: 'branch-merge', nodeId: node.id, x, y }
        ));
    }, []);

    const openNodeEditor = useCallback((node) => {
        if (!node?.id) return;
        if (!rootFlowId && !onOpenChild) return;
        if (isBranchNode(node) && branchKindOf(node) === 'route_merge') {
            openBranchMergePanel(node, Math.max(20, window.innerWidth / 2 - 180), Math.max(20, window.innerHeight / 2 - 60));
            return;
        }
        if (deriveNodeKind(node) === 'extractor' || isBranchNode(node)) {
            openParserPanel(node, Math.max(20, window.innerWidth / 2 - 410), Math.max(20, window.innerHeight / 2 - 260));
            return;
        }
        const detail = {
            nodeId: node.id,
            rootFlowId,
            kind: deriveNodeKind(node),
        };
        if (onOpenChild) {
            onOpenChild(detail, node);
            return;
        }
        window.dispatchEvent(new CustomEvent('bioslurm-workspace-open-child', { detail }));
    }, [rootFlowId, openParserPanel, openBranchMergePanel, onOpenChild]);

    // 第二排空白处单击：等 220ms 确认不是双击，再打开“输入 + 输出”
    // 第二排双击：打开输入/输出属性浮窗
    const handleRow2Click = useCallback((e, node) => {
        e.stopPropagation();
        nodeMovedRef.current = false;   // 双击本身就是要打开浮窗，清掉上一次拖拽的残留标记
        if (isBranchNode(node) && branchKindOf(node) === 'route_merge') {
            openBranchMergePanel(node, e.clientX, e.clientY);
            return;
        }
        if (deriveNodeKind(node) === 'extractor' || isBranchNode(node)) {
            openParserPanel(node, e.clientX, e.clientY);
            return;
        }
        // 已经显示这个元素的信息 → 再双击就关掉
        setIoPanel((cur) => (
            cur && cur.mode === 'node' && cur.nodeId === node.id
                ? null
                : { mode: 'node', nodeId: node.id, x: e.clientX, y: e.clientY }
        ));
    }, [openParserPanel, openBranchMergePanel]);

    const handleNodeContextMenu = useCallback((e, node) => {
        e.preventDefault();
        e.stopPropagation();
        if (armedRef.current) {
            setArmedFrom(null);
            return;
        }
        if (node.node_type === 'input') {
            setMenu({ type: 'input-node', nodeId: node.id, x: e.clientX, y: e.clientY });
            return;
        }
        if (node.node_type === 'output') {
            setMenu({ type: 'output-node', nodeId: node.id, x: e.clientX, y: e.clientY });
            return;
        }
        if (isBranchNode(node) && branchKindOf(node) === 'route_merge') {
            setSelectedIds([node.id]);
            setSelectedNode(node.id);
            setMenu({ type: 'branch', nodeId: node.id, x: e.clientX, y: e.clientY });
            return;
        }
        if (node.node_type === 'extractor' || isBranchNode(node)) {
            setSelectedIds([node.id]);
            setSelectedNode(node.id);
            setMenu({ type: 'extractor', nodeId: node.id, x: e.clientX, y: e.clientY });
            return;
        }
        const isMulti = (selectedIds.length > 1 && selectedIds.includes(node.id)) || selectedEdgeIds.length > 0;
        if (isMulti) {
            setMenu({ type: 'selection', x: e.clientX, y: e.clientY });
            return;
        }
        setSelectedIds([node.id]);
        setSelectedNode(node.id);
        setMenu({ type: 'node', nodeId: node.id, x: e.clientX, y: e.clientY });
    }, [setSelectedNode, selectedIds]);

    // 一次遍历汇总：每条连线的对应数量、每个节点被占用的输入、每个输出被引用次数、输入被哪些连线占用
    const EMPTY_SET = useMemo(() => new Set(), []);
    const EMPTY_MAP = useMemo(() => new Map(), []);

    // 解析器必须有输入连线；输入线被删除（或上游节点被删除）时，
    // 清掉解析器参数配置和输出参数，避免留下孤立规则。
    useEffect(() => {
        const connected = new Set((edges || []).filter((e) => e.to_node_id).map((e) => e.to_node_id));
        const orphaned = (nodes || []).filter((n) => n?.node_type === 'extractor'
            && !connected.has(n.id)
            && (n.snapshot?.extractor || (n.snapshot?.outputList || []).length > 0));
        if (orphaned.length === 0) return;
        const ids = new Set(orphaned.map((n) => n.id));
        mapNodes((n) => {
            if (!ids.has(n.id)) return n;
            return {
                ...n,
                snapshot: {
                    ...n.snapshot,
                    extractor: null,
                    outputList: [],
                },
            };
        });
    }, [nodes, edges, mapNodes]);

    const edgeAgg = useMemo(() => {
        const counts = new Map();          // edgeId -> 对应数量
        const usedInputs = new Map();      // nodeId -> Set(index)
        const outputCounts = new Map();    // nodeId -> Map(index -> 次数)
        const inputUsers = new Map();      // nodeId -> Map(index -> Set(edgeKey))

        (edges || []).forEach((e) => {
            const key = makeEdgeKey(e.from_node_id, e.to_node_id);
            const mapping = edgeMeta?.[key]?.mapping || [];
            const fromNode = nodeMap.get(e.from_node_id);
            const toNode = nodeMap.get(e.to_node_id);
            const fromList = outputSlotsOf(fromNode, flowInputList);
            const toList = inputSlotsOf(toNode, flowOutputList);
            let validCount = 0;

            mapping.forEach((m) => {
                const fromIdx = mappingSlotIndex(m, 'from', fromList);
                const toIdx = mappingSlotIndex(m, 'to', toList);
                if (fromIdx >= 0 && toIdx >= 0) validCount += 1;
                if (fromIdx >= 0) {
                    if (!outputCounts.has(e.from_node_id)) outputCounts.set(e.from_node_id, new Map());
                    const om = outputCounts.get(e.from_node_id);
                    om.set(fromIdx, (om.get(fromIdx) || 0) + 1);
                }
                if (toIdx >= 0) {
                    if (!usedInputs.has(e.to_node_id)) usedInputs.set(e.to_node_id, new Set());
                    usedInputs.get(e.to_node_id).add(toIdx);

                    if (!inputUsers.has(e.to_node_id)) inputUsers.set(e.to_node_id, new Map());
                    const im = inputUsers.get(e.to_node_id);
                    if (!im.has(toIdx)) im.set(toIdx, new Set());
                    im.get(toIdx).add(key);
                }
            });
            counts.set(e.id, validCount);
        });

        return { counts, usedInputs, outputCounts, inputUsers };
    }, [edges, edgeMeta, nodeMap, flowInputList, flowOutputList]);

    // 分歧汇合入线的整组校验：分歧必选且不能重复，映射数量必须相同且大于 0。
    const routeMergeValidation = useMemo(() => {
        const result = new Map();
        const options = routeMergeBranchOptions(nodes);
        (nodes || []).forEach((mergeNode) => {
            if (!isBranchNode(mergeNode) || branchKindOf(mergeNode) !== 'route_merge') return;
            const incoming = (edges || []).filter((edge) => edge.to_node_id === mergeNode.id);
            if (incoming.length === 0) return;
            const outputEdge = (edges || []).find((edge) => edge.from_node_id === mergeNode.id);
            const downstream = outputEdge ? nodeMap.get(outputEdge.to_node_id) : null;
            const keys = incoming.map((edge) => String(edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)]?.branchKey || ''));
            const counts = incoming.map((edge) => {
                const source = nodeMap.get(edge.from_node_id);
                const target = nodeMap.get(edge.to_node_id);
                const direct = isBranchNode(source) && branchKindOf(source) === 'route_split'
                    && isBranchNode(target) && branchKindOf(target) === 'route_merge';
                const splitInputEdge = direct ? (edges || []).find((item) => item.to_node_id === source.id) : null;
                const effectiveSource = direct && splitInputEdge ? nodeMap.get(splitInputEdge.from_node_id) : source;
                return edgeMappingCount(edge, effectiveSource, downstream, edgeMeta, flowInputList, flowOutputList);
            });
            const targetSlots = inputSlotsOf(downstream, flowOutputList);
            const targetIndices = incoming.map((edge) => {
                const meta = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)];
                return [...new Set((meta?.mapping || [])
                    .map((item) => mappingSlotIndex(item, 'to', targetSlots))
                    .filter((index) => index >= 0))].sort((a, b) => a - b);
            });
            const requiredSlots = (mergeNode.snapshot?.inputList || []).map((slot) => slot?.slotId).filter(Boolean);
            const mappedSlots = new Set(incoming.flatMap((edge) => (edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)]?.mapping || [])
                .map((item) => item?.toSlotId).filter(Boolean)));
            const invalid = requiredSlots.length > 0 && requiredSlots.some((slotId) => !mappedSlots.has(slotId));
            const targetCounts = new Map();
            if (!invalid) {
                targetIndices[0].forEach((index) => targetCounts.set(index, incoming.length));
            }
            result.set(mergeNode.id, {
                invalid,
                counts,
                targetNodeId: downstream?.id || null,
                targetCounts,
            });
        });
        return result;
    }, [nodes, edges, edgeMeta, nodeMap, flowInputList, flowOutputList]);

    // 校验通过的分歧汇合，其下游目标输入会得到每个入线各一个对号。
        useEffect(() => {
        if (!onValidationChange) return;
        const issues = [];
        routeMergeValidation.forEach((state, nodeId) => {
            if (!state.invalid) return;
            const node = nodeMap.get(nodeId);
            issues.push({ key: `merge:${nodeId}`, name: node?.snapshot?.name || nodeId });
        });
        onValidationChange(issues);
    }, [routeMergeValidation, nodeMap, onValidationChange]);

const mergeTargetChecks = useMemo(() => {
        const result = new Map();
        routeMergeValidation.forEach((state) => {
            if (state.invalid || !state.targetNodeId || !state.targetCounts?.size) return;
            const prev = result.get(state.targetNodeId) || new Map();
            state.targetCounts.forEach((count, index) => {
                prev.set(index, Math.max(prev.get(index) || 0, count));
            });
            result.set(state.targetNodeId, prev);
        });
        return result;
    }, [routeMergeValidation]);

    // 所有虚线映射实际落到哪个目标输入，供普通实线属性判断占用。
    const dashedTargetUsage = useMemo(() => {
        const result = new Map();
        (edges || []).forEach((edge) => {
            const from = nodeMap.get(edge.from_node_id);
            const to = nodeMap.get(edge.to_node_id);
            const isDashed = (isBranchNode(from) && branchKindOf(from) === 'route_split')
                || (isBranchNode(to) && branchKindOf(to) === 'route_merge');
            if (!isDashed) return;
            const target = (isBranchNode(to) && branchKindOf(to) === 'route_merge')
                ? nodeMap.get((edges || []).find((item) => item.from_node_id === to.id)?.to_node_id)
                : to;
            if (!target) return;
            const targetSlots = inputSlotsOf(target, flowOutputList);
            const meta = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)];
            const used = result.get(target.id) || new Set();
            (meta?.mapping || []).forEach((item) => {
                const index = mappingSlotIndex(item, 'to', targetSlots);
                if (index >= 0) used.add(index);
            });
            if (used.size > 0) result.set(target.id, used);
        });
        return result;
    }, [edges, edgeMeta, nodeMap, flowOutputList]);

    const ox = canvas.ox;
    const oy = canvas.oy;

    // 浮窗数据
    const panelNodeRaw = ioPanel?.nodeId ? (nodeMap.get(ioPanel.nodeId) || null) : null;

    // 浮窗挂到编辑器窗口根节点：可以盖住左侧素材库和右侧属性栏，
    // 同时绝对定位会跟随编辑器拖动，不会出现 fixed + transform 的弹回。
    const [portalEl, setPortalEl] = useState(null);
    useEffect(() => {
        const el = containerRef.current;
        const host = (el && el.closest && el.closest('[data-editor-window]')) || el || null;
        setPortalEl(host);
    }, []);

    // 占位符选择：稳定的回调，避免每次画布重渲染都重新创建
    const handlePlaceholderOverride = useCallback((name, value, mode) => {
        if (!panelNodeRaw) return;
        const cur = panelNodeRaw.overrides?.placeholders || {};
        const modes = panelNodeRaw.overrides?.placeholderModes || {};
        const patch = { placeholders: { ...cur, [name]: value } };
        if (mode) patch.placeholderModes = { ...modes, [name]: mode };
        // 只写当前 flow 的节点 overrides，不影响子组件自身内容
        updateNodeOverrides(panelNodeRaw.id, patch);
    }, [panelNodeRaw, updateNodeOverrides]);

    const panelOutputSourceCounts = useMemo(() => {
        const counts = new Map();
        if (!panelNodeRaw || panelNodeRaw.node_type !== 'output') return counts;
        for (const e of edges || []) {
            if (e.to_node_id !== panelNodeRaw.id) continue;
            const meta = edgeMeta?.[makeEdgeKey(e.from_node_id, e.to_node_id)];
            for (const m of meta?.mapping || []) {
                const idx = mappingSlotIndex(m, 'to', flowOutputList);
                if (idx >= 0) counts.set(idx, (counts.get(idx) || 0) + 1);
            }
        }
        return counts;
    }, [panelNodeRaw, edges, edgeMeta, flowOutputList]);

    const outputUsedAnywhere = useMemo(() => {
        const set = new Set();
        for (const e of edges || []) {
            const toNode = nodeMap.get(e.to_node_id);
            if (!toNode || toNode.node_type !== 'output') continue;
            const meta = edgeMeta?.[makeEdgeKey(e.from_node_id, e.to_node_id)];
            for (const m of meta?.mapping || []) {
                const idx = mappingSlotIndex(m, 'to', flowOutputList);
                if (idx >= 0) set.add(idx);
            }
        }
        return set;
    }, [edges, edgeMeta, nodeMap, flowOutputList]);

    // 整个流程里，每个 flow 输入项被所有输入组件引用的总次数
    const inputTotalCounts = useMemo(() => {
        const counts = new Map();
        for (const e of edges || []) {
            const fromNode = nodeMap.get(e.from_node_id);
            if (!fromNode || fromNode.node_type !== 'input') continue;
            const meta = edgeMeta?.[makeEdgeKey(e.from_node_id, e.to_node_id)];
            for (const m of meta?.mapping || []) {
                const idx = mappingSlotIndex(m, 'from', flowInputList);
                if (idx >= 0) counts.set(idx, (counts.get(idx) || 0) + 1);
            }
        }
        return counts;
    }, [edges, edgeMeta, nodeMap, flowInputList]);

    const panelNode = panelNodeRaw?.node_type === 'input'
        ? { ...panelNodeRaw, snapshot: { ...panelNodeRaw.snapshot, inputList: flowInputList } }
        : panelNodeRaw?.node_type === 'output'
            ? { ...panelNodeRaw, snapshot: { ...panelNodeRaw.snapshot, outputList: flowOutputList } }
            : panelNodeRaw;
    const panelEdge = ioPanel?.edgeId ? (edges.find(e => e.id === ioPanel.edgeId) || null) : null;

    // 目标节点上已被“其它连线”占用的输入下标（这条连线自己配的不算）
    const blockedInB = useMemo(() => {
        const set = new Set();
        const targetId = panelEdge?.to_node_id;
        if (!panelEdge || !targetId) return set;
        const targetNodeRaw = nodeMap.get(targetId);
        if (isBranchNode(targetNodeRaw) && branchKindOf(targetNodeRaw) === 'route_merge') return set;
        (dashedTargetUsage.get(targetId) || []).forEach((index) => set.add(index));
        for (const e of edges || []) {
            if (!e || e.id === panelEdge.id) continue;
            if (e.to_node_id !== targetId) continue;
            const meta = edgeMeta && edgeMeta[makeEdgeKey(e.from_node_id, e.to_node_id)];
            const targetNode = nodeMap.get(targetId);
            const targetSlots = inputSlotsOf(targetNode, flowOutputList);
            for (const m of (meta && meta.mapping) || []) {
                const idx = mappingSlotIndex(m, 'to', targetSlots);
                if (idx >= 0) set.add(idx);
            }
        }
        return set;
    }, [edges, edgeMeta, panelEdge, nodeMap, flowOutputList, dashedTargetUsage]);

    const panelEdgeSourceRaw = panelEdge ? (nodeMap.get(panelEdge.from_node_id) || null) : null;
    const panelRouteSplitInputEdge = (panelEdgeSourceRaw && isBranchNode(panelEdgeSourceRaw) && branchKindOf(panelEdgeSourceRaw) === 'route_split')
        ? (edges || []).find((edge) => edge.to_node_id === panelEdgeSourceRaw.id)
        : null;
    const panelFromNodeRaw = panelRouteSplitInputEdge
        ? (nodeMap.get(panelRouteSplitInputEdge.from_node_id) || null)
        : panelEdgeSourceRaw;
    const panelFromNode = panelFromNodeRaw?.node_type === 'input'
        ? { ...panelFromNodeRaw, snapshot: { ...panelFromNodeRaw.snapshot, inputList: flowInputList } }
        : panelFromNodeRaw;
    const extractorSourceNodeRaw = ioPanel?.sourceNodeId ? (nodeMap.get(ioPanel.sourceNodeId) || null) : null;
    const extractorSourceNode = extractorSourceNodeRaw?.node_type === 'input'
        ? { ...extractorSourceNodeRaw, snapshot: { ...extractorSourceNodeRaw.snapshot, inputList: flowInputList } }
        : extractorSourceNodeRaw;
    const panelToNodeOriginal = panelEdge ? (nodeMap.get(panelEdge.to_node_id) || null) : null;
    const panelToNodeRaw = panelToNodeOriginal;
    const panelToNode = panelToNodeRaw?.node_type === 'output'
        ? { ...panelToNodeRaw, snapshot: { ...panelToNodeRaw.snapshot, outputList: flowOutputList } }
        : panelToNodeRaw;
    // 浮窗里的对应关系 / 行顺序，按连线持久化（from::to）
    const panelEdgeKey = panelEdge ? makeEdgeKey(panelEdge.from_node_id, panelEdge.to_node_id) : null;
    const panelMeta = panelEdgeKey ? (edgeMeta?.[panelEdgeKey] || {}) : {};
    const panelRouteSplitNode = (panelEdgeSourceRaw && isBranchNode(panelEdgeSourceRaw) && branchKindOf(panelEdgeSourceRaw) === 'route_split')
        ? panelEdgeSourceRaw
        : null;
    const panelBranchOptions = panelRouteSplitNode ? routeBranchOptions(panelRouteSplitNode) : [];
    const panelBranchNo = panelRouteSplitNode
        ? Number(panelMeta?.branchNo || (panelEdge?.from_slot?.index != null ? Number(panelEdge.from_slot.index) + 1 : 0))
        : 0;
    const panelBranchInvalid = !!panelRouteSplitNode && (!panelBranchNo || !panelBranchOptions.some((option) => option.value === panelBranchNo));
    const panelRouteMergeNode = (panelToNodeOriginal && isBranchNode(panelToNodeOriginal) && branchKindOf(panelToNodeOriginal) === 'route_merge')
        ? panelToNodeOriginal
        : null;
    const panelMergeOptions = panelRouteMergeNode ? routeMergeBranchOptions(nodes) : [];
    const panelMergeBranchKey = panelRouteMergeNode ? String(panelMeta?.branchKey || '') : '';
    const panelMergeConflict = panelRouteMergeNode && !!panelMergeBranchKey && (edges || []).some((other) => (
        other.id !== panelEdge?.id
        && other.to_node_id === panelEdge?.to_node_id
        && String(edgeMeta?.[makeEdgeKey(other.from_node_id, other.to_node_id)]?.branchKey || '') === panelMergeBranchKey
    ));
    const panelMergeInvalid = !!panelRouteMergeNode && panelMergeConflict;
    const panelDirectRoute = false;
    const panelDirectIncomingEdge = panelDirectRoute
        ? (edges || []).find((edge) => edge.to_node_id === panelRouteSplitNode.id)
        : null;
    const panelDirectOutgoingEdge = panelDirectRoute
        ? (edges || []).find((edge) => edge.from_node_id === panelRouteMergeNode.id)
        : null;
    const panelDirectFromNode = panelDirectIncomingEdge ? nodeMap.get(panelDirectIncomingEdge.from_node_id) : null;
    const panelDirectToNode = panelDirectOutgoingEdge ? nodeMap.get(panelDirectOutgoingEdge.to_node_id) : null;
    const panelDirectFromLabel = panelDirectFromNode?.node_type === 'input'
        ? t('flowIOSlotsExtra.inputLabel')
        : (panelDirectFromNode?.snapshot?.name || 'A');
    const panelDirectToLabel = panelDirectToNode?.node_type === 'output'
        ? t('flowIOSlotsExtra.outputLabel')
        : (panelDirectToNode?.snapshot?.name || 'B');
    const panelViaNode = panelRouteSplitNode || null;
    const panelBranchSelect = panelRouteSplitNode ? {
        options: panelBranchOptions,
        value: panelBranchNo || '',
        invalid: panelBranchInvalid,
        onChange: (value) => {
            if (!panelEdgeKey) return;
            const next = Number(value) || 0;
            const branchKey = next ? `${panelRouteSplitNode.id}:${next}` : panelMeta.branchKey;
            updateEdgeMeta(panelEdgeKey, { ...panelMeta, branchNo: next || undefined, branchKey });
        },
    } : null;
    const panelFromSlots = panelDirectRoute
        ? ((panelDirectFromNode?.node_type === 'input' && (flowInputList || []).length === 0)
            ? [{ slotId: '__direct_input__', name: t('flowIOSlotsExtra.inputLabel'), type: 'literal', shape: 'path' }]
            : outputSlotsOf(panelDirectFromNode, flowInputList))
        : (panelEdge ? outputSlotsOf(panelFromNode, flowInputList) : inputSlotsOf(panelNode, flowOutputList));
    const panelToSlots = panelDirectRoute
        ? inputSlotsOf(panelDirectToNode, flowOutputList)
        : (panelEdge ? inputSlotsOf(panelToNode, flowOutputList) : outputSlotsOf(panelNode, flowInputList));
    const panelMetaUi = useMemo(() => {
        const mapping = (panelMeta.mapping || [])
            .map((m) => ({
                ...m,
                from: mappingSlotIndex(m, 'from', panelFromSlots),
                to: mappingSlotIndex(m, 'to', panelToSlots),
            }))
            .filter((m) => m.from >= 0 && m.to >= 0);
        return { ...panelMeta, mapping };
    }, [panelMeta, panelFromSlots, panelToSlots]);
    useEffect(() => {
        if (!panelDirectRoute || !panelEdgeKey) return;
        const mapping = panelMeta?.mapping || [];
        const branchNo = Number(panelMeta?.branchNo) || 0;
        const needMapping = mapping.length === 0;
        const needBranchKey = branchNo > 0 && !panelMeta?.branchKey;
        if (!needMapping && !needBranchKey) return;
        const fromSlotId = panelFromSlots[0]?.slotId;
        const toSlotId = panelToSlots[0]?.slotId;
        const branchKey = branchNo ? `${panelRouteSplitNode.id}:${branchNo}` : panelMeta?.branchKey;
        if (!fromSlotId || !toSlotId) return;
        updateEdgeMeta(panelEdgeKey, { ...panelMeta, passthrough: true, branchKey, mapping: needMapping ? [{ fromSlotId, toSlotId }] : mapping });
    }, [panelDirectRoute, panelEdgeKey]);

    // 当前浮窗节点：哪些输入已被连线、每个输出被使用了几次
    const panelUsage = useMemo(() => {
        if (!panelNode) return { usedInputs: EMPTY_SET, outputCounts: EMPTY_MAP };
        return {
            usedInputs: edgeAgg.usedInputs.get(panelNode.id) || EMPTY_SET,
            outputCounts: edgeAgg.outputCounts.get(panelNode.id) || EMPTY_MAP,
        };
    }, [edgeAgg, panelNode, EMPTY_SET, EMPTY_MAP]);

    const blockedB = useMemo(() => {
        const set = new Set();
        if (!panelEdge) return set;

        // 目标是输出组件：整个流程的输出列表只能被用一次（跨所有输出组件）
        const edgeIsDashed = (edge) => {
            const from = nodeMap.get(edge.from_node_id);
            const to = nodeMap.get(edge.to_node_id);
            return (isBranchNode(from) && branchKindOf(from) === 'route_split')
                || (isBranchNode(to) && branchKindOf(to) === 'route_merge');
        };
        const targetNode = panelViaNode ? panelToNode : nodeMap.get(panelEdge.to_node_id);
        if (!targetNode) return set;
        if (isBranchNode(targetNode) && branchKindOf(targetNode) === 'route_merge') return set;
        const targetId = targetNode.id;
        if (targetNode && targetNode.node_type === 'output') {
            for (const e of edges || []) {
                if (e.id === panelEdge.id) continue;
                if (panelViaNode && edgeIsDashed(e)) continue;
                const toNode = nodeMap.get(e.to_node_id);
                if (!toNode || toNode.node_type !== 'output') continue;
                const meta = edgeMeta?.[makeEdgeKey(e.from_node_id, e.to_node_id)];
                for (const m of meta?.mapping || []) {
                    const idx = mappingSlotIndex(m, 'to', flowOutputList);
                    if (idx >= 0) set.add(idx);
                }
            }
            return set;
        }

        if (panelViaNode) {
            const targetSlots = inputSlotsOf(targetNode, flowOutputList);
            for (const e of edges || []) {
                if (e.id === panelEdge.id) continue;
                if (e.to_node_id !== targetId) continue;
                if (edgeIsDashed(e)) continue;
                const meta = edgeMeta?.[makeEdgeKey(e.from_node_id, e.to_node_id)];
                for (const m of meta?.mapping || []) {
                    const idx = mappingSlotIndex(m, 'to', targetSlots);
                    if (idx >= 0) set.add(idx);
                }
            }
            return set;
        }

        const users = edgeAgg.inputUsers.get(targetId);
        if (!users) return set;
        users.forEach((keys, idx) => {
            let usedByOther = false;
            keys.forEach((k) => { if (k !== panelEdgeKey) usedByOther = true; });
            if (usedByOther) set.add(idx);
        });
        return set;
    }, [edgeAgg, panelEdge, panelEdgeKey, panelViaNode, panelToNode, edges, edgeMeta, nodeMap, flowOutputList]);

    const mergePanelInfo = useMemo(() => {
        if (ioPanel?.mode !== 'branch-merge') return null;
        const node = nodeMap.get(ioPanel.nodeId);
        if (!node || !isBranchNode(node) || branchKindOf(node) !== 'route_merge') return null;
        const keys = inputSlotsOf(node, flowOutputList);
        const incoming = (edges || [])
            .filter((edge) => edge.to_node_id === node.id)
            .map((edge) => {
                const meta = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)] || {};
                const mapped = new Set((meta.mapping || [])
                    .map((item) => mappingSlotIndex(item, 'to', keys))
                    .filter((index) => index >= 0)
                    .map((index) => keys[index]?.slotId || keys[index]?.name));
                const source = nodeMap.get(edge.from_node_id);
                return {
                    edgeId: edge.id,
                    label: source?.snapshot?.name || source?.snapshot?.command || source?.id || '',
                    mapped,
                    complete: keys.length > 0 && keys.every((key) => mapped.has(key.slotId || key.name)),
                };
            });
        const keyInfo = keys.map((key) => ({
            ...key,
            complete: incoming.length > 0 && incoming.every((item) => item.mapped.has(key.slotId || key.name)),
        }));
        return { keys: keyInfo, incoming };
    }, [ioPanel, nodeMap, edges, edgeMeta, flowOutputList]);

    return (
        <div
            ref={containerRef}
            className="flex-1 relative overflow-hidden bg-[#fafafa] min-w-0"
            style={{
                backgroundColor: bgColor,
                ...(showGrid ? {
                    backgroundImage: `radial-gradient(${gridColor} ${gridDot}px, transparent ${gridDot}px)`,
                    backgroundSize: `${gridSize}px ${gridSize}px`,
                } : {}),
            }}
        >
            {/* 缩放工具条 */}
            <div
                className="absolute top-2 right-5 z-30 flex items-center gap-1 bg-white/95 border border-[#d0d0d0] rounded shadow px-1 py-0.5 select-none"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <button
                    onClick={() => setSettingsOpen((v) => !v)}
                    className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${settingsOpen ? 'bg-[#e6eefb] text-[#4a90d9]' : 'text-[#555] hover:bg-[#eee]'}`}
                    title={t('flowCanvas.canvasSettings')}
                >
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="12" cy="12" r="3.2" />
                        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1.08-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1.08 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                    </svg>
                </button>

                <div
                    className="relative"
                    onMouseEnter={() => setShortcutOpen(true)}
                    onMouseLeave={() => setShortcutOpen(false)}
                >
                    <button
                        className={`w-6 h-6 flex items-center justify-center rounded transition-colors ${shortcutOpen ? 'bg-[#e6eefb] text-[#4a90d9]' : 'text-[#555] hover:bg-[#eee]'}`}
                        title={t('flowCanvas.shortcuts')}
                    >
                        <KeyboardIcon className="w-4 h-4" />
                    </button>

                    {shortcutOpen && (
                        <div
                            className="absolute top-7 right-0 w-[268px] bg-white border border-[#d0d0d0] rounded shadow-lg px-2 py-1.5 text-[11px] text-[#555]"
                            style={{ zIndex: 60 }}
                            onMouseDown={(e) => e.stopPropagation()}
                        >
                            {[
                                [t('flowCanvas.scDoubleNode'), t('flowCanvas.scDoubleNodeDesc')],
                                [t('flowCanvas.scRightEdit'), t('flowCanvas.scRightEditDesc')],
                                [t('flowCanvas.scDoubleIO'), t('flowCanvas.scDoubleIODesc')],
                                [t('flowCanvas.scDoubleEdge'), t('flowCanvas.scDoubleEdgeDesc')],
                                [t('flowCanvas.scClickEdge'), t('flowCanvas.scClickEdgeDesc')],
                                [t('flowCanvas.scRightDelete'), t('flowCanvas.scRightDeleteDesc')],
                                [t('flowCanvas.scDelete'), t('flowCanvas.scDeleteDesc')],
                                [t('flowCanvas.scBoxSelect'), t('flowCanvas.scBoxSelectDesc')],
                                [t('flowCanvas.leftDragPan'), t('flowCanvas.leftDragPanDesc')],
                                [t('flowCanvas.ctrlWheel'), t('flowCanvas.ctrlWheelDesc')],
                                [t('flowCanvas.escClose'), t('flowCanvas.escCloseDesc')],
                            ].map(([k, v]) => (
                                <div key={k} className="flex items-start justify-between gap-2 py-[3px]">
                                    <span className="text-[#666]">{k}</span>
                                    <span className="text-[#999] whitespace-nowrap">{v}</span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {runMode && (
                    <button
                        type="button"
                        onClick={() => setShowResources((value) => !value)}
                        className={`h-6 px-1.5 flex items-center gap-1 rounded text-[10px] transition-colors ${showResources ? 'text-[#2f6fd0] bg-[#e6eefb]' : 'text-[#999] hover:bg-[#eee]'}`}
                        title={showResources ? t('flowCanvasExtra.hideSlurm') : t('flowCanvasExtra.showSlurm')}
                    >
                        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                            {showResources ? (
                                <>
                                    <path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" />
                                    <circle cx="12" cy="12" r="2.8" />
                                </>
                            ) : (
                                <>
                                    <path d="M3 3l18 18" />
                                    <path d="M10.6 5.8A11.7 11.7 0 0 1 12 5.5c6.4 0 10 6.5 10 6.5a18.8 18.8 0 0 1-3.2 4.1M6.4 6.7C3.6 8.5 2 12 2 12s3.6 6.5 10 6.5c1.5 0 2.9-.4 4.1-1" />
                                </>
                            )}
                        </svg>
                        <span>Slurm</span>
                    </button>
                )}

                <div className="w-px h-4 bg-[#e0e0e0] mx-0.5" />

                <button
                    onClick={() => applyScale(scale - SCALE_STEP)}
                    disabled={scale <= MIN_SCALE}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#eee] text-[#555] disabled:opacity-40"
                    title={t('flowCanvasExtra.zoomOut')}
                >
                    −
                </button>
                <span className="w-10 text-center text-[11px] text-[#555] font-mono">
                    {Math.round(scale * 100)}%
                </span>
                <button
                    onClick={() => applyScale(scale + SCALE_STEP)}
                    disabled={scale >= MAX_SCALE}
                    className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#eee] text-[#555] disabled:opacity-40"
                    title={t('flowCanvasExtra.zoomIn')}
                >
                    ＋
                </button>
                <button
                    onClick={() => applyScale(1)}
                    className="px-2 h-6 flex items-center justify-center rounded hover:bg-[#eee] text-[11px] text-[#555]"
                    title={t('flowCanvasExtra.reset100')}
                >
                    {t('flowCanvasExtra.reset')}
                </button>
            </div>

            {resourceEditor && createPortal(
                <>
                    <div
                        className="fixed inset-0 z-[90001]"
                        onMouseDown={() => setResourceEditor(null)}
                    />
                    <div
                        className="fixed z-[90002] w-[250px] bg-white border border-[#c8c8c8] rounded-md shadow-xl px-3 py-2.5 text-[12px] text-[#444]"
                        style={{ left: Math.min(resourceEditor.x, window.innerWidth - 270), top: Math.min(resourceEditor.y + 8, window.innerHeight - 290) }}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between mb-2">
                            <span className="font-semibold text-[#333]">{t('flowCanvasExtra.nodeSlurmTitle')}</span>
                            <button type="button" onClick={() => setResourceEditor(null)} className="w-5 h-5 rounded text-[#999] hover:bg-[#eee]">×</button>
                        </div>
                        {!slurmMode && (
                            <div className="mb-2 text-[11px] leading-4 text-[#a66a12] bg-[#fff7e8] border border-[#f1d7ab] rounded px-2 py-1">
                                {t('flowCanvasExtra.slurmOnlyHint')}
                            </div>
                        )}
                        <div className="grid grid-cols-2 gap-2">
                            {[
                                ['cpu', t('flowCanvasExtra.cpu'), 'number'],
                                ['gpu', t('flowCanvasExtra.gpu'), 'number'],
                                ['memoryGb', t('flowCanvasExtra.memoryGb'), 'number'],
                                ['time', t('flowCanvasExtra.timeLimit'), 'text'],
                            ].map(([field, label, type]) => (
                                <label key={field} className="flex flex-col gap-0.5">
                                    <span className="text-[11px] text-[#777]">{label}</span>
                                    <input
                                        type={type}
                                        min={type === 'number' ? 0 : undefined}
                                        value={resourceEditor[field] ?? ''}
                                        onChange={(e) => setResourceEditor((prev) => ({ ...prev, [field]: e.target.value }))}
                                        className="h-[26px] px-1.5 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                    />
                                </label>
                            ))}
                        </div>
                        <label className="flex flex-col gap-0.5 mt-2">
                            <span className="text-[11px] text-[#777]">{t('flowCanvasExtra.partition')}</span>
                            <input
                                value={resourceEditor.partition || ''}
                                onChange={(e) => setResourceEditor((prev) => ({ ...prev, partition: e.target.value }))}
                                className="h-[26px] px-1.5 text-[12px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                            />
                        </label>
                        <div className="flex items-center justify-between gap-2 mt-3">
                            <button type="button" onClick={resetResourceEditor} className="px-2 h-[26px] text-[11px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:bg-[#f5f5f5]">{t('flowCanvasExtra.resetResource')}</button>
                            <button type="button" onClick={commitResourceEditor} className="px-3 h-[26px] text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8]">{t('flowCanvasExtra.applyResource')}</button>
                        </div>
                    </div>
                </>,
                document.body
            )}

            {settingsOpen && (
                <div
                    ref={settingsRef}
                    className="absolute top-11 right-5 z-40 w-[190px] bg-white border border-[#d0d0d0] rounded shadow-lg px-3 py-2 select-none"
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <label className="flex items-center gap-1.5 text-[12px] text-[#555] cursor-pointer">
                        <input
                            type="checkbox"
                            checked={showGrid}
                            onChange={(e) => setShowGrid(e.target.checked)}
                        />
                        {t('flowCanvasExtra.showStars')}
                    </label>

                    {showGrid && (
                        <>
                            <div className="mt-2">
                                <div className="flex items-center justify-between text-[11px] text-[#666]">
                                    <span>{t('flowCanvasExtra.starSpacing')}</span>
                                    <span className="font-mono text-[#888]">{gridSize}px</span>
                                </div>
                                <input
                                    type="range"
                                    min="8"
                                    max="96"
                                    step="1"
                                    value={gridSize}
                                    onChange={(e) => setGridSize(Number(e.target.value))}
                                    className="w-full mt-1 accent-[#4a90d9]"
                                />
                            </div>

                            <div className="mt-2">
                                <div className="flex items-center justify-between text-[11px] text-[#666]">
                                    <span>{t('flowCanvasExtra.starSize')}</span>
                                    <span className="font-mono text-[#888]">{gridDot}px</span>
                                </div>
                                <input
                                    type="range"
                                    min="1"
                                    max="10"
                                    step="0.5"
                                    value={gridDot}
                                    onChange={(e) => setGridDot(Number(e.target.value))}
                                    className="w-full mt-1 accent-[#4a90d9]"
                                />
                            </div>

                            <div className="mt-2 flex items-center justify-between text-[11px] text-[#666]">
                                <span>{t('flowCanvasExtra.starColor')}</span>
                                <input
                                    type="color"
                                    value={gridColor}
                                    onChange={(e) => setGridColor(e.target.value)}
                                    className="w-9 h-5 p-0 border border-[#d0d0d0] rounded bg-white cursor-pointer"
                                    title={t('flowCanvasExtra.starColor')}
                                />
                            </div>

                            <div className="mt-2 flex items-center justify-between text-[11px] text-[#666]">
                                <span>{t('flowCanvasExtra.bgColor')}</span>
                                <input
                                    type="color"
                                    value={bgColor}
                                    onChange={(e) => setBgColor(e.target.value)}
                                    className="w-9 h-5 p-0 border border-[#d0d0d0] rounded bg-white cursor-pointer"
                                    title={t('flowCanvasExtra.bgColor')}
                                />
                            </div>

                        </>
                    )}

                    <div className="mt-2 pt-1.5 border-t border-[#eee] flex justify-end">
                        <button
                            onClick={() => {
                                setShowGrid(true);
                                setGridSize(20);
                                setGridDot(1);
                                setGridColor(DEFAULT_VIEW.gridColor);
                                setBgColor(DEFAULT_VIEW.bgColor);
                            }}
                            className="px-2 py-0.5 text-[11px] rounded border border-[#d0d0d0] bg-white text-[#555] hover:bg-[#f0f0f0]"
                        >
                            {t('flowCanvasExtra.restoreDefault')}
                        </button>
                    </div>
                </div>
            )}

            {/* 滚动视口 */}
            <div
                ref={scrollRef}
                className="absolute inset-0 overflow-auto"
                style={{ cursor: panning ? 'grabbing' : 'default' }}
                onMouseDown={handleViewportMouseDown}
                onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
                onDrop={handleDrop}
            >
                <div style={{ width: canvas.w * scale, height: canvas.h * scale, position: 'relative' }}>
                    <div
                        ref={canvasRef}
                        className="absolute left-0 top-0"
                        style={{
                            width: canvas.w,
                            height: canvas.h,
                            transform: `scale(${scale})`,
                            transformOrigin: '0 0',
                        }}
                        onContextMenu={(e) => {
                            if (armedRef.current) {
                                e.preventDefault();
                                setArmedFrom(null);
                                return;
                            }
                            e.preventDefault();
                            e.stopPropagation();
                            const p = toCanvasPoint(e.clientX, e.clientY);
                            setMenu({ type: 'canvas', x: e.clientX, y: e.clientY, canvasX: p.x, canvasY: p.y });
                        }}
                    >
                        <svg
                            width={canvas.w}
                            height={canvas.h}
                            className="absolute left-0 top-0 pointer-events-none z-0"
                        >
                            <defs>
                                <marker id="edge-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#999" />
                                </marker>
                                <marker id="edge-arrow-sel" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                                    <path d="M 0 0 L 10 5 L 0 10 z" fill="#4a90d9" />
                                </marker>
                            </defs>
                            {edges.map(edge => {
                                const fromNode = nodeMap.get(edge.from_node_id);
                                const toNode = nodeMap.get(edge.to_node_id);
                                if (!fromNode || !toNode) return null;

                                const routeSplitEdge = isBranchNode(fromNode) && branchKindOf(fromNode) === 'route_split';
                                const routeMergeEdge = isBranchNode(toNode) && branchKindOf(toNode) === 'route_merge';
                                const edgeMetaEntry = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)] || {};
                                const metaBranchNo = Number(edgeMetaEntry.branchNo || 0);
                                const effectiveBranchNo = routeSplitEdge
                                    ? (metaBranchNo > 0 ? metaBranchNo : (edge.from_slot?.index != null ? Number(edge.from_slot.index) + 1 : 0))
                                    : 0;
                                const fromPortIndex = routeSplitEdge
                                    ? Math.max(0, effectiveBranchNo - 1)
                                    : (edge.from_slot?.index || 0);
                                const toPortIndex = 0;
                                const a = outDot(fromNode, fromPortIndex, branchPortCount(fromNode, edges, 'out'), edges);
                                const b = inDot(toNode, toPortIndex, branchPortCount(toNode, edges, 'in'), edges);
                                const x1 = a.x + ox;
                                const y1 = a.y + oy;
                                const x2 = b.x + ox;
                                const y2 = b.y + oy;
                                const isSelected = selectedEdgeId === edge.id
                                    || activeEdgeId === edge.id
                                    || selectedEdgeIds.includes(edge.id);
                                let linkCount = edgeAgg.counts.get(edge.id) || 0;
                                const midX = (x1 + x2) / 2;
                                const midY = (y1 + y2) / 2;
                                const branchDashed = (
                                    routeSplitEdge
                                    || routeMergeEdge
                                );
                                const branchOptions = routeSplitEdge ? routeBranchOptions(fromNode) : [];
                                const branchNo = routeSplitEdge ? effectiveBranchNo : 0;
                                const branchInvalid = routeSplitEdge && (!branchNo || !branchOptions.some((option) => option.value === branchNo));
                                const mergeOptions = routeMergeEdge ? routeMergeBranchOptions(nodes) : [];
                                const mergeHasKeys = routeMergeEdge && inputSlotsOf(toNode, flowOutputList).length > 0;
                                const mergeBranchKey = routeMergeEdge ? String(edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)]?.branchKey || '') : '';
                                const mergeConflict = routeMergeEdge && !mergeHasKeys && !!mergeBranchKey && (edges || []).some((other) => (
                                    other.id !== edge.id
                                    && other.to_node_id === edge.to_node_id
                                    && String(edgeMeta?.[makeEdgeKey(other.from_node_id, other.to_node_id)]?.branchKey || '') === mergeBranchKey
                                ));
                                const mergeInvalid = routeMergeEdge && !mergeHasKeys && !!mergeBranchKey && (mergeConflict || !mergeOptions.some((option) => option.value === mergeBranchKey));
                                const mergeGroupInvalid = routeMergeEdge && !mergeHasKeys ? !!routeMergeValidation.get(toNode?.id)?.invalid : false;
                                if (routeSplitEdge || routeMergeEdge) {
                                    const routeSplitInputEdge = routeSplitEdge
                                        ? (edges || []).find((item) => item.to_node_id === fromNode?.id)
                                        : null;
                                    const effectiveFrom = routeSplitInputEdge
                                        ? nodeMap.get(routeSplitInputEdge.from_node_id)
                                        : fromNode;
                                    const effectiveTo = toNode;
                                    const fromList = outputSlotsOf(effectiveFrom, flowInputList);
                                    const toList = inputSlotsOf(effectiveTo, flowOutputList);
                                    const edgeMappings = edgeMeta?.[makeEdgeKey(edge.from_node_id, edge.to_node_id)]?.mapping || [];
                                    linkCount = edgeMappings.filter((item) => (
                                        mappingSlotIndex(item, 'from', fromList) >= 0
                                        && mappingSlotIndex(item, 'to', toList) >= 0
                                    )).length;
                                }
                                const mergeIncomplete = (() => {
                                    if (!routeMergeEdge || !mergeHasKeys) return false;
                                    const keys = inputSlotsOf(toNode, flowOutputList);
                                    const ids = new Set((edgeMetaEntry.mapping || []).map((item) => item.toSlotId).filter(Boolean));
                                    return keys.some((key) => !ids.has(key.slotId || key.name));
                                })();
                                const branchInvalidEdge = branchInvalid || mergeInvalid || mergeGroupInvalid || mergeIncomplete;

                                return (
                                    <g key={edge.id}>
                                        <path
                                            d={getPath(x1, y1, x2, y2)}
                                            stroke="transparent"
                                            strokeWidth="12"
                                            fill="none"
                                            className="pointer-events-auto cursor-pointer"
                                            onMouseDown={(e) => {
                                                e.stopPropagation();
                                                if (!(e.ctrlKey || e.metaKey)) {
                                                    setActiveEdgeId(edge.id);
                                                    setSelectedEdge(edge.id);
                                                    setSelectedIds([]);
                                                    setSelectedEdgeIds([]);
                                                }
                                            }}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (e.ctrlKey || e.metaKey) {
                                                    setSelectedEdgeIds((prev) => (prev.includes(edge.id) ? prev.filter((x) => x !== edge.id) : [...prev, edge.id]));
                                                    return;
                                                }
                                                // 单击 = 简单选中
                                                setActiveEdgeId(edge.id);
                                                setSelectedEdge(edge.id);
                                                setSelectedIds([]);
                                                setSelectedEdgeIds([]);
                                            }}
                                            onDoubleClick={(e) => {
                                                e.stopPropagation();
                                                setActiveEdgeId(edge.id);
                                                setSelectedEdge(edge.id);
                                                setSelectedIds([]);
                                                setSelectedEdgeIds([]);
                                                const fromNode = nodeMap.get(edge.from_node_id);
                                                const toNode = nodeMap.get(edge.to_node_id);
                                                if (fromNode?.node_type === 'extractor') {
                                                    setIoPanel({ mode: 'edge', edgeId: edge.id, x: e.clientX, y: e.clientY });
                                                    return;
                                                }
                                                if (toNode?.node_type === 'extractor'
                                                    || (isBranchNode(toNode) && branchKindOf(toNode) === 'route_split')) {
                                                    setIoPanel({ mode: 'extractor-edge', edgeId: edge.id, x: e.clientX, y: e.clientY });
                                                    return;
                                                }
                                                // 已经显示这条连线的信息 → 再双击就关掉
                                                setIoPanel((cur) => (
                                                    cur && cur.mode === 'edge' && cur.edgeId === edge.id
                                                        ? null
                                                        : { mode: 'edge', edgeId: edge.id, x: e.clientX, y: e.clientY }
                                                ));
                                            }}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                if (selectedEdgeIds.includes(edge.id) || selectedIds.length > 0) {
                                                    setMenu({ type: 'selection', x: e.clientX, y: e.clientY });
                                                    return;
                                                }
                                                setSelectedEdge(edge.id);
                                                setMenu({
                                                    type: 'edge',
                                                    edgeId: edge.id,
                                                    fromId: edge.from_node_id,
                                                    toId: edge.to_node_id,
                                                    x: e.clientX,
                                                    y: e.clientY,
                                                });
                                            }}
                                        />
                                        <path
                                            d={getPath(x1, y1, x2, y2)}
                                            stroke={isSelected ? '#4a90d9' : (branchInvalidEdge ? '#d9534f' : '#999')}
                                            strokeWidth={isSelected ? 3 : 2}
                                            strokeDasharray={branchDashed ? '7,5' : undefined}
                                            fill="none"
                                        />
                                        {linkCount > 0 && (
                                            <g pointerEvents="none">
                                                <circle cx={midX} cy={midY} r="9" fill="#fff" stroke="#4a90d9" strokeWidth="1" />
                                                <text
                                                    x={midX}
                                                    y={midY + 3.5}
                                                    textAnchor="middle"
                                                    fontSize="10"
                                                    fill="#4a90d9"
                                                    fontWeight="600"
                                                >
                                                    {linkCount}
                                                </text>
                                            </g>
                                        )}
                                    </g>
                                );
                            })}

                            {preview && dragConn && (
                                <path
                                    d={getPath(dragConn.start.x + ox, dragConn.start.y + oy, preview.x + ox, preview.y + oy)}
                                    stroke="#4a90d9"
                                    strokeWidth="2"
                                    strokeDasharray="5,5"
                                    fill="none"
                                />
                            )}

                        </svg>

                        {marquee && (
                            <div
                                className="absolute border border-[#4a90d9] bg-[#4a90d9]/10 pointer-events-none"
                                style={{
                                    left: Math.min(marquee.x1, marquee.x2) + ox,
                                    top: Math.min(marquee.y1, marquee.y2) + oy,
                                    width: Math.abs(marquee.x2 - marquee.x1),
                                    height: Math.abs(marquee.y2 - marquee.y1),
                                }}
                            />
                        )}

                        {nodes.filter(n => n.node_type === 'input').map(node => (
                            <div
                                key={node.id}
                                data-node-id={node.id}
                                className={`absolute bg-white border-2 rounded-lg shadow-md flex flex-col select-none
                                    ${(selectedNodeId === node.id || selectedIds.includes(node.id)) ? 'border-[#4a90d9]' : 'border-[#8fb8e8]'}`}
                                style={{ left: (node.pos_x || 0) + ox, top: (node.pos_y || 0) + oy, width: INPUT_NODE_W, height: NODE_H, zIndex: zIndexById.get(node.id) || 10 }}
                                onMouseDown={(e) => handleNodeMouseDown(e, node)}
                                onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setIoPanel((cur) => (
                                        cur && cur.mode === 'input-source' && cur.nodeId === node.id
                                            ? null
                                            : { mode: 'input-source', nodeId: node.id, x: e.clientX, y: e.clientY }
                                    ));
                                }}
                                onContextMenu={(e) => handleNodeContextMenu(e, node)}
                            >
                                <div className="flex-1 min-h-0 flex items-center justify-center rounded-t-[6px] bg-[#669999] text-white text-[13px] font-semibold">
                                    {t('flowCanvasExtra.wholeInput')}
                                </div>
                                <div
                                    className="flex items-center justify-end px-[6px] border-t border-[#e5e5e5] bg-white rounded-b-[6px] cursor-pointer"
                                    style={{ height: ROW2_H }}
                                >
                                    <span
                                        className={`w-3 h-3 rounded-full cursor-crosshair border ${(dragConn && dragConn.nodeId === node.id) || armedFrom === node.id
                                            ? 'bg-[#4a90d9] border-[#2d6bb3] ring-2 ring-[#4a90d9]/30'
                                            : 'bg-blue-300 border-blue-500'}`}
                                        title={t('flowCanvasExtra.wholeInputTitle')}
                                        onMouseDown={(e) => handleOutputMouseDown(e, node)}
                                        onClick={(e) => e.stopPropagation()}
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setMenu({ type: 'port', nodeId: node.id, port: 'out', x: e.clientX, y: e.clientY });
                                        }}
                                    />
                                </div>
                            </div>
                        ))}

                        {nodes.filter(n => n.node_type === 'output').map(node => (
                            <div
                                key={node.id}
                                data-node-id={node.id}
                                className={`absolute bg-white border-2 rounded-lg flex flex-col select-none
                                    ${(selectedNodeId === node.id || selectedIds.includes(node.id)) ? 'border-[#4a90d9]' : 'border-[#8fb8e8]'}
                                    ${(dragConn && dropHoverId === node.id && dragConn.nodeId !== node.id)
                                        ? 'shadow-lg'
                                        : 'shadow-md'}`}
                                style={{ left: (node.pos_x || 0) + ox, top: (node.pos_y || 0) + oy, width: INPUT_NODE_W, height: NODE_H, zIndex: zIndexById.get(node.id) || 10 }}
                                onMouseDown={(e) => handleNodeMouseDown(e, node)}
                                onMouseUp={(e) => handleNodeMouseUp(e, node)}
                                onMouseEnter={() => { if (dragConn && node.node_type !== 'input' && dragConn.nodeId !== node.id) setDropHoverId(node.id); }}
                                onMouseLeave={() => { setDropHoverId((cur) => (cur === node.id ? null : cur)); }}
                                onDoubleClick={(e) => {
                                    e.stopPropagation();
                                    setIoPanel((cur) => (
                                        cur && cur.mode === 'output-source' && cur.nodeId === node.id
                                            ? null
                                            : { mode: 'output-source', nodeId: node.id, x: e.clientX, y: e.clientY }
                                    ));
                                }}
                                onContextMenu={(e) => handleNodeContextMenu(e, node)}
                            >
                                <div className="flex-1 min-h-0 flex items-center justify-center rounded-t-[6px] bg-[#cc6666] text-white text-[13px] font-semibold">
                                    {t('flowCanvasExtra.wholeOutput')}
                                </div>
                                <div
                                    className="flex items-center justify-start px-[6px] border-t border-[#e5e5e5] bg-white rounded-b-[6px] cursor-pointer"
                                    style={{ height: ROW2_H }}
                                >
                                    <span
                                        className={`w-3 h-3 rounded-full border cursor-crosshair ${
                                            ((flowOutputList || []).length > 0
                                                && (edgeAgg.usedInputs.get(node.id) || EMPTY_SET).size >= (flowOutputList || []).length)
                                                ? 'bg-green-300 border-green-600'
                                                : 'bg-[#d8d8d8] border-[#9a9a9a]'
                                        }`}
                                        title={t('flowCanvasExtra.wholeOutputTitle')}
                                        onMouseDown={(e) => {
                                            e.stopPropagation();
                                            if (armedRef.current && armedRef.current !== node.id) {
                                                tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: 0 });
                                                connHandledRef.current = true;
                                                setArmedFrom(null);
                                            }
                                        }}
                                        onMouseUp={(e) => handleInputMouseUp(e, node)}
                                        onClick={(e) => e.stopPropagation()}
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            setMenu({ type: 'port', nodeId: node.id, port: 'in', x: e.clientX, y: e.clientY });
                                        }}
                                    />
                                </div>
                            </div>
                        ))}

                        {nodes.filter(n => n.node_type !== 'input' && n.node_type !== 'output').map(node => {
                            const bytes = snapshotBytes(node.snapshot);

                            let sizeText = '';
                            if (bytes < 1024) sizeText = `${bytes} B`;
                            else if (bytes < 1024 * 1024) sizeText = `${(bytes / 1024).toFixed(1)} KB`;
                            else sizeText = `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

                            const kind = deriveNodeKind(node);

                            if (kind === 'branch') {
                                const branchKind = branchKindOf(node);
                                const BranchIcon = branchKind === 'route_split'
                                    ? RouteSplitIcon
                                    : branchKind === 'route_merge'
                                        ? RouteMergeIcon
                                        : branchKind === 'branch_split'
                                            ? BranchSplitIcon
                                            : BranchMergeIcon;
                                const inputTone = (() => {
                                    const incoming = (edges || []).filter((edge) => edge.to_node_id === node.id);
                                    if (incoming.length === 0) return 'bg-[#f0f0f0] border-[#888]';
                                    if (branchKind === 'route_split') return 'bg-[#34c46a] border-[#1f8f4c] ring-2 ring-[#34c46a]/25';
                                    if (branchKind === 'route_merge') {
                                        return routeMergeValidation.get(node.id)?.invalid
                                            ? 'bg-[#f0f0f0] border-[#888]'
                                            : 'bg-[#34c46a] border-[#1f8f4c] ring-2 ring-[#34c46a]/25';
                                    }
                                    return 'bg-[#f0f0f0] border-[#888]';
                                })();
                                const branchH = branchNodeHeight(node, edges);
                                const outPortCount = branchPortCount(node, edges, 'out');
                                const inPortCount = branchPortCount(node, edges, 'in');
                                return (
                                    <div
                                        key={node.id}
                                        data-node-id={node.id}
                                        className="absolute select-none overflow-visible"
                                        style={{
                                            left: (node.pos_x || 0) + ox,
                                            top: (node.pos_y || 0) + oy,
                                            width: BRANCH_NODE_W,
                                            height: branchH,
                                            zIndex: zIndexById.get(node.id) || 10,
                                        }}
                                        onMouseDown={(e) => handleNodeMouseDown(e, node)}
                                        onMouseUp={(e) => handleNodeMouseUp(e, node)}
                                        onDoubleClick={(e) => handleRow2Click(e, node)}
                                        onMouseEnter={() => { if (dragConn && dragConn.nodeId !== node.id) setDropHoverId(node.id); }}
                                        onMouseLeave={() => { setDropHoverId((cur) => (cur === node.id ? null : cur)); }}
                                        onContextMenu={(e) => handleNodeContextMenu(e, node)}
                                        title={branchLabelOf(branchKind)}
                                    >
                                        <div
                                            className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rotate-45 border-2 shadow-md
                                                ${(selectedNodeId === node.id || selectedIds.includes(node.id)) ? 'border-[#4a90d9]' : 'border-[#c4b5fd]'}
                                                bg-[#ffe5ff]`}
                                            style={{ width: 64, height: 64 }}
                                        />
                                        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                                            <BranchIcon className="w-7 h-7 text-[#2f6fd0]" />
                                        </div>
                                        {Array.from({ length: inPortCount }).map((_, portIndex) => (
                                            <span
                                                key={`in-${portIndex}`}
                                                className={`absolute w-3 h-3 rounded-full border cursor-crosshair ${branchKind === 'route_merge' && portIndex === inPortCount - 1 && !((edges || []).some((edge) => edge.to_node_id === node.id && Number(edge.to_slot?.index || 0) === portIndex))
                                                    ? 'bg-[#f0f0f0] border-[#888]'
                                                    : inputTone}`}
                                                style={{ left: 14, top: branchPortOffsetTop(node, edges, inPortCount, portIndex) }}
                                                title={t('flowCanvas.branchInput')}
                                                onMouseDown={(e) => {
                                                    e.stopPropagation();
                                                    if (armedRef.current && armedRef.current !== node.id) {
                                                        tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: portIndex });
                                                        connHandledRef.current = true;
                                                        setArmedFrom(null);
                                                    }
                                                }}
                                                onMouseUp={(e) => handleInputMouseUp(e, node, portIndex)}
                                                onContextMenu={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setMenu({ type: 'port', nodeId: node.id, port: 'in', x: e.clientX, y: e.clientY });
                                                }}
                                            />
                                        ))}
                                        {Array.from({ length: outPortCount }).map((_, portIndex) => (
                                            <span
                                                key={`out-${portIndex}`}
                                                className={`absolute w-3 h-3 rounded-full border cursor-crosshair ${(
                                                    (dragConn && dragConn.nodeId === node.id && (dragConn.fromIndex || 0) === portIndex)
                                                    || (armedFrom === node.id && armedFromIndex === portIndex)
                                                )
                                                    ? 'bg-[#4a90d9] border-[#2d6bb3] ring-2 ring-[#4a90d9]/30'
                                                    : 'bg-blue-300 border-blue-500'}`}
                                                style={{ right: 14, top: branchPortOffsetTop(node, edges, outPortCount, portIndex) }}
                                                title={branchKind === 'route_split' ? routePortLabel(node, portIndex) : t('flowCanvas.branchOutput')}
                                                onMouseDown={(e) => handleOutputMouseDown(e, node, portIndex)}
                                                onClick={(e) => e.stopPropagation()}
                                                onContextMenu={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setMenu({ type: 'port', nodeId: node.id, port: 'out', x: e.clientX, y: e.clientY });
                                                }}
                                            />
                                        ))}
                                    </div>
                                );
                            }

                            if (kind === 'extractor') {
                                const hasInput = (edges || []).some((e) => e.to_node_id === node.id);
                                return (
                                    <div
                                        key={node.id}
                                        data-node-id={node.id}
                                        className={`absolute bg-white border-2 rounded-lg flex flex-col select-none overflow-visible
                                            ${(selectedNodeId === node.id || selectedIds.includes(node.id)) ? 'border-[#4a90d9]' : 'border-[#c4b5fd]'}
                                            ${(dragConn && dropHoverId === node.id && dragConn.nodeId !== node.id)
                                                ? 'shadow-lg'
                                                : 'shadow-md'}`}
                                        style={{ left: (node.pos_x || 0) + ox, top: (node.pos_y || 0) + oy, width: nodeWidth(node), height: NODE_H, zIndex: zIndexById.get(node.id) || 10 }}
                                        onMouseDown={(e) => handleNodeMouseDown(e, node)}
                                        onMouseUp={(e) => handleNodeMouseUp(e, node)}
                                        onMouseEnter={() => { if (dragConn && dragConn.nodeId !== node.id) setDropHoverId(node.id); }}
                                        onMouseLeave={() => { setDropHoverId((cur) => (cur === node.id ? null : cur)); }}
                                        onContextMenu={(e) => handleNodeContextMenu(e, node)}
                                    >
                                        <div
                                            className="flex-1 min-h-0 flex items-center justify-center bg-[#ede9fe] rounded-t-[6px] cursor-move"
                                            onDoubleClick={(e) => handleRow2Click(e, node)}
                                            title={t('flowCanvas.parserTitle')}
                                        >
                                            <ExtractorIcon className="w-5 h-5" />
                                        </div>
                                        <div
                                            className="flex items-center justify-start px-[6px] flex-shrink-0 border-t border-[#e5e5e5] cursor-pointer relative"
                                            style={{ height: ROW2_H }}
                                            onDoubleClick={(e) => handleRow2Click(e, node)}
                                        >
                                            <span
                                                className={`w-3 h-3 rounded-full cursor-crosshair border ${hasInput
                                                    ? 'bg-[#34c46a] border-[#1f8f4c] ring-2 ring-[#34c46a]/25'
                                                    : 'bg-gray-300 border-gray-500'}`}
                                                title={t('flowCanvas.inputOneLine')}
                                                onMouseDown={(e) => {
                                                    e.stopPropagation();
                                                    if (armedRef.current && armedRef.current !== node.id) {
                                                        tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: 0 });
                                                        connHandledRef.current = true;
                                                        setArmedFrom(null);
                                                    }
                                                }}
                                                onDoubleClick={(e) => {
                                                    e.stopPropagation();
                                                    e.preventDefault();
                                                    handleRow2Click(e, node);
                                                }}
                                                onMouseUp={(e) => handleInputMouseUp(e, node)}
                                                onContextMenu={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setMenu({ type: 'port', nodeId: node.id, port: 'in', x: e.clientX, y: e.clientY });
                                                }}
                                            />
                                            <span
                                                className={`absolute w-3 h-3 rounded-full border cursor-crosshair
                                                    ${((dragConn && dragConn.nodeId === node.id && (dragConn.fromIndex || 0) === 0) || (armedFrom === node.id && armedFromIndex === 0))
                                                        ? 'bg-[#4a90d9] border-[#2d6bb3] ring-2 ring-[#4a90d9]/30'
                                                        : 'bg-blue-300 border-blue-500'}`}
                                                style={{ right: 6, top: '50%', marginTop: -6 }}
                                                title={t('flowCanvas.outputDrag')}
                                                onMouseDown={(e) => handleOutputMouseDown(e, node, 0)}
                                                onClick={(e) => e.stopPropagation()}
                                                onDoubleClick={(e) => e.stopPropagation()}
                                                onContextMenu={(e) => {
                                                    e.preventDefault();
                                                    e.stopPropagation();
                                                    setMenu({ type: 'port', nodeId: node.id, port: 'out', x: e.clientX, y: e.clientY });
                                                }}
                                            />
                                        </div>
                                    </div>
                                );
                            }

                            return (
                                <div
                                    key={node.id}
                                    data-node-id={node.id}
                                    className={`absolute bg-white border-2 rounded-lg flex flex-col select-none overflow-visible
                                        ${(selectedNodeId === node.id || selectedIds.includes(node.id)) ? 'border-[#4a90d9]' : 'border-[#d0d0d0]'}
                                        ${(dragConn && dropHoverId === node.id && dragConn.nodeId !== node.id)
                                            ? 'shadow-lg'
                                            : 'shadow-md'}`}
                                    style={{ left: (node.pos_x || 0) + ox, top: (node.pos_y || 0) + oy, width: nodeWidth(node), height: NODE_H, zIndex: zIndexById.get(node.id) || 10 }}
                                    onMouseDown={(e) => handleNodeMouseDown(e, node)}
                                    onMouseUp={(e) => handleNodeMouseUp(e, node)}
                                    onMouseEnter={() => { if (dragConn && dragConn.nodeId !== node.id) setDropHoverId(node.id); }}
                                    onMouseLeave={() => { setDropHoverId((cur) => (cur === node.id ? null : cur)); }}
                                    onContextMenu={(e) => handleNodeContextMenu(e, node)}
                                >
                                    {/* 第一行：题目（灰底） */}
                                    <div
                                        className={`flex-1 min-h-0 flex items-center gap-1 px-2 rounded-t-[6px] ${node.is_reference ? 'bg-[#dbeeff]' : 'bg-[#e4e4e4]'}`}
                                        onDoubleClick={(e) => handleRow2Click(e, node)}
                                    >
                                        <span className="flex-shrink-0 flex items-center justify-center" style={{ width: 14, height: 14 }}>
                                            {kind === 'flow'
                                                ? <SoftwareFlowIcon className="w-3.5 h-3.5" />
                                                : kind === 'extractor'
                                                    ? <ExtractorIcon className="w-3.5 h-3.5" />
                                                    : <SoftwareCommandIcon className="w-3.5 h-3.5" />}
                                        </span>
                                        <EllipsisText
                                            text={localizeNodeName(node.snapshot, t) || node.source?.name || t('flowCanvas.unknownName')}
                                            className="text-xs font-bold text-[#333] flex-1 min-w-0 cursor-move"
                                        />
                                        <span
                                            className="text-[10px] text-gray-500 bg-white px-1 rounded border whitespace-nowrap flex-shrink-0 cursor-pointer hover:text-[#4a90d9] hover:border-[#4a90d9] inline-flex items-center gap-0.5"
                                            title={t('flowCanvas.clickEdit')}
                                            onMouseDown={(e) => e.stopPropagation()}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                openNodeEditor(node);
                                            }}
                                        >
                                            <PencilIcon className="w-2.5 h-2.5" />
                                            {sizeText}
                                        </span>
                                    </div>

                                    {/* 第二行：输入 / 输出 圆点 */}
                                    <div
                                        className="relative flex items-center justify-between px-[6px] flex-shrink-0 border-t border-[#e5e5e5] cursor-pointer"
                                        style={{ height: ROW2_H }}
                                        onDoubleClick={(e) => handleRow2Click(e, node)}
                                    >
                                        <span
                                            className={`w-3 h-3 rounded-full cursor-crosshair border ${(() => {
                                                const inputs = node.snapshot?.inputList || [];
                                                const used = edgeAgg.usedInputs.get(node.id);
                                                const mergeUsed = mergeTargetChecks.get(node.id);
                                                const allUsed = inputs.length > 0 && inputs.every((_, i) => used?.has(i) || mergeUsed?.has(i));
                                                return allUsed
                                                    ? 'bg-[#34c46a] border-[#1f8f4c] ring-2 ring-[#34c46a]/25'
                                                    : 'bg-gray-300 border-gray-500';
                                            })()}`}
                                            title={t('flowCanvas.inputReceive')}
                                            onMouseDown={(e) => {
                                                e.stopPropagation();
                                                if (armedRef.current && armedRef.current !== node.id) {
                                                    tryAddEdge(armedRef.current, { kind: 'output', index: armedIndexRef.current }, node.id, { kind: 'input', index: 0 });
                                                    connHandledRef.current = true;
                                                    setArmedFrom(null);
                                                }
                                            }}
                                            onDoubleClick={(e) => {
                                                e.stopPropagation();
                                                e.preventDefault();
                                                handleRow2Click(e, node);
                                            }}
                                            onMouseUp={(e) => handleInputMouseUp(e, node)}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setMenu({ type: 'port', nodeId: node.id, port: 'in', x: e.clientX, y: e.clientY });
                                            }}
                                        />
                                        {runMode && showResources && kind !== 'branch' && kind !== 'extractor' && (() => {
                                            const info = nodeResourceInfo(node);
                                            return (
                                                <button
                                                    type="button"
                                                    className={`mx-1 h-[20px] px-1.5 rounded border text-[10px] font-mono inline-flex items-center gap-1 whitespace-nowrap ${slurmMode
                                                        ? 'bg-white border-[#d0d0d0] text-[#555] hover:border-[#4a90d9] hover:text-[#2f6fd0]'
                                                        : 'bg-[#f4f4f4] border-[#e0e0e0] text-[#aaa]'}`}
                                                    title={slurmMode ? t('flowCanvasExtra.editNodeSlurm') : t('flowCanvasExtra.slurmOnlyHint')}
                                                    onMouseDown={(e) => e.stopPropagation()}
                                                    onClick={(e) => openResourceEditor(e, node)}
                                                    onDoubleClick={(e) => e.stopPropagation()}
                                                >
                                                    <span>CPU {info.cpu}</span>
                                                    {info.gpu > 0 && <span>GPU</span>}
                                                </button>
                                            );
                                        })()}
                                                                                <span className="flex items-center shrink-0">
{(cleanupOutputs || []).some((entry) => entry.nodeId === node.id) && (
                                            <span className="mr-0.5 flex items-center text-[#b03030]" title={t('flowCleanup.toggle')}>
                                                <svg viewBox="0 0 1024 1024" className="w-3 h-3" fill="currentColor" aria-hidden="true"><path d="M861.184 192.512q30.72 0 50.688 10.24t31.744 25.6 16.384 33.28 4.608 33.28q0 7.168-0.512 11.264t-0.512 7.168l0 6.144-67.584 0 0 537.6q0 20.48-8.192 39.424t-23.552 33.28-37.376 23.04-50.688 8.704l-456.704 0q-26.624 0-50.176-8.192t-40.448-23.04-26.624-35.84-9.728-47.616l0-527.36-63.488 0q-1.024-1.024-1.024-5.12-1.024-5.12-1.024-31.744 0-13.312 6.144-29.696t18.432-30.208 31.744-23.04 46.08-9.216l91.136 0 0-62.464q0-26.624 18.432-45.568t45.056-18.944l320.512 0q35.84 0 49.664 18.944t13.824 45.568l0 63.488q21.504 1.024 46.08 1.024l47.104 0zM384 192.512l320.512 0 0-64.512-320.512 0 0 64.512zM352.256 840.704q32.768 0 32.768-41.984l0-475.136-63.488 0 0 475.136q0 21.504 6.656 31.744t24.064 10.24zM545.792 839.68q17.408 0 23.552-9.728t6.144-31.232l0-475.136-63.488 0 0 475.136q0 40.96 33.792 40.96zM738.304 837.632q18.432 0 24.576-9.728t6.144-31.232l0-473.088-64.512 0 0 473.088q0 40.96 33.792 40.96z" /></svg>
                                            </span>
                                        )}
<span
                                            className={`w-3 h-3 rounded-full cursor-crosshair border ${(dragConn && dragConn.nodeId === node.id) || armedFrom === node.id
                                                ? 'bg-[#4a90d9] border-[#2d6bb3] ring-2 ring-[#4a90d9]/30'
                                                : 'bg-blue-300 border-blue-500'}`}
                                            title={armedFrom === node.id ? t('flowCanvas.outputArmed') : t('flowCanvas.outputIdle')}
                                            onMouseDown={(e) => handleOutputMouseDown(e, node)}
                                            onClick={(e) => e.stopPropagation()}
                                            onDoubleClick={(e) => e.stopPropagation()}
                                            onContextMenu={(e) => {
                                                e.preventDefault();
                                                e.stopPropagation();
                                                setMenu({ type: 'port', nodeId: node.id, port: 'out', x: e.clientX, y: e.clientY });
                                            }}
                                        /></span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>

            {/* 输入/输出浮窗 */}
                    {isActive && ioPanel?.mode === 'branch-merge' && (
                <MergeConfigPanel
                    node={nodeMap.get(ioPanel.nodeId)}
                    mergeInfo={mergePanelInfo}
                    onChange={(snapshot) => {
                        mapNodes((n) => (n.id === ioPanel.nodeId ? { ...n, snapshot } : n));
                    }}
                    anchor={{ x: ioPanel.x, y: ioPanel.y }}
                    getBounds={() => {
                        const el = containerRef.current;
                        const host = (el && el.closest && el.closest('[data-editor-window]')) || el;
                        if (!host || !host.getBoundingClientRect) return null;
                        const r = host.getBoundingClientRect();
                        return { left: r.left, top: r.top, width: r.width, height: r.height };
                    }}
                    onClose={() => setIoPanel(null)}
                />
            )}

            {isActive && ioPanel?.mode !== 'branch-merge' && ioPanel && (panelNodeRaw || (panelEdge && panelFromNode && panelToNode)) && createPortal(
                <IOSlotsPanel
                    key={ioPanel.mode === 'edge'
                        ? `edge_${ioPanel.edgeId}`
                        : (ioPanel.mode === 'extractor-edge' ? `extractor_edge_${ioPanel.edgeId}` : `${ioPanel.mode}_${ioPanel.nodeId}`)}
                    mode={ioPanel.mode}
                    node={panelNode}
                    edge={panelEdge}
                    fromNode={panelFromNode}
                    toNode={panelToNode}
                    viaNode={panelViaNode}
                    anchor={{ x: ioPanel.x, y: ioPanel.y }}
                    getBounds={() => {
                        const el = containerRef.current;
                        const host = (el && el.closest && el.closest('[data-editor-window]')) || el;
                        if (!host || !host.getBoundingClientRect) return null;
                        const r = host.getBoundingClientRect();
                        return {
                            left: r.left,
                            top: r.top,
                            width: r.width,
                            height: r.height,
                        };
                    }}
                    meta={panelMetaUi}
                    portalTarget={portalEl}
                    placeholders={flowPlaceholders}
                    extractorSourceNode={extractorSourceNode}
                    branchSelect={panelBranchSelect}
                    directRoute={panelDirectRoute}
                    directFromSlots={panelFromSlots}
                    directToSlots={panelToSlots}
                    directFromLabel={panelDirectFromLabel}
                    directFromIsInput={panelDirectFromNode?.node_type === 'input'}
                    directToIsOutput={panelDirectToNode?.node_type === 'output'}
                    directToLabel={panelDirectToLabel}
                    cleanupOutputs={(cleanupOutputs || []).filter((entry) => entry.nodeId === ioPanel.nodeId)}
                    onSetOutputCleanup={(key, checked) => onCleanupChange?.(ioPanel.nodeId, key, checked)}
                    onExtractorChange={(nextConfig) => {
                        if (!ioPanel?.nodeId) return;
                        mapNodes((n) => (n.id === ioPanel.nodeId
                            ? { ...n, snapshot: { ...n.snapshot, extractor: nextConfig } }
                            : n));
                    }}
                    onCreateExtractorOutput={(name, value, meta) => {
                        if (!ioPanel?.nodeId) return null;
                        const slotId = makeSlotId('out');
                        const shape = meta?.shape === 'file' || meta?.shape === 'dir' ? meta.shape : 'scalar';
                        mapNodes((n) => {
                            if (n.id !== ioPanel.nodeId) return n;
                            const list = Array.isArray(n.snapshot?.outputList) ? n.snapshot.outputList : [];
                            return {
                                ...n,
                                snapshot: {
                                    ...n.snapshot,
                                    outputList: [...list, {
                                        slotId,
                                        name,
                                        value: value || '',
                                        type: 'literal',
                                        shape,
                                        ...(meta?.extract ? { extract: meta.extract } : {}),
                                    }],
                                },
                            };
                        });
                        return slotId;
                    }}
                    onUpdateExtractorOutput={(key, patch) => {
                        if (!ioPanel?.nodeId || !key) return;
                        mapNodes((n) => {
                            if (n.id !== ioPanel.nodeId) return n;
                            const list = Array.isArray(n.snapshot?.outputList) ? n.snapshot.outputList : [];
                            return {
                                ...n,
                                snapshot: {
                                    ...n.snapshot,
                                    outputList: list.map((p) => ((p.slotId || p.name) === key ? { ...p, ...patch } : p)),
                                },
                            };
                        });
                    }}
                    onDeleteExtractorOutput={(key) => {
                        if (!ioPanel?.nodeId || !key) return;
                        mapNodes((n) => {
                            if (n.id !== ioPanel.nodeId) return n;
                            const list = Array.isArray(n.snapshot?.outputList) ? n.snapshot.outputList : [];
                            return {
                                ...n,
                                snapshot: {
                                    ...n.snapshot,
                                    outputList: list.filter((p) => (p.slotId || p.name) !== key),
                                },
                            };
                        });
                    }}
                    onPlaceholderOverride={handlePlaceholderOverride}
                    aUnique={panelToNodeRaw?.node_type === 'output'}
                    blockedB={blockedB}
                    blockedBInputs={panelViaNode ? blockedB : blockedInB}
                    usedInputs={panelUsage.usedInputs}
                    mergeChecks={panelNode?.id ? mergeTargetChecks.get(panelNode.id) : null}
                    outputCounts={ioPanel?.mode === 'output-source' ? panelOutputSourceCounts : panelUsage.outputCounts}
                    inputTotalCounts={inputTotalCounts}
                    inputCurrentCounts={panelUsage.outputCounts}
                    usedAnywhere={outputUsedAnywhere}
                    onChangeMeta={(next) => {
                        if (!panelEdgeKey) return;
                        const toId = panelEdge?.to_node_id;
                        const newTos = new Set((next.mapping || []).map((m) => m.to));
                        const nextMapping = (next.mapping || []).map((m) => ({
                            ...m,
                            fromSlotId: panelFromSlots[m.from]?.slotId || null,
                            toSlotId: panelToSlots[m.to]?.slotId || null,
                        }));
                        const newToIds = new Set(nextMapping.map((m) => m.toSlotId).filter(Boolean));
                        updateEdgeMeta(panelEdgeKey, { ...next, mapping: nextMapping });
                        // 一一对应：同一个输入槽只能属于一条连线
                        if (newTos.size > 0 && toId && !panelViaNode) {
                            const targetNodeForMapping = nodeMap.get(toId) || null;
                            const targetIsOutput = (nodeMap.get(toId) || null)?.node_type === 'output';
                            if (isBranchNode(targetNodeForMapping) && branchKindOf(targetNodeForMapping) === 'route_merge') return;
                            Object.entries(edgeMeta || {}).forEach(([k, meta]) => {
                                if (k === panelEdgeKey) return;
                                const otherTo = edgeKeyTo(k);
                                if (targetIsOutput) {
                                    const otherNode = nodeMap.get(otherTo);
                                    if (!otherNode || otherNode.node_type !== 'output') return;
                                } else if (otherTo !== toId) {
                                    return;
                                }
                                const filtered = (meta.mapping || []).filter((m) => {
                                    if (m.toSlotId && newToIds.has(m.toSlotId)) return false;
                                    return !newTos.has(m.to);
                                });
                                if (filtered.length !== (meta.mapping || []).length) {
                                    updateEdgeMeta(k, { ...meta, mapping: filtered });
                                }
                            });
                        }
                    }}
                    initialPos={ioPanelPos}
                    onPosChange={setIoPanelPos}
                    onDeleteEdge={() => {
                        const edgeId = ioPanel?.edgeId;
                        if (!edgeId) return;
                        removeEdge(edgeId);
                        setIoPanel(null);
                    }}
                    onClose={() => setIoPanel(null)}
                />,
                portalEl || document.body
            )}

            {/* 右键菜单：元素 / 多选 / 连线 */}
            {menu && createPortal(
                <div
                    ref={menuRef}
                    className="fixed z-[1000000] bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 min-w-[136px] select-none"
                    style={{ left: menu.x, top: menu.y }}
                    onMouseDown={(e) => e.stopPropagation()}
                    onContextMenu={(e) => e.preventDefault()}
                >
                    {menu.type === 'canvas' ? (
                        <>
                            {[
                                ['command', t('flowCanvas.newBlankCommand')],
                                ['flow', t('flowCanvas.newBlankFlow')],
                                ['extractor', t('flowCanvas.newExtractor')],
                            ].map(([kind, label]) => (
                                <button
                                    key={kind}
                                    onClick={() => {
                                        const { canvasX, canvasY } = menu;
                                        setMenu(null);
                                        onAddBlankAt?.(kind, canvasX, canvasY);
                                    }}
                                    className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                                >
                                    <span className="flow-menu-icon w-4 h-4 flex items-center justify-center">
                                        {kind === 'extractor' || kind === 'file_extractor'
                                            ? <ExtractorIcon className="w-3.5 h-3.5" />
                                            : kind === 'flow'
                                                ? <SoftwareFlowIcon className="w-3.5 h-3.5" />
                                                : <SoftwareCommandIcon className="w-3.5 h-3.5" />}
                                    </span>
                                    {label}
                                </button>
                            ))}
                            <div className="h-px bg-[#d0d0d0] my-1" />
                            {[
                                ['route_split', t('flowEditor.routeSplit')],
                                ['route_merge', t('flowEditor.routeMerge')],
                            ].map(([kind, label]) => (
                                <button
                                    key={kind}
                                    onClick={() => {
                                        const { canvasX, canvasY } = menu;
                                        setMenu(null);
                                        onAddBlankAt?.(kind, canvasX, canvasY);
                                    }}
                                    className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                                >
                                    <span className="flow-menu-icon w-4 h-4 flex items-center justify-center">
                                        {kind === 'route_split'
                                            ? <RouteSplitIcon className="w-3.5 h-3.5" />
                                            : kind === 'route_merge'
                                                ? <RouteMergeIcon className="w-3.5 h-3.5" />
                                                : kind === 'branch_split'
                                                    ? <BranchSplitIcon className="w-3.5 h-3.5" />
                                                    : <BranchMergeIcon className="w-3.5 h-3.5" />}
                                    </span>
                                    {label}
                                </button>
                            ))}
                        </>
                    ) : menu.type === 'extractor' ? (
                        <>
                            <button
                                onClick={() => {
                                    const parserNode = nodeMap.get(menu.nodeId);
                                    setMenu(null);
                                    if (parserNode) openParserPanel(parserNode, menu.x, menu.y);
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PropertiesIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.info')}
                            </button>
                            <button
                                onClick={() => { const id = menu.nodeId; setMenu(null); setPendingDelete({ type: 'nodes', ids: [id] }); }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.delete')}
                            </button>
                        </>
                    ) : menu.type === 'output-node' ? (
                        <>
                            <button
                                onClick={() => {
                                    const nodeId = menu.nodeId;
                                    setMenu(null);
                                    setIoPanel({ mode: 'output-source', nodeId, x: menu.x, y: menu.y });
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PropertiesIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.info')}
                            </button>
                            <button
                                onClick={() => { const id = menu.nodeId; setMenu(null); setPendingDelete({ type: 'nodes', ids: [id] }); }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.delete')}
                            </button>
                        </>
                    ) : menu.type === 'input-node' ? (
                        <>
                            <button
                                onClick={() => {
                                    const nodeId = menu.nodeId;
                                    setMenu(null);
                                    setIoPanel({ mode: 'input-source', nodeId, x: menu.x, y: menu.y });
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PropertiesIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.info')}
                            </button>
                            <button
                                onClick={() => { const id = menu.nodeId; setMenu(null); setPendingDelete({ type: 'nodes', ids: [id] }); }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.delete')}
                            </button>
                        </>
                    ) : menu.type === 'port' ? (
                        <>
                            <button
                                onClick={() => {
                                    const nodeId = menu.nodeId;
                                    const port = menu.port;
                                    setMenu(null);
                                    setPendingDelete({ type: 'port', nodeId, port });
                                }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.deletePinLinks')}
                            </button>
                        </>
                    ) : menu.type === 'branch' ? (
                        <>
                            <button
                                onClick={() => {
                                    const branchNode = nodeMap.get(menu.nodeId);
                                    setMenu(null);
                                    if (branchNode) openBranchMergePanel(branchNode, menu.x, menu.y);
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PropertiesIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.info')}
                            </button>
                            <button
                                onClick={() => { const id = menu.nodeId; setMenu(null); setPendingDelete({ type: 'nodes', ids: [id] }); }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#b03030] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.delete')}
                            </button>
                        </>
                    ) : menu.type === 'edge' ? (
                        <>
                            <button
                                onClick={() => {
                                    const edgeId = menu.edgeId;
                                    const edgeObj = (edges || []).find((e) => e.id === edgeId);
                                    const fromNode = edgeObj ? nodeMap.get(edgeObj.from_node_id) : null;
                                    const toNode = edgeObj ? nodeMap.get(edgeObj.to_node_id) : null;
                                    setMenu(null);
                                    if (fromNode?.node_type === 'extractor') {
                                        setIoPanel({ mode: 'edge', edgeId, x: menu.x, y: menu.y });
                                    } else if (toNode?.node_type === 'extractor') {
                                        setIoPanel({ mode: 'extractor-edge', edgeId, x: menu.x, y: menu.y });
                                    } else {
                                        setIoPanel({ mode: 'edge', edgeId, x: menu.x, y: menu.y });
                                    }
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><ArrowRightIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.viewMapping')}
                            </button>
                            <button
                                onClick={() => {
                                    const edgeId = menu.edgeId;
                                    const fromId = menu.fromId;
                                    const toId = menu.toId;
                                    setMenu(null);
                                    setPendingDelete({ type: 'edge', edgeId, fromId, toId });
                                }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.deleteEdge')}
                            </button>
                        </>
                    ) : menu.type === 'selection' ? (
                        <>
                            <button
                                onClick={() => {
                                    setMenu(null);
                                    setPendingDelete({ type: 'selection', nodeIds: [...selectedIds], edgeIds: [...selectedEdgeIds] });
                                }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.deleteSelected', { nodes: selectedIds.length, edges: selectedEdgeIds.length })}
                            </button>
                            <button
                                onClick={() => { setMenu(null); setSelectedIds([]); setSelectedEdgeIds([]); clearSelection(); }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center">✕</span> {t('flowCanvas.deselect')}
                            </button>
                        </>
                    ) : (
                        <>
                            <button
                                onClick={() => {
                                    const node = nodes.find(n => n.id === menu.nodeId);
                                    setMenu(null);
                                    if (node) openNodeEditor(node);
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><EditPageIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.edit')}
                            </button>
                            <button
                                onClick={() => {
                                    const nodeId = menu.nodeId;
                                    const hoverNode = nodeMap.get(nodeId);
                                    setMenu(null);
                                    if (hoverNode?.node_type === 'extractor') {
                                        const parserNode = nodeMap.get(menu.nodeId);
                                        if (parserNode) openParserPanel(parserNode, menu.x, menu.y);
                                    } else {
                                        setIoPanel({ mode: 'node', nodeId, x: menu.x, y: menu.y });
                                    }
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PropertiesIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.info')}
                            </button>
                            <button
                                onClick={() => {
                                    const node = nodes.find(n => n.id === menu.nodeId);
                                    const x = menu.x, y = menu.y;
                                    setMenu(null);
                                    if (node) setNoteEditor({ nodeId: node.id, x, y, value: String(node.snapshot?.note || '') });
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><PencilIcon className="w-3.5 h-3.5" /></span>
                                {t('flowCanvas.note', { defaultValue: '备注' })}
                            </button>
                            <button
                                onClick={() => { const id = menu.nodeId; setMenu(null); duplicateNode(id); }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><CopyIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.copy')}
                            </button>
                            <button
                                onClick={() => {
                                    const node = nodes.find(n => n.id === menu.nodeId);
                                    setMenu(null);
                                    extractNodeAsRecord(node);
                                }}
                                className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><ExtractRecordIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.extractRecord')}
                            </button>
                            {!isBranchNode(nodeMap.get(menu.nodeId)) && (
                                <button
                                    onClick={() => {
                                        const id = menu.nodeId;
                                        setMenu(null);
                                        mapNodes((node) => (
                                            node.id === id
                                                ? { ...node, is_reference: !node.is_reference }
                                                : node
                                        ));
                                    }}
                                    className="flow-menu-item w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 hover:bg-[#4a90d9] hover:text-white"
                                >
                                    <span className="flow-menu-icon w-4 h-4 flex items-center justify-center">
                                        <svg viewBox="0 0 1028 1024" className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true">
                                            <path d="M966.503263 454.09939L1028.038724 392.490498 635.2545 0l-60.874579 61.608892 50.741054 50.741054-357.610613 311.055145-80.774471-80.774471-61.535461 61.535461 422.009896 422.009896 76.809179 76.88261 61.608892-61.608892-80.774471-80.774471 313.478379-354.453066z m-423.037935 245.260667L329.192686 485.013984 686.436142 174.03227l170.507565 170.434134zM3.524704 1020.769021L0 1023.926569l386.54256-307.310147-75.78114-76.074866z m0 0" />
                                        </svg>
                                    </span>
                                    {nodeMap.get(menu.nodeId)?.is_reference ? t('flowCanvas.unsetReference') : t('flowCanvas.setReference')}
                                </button>
                            )}
<button
                                onClick={() => { const id = menu.nodeId; setMenu(null); setPendingDelete({ type: 'nodes', ids: [id] }); }}
                                className="w-full text-left px-3 py-1 text-[13px] leading-5 flex items-center gap-2 text-[#333] hover:bg-[#4a90d9] hover:text-white"
                            >
                                <span className="flow-menu-icon w-4 h-4 flex items-center justify-center"><DeleteIcon className="w-3.5 h-3.5" /></span> {t('flowCanvas.delete')}
                            </button>
                        </>
                    )}
                </div>,
                document.body
            )}

            {noteEditor && createPortal((
                <div className="fixed inset-0 z-[90]" onMouseDown={() => setNoteEditor(null)}>
                    <div
                        ref={noteRef}
                        className="absolute w-[200px] bg-white border border-[#c8c8c8] rounded shadow-xl p-2"
                        style={{ left: Math.min(noteEditor.x || 0, window.innerWidth - 216), top: Math.min(noteEditor.y || 0, window.innerHeight - 150) }}
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        <div className="text-[11px] text-[#666] mb-1">{t('flowCanvas.note', { defaultValue: '备注' })}</div>
                        <textarea
                            autoFocus
                            maxLength={1000}
                            rows={4}
                            value={noteEditor.value}
                            onChange={(e) => setNoteEditor((prev) => prev ? { ...prev, value: e.target.value } : prev)}
                            className="w-full resize-none rounded border border-[#d0d0d0] bg-white px-1.5 py-1 text-[11px] text-[#333] focus:outline-none focus:border-[#4a90d9]"
                            placeholder={t('flowCanvas.notePlaceholder', { defaultValue: '输入备注，最多 1000 字' })}
                        />
                        <div className="mt-1 text-right text-[10px] text-[#999]">{String(noteEditor.value || '').length}/1000</div>
                    </div>
                </div>,
                document.body
            ))}

            {pendingDelete && (
                <ConfirmDialog
                    title={pendingDelete.type === 'edge' ? t('flowCanvas.confirmDeleteEdgeTitle') : t('flowCanvas.confirmDeleteNodeTitle')}
                    message={pendingDelete.type === 'port'
                        ? t('flowCanvas.confirmDeletePin')
                        : pendingDelete.type === 'edge'
                        ? t('flowCanvas.confirmDeleteEdge')
                        : pendingDelete.type === 'selection'
                            ? t('flowCanvas.confirmDeleteMultiple', { nodes: (pendingDelete.nodeIds || []).length, edges: (pendingDelete.edgeIds || []).length })
                            : t('flowCanvas.confirmDeleteNodes', { count: (pendingDelete.ids || []).length })}
                    confirmText={t('flowCanvas.confirmDelete')}
                    cancelText={t('flowCanvas.cancel')}
                    danger
                    onCancel={() => setPendingDelete(null)}
                    onConfirm={() => {
                        const pd = pendingDelete;
                        setPendingDelete(null);
                        if (!pd) return;
                        // 删除前先标记本地结构变化，避免切回 Flow 时旧快照把节点重新加回来
                        onBeforeStructureChange?.();
                        if (pd.type === 'port') {
                            const ids = (edges || [])
                                .filter((e) => (pd.port === 'out' ? e.from_node_id === pd.nodeId : e.to_node_id === pd.nodeId))
                                .map((e) => e.id);
                            removeEdges(ids);
                            setIoPanel(null);
                        } else if (pd.type === 'edge') {
                            removeEdge(pd.edgeId);
                            // 同一对节点之间若存在重复连线，一并删除（否则看起来像“要删两次”）
                            if (pd.fromId != null && pd.toId != null) {
                                removeEdgesBetween(pd.fromId, pd.toId);
                            }
                            setIoPanel(null);
                        } else if (pd.type === 'selection') {
                            removeEdges(pd.edgeIds || []);
                            removeNodes(pd.nodeIds || []);
                            setSelectedIds([]);
                            setSelectedEdgeIds([]);
                        } else {
                            removeNodes(pd.ids || []);
                            setSelectedIds([]);
                        }
                    }}
                />
            )}

            {flowToast && (
                <div className="absolute left-1/2 bottom-6 -translate-x-1/2 z-[2000003] px-3 py-2 rounded bg-[#3a1e1e] border border-[#9d4a4a] text-[#f0c8c8] text-[12px] shadow-xl whitespace-nowrap">
                    {flowToast}
                </div>
            )}
        </div>
    );
}
