// src/components/MiddlePanel/CodeManager/Editor/CodeDiffDialog.jsx
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { monaco, initMonaco, extToLanguage, fixMonacoAria, getEditorThemeName } from '../../../../services/monacoService';
import { formatTimeWithTimezoneSync } from '../../../../services/timezoneService';
import { useTimezone } from '../../../../hooks/useTimezone';
import SoftwarePanelIcon from '../../../icons/System/software_scanner/SoftwarePanelIcon';

const TOOLBAR_HEIGHT = 36;   // CodeManager 顶栏高度

function CodeDiffDialog({
    file,               // { name, path }
    historyRecord,      // 完整 record（含 content）
    currentContent,     // 当前编辑器内容
    onClose,            // 关闭 Diff
    onRestore,          // 恢复历史版本（关闭 + 恢复）
    rootRef,
}) {
    const { t } = useTranslation();
    const tz = useTimezone();

    const containerRef = useRef(null);
    const diffRef = useRef(null);
    const originalModelRef = useRef(null);
    const modifiedModelRef = useRef(null);

    const [error, setError] = useState('');

    useEffect(() => {
        initMonaco();

        if (!containerRef.current) return;

        const language = extToLanguage(file?.name || '');
        let ariaObserver = null;

        try {
            const originalModel = monaco.editor.createModel(
                currentContent || '',
                language
            );
            const modifiedModel = monaco.editor.createModel(
                historyRecord?.content || '',
                language
            );

            originalModelRef.current = originalModel;
            modifiedModelRef.current = modifiedModel;

            const diff = monaco.editor.createDiffEditor(containerRef.current, {
                theme: getEditorThemeName(),
                readOnly: true,
                renderSideBySide: true,
                automaticLayout: true,
                fontSize: 13,
                fontFamily: 'Consolas, "Courier New", monospace',
                scrollBeyondLastLine: false,
                minimap: { enabled: false },
                renderOverviewRuler: false,
                scrollbar: {
                    verticalScrollbarSize: 10,
                    horizontalScrollbarSize: 10,
                    useShadows: false,
                },
            });

            diff.setModel({
                original: originalModel,
                modified: modifiedModel,
            });

            diffRef.current = diff;
            ariaObserver = fixMonacoAria(containerRef.current);
        } catch (e) {
            console.error('❌ [CodeDiffDialog] Monaco DiffEditor 初始化失败:', e);
            setError(e.message || t('codeManagerChrome.diffInitFailed'));
        }

        return () => {
            if (ariaObserver) ariaObserver.disconnect();
            try {
                if (diffRef.current) {
                    diffRef.current.dispose();
                    diffRef.current = null;
                }
            } catch (e) {}
            try {
                if (originalModelRef.current) {
                    originalModelRef.current.dispose();
                    originalModelRef.current = null;
                }
            } catch (e) {}
            try {
                if (modifiedModelRef.current) {
                    modifiedModelRef.current.dispose();
                    modifiedModelRef.current = null;
                }
            } catch (e) {}
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Esc 关闭
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                onClose?.();
            }
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
    }, [onClose]);

    const handleRestore = (e) => {
        e.stopPropagation();
        if (typeof onRestore === 'function') {
            onRestore();
        } else {
            onClose?.();
        }
    };

    const content = (
        // 🔥 遮罩：顶栏之下（left/right/bottom 贴边，top 让出 TOOLBAR_HEIGHT）
        <div
            data-portal="true"
            className="absolute left-0 right-0 bottom-0 bg-[#fafafa] z-[10000] flex flex-col"
            style={{ top: `${TOOLBAR_HEIGHT}px` }}
            onMouseDown={(e) => e.stopPropagation()}
        >
            {/* 标题栏 */}
            <div className="flex items-center gap-3 px-4 py-2.5
                            bg-[#f0f0f0] border-b border-[#d0d0d0] flex-shrink-0">
                <SoftwarePanelIcon className="w-4 h-4" />
                <div className="flex-1 min-w-0 flex items-center gap-3">
                    <span className="text-sm font-semibold text-[#333333] flex-shrink-0">
                        {t('codeManagerChrome.versionCompare')}
                    </span>
                    <span
                        className="text-xs text-[#888888] truncate font-mono flex-shrink min-w-0"
                        title={file?.path || ''}
                    >
                        {file?.path || t('codeManagerChrome.unnamed')}
                    </span>
                </div>

                {/* 左右标识 */}
                <div className="flex items-center gap-2 text-xs flex-shrink-0">
                    <span className="px-2 py-0.5 rounded text-[#2d6a9e] bg-[#e8f0fa]">
                        {t('codeManagerChrome.leftCurrent')}
                    </span>
                    <span className="text-[#999999]">←→</span>
                    <span className="px-2 py-0.5 rounded text-[#c47a2a] bg-[#fdf0e0]">
                        {t('codeManagerChrome.rightHistory')} {historyRecord
                            ? formatTimeWithTimezoneSync(historyRecord.created_at, tz)
                            : '—'}
                    </span>
                </div>

                {/* 操作按钮 */}
                <div className="flex items-center gap-2 flex-shrink-0 ml-2">
                    <button
                        onClick={(e) => { e.stopPropagation(); onClose?.(); }}
                        className="px-3 py-1 text-xs rounded
                                   text-[#555555] bg-[#e8e8e8] hover:bg-[#d8d8d8]
                                   transition-colors"
                        title={t('codeManagerChrome.closeCompare')}
                    >
                        {t('codeManagerChrome.backCurrent')}
                    </button>
                    <button
                        onClick={handleRestore}
                        className="px-3 py-1 text-xs rounded
                                   text-white bg-[#4a90d9] hover:bg-[#3a7bc8]
                                   transition-colors"
                        title={t('codeManagerChrome.restoreHistoryTitle')}
                    >
                        {t('codeManagerChrome.restoreHistory')}
                    </button>
                    <button
                        onClick={onClose}
                        className="w-6 h-6 flex items-center justify-center rounded
                                   text-[#666666] hover:text-[#333333] hover:bg-[#d8d8d8]
                                   transition-colors flex-shrink-0"
                        title={t('codeManagerChrome.closeEsc')}
                    >
                        ✕
                    </button>
                </div>
            </div>

            {/* Diff 区 */}
            <div className="flex-1 min-h-0 relative">
                {error ? (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#fafafa]">
                        <div className="text-center">
                            <div className="text-3xl mb-2">⚠️</div>
                            <p className="text-sm text-red-500">{error}</p>
                        </div>
                    </div>
                ) : (
                    <div ref={containerRef} className="absolute inset-0" />
                )}
            </div>
        </div>
    );

    if (rootRef?.current) {
        return createPortal(content, rootRef.current);
    }
    return createPortal(content, document.body);
}

export default CodeDiffDialog;