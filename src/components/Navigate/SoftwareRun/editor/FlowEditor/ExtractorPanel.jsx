// 参数解析器属性页（外部框架版）
// 只负责树形规则编辑，不执行解析。
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

let seq = 0;
const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${(seq += 1).toString(36)}`;

const SOURCE_NONE = 'none';
const FILE_NONE = 'none';
const FILE_CONTENT = 'content'; // legacy value; label reads name
const FILE_READ = 'read';
const METHOD_NONE = '';
const JUDGE_NONE = '';
const OUTPUT_NONE = '';

function makeExtraction() {
    return {
        id: uid('ex'),
        method: METHOD_NONE,
        separator: 'space',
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
    if (key === 'stdout') return '标准输出（stdout）';
    if (key === 'stderr') return '标准错误（stderr）';
    if (key === 'directory') return '目录文件列表';
    const item = sourceItems.find((x) => x.key === key);
    return item ? item.label : '未选择';
}

function fileModeLabel(mode) {
    if (mode === FILE_CONTENT) return '名称读取';
    if (mode === FILE_READ) return '文件读取';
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
    return shape === 'path' || type === 'file' || type === 'path' || type === 'folder' || type === 'dir';
}

function ParamPicker({ params, value, onChange, onCreate, onDelete }) {
    const [open, setOpen] = useState(false);
    const [name, setName] = useState('');
    const [error, setError] = useState('');
    const [menuPos, setMenuPos] = useState({ left: 8, top: 8 });
    const btnRef = useRef(null);
    const menuRef = useRef(null);
    const selected = params.find((p) => (p.slotId || p.name) === value) || null;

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
        if (!n) { setError('名称不能为空'); return; }
        if (params.some((p) => p.name === n)) { setError('名称已存在'); return; }
        const id = onCreate?.(n, '');
        if (id) onChange(id);
        setName('');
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
                title={selected ? `${selected.name}${selected.value && selected.value !== '<根据参数解析器>' ? ` = ${selected.value}` : ''}` : '选择已有输出参数'}
            >
                <span className="flex-1 truncate">{selected ? selected.name : '未选择'}</span>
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
                            <div className="px-1 py-1 text-[10px] text-[#aaa]">暂无输出参数</div>
                        ) : params.map((p) => (
                            <div key={p.slotId || p.name} className="flex items-center gap-1">
                                <button
                                    type="button"
                                    onClick={() => { onChange(p.slotId || p.name); setOpen(false); }}
                                    className={`flex-1 min-w-0 text-left px-1.5 py-1 rounded text-[11px] hover:bg-[#eef5fd] ${(p.slotId || p.name) === value ? 'bg-[#eef5ff] text-[#4a90d9]' : 'text-[#333]'}`}
                                >
                                    <div className="truncate">{p.name}</div>
                                    {p.value && p.value !== '<根据参数解析器>' ? <div className="text-[9px] text-[#999] truncate">{p.value}</div> : null}
                                </button>
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onDelete?.(p);
                                        if ((p.slotId || p.name) === value) onChange('');
                                    }}
                                    className="w-4 h-4 flex items-center justify-center rounded text-[11px] text-[#c0392b] hover:bg-[#f7e6e6]"
                                    title="删除输出参数"
                                >×</button>
                            </div>
                        ))}
                    </div>
                    <div className="border-t border-[#eee] mt-1 pt-1">
                        {error && <div className="text-[10px] text-[#c0392b] mb-1">{error}</div>}
                        <div className="flex items-center gap-1">
                            <input
                                value={name}
                                onChange={(e) => { setName(e.target.value); setError(''); }}
                                onKeyDown={(e) => { if (e.key === 'Enter') submit(); }}
                                placeholder="参数名称"
                                className="flex-1 min-w-0 h-[22px] text-[11px] border rounded px-1"
                            />
                            <button
                                type="button"
                                onClick={submit}
                                className="w-[52px] h-[22px] text-[11px] rounded bg-[#4a90d9] text-white hover:bg-[#3a7bc8] shrink-0"
                            >新建</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}


