// src/components/Transfer/PanelTitleBar.jsx
import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { TransferIcon } from '../icons/Function';
import { FileTransferHistoryIcon } from '../icons/Navigate';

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
    onOpenHistory,
    historyOpen = false,
    onClose,
    titleBarHeight = 40,
}) {
    const { t } = useTranslation();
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
            title={isMaximized ? t('transferChrome.doubleRestore') : t('transferChrome.doubleMaximize')}
        >
            <div className="flex items-center gap-2">
                <TransferIcon className="w-4 h-4" />
                <span className="text-sm font-semibold text-gray-300">{t('transferChrome.title')}</span>
            </div>

            <div className="flex items-center gap-1">
                {/* 传输历史：放在同行右侧、队列按钮左侧 */}
                <button
                    type="button"
                    onClick={onOpenHistory}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    className={`h-6 px-1.5 flex items-center gap-1 rounded text-[10px] leading-none transition-colors ${
                        historyOpen
                            ? 'bg-white/15 text-white'
                            : 'text-[#b8b8b8] hover:text-white hover:bg-white/10'
                    }`}
                    title={historyOpen ? t('transferChrome.closeHistory') : t('transferChrome.history')}
                >
                    <FileTransferHistoryIcon className="w-3 h-3" />
                    <span>{t('transferChrome.history')}</span>
                </button>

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
                                ? t('transferChrome.showQueueFirst')
                                : (panesCollapsed ? t('transferChrome.restorePanes') : t('transferChrome.maximizeQueue'))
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
                        title={queueOpen ? t('transferChrome.hideQueue') : t('transferChrome.showQueue')}
                    >
                        <svg viewBox="0 0 1024 1024" className="w-3 h-3 flex-shrink-0" aria-hidden="true">
                            <path d="M64 430.72h896v160H64v-160z m0 224.64v160.768h661.12c129.216 0 234.88-28.608 234.88-157.76v-3.008H64z m0-447.552h896V366.08H64V207.808z" fill="currentColor" />
                            <path d="M64 655.36v160.768h661.12c129.216 0 234.88-28.608 234.88-157.76v-3.008H64z" fill="currentColor" opacity="0.7" />
                            <path d="M64 430.72h896v160H64v-160z m0-222.912h896V366.08H64V207.808z" fill="currentColor" opacity="0.85" />
                        </svg>
                        <span>{t('transferChrome.queue')}</span>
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
                    title={isMaximized ? t('transferChrome.restore') : t('transferChrome.maximize')}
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
                    title={t('transferChrome.hide')}
                >
                    ✕
                </button>
            </div>
        </div>
    );
}

export default memo(PanelTitleBar);