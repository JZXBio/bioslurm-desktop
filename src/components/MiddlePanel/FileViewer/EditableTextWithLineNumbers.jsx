// src/components/MiddlePanel/FileViewer/EditableTextWithLineNumbers.jsx
import { memo, useEffect, useMemo, useRef, useState } from 'react';

const LINE_HEIGHT = 24;

const LineNumberGutter = memo(function LineNumberGutter({ lineCount, startLineNo, gutterRef }) {
    return (
        <div
            ref={gutterRef}
            className="flex-shrink-0 overflow-hidden select-none text-right pr-3 pl-4 text-[#4a90d9]"
            style={{
                fontSize: '13px',
                fontFamily: 'Consolas, "Courier New", monospace',
                lineHeight: `${LINE_HEIGHT}px`,
                fontVariantNumeric: 'tabular-nums',
                paddingTop: 0,
                paddingBottom: 0,
            }}
            aria-hidden="true"
        >
            {Array.from({ length: lineCount }, (_, idx) => (
                <div key={idx} style={{ height: `${LINE_HEIGHT}px` }}>
                    {startLineNo + idx}
                </div>
            ))}
        </div>
    );
});

const EditableTextWithLineNumbers = memo(function EditableTextWithLineNumbers({
    value,
    onChange,
    startLineNo = 1,
    textareaRef,
    searchMatches = [],
    activeMatchIndex = -1,
    onSelectionChange,
    suspended = false,
}) {
    const gutterRef = useRef(null);
    const mirrorRef = useRef(null);
    const [composing, setComposing] = useState(false);
    const hasHighlights = !suspended && searchMatches.length > 0;

    const lines = useMemo(() => (suspended ? [] : String(value ?? '').split('\n')), [value, suspended]);

    const lineOffsets = useMemo(() => {
        if (!hasHighlights) return [];
        let offset = 0;
        return lines.map((line) => {
            const start = offset;
            offset += line.length + 1;
            return start;
        });
    }, [lines, hasHighlights]);

    const matchesByLine = useMemo(() => {
        const map = new Map();
        if (!hasHighlights) return map;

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
    }, [lines, lineOffsets, searchMatches, hasHighlights]);

    useEffect(() => {
        if (!hasHighlights) return;
        const textarea = textareaRef?.current;
        const mirror = mirrorRef.current;
        if (textarea && mirror) {
            mirror.scrollTop = textarea.scrollTop;
            mirror.scrollLeft = textarea.scrollLeft;
        }
    }, [hasHighlights, textareaRef]);

    const handleScroll = (e) => {
        const { scrollTop, scrollLeft } = e.target;
        if (gutterRef.current) gutterRef.current.scrollTop = scrollTop;
        if (mirrorRef.current) {
            mirrorRef.current.scrollTop = scrollTop;
            mirrorRef.current.scrollLeft = scrollLeft;
        }
    };

    const commonStyle = {
        fontSize: '13px',
        fontFamily: 'Consolas, "Courier New", monospace',
        lineHeight: `${LINE_HEIGHT}px`,
    };

    return (
        <div className="w-full h-full flex bg-white overflow-hidden" data-editable-text="true">
            {suspended ? (
                <div style={{ display: 'none' }} aria-hidden="true" />
            ) : (
                <LineNumberGutter
                    lineCount={lines.length}
                    startLineNo={startLineNo}
                    gutterRef={gutterRef}
                />
            )}
            <div className="relative flex-1 min-w-0 h-full overflow-hidden bg-white">
                {hasHighlights && (
                <pre
                    ref={mirrorRef}
                    aria-hidden="true"
                    className="absolute inset-0 m-0 overflow-hidden pointer-events-none select-none whitespace-pre bg-white px-3 py-0 text-[#333333]"
                    style={{
                        ...commonStyle,
                        margin: 0,
                        paddingTop: 0,
                        paddingBottom: 0,
                        whiteSpace: 'pre',
                        opacity: composing ? 0 : 1,
                    }}
                >
                    {lines.map((line, idx) => {
                        const lineMatches = matchesByLine.get(idx);
                        if (!lineMatches || lineMatches.length === 0) {
                            return <div key={idx} style={{ height: `${LINE_HEIGHT}px` }}>{line}</div>;
                        }

                        const parts = [];
                        let cursor = 0;
                        for (const match of lineMatches) {
                            if (match.start > cursor) parts.push(line.slice(cursor, match.start));
                            const isActive = match.index === activeMatchIndex;
                            parts.push(
                                <mark
                                    key={match.index}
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
                        return <div key={idx} style={{ height: `${LINE_HEIGHT}px` }}>{parts}</div>;
                    })}
                </pre>
                )}
                <textarea
                    ref={textareaRef}
                    value={value ?? ''}
                    onChange={(e) => onChange(e.target.value)}
                    onScroll={handleScroll}
                    onSelect={onSelectionChange}
                    onMouseUp={onSelectionChange}
                    onKeyUp={onSelectionChange}
                    onCompositionStart={() => setComposing(true)}
                    onCompositionEnd={() => setComposing(false)}
                    wrap="off"
                    spellCheck={false}
                    autoCapitalize="off"
                    autoCorrect="off"
                    className={`fv-scrollbar-cursor absolute inset-0 w-full h-full resize-none outline-none border-0 bg-transparent px-3 py-0 m-0 caret-[#333333]
                               ${composing || !hasHighlights ? 'text-[#333333]' : 'text-transparent'}
                               ${composing || !hasHighlights ? 'selection:bg-[#4a90d9]/30' : 'selection:bg-[#4a90d9]/30 selection:text-transparent'}
                               [&::-webkit-scrollbar]:w-3
                               [&::-webkit-scrollbar]:h-3
                               [&::-webkit-scrollbar-track]:bg-transparent
                               [&::-webkit-scrollbar-thumb]:bg-[#b8b8b8]
                               [&::-webkit-scrollbar-thumb]:rounded-none
                               [&::-webkit-scrollbar-thumb:hover]:bg-[#989898]
                               [&::-webkit-scrollbar-corner]:bg-transparent`}
                    style={{
                        ...commonStyle,
                        paddingTop: 0,
                        paddingBottom: 0,
                        margin: 0,
                        whiteSpace: 'pre',
                        overflow: 'auto',
                        background: 'transparent',
                        color: composing || !hasHighlights ? '#333333' : 'transparent',
                        WebkitTextFillColor: composing || !hasHighlights ? '#333333' : 'transparent',
                        caretColor: '#333333',
                        tabSize: 4,
                    }}
                />
            </div>
        </div>
    );
});

export default EditableTextWithLineNumbers;
