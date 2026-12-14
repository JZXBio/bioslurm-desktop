// 参数解析器属性页（外部框架版）
// 只负责树形规则编辑，不执行解析。
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import i18n from '../../../../../i18n';
import { createPortal } from 'react-dom';
import PatternTagEditor from './PatternTagEditor';
import SortableBranchCard from './SortableBranchCard';

let seq = 0;
const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${(seq += 1).toString(36)}`;

const SOURCE_NONE = 'none';
const FILE_NONE = 'none';
const FILE_CONTENT = 'content'; // legacy value; label reads name
const FILE_READ = 'read';
const METHOD_NONE = '';
const JUDGE_NONE = '';
const OUTPUT_NONE = '';
// Parameter names are used as identifiers in commands. Only ASCII letters,
// digits and underscore are allowed; the first character cannot be a digit.
const PARAM_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const sanitizeParamName = (value) => String(value || '').replace(/[^A-Za-z0-9_]/g, '');
const paramNameInvalidText = () => i18n.t('flowExtractor.nameInvalid');

function makeExtraction() {
    return {
        id: uid('ex'),
        method: METHOD_NONE,
        separator: 'tab',
        row: '1',
        col: '1',
        pattern: '',
        pick: 'first',
        judgments: [makeJudgment()],
    };
}

function makeJudgment() {
    return {
        id: uid('jd'),
        mode: JUDGE_NONE,
        expr: '',
        outputParamId: OUTPUT_NONE,
        name: '',
        content: 'parsed',
    };
}

function sourceLabel(key, sourceItems) {
    if (key === 'stdout') return i18n.t('flowRouteSplit.stdout');
    if (key === 'stderr') return i18n.t('flowRouteSplit.stderr');
    if (key === 'directory') return i18n.t('flowRouteSplit.directoryList');
    const item = sourceItems.find((x) => x.key === key);
    return item ? item.label : i18n.t('flowRouteSplit.none');
}

function fileModeLabel(mode) {
    if (mode === FILE_CONTENT) return i18n.t('flowRouteSplit.nameRead');
    if (mode === FILE_READ) return i18n.t('flowRouteSplit.fileRead');
    return '';
}

function isNameReadMode(branch, fileMode) {
    return String(branch?.fileMode || fileMode || '') === 'content';
}

function SourceSep() {
    return <span className="inline-block w-[2px] h-[12px] bg-white/95 rounded-full mx-1 align-middle" />;
}

function SourceThinSep() {
    return <span className="inline-block w-px h-[11px] bg-[#eef5ff] mx-1 align-middle" />;
}

function itemIsFile(item) {
    if (!item) return false;
    const shape = String(item.shape || '').toLowerCase();
    const type = String(item.type || '').toLowerCase();
    return shape === 'path' || shape === 'dir' || type === 'file' || type === 'path' || type === 'folder' || type === 'dir';
}

function ParamPicker({ params, value, onChange, onCreate, onDelete, onUpdate }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [shape, setShape] = useState('scalar');
    const [error, setError] = useState('');
    const [menuPos, setMenuPos] = useState({ left: 8, top: 8 });
    const btnRef = useRef(null);
    const menuRef = useRef(null);
    const selected = params.find((p) => (p.slotId || p.name) === value) || null;
    const typeBadge = (shape) => {
        if (shape === 'file') {
            return <span className="shrink-0 rounded border border-[#7fb894] bg-[#eef8f2] px-1 py-0.5 text-[9px] leading-none text-[#23633d]">{t('flowExtractor.typeFile')}</span>;
        }
        if (shape === 'dir') {
            return <span className="shrink-0 rounded border border-[#e4c98a] bg-[#fdf6e9] px-1 py-0.5 text-[9px] leading-none text-[#8a5a1f]">{t('flowExtractor.typeDir')}</span>;
        }
        return <span className="shrink-0 rounded border border-[#c8d8ea] bg-[#eef5ff] px-1 py-0.5 text-[9px] leading-none text-[#2f6fd0]">{t('flowExtractor.typeText')}</span>;
    };

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => {
            if (btnRef.current?.contains(e.target) || menuRef.current?.contains(e.target)) return;
            setOpen(false);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [open]);

    const toggleMenu = () => {
        if (open) { setOpen(false); return; }
        const r = btnRef.current?.getBoundingClientRect();
        if (!r) return;
        const width = 240;
        const height = 270;
        let left = r.left;
        let top = r.bottom + 4;
        if (left + width > window.innerWidth - 8) left = Math.max(8, r.right - width);
        if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 4);
        setMenuPos({ left, top });
        setOpen(true);
    };

    const submit = () => {
        const n = name.trim();
        if (!n) { setError(t('flowExtractor.nameRequired')); return; }
        if (params.some((p) => p.name === n)) { setError(t('flowExtractor.nameExists')); return; }
        const id = onCreate?.(n, '', shape === 'scalar' ? null : { shape });
        if (id) onChange(id);
        setName('');
        setShape('scalar');
        setError('');
        setOpen(false);
    };

    return (
        <div className="relative min-w-0">
            <button
                ref={btnRef}
                type="button"
                onClick={toggleMenu}
                className="h-[22px] max-w-[170px] min-w-[120px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white text-left truncate inline-flex items-center gap-1"
                title={selected ? `${selected.name}${selected.value && selected.value !== '<parsed from argument parser>' ? ` = ${selected.value}` : ''}` : t('flowExtractor.selectOutputParam')}
            >
                <span className="flex-1 truncate">{selected ? selected.name : t('flowRouteSplit.none')}</span>
                {selected ? typeBadge(selected.shape) : null}
                <span className="text-[9px] text-[#999]">▾</span>
            </button>
            {open && createPortal(
                <div
                    ref={menuRef}
                    className="fixed z-[2000002] w-[240px] max-h-[270px] overflow-y-auto thin-scrollbar bg-white border border-[#c8c8c8] rounded shadow-xl p-1.5"
                    style={{ left: menuPos.left, top: menuPos.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="max-h-[130px] overflow-y-auto thin-scrollbar flex flex-col gap-0.5">
                        {params.length === 0 ? (
                            <div className="px-1 py-1 text-[10px] text-[#aaa]">{t('flowExtractor.noOutputParams')}</div>
                        ) : params.map((p) => {
                            const key = p.slotId || p.name;
                            const pShape = p.shape || 'scalar';
                            return (
                                <div key={key} className="flex flex-col gap-0.5 border-b border-[#f0f0f0] pb-1">
                                    <div className="flex items-center gap-1">
                                        <button
                                            type="button"
                                            onClick={() => { onChange(key); setOpen(false); }}
                                            className={`flex-1 min-w-0 text-left px-1.5 py-1 rounded text-[11px] hover:bg-[#eef5fd] ${key === value ? 'bg-[#eef5ff] text-[#4a90d9]' : 'text-[#333]'}`}
                                        >
                                            <div className="truncate">{p.name}</div>
                                            {p.value && p.value !== '<parsed from argument parser>' ? <div className="text-[9px] text-[#999] truncate">{p.value}</div> : null}
                                        </button>
                                        <select
                                            value={pShape}
                                            onChange={(e) => onUpdate?.(key, {
                                                shape: e.target.value,
                                                ...(e.target.value === 'scalar' ? { extract: undefined } : {}),
                                            })}
                                            className="h-[20px] w-[52px] shrink-0 text-[10px] border border-[#d8d8d8] rounded bg-white"
                                            title={t('flowExtractor.outputType')}
                                        >
                                            <option value="scalar">{t('flowExtractor.typeText')}</option>
                                            <option value="file">{t('flowExtractor.typeFile')}</option>
                                            <option value="dir">{t('flowExtractor.typeDir')}</option>
                                        </select>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                if (key === value) onChange?.('');
                                                onDelete?.(p);
                                            }}
                                            className="w-4 h-4 flex items-center justify-center rounded text-[11px] text-[#c0392b] hover:bg-[#f7e6e6]"
                                            title={t('flowExtractor.deleteOutputParam')}
                                        >×</button>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <div className="border-t border-[#eee] mt-1 pt-1">
                        {error && <div className="text-[10px] text-[#c0392b] mb-1">{error}</div>}
                        <div className="flex items-center gap-1">
                            <input
                                value={name}
                                maxLength={64}
                                onChange={(e) => {
                                    setName(e.target.value);
                                    setError('');
                                }}
                                onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                                placeholder={t('flowExtractor.paramName')}
                                className="flex-1 min-w-0 h-[22px] text-[11px] border rounded px-1"
                            />
                            <select
                                value={shape}
                                onChange={(e) => setShape(e.target.value)}
                                className="h-[22px] w-[52px] shrink-0 text-[10px] border rounded bg-white"
                            >
                                <option value="scalar">{t('flowExtractor.typeText')}</option>
                                <option value="file">{t('flowExtractor.typeFile')}</option>
                                <option value="dir">{t('flowExtractor.typeDir')}</option>
                            </select>
                            <button
                                type="button"
                                onClick={submit}
                                className="w-[52px] h-[22px] text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8] shrink-0"
                            >{t('flowExtractor.new')}</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}


