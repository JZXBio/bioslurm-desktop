// src/components/Navigate/softwareBase/shared/EllipsisText.jsx
import { useRef } from 'react';
import { isDragging } from './dragState';
import { showTooltip, hideTooltip } from './tooltip';

/**
 * 单行截断文本：只有真正被截断（显示不全）时，hover 才浮出完整内容。
 * 使用全局唯一的 tooltip 节点，组件本身没有 state/portal。
 */
export default function EllipsisText({ text, className = '', as: Tag = 'span', ...rest }) {
    const ref = useRef(null);
    const value = text == null ? '' : String(text);

    const handleEnter = () => {
        if (isDragging()) return;
        const el = ref.current;
        if (!el) return;
        if (el.scrollWidth <= el.clientWidth + 1) return;   // 没截断，不弹
        showTooltip(value, el.getBoundingClientRect());
    };

    return (
        <Tag
            ref={ref}
            className={`truncate ${className}`}
            onMouseEnter={handleEnter}
            onMouseLeave={hideTooltip}
            {...rest}
        >
            {value}
        </Tag>
    );
}
