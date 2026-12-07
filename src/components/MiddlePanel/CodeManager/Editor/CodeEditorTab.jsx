// src/components/MiddlePanel/CodeManager/Editor/CodeEditorTab.jsx
import { memo, useState, useEffect, useRef } from 'react';
import i18n from '../../../../i18n';
import { createPortal } from 'react-dom';
import useCodeEditorStore from '../../../../store/codeManager/codeEditorStore';
import { TerminalIcon, TreeIcon, FileManagerIcon } from '../../../icons/System';

// ============================================================
// Tab 右键菜单
// ============================================================
function TabContextMenu({ x, y, tab, onClose, onAction }) {
    const ref = useRef(null);

    useEffect(() => {
        const onDown = (e) => {
            if (ref.current && !ref.current.contains(e.target)) {
                onClose();
            }
        };
        const onKey = (e) => {
            if (e.key === 'Escape') onClose();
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

    const items = [
        {
            key: 'revealInFileTree',
            label: i18n.t('codeManagerMisc.revealInFileTree'),
            Icon: TreeIcon,
        },
        {
            key: 'revealInFileManager',
            label: i18n.t('codeManagerMisc.revealInFileManager'),
            Icon: FileManagerIcon,
        },
        {
            key: 'openInTerminal',
            label: i18n.t('codeManagerMisc.openInTerminal'),
            Icon: TerminalIcon,
        },
    ];

    const menuWidth = 220;
    const menuHeight = items.length * 30 + 8;
    let left = x;
    let top = y;
    if (left + menuWidth > window.innerWidth - 8) {
        left = window.innerWidth - menuWidth - 8;
    }
    if (top + menuHeight > window.innerHeight - 8) {
        top = window.innerHeight - menuHeight - 8;
    }

    return createPortal(
        <div
            ref={ref}
            data-portal="true"
            className="fixed bg-[#f5f5f5] border border-[#d0d0d0] rounded shadow-2xl py-0 select-none"
            style={{
                left,
                top,
                minWidth: `${menuWidth}px`,
                zIndex: 999999,
                boxShadow: '0 10px 40px rgba(0,0,0,0.3)',
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
        >
            {items.map((it) => (
                <button
                    key={it.key}
                    onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        onAction(it.key, tab);
                        onClose();
                    }}
                    className="w-full text-left px-3 py-1.5 text-xs transition-colors
                               flex items-center gap-2
                               text-[#333333] hover:bg-[#4a90d9] hover:text-white"
                >
                    <span className="w-4 h-4 flex items-center justify-center flex-shrink-0">
                        <it.Icon className="w-3.5 h-3.5" />
                    </span>
                    <span className="flex-1 min-w-0 truncate">{it.label}</span>
                </button>
            ))}
        </div>,
        document.body
    );
}

// ============================================================
// 右键处理
// ============================================================
function handleTabAction(action, tab) {
    if (!tab || !tab.path) return;

    try {
        useCodeEditorStore.getState().setActiveTab(tab.id);
    } catch (e) {
        console.warn('⚠️ [CodeEditorTab] 激活 Tab 失败:', e);
    }

    const filePath = tab.path;
    const idx = filePath.lastIndexOf('/');
    const dirPath = idx > 0 ? filePath.substring(0, idx) : '/';
    const fileName = tab.name || filePath.split('/').pop();

    if (action === 'revealInFileTree') {
        window.dispatchEvent(new CustomEvent('bioslurm-codemgr-goto', {
            detail: { filePath, dirPath },
        }));
    } else if (action === 'revealInFileManager') {
        window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
            detail: { cwd: dirPath },
        }));
    } else if (action === 'openInTerminal') {
        window.dispatchEvent(new CustomEvent('bioslurm-open-terminal', {
            detail: { cwd: dirPath },
        }));
    }
}

function CodeEditorTab() {
    const tabs = useCodeEditorStore((s) => s.tabs);
    const activeTabId = useCodeEditorStore((s) => s.activeTabId);
    const setActiveTab = useCodeEditorStore((s) => s.setActiveTab);
    const closeTab = useCodeEditorStore((s) => s.closeTab);

    const [tabMenu, setTabMenu] = useState(null);

    if (tabs.length === 0) return null;

    return (
        <div className="flex-shrink-0 select-none">
            <style>{`
                .code-tab-scroll {
                    scrollbar-width: thin;
                    scrollbar-color: var(--cm-scrollbar-thumb) transparent;
                }
                .code-tab-scroll::-webkit-scrollbar {
                    height: 4px;
                }
                .code-tab-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .code-tab-scroll::-webkit-scrollbar-thumb {
                    background: var(--cm-scrollbar-thumb);
                    border-radius: 2px;
                }
                .code-tab-scroll::-webkit-scrollbar-thumb:hover {
                    background: var(--cm-scrollbar-thumb-hover);
                }
                .code-tab-scroll::-webkit-scrollbar-corner {
                    background: transparent;
                }
            `}</style>

            <div
                className="code-tab-scroll flex items-stretch h-9 bg-[var(--cm-tabbar-bg)] border-b border-[var(--cm-border)]
                           overflow-x-auto overflow-y-hidden transition-colors"
            >
                {tabs.map((tab) => {
                    const isActive = tab.id === activeTabId;
                    return (
                        <div
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setTabMenu({ x: e.clientX, y: e.clientY, tab });
                            }}
                            className={`flex items-center gap-2 px-3 h-full cursor-pointer border-r border-[var(--cm-border)] transition-colors flex-shrink-0 ${
                                isActive
                                    ? 'bg-[var(--cm-tab-bg-active)] text-[var(--cm-tab-text-active)]'
                                    : 'bg-[var(--cm-tab-bg)] text-[var(--cm-tab-text)] hover:bg-[var(--cm-tab-hover-bg)]'
                            }`}
                            title={tab.path}
                        >
                            <span className="text-xs truncate max-w-[160px]">{tab.name}</span>
                            {tab.dirty && (
                                <span className="w-2 h-2 rounded-full bg-[var(--cm-accent)] flex-shrink-0" />
                            )}
                            <button
                                onClick={(e) => { e.stopPropagation(); closeTab(tab.id); }}
                                className="w-4 h-4 flex items-center justify-center rounded
                                           text-[var(--cm-tab-text)]
                                           hover:bg-[var(--cm-toolbar-btn-hover-bg)]
                                           hover:text-[var(--cm-toolbar-btn-hover-text)]
                                           transition-colors flex-shrink-0"
                            >
                                ✕
                            </button>
                        </div>
                    );
                })}
            </div>

            {tabMenu && (
                <TabContextMenu
                    x={tabMenu.x}
                    y={tabMenu.y}
                    tab={tabMenu.tab}
                    onClose={() => setTabMenu(null)}
                    onAction={handleTabAction}
                />
            )}
        </div>
    );
}

export default memo(CodeEditorTab);