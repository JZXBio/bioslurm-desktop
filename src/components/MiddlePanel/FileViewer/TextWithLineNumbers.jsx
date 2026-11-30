// src/components/MiddlePanel/FileViewer/TextWithLineNumbers.jsx
import { memo, useMemo, useRef, useLayoutEffect } from 'react';

const TextWithLineNumbers = memo(function TextWithLineNumbers({
    text,
    startLineNo = 1,
    autoScrollToBottom = false,
}) {
    const containerRef = useRef(null);

    const lines = useMemo(() => {
        if (text === '' || text === null || text === undefined) return [''];
        return String(text).split('\n');
    }, [text]);

    useLayoutEffect(() => {
        const el = containerRef.current;
        if (!el) return;
        if (autoScrollToBottom) {
            el.scrollTop = el.scrollHeight;
        } else {
            el.scrollTop = 0;
        }
    }, [text, autoScrollToBottom]);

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
                    {lines.map((line, idx) => (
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
                                {line}
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
});

export default TextWithLineNumbers;