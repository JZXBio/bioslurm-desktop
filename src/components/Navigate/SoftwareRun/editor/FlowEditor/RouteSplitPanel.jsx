import { useEffect, useMemo, useState } from 'react';

let seq = 0;
const uid = (prefix) => `${prefix}_${Date.now().toString(36)}_${(seq += 1).toString(36)}`;
const SOURCE_NONE = 'none';
const FILE_NONE = 'none';
const FILE_CONTENT = 'content'; // legacy value; label reads name
const FILE_READ = 'read';
const METHOD_NONE = '';
const JUDGE_NONE = '';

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
        note: '',
    };
}

function isNameReadMode(branch, fileMode) {
    return String(branch?.fileMode || fileMode || '') === 'content';
}

function fileModeLabel(mode) {
    if (mode === FILE_CONTENT) return '名称读取';
    if (mode === FILE_READ) return '文件读取';
    return '';
}

export default function RouteSplitPanel({ node, sourceNode, onChange }) {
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
                label: [`#${i + 1}`, name, content].filter(Boolean).join(' '),
                name,
                content,
                item,
            };
        });
    }, [sourceNode]);

    const [sourceKey, setSourceKey] = useState(config.sourceKey || SOURCE_NONE);
    const [fileMode, setFileMode] = useState(config.fileMode || FILE_NONE);
    const [branches, setBranches] = useState(() => (Array.isArray(config.branches) ? config.branches : []));
    const hasSource = !!sourceNode;
    const selectedSourceItem = sourceItems.find((item) => item.key === sourceKey)?.item;
    const sourceIsFile = String(selectedSourceItem?.shape || selectedSourceItem?.type || '').toLowerCase() === 'path'
        || ['file', 'path', 'folder', 'dir'].includes(String(selectedSourceItem?.type || '').toLowerCase());

    useEffect(() => {
        if (hasSource) return;
        if (sourceKey === SOURCE_NONE && fileMode === FILE_NONE && branches.length === 0) return;
        setSourceKey(SOURCE_NONE);
        setFileMode(FILE_NONE);
        setBranches([]);
        onChange?.({ ...config, sourceKey: SOURCE_NONE, fileMode: FILE_NONE, branches: [] });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hasSource]);

    const commit = (next) => {
        setBranches(Array.isArray(next.branches) ? next.branches : []);
        onChange?.(next);
    };

    const addBranch = () => {
        if (branches.length > 0 || sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)) return;
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: [{
                id: uid('src'),
                sourceKey,
                fileMode: sourceIsFile ? fileMode : FILE_NONE,
                extractions: [makeExtraction()],
            }],
        });
    };

    const removeBranch = (id) => {
        commit({ ...config, sourceKey, fileMode, branches: branches.filter((branch) => branch.id !== id) });
    };

    const updateExtraction = (branchId, exId, patch) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => (branch.id === branchId
                ? { ...branch, extractions: branch.extractions.map((ex) => (ex.id === exId ? { ...ex, ...patch } : ex)) }
                : branch)),
        });
    };

    const updateJudgment = (branchId, exId, jdId, patch) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => (branch.id === branchId
                ? {
                    ...branch,
                    extractions: branch.extractions.map((ex) => (ex.id === exId
                        ? { ...ex, judgments: ex.judgments.map((jd) => (jd.id === jdId ? { ...jd, ...patch } : jd)) }
                        : ex)),
                }
                : branch)),
        });
    };

    const addJudgment = (branchId, exId) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => (branch.id === branchId
                ? {
                    ...branch,
                    extractions: branch.extractions.map((ex) => (ex.id === exId
                        ? { ...ex, judgments: [...ex.judgments, makeJudgment()] }
                        : ex)),
                }
                : branch)),
        });
    };

    const moveJudgmentUp = (branchId, exId, jdId) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => {
                if (branch.id !== branchId) return branch;
                return {
                    ...branch,
                    extractions: branch.extractions.map((ex) => {
                        if (ex.id !== exId) return ex;
                        const index = ex.judgments.findIndex((jd) => jd.id === jdId);
                        if (index <= 0) return ex;
                        const judgments = [...ex.judgments];
                        [judgments[index - 1], judgments[index]] = [judgments[index], judgments[index - 1]];
                        return { ...ex, judgments };
                    }),
                };
            }),
        });
    };
    const removeJudgment = (branchId, exId, jdId) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => {
                if (branch.id !== branchId) return branch;
                return {
                    ...branch,
                    extractions: branch.extractions.map((ex) => {
                        if (ex.id !== exId) return ex;
                        const judgments = ex.judgments.filter((jd) => jd.id !== jdId);
                        return { ...ex, judgments: judgments.length > 0 ? judgments : [makeJudgment()] };
                    }),
                };
            }),
        });
    };

    return (
        <div className="h-full flex flex-col gap-2">
            <div className="flex items-center gap-2 bg-white border border-[#e1e1e1] rounded-lg p-2">
                <span className={`w-1.5 h-1.5 rounded-full ${hasSource ? 'bg-[#34c46a]' : 'bg-[#d9534f]'}`} />
                <span className="text-[11px] text-[#666]">{hasSource ? '已有数据来源' : '无数据来源'}</span>
                <span className="text-[11px] text-[#666] ml-2">数据来源：</span>
                <select
                    value={sourceKey}
                    onChange={(e) => setSourceKey(e.target.value)}
                    className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white min-w-[180px]"
                >
                    <option value={SOURCE_NONE}>未选择</option>
                    {hasSource && <option value="directory">目录文件列表</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stdout">标准输出（stdout）</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stderr">标准错误（stderr）</option>}
                    {hasSource && sourceItems.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                </select>
                {sourceIsFile && (
                    <>
                        <span className="text-[11px] text-[#666]">文件条目：</span>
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
                    disabled={branches.length > 0 || sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)}
                    className={`ml-auto px-2 py-0.5 text-[11px] rounded border ${branches.length > 0 || sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)
                        ? 'border-[#ddd] text-[#bbb] cursor-not-allowed bg-[#f7f7f7]'
                        : 'border-[#4a90d9] text-white bg-[#4a90d9] hover:bg-[#3a7bc8]'}`}
                >新建</button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar flex flex-col gap-2 pr-1">
                {branches.length === 0 ? (
                    <div className="px-2 py-8 text-center text-[11px] text-[#999] bg-white border border-dashed border-[#d8d8d8] rounded-lg">
                        选择数据来源后点「新建」
                    </div>
                ) : branches.slice(0, 1).map((branch) => (
                    <div key={branch.id} className="border border-[#d8d8d8] rounded-lg bg-white p-2 shadow-sm">
                        <div className="flex items-center gap-2">
                            <span className="px-2 py-1 rounded border border-[#c8d8ea] bg-[#eef5ff] text-[#4a90d9] text-[11px] font-medium">
                                数据来源 {branch.sourceKey === 'stdout' ? '标准输出（stdout）' : branch.sourceKey === 'stderr' ? '标准错误（stderr）' : branch.sourceKey === 'directory' ? '目录文件列表' : sourceItems.find((item) => item.key === branch.sourceKey)?.label || branch.sourceKey}
                                {branch.fileMode ? ` · ${fileModeLabel(branch.fileMode)}` : ''}
                            </span>
                            <button
                                type="button"
                                onClick={() => removeBranch(branch.id)}
                                className="ml-auto text-[12px] text-[#c0392b] hover:text-[#922b21]"
                                title="删除路线分歧"
                            >×</button>
                        </div>

                        {branch.extractions.slice(0, 1).map((ex) => (
                            <div key={ex.id} className="mt-2 flex items-start gap-2">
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
                                </div>
                                {ex.method === 'rowcol' && (
                                    <div className="flex items-center gap-1 pl-10">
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

                                <div className="flex-1 min-w-0 flex flex-col gap-1.5 border-l-2 border-[#d5e3f7] pl-2">
                                    {ex.judgments.map((jd, jdIndex) => (
                                        <div key={jd.id} className="flex items-start gap-2">
                                            <div className="w-[210px] flex flex-col gap-1">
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
                                                                <option value="empty">无值</option>`r`n                                                                    <option value="contains">包含</option>`r`n                                                                    <option value="notContains">不包含</option>
                                                                {ex.method === 'regex' && <option value="mismatch">匹配失败</option>}
                                                                <option value="formula">公式</option>
                                                            </>
                                                        )}
                                                    </select>
                                                    <button type="button" className="w-4 h-4 text-[9px] text-[#4a90d9]" onClick={() => moveJudgmentUp(branch.id, ex.id, jd.id)} title="上移判断条件">▲</button>
                                                    <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addJudgment(branch.id, ex.id)} title="增加分歧">＋</button>
                                                    <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeJudgment(branch.id, ex.id, jd.id)} title="删除分歧">－</button>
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
                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-medium text-[#4a90d9] shrink-0">分歧{jdIndex + 1}</span>
                                                    <input
                                                        value={jd.note || ''}
                                                        onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { note: e.target.value })}
                                                        placeholder="备注"
                                                        className="h-[22px] min-w-0 flex-1 text-[11px] border border-[#d8d8d8] rounded px-1 bg-white"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                ))}
            </div>
        </div>
    );
}
