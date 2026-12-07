// src/components/MiddlePanel/CodeManager/Toolbar/SettingsPanel/ShortcutsDialog.jsx
import { useEffect, useRef } from 'react';
import i18n from '../../../../../i18n';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';

// ============================================================
// 快捷键数据（Windows 专用）
// 顺序：编辑 → 多光标 → 查找 → 折叠 → 多选 → 光标 → 文件
// ============================================================
const SHORTCUT_GROUPS = [
    {
        titleKey: 'codeShortcuts.groupEdit',
        items: [
            { keys: ['Ctrl', 'Z'], descKey: 'undo' },
            { keys: ['Ctrl', 'Y'], descKey: 'redo' },
            { keys: ['Ctrl', 'X'], descKey: 'cut' },
            { keys: ['Ctrl', 'C'], descKey: 'copy' },
            { keys: ['Ctrl', 'V'], descKey: 'paste' },
            { keys: ['Ctrl', 'A'], descKey: 'selectAll' },
            { keys: ['Ctrl', 'Shift', 'K'], descKey: 'deleteLine' },
            { keys: ['Alt', '↑'], descKey: 'moveLineUp' },
            { keys: ['Alt', '↓'], descKey: 'moveLineDown' },
            { keys: ['Shift', 'Alt', '↑'], descKey: 'copyLineUp' },
            { keys: ['Shift', 'Alt', '↓'], descKey: 'copyLineDown' },
            { keys: ['Ctrl', '/'], descKey: 'commentToggle' },
            { keys: ['Tab'], descKey: 'indent' },
            { keys: ['Shift', 'Tab'], descKey: 'outdent' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupMultiCursor',
        items: [
            { keys: ['Alt', i18n.t('codeManagerMisc.clickKey')], descKey: 'addCursor' },
            { keys: ['Ctrl', 'Alt', '↑'], descKey: 'cursorAbove' },
            { keys: ['Ctrl', 'Alt', '↓'], descKey: 'cursorBelow' },
            { keys: ['Ctrl', 'D'], descKey: 'nextSameWord' },
            { keys: ['Alt', i18n.t('codeManagerMisc.dragKey')], descKey: 'columnSelect' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupFind',
        items: [
            { keys: ['Ctrl', 'F'], descKey: 'codeToolbar.search' },
            { keys: ['Ctrl', 'H'], descKey: 'codeToolbar.replace' },
            { keys: ['Ctrl', 'G'], descKey: 'codeToolbar.goto' },
            { keys: ['Esc'], descKey: 'closeFind' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupFold',
        items: [
            { keys: ['Ctrl', 'Shift', '['], descKey: 'foldCurrent' },
            { keys: ['Ctrl', 'Shift', ']'], descKey: 'unfoldCurrent' },
            { keys: ['Ctrl', 'K', 'Ctrl', '0'], descKey: 'foldAll' },
            { keys: ['Ctrl', 'K', 'Ctrl', 'J'], descKey: 'unfoldAll' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupMultiSelect',
        items: [
            { keys: ['Ctrl', 'F2'], descKey: 'changeAllMatches' },
            { keys: ['Ctrl', 'D'], descKey: 'nextMatch' },
            { keys: ['Ctrl', 'Shift', 'L'], descKey: 'allMatches' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupCursor',
        items: [
            { keys: ['Home'], descKey: 'lineStart' },
            { keys: ['End'], descKey: 'lineEnd' },
            { keys: ['Ctrl', 'Home'], descKey: 'fileStart' },
            { keys: ['Ctrl', 'End'], descKey: 'fileEnd' },
            { keys: ['Ctrl', '←'], descKey: 'wordLeft' },
            { keys: ['Ctrl', '→'], descKey: 'wordRight' },
            { keys: ['Alt', '←'], descKey: 'back' },
            { keys: ['Alt', '→'], descKey: 'forward' },
        ],
    },
    {
        titleKey: 'codeShortcuts.groupFile',
        items: [
            { keys: ['Ctrl', 'S'], descKey: 'codeToolbar.save' },
            { keys: ['Ctrl', 'Shift', 'S'], descKey: 'codeToolbar.saveAll' },
            { keys: ['Ctrl', 'Q'], descKey: 'toggleShortcuts' },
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
    const { t } = useTranslation();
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
    const { t } = useTranslation();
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
                        <h3 className="text-base font-semibold text-gray-200">{t('codeShortcuts.titleMonaco')}</h3>
                        <span className="text-[11px] text-gray-500">
                            {t('codeShortcuts.hintCtrl')} <span className="text-[#8ec5ff] font-mono">Ctrl</span>
                            <span className="text-gray-500 mx-0.5">+</span>
                            <span className="text-[#d1d5db] font-mono">Q</span> {t('codeShortcuts.hintQ')}
                        </span>
                    </div>
                    <button
                        onClick={onClose}
                        className="w-7 h-7 flex items-center justify-center rounded
                                   hover:bg-[#3d3d3d] text-gray-400 hover:text-white transition-colors"
                        title={t('codeShortcuts.closeEsc')}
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
                                key={t(group.titleKey)}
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
                                                {t(item.descKey)}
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