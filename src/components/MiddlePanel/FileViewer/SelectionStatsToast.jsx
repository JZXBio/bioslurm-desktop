// src/components/MiddlePanel/FileViewer/SelectionStatsToast.jsx
export default function SelectionStatsToast({ lines, chars, startLine, endLine, disabled }) {
    if (!lines || lines <= 0) return null;
    return (
        <div className="absolute bottom-6 right-6 z-[9999] px-3 py-1 bg-[#2d2d30]/95 border border-[#3d3d3d] text-gray-200 text-xs rounded shadow-2xl pointer-events-none flex items-center gap-2">
            <span className="text-[#4a90d9] font-bold">✓</span>
            <span>
                已选择 <strong className="text-white">{lines}</strong> 行
                <span className="text-gray-400 ml-1">({startLine}-{endLine})</span>
            </span>

            {!disabled && (
                <>
                    <span className="text-gray-500">|</span>
                    <span><strong className="text-white">{chars.toLocaleString()}</strong> 字符</span>
                </>
            )}

            {disabled && (
                <>
                    <span className="text-gray-500">|</span>
                    <span className="text-yellow-500 text-[11px]">⚠️ 选区跨出可视区，禁止复制</span>
                </>
            )}
        </div>
    );
}