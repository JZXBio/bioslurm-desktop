// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/ColorSwatch.jsx
import { useRef, memo } from 'react';
import i18n from '../../../../../../../i18n';

const DOUBLE_CLICK_MS = 260;

const ColorSwatch = memo(function ColorSwatch({
    colorCss,
    onRandomColor,
    onOpenPicker,
}) {
    const lastDownRef = useRef(0);

    const handlePointerDown = (e) => {
        e.stopPropagation();
        const now = Date.now();
        const dt = now - lastDownRef.current;
        lastDownRef.current = now;

        if (dt < DOUBLE_CLICK_MS) {
            onOpenPicker?.(e.currentTarget.getBoundingClientRect());
            return;
        }
        onRandomColor?.();
    };

    return (
        <button
            type="button"
            data-color-swatch="true"
            onPointerDown={handlePointerDown}
            title={i18n.t('paramVarList.randomColor')}
            style={{
                flexShrink: 0,
                width: 16,
                height: 16,
                padding: 0,
                background: colorCss,
                border: '1px solid #666',
                borderRadius: 0,
                cursor: 'pointer',
                boxSizing: 'border-box',
            }}
        />
    );
}, (prev, next) =>
    prev.colorCss === next.colorCss &&
    prev.onRandomColor === next.onRandomColor &&
    prev.onOpenPicker === next.onOpenPicker
);

export default ColorSwatch;