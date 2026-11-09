// src/components/Navigate/softwareBase/shared/EmptyState.jsx
import { EmptyStateIcon } from '../../../icons/Navigate';

export default function EmptyState() {
    return (
        <div className="flex flex-col items-center justify-center h-full text-gray-400 select-none">
            <EmptyStateIcon className="w-16 h-16 mb-3" />
            <div className="text-base">没有找到内容</div>
        </div>
    );
}