// src/components/Navigate/softwareBase/EditorWindow/FlowEditor/IOSlotsPanel.jsx
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import i18n from '../../../../../i18n';
import { createPortal } from 'react-dom';
import { buildPhStyle } from '../CommandEditor/utils/placeholderStyle';
import { normalizeColor, colorToCss } from '../CommandEditor/utils/naming';
import { setDragging } from '../../shared/dragState';
import { ArrowRightIcon } from '../../../../icons/Navigate';
import ExtractorPanel from './ExtractorPanel';
import FileExtractorPanel from './FileExtractorPanel';
import RouteSplitPanel from './RouteSplitPanel';
import { localizeNodeName } from './utils/nodeName';

const ROW_H = 30;
const COL_W = 200;
const PAD = 8;
const LIST_TOP = 44;
const PANEL_W = 560;
const DIVIDER_X = PANEL_W / 2;      // 元素浮窗：中竖线 = 面板水平中心
const NODE_LEFT_X = PAD;            // 元素浮窗：输入列
const NODE_RIGHT_X = DIVIDER_X + 4; // 元素浮窗：输出列紧贴中线（不留白）
// 连线浮窗：两列整体居中，左右留白一致
const EDGE_LEFT_X = 20;
const EDGE_RIGHT_X = EDGE_LEFT_X + COL_W + 120;
const ROW_GAP = 4;

// 粗略测量文本宽度（用于决定名称优先时内容是否还有空间完整显示）
let _measureCtx = null;
function textWidth(text, font) {
    try {
        if (!_measureCtx) {
            const c = document.createElement('canvas');
            _measureCtx = c.getContext('2d');
        }
        _measureCtx.font = font;
        return _measureCtx.measureText(String(text || '')).width;
    } catch (_) {
        return String(text || '').length * 12;
    }
}

// 占位符模式 -> 展示文案
const PH_MODE_LABEL = {
    free: i18n.t('flowIOSlots.freeString'),
    pre_select: i18n.t('flowIOSlots.preSelect'),
    auto_match: i18n.t('flowIOSlots.autoMatch'),
};

const normalizePhMode = (mode) => {
    const m = String(mode || 'free');
    if (m === 'pre' || m === 'choice') return 'pre_select';
    if (m === 'auto') return 'auto_match';
    return m;
};

// 内容里出现过的占位符 -> [{ name, modeLabel, choicesLabel, choicesText }]
function placeholderDetails(text, list, overrides) {
    const names = [];
    const re = /\[([A-Za-z0-9_]+)\]/g;
    let m;
    const value = String(text || '');
    while ((m = re.exec(value)) !== null) {
        if (!names.includes(m[1])) names.push(m[1]);
    }
    if (names.length === 0) return [];

    const byName = new Map(
        (list || []).filter((p) => p && p.name).map((p) => [p.name, p])
    );

    return names.map((name) => {
        const p = byName.get(name);
        const mode = normalizePhMode(p?.mode);
        // 保留空值选项（显示为“空值”）
        const choices = Array.isArray(p?.choices)
            ? p.choices.map((c) => String(c ?? ''))
            : [];
        const isFree = mode === 'free' || !mode;
        const phOverrides = (overrides && overrides.placeholders) || {};
        const phModes = (overrides && overrides.placeholderModes) || {};
        const rawSelected = Object.prototype.hasOwnProperty.call(phOverrides, name)
            ? String(phOverrides[name] ?? '')
            : null;
        // 初始化时自动选到默认（列表第一个）
        const defaultValue = choices[0];
        const isCustomMode = phModes[name] === 'custom';
        // 手写模式：不套用默认值，也不显示替代符
        const selected = isCustomMode
            ? ((rawSelected == null || rawSelected === '__EMPTY__' || rawSelected === '__UNSELECTED__')
                ? ''
                : rawSelected)
            : ((rawSelected == null || rawSelected === '')
                ? (defaultValue !== undefined ? defaultValue : '')
                : rawSelected);
        const isCustom = phModes[name] === 'custom';
        const isEmptyPicked = false;
        // 空值选项用哨兵值区分“未选择”
        // 替代符 -> 中文标签
        const choiceItems = choices.map((c) => ({
            value: c,
            label: c === '__EMPTY__' ? i18n.t('flowIOSlots.empty') : (c === '__UNSELECTED__' ? i18n.t('flowIOSlots.unselected') : c),
        }));
        return {
            name,
            modeLabel: PH_MODE_LABEL[mode] || PH_MODE_LABEL.free,
            mode,
            choicesLabel: mode === 'auto_match' ? i18n.t('flowIOSlots.autoMatchContent') : i18n.t('flowIOSlots.selectableContent'),
            choicesText: choiceItems.map((c) => c.label).join('、'),
            choiceItems,
            selected,
            isCustom,
            isEmptyPicked,
            isUnselected: false,
            hasSelection: !isCustom && choiceItems.some((c) => c.value === selected),
            // 只有“手动选择 / 自动匹配”才展示可选内容；自由字符串不展示旧的残留值
            hasChoices: !isFree && choices.length > 0,
        };
    });
}

// 内容里的全局占位符 [p_x] -> 对应颜色的块（显示名字）
const PH_TOKEN_SPLIT_RE = /(\[[A-Za-z0-9_]+\])/g;

function renderPlaceholderText(text, colorMap, phMap) {
    const value = text == null ? '' : String(text);
    if (value.indexOf('[') < 0) return value;
    const pieces = value.split(PH_TOKEN_SPLIT_RE);
    return pieces.map((piece, i) => {
        const m = /^\[([A-Za-z0-9_]+)\]$/.exec(piece);
        if (!m) return <span key={i}>{piece}</span>;
        const name = m[1];
        if (!colorMap || !colorMap[name]) return <span key={i}>{piece}</span>;
        const p = phMap?.get?.(name);
        let display = name;
        if (p) {
            const mode = normalizePhMode(p.mode);
            const choices = Array.isArray(p.choices) ? p.choices.map((c) => String(c ?? '')) : [];
            const label = (v) => (v === '__EMPTY__' ? i18n.t('flowIOSlots.empty') : v === '__UNSELECTED__' ? i18n.t('flowIOSlots.unselected') : v);
            if (mode === 'free') display = p.display || '';
            else if (mode === 'auto_match') display = choices.length ? `[ ${choices.map(label).join(' / ')} ]` : `[ ${i18n.t('flowIOSlots.unselected')} ]`;
            else display = `{ ${choices.length ? choices.map(label).join(' / ') : i18n.t('flowIOSlots.unselected')} }`;
        }
        const style = buildPhStyle(colorMap[name], { fontSize: 10, height: 15, padding: '0 3px' });
        return (
            <span key={i} style={style} title={name}>
                {display}
            </span>
        );
    });
}

// 一行里的三部分：编号 / 名称 / 内容
function rowParts(item, i) {
    const no = i + 1;
    const itemType = (() => {
        if (!item || typeof item !== 'object') return '';
        if (item.shape === 'path') return 'file';
        if (item.shape === 'dir') return 'folder';
        if (item.shape === 'scalar') return 'text';
        return typeof item.type === 'string' ? item.type : '';
    })();
    if (item == null) return { no, name: '', content: '', type: '' };
    if (typeof item === 'string') return { no, name: '', content: item, type: '' };
    if (typeof item !== 'object') return { no, name: '', content: String(item), type: '' };

    const name = typeof item.name === 'string' ? item.name : '';

    let content = '';
    if (item.type === 'var') {
        content = item.name ? `${item.name}` : '';
    } else {
        const v = item.value;
        if (typeof v === 'string') content = v;
        else if (typeof v === 'number' || typeof v === 'boolean') content = String(v);
        else if (v && typeof v === 'object' && typeof v.text === 'string') content = v.text;
    }

    return { no, name, content, type: itemType };
}

function slotsOf(node) {
    const snap = node?.snapshot || {};
    return {
        inputs: Array.isArray(snap.inputList) ? snap.inputList : [],
        outputs: Array.isArray(snap.outputList) ? snap.outputList : [],
    };
}

/**
 * 节点输入/输出浮窗
 * mode: 'node' | 'input' | 'output' | 'edge'
 * edge 模式：A 列 = 起点的输出，B 列 = 终点的输入；按住 A 的圆点拖到 B 的圆点松手即建立对应
 */
export default function IOSlotsPanel({
    // props
    mode,
    node,
    edge,
    fromNode,
    toNode,
    viaNode,
    anchor,
    getBounds,
    meta = {},
    blockedB,
    blockedBInputs,
    usedInputs,
    mergeChecks,
    outputCounts,
    inputTotalCounts,
    inputCurrentCounts,
    placeholders = [],
    aUnique = false,
    usedAnywhere,
    portalTarget,
    onPlaceholderOverride,
    extractorSourceNode,
    branchSelect,
    directRoute = false,
    directFromSlots = [],
    directToSlots = [],
    directFromLabel = 'A',
    directToLabel = 'B',
    directFromIsInput = false,
    directToIsOutput = false,
    onExtractorChange,
    onCreateExtractorOutput,
    onDeleteExtractorOutput,
    onUpdateExtractorOutput,
    onChangeMeta,
    cleanupOutputs = [],
    onSetOutputCleanup,
    onDeleteEdge,
    onClose,
    initialPos = null,
    onPosChange,
}) {
    const { t } = useTranslation();
    const panelRef = useRef(null);
    const bodyRef = useRef(null);
    const getBoundsRef = useRef(getBounds);
    getBoundsRef.current = getBounds;

    const aNode = mode === 'edge' ? fromNode : node;
    const bNode = mode === 'edge' ? toNode : node;
    const isDirectRoute = mode === 'edge' && directRoute;
    const aSlots = isDirectRoute
        ? (directFromIsInput ? { inputs: directFromSlots, outputs: [] } : { inputs: [], outputs: directFromSlots })
        : slotsOf(aNode);
    const bSlots = isDirectRoute
        ? (directToIsOutput ? { inputs: [], outputs: directToSlots } : { inputs: directToSlots, outputs: [] })
        : slotsOf(bNode);

    const isInputSource = mode === 'input-source';
    const isOutputSource = mode === 'output-source';

    const aIsInputNode = isDirectRoute ? directFromIsInput : (aNode?.node_type === 'input');
    const bIsOutputNode = isDirectRoute ? directToIsOutput : (bNode?.node_type === 'output');
    const listA = mode === 'output' ? []
        : (mode === 'edge'
            ? (aIsInputNode ? aSlots.inputs : aSlots.outputs)
            : (isOutputSource ? aSlots.outputs : aSlots.inputs));
    const listB = (mode === 'input' || isInputSource || isOutputSource) ? []
        : (mode === 'edge' ? (bIsOutputNode ? bSlots.outputs : bSlots.inputs) : aSlots.outputs);

    const isEdge = mode === 'edge';
    const isExtractor = mode === 'extractor';
    const isExtractorEdge = mode === 'extractor-edge';
    // 单列模式没有列标题，内容直接从顶部开始
    const listTop = (isInputSource || isOutputSource) ? 10 : LIST_TOP;
    const LEFT_X = isEdge ? EDGE_LEFT_X : NODE_LEFT_X;
    const RIGHT_X = isEdge ? EDGE_RIGHT_X : NODE_RIGHT_X;

    // 中间“占位符”列只展示“执行前手动选择”这一种；
    // 自由字符串 / 自动匹配不在属性浮窗里显示。
    const midPhSource = (aNode?.node_type === 'input' || aNode?.node_type === 'output')
        ? (placeholders || [])
        : (aNode?.snapshot?.placeholders || []);
    const midPhs = mode === 'node'
        ? midPhSource.filter((p) => p && p.name && normalizePhMode(p?.mode) === 'pre_select')
        : [];
    // 输入、输出都为空时不展示中间占位符列
    const showMid = false;
    const mPhColorMap = useMemo(() => {
        const map = {};
        for (const p of (aNode?.snapshot?.placeholders || [])) {
            if (p && p.name && p.color != null) map[p.name] = colorToCss(normalizeColor(p.color));
        }
        return map;
    }, [aNode]);
    const MID_W = 240;
    const MID_GAP_L = 36;   // 左侧留出“✓”徽标的位置
    const MID_GAP_R = 18;
    const midX = LEFT_X + COL_W + MID_GAP_L;
    const rightXEff = showMid ? midX + MID_W + MID_GAP_R : RIGHT_X;
    const isSingleCol = isInputSource || isOutputSource;
    // 右侧要给“✓ / 未使用 / N 次引用 / 当前”这些徽标留位置
    const panelWidth = isExtractor ? 900 : isExtractorEdge ? 380 : (isSingleCol ? 380 : (showMid ? rightXEff + COL_W + 76 : PANEL_W));
    const midTop = listTop;

    // 列内展示方式：默认（名称+内容）/ 只看名称 / 只看内容（不影响 tooltip）
    const [displayMode, setDisplayMode] = useState('default');
    const [cleanupMode, setCleanupMode] = useState(false);
    const cleanupSlotIds = useMemo(() => new Set((cleanupOutputs || []).map((entry) => String(entry?.slotId || ''))), [cleanupOutputs]);
    // 中间列手写输入：本地草稿，失焦/回车才写回节点，避免输入时整张画布重渲染
    const [phDraft, setPhDraft] = useState({});
    // 预设/手写切换的本地状态（切换本身不写节点，避免卡顿）
    const [phModesLocal, setPhModesLocal] = useState({});

    const metaRef = useRef(meta);
    metaRef.current = meta;
    const onChangeMetaRef = useRef(onChangeMeta);
    onChangeMetaRef.current = onChangeMeta;

    const isValidOrder = (arr, len) => (
        Array.isArray(arr)
        && arr.length === len
        && arr.every(n => Number.isInteger(n) && n >= 0 && n < len)
        && new Set(arr).size === len
    );
    const defaultOrder = (len) => Array.from({ length: len }, (_, i) => i);

    // 对应关系用本地状态渲染：提交后立即生效，不依赖父级回传时序
    const [localMapping, setLocalMapping] = useState(() => (Array.isArray(meta.mapping) ? meta.mapping : []));
    const localMappingRef = useRef(localMapping);
    localMappingRef.current = localMapping;
    const mappingEdgeIdRef = useRef(edge?.id);
    useEffect(() => {
        if (mappingEdgeIdRef.current === edge?.id) return;
        mappingEdgeIdRef.current = edge?.id;
        setLocalMapping(Array.isArray(meta.mapping) ? meta.mapping : []);
    }, [edge?.id, meta]);

    // 打开/恢复时校验：索引超范围的对应关系直接丢弃
    const mapping = useMemo(() => {
        const valid = (localMapping || []).filter(
            (m) => m && Number.isInteger(m.from) && Number.isInteger(m.to)
                && m.from >= 0 && m.from < listA.length
                && m.to >= 0 && m.to < listB.length
        );
        // 一个输入行只能来自一个输出行：同一 to 只保留最后一条（兼容历史脏数据）
        const seenTo = new Set();
        const dedup = [];
        for (let i = valid.length - 1; i >= 0; i -= 1) {
            const m = valid[i];
            if (seenTo.has(m.to)) continue;
            seenTo.add(m.to);
            dedup.unshift(m);
        }
        return dedup;
    }, [localMapping, listA.length, listB.length]);

    const [orderA, setOrderA] = useState(() => (isValidOrder(meta.orderA, listA.length) ? meta.orderA : defaultOrder(listA.length)));
    const [orderB, setOrderB] = useState(() => (isValidOrder(meta.orderB, listB.length) ? meta.orderB : defaultOrder(listB.length)));

    // 占位符只在“同一层级”内部有效：普通节点用它自己的，只有输入/输出组件代表整个流程
    const phListForNode = (n) => {
        if (!n) return [];
        if (n.node_type === 'input' || n.node_type === 'output') return placeholders || [];
        return Array.isArray(n.snapshot?.placeholders) ? n.snapshot.placeholders : [];
    };

    const aPhList = useMemo(() => phListForNode(aNode), [aNode, placeholders]);
    const bPhList = useMemo(() => phListForNode(bNode), [bNode, placeholders]);
    const aPhMap = useMemo(() => new Map(aPhList.filter((p) => p?.name).map((p) => [p.name, p])), [aPhList]);
    const bPhMap = useMemo(() => new Map(bPhList.filter((p) => p?.name).map((p) => [p.name, p])), [bPhList]);

    const colorMapFromList = (list) => {
        const map = {};
        for (const p of list || []) {
            if (!p || !p.name) continue;
            if (p.color != null) map[p.name] = colorToCss(normalizeColor(p.color));
        }
        return map;
    };

    const aColorMap = useMemo(() => colorMapFromList(aPhList), [aPhList]);
    const bColorMap = useMemo(() => colorMapFromList(bPhList), [bPhList]);

    const phColorMap = useMemo(() => {
        const map = {};
        for (const p of placeholders || []) {
            if (!p || !p.name) continue;
            if (p.color != null) map[p.name] = colorToCss(normalizeColor(p.color));
        }
        return map;
    }, [placeholders]);


    const blockedSet = useMemo(
        () => (blockedB instanceof Set ? blockedB : new Set()),
        [blockedB]
    );
    // B 列只展示“未被其它连线占用”的输入
    const visibleOrderB = useMemo(
        () => orderB,
        [orderB, blockedSet]
    );
    const orderARef = useRef(orderA);
    orderARef.current = orderA;
    const orderBRef = useRef(orderB);
    orderBRef.current = orderB;

    const [confirmDelete, setConfirmDelete] = useState(false);
    const confirmDeleteTimerRef = useRef(null);

    const [dragRow, setDragRow] = useState(null);   // { col, key, dy }
    const [connect, setConnect] = useState(null);   // { from, px, py, over }
    const connectRef = useRef(null);
    connectRef.current = connect;

    useEffect(() => {
        setOrderA(isValidOrder(meta.orderA, listA.length) ? meta.orderA : defaultOrder(listA.length));
    }, [listA.length, aNode?.id, mode, edge?.id, meta.orderA]);

    useEffect(() => {
        setOrderB(isValidOrder(meta.orderB, listB.length) ? meta.orderB : defaultOrder(listB.length));
    }, [listB.length, bNode?.id, mode, edge?.id, meta.orderB]);

    // ---------- 面板位置（使用画布容器内的局部坐标） ----------
    const clampToBounds = (x, y) => {
        const b = getBoundsRef.current?.();
        const el = panelRef.current;
        if (!b) {
            const maxX = (typeof window !== 'undefined' ? window.innerWidth : 1200) - panelWidth - 12;
            const maxY = (typeof window !== 'undefined' ? window.innerHeight : 800) - 220;
            return { x: Math.max(8, Math.min(x, Math.max(8, maxX))), y: Math.max(8, Math.min(y, Math.max(8, maxY))) };
        }
        const w = el?.offsetWidth || panelWidth;
        const h = el?.offsetHeight || 220;
        const minX = 6;
        const minY = 6;
        const maxX = Math.max(minX, b.width - w - 6);
        const maxY = Math.max(minY, b.height - h - 6);
        return { x: Math.min(Math.max(x, minX), maxX), y: Math.min(Math.max(y, minY), maxY) };
    };

    const [pos, setPos] = useState(() => {
        if (initialPos && Number.isFinite(initialPos.x) && Number.isFinite(initialPos.y)) {
            return { x: initialPos.x, y: initialPos.y };
        }
        const b = getBoundsRef.current?.();
        const left = b?.left || 0;
        const top = b?.top || 0;
        const ax = Number.isFinite(anchor?.x) ? anchor.x - left + 14 : 120;
        const ay = Number.isFinite(anchor?.y) ? anchor.y - top + 14 : 80;
        return { x: ax, y: ay };
    });

    // 卸载（藏起浮窗 / 切 tab）时把本地编辑状态刷回 meta，避免丢
    useEffect(() => () => {
        if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
        setDragging(false);
        if (mode === 'edge') {
            onChangeMetaRef.current?.({
                ...metaRef.current,
                mapping: localMappingRef.current,
                orderA: orderARef.current,
                orderB: orderBRef.current,
            });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        const p = posRef.current;
        const next = clampToBounds(p.x, p.y);
        setPos(next);
        onPosChange?.(next);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const posRef = useRef(pos);
    posRef.current = pos;
    const startPanelDrag = (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const startX = e.clientX;
        const startY = e.clientY;
        const { x, y } = posRef.current;
        const panel = panelRef.current;
        if (panel) panel.style.willChange = 'transform';
        const bounds = getBoundsRef.current?.();
        const panelW = panel?.offsetWidth || panelWidth;
        const panelH = panel?.offsetHeight || 220;
        const maxX = bounds ? Math.max(6, bounds.width - panelW - 6) : Math.max(6, window.innerWidth - panelW - 12);
        const maxY = bounds ? Math.max(6, bounds.height - panelH - 6) : Math.max(6, window.innerHeight - panelH - 12);
        const clamp = (nextX, nextY) => ({
            x: Math.min(Math.max(nextX, 6), maxX),
            y: Math.min(Math.max(nextY, 6), maxY),
        });
        let last = null;
        let pending = null;
        let frame = 0;
        const paint = () => {
            frame = 0;
            if (!panel || !pending) return;
            panel.style.transform = `translate3d(${pending.x - x}px, ${pending.y - y}px, 0)`;
        };
        const onMove = (ev) => {
            last = clamp(x + ev.clientX - startX, y + ev.clientY - startY);
            pending = last;
            if (!frame) frame = requestAnimationFrame(paint);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            frame = 0;
            setDragging(false);
            if (last) {
                setPos(last);
                onPosChange?.(last);   // 拖动结束才回写，避免画布每帧重渲染
                requestAnimationFrame(() => {
                    if (!panel) return;
                    panel.style.transform = '';
                    panel.style.willChange = '';
                });
            } else if (panel) {
                panel.style.transform = '';
                panel.style.willChange = '';
            }
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    // ---------- 行拖动（带过渡动画） ----------
    const rowDragRef = useRef(null);
    const startRowDrag = (e, col, key) => {
        if (e.button !== 0) return;
        if (connectRef.current?.from != null) return;
        e.stopPropagation();
        e.preventDefault();
        rowDragRef.current = { col, key, startY: e.clientY, dy: 0, armed: false };
        setRowTip(null);
    };

    useEffect(() => {
        const onMove = (e) => {
            const d = rowDragRef.current;
            if (!d) return;
            if (!d.armed) {
                if (Math.abs(e.clientY - d.startY) < 4) return;
                d.armed = true;
                setDragRow({ col: d.col, key: d.key, dy: 0 });
                setDragging(true);
            }

            const colRef = d.col === 'A' ? orderARef : orderBRef;
            const setter = d.col === 'A' ? setOrderA : setOrderB;
            const next = [...colRef.current];
            let visual = next.indexOf(d.key);
            if (visual < 0) return;

            let dy = e.clientY - d.startY + (d.handled || 0);
            let changed = false;

            while (dy > ROW_H / 2 && visual < next.length - 1) {
                [next[visual], next[visual + 1]] = [next[visual + 1], next[visual]];
                visual += 1;
                dy -= ROW_H;
                changed = true;
            }
            while (dy < -ROW_H / 2 && visual > 0) {
                [next[visual], next[visual - 1]] = [next[visual - 1], next[visual]];
                visual -= 1;
                dy += ROW_H;
                changed = true;
            }

            if (changed) {
                setter(next);
                onChangeMeta?.({
                    ...metaRef.current,
                    [d.col === 'A' ? 'orderA' : 'orderB']: next,
                });
            }
            d.handled = dy - (e.clientY - d.startY);
            setDragRow({ col: d.col, key: d.key, dy });
        };

        const onUp = () => {
            rowDragRef.current = null;
            setDragRow(null);
            setDragging(false);
        };

        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, []);

    // ---------- 圆点拖拽连线 ----------
    const committedRef = useRef(false);

    // 右键取消某一条对应
    const removeMappingFor = (side, idx) => {
        const cur = Array.isArray(localMappingRef.current) ? localMappingRef.current : [];
        const next = cur.filter((m) => (side === 'A' ? m.from !== idx : m.to !== idx));
        if (next.length === cur.length) return;
        setLocalMapping(next);
        onChangeMeta?.({ ...metaRef.current, mapping: next });
    };

    const removeMappingPair = (from, to) => {
        const cur = Array.isArray(localMappingRef.current) ? localMappingRef.current : [];
        const next = cur.filter((m) => !(m && m.from === from && m.to === to));
        if (next.length === cur.length) return;
        setLocalMapping(next);
        onChangeMeta?.({ ...metaRef.current, mapping: next });
    };

    const connectTo = useCallback((from, to) => {
        if (from == null || to == null) return;
        if (blockedBInputs && blockedBInputs.has(to)) return;   // 已被其它连线占用
        const cur = Array.isArray(localMappingRef.current) ? localMappingRef.current : [];
        // 目标是输出组件时：同一个输出只能对应输出列表里的一个值（一对一）
        // 否则允许同一个输出连多个输入（一对多），只去掉完全相同的这一对
        // 规则：一个输入行只能来自一个输出行（禁止多对一）；
        //       目标是输出组件时，同一个输出也只能对应一个值（一对一）。
        const next = cur.filter((m) => {
            if (!m) return false;
            if (m.to === to) return false;                    // 输入行已被占用 → 替换
            if (aUnique && m.from === from) return false;     // 输出组件：源唯一
            return true;
        });
        next.push({ from, to });

        committedRef.current = true;
        setLocalMapping(next);                                   // 先把线画上
        onChangeMeta?.({ ...metaRef.current, mapping: next });    // 再持久化
    }, [onChangeMeta, blockedBInputs]);

    const startConnect = (e, idx) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.preventDefault();
        committedRef.current = false;
        setDragging(true);
        const r = bodyRef.current?.getBoundingClientRect();
        setConnect({
            from: idx,
            over: null,
            dragging: false,
            startX: e.clientX,
            startY: e.clientY,
            px: r ? e.clientX - r.left : 0,
            py: r ? e.clientY - r.top : 0,
        });
    };

    useEffect(() => {
        const onMove = (e) => {
            const c = connectRef.current;
            if (!c) return;
            const r = bodyRef.current?.getBoundingClientRect();
            if (!r) return;
            const dragging = c.dragging
                || (Math.abs(e.clientX - c.startX) + Math.abs(e.clientY - c.startY) > 3);
            setConnect({ ...c, dragging, px: e.clientX - r.left, py: e.clientY - r.top });
        };
        const onUp = (e) => {
            const c = connectRef.current;
            if (committedRef.current) {       // B 圆点自己已经提交过
                committedRef.current = false;
                return;
            }
            if (!c) return;
            if (!c.dragging) return;          // 只是单击：保留选中，等点击另一侧的圆点

            // 用命中检测判断松手位置，避免依赖 mouseenter 状态导致“松手连不上”
            let to = c.over;
            try {
                const el = document.elementFromPoint(e.clientX, e.clientY);
                const dotEl = el && el.closest ? el.closest('[data-b-dot]') : null;
                const rowEl = el && el.closest ? el.closest('[data-b-row]') : null;
                if (dotEl) {
                    const n = Number(dotEl.getAttribute('data-b-dot'));
                    if (!Number.isNaN(n)) to = n;
                } else if (rowEl) {
                    const n = Number(rowEl.getAttribute('data-b-row'));
                    if (!Number.isNaN(n)) to = n;
                }
            } catch (_) { /* ignore */ }

            if (to != null) connectTo(c.from, to);
            setConnect(null);
            setDragging(false);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
        return () => {
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
        };
    }, [connectTo, onChangeMeta]);

    // 整行 hover：名称或内容任一被截断就弹 tooltip，且两者都完整显示
    const [rowTip, setRowTip] = useState(null);

    const handleRowEnter = (e, parts, col) => {
        if (dragRow) return;   // 拖动排序时不弹
        const row = e.currentTarget;
        if (!row || !row.querySelector) return;
        if (cleanupMode) return;

        const rect = row.getBoundingClientRect();
        const width = 340;
        let x = rect.left;
        if (x + width + 12 > window.innerWidth) x = Math.max(8, window.innerWidth - width - 12);
        let y = rect.bottom + 4;
        if (y + 140 > window.innerHeight) y = Math.max(8, rect.top - 140);

        setRowTip({
            x,
            y,
            name: parts.name || '',
            content: parts.content || '',
            type: parts.type || '',
            col,
            colorMap: col === 'A' ? aColorMap : bColorMap,
            phList: col === 'A' ? aPhList : bPhList,
        });
    };

    const rowY = (visual) => listTop + visual * ROW_H + ROW_H / 2;


    const title = isExtractor ? (
        <span className="truncate min-w-0">{localizeNodeName(node?.snapshot, t) || t('flowIOSlots.paramParser')}</span>
    ) : isExtractorEdge ? (
        <span className="flex items-center gap-1 min-w-0">
            <span className="truncate min-w-0">{localizeNodeName(fromNode?.snapshot, t) || fromNode?.source?.name || t('flowIOSlots.upstreamElement')}</span>
            <ArrowRightIcon className="w-3 h-3 flex-shrink-0" />
            <span className="truncate min-w-0">{localizeNodeName(toNode?.snapshot, t) || t('flowIOSlots.paramParser')}</span>
        </span>
    ) : mode === 'edge' ? (
        <>
            <span className="truncate min-w-0">{isDirectRoute ? directFromLabel : (aIsInputNode ? t('flowIOSlots.inputWholeFlow') : (localizeNodeName(fromNode?.snapshot, t) || t('flowIOSlots.aLabel')))}</span>
            <ArrowRightIcon className="w-3 h-3 flex-shrink-0" />
            {viaNode && (
                <>
                    <span className="truncate min-w-0">{isDirectRoute ? t('flowIOSlots.routePassthrough') : (localizeNodeName(viaNode?.snapshot, t) || t('flowIOSlots.branchLabel'))}</span>
                    <ArrowRightIcon className="w-3 h-3 flex-shrink-0" />
                </>
            )}
            <span className="truncate min-w-0">{isDirectRoute ? directToLabel : (bIsOutputNode ? t('flowIOSlots.outputWholeFlow') : (localizeNodeName(toNode?.snapshot, t) || t('flowIOSlots.bLabel')))}</span>
        </>
    ) : isInputSource ? (
        <span className="truncate min-w-0">{t('flowIOSlots.inputWholeFlow')}</span>
    ) : isOutputSource ? (
        <span className="truncate min-w-0">{t('flowIOSlots.outputWholeFlow')}</span>
    ) : (
        <span className="truncate min-w-0">{localizeNodeName(node?.snapshot, t) || t('flowIOSlots.nodeLabel')}</span>
    );

    const bodyH = isExtractor ? 540 : (isExtractorEdge ? 110 : Math.max(listA.length, listB.length, showMid ? midPhs.length : 0) * ROW_H + listTop + 12);

    const renderRows = (list, order, col) => (
        <div className="absolute" style={{ left: col === 'A' ? LEFT_X : rightXEff, top: listTop, width: COL_W }}>
            {order.map((idx, visual) => {
                const item = list[idx];
                const mapped = (mapping || []).some((m) => (col === 'A' ? m.from === idx : m.to === idx));
                const parts = rowParts(item, idx);
                if (parts.content === '<parsed from argument parser>') parts.content = '';

                const dragging = dragRow && dragRow.col === col && dragRow.key === idx;


                const nameW = parts.name ? textWidth(parts.name, '11px sans-serif') : 0;
                const contentW = parts.content ? textWidth(parts.content, '12px Consolas, monospace') : 0;
                const slotShape = String(item?.shape || '').toLowerCase();
                const slotType = String(item?.type || '').toLowerCase();
                const isFileSlot = slotShape === 'path'
                    || slotType === 'file' || slotType === 'path' || slotType === 'folder' || slotType === 'dir';
                const isDirSlot = slotShape === 'dir' || slotType === 'folder' || slotType === 'dir';
                const colorMapForRow = col === 'A' ? aColorMap : bColorMap;
                const rowInnerW = COL_W - 16 - 16 - 8;   // 行内可用宽度（padding + 编号 + 间距）
                const showContent = !!parts.content && nameW <= 160 && (Math.min(nameW, 170) + contentW + 8 <= rowInnerW);
                const showNameCol = displayMode !== 'content';
                const showContentCol = displayMode === 'name'
                    ? false
                    : (displayMode === 'content' ? !!parts.content : showContent);
                const top = visual * ROW_H + (dragging ? dragRow.dy : 0);

                return (
                    <div
                        key={`${col}_${idx}`}
                        data-b-row={col === 'B' ? idx : undefined}
                        data-content-hidden={showContentCol ? undefined : '1'}
                        onMouseEnter={() => {
                            if (col !== 'B') return;
                            setConnect((c) => (c && c.over !== idx ? { ...c, over: idx } : c));
                        }}
                        onMouseUp={(e) => {
                            if (col !== 'B') return;
                            const c = connectRef.current;
                            if (c && c.from != null) {
                                e.stopPropagation();
                                connectTo(c.from, idx);
                                setConnect(null);
                                setDragging(false);
                            }
                        }}
                        onClick={(e) => {
                            if (col !== 'B') return;
                            const c = connectRef.current;
                            if (c && c.from != null) {
                                e.stopPropagation();
                                connectTo(c.from, idx);
                                setConnect(null);
                                setDragging(false);
                            }
                        }}
                        className={`absolute left-0 right-0 flex items-center gap-1 px-2 rounded border cursor-grab active:cursor-grabbing text-left
                            ${mapped
                                ? (isDirSlot
                                    ? 'bg-[#fff5e3] border-[#4a90d9] ring-1 ring-[#4a90d9]/40'
                                    : (isFileSlot
                                        ? 'bg-[#e8f7ee] border-[#2f7d4a] ring-1 ring-[#2f7d4a]/35'
                                        : 'bg-[#eef5ff] border-[#4a90d9] ring-1 ring-[#4a90d9]/40'))
                                : (isDirSlot
                                    ? 'bg-[#fffaf3] border-[#ecdfc8] hover:border-[#d9c49a]'
                                    : (isFileSlot
                                        ? 'bg-[#eef8f2] border-[#c8e6d3] hover:border-[#8fc5a8]'
                                        : 'bg-[#f4f8ff] border-[#d5e3f7] hover:border-[#a8c4ea]'))}
                            ${dragging ? 'shadow-lg z-10' : ''}`}
                        style={{
                            top,
                            height: ROW_H - ROW_GAP,
                            transition: dragging ? 'none' : 'top 140ms ease',
                        }}
                        onMouseDown={(e) => startRowDrag(e, col, idx)}
                        onMouseEnter={(e) => handleRowEnter(e, parts, col)}
                        onMouseLeave={() => setRowTip(null)}
                        onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            removeMappingFor(col, idx);
                        }}
                    >
                        <span className="w-4 h-4 flex items-center justify-center text-[10px] text-[#888] flex-shrink-0">
                            {parts.no}
                        </span>
                        {showNameCol && parts.name && (
                            <span
                                data-slot="name"
                                data-full={parts.name}
                                className="flex-shrink-0 max-w-[170px] truncate text-[11px] text-[#333]"
                            >
                                {parts.name}
                            </span>
                        )}
                        {showContentCol && (
                            <span
                                data-slot="content"
                                data-full={parts.content || ''}
                                className="flex-1 min-w-0 truncate text-[12px] text-[#aaaaaa] font-mono"
                            >
                                {renderPlaceholderText(
                                    parts.content,
                                    colorMapForRow,
                                    col === 'A' ? aPhMap : bPhMap
                                )}
                            </span>
                        )}

                        {mode === 'node' && col === 'A' && usedInputs?.has?.(idx) && (
                            <span
                                className="absolute left-full ml-1.5 top-1/2 -translate-y-1/2 text-[12px] font-bold text-[#34c46a] pointer-events-none"
                                title={t('flowIOSlots.inputConnectedTitle')}
                            >
                                ✓
                            </span>
                        )}
                        {mode === 'node' && col === 'A' && (mergeChecks?.get?.(idx) || 0) > 0 && (
                            <span
                                className={`absolute left-full ${usedInputs?.has?.(idx) ? 'ml-6' : 'ml-1.5'} top-1/2 -translate-y-1/2 text-[11px] font-bold text-[#34c46a] pointer-events-none`}
                                title={t('flowIOSlots.allMergeTitle')}
                            >
                                {'✓'.repeat(Math.min(4, mergeChecks.get(idx)))}
                            </span>
                        )}
                        {isOutputSource && col === 'A' && usedAnywhere?.has?.(idx) && (
                            <span className="absolute left-full ml-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1 pointer-events-none">
                                <span className="text-[12px] font-bold text-[#34c46a]" title={t('flowIOSlots.outputMappedTitle')}>✓</span>
                                {(outputCounts?.get?.(idx) || 0) > 0 && (
                                    <span
                                        className="text-[10px] leading-4 px-1 rounded whitespace-nowrap"
                                        style={{ background: '#ffffff', color: '#4a90d9', border: '1px solid #4a90d9' }}
                                        title={t('flowIOSlots.usedByOutput')}
                                    >
                                        {t('flowIOSlots.current')}
                                    </span>
                                )}
                            </span>
                        )}
                                                {mode === 'node' && col === 'B' && cleanupMode && (() => {
                            const key = String(item?.slotId || item?.name || idx);
                            const checked = !!item?.cleanup || cleanupSlotIds.has(key);
                            return (
                                <span className="absolute left-full ml-12 top-1/2 -translate-y-1/2 flex items-center justify-center w-6 h-6" onMouseDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
                                    <button
                                        type="button"
                                        role="checkbox"
                                        aria-checked={checked}
                                        onMouseDown={(e) => { e.stopPropagation(); e.preventDefault(); onSetOutputCleanup?.(key, !checked); }}
                                        onPointerDown={(e) => e.stopPropagation()}
                                        onClick={(e) => e.stopPropagation()}
                                        className={`w-4 h-4 rounded border flex items-center justify-center text-[10px] leading-none ${checked ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-white border-[#b8b8b8] text-transparent hover:border-[#4a90d9]'}`}
                                        title={t('flowCleanup.toggle')}
                                    >✓</button>
                                </span>
                            );
                        })()}
                        {mode === 'node' && col === 'B' && !cleanupMode && (item?.cleanup || cleanupSlotIds.has(String(item?.slotId || item?.name || idx))) && (
                            <span className="absolute left-full ml-14 top-1/2 -translate-y-1/2 text-[#b03030] cursor-pointer" title={t('flowCleanup.toggle')} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setCleanupMode(true); }}>
                                <svg viewBox="0 0 1024 1024" className="w-3.5 h-3.5" fill="currentColor" aria-hidden="true"><path d="M861.184 192.512q30.72 0 50.688 10.24t31.744 25.6 16.384 33.28 4.608 33.28q0 7.168-0.512 11.264t-0.512 7.168l0 6.144-67.584 0 0 537.6q0 20.48-8.192 39.424t-23.552 33.28-37.376 23.04-50.688 8.704l-456.704 0q-26.624 0-50.176-8.192t-40.448-23.04-26.624-35.84-9.728-47.616l0-527.36-63.488 0q-1.024-1.024-1.024-5.12-1.024-5.12-1.024-31.744 0-13.312 6.144-29.696t18.432-30.208 31.744-23.04 46.08-9.216l91.136 0 0-62.464q0-26.624 18.432-45.568t45.056-18.944l320.512 0q35.84 0 49.664 18.944t13.824 45.568l0 63.488q21.504 1.024 46.08 1.024l47.104 0zM384 192.512l320.512 0 0-64.512-320.512 0 0 64.512zM352.256 840.704q32.768 0 32.768-41.984l0-475.136-63.488 0 0 475.136q0 21.504 6.656 31.744t24.064 10.24zM545.792 839.68q17.408 0 23.552-9.728t6.144-31.232l0-475.136-63.488 0 0 475.136q0 40.96 33.792 40.96zM738.304 837.632q18.432 0 24.576-9.728t6.144-31.232l0-473.088-64.512 0 0 473.088q0 40.96 33.792 40.96z" /></svg>
                            </span>
                        )}
                        {mode === 'node' && col === 'B' && (
                            <span
                                className={`absolute left-full ml-1.5 top-1/2 -translate-y-1/2 text-[10px] whitespace-nowrap pointer-events-none ${(outputCounts?.get?.(idx) || 0) > 0 ? 'text-[#666]' : 'text-[#aaaaaa]'}`}
                                title={t('flowIOSlots.refCount')}
                            >
                                {(outputCounts?.get?.(idx) || 0) > 0
                                    ? t('flowIOSlots.refsCount', { count: outputCounts.get(idx) })
                                    : t('flowIOSlots.unused')}
                            </span>
                        )}
                        {isInputSource && col === 'A' && (() => {
                            const total = inputTotalCounts?.get?.(idx) || 0;
                            const current = inputCurrentCounts?.get?.(idx) || 0;
                            return (
                                <span
                                    className={`absolute left-full ml-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1 text-[10px] whitespace-nowrap pointer-events-none ${total > 0 ? 'text-[#666]' : 'text-[#aaaaaa]'}`}
                                >
                                    <span title={t('flowIOSlots.totalRefs')}>
                                        {total > 0 ? t('flowIOSlots.totalCount', { count: total }) : t('flowIOSlots.unused')}
                                    </span>
                                    {total > 0 && (
                                        <span
                                            className="px-1 rounded border border-[#c8d8ea] bg-white text-[#4a90d9]"
                                            title={t('flowIOSlots.currentRefs')}
                                        >
                                            {t('flowIOSlots.currentCount', { count: current })}
                                        </span>
                                    )}
                                </span>
                            );
                        })()}

                        {mode === 'edge' && col === 'A' && (
                            <span
                                onMouseDown={(e) => startConnect(e, idx)}
                                className={`absolute w-3.5 h-3.5 rounded-full border cursor-crosshair
                                    ${connect?.from === idx ? 'bg-[#4a90d9] border-[#2d6bb3]' : 'bg-white border-[#4a90d9] hover:bg-[#dbe9f8]'}`}
                                style={{ right: -7, top: '50%', marginTop: -7 }}
                                title={t('flowIOSlots.dragToB')}
                            />
                        )}
                        {mode === 'edge' && col === 'B' && (
                            <span
                                data-b-dot={idx}
                                onMouseDown={(e) => e.stopPropagation()}
                                onMouseUp={(e) => {
                                    e.stopPropagation();
                                    const c = connectRef.current;
                                    if (c && c.from != null) {
                                        connectTo(c.from, idx);
                                        setConnect(null);
                                    }
                                }}
                                onMouseEnter={() => setConnect((c) => (c ? { ...c, over: idx } : c))}
                                onMouseLeave={() => setConnect((c) => (c && c.over === idx ? { ...c, over: null } : c))}
                                className={`absolute w-3.5 h-3.5 rounded-full border flex items-center justify-center ${
                                    (blockedBInputs && blockedBInputs.has(idx))
                                        ? 'bg-[#f2f2f2] border-[#bbbbbb] cursor-not-allowed text-[#999]'
                                        : (connect?.over === idx
                                            ? 'bg-[#4a90d9] border-[#2d6bb3] cursor-crosshair'
                                            : 'bg-white border-[#4a90d9] hover:bg-[#dbe9f8] cursor-crosshair')}`}
                                style={{ left: -7, top: '50%', marginTop: -7 }}
                                title={(blockedBInputs && blockedBInputs.has(idx)) ? t('flowIOSlots.inputBlocked') : t('flowIOSlots.dragHere')}
                            >
                                {(blockedBInputs && blockedBInputs.has(idx)) && (
                                    <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 pointer-events-none" stroke="currentColor" strokeWidth="1.6" fill="none">
                                        <line x1="2.5" y1="2.5" x2="7.5" y2="7.5" />
                                        <line x1="7.5" y1="2.5" x2="2.5" y2="7.5" />
                                    </svg>
                                )}
                            </span>
                        )}
                    </div>
                );
            })}
        </div>
    );

    const aDotX = LEFT_X + COL_W;
    const bDotX = rightXEff;

    return (
        <div
            ref={panelRef}
            className="absolute z-[1000001] bg-[#f7f7f7] border border-[#c0c0c0] rounded-lg shadow-2xl select-none overflow-hidden"
            style={{ left: pos.x, top: pos.y, width: panelWidth }}
            onMouseDown={(e) => e.stopPropagation()}
        >
            <div
                className="flex items-center justify-between px-3 h-8 border-b border-[#d8d8d8] bg-[#efefef] rounded-t-lg cursor-move"
                onMouseDown={startPanelDrag}
            >
                <span className="flex items-center gap-1 min-w-0 text-[12px] font-semibold text-[#555]">{title}</span>
                <span className="flex items-center gap-1 flex-shrink-0">
                    {!isExtractor && !isExtractorEdge && (
                    <span
                        className="flex items-center rounded border border-[#d0d0d0] overflow-hidden"
                        onMouseDown={(e) => e.stopPropagation()}
                    >
                        {[['default', t('flowIOSlots.displayDefault')], ['name', t('flowIOSlots.displayName')], ['content', t('flowIOSlots.displayContent')]].map(([key, label]) => (
                            <button
                                key={key}
                                onClick={() => setDisplayMode(key)}
                                className={`px-1 text-[10px] leading-4 ${displayMode === key ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#666] hover:bg-[#eee]'} ${key !== 'default' ? 'border-l border-[#d0d0d0]' : ''}`}
                                title={key === 'default' ? t('flowIOSlots.nameContent') : (key === 'name' ? t('flowIOSlots.nameOnly') : t('flowIOSlots.contentOnly'))}
                            >
                                {label}
                            </button>
                        ))}
                    </span>
                    )}
                    <button
                        onClick={onClose}
                        className="w-5 h-5 flex items-center justify-center rounded text-[12px] text-[#888] hover:bg-[#ddd] hover:text-[#333]"
                        title={t('flowIOSlots.close')}
                    >
                        ✕
                    </button>
                </span>
            </div>

            {branchSelect && (
                <div className="flex items-center gap-2 px-3 h-9 border-b border-[#e0e0e0] bg-[#fafafa]">
                    <span className="text-[11px] text-[#666] shrink-0">{t('flowIOSlots.chooseBranch')}</span>
                    <select
                        value={branchSelect.value || ''}
                        onChange={(e) => branchSelect.onChange?.(e.target.value)}
                        className={`h-[24px] min-w-0 flex-1 rounded border bg-white px-1 text-[11px] ${branchSelect.invalid ? 'border-[#d9534f] text-[#b03030]' : 'border-[#d0d0d0]'}`}
                    >
                        <option value="">{t('flowIOSlots.none')}</option>
                        {(branchSelect.options || []).map((option) => (
                            <option key={option.value} value={option.value}>{option.label}</option>
                        ))}
                    </select>
                </div>
            )}

            <div
                ref={bodyRef}
                className="relative"
                style={{ height: isExtractor ? 540 : (isExtractorEdge ? 110 : Math.min(bodyH, 420)), overflowY: isExtractor ? 'hidden' : (bodyH > 420 ? 'auto' : 'visible') }}
                onMouseDown={(e) => {
                    if (e.target === e.currentTarget) setConnect(null);
                }}
            >
                {isExtractor && (
                    <div className="absolute inset-0 z-20 bg-[#f7f7f7] p-2">
                        {node?.snapshot?.branchKind === 'route_split' ? (
                            <RouteSplitPanel
                                node={node}
                                sourceNode={extractorSourceNode}
                                onChange={onExtractorChange}
                            />
                        ) : node?.snapshot?.extractor?.mode === 'file' ? (
                            <FileExtractorPanel
                                node={node}
                                sourceNode={extractorSourceNode}
                                onChange={onExtractorChange}
                            />
                        ) : (
                            <ExtractorPanel
                                node={node}
                                sourceNode={extractorSourceNode}
                                onChange={onExtractorChange}
                                onCreateOutputParam={onCreateExtractorOutput}
                                onDeleteOutputParam={onDeleteExtractorOutput}
                                onUpdateOutputParam={onUpdateExtractorOutput}
                            />
                        )}
                    </div>
                )}
                {isExtractorEdge && (
                    <div className="absolute inset-0 z-20 bg-[#f7f7f7] p-3 flex flex-col gap-2">
                        <div className="bg-white border border-[#d8d8d8] rounded-lg p-2 text-[11px] text-[#333] flex flex-col gap-1.5">
                            <div className="flex items-center gap-2">
                                <span className="w-14 text-[#888] shrink-0">{t('flowIOSlots.status')}</span>
                                <span className="inline-flex items-center gap-1 text-[#2f7d4a]">
                                    <span className="w-1.5 h-1.5 rounded-full bg-[#34c46a]" />
                                    {t('flowIOSlots.connected')}
                                </span>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onDeleteEdge}
                            className="self-end px-2 py-1 text-[11px] rounded border border-[#e6c8c8] bg-[#f7e6e6] text-[#b03030] hover:bg-[#f0d6d6]"
                        >{t('flowIOSlots.deleteLink')}</button>
                    </div>
                )}                {(listA.length > 0 || mode === 'edge') && !isInputSource && !isOutputSource && (
                    <div className="absolute text-[11px] font-semibold text-[#777]" style={{ left: LEFT_X, top: 12 }}>
                        {mode === 'edge' ? (aIsInputNode ? t('flowIOSlots.aInput') : t('flowIOSlots.aOutput')) : t('flowIOSlots.inputLabel')}
                    </div>
                )}
                {(listB.length > 0 || mode === 'edge') && (
                    <div className="absolute text-[11px] font-semibold text-[#777]" style={{ left: rightXEff, top: 12 }}>
                        {mode === 'edge' ? (bIsOutputNode ? t('flowIOSlots.bOutput') : t('flowIOSlots.bInput')) : t('flowIOSlots.outputLabel')}
                    </div>
                )}

                
                {mode === 'node' && listB.length > 0 && (
                    <button
                        type="button"
                        onClick={() => setCleanupMode((value) => !value)}
                        className={`absolute h-5 px-1.5 text-[10px] rounded border ${cleanupMode ? 'border-[#9ec7ee] bg-[#e8f3ff] text-[#2f6fd0]' : 'border-[#d0d0d0] bg-white text-[#777] hover:bg-[#f2f2f2]'}`}
                        style={{ right: 10, top: 8 }}
                        title={t('flowCleanup.toggle')}
                    >{t('flowCleanup.toggle')}</button>
                )}
                {listA.length === 0 && listB.length > 0 && (mode === 'edge' || mode === 'node') && (
                    <div className="absolute text-[11px] text-[#999]" style={{ left: LEFT_X, top: listTop + 4, width: COL_W }}>
                        {isInputSource ? t('flowIOSlots.noInputList')
                            : (mode === 'node' ? t('flowIOSlots.noNodeInput') : t('flowIOSlots.noNodeOutput'))}
                    </div>
                )}
                {listB.length === 0 && listA.length > 0 && (mode === 'edge' || mode === 'node') && (
                    <div className="absolute text-[11px] text-[#999]" style={{ left: rightXEff, top: listTop + 4, width: COL_W }}>
                        {mode === 'node' ? t('flowIOSlots.noNodeOutput') : t('flowIOSlots.noNodeInput')}
                    </div>
                )}

                {mode === 'edge' && (
                    <svg className="absolute inset-0 pointer-events-none" width={panelWidth} height={Math.min(bodyH, 420)}>
                        {(mapping || []).map((m) => {
                            const va = orderA.indexOf(m.from);
                            const vb = visibleOrderB.indexOf(m.to);
                            if (va < 0 || vb < 0) return null;
                            const dyA = (dragRow && dragRow.col === 'A' && dragRow.key === m.from) ? (dragRow.dy || 0) : 0;
                            const dyB = (dragRow && dragRow.col === 'B' && dragRow.key === m.to) ? (dragRow.dy || 0) : 0;
                            const x1 = aDotX;
                            const y1 = rowY(va) + dyA;
                            const x2 = bDotX;
                            const y2 = rowY(vb) + dyB;
                            return (
                                <g key={`${m.from}_${m.to}`}>
                                    <line
                                        x1={x1}
                                        y1={y1}
                                        x2={x2}
                                        y2={y2}
                                        stroke="#4a90d9"
                                        strokeWidth="2"
                                        strokeDasharray={viaNode ? '5,4' : undefined}
                                    />
                                    <line
                                        x1={x1}
                                        y1={y1}
                                        x2={x2}
                                        y2={y2}
                                        stroke="transparent"
                                        strokeWidth="10"
                                        style={{ pointerEvents: 'auto', cursor: 'context-menu' }}
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            e.stopPropagation();
                                            removeMappingPair(m.from, m.to);
                                        }}
                                    />
                                </g>
                            );
                        })}

                        {connect && connect.dragging && orderA.indexOf(connect.from) >= 0 && (
                            <line
                                x1={aDotX}
                                y1={rowY(orderA.indexOf(connect.from))}
                                x2={connect.px}
                                y2={connect.py}
                                stroke="#4a90d9"
                                strokeWidth="2"
                                strokeDasharray="4,4"
                            />
                        )}
                    </svg>
                )}

                {mode === 'node' && !showMid && (listA.length > 0 || listB.length > 0) && (
                    <div
                        className="absolute w-px bg-[#e0e0e0] pointer-events-none"
                        style={{ left: DIVIDER_X, top: 8, bottom: 8 }}
                    />
                )}

                {renderRows(listA, orderA, 'A')}
                {showMid && (
                    <>
                        <div
                            className="absolute border-l border-dashed border-[#d0d0d0] pointer-events-none"
                            style={{ left: midX - 9, top: 8, bottom: 8 }}
                        />
                        <div className="absolute w-px bg-[#e0e0e0] pointer-events-none" style={{ left: midX + MID_W + 9, top: 8, bottom: 8 }} />

                        <div className="absolute text-[11px] font-semibold text-[#777]" style={{ left: midX, top: 12 }}>
                            {t('flowPaletteMeta.placeholders')}
                        </div>

                        <div
                            className="absolute"
                            style={{ left: midX, top: midTop, width: MID_W }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onClick={(e) => e.stopPropagation()}
                        >
                            {midPhs.map((p, i) => {
                                const overrides = aNode?.overrides?.placeholders || {};
                                const modes = aNode?.overrides?.placeholderModes || {};
                                const rawValue = Object.prototype.hasOwnProperty.call(overrides, p.name)
                                    ? String(overrides[p.name] ?? '')
                                    : '';
                                const pMode = normalizePhMode(p?.mode);
                                const isFree = pMode === 'free';
                                const value = rawValue;
                                const freeValue = rawValue !== '' ? rawValue : String(p.value ?? '');
                                const choices = (Array.isArray(p.choices) ? p.choices : []).map((c) => String(c ?? ''));
                                const isCustom = phModesLocal[p.name] !== undefined
                                    ? phModesLocal[p.name] === 'custom'
                                    : modes[p.name] === 'custom';

                                return (
                                    <div
                                        key={p.name}
                                        className="absolute left-0 right-0 flex items-center gap-1"
                                        style={{ top: i * ROW_H, height: ROW_H - ROW_GAP }}
                                    >
                                        <span
                                            className="flex-shrink-0"
                                            style={buildPhStyle((mPhColorMap && mPhColorMap[p.name]) || '#9ca3af', { fontSize: 10, height: 15, padding: '0 3px' })}
                                            title={p.name}
                                        >
                                            {p.name}
                                        </span>
                                        {!isFree && !isCustom && choices.length === 0 && (
                                            <span className="flex-shrink-0 text-[10px] text-[#999] whitespace-nowrap">{t('flowIOSlots.none')}</span>
                                        )}
                                        {(isFree || isCustom) ? (
                                            <input
                                                value={phDraft[p.name] !== undefined
                                                    ? phDraft[p.name]
                                                    : (isFree ? freeValue : ((value === '__EMPTY__' || value === '__UNSELECTED__') ? '' : value))}
                                                onChange={(e) => {
                                                    const v = e.target.value;
                                                    setPhDraft((prev) => ({ ...prev, [p.name]: v }));
                                                }}
                                                onBlur={(e) => {
                                                    const v = e.target.value;
                                                    setPhDraft((prev) => {
                                                        const next = { ...prev };
                                                        delete next[p.name];
                                                        return next;
                                                    });
                                                    if (v !== (isFree ? freeValue : value)) onPlaceholderOverride?.(p.name, v, 'custom');
                                                }}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') e.currentTarget.blur();
                                                    if (e.key === 'Escape') {
                                                        setPhDraft((prev) => {
                                                            const next = { ...prev };
                                                            delete next[p.name];
                                                            return next;
                                                        });
                                                        e.currentTarget.blur();
                                                    }
                                                }}
                                                placeholder={isFree ? t('flowIOSlots.freeText') : t('flowIOSlots.anyValue')}
                                                className="flex-1 min-w-0 text-[11px] border border-[#d0d0d0] rounded px-1 py-0.5 outline-none focus:border-[#4a90d9]"
                                            />
                                        ) : (
                                            <select
                                                value={(value !== '' && choices.includes(value)) ? value : (choices[0] ?? '')}
                                                onChange={(e) => {
                                                    const v = e.target.value;
                                                    if (v === '') return;   // “请选择”只是占位，不可选
                                                    onPlaceholderOverride?.(p.name, v, 'preset');
                                                }}
                                                className="flex-1 min-w-0 text-[11px] border border-[#d0d0d0] rounded px-1 py-0.5 bg-white outline-none focus:border-[#4a90d9]"
                                            >
                                                {choices.map((c) => (
                                                    <option key={c} value={c}>
                                                        {c === '__EMPTY__' ? t('flowIOSlots.empty') : (c === '__UNSELECTED__' ? t('flowIOSlots.unselected') : c)}
                                                    </option>
                                                ))}
                                            </select>
                                        )}
                                        {!isFree && (
                                            <div className="flex flex-shrink-0 rounded border border-[#d0d0d0] overflow-hidden">
                                                <button
                                                    onClick={() => {
                                                        setPhModesLocal((prev) => ({ ...prev, [p.name]: 'preset' }));
                                                        // 预设：直接选中默认值（列表第一项）
                                                        onPlaceholderOverride?.(p.name, choices[0] ?? '', 'preset');
                                                    }}
                                                    className={`px-1 text-[10px] leading-[16px] ${!isCustom ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#888]'}`}
                                                    title={t('flowIOSlots.selectPreset')}
                                                >
                                                    {t('flowIOSlots.preset')}
                                                </button>
                                                <button
                                                    onClick={() => {
                                                        setPhModesLocal((prev) => ({ ...prev, [p.name]: 'custom' }));
                                                        // 手写：清掉已选中的可选值
                                                        onPlaceholderOverride?.(p.name, '', 'custom');
                                                    }}
                                                    className={`px-1 text-[10px] leading-[16px] border-l border-[#d0d0d0] ${isCustom ? 'bg-[#4a90d9] text-white' : 'bg-white text-[#888]'}`}
                                                    title={t('flowIOSlots.manual')}
                                                >
                                                    {t('flowIOSlots.manual')}
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </>
                )}

            {renderRows(listB, orderB, 'B')}

                {listA.length === 0 && listB.length === 0 && (
                    <div className="absolute inset-0 flex items-center justify-center text-[12px] text-gray-400">
                        {t('flowIOSlots.noNodeIO')}
                    </div>
                )}
            </div>

            {rowTip && createPortal(
                <div
                    className="fixed z-[2000000] pointer-events-none bg-white border border-[#d0d0d0] rounded shadow-md px-2 py-1 text-[11px] leading-4 text-[#333] break-all"
                    style={{ left: rowTip.x, top: rowTip.y, maxWidth: 340, maxHeight: '40vh', overflow: 'hidden' }}
                >
                    <div className="text-[#333]">
                        <span>{t('flowIOSlots.type')}</span>
                        {(() => {
                            const tp = String(rowTip.type || '').toLowerCase();
                            const isDir = tp === 'folder' || tp === 'dir';
                            const isFile = tp === 'file' || tp === 'path';
                            if (isDir) return i18n.t('softwareRunPicker.directory');
                            return isFile ? t('flowIOSlots.file') : t('flowIOSlots.text');
                        })()}
                    </div>
                    <div className="text-[#333]">
                        <span>{t('flowIOSlots.name')}</span>
                        {rowTip.name || '—'}
                    </div>
                    <div className="mt-0.5 text-[#333]">
                        <span>{t('flowIOSlots.content')}</span>
                        {rowTip.content && rowTip.content.trim()
                            ? renderPlaceholderText(
                                rowTip.content,
                                (rowTip.col === 'A' ? aColorMap : rowTip.col === 'B' ? bColorMap : rowTip.colorMap) || phColorMap
                            )
                            : <span className="text-[#333]">{t('flowIOSlots.notFilled')}</span>}
                    </div>
                    {placeholderDetails(
                        rowTip.content,
                        rowTip.col === 'A' ? aPhList : rowTip.col === 'B' ? bPhList : (rowTip.phList || []),
                        (rowTip.col === 'A' ? aNode : bNode)?.overrides || null
                    ).map((d) => (
                        <div key={d.name} className="mt-1 pt-1 border-t border-[#e5e5e5] text-[11px] text-[#333]">
                            <div>
                                <span className="text-[#666]">{t('flowIOSlots.placeholderType', { name: d.name })}</span>
                                {d.modeLabel}
                            </div>
                            {d.hasChoices && (
                                <div className="flex flex-wrap items-center gap-1">
                                    <span className="text-[#666]">{d.choicesLabel}</span>
                                    {d.choiceItems.map((c) => {
                                        const picked = d.mode === 'auto_match' || (!d.isUnselected && (
                                            (d.selected != null && d.selected === c.value)
                                            || (c.label === t('flowIOSlots.empty') && d.isEmptyPicked)
                                        ));
                                        return (
                                            <span
                                                key={c.value}
                                                className={`px-1 rounded ${picked ? 'border border-[#4a90d9] text-[#4a90d9]' : 'border border-[#ddd] text-[#333]'}`}
                                            >
                                                {c.label}
                                            </span>
                                        );
                                    })}
                                </div>
                            )}
                            {d.isCustom && (
                                <div className="flex items-center gap-1">
                                    <span className="text-[#666]">{t('flowIOSlots.manualOverride')}</span>
                                    <span>{d.selected ? d.selected : t('flowIOSlots.empty')}</span>
                                </div>
                            )}
                        </div>
                    ))}
                </div>,
                document.body
            )}

            {mode === 'edge' && (
                <div className="px-3 py-1.5 border-t border-[#e0e0e0] flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#888] min-w-0 truncate">
                        {t('flowIOSlots.dragHelp')}
                    </span>
                    <button
                        onClick={() => {
                            if (!confirmDelete) {
                                setConfirmDelete(true);
                                if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
                                confirmDeleteTimerRef.current = setTimeout(() => setConfirmDelete(false), 2500);
                                return;
                            }
                            if (confirmDeleteTimerRef.current) clearTimeout(confirmDeleteTimerRef.current);
                            confirmDeleteTimerRef.current = null;
                            setConfirmDelete(false);
                            onDeleteEdge?.();
                        }}
                        className={`flex-shrink-0 px-2 py-1 text-[11px] rounded border transition-colors ${confirmDelete
                            ? 'bg-[#d9534f] border-[#d9534f] text-white hover:bg-[#c9302c]'
                            : 'border-[#e6c8c8] bg-[#f7e6e6] text-[#b03030] hover:bg-[#f0d6d6]'}`}
                    >
                        {confirmDelete ? t('flowIOSlots.confirmDelete') : t('flowIOSlots.deleteLink')}
                    </button>
                </div>
            )}
        </div>
    );
}
