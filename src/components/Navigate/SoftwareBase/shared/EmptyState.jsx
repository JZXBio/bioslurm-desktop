// src/components/Navigate/softwareBase/shared/EmptyState.jsx
export default function EmptyState() {
    return (
        <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none">
            <div className="text-5xl mb-3">📜</div>
            <div className="text-base">没有找到内容</div>
        </div>
    );
}