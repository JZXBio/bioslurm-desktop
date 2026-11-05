// src/components/Navigate/softwareBase/shared/tooltip.js
// 全局唯一的 tooltip DOM（不经过 React，避免每个文本项都挂一个 portal）
let hostEl = null;
let listening = false;

function ensureHost() {
    if (hostEl && document.body.contains(hostEl)) return hostEl;
    hostEl = document.createElement('div');
    Object.assign(hostEl.style, {
        position: 'fixed',
        left: '0px',
        top: '0px',
        zIndex: '2000000',
        pointerEvents: 'none',
        display: 'none',
        maxWidth: '340px',
        padding: '3px 8px',
        borderRadius: '4px',
        border: '1px solid #d0d0d0',
        background: '#ffffff',
        color: '#333333',
        fontSize: '11px',
        lineHeight: '16px',
        boxShadow: '0 2px 8px rgba(0,0,0,0.12)',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-all',
        overflow: 'hidden',
        maxHeight: '40vh',
    });
    document.body.appendChild(hostEl);

    if (!listening) {
        listening = true;
        // 点按 / 滚动时收起，避免提示停留在旧位置
        document.addEventListener('mousedown', hideTooltip, true);
        window.addEventListener('scroll', hideTooltip, true);
        window.addEventListener('resize', hideTooltip);
    }
    return hostEl;
}

export function showTooltip(text, rect, opts = {}) {
    if (!rect) return;
    const el = ensureHost();
    el.textContent = String(text ?? '');
    el.style.display = '';
    el.style.maxWidth = `${Math.min(opts.maxWidth || 340, window.innerWidth - 24)}px`;
    el.style.left = '0px';
    el.style.top = '0px';

    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let x = rect.left;
    if (x + w + 12 > window.innerWidth) x = Math.max(8, window.innerWidth - w - 12);
    let y = rect.bottom + 4;
    if (y + h + 8 > window.innerHeight) y = Math.max(8, rect.top - h - 4);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
}

export function hideTooltip() {
    if (!hostEl) return;
    hostEl.style.display = 'none';
}
