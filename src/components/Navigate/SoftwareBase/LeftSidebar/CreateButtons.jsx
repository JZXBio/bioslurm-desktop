// src/components/Navigate/softwareBase/components/LeftSidebar/CreateButtons.jsx
export default function CreateButtons({ onCreateCommand, onCreateFlow }) {
    return (
        <div className="p-2 pb-1 flex gap-1 bg-[#f0f0f0] flex-shrink-0">
            <button
                onClick={onCreateCommand}
                className="flex-1 py-1.5 bg-[#4a90d9] hover:bg-[#3a7bc8] text-white rounded text-[12px] transition-colors whitespace-nowrap shadow-sm"
                title="新建单元命令"
            >
                ＋ 单元命令
            </button>
            <button
                onClick={onCreateFlow}
                className="flex-1 py-1.5 bg-[#7B61FF] hover:bg-[#6a52e8] text-white rounded text-[12px] transition-colors whitespace-nowrap shadow-sm"
                title="新建组合流程"
            >
                ＋ 组合流程
            </button>
        </div>
    );
}