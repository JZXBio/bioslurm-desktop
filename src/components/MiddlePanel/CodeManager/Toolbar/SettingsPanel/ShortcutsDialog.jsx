// src/components/MiddlePanel/CodeManager/Toolbar/SettingsPanel/ShortcutsDialog.jsx
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

// ============================================================
// 快捷键数据（Windows 专用）
// 顺序：编辑 → 多光标 → 查找 → 折叠 → 多选 → 光标 → 文件
// ============================================================
const SHORTCUT_GROUPS = [
    {
        title: '编辑',
        items: [
            { keys: ['Ctrl', 'Z'], desc: '撤销' },
            { keys: ['Ctrl', 'Y'], desc: '重做' },
            { keys: ['Ctrl', 'X'], desc: '剪切' },
            { keys: ['Ctrl', 'C'], desc: '复制' },
            { keys: ['Ctrl', 'V'], desc: '粘贴' },
            { keys: ['Ctrl', 'A'], desc: '全选' },
            { keys: ['Ctrl', 'Shift', 'K'], desc: '删除当前行' },
            { keys: ['Alt', '↑'], desc: '上移当前行' },
            { keys: ['Alt', '↓'], desc: '下移当前行' },
            { keys: ['Shift', 'Alt', '↑'], desc: '复制行到上方' },
            { keys: ['Shift', 'Alt', '↓'], desc: '复制行到下方' },
            { keys: ['Ctrl', '/'], desc: '注释 / 取消注释' },
            { keys: ['Tab'], desc: '缩进' },
            { keys: ['Shift', 'Tab'], desc: '反缩进' },
        ],
    },
    {
        title: '多光标',
        items: [
            { keys: ['Alt', '点击'], desc: '加一个光标' },
            { keys: ['Ctrl', 'Alt', '↑'], desc: '在上方加光标' },
            { keys: ['Ctrl', 'Alt', '↓'], desc: '在下方加光标' },
            { keys: ['Ctrl', 'D'], desc: '选中下一个相同的词' },
            { keys: ['Alt', '拖动'], desc: '列选择' },
        ],
    },
    {
        title: '查找',
        items: [
            { keys: ['Ctrl', 'F'], desc: '查找' },
            { keys: ['Ctrl', 'H'], desc: '替换' },
            { keys: ['Ctrl', 'G'], desc: '跳转到行' },
            { keys: ['Esc'], desc: '关闭查找 / 替换 / 跳转' },
        ],
    },
    {
        title: '折叠',
        items: [
            { keys: ['Ctrl', 'Shift', '['], desc: '折叠当前块' },
            { keys: ['Ctrl', 'Shift', ']'], desc: '展开当前块' },
            { keys: ['Ctrl', 'K', 'Ctrl', '0'], desc: '全部折叠' },
            { keys: ['Ctrl', 'K', 'Ctrl', 'J'], desc: '全部展开' },
        ],
    },
    {
        title: '多选',
        items: [
            { keys: ['Ctrl', 'F2'], desc: '更改所有匹配项' },
            { keys: ['Ctrl', 'D'], desc: '选中下一个匹配项' },
            { keys: ['Ctrl', 'Shift', 'L'], desc: '选中所有匹配项' },
        ],
    },
    {
        title: '光标',
        items: [
            { keys: ['Home'], desc: '行首' },
            { keys: ['End'], desc: '行尾' },
            { keys: ['Ctrl', 'Home'], desc: '文件首' },
            { keys: ['Ctrl', 'End'], desc: '文件尾' },
            { keys: ['Ctrl', '←'], desc: '按词左移' },
            { keys: ['Ctrl', '→'], desc: '按词右移' },
            { keys: ['Alt', '←'], desc: '后退' },
            { keys: ['Alt', '→'], desc: '前进' },
        ],
    },
    {
        title: '文件',
        items: [
            { keys: ['Ctrl', 'S'], desc: '保存' },
            { keys: ['Ctrl', 'Shift', 'S'], desc: '全部保存' },
            { keys: ['Ctrl', 'Q'], desc: '打开 / 关闭快捷键面板' },
        ],
    },
];

// ============================================================
// 🔥 修饰键浅色方案
// ============================================================
const MODIFIER_STYLE = {
    Ctrl:  { text: '#8ec5ff', border: '#5a7fa8' },
    Alt:   { text: '#ffd28e', border: '#a8895a' },
    Shift: { text: '#b8e6a8', border: '#7aa86a' },
};

