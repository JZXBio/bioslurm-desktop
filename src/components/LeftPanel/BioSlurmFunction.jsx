// src/components/LeftPanel/BioSlurmFunction.jsx
import { useState } from 'react';

function BioSlurmFunction() {
    const [isCollapsed, setIsCollapsed] = useState(false);

    if (isCollapsed) {
        return (
            <div className="bg-[#1a1a1a] border-r border-[#2d2d2d] flex flex-col items-center py-2 flex-shrink-0 w-8">
                <button
                    onClick={() => setIsCollapsed(false)}
                    className="w-6 h-6 flex items-center justify-center text-gray-500 hover:text-gray-300 hover:bg-[#2d2d2d] rounded transition-colors"
                    title="展开"
                >
                    ▶
                </button>
            </div>
        );
    }

    return (
        <div className="w-12 bg-[#1a1a1a] border-r border-[#2d2d2d] flex flex-col items-center py-3 gap-4 flex-shrink-0">
            <button
                onClick={() => setIsCollapsed(true)}
                className="w-8 h-8 flex items-center justify-center text-gray-500 hover:text-gray-300 hover:bg-[#2d2d2d] rounded transition-colors"
                title="折叠"
            >
                ◀
            </button>
            <button
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                title="功能1"
            >
                📊
            </button>
            <button
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                title="功能2"
            >
                📦
            </button>
            <button
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                title="功能3"
            >
                ⚡
            </button>
            <button
                className="w-8 h-8 flex items-center justify-center rounded hover:bg-[#2d2d2d] text-gray-400 hover:text-white transition-colors"
                title="功能4"
            >
                🔧
            </button>
        </div>
    );
}

export default BioSlurmFunction;