export default function ExtractorPanel({ node, sourceNode, onChange, onCreateOutputParam, onDeleteOutputParam }) {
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

    const [sourceKey, setSourceKey] = useState(config.sourceKey || SOURCE_NONE);
    const [fileMode, setFileMode] = useState(config.fileMode || FILE_NONE);
    const [branches, setBranches] = useState(() => (Array.isArray(config.branches) ? config.branches : []));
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
                    title={hasSource ? '已连接上游数据来源' : '解析器还没有连接输入来源'}
                >
                    <span className={`w-1.5 h-1.5 rounded-full ${hasSource ? 'bg-[#34c46a]' : 'bg-[#d9534f]'}`} />
                    {hasSource ? '已有数据来源' : '无数据来源'}
                </span>
                <span className="text-[11px] text-[#666]">数据来源：</span>
                <select
                    value={sourceKey}
                    onChange={(e) => setSourceKey(e.target.value)}
                    className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white max-w-[220px]"
                >
                    <option value={SOURCE_NONE}>未选择</option>
                    {hasSource && <option value="directory">目录文件列表</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stdout">标准输出（stdout）</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stderr">标准错误（stderr）</option>}
                    {hasSource && sourceItems.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                {sourceIsFile && (
                    <>
                        <span className="text-[11px] text-[#666] ml-1">文件条目：</span>
                        <select
                            value={fileMode}
                            onChange={(e) => setFileMode(e.target.value)}
                            className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white"
                        >
                            <option value={FILE_NONE}>未选择</option>
                            <option value={FILE_CONTENT}>名称读取</option>
                            <option value={FILE_READ}>文件读取</option>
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
                >新建</button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-2 pr-1">
                {branches.length === 0 ? (
                    <div className="px-2 py-8 text-center text-[11px] text-[#999] bg-white border border-dashed border-[#d8d8d8] rounded-lg">
                        选择数据来源后点「新建」
                    </div>
                ) : branches.map((branch) => (
                    <div key={branch.id} className="border border-[#d8d8d8] rounded-lg bg-white p-2 shadow-sm">
                        <div className="flex items-center gap-2">
                            <span className="px-2 py-1 rounded border border-[#c8d8ea] bg-[#eef5ff] text-[#4a90d9] text-[11px] font-medium inline-flex items-center">
                                数据来源
                                {(String(branch.sourceKey).startsWith('out:') || String(branch.sourceKey).startsWith('in:')) && branch.fileMode ? (
                                    <>
                                        <SourceSep />
                                        {fileModeLabel(branch.fileMode)}
                                    </>
                                ) : null}
                                {(() => {
                                    const src = sourceItems.find((x) => x.key === branch.sourceKey);
                                    if (!src) {
                                        return (
                                            <>
                                                <SourceSep />
                                                {sourceLabel(branch.sourceKey, sourceItems)}
                                            </>
                                        );
                                    }
                                    return (
                                        <>
                                            <SourceSep />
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
                                        </>
                                    );
                                })()}
                            </span>
                            <button
                                type="button"
                                onClick={() => removeBranch(branch.id)}
                                className="ml-auto text-[12px] text-[#c0392b] hover:text-[#922b21]"
                                title="删除这个数据来源分支"
                            >×</button>
                        </div>

                        <div className="mt-2 flex flex-col gap-2">
                            {branch.extractions.map((ex) => (
                                <div key={ex.id} className="flex items-start gap-2">
                                    <div className="w-[235px] flex flex-col gap-1 border-l-2 border-[#d5e3f7] pl-2">
                                        <div className="flex items-center gap-1">
                                            <span className="text-[10px] text-[#777] shrink-0">数据提取</span>
                                            <select
                                                value={ex.method}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { method: e.target.value })}
                                                className="h-[22px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white flex-1 min-w-0"
                                            >
                                                <option value={METHOD_NONE}>未选择</option>
                                                {sourceKey === 'directory' ? (
                                                    <>
                                                        <option value="root_dir">根目录</option>
                                                        <option value="sub_dir">子目录</option>
                                                        <option value="specific_file">特定文件</option>
                                                    </>
                                                ) : (
                                                    <>
                                                        <option value="all">全部</option>
                                                        <option value="rowcol">行列</option>
                                                        <option value="regex">正则</option>
                                                    </>
                                                )}
                                            </select>
                                            <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addExtraction(branch.id)} title="增加数据提取分支">＋</button>
                                            <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeExtraction(branch.id, ex.id)} title="删除此分支">－</button>
                                        </div>
                                        {ex.method === 'rowcol' && (
                                            <div className="flex items-center gap-1 flex-wrap pl-10">
                                                <select value={ex.separator} onChange={(e) => updateExtraction(branch.id, ex.id, { separator: e.target.value })} className="h-[20px] text-[10px] border rounded px-0.5 bg-white">
                                                    <option value="space">空格</option>
                                                    <option value="comma">逗号</option>
                                                    <option value="tab">tab</option>
                                                </select>
                                                <input value={isNameReadMode(branch, fileMode) ? 1 : ex.row} disabled={isNameReadMode(branch, fileMode)} onChange={(e) => updateExtraction(branch.id, ex.id, { row: e.target.value })} placeholder="行" className="w-10 h-[20px] text-[10px] border rounded px-1 disabled:bg-[#f0f0f0] disabled:text-[#999] disabled:cursor-not-allowed" />
                                                <span className="text-[10px] text-[#999]">行</span>
                                                <input value={ex.col} onChange={(e) => updateExtraction(branch.id, ex.id, { col: e.target.value })} placeholder="列" className="w-10 h-[20px] text-[10px] border rounded px-1" />
                                                <span className="text-[10px] text-[#999]">列</span>
                                            </div>
                                        )}
                                        {ex.method === 'regex' && (
                                            <input
                                                value={ex.pattern}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { pattern: e.target.value })}
                                                placeholder="仅取第一个返回值"
                                                className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                            />
                                        )}
                                        {ex.method === 'sub_dir' && (
                                            <input
                                                value={ex.subPath || ''}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { subPath: e.target.value })}
                                                placeholder="子目录路径"
                                                className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                            />
                                        )}
                                        {ex.method === 'specific_file' && (
                                            <input
                                                value={ex.filePattern || ''}
                                                onChange={(e) => updateExtraction(branch.id, ex.id, { filePattern: e.target.value })}
                                                placeholder="文件名，例如 *.bam"
                                                className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                            />
                                        )}
                                    </div>

                                    <div className="flex-1 min-w-0 flex flex-col gap-1 border-l-2 border-[#d5e3f7] pl-2">
                                        {ex.judgments.map((jd) => (
                                            <div key={jd.id} className="flex items-start gap-2">
                                                <div className="w-[195px] flex flex-col gap-1">
                                                    <div className="flex items-center gap-1">
                                                        <span className="text-[10px] text-[#777] shrink-0">{sourceKey === 'directory' ? '选文件数量' : '数据判断'}</span>
                                                        <select
                                                            value={jd.mode}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { mode: e.target.value })}
                                                            className="h-[22px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white flex-1 min-w-0"
                                                        >
                                                            {sourceKey === 'directory' ? (
                                                                <>
                                                                    <option value="count0">0</option>
                                                                    <option value="count1">1</option>
                                                                    <option value="formula">公式</option>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <option value={JUDGE_NONE}>未选择</option>
                                                                    <option value="exists">有值</option>
                                                                    <option value="empty">无值</option>
                                                                    <option value="contains">包含</option>
                                                                    <option value="notContains">不包含</option>
                                                                    {ex.method === 'regex' && <option value="mismatch">匹配失败</option>}
                                                                    <option value="formula">公式</option>
                                                                </>
                                                            )}
                                                        </select>
                                                        <button type="button" className="w-4 h-4 text-[9px] text-[#4a90d9]" onClick={() => moveJudgmentUp(branch.id, ex.id, jd.id)} title="向上移动判断条件">▲</button>
                                                        <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addJudgment(branch.id, ex.id)} title="增加判断条件">＋</button>
                                                        <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeJudgment(branch.id, ex.id, jd.id)} title="删除判断条件">－</button>
                                                    </div>
                                                    {jd.mode === 'formula' && (
                                                        <input
                                                            value={jd.expr}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { expr: e.target.value })}
                                                            placeholder="如 <value> > 100"
                                                            className="ml-10 h-[22px] text-[10px] border rounded px-1 font-mono"
                                                        />
                                                    )}
                                                    {(jd.mode === 'contains' || jd.mode === 'notContains') && (
    <div className="ml-10 flex items-center gap-1">
        <input
            value={jd.value || ''}
            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { value: e.target.value })}
            placeholder="包含文本"
            className="h-[22px] min-w-0 flex-1 text-[10px] border rounded px-1"
        />
        <button
    type="button"
    aria-pressed={jd.caseSensitive !== false}
    onClick={() => updateJudgment(branch.id, ex.id, jd.id, { caseSensitive: jd.caseSensitive === false })}
    title={jd.caseSensitive === false ? '不区分大小写' : '区分大小写'}
    className="shrink-0 h-[22px] px-1 rounded border border-[#d8d8d8] bg-white text-[10px] font-semibold leading-none text-black inline-flex items-center gap-0.5"