function KeyCap({ children }) {
    const style = MODIFIER_STYLE[children];
    const colorStyle = style
        ? { color: style.text, borderColor: style.border, borderBottomColor: style.border }
        : undefined;

    return (
        <kbd
            className="inline-flex items-center justify-center min-w-[26px] h-[24px] px-1.5
                        bg-[#3d3d3d] border border-[#555555] border-b-[#666666]
                        rounded text-[12px] font-mono text-gray-100
                        shadow-[0_1px_0_rgba(0,0,0,0.4)]"
            style={colorStyle}
        >
            {children}
        </kbd>
    );
}

function KeyCombo({ keys }) {
    return (
        <span className="inline-flex items-center gap-1">
            {keys.map((k, i) => (
                <span key={i} className="inline-flex items-center gap-1">
                    {i > 0 && <span className="text-gray-500 text-[11px]">+</span>}
                    <KeyCap>{k}</KeyCap>
                </span>
            ))}
        </span>
    );
}

// ============================================================
// 快捷键弹窗
//   🔥 加 editorId 参数：Esc 关闭时判断归属，避免多处弹窗同时响应
// ============================================================
function ShortcutsDialog({ editorId, onClose }) {
    const dialogRef = useRef(null);

    // Esc 关闭：只有自己是 owner 时才响应
    useEffect(() => {
        const onKey = (e) => {
            if (e.key !== 'Escape') return;
            const owner = document.body.dataset.shortcutsOwner;
            if (owner && editorId && owner !== editorId) return;

            e.preventDefault();
            e.stopPropagation();
            onClose();
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [onClose, editorId]);

    return createPortal(
        <div
            data-portal="true"
            data-shortcuts-dialog="true"
            className="fixed inset-0 bg-black/20 flex items-center justify-center z-[10000000] select-none"
            onMouseDown={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
            onContextMenu={(e) => e.preventDefault()}
        >
            <div
                ref={dialogRef}
                className="bg-[#252526] rounded-lg shadow-2xl border border-[#3d3d3d]
                           w-[1100px] max-w-[94vw] max-h-[85vh] flex flex-col overflow-hidden"
                onMouseDown={(e) => e.stopPropagation()}
            >
                <div className="flex items-center justify-between px-5 py-3 border-b border-[#3d3d3d] flex-shrink-0 bg-[#2d2d30]">
                    <div className="flex items-center gap-3">
                        <span className="text-lg">⌨️</span>
                        <h3 className="text-base font-semibold text-gray-200">快捷键（Monaco）</h3>
                        <span className="text-[11px] text-gray-500">
                            按 <span className="text-[#8ec5ff] font-mono">Ctrl</span>
                            <span className="text-gray-500 mx-0.5">+</span>
                            <span className="text-[#d1d5db] font-mono">Q</span> 关闭
                        </span>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-7 h-7 flex items-center justify-center rounded
                                   hover:bg-[#3d3d3d] text-gray-400 hover:text-white transition-colors"
                        title="关闭 (Esc)"
                    >
                        ✕
                    </button>
                </div>

                <div className="shortcuts-dialog-scroll flex-1 overflow-y-auto p-6">
                    <style>{`
                        .shortcuts-dialog-scroll {
                            scrollbar-width: thin;
                            scrollbar-color: #4a4a4a transparent;
                        }
                        .shortcuts-dialog-scroll::-webkit-scrollbar {
                            width: 8px;
                            height: 8px;
                        }
                        .shortcuts-dialog-scroll::-webkit-scrollbar-track {
                            background: transparent;
                        }
                        .shortcuts-dialog-scroll::-webkit-scrollbar-thumb {
                            background: #4a4a4a;
                            border-radius: 4px;
                        }
                        .shortcuts-dialog-scroll::-webkit-scrollbar-thumb:hover {
                            background: #5a5a5a;
                        }
                        .shortcuts-dialog-scroll::-webkit-scrollbar-corner {
                            background: transparent;
                        }
                    `}</style>

                    <div className="columns-3 gap-8">
                        {SHORTCUT_GROUPS.map((group) => (
                            <div
                                key={group.title}
                                className="break-inside-avoid mb-6"
                            >
                                <div className="flex items-center gap-2 mb-2">
                                    <span className="w-1 h-3.5 bg-[#4a90d9] rounded-full" />
                                    <h4 className="text-sm font-semibold text-[#6ab0ff]">
                                        {group.title}
                                    </h4>
                                </div>
                                <div className="space-y-1">
                                    {group.items.map((item, i) => (
                                        <div
                                            key={i}
                                            className="flex items-center justify-between gap-3
                                                       px-2 py-1 rounded
                                                       hover:bg-[#2d2d30] transition-colors"
                                        >
                                            <span className="text-[13px] text-gray-300 truncate">
                                                {item.desc}
                                            </span>
                                            <KeyCombo keys={item.keys} />
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            </div>
        </div>,
        document.body
    );
}

export default ShortcutsDialog;