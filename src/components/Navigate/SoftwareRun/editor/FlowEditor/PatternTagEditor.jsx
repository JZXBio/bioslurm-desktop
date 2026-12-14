import { useState } from 'react';

function normalizePattern(value) {
    return String(value || '').trim();
}

export default function PatternTagEditor({ patterns = [], onChange, placeholder = '' }) {
    const [draft, setDraft] = useState('');
    const list = Array.isArray(patterns) ? patterns : [];

    const commit = (value = draft) => {
        const next = normalizePattern(value);
        if (!next) return;
        if (list.includes(next)) {
            setDraft('');
            return;
        }
        onChange?.([...list, next]);
        setDraft('');
    };

    const remove = (value) => {
        onChange?.(list.filter((item) => item !== value));
    };

    return (
        <div className="ml-10 mt-1 flex flex-col gap-1">
            {list.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                    {list.map((pattern) => (
                        <span
                            key={pattern}
                            className="group inline-flex max-w-full items-center gap-1 rounded border border-[#c8d8ea] bg-[#eef5ff] px-1.5 py-0.5 text-[10px] font-mono text-[#2f6fd0]"
                        >
                            <span className="truncate" title={pattern}>{pattern}</span>
                            <button
                                type="button"
                                onClick={() => remove(pattern)}
                                className="h-3.5 w-3.5 shrink-0 items-center justify-center rounded text-[10px] text-[#c0392b] opacity-0 hover:bg-[#f7e6e6] group-hover:opacity-100 flex"
                                title="Remove"
                            >×</button>
                        </span>
                    ))}
                </div>
            )}
            <div className="flex items-center gap-1 rounded border border-[#d8d8d8] bg-white px-1.5 py-1">
                <input
                    value={draft}
                    onChange={(e) => {
                        const value = e.target.value;
                        if (value.includes(',')) {
                            const parts = value.split(',');
                            parts.slice(0, -1).forEach((part) => commit(part));
                            setDraft(parts[parts.length - 1] || '');
                        } else {
                            setDraft(value);
                        }
                    }}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            commit();
                        }
                        if (e.key === 'Backspace' && !draft && list.length > 0) {
                            remove(list[list.length - 1]);
                        }
                    }}
                    placeholder={placeholder}
                    className="h-[22px] min-w-0 flex-1 border-0 bg-transparent px-0.5 text-[10px] font-mono outline-none"
                />
                <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => commit()}
                    disabled={!draft.trim()}
                    className="h-[20px] shrink-0 rounded border border-[#c8d8ea] bg-[#eef5ff] px-1.5 text-[10px] text-[#2f6fd0] hover:bg-[#e0ecff] disabled:cursor-not-allowed disabled:opacity-40"
                >确认</button>
            </div>
        </div>
    );
}
