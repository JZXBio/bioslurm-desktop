// src/components/Transfer/PanelTitleBar.jsx
import { memo } from 'react';
import { TransferIcon } from '../icons/Function';

function PanelTitleBar({
    isMaximized,
    queueOpen,
    panesCollapsed,
    activeTaskCount,
    onTitleBarMouseDown,
    onTitleBarDoubleClick,
    onToggleMaximize,
    onToggleQueue,
    onTogglePanesCollapsed,
    onClose,
    titleBarHeight = 40,
}) {
    const queueBtnBg = queueOpen ? '#4a90d9' : '#3d3d3d';
    const queueBtnText = queueOpen ? '#ffffff' : '#d0d0d0';

    // 三角按钮：queueOpen=false 时禁用
    const triEnabled = queueOpen;
    const triBright = !triEnabled
        ? 0.2
        : (panesCollapsed ? 1 : 0.35);

    return (
        <div
            className="flex items-center justify-between px-3 py-1.5
                        bg-[#252526] border-b border-[#3d3d3d] flex-shrink-0"
            style={{
                height: `${titleBarHeight}px`,
                cursor: 'default',
                userSelect: 'none',
            }}
            onMouseDown={onTitleBarMouseDown}
            onDoubleClick={onTitleBarDoubleClick}
            title={isMaximized ? '双击还原' : '双击最大化'}
        >
            <div className="flex items-center gap-2">
                <TransferIcon className="w-4 h-4" />
                <span className="text-sm font-semibold text-gray-300">文件传输</span>
                {isMaximized && (
                    <span className="text-[10px] text-gray-500">（最大化）</span>
                )}
            </div>

            <div className="flex items-center gap-1">
                {/* 🔥 组合按钮：左三角 = 队列最大化，右队列 = 显隐队列 */}
                <div
                    className="flex items-stretch overflow-hidden"
                    style={{
                        height: '24px',
                        borderRadius: '4px',
                    }}
                >
                    {/* 左：三角按钮 */}
                    <button
                        onClick={triEnabled ? onTogglePanesCollapsed : undefined}
                        disabled={!triEnabled}
                        onMouseDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className={`flex items-center justify-center transition-colors
                                    ${triEnabled ? 'hover:brightness-110' : 'cursor-not-allowed'}`}
                        style={{
                            width: '22px',
                            backgroundColor: queueBtnBg,
                            color: queueBtnText,
                            opacity: triEnabled ? 1 : 0.5,
                            borderTopLeftRadius: '4px',
                            borderBottomLeftRadius: '4px',
                        }}
                        title={
                            !triEnabled
                                ? '请先显示队列'
                                : (panesCollapsed ? '还原文件面板' : '最大化队列')
                        }
                    >
                        <svg
                            viewBox="0 0 10 10"
                            className="w-3 h-3"
                            fill="currentColor"
                            style={{ opacity: triBright }}
                        >
                            <polygon points="8,1 2,5 8,9" />
                        </svg>
                    </button>

                    {/* 右：队列按钮 */}
                    <button
                        onClick={onToggleQueue}
                        onMouseDown={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className="flex items-center gap-1 px-2 text-xs transition-colors
                                   hover:brightness-110"
                        style={{
                            backgroundColor: queueBtnBg,
                            color: queueBtnText,
                            borderLeft: '1px solid rgba(0,0,0,0.2)',
                            borderTopRightRadius: '4px',
                            borderBottomRightRadius: '4px',
                        }}
                        title={queueOpen ? '隐藏队列' : '显示队列'}
                    >
                        <span>队列</span>
                        {activeTaskCount > 0 && (
                            <span
                                className="px-1 rounded leading-none"
                                style={{
                                    fontSize: '10px',
                                    backgroundColor: queueOpen
                                        ? 'rgba(255,255,255,0.2)'
                                        : 'rgba(74,144,217,0.3)',
                                    color: queueOpen ? '#ffffff' : '#8ab4e8',
                                }}
                            >
                                {activeTaskCount}
                            </span>
                        )}
                    </button>
                </div>

                {/* 最大化/还原（面板） */}
                <button
                    onClick={onToggleMaximize}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className="w-6 h-6 flex items-center justify-center rounded
                               hover:bg-[#3d3d3d] text-gray-400 hover:text-white transition-colors"
                    title={isMaximized ? '还原' : '最大化'}
                >
                    {isMaximized ? (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                            <rect x="1" y="1" width="8" height="8" />
                            <rect x="0.5" y="0.5" width="6" height="6" />
                        </svg>
                    ) : (
                        <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none">
                            <rect x="0.5" y="0.5" width="9" height="9" />
                        </svg>
                    )}
                </button>

                {/* 关闭 */}
                <button
                    onClick={onClose}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className="w-6 h-6 flex items-center justify-center rounded
                               hover:bg-[#3d3d3d] text-gray-400 hover:text-white transition-colors"
                    title="隐藏"
                >
                    ✕
                </button>
            </div>
        </div>
    );
}

export default memo(PanelTitleBar);