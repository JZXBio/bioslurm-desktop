// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/Toolbar.jsx
import { useState } from 'react';
import { ARG_GROUP_CONFIG } from '../constants';
import { normalizeColor, colorToCss } from '../utils/naming';
import ResourcePresetMenu from './ResourcePresetMenu';

const PLACEHOLDER_BUTTONS = [
    { kind: 'free', label: '自由字符串' },
    { kind: 'extension', label: '扩展名' },
    { kind: 'variable', label: '可变参数' },
];

function displayFor(p) {
    if (!p) return '';
    const mode = String(p.mode || 'free');
    const choices = Array.isArray(p.choices) ? p.choices.map((v) => String(v ?? '')) : [];
    const label = (v) => (v === '__EMPTY__' ? '<空值>' : v === '__UNSELECTED__' ? '<未选择>' : v);
    if (mode === 'free') return p.display || '';
    if (mode === 'auto_match') return choices.length ? `[ ${choices.map(label).join(' / ')} ]` : '[ <未选择> ]';
    const all = choices.length ? choices.map(label).join(' / ') : '<未选择>';
    return `{ ${all} }`;
}

export default function Toolbar({
    isScript,
    selectionInfo,
    onAddPlaceholder,
    onAddArgGroup,
    onAddMainCommand,
    placeholders = [],
    onInsertExistingPlaceholder,
    resources,
    onResourceChange,
    onInsertResource,
}) {
    const [notice, setNotice] = useState('');

    const handleInsert = (name) => {
        const ok = onInsertExistingPlaceholder?.(name);
        if (!ok) {
            setNotice('请先在命令输入区放置光标或选择位置');
            window.setTimeout(() => setNotice(''), 2200);
        }
    };

    return (
        <div className="flex items-center gap-4 mb-1 flex-wrap">
            <label className="block text-xs text-gray-500 shrink-0">
                {isScript ? '调用参数' : '命令输入区'}
            </label>

            <div className="flex items-center gap-1.5">
                <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => onAddMainCommand?.()}
                    disabled={!selectionInfo.validSingle}
                    className={`px-2 py-0.5 text-xs rounded text-white transition-opacity ${
                        !selectionInfo.validSingle ? 'opacity-40 cursor-not-allowed' : 'hover:opacity-90'
                    }`}
                    style={{ backgroundColor: '#4a90d9' }}
                    title={!selectionInfo.validSingle
                        ? '请选中一个完整字段'
                        : '把选中的字段标记为主命令'}
                >
                    主命令
                </button>
                <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={onAddArgGroup}
                    disabled={!selectionInfo.validArgGroup}
                    className={`px-2 py-0.5 text-xs rounded text-white transition-opacity ${
                        !selectionInfo.validArgGroup ? 'opacity-40 cursor-not-allowed' : 'hover:opacity-90'
                    }`}
                    style={{ backgroundColor: ARG_GROUP_CONFIG.color }}
                    title={!selectionInfo.validArgGroup ? '请选中一段连续的单行文本（不在 # 注释行，且不与已有备注重叠）' : ARG_GROUP_CONFIG.hint}
                >
                    {ARG_GROUP_CONFIG.label}
                </button>
            </div>

            <div className="flex items-center gap-1.5">
                <span className="text-[11px] text-gray-400 whitespace-nowrap">占位符：</span>
                {PLACEHOLDER_BUTTONS.map((btn) => (
                    <button
                        key={btn.kind}
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => onAddPlaceholder?.(btn.kind)}
                        className="px-2 py-0.5 text-[11px] rounded border border-[#c8d8ea] bg-white text-[#4a90d9] hover:bg-[#eef5ff] transition-colors whitespace-nowrap"
                    >
                        {btn.label}
                    </button>
                ))}

                <div className="relative group">
                    <button
                        type="button"
                        onMouseDown={(e) => e.preventDefault()}
                        className="px-2 py-0.5 text-[11px] rounded border border-[#c8d8ea] bg-white text-[#4a90d9] hover:bg-[#eef5ff] transition-colors whitespace-nowrap"
                    >
                        已有占位符
                    </button>
                    <div className="hidden group-hover:block absolute left-0 top-full pt-1 z-[2000000]">
                        <div className="w-[260px] max-h-[220px] overflow-y-auto thin-scrollbar bg-white border border-[#c8c8c8] rounded shadow-lg py-0.5">
                            {placeholders.length === 0 ? (
                                <div className="px-2 py-2 text-[11px] text-[#aaa]">暂无占位符</div>
                            ) : placeholders.map((p) => (
                                <button
                                    key={p.id || p.name}
                                    type="button"
                                    onMouseDown={(e) => e.preventDefault()}
                                    onClick={() => handleInsert(p.name)}
                                    className="w-full flex items-center gap-1.5 px-2 py-1 text-left hover:bg-[#eef5fd]"
                                    title={`${p.name} ${p.display || ''}`}
                                >
                                    <span
                                        className="px-1 py-0.5 rounded text-[10px] font-mono font-semibold text-white shrink-0"
                                        style={{ background: colorToCss(normalizeColor(p.color)) }}
                                    >
                                        {p.name}
                                    </span>
                                    <span
                                        className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-white truncate max-w-[150px]"
                                        style={{ background: colorToCss(normalizeColor(p.color)) }}
                                    >
                                        {displayFor(p) || '（空）'}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>

                    {notice && (
                        <div className="absolute left-0 top-full mt-1 z-[2000001] px-2 py-1.5 text-[11px] text-[#c0392b] bg-white border border-[#e8b4ae] rounded shadow-lg whitespace-nowrap">
                            {notice}
                        </div>
                    )}
                </div>
            </div>

            <div className="ml-auto">
                <ResourcePresetMenu
                    resources={resources}
                    onChange={onResourceChange}
                    onInsert={onInsertResource}
                />
            </div>
        </div>
    );
}
