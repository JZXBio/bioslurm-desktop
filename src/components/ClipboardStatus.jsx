// src/components/ClipboardStatus.jsx
import { useState, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import useClipboardStore from '../store/clipboardStore';

function ClipboardStatus() {
    const { t } = useTranslation();
    const [showDropdown, setShowDropdown] = useState(false);
    const dropdownRef = useRef(null);
    const buttonRef = useRef(null);
    const clipboard = useClipboardStore();
    
    const hasContent = clipboard.hasContent();
    const files = clipboard.files || [];
    const action = clipboard.action;
    const sourcePath = clipboard.sourcePath || '';
    const count = files.length;

    // 🔥 格式化数量：超过99显示99+
    const formatCount = (num) => {
        if (num > 99) return '99+';
        return num;
    };

    // ============================================================
    // 🔥 点击外部关闭
    //   - 用捕获阶段监听 pointerdown
    //   - 排除 buttonRef 和 dropdownRef
    //   - 用 rAF 延迟一帧注册，避免"点击打开时同一次事件触发关闭"
    // ============================================================
    useEffect(() => {
        if (!showDropdown) return;

        const handlePointerDown = (e) => {
            const target = e.target;
            if (!target) return;

            // 点在按钮上 → 不关闭
            if (buttonRef.current && buttonRef.current.contains(target)) {
                return;
            }
            // 点在下拉里 → 不关闭
            if (dropdownRef.current && dropdownRef.current.contains(target)) {
                return;
            }
            setShowDropdown(false);
        };

        // 🔥 延迟一帧注册，避免打开面板的同一次点击立即触发关闭
        const raf = requestAnimationFrame(() => {
            document.addEventListener('pointerdown', handlePointerDown, true);
        });

        return () => {
            cancelAnimationFrame(raf);
            document.removeEventListener('pointerdown', handlePointerDown, true);
        };
    }, [showDropdown]);

    // 清空剪贴板
    const handleClear = () => {
        clipboard.clear();
        setShowDropdown(false);
    };

    // 面板打开时也支持 Ctrl/Cmd+D 取消当前复制/剪切状态。
    useEffect(() => {
        if (!showDropdown) return undefined;
        const handleKeyDown = (e) => {
            if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
            if (String(e.key || '').toLowerCase() !== 'd') return;
            if (!hasContent) return;
            e.preventDefault();
            handleClear();
        };
        window.addEventListener('keydown', handleKeyDown, true);
        return () => window.removeEventListener('keydown', handleKeyDown, true);
    }, [showDropdown, hasContent]);

    // 根据剪贴板内容决定图标颜色和样式
    const getIconStyle = () => {
        if (!hasContent) {
            return {
                color: 'text-gray-400',
                hoverColor: 'hover:text-white',
                icon: (
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                    </svg>
                )
            };
        }
        
        if (action === 'cut') {
            return {
                color: 'text-yellow-400',
                hoverColor: 'hover:text-yellow-300',
                icon: (
                    <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <circle cx="6" cy="6" r="3" />
                        <circle cx="6" cy="18" r="3" />
                        <line x1="8.5" y1="8.5" x2="15.5" y2="15.5" />
                        <line x1="8.5" y1="15.5" x2="15.5" y2="8.5" />
                    </svg>
                )
            };
        }
        
        // copy
        return {
            color: 'text-blue-400',
            hoverColor: 'hover:text-blue-300',
            icon: (
                <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
            )
        };
    };

    const iconStyle = getIconStyle();

    return (
        <div className="relative inline-block">
            {/* 按钮 */}
            <button
                ref={buttonRef}
                onClick={() => setShowDropdown((v) => !v)}
                title={hasContent ? (action === 'cut' ? t('clipboardStatus.cutCount', { count }) : t('clipboardStatus.copyCount', { count })) : t('clipboardStatus.title')}
                className={`relative w-7 h-7 flex items-center justify-center rounded hover:bg-[#2d2d2d] transition-colors focus:outline-none ${iconStyle.color} ${iconStyle.hoverColor}`}
            >
                {iconStyle.icon}
                {hasContent && (
                    <span 
                        className={`absolute -top-0.5 -right-0.5 flex items-center justify-center min-w-[12px] h-[12px] px-[1px] rounded-full text-[7px] font-medium text-white/80 leading-none ${
                            action === 'cut' ? 'bg-yellow-400/70' : 'bg-blue-400/70'
                        }`}
                        style={{ fontSize: '7px', lineHeight: '12px', letterSpacing: '0px' }}
                    >
                        {formatCount(count)}
                    </span>
                )}
            </button>

            {/* 下拉面板 */}
            {showDropdown && (
                <div
                    ref={dropdownRef}
                    className="absolute right-0 top-full mt-2 bg-[#252526] border border-[#3d3d3d] rounded-lg shadow-2xl w-[380px] max-h-[300px] flex flex-col overflow-hidden z-[99999]"
                >
                    {/* 标题栏 */}
                    <div className="flex items-center justify-between px-4 py-2.5 border-b border-[#3d3d3d] bg-[#2d2d30] flex-shrink-0">
                        <div className="flex items-center gap-2">
                            <span className="text-sm font-semibold text-gray-300">{t('clipboardStatus.title')}</span>
                            {hasContent && (
                                <span className={`text-xs ${action === 'cut' ? 'text-yellow-400' : 'text-blue-400'}`}>
                                    {t('clipboardStatus.count', { count: files.length })}
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-2">
                            {hasContent && (
                                <button
                                    onClick={handleClear}
                                    className="text-xs text-red-400 hover:text-red-300 transition-colors"
                                >
                                    {t('clipboardStatus.clear')}
                                </button>
                            )}
                            <button
                                onClick={() => setShowDropdown(false)}
                                className="text-gray-400 hover:text-white transition-colors"
                            >
                                ✕
                            </button>
                        </div>
                    </div>

                    {/* 内容 */}
                    <div className="flex-1 p-3 min-h-[60px]">
                        {!hasContent ? (
                            <div className="flex flex-col items-center justify-center h-full text-gray-500 text-sm py-4">
                                <span className="text-3xl mb-2">📭</span>
                                <p>{t('clipboardStatus.empty')}</p>
                                <p className="text-xs text-gray-600 mt-1">{t('clipboardStatus.emptyHint')}</p>
                            </div>
                        ) : (
                            <div className="space-y-2">
                                {/* 操作类型 */}
                                <div className="flex items-center gap-2 text-sm">
                                    <span className="text-gray-400">{t('clipboardStatus.operation')}</span>
                                    <span className={`font-medium ${action === 'cut' ? 'text-yellow-400' : 'text-blue-400'}`}>
                                        {action === 'cut' ? t('clipboardStatus.cut') : t('clipboardStatus.copy')}
                                    </span>
                                </div>

                                {/* 来源路径 */}
                                <div className="flex items-center gap-2 text-sm">
                                    <span className="text-gray-400">{t('clipboardStatus.source')}</span>
                                    <span className="text-gray-300 truncate text-xs" title={sourcePath}>
                                        {sourcePath || t('clipboardStatus.unknown')}
                                    </span>
                                </div>

                                {/* 文件列表 */}
                                <div className="mt-2">
                                    <div className="text-xs text-gray-500 mb-1.5">{t('clipboardStatus.fileList')}</div>
                                    <div 
                                        className="bg-[#1e1e1e] rounded p-2 max-h-[100px] overflow-y-auto"
                                        style={{
                                            scrollbarWidth: 'thin',
                                            scrollbarColor: '#4a4a4a transparent',
                                        }}
                                    >
                                        <style>{`
                                            .file-list-scroll::-webkit-scrollbar {
                                                width: 5px;
                                            }
                                            .file-list-scroll::-webkit-scrollbar-track {
                                                background: transparent;
                                            }
                                            .file-list-scroll::-webkit-scrollbar-thumb {
                                                background: #4a4a4a;
                                                border-radius: 3px;
                                            }
                                            .file-list-scroll::-webkit-scrollbar-thumb:hover {
                                                background: #5a5a5a;
                                            }
                                        `}</style>
                                        {files.map((file, index) => (
                                            <div
                                                key={index}
                                                className="flex items-center gap-2 py-0.5 text-sm text-gray-300"
                                            >
                                                <span className="text-base flex-shrink-0">
                                                    {file.isDirectory ? '📁' : '📄'}
                                                </span>
                                                <span className="truncate text-xs">{file.name}</span>
                                            </div>
                                        ))}
                                    </div>
                                </div>

                                {/* 统计信息 */}
                                <div className="flex gap-4 text-xs text-gray-500 pt-1 border-t border-[#3d3d3d] mt-1">
                                    <span>{t('clipboardStatus.filesCount', { count: files.filter(f => !f.isDirectory).length })}</span>
                                    <span>{t('clipboardStatus.foldersCount', { count: files.filter(f => f.isDirectory).length })}</span>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* 底部操作 */}
                    <div className="flex items-center gap-2 px-3 py-2 border-t border-[#3d3d3d] bg-[#2d2d30] flex-shrink-0">
                        <span className="text-[11px] text-gray-500 whitespace-nowrap">
                            {t('clipboardStatus.cancelHint')}
                        </span>
                        {hasContent && (
                            <button
                                onClick={handleClear}
                                className="ml-auto flex-1 px-3 py-1.5 text-sm bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300 rounded transition-colors"
                            >
                                {t('clipboardStatus.cancel')}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

export default ClipboardStatus;
