import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';

export default function SortableBranchCard({ id, className = '', children }) {
    const {
        attributes,
        listeners,
        setNodeRef,
        transform,
        transition,
        isDragging,
    } = useSortable({ id });

    const style = {
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.45 : 1,
        zIndex: isDragging ? 20 : undefined,
        position: 'relative',
    };

    const handlePointerDown = (event) => {
        const target = event.target;
        if (target?.closest?.('button,select,input,textarea,a,[data-no-drag]')) return;
        listeners?.onPointerDown?.(event);
    };

    return (
        <div
            ref={setNodeRef}
            style={style}
            className={`${className} ${isDragging ? 'shadow-2xl' : ''}`}
            {...attributes}
            {...listeners}
            onPointerDown={handlePointerDown}
        >
            {children}
        </div>
    );
}