><span className="text-[12px] font-semibold leading-none"><span className={jd.caseSensitive === false ? 'text-[#333]' : 'text-[#4a90d9]'}>A</span><span className={jd.caseSensitive === false ? 'text-[#333]' : 'text-[#e67e22]'}>a</span></span></button>
    </div>
)}
                                                </div>

                                                <div className="flex-1 min-w-0 border-l-2 border-[#d5e3f7] pl-2">
                                                    <div className="flex items-center gap-1 flex-wrap">
                                                        <span className="text-[10px] text-[#777] shrink-0">输出参数</span>
                                                        <ParamPicker
                                                            params={outputParams}
                                                            value={jd.outputParamId}
                                                            onChange={(id) => updateJudgment(branch.id, ex.id, jd.id, { outputParamId: id })}
                                                            onCreate={(name, value) => onCreateOutputParam?.(name, value)}
                                                            onDelete={(p) => onDeleteOutputParam?.(p.slotId || p.name)}
                                                        />
                                                        <select
                                                            value={jd.content}
                                                            onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { content: e.target.value })}
                                                            className="h-[22px] text-[11px] border rounded px-1 bg-white"
                                                        >
                                                            <option value="parsed">{'<解析值>'}</option>
                                                            <option value="empty">{'<空值>'}</option>
                                                            <option value="manual">{'<手动输入>'}</option>
                                                        </select>
                                                        {jd.content === 'manual' && (
                                                            <input
                                                                value={jd.manualValue || ''}
                                                                onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { manualValue: e.target.value })}
                                                                placeholder="手动输入"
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
                    </div>
                ))}
            </div>
        </div>
    );
}
