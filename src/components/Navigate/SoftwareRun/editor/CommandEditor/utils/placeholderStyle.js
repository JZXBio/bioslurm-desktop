// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/utils/placeholderStyle.js
import { normalizeColor, colorToCss } from './naming';

/**
 * 生成占位符色块的通用内联样式对象
 * 不控制宽度 —— 宽度由调用方按场景决定
 *
 * @param {object|string} color
 *   - { h, s, l } 对象
 *   - 或已经是 'hsl(...)' / '#xxxxxx' 的字符串
 * @param {object} opts
 *   - fontSize   number px，默认 10
 *   - height     number px 或 'auto'，默认 16
 *   - padding    string，默认 '0 4px'
 *   - border     string，默认 '1px solid #333'
 */
export function buildPhStyle(color, opts = {}) {
    const {
        fontSize = 10,
        height = 16,
        padding = '0 4px',
        border = '1px solid #333',
    } = opts;

    let bg;
    if (typeof color === 'string') {
        bg = color;
    } else {
        bg = colorToCss(normalizeColor(color));
    }

    return {
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: bg,
        color: '#ffffff',
        borderRadius: 0,
        padding,
        height: height === 'auto' ? 'auto' : `${height}px`,
        lineHeight: height === 'auto' ? 'inherit' : `${height - 2}px`,
        fontSize: `${fontSize}px`,
        fontWeight: 700,
        fontFamily: 'Consolas, "Courier New", monospace',
        whiteSpace: 'nowrap',
        border,
        boxSizing: 'border-box',
        margin: '0 1px',
        verticalAlign: 'middle',
        userSelect: 'none',
    };
}

/**
 * 把样式对象序列化成 style="..." 字符串（给 innerHTML 拼接用）
 */
export function phStyleToString(styleObj) {
    return Object.entries(styleObj)
        .map(([k, v]) => `${k.replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())}:${v}`)
        .join(';');
}