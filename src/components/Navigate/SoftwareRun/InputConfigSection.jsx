import { useTranslation } from 'react-i18next';
import { matrixColumnNames, matrixColumnValues, placeholderDisplayText } from './runModel';
import { WarningIcon } from '../../icons/System';
import { normalizeColor, colorToCss } from '../SoftwareBase/EditorWindow/CommandEditor/utils/naming';

export default function InputConfigSection({
    // props
    inputFields,
    inputValues,
    setInputValues,
    inputMetaOf,
    placeholderHints,
    matrixLibrary = [],
    openInputPicker,
    setMatrixMenu,
    setInputTooltip,
    setInputMeta,
    preSelectFields = [],
    preSelections = {},
    setPreSelections,
    onOpenHierarchy,
}) {
    const { t } = useTranslation();
    const contextLabel = (context) => ({
        flow: 'flow',
        'inside-flow': 'inside flow',
        unit: 'unit',
        'inside-unit': 'inside unit',
    })[context] || context;
    const contextClass = (context) => ({
        flow: 'bg-[#f3e8ff] text-[#7c3aed] border-[#e9d5ff]',
        'inside-flow': 'bg-[#faf5ff] text-[#9b6bd6] border-[#eadcfb]',
        unit: 'bg-[#d1fae5] text-[#047857] border-[#6ee7b7]',
        'inside-unit': 'bg-[#ecfdf5] text-[#3f9a6d] border-[#c8f0da]',
    })[context] || 'bg-[#f2f2f2] text-[#777] border-[#e0e0e0]';
    const placeholderStyle = (info) => ({
        backgroundColor: colorToCss(normalizeColor(info?.color)) || '#22c55e',
        color: '#fff',
    });
    const countOf = (field) => {
        const meta = inputMetaOf(field.key);
        if (meta.mode === 'ignore') return null;
        if (meta.mode === 'multi_matrix') return meta.columns > 0 ? (meta.rows || 0) : 0;
        if (meta.mode === 'multi_files') return meta.files.length;
        return (inputValues[field.key] || '').trim() ? 1 : 0;
    };
    const inputCounts = inputFields.map(countOf);
    const activeCounts = inputCounts.filter((count) => count !== null);
    const nonOneCounts = activeCounts.filter((count) => count > 1);
    const countsValid = activeCounts.every((count) => count > 0)
        && new Set(nonOneCounts).size <= 1;
    return (                            <div className="flex flex-col gap-2">
                                <div className="flex items-center gap-2 text-[12px] text-[#666]">
                                    <span className="w-[220px] shrink-0">{t('softwareRunInputs.formatHeader')}</span>
                                    <span className="flex-1 min-w-0">{t('softwareRunInputs.specifiedInput')}</span>
                                    <span className="w-[50px] shrink-0 whitespace-nowrap text-center" title={t('softwareRunInputs.qtyTitle')}>
                                        {t('softwareRunInputs.quantity')}
                                        {inputFields.length > 0 && !countsValid && <WarningIcon className="inline-block w-3 h-3 ml-1 align-[-1px]" />}
                                    </span>
                                </div>
                                {inputFields.length === 0 ? (
                                    <div className="px-2 py-3 text-[11px] text-[#999] border border-[#e0e0e0] rounded bg-[#fafafa]">{t('softwareRunInputs.noInputsDeclared')}</div>
                                ) : (
                                    <div className="flex flex-col gap-1.5 max-h-[230px] overflow-y-auto thin-scrollbar">
                                        {inputFields.map((field, index) => {
                                            const tone = field.shape === 'scalar'
                                                ? 'bg-[#f4f8ff] border-[#e0e0e0]'
                                                : (field.shape === 'dir' ? 'bg-[#fffaf3] border-[#e0e0e0]' : 'bg-[#eef8f2] border-[#e0e0e0]');
                                            const value = inputValues[field.key] || '';
                                            const meta = inputMetaOf(field.key);
                                            const columnNames = matrixColumnNames(meta);
                                            const currentMatrix = matrixLibrary.find((entry) => entry.id === meta.matrixId);
                                            const inputCount = meta.mode === 'ignore'
                                                ? null
                                                : (meta.mode === 'multi_matrix'
                                                    ? (meta.columns > 0 ? (meta.rows || 0) : 0)
                                                    : (meta.mode === 'multi_files' ? meta.files.length : (value ? 1 : 0)));
                                            const listItems = meta.mode === 'ignore'
                                                ? []
                                                : (meta.mode === 'multi_matrix'
                                                    ? matrixColumnValues(meta)
                                                    : (meta.mode === 'multi_files' ? meta.files : (value ? [value] : [])));
                                            const listTitle = meta.mode === 'ignore'
                                                ? t('softwareRunInputs.ignoreInput')
                                                : (listItems.length > 0
                                                    ? `${listItems.slice(0, 50).join('\n')}${listItems.length > 50 ? t('softwareRunInputs.listMore', { count: listItems.length }) : ''}`
                                                    : t('softwareRunInputs.noInput'));
                                            return (
                                                <div key={field.key} className="flex items-stretch gap-2 min-h-[58px]">
                                                    <div className={`w-[220px] shrink-0 flex flex-col gap-1 p-2 border rounded text-xs ${tone}`}>
                                                        <div className="text-[9px] text-gray-400 truncate" title={field.name}>#{index + 1} {field.name}</div>
                                                        <div className="flex items-center gap-1">
                                                            <span className={`shrink-0 px-1 h-[22px] flex items-center text-[10px] border rounded ${field.shape === 'path' ? 'bg-[#dff1e6] text-[#23633d] border-[#7fb894]' : (field.shape === 'dir' ? 'bg-[#fdf0e0] text-[#c67a2a] border-[#e8b87a]' : 'bg-[#e5f0fa] text-[#4a90d9] border-[#4a90d9]')}`}>
                                                                {field.shape === 'path' ? t('softwareRunInputs.file') : (field.shape === 'dir' ? t('softwareRunPicker.directory') : t('softwareRunInputs.text'))}
                                                            </span>
                                                            <div
                                                                className="flex-1 min-w-0 h-[22px] px-1.5 rounded border border-[#e0e0e0] bg-white/70 text-[10px] flex items-center truncate"
                                                            >
                                                                {field.hint ? (() => {
                                                                    let previousDisplay = '';
                                                                    return field.hint.split(/(\[[A-Za-z0-9_]+\])/g).map((part, partIndex) => {
                                                                        const match = part.match(/^\[([A-Za-z0-9_]+)\]$/);
                                                                        if (!match) {
                                                                            const text = previousDisplay && part.startsWith(previousDisplay)
                                                                                ? part.slice(previousDisplay.length)
                                                                                : part;
                                                                            previousDisplay = '';
                                                                            return text ? <span key={partIndex}>{text}</span> : null;
                                                                        }
                                                                        const info = placeholderHints[match[1]];
                                                                        const label = placeholderDisplayText(info);
                                                                        previousDisplay = label;
                                                                        return (
                                                                            <span
                                                                                key={partIndex}
                                                                                onMouseEnter={(event) => {
                                                                                    const rect = event.currentTarget.getBoundingClientRect();
                                                                                    setInputTooltip({ x: rect.left, y: rect.bottom + 6, name: match[1], field });
                                                                                }}
                                                                                onMouseLeave={() => setInputTooltip(null)}
                                                                                style={placeholderStyle(info)}
                                                                                className="inline-flex mx-[1px] px-1 rounded font-mono"
                                                                            >{label}</span>
                                                                        );
                                                                    });
                                                                })() : <span className="inline-flex px-1 rounded bg-[#22c55e] text-white font-mono">&lt;{t('softwareRunInputs.unselected')}&gt;</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5 p-1.5 border border-[#e0e0e0] rounded bg-white">
                                                        <select
                                                            value={meta.mode}
                                                            onChange={(event) => setInputMeta((prev) => ({ ...prev, [field.key]: { ...(prev[field.key] || {}), mode: event.target.value } }))}
                                                            className="w-[150px] max-w-full h-[20px] px-1.5 text-[10px] border border-[#d0d0d0] rounded bg-white outline-none focus:border-[#4a90d9]"
                                                        >
                                                            <option value="single_file">{t('softwareRunInputs.singleFile')}</option>
                                                            <option value="single_text">{t('softwareRunInputs.singleText')}</option>
                                                            <option value="multi_matrix">{t('softwareRunInputs.multiMatrix')}</option>
                                                            <option value="multi_files">{t('softwareRunInputs.multiFiles')}</option>
                                                            <option value="ignore">{t('softwareRunInputs.ignoreOption')}</option>
                                                        </select>
                                                        {meta.mode === 'single_file' && (
                                                            <div className="flex items-center gap-1">
                                                                <div className="flex-1 min-w-0 h-[22px] px-2 flex items-center rounded border border-[#d0d0d0] bg-[#fafafa] text-[10px] font-mono text-[#555] truncate" title={value}>
                                                                    {value || <span className="text-[#aaa]">{t('softwareRunInputs.noInputFile')}</span>}
                                                                </div>
                                                                <button type="button" onClick={() => openInputPicker(field.key)} className="shrink-0 px-2 h-[22px] text-[10px] rounded border border-[#d0d0d0] bg-white text-[#666] hover:border-[#4a90d9]">{t('softwareRunInputs.choose')}</button>
                                                            </div>
                                                        )}
                                                        {meta.mode === 'single_text' && (
                                                            <input
                                                                value={value}
                                                                onChange={(event) => setInputValues((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                                                placeholder={t('softwareRunInputs.manualPlaceholder')}
                                                                className="w-full h-[22px] px-2 text-[10px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                                            />
                                                        )}
                                                        {meta.mode === 'ignore' && (
                                                            <div className="text-[10px] text-[#999] py-0.5">{t('softwareRunInputs.ignoreHint')}</div>
                                                        )}
                                                        {meta.mode === 'multi_matrix' && (
                                                            <>
                                                                <div className="flex items-center gap-1 min-w-0">
                                                                    <span className="shrink-0 text-[10px] text-[#666]">{t('softwareRunInputs.chooseMatrix')}</span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={(event) => {
                                                                            const rect = event.currentTarget.getBoundingClientRect();
                                                                            setMatrixMenu({ field, left: Math.max(8, Math.min(rect.left, window.innerWidth - 260)), top: rect.bottom + 2 });
                                                                        }}
                                                                        className="w-[150px] shrink-0 h-[22px] px-1.5 flex items-center gap-1 rounded border border-[#4a90d9] bg-white text-[10px] text-[#333] hover:bg-[#eef5ff] overflow-hidden"
                                                                    >
                                                                        <span className="min-w-0 truncate">{currentMatrix?.label || t('softwareRunInputs.notSelected')}</span>
                                                                        {meta.columns > 0 && (
                                                                            <span className="shrink-0 px-1 rounded bg-[#eef5ff] text-[#4a90d9] text-[9px]">{meta.warning ? t('softwareRunInputs.warningColumns') : t('softwareRunInputs.rowsCols', { rows: meta.rows || 0, cols: meta.columns })}</span>
                                                                        )}
                                                                        <svg viewBox="0 0 10 10" className="ml-auto w-2.5 h-2.5 shrink-0 text-[#888]" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><polyline points="2,3.5 5,6.5 8,3.5" /></svg>
                                                                    </button>
                                                                    {meta.columns > 0 && (
                                                                        <select
                                                                            value={meta.column || 1}
                                                                            onChange={(event) => setInputMeta((prev) => ({ ...prev, [field.key]: { ...(prev[field.key] || {}), column: Number(event.target.value) } }))}
                                                                            className="shrink-0 h-[22px] px-1 text-[10px] border border-[#d0d0d0] rounded bg-white outline-none"
                                                                        >
                                                                            {Array.from({ length: Math.min(meta.columns, 50) }, (_, colIndex) => (
                                                                                <option key={colIndex} value={colIndex + 1}>{t('softwareRunInputs.columnN', { n: colIndex + 1 })}{columnNames[colIndex] ? `（${columnNames[colIndex]}）` : ''}</option>
                                                                            ))}
                                                                        </select>
                                                                    )}
                                                                </div>
                                                                {meta.error && <div className="text-[9px] text-[#b03030]">{meta.error}</div>}
                                                            </>
                                                        )}
                                                        {meta.mode === 'multi_files' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openInputPicker(field.key)}
                                                                className="self-start text-left text-[10px] text-[#4a90d9] hover:underline"
                                                            >{t('softwareRunInputs.selectedFiles', { count: meta.files.length })}</button>
                                                        )}
                                                    </div>
                                                    <div className="w-[50px] shrink-0 flex items-center justify-center rounded border border-[#e0e0e0] bg-[#fafafa]" title={listTitle}>
                                                        <span className="inline-flex w-[24px] h-[24px] items-center justify-center rounded bg-[#eef5ff] text-[#4a90d9] text-[12px] font-mono">{inputCount === null ? '-' : inputCount}</span>
                                                    </div>
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                                {preSelectFields.length > 0 && (
                                    <div className="flex flex-col gap-1.5">
                                        <div className="text-[12px] text-[#333] px-1">{t('softwareRunInputs.preSelectTitle')}</div>
                                        <div className="rounded-lg border border-[#e0e0e0] bg-white p-2">
                                            <div className="grid grid-cols-[auto_minmax(0,1fr)_180px] items-center gap-2 px-1 pb-0.5 text-[11px] text-[#999]">
                                                <span />
                                                <span className="pl-[120px]">{t('softwareRunInputs.clickBlueHint')}</span>
                                                <span>{t('softwareRunInputs.configParams')}</span>
                                            </div>
                                            <div className="flex flex-col gap-1">
                                                {preSelectFields.map((field) => (
                                                    <div key={field.key} className="grid grid-cols-[auto_minmax(0,1fr)_180px] items-center gap-2 px-1 py-0.5 text-[11px]">
                                                        <span className="min-w-0 truncate font-mono text-[#333]">{field.name}</span>
                                                        <div className="flex min-w-0 items-center gap-1.5">
                                                            <span className={`shrink-0 inline-flex items-center justify-center w-[56px] px-1 py-[1px] rounded border text-[9px] whitespace-nowrap ${contextClass(field.context)}`}>{contextLabel(field.context)}</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => onOpenHierarchy?.(field)}
                                                                className="min-w-0 flex-1 truncate px-1.5 py-0.5 rounded border border-[#d6e6f7] bg-[#f4f8fc] text-[#3f7fbf] text-left hover:border-[#4a90d9] hover:bg-[#eaf3ff]"
                                                                title={`${field.hierarchy}${t('softwareRunInputs.jumpHint')}`}
                                                            >{field.hierarchy}</button>
                                                        </div>
                                                    {field.choices.length > 0 ? (
                                                        <select
                                                            value={preSelections[field.key] || ''}
                                                            onChange={(event) => setPreSelections((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                                            className="w-full h-[22px] px-1 text-[10px] border border-[#d0d0d0] rounded bg-white outline-none focus:border-[#4a90d9]"
                                                        >
                                                            <option value="">{t('softwareRunInputs.pleaseSelect')}</option>
                                                            {field.choices.map((choice) => <option key={choice} value={choice}>{choice === '__EMPTY__' ? t('flowExtractor.emptyValue') : choice === '__UNSELECTED__' ? t('softwareRunInputs.unselected') : choice}</option>)}
                                                        </select>
                                                    ) : (
                                                        <input
                                                            value={preSelections[field.key] || ''}
                                                            onChange={(event) => setPreSelections((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                                            placeholder={t('softwareRunInputs.preInput')}
                                                            className="w-full h-[22px] px-1 text-[10px] border border-[#d0d0d0] rounded outline-none focus:border-[#4a90d9]"
                                                        />
                                                    )}
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    </div>
                                )}
                            </div>
    );
}