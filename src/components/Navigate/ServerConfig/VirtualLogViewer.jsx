// src/components/Navigate/ServerConfig/VirtualLogViewer.jsx
import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';

export default function VirtualLogViewer({ text }) {
    const lines = useMemo(() => String(text || '').split(/\r?\n/), [text]);
    const parentRef = useRef(null);
    const rowVirtualizer = useVirtualizer({
        count: lines.length,
        getScrollElement: () => parentRef.current,
        estimateSize: () => 18,
        overscan: 20,
    });
    const virtualItems = rowVirtualizer.getVirtualItems();
    return (
        <div ref={parentRef} className="h-full overflow-auto thin-scrollbar bg-[#fafafa] select-text cursor-text" style={{ userSelect: 'text' }}>
            <div
                className="relative min-w-full"
                style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
            >
                {virtualItems.map((virtualItem) => (
                    <div
                        key={virtualItem.key}
                        className="absolute left-0 top-0 whitespace-pre font-mono text-[11px] leading-[18px] text-[#444] px-2"
                        style={{
                            transform: `translateY(${virtualItem.start}px)`,
                            height: `${virtualItem.size}px`,
                        }}
                    >
                        {lines[virtualItem.index] || ' '}
                    </div>
                ))}
            </div>
        </div>
    );
}