export default function ExtractorPanel({ node, sourceNode, onChange, onCreateOutputParam, onDeleteOutputParam, onUpdateOutputParam }) {
    const { t } = useTranslation();
    const config = node?.snapshot?.extractor || {};
    const sourceItems = useMemo(() => {
        const isInputSource = sourceNode?.node_type === 'input';
        const list = isInputSource
            ? (Array.isArray(sourceNode?.snapshot?.inputList) ? sourceNode.snapshot.inputList : [])
            : (Array.isArray(sourceNode?.snapshot?.outputList) ? sourceNode.snapshot.outputList : []);
        return list.map((item, i) => {
            const name = String(item.name || '').trim();
            const content = typeof item.value === 'string'
                ? item.value
                : (typeof item.value?.text === 'string' ? item.value.text : '');
            return {
                key: `${isInputSource ? 'in' : 'out'}:${item.slotId || i}`,
                item,
                index: i + 1,
                name,
                content,
                label: [`#${i + 1}`, name, content].filter(Boolean).join(' '),
            };
        });
    }, [sourceNode]);

    const outputParams = useMemo(
        () => (Array.isArray(node?.snapshot?.outputList) ? node.snapshot.outputList : []),
        [node]
    );
    const parsedValueLabel = (paramId) => {
        const param = outputParams.find((item) => (item.slotId || item.name) === paramId);
        if (param?.shape === 'file') return t('flowExtractor.parsedFile');
        if (param?.shape === 'dir') return t('flowExtractor.parsedDir');
        return t('flowExtractor.parsedValue');
    };
    const isPathOutput = (paramId) => {
        const shape = outputParams.find((item) => (item.slotId || item.name) === paramId)?.shape;
        return shape === 'file' || shape === 'dir';
    };

    const [sourceKey, setSourceKey] = useState(config.sourceKey || SOURCE_NONE);
    const [fileMode, setFileMode] = useState(config.fileMode || FILE_NONE);
    const [branches, setBranches] = useState(() => (Array.isArray(config.branches) ? config.branches : []));
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
    const branchIds = branches.map((branch, index) => branch.id || `branch_${index}`);
    const handleBranchDragEnd = ({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = branchIds.indexOf(String(active.id));
        const to = branchIds.indexOf(String(over.id));
        if (from >= 0 && to >= 0) moveBranchTo(from, to);
    };
    const hasSource = !!sourceNode;
    const sourceKeysSig = hasSource
        ? ['stdout', 'stderr', 'directory', ...sourceItems.map((x) => x.key)].join('|')
        : '';
    const outputIdsSig = outputParams.map((p) => p.slotId || p.name).join('|');

    // 输入连线被删除时，来源不再有效；上游输出条目被删除时，
    // 对应来源分支也要自动消失。
    useEffect(() => {
        if (branches.length === 0) return;
        const validSources = new Set(hasSource ? ['stdout', 'stderr', 'directory', ...sourceItems.map((x) => x.key)] : []);
        const validOutputs = new Set(outputParams.map((p) => p.slotId || p.name).filter(Boolean));
        let changed = false;
        const next = branches
            .filter((b) => {
                if (validSources.has(b.sourceKey)) return true;
                changed = true;
                return false;
            })
            .map((b) => {
                const extractions = b.extractions.map((ex) => {
                    const judgments = ex.judgments.map((jd) => {
                        if (!jd.outputParamId || validOutputs.has(jd.outputParamId)) return jd;
                        changed = true;
                        return { ...jd, outputParamId: OUTPUT_NONE };
                    });
                    return { ...ex, judgments };
                });
                return { ...b, extractions };
            });
        if (!hasSource || (sourceKey !== SOURCE_NONE && !validSources.has(sourceKey))) {
            setSourceKey(SOURCE_NONE);
            setFileMode(FILE_NONE);
        }
        if (changed) commit({ ...config, sourceKey: SOURCE_NONE, fileMode: FILE_NONE, branches: next });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sourceKeysSig, outputIdsSig]);


    const selectedSourceItem = sourceItems.find((x) => x.key === sourceKey)?.item;
    const sourceIsFile = itemIsFile(selectedSourceItem);

    const commit = (next) => {
        setBranches(next.branches);
        onChange?.(next);
    };

    const updateBranch = (id, patch) => {
        const next = branches.map((b) => (b.id === id ? { ...b, ...patch } : b));
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const updateExtraction = (branchId, exId, patch) => {
        const next = branches.map((b) => (b.id === branchId
            ? { ...b, extractions: b.extractions.map((ex) => (ex.id === exId ? { ...ex, ...patch } : ex)) }
            : b));
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const updateJudgment = (branchId, exId, jdId, patch) => {
        const next = branches.map((b) => (b.id === branchId
            ? {
                ...b,
                extractions: b.extractions.map((ex) => (ex.id === exId
                    ? { ...ex, judgments: ex.judgments.map((jd) => (jd.id === jdId ? { ...jd, ...patch } : jd)) }
                    : ex)),
            }
            : b));
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const addBranch = () => {
        if (sourceKey === SOURCE_NONE) return;
        const next = [
            ...branches,
            {
                id: uid('src'),
                sourceKey,
                fileMode: sourceIsFile ? fileMode : FILE_NONE,
                extractions: [makeExtraction()],
            },
        ];
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const removeBranch = (id) => {
        const next = branches.filter((b) => b.id !== id);
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const moveBranchUp = (index) => {
        if (index <= 0 || index >= branches.length) return;
        const next = [...branches];
        [next[index - 1], next[index]] = [next[index], next[index - 1]];
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const moveBranchTo = (from, to) => {
        if (from == null || to == null || from === to) return;
        if (from < 0 || from >= branches.length || to < 0 || to >= branches.length) return;
        const next = [...branches];
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved);
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const updateBranchSource = (branchId, nextSourceKey) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((b) => (b.id === branchId ? { ...b, sourceKey: nextSourceKey } : b)),
        });
    };

    const addExtraction = (branchId) => {
        const next = branches.map((b) => (b.id === branchId
            ? { ...b, extractions: [...b.extractions, makeExtraction()] }
            : b));
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const removeExtraction = (branchId, exId) => {
        const next = branches.flatMap((b) => {
            if (b.id !== branchId) return [b];
            const extractions = b.extractions.filter((ex) => ex.id !== exId);
            // 最后一个提取分支被删除 → 整个数据来源分支也一起删除
            return extractions.length > 0 ? [{ ...b, extractions }] : [];
        });
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const moveJudgmentUp = (branchId, exId, jdId) => {
        const next = branches.map((b) => {
            if (b.id !== branchId) return b;
            return {
                ...b,
                extractions: b.extractions.map((ex) => {
                    if (ex.id !== exId) return ex;
                    const idx = ex.judgments.findIndex((jd) => jd.id === jdId);
                    if (idx <= 0) return ex;
                    const judgments = [...ex.judgments];
                    [judgments[idx - 1], judgments[idx]] = [judgments[idx], judgments[idx - 1]];
                    return { ...ex, judgments };
                }),
            };
        });
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const addJudgment = (branchId, exId) => {
        const next = branches.map((b) => (b.id === branchId
            ? { ...b, extractions: b.extractions.map((ex) => (ex.id === exId
                ? { ...ex, judgments: [...ex.judgments, makeJudgment()] }
                : ex)) }
            : b));
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    const removeJudgment = (branchId, exId, jdId) => {
        const next = branches.flatMap((b) => {
            if (b.id !== branchId) return [b];
            const extractions = b.extractions.flatMap((ex) => {
                if (ex.id !== exId) return [ex];
                const judgments = ex.judgments.filter((jd) => jd.id !== jdId);
                // 最后一个判断被删除 → 这个提取分支也一起删除
                return judgments.length > 0 ? [{ ...ex, judgments }] : [];
            });
            // 最后一个提取分支被删除 → 整个数据来源分支也一起删除
            return extractions.length > 0 ? [{ ...b, extractions }] : [];
        });
        commit({ ...config, sourceKey, fileMode, branches: next });
    };

    return (
        <div className="flex flex-col gap-2 min-h-0 h-full">
            <div className="flex items-center gap-1.5 flex-wrap bg-white border border-[#d8d8d8] rounded-lg p-2 shadow-sm flex-shrink-0">
                <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] shrink-0 ${
                        hasSource
                            ? 'bg-[#f0f9f2] border-[#b7dfc3] text-[#2f7d4a]'
                            : 'bg-[#fff5f5] border-[#e6c8c8] text-[#b03030]'
                    }`}
                    title={hasSource ? t('flowExtractor.connectedSource') : t('flowExtractor.noSourceHint')}
                >
                    <span className={`w-1.5 h-1.5 rounded-full ${hasSource ? 'bg-[#34c46a]' : 'bg-[#d9534f]'}`} />
                    {hasSource ? t('flowRouteSplit.hasSource') : t('flowRouteSplit.noSource')}
                </span>
                <span className="text-[11px] text-[#666]">{t('flowRouteSplit.sourceLabel')}</span>
                <select
                    value={sourceKey}
                    onChange={(e) => setSourceKey(e.target.value)}
                    className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white max-w-[220px]"
                >
                    <option value={SOURCE_NONE}>{t('flowRouteSplit.none')}</option>
                    {hasSource && <option value="directory">{t('flowRouteSplit.directoryList')}</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stdout">{t('flowRouteSplit.stdout')}</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stderr">{t('flowRouteSplit.stderr')}</option>}
                    {hasSource && sourceItems.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                {sourceIsFile && (
                    <>
                        <span className="text-[11px] text-[#666] ml-1">{t('flowRouteSplit.fileEntry')}</span>
                        <select
                            value={fileMode}
                            onChange={(e) => setFileMode(e.target.value)}
                            className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white"
                        >
                            <option value={FILE_NONE}>{t('flowRouteSplit.none')}</option>
                            <option value={FILE_CONTENT}>{t('flowRouteSplit.nameRead')}</option>
                            <option value={FILE_READ}>{t('flowRouteSplit.fileRead')}</option>
                        </select>
                    </>
                )}
                <button
                    type="button"
                    onClick={addBranch}
                    disabled={sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)}
                    className={`ml-auto px-2 py-0.5 text-[11px] rounded border ${
                        sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)
                            ? 'border-[#ddd] text-[#bbb] cursor-not-allowed bg-[#f7f7f7]'
                            : 'border-[#4a90d9] text-white bg-[#4a90d9] hover:bg-[#3a7bc8]'
                    }`}
                >{t('flowExtractor.new')}</button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-2 pr-1">
                {branches.length === 0 ? (
                    <div className="px-2 py-8 text-center text-[11px] text-[#999] bg-white border border-dashed border-[#d8d8d8] rounded-lg">
                        {t('flowRouteSplit.selectSourceFirst')}
                    </div>
                ) : (
                    <DndContext sensors={sensors} modifiers={[restrictToVerticalAxis]} collisionDetection={closestCenter} onDragEnd={handleBranchDragEnd}>
                        <SortableContext items={branchIds} strategy={verticalListSortingStrategy}>
                            {branches.map((branch, branchIndex) => (
                                <SortableBranchCard
                                    key={branchIds[branchIndex]}
                                    id={branchIds[branchIndex]}
                                    className="border border-[#d8d8d8] rounded-lg bg-white p-2 shadow-sm"
                                >
                                    <div className="flex items-center gap-2">
                                        <span className="px-2 py-1 rounded border border-[#c8d8ea] bg-[#eef5ff] text-[#4a90d9] text-[11px] font-medium inline-flex items-center">
                                            <span className="shrink-0">{t('flowRouteSplit.sourceLabel')}</span>
                                            <span className="mx-1 h-3 w-px bg-white/90" />
                                            {(() => {
                                                const src = sourceItems.find((x) => x.key === branch.sourceKey);
                                                const isFileSource = String(branch.sourceKey).startsWith('out:') || String(branch.sourceKey).startsWith('in:');
                                                if (!src) {
                                                    return (
                                                        <>
                                                            {isFileSource && branch.fileMode ? (
                                                                <>
                                                                    <span>{fileModeLabel(branch.fileMode)}</span>
                                                                    <SourceSep />
                                                                </>
                                                            ) : null}
                                                            <span>{sourceLabel(branch.sourceKey, sourceItems)}</span>
                                                        </>
                                                    );
                                                }
                                                return (
                                                    <>
                                                        <span className="text-[#8a8a8a]">#{src.index}</span>
                                                        {src.name ? (
                                                            <>
                                                                <SourceThinSep />
                                                                <span className="text-[#8b5cf6]">{src.name}</span>
                                                            </>
                                                        ) : null}
                                                        {src.content ? (
                                                            <>
                                                                <SourceThinSep />
                                                                <span>{src.content}</span>
                                                            </>
                                                        ) : null}
                                                        {isFileSource && branch.fileMode ? (
                                                            <>
                                                                <SourceSep />
                                                                <span>{fileModeLabel(branch.fileMode)}</span>
                                                            </>
                                                        ) : null}
                                                    </>
                                                );
                                            })()}
                                        </span>
                            <div className="ml-auto flex items-center gap-1">
                                <button
                                    type="button"
                                    disabled={branchIndex <= 0}
                                    onClick={() => moveBranchUp(branchIndex)}
                                    className="w-5 h-5 flex items-center justify-center rounded text-[11px] text-[#4a90d9] hover:bg-[#eef5ff] disabled:opacity-30 disabled:cursor-not-allowed"
                                    title={t('flowRouteSplit.moveUp')}
                                >▲</button>
                                <button
                                    type="button"
                                    onClick={() => removeBranch(branch.id)}
                                    className="text-[12px] text-[#c0392b] hover:text-[#922b21]"
                                    title={t('flowExtractor.deleteSourceBranch')}
                                >×</button>
                            </div>
                        </div>

                        <div className="mt-2 flex flex-col gap-2">
                            {branch.extractions.map((ex) => (
                                <div key={ex.id} className="flex items-start gap-2">
                                    <div className="w-[235px] flex flex-col gap-1 border-l-2 border-[#d5e3f7] pl-2">
                                        <div className="flex items-center gap-1">
                                            <span className="text-[10px] text-[#777] shrink-0">{t('flowRouteSplit.extraction')}</span>
                                            <select
                                                value={ex.method}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { method: e.target.value })}
                                                className="h-[22px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white flex-1 min-w-0"
                                            >
                                                <option value={METHOD_NONE}>{t('flowRouteSplit.none')}</option>
                                                {sourceKey === 'directory' ? (
                                                    <>
                                                        <option value="root_dir">{t('flowRouteSplit.rootDir')}</option>
                                                        <option value="sub_dir">{t('flowRouteSplit.subDir')}</option>
                                                        <option value="specific_file">{t('flowRouteSplit.specificFile')}</option>
                                                    </>
                                                ) : (
                                                    <>
                                                        <option value="all">{t('flowRouteSplit.all')}</option>
                                                        <option value="rowcol">{t('flowRouteSplit.rowcol')}</option>
                                                        <option value="regex">{t('flowRouteSplit.regex')}</option>
                                                    </>
                                                )}
                                            </select>
                                            <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addExtraction(branch.id)} title={t('flowExtractor.addExtractionBranch')}>＋</button>
                                            <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeExtraction(branch.id, ex.id)} title={t('flowExtractor.deleteBranch')}>－</button>
                                        </div>
                                        {ex.method === 'rowcol' && (
                                            <div className="flex items-center gap-1 flex-wrap pl-10">
                                                <select value={ex.separator} onChange={(e) => updateExtraction(branch.id, ex.id, { separator: e.target.value })} className="h-[20px] text-[10px] border rounded px-0.5 bg-white">
                                                    <option value="space">{t('flowRouteSplit.space')}</option>
                                                    <option value="comma">{t('flowRouteSplit.comma')}</option>
                                                    <option value="tab">tab</option>
                                                </select>
                                                <input value={isNameReadMode(branch, fileMode) ? 1 : ex.row} disabled={isNameReadMode(branch, fileMode)} onChange={(e) => updateExtraction(branch.id, ex.id, { row: e.target.value })} placeholder={t('flowRouteSplit.row')} className="w-10 h-[20px] text-[10px] border rounded px-1 disabled:bg-[#f0f0f0] disabled:text-[#999] disabled:cursor-not-allowed" />
                                                <span className="text-[10px] text-[#999]">{t('flowRouteSplit.row')}</span>
                                                <input value={ex.col} onChange={(e) => updateExtraction(branch.id, ex.id, { col: e.target.value })} placeholder={t('flowRouteSplit.col')} className="w-10 h-[20px] text-[10px] border rounded px-1" />
                                                <span className="text-[10px] text-[#999]">{t('flowRouteSplit.col')}</span>
                                            </div>
                                        )}
                                        {ex.method === 'regex' && (
                                            <input
                                                value={ex.pattern}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { pattern: e.target.value })}
                                                placeholder={t('flowRouteSplit.firstReturn')}
                                                className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                            />
                                        )}
                                        {ex.method === 'sub_dir' && (
                                            <input
                                                value={ex.subPath || ''}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { subPath: e.target.value })}
                                                placeholder={t('flowRouteSplit.subDirPath')}
                                                className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                            />
                                        )}
                                        {ex.method === 'specific_file' && (
                                            <PatternTagEditor
                                                patterns={Array.isArray(ex.filePatterns) ? ex.filePatterns : (ex.filePattern ? [ex.filePattern] : [])}
                                                onChange={(patterns) => updateExtraction(branch.id, ex.id, { filePatterns: patterns, filePattern: patterns[0] || '' })}
                                                placeholder={t('flowRouteSplit.filenameExample')}
                                            />
                                        )}
                                    </div>

                                    <div className="flex-1 min-w-0 flex flex-col gap-1 border-l-2 border-[#d5e3f7] pl-2">
                                        {ex.judgments.map((jd) => (
                                            <div key={jd.id} className="flex items-start gap-2">
                                                <div className="w-[195px] flex flex-col gap-1">
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-[10px] text-[#777] shrink-0">{sourceKey === 'directory'
                                                            ? (ex.method === 'specific_file' ? t('flowRouteSplit.filenameCheck') : t('flowRouteSplit.directoryState'))
                                                            : t('flowRouteSplit.decision')}</span>
                                                        <select
                                                            value={jd.mode}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { mode: e.target.value })}
                                                            className="h-[22px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white flex-1 min-w-0"
                                                        >
                                                            {sourceKey === 'directory' ? (
                                                                ex.method === 'specific_file' ? (
                                                                    <>
                                                                        <option value="all_exist">{t('flowRouteSplit.allExist')}</option>
                                                                        <option value="not_all_exist">{t('flowRouteSplit.notAllExist')}</option>
                                                                        <option value="other">{t('flowRouteSplit.other')}</option>
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <option value="empty_dir">{t('flowRouteSplit.emptyDir')}</option>
                                                                        <option value="not_empty_dir">{t('flowRouteSplit.nonEmptyDir')}</option>
                                                                        <option value="formula">{t('flowRouteSplit.formula')}</option>
                                                                        <option value="other">{t('flowRouteSplit.other')}</option>
                                                                    </>
                                                                )
                                                            ) : (
                                                                <>
                                                                    <option value={JUDGE_NONE}>{t('flowRouteSplit.none')}</option>
                                                                    <option value="exists">{t('flowRouteSplit.exists')}</option>
                                                                    <option value="empty">{t('flowRouteSplit.empty')}</option>
                                                                    <option value="contains">{t('flowRouteSplit.contains')}</option>
                                                                    <option value="notContains">{t('flowRouteSplit.notContains')}</option>
                                                                    {ex.method === 'regex' && <option value="mismatch">{t('flowRouteSplit.mismatch')}</option>}
                                                                    <option value="formula">{t('flowRouteSplit.formula')}</option>
                                                                        <option value="other">{t('flowRouteSplit.other')}</option>
                                                                </>
                                                            )}
                                                        </select>
                                                        <button type="button" className="w-4 h-4 text-[9px] text-[#4a90d9]" onClick={() => moveJudgmentUp(branch.id, ex.id, jd.id)} title={t('flowRouteSplit.moveUp')}>▲</button>
                                                        <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addJudgment(branch.id, ex.id)} title={t('flowExtractor.addJudgment')}>＋</button>
                                                        <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeJudgment(branch.id, ex.id, jd.id)} title={t('flowExtractor.deleteJudgment')}>－</button>
                                                    </div>
                                                    {jd.mode === 'formula' && (
                                                        <input
                                                            value={jd.expr}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { expr: e.target.value })}
                                                            placeholder={t('flowRouteSplit.formulaPlaceholder')}
                                                            className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                                        />
                                                    )}
                                                    {(jd.mode === 'contains' || jd.mode === 'notContains') && (
    <div className="ml-10 flex items-center gap-1">
        <input
            value={jd.value || ''}
            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { value: e.target.value })}
            placeholder={t('flowRouteSplit.containsText')}
            className="h-[22px] min-w-0 flex-1 text-[10px] border rounded px-1"
        />
        <button
    type="button"
    aria-pressed={jd.caseSensitive !== false}
    onClick={() => updateJudgment(branch.id, ex.id, jd.id, { caseSensitive: jd.caseSensitive === false })}
    title={jd.caseSensitive === false ? t('flowRouteSplit.caseInsensitive') : t('flowRouteSplit.caseSensitive')}
    className="shrink-0 h-[22px] px-1 rounded border border-[#d8d8d8] bg-white text-[10px] font-semibold leading-none text-black inline-flex items-center gap-0.5"
><span className="text-[12px] font-semibold leading-none"><span className={jd.caseSensitive === false ? 'text-[#333]' : 'text-[#4a90d9]'}>A</span><span className={jd.caseSensitive === false ? 'text-[#333]' : 'text-[#e67e22]'}>a</span></span></button>
    </div>
)}
                                                </div>

                                                <div className="flex-1 min-w-0 border-l-2 border-[#d5e3f7] pl-2">
                                                    <div className="flex items-center gap-1 flex-wrap">
                                                        <span className="text-[10px] text-[#777] shrink-0">key</span>
                                                        <ParamPicker
                                                            params={outputParams}
                                                            value={jd.outputParamId}
                                                            onChange={(id) => updateJudgment(branch.id, ex.id, jd.id, { outputParamId: id })}
                                                            onCreate={(name, value, meta) => onCreateOutputParam?.(name, value, meta)}
                                                            onUpdate={(key, patch) => onUpdateOutputParam?.(key, patch)}
                                                            onDelete={(p) => onDeleteOutputParam?.(p.slotId || p.name)}
                                                        />
                                                        <span className="text-[10px] text-[#777] shrink-0">value</span>
                                                        <select
                                                            value={sourceKey === 'directory' && jd.content === 'parsed' && !isPathOutput(jd.outputParamId) ? 'empty' : jd.content}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { content: e.target.value })}
                                                            className="h-[22px] text-[11px] border rounded px-1 bg-white"
                                                        >
                                                            {sourceKey === 'directory' && !isPathOutput(jd.outputParamId) ? (
                                                                <>
                                                                    <option value="empty">{t('flowExtractor.emptyValue')}</option>
                                                                    <option value="manual">{t('flowExtractor.manualInput')}</option>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <option value="parsed">{parsedValueLabel(jd.outputParamId)}</option>
                                                                    <option value="empty">{t('flowExtractor.emptyValue')}</option>
                                                                    <option value="manual">{t('flowExtractor.manualInput')}</option>
                                                                </>
                                                            )}
                                                        </select>
                                                        {jd.content === 'manual' && (
                                                            <input
                                                                value={jd.manualValue || ''}
                                                                onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { manualValue: e.target.value })}
                                                                placeholder={t('flowExtractor.manualInputPlaceholder')}
                                                                className="h-[22px] w-28 text-[11px] border rounded px-1"
                                                            />
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>
                                </SortableBranchCard>
                            ))}
                        </SortableContext>
                    </DndContext>
                )}
            </div>
        </div>
    );
}
