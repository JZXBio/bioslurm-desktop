// src/components/MiddlePanel/FileViewer/TextWithLineNumbers.jsx
import { memo, useMemo, useRef, useLayoutEffect } from 'react';

const TextWithLineNumbers = memo(function TextWithLineNumbers({
    text,
    startLineNo = 1,
    autoScrollToBottom = false,
    searchMatches = [],
    activeMatchIndex = -1,
}) {
    const containerRef = useRef(null);

    const lines = useMemo(() => {
        if (text === '' || text === null || text === undefined) return [''];
        return String(text).split('\n');
    }, [text]);

    const lineOffsets = useMemo(() => {
        let offset = 0;
        return lines.map((line) => {
            const start = offset;
            offset += line.length + 1;
            return start;
        });
    }, [lines]);

    const matchesByLine = useMemo(() => {
        const map = new Map();
        if (!searchMatches || searchMatches.length === 0) return map;

        let matchIndex = 0;
        for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
            const line = lines[lineIndex];
            const lineStart = lineOffsets[lineIndex];
            const lineEnd = lineStart + line.length;
            const lineMatches = [];

            while (matchIndex < searchMatches.length && searchMatches[matchIndex].start < lineEnd) {
                const match = searchMatches[matchIndex];
                if (match.start >= lineStart) {
                    lineMatches.push({
                        start: Math.max(0, match.start - lineStart),
                        end: Math.min(line.length, match.end - lineStart),
                        index: matchIndex,
                    });
                }
                matchIndex += 1;
            }

            if (lineMatches.length > 0) map.set(lineIndex, lineMatches);
        }

        return map;
    }, [lines, lineOffsets, searchMatches]);

    useLayoutEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        if (autoScrollToBottom) {
            el.scrollTop = el.scrollHeight;
        } else {
            el.scrollTop = 0;
        }
    }, [text, autoScrollToBottom]);

    useLayoutEffect(() => {
        if (activeMatchIndex < 0 || !searchMatches || searchMatches.length === 0) return;
        const el = containerRef.current;
        if (!el) return;
        const active = el.querySelector('[data-search-match-active="true"]');
        if (!active) return;

        const containerRect = el.getBoundingClientRect();
        const activeRect = active.getBoundingClientRect();
        if (activeRect.top < containerRect.top + 24 || activeRect.bottom > containerRect.bottom - 24) {
            el.scrollTop += (activeRect.top - containerRect.top)
                - (containerRect.height / 2)
                + (activeRect.height / 2);
        }
    }, [activeMatchIndex, searchMatches]);

    return (
        <div
            ref={containerRef}
            data-text-container="true"
            tabIndex={-1}
            className="w-full h-full overflow-auto bg-white outline-none
                       [&::-webkit-scrollbar]:w-2
                       [&::-webkit-scrollbar]:h-2
                       [&::-webkit-scrollbar-track]:bg-transparent
                       [&::-webkit-scrollbar-thumb]:bg-[#c0c0c0]
                       [&::-webkit-scrollbar-thumb]:rounded-full
                       [&::-webkit-scrollbar-thumb:hover]:bg-[#a0a0a0]
                       [scrollbar-width:thin]
                       [scrollbar-color:#c0c0c0_transparent]"
        >
            <table className="border-collapse w-full">
                <tbody>
                    {lines.map((line, idx) => {
                        const lineMatches = matchesByLine.get(idx);
                        let content = line;
                        if (lineMatches && lineMatches.length > 0) {
                            const parts = [];
                            let cursor = 0;
                            for (const match of lineMatches) {
                                if (match.start > cursor) {
                                    parts.push(line.slice(cursor, match.start));
                                }
                                const isActive = match.index === activeMatchIndex;
                                parts.push(
                                    <mark
                                        key={match.index}
                                        data-search-match-active={isActive ? 'true' : undefined}
                                        className={isActive
                                            ? 'bg-[#ffb74d] text-[#1a1a1a] rounded-[2px]'
                                            : 'bg-[#ffe58f] text-[#1a1a1a] rounded-[2px]'}
                                    >
                                        {line.slice(match.start, match.end)}
                                    </mark>
                                );
                                cursor = match.end;
                            }
                            if (cursor < line.length) parts.push(line.slice(cursor));
                            content = parts;
                        }

                        return (
                            <tr
                                key={idx}
                                className="group hover:bg-black/[0.02]"
                            >
                                <td
                                    className="line-number align-top text-right pr-3 pl-4 py-0 select-none
                                               text-[#4a90d9] group-hover:text-purple-600"
                                    style={{
                                        width: '1px',
                                        whiteSpace: 'nowrap',
                                        fontSize: '13px',
                                        fontFamily: 'Consolas, "Courier New", monospace',
                                        lineHeight: '24px',
                                        fontVariantNumeric: 'tabular-nums',
                                        userSelect: 'none',
                                        WebkitUserSelect: 'none',
                                    }}
                                >
                                    {startLineNo + idx}
                                </td>
                                <td
                                    className="align-top py-0 pr-4 select-text"
                                    data-text-content="true"
                                    style={{
                                        fontSize: '13px',
                                        fontFamily: 'Consolas, "Courier New", monospace',
                                        lineHeight: '24px',
                                        color: '#333333',
                                        whiteSpace: 'pre-wrap',
                                        wordBreak: 'break-word',
                                    }}
                                >
                                    {content}
                                </td>
                            </tr>
                        );
                    })}
                </tbody>
            </table>
        </div>
    );
});

export default TextWithLineNumbers;
