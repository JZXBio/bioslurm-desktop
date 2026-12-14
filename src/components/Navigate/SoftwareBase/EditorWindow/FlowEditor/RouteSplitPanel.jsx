import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { restrictToVerticalAxis } from '@dnd-kit/modifiers';
import i18n from '../../../../../i18n';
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
        note: '',
    };
}

function isNameReadMode(branch, fileMode) {
    return String(branch?.fileMode || fileMode || '') === 'content';
}

function fileModeLabel(mode) {
    if (mode === FILE_CONTENT) return i18n.t('flowRouteSplit.nameRead');
    if (mode === FILE_READ) return i18n.t('flowRouteSplit.fileRead');
    return '';
}

export default function RouteSplitPanel({ node, sourceNode, onChange }) {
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
    const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));
    const branchIds = branches.map((branch, index) => branch.id || `branch_${index}`);
    const branchRuleOffsets = [];
    let ruleOffset = 0;
    for (const branch of branches) {
        branchRuleOffsets.push(ruleOffset);
        ruleOffset += (branch.extractions?.[0]?.judgments?.length || 0);
    }
    const handleBranchDragEnd = ({ active, over }) => {
        if (!over || active.id === over.id) return;
        const from = branchIds.indexOf(String(active.id));
        const to = branchIds.indexOf(String(over.id));
        if (from >= 0 && to >= 0) moveBranchTo(from, to);
    };
    const hasSource = !!sourceNode;
    const selectedSourceItem = sourceItems.find((item) => item.key === sourceKey)?.item;
    const sourceShape = String(selectedSourceItem?.shape || '').toLowerCase();
    const sourceIsFile = sourceShape === 'path' || sourceShape === 'dir'
        || String(selectedSourceItem?.type || '').toLowerCase() === 'path'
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
        if (sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)) return;
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: [
                ...branches,
                {
                    id: uid('src'),
                    sourceKey,
                    fileMode: sourceIsFile ? fileMode : FILE_NONE,
                    extractions: [makeExtraction()],
                },
            ],
        });
    };

    const removeBranch = (id) => {
        commit({ ...config, sourceKey, fileMode, branches: branches.filter((branch) => branch.id !== id) });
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

    const updateBranch = (branchId, patch) => {
        commit({
            ...config,
            sourceKey,
            fileMode,
            branches: branches.map((branch) => (branch.id === branchId ? { ...branch, ...patch } : branch)),
        });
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
                <span className="text-[11px] text-[#666] ml-2">{t('flowRouteSplit.sourceLabel')}</span>
                <select
                    value={sourceKey}
                    onChange={(e) => setSourceKey(e.target.value)}
                    className="h-[24px] text-[11px] border border-[#d8d8d8] rounded px-1 bg-white min-w-[180px]"
                >
                    <option value={SOURCE_NONE}>{t('flowRouteSplit.none')}</option>
                    {hasSource && <option value="directory">{t('flowRouteSplit.directoryList')}</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stdout">{t('flowRouteSplit.stdout')}</option>}
                    {hasSource && sourceNode?.node_type !== 'input' && <option value="stderr">{t('flowRouteSplit.stderr')}</option>}
                    {hasSource && sourceItems.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                </select>
                {sourceIsFile && (
                    <>
                        <span className="text-[11px] text-[#666]">{t('flowRouteSplit.fileEntry')}</span>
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
                    className={`ml-auto px-2 py-0.5 text-[11px] rounded border ${sourceKey === SOURCE_NONE || (sourceIsFile && fileMode === FILE_NONE)
                        ? 'border-[#ddd] text-[#bbb] cursor-not-allowed bg-[#f7f7f7]'
                        : 'border-[#4a90d9] text-white bg-[#4a90d9] hover:bg-[#3a7bc8]'}`}
                >{t('flowRouteSplit.new')}</button>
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
                                        <span className="inline-flex items-center gap-1 rounded border border-[#c8d8ea] bg-[#eef5ff] px-2 py-1 text-[11px] font-medium text-[#4a90d9]">
                                            <span className="shrink-0">{t('flowRouteSplit.sourceLabel')}</span>
                                            <span className="mx-1 h-3 w-px bg-white/90" />
                                            {(() => {
                                                const src = sourceItems.find((x) => x.key === branch.sourceKey);
                                                const isFileSource = String(branch.sourceKey).startsWith('out:') || String(branch.sourceKey).startsWith('in:');
                                                const sourceText = branch.sourceKey === 'stdout'
                                                    ? t('flowRouteSplit.stdout')
                                                    : branch.sourceKey === 'stderr'
                                                        ? t('flowRouteSplit.stderr')
                                                        : branch.sourceKey === 'directory'
                                                            ? t('flowRouteSplit.directoryList')
                                                            : t('flowRouteSplit.none');
                                                return (
                                                    <>
                                                        {src ? (
                                                            <>
                                                                <span className="text-[#8a8a8a]">#{src.index}</span>
                                                                {src.name ? <span className="text-[#8b5cf6]">{src.name}</span> : null}
                                                                {src.content ? <span>{src.content}</span> : null}
                                                            </>
                                                        ) : <span>{sourceText}</span>}
                                                        {isFileSource && branch.fileMode ? (
                                                            <>
                                                                <span className="mx-1 h-3 w-px bg-white/90" />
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
                                    title={t('flowRouteSplit.deleteSplit')}
                                >×</button>
                            </div>
                        </div>

                        {branch.extractions.slice(0, 1).map((ex) => (
                            <div key={ex.id} className="mt-2 flex items-start gap-2">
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
                                </div>
                                {ex.method === 'rowcol' && (
                                    <div className="flex items-center gap-1 pl-10">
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

                                <div className="flex-1 min-w-0 flex flex-col gap-1.5 border-l-2 border-[#d5e3f7] pl-2">
                                    {ex.judgments.map((jd, jdIndex) => (
                                        <div key={jd.id} className="flex items-start gap-2">
                                            <div className="w-[210px] flex flex-col gap-1">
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
                                                                <option value="empty">{t('flowRouteSplit.empty')}</option>`r`n                                                                    <option value="contains">{t('flowRouteSplit.contains')}</option>`r`n                                                                    <option value="notContains">{t('flowRouteSplit.notContains')}</option>
                                                                {ex.method === 'regex' && <option value="mismatch">{t('flowRouteSplit.mismatch')}</option>}
                                                                <option value="formula">{t('flowRouteSplit.formula')}</option>
                                                                    <option value="other">{t('flowRouteSplit.other')}</option>
                                                            </>
                                                        )}
                                                    </select>
                                                    <button type="button" className="w-4 h-4 text-[9px] text-[#4a90d9]" onClick={() => moveJudgmentUp(branch.id, ex.id, jd.id)} title={t('flowRouteSplit.moveUp')}>▲</button>
                                                    <button type="button" className="w-4 h-4 text-[12px] text-[#4a90d9]" onClick={() => addJudgment(branch.id, ex.id)} title={t('flowRouteSplit.addBranch')}>＋</button>
                                                    <button type="button" className="w-4 h-4 text-[12px] text-[#c0392b]" onClick={() => removeJudgment(branch.id, ex.id, jd.id)} title={t('flowRouteSplit.deleteBranch')}>－</button>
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
                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-medium text-[#4a90d9] shrink-0">{t('flowRouteSplit.branch', { index: (branchRuleOffsets[branchIndex] || 0) + jdIndex + 1 })}</span>
                                                    <input
                                                        value={jd.note || ''}
                                                        onChange={(e) => updateJudgment(branch.id, ex.id, jd.id, { note: e.target.value })}
                                                        placeholder={t('flowRouteSplit.note')}
                                                        className="h-[22px] min-w-0 flex-1 text-[11px] border border-[#d8d8d8] rounded px-1 bg-white"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                                </SortableBranchCard>
                            ))}
                        </SortableContext>
                    </DndContext>
                )}
            </div>
        </div>
    );
}
