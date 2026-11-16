// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/components/ParamVarList/PlaceholderInsertMenu.jsx
import { useEffect, useRef, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { normalizeColor, colorToCss } from '../../utils';

const INSERT_MENU_W = 240;
const INSERT_ITEM_H = 26;
const INSERT_MAX_ITEMS = 10;

function displayFor(p) {
    if (!p) return '';
    const mode = String(p.mode || 'free');
    const choices = Array.isArray(p.choices) ? p.choices.map((v) => String(v ?? '')) : [];
    const label = (v) => (v === '__EMPTY__' ? '<空值>' : v === '__UNSELECTED__' ? '<未选择>' : v);
    if (mode === 'free') return p.display || '';
    if (mode === 'auto_match') return choices.length ? `[ ${choices.map(label).join(' / ')} ]` : '[ <未选择> ]';
    const all = choices.length ? choices.map(label).join(' / ') : '<未选择>';
    return `{ ${all} }`;
}

function PlaceholderInsertMenu({ placeholders, anchorRect, onPick, onClose }) {
    const rootRef = useRef(null);

    useEffect(() => {
        const onDown = (e) => {
            if (rootRef.current && rootRef.current.contains(e.target)) return;
            onClose?.();
        };
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose?.();
            }
        };
        const raf = requestAnimationFrame(() => {
            document.addEventListener('mousedown', onDown, true);
            document.addEventListener('keydown', onKey, true);
        });
        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('mousedown', onDown, true);
            document.removeEventListener('keydown', onKey, true);
        };
    }, [onClose]);

    const list = Array.isArray(placeholders) ? placeholders : [];
    const isEmpty = list.length === 0;

    // 🔥 修复：如果是空状态，直接给一个固定的合适高度（比如 80px），不要动态算
    const menuH = useMemo(() => {
        if (isEmpty) return 80;
        return Math.max(
            INSERT_ITEM_H + 8,
            Math.min(list.length, INSERT_MAX_ITEMS) * INSERT_ITEM_H + 8
        );
    }, [isEmpty, list.length]);

    const { left, top } = useMemo(() => {
        let x = anchorRect.left;
        let y = anchorRect.bottom + 4;
        if (typeof window !== 'undefined') {
            if (x + INSERT_MENU_W > window.innerWidth - 8) {
                x = Math.max(8, window.innerWidth - INSERT_MENU_W - 8);
            }
            if (y + menuH > window.innerHeight - 8) {
                y = Math.max(8, anchorRect.top - menuH - 4);
            }
        }
        return { left: x, top: y };
    }, [anchorRect, menuH]);

    return createPortal(
        <div
            ref={rootRef}
            data-portal="true"
            className="fixed z-[200000] bg-[#2d2d30] border border-[#3d3d3d]
                       rounded shadow-2xl py-0 select-none flex flex-col"
            style={{
                left,
                top,
                width: INSERT_MENU_W,
                maxHeight: menuH,
                // 🔥 空状态下不需要滚动条
                overflowY: isEmpty ? 'hidden' : 'auto',
                scrollbarWidth: 'thin',
                scrollbarColor: '#4a4a4a transparent',
            }}
            onMouseDown={(e) => e.preventDefault()}
            onContextMenu={(e) => e.preventDefault()}
        >
            {isEmpty ? (
                <div className="px-3 py-3 text-[11px] text-gray-300 leading-relaxed flex-1 flex flex-col justify-center">
                    <div className="mb-1 text-[#4a90d9] font-medium">还没有任何占位符</div>
                    <div className="text-gray-500 text-[10px]">
                        请先在左侧 <span className="text-[#4a90d9] font-semibold">「全局占位字符」</span> 里添加一个占位符，再回来插入。
                    </div>
                </div>
            ) : (
                list.map((p) => {
                    const c = normalizeColor(p.color);
                    const cCss = colorToCss(c);
                    const name = p.name || '?';
                    return (
                        <button
                            key={p.id}
                            type="button"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => {
                                onPick?.(p.name);
                                onClose?.();
                            }}
                            className="w-full text-left px-2 py-1 text-[11px]
                                       flex items-center gap-1.5
                                       text-gray-300 hover:bg-[#4a90d9] hover:text-white
                                       transition-colors flex-shrink-0"
                            style={{ height: INSERT_ITEM_H }}
                            title={name}
                        >
                            <span
                                className="px-1 py-0.5 rounded text-[10px] font-mono font-semibold text-white shrink-0"
                                style={{ background: cCss }}
                            >
                                {name}
                            </span>
                            <span
                                className="px-1.5 py-0.5 rounded text-[10px] font-semibold text-white truncate max-w-[130px]"
                                style={{ background: cCss }}
                            >
                                {displayFor(p) || '（空）'}
                            </span>
                        </button>
                    );
                })
            )}
        </div>,
        document.body
    );
}

export default PlaceholderInsertMenu;