// src/components/MiddlePanel/FileViewer/PdfJsViewer.jsx
import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { useTranslation } from 'react-i18next';
// 🔥 Vite 会把 worker 作为独立资源 URL
import PdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = PdfWorkerUrl;

// ============================================================
// 缩放档位
// ============================================================
const ZOOM_MIN = 0.25;
const ZOOM_MAX = 5;
const ZOOM_STEP = 0.25;

function clampZoom(z) {
    return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
}

// ============================================================
// 组件
// ============================================================
function PdfJsViewer({ blobUrl }) {
    const { t } = useTranslation();
    const containerRef = useRef(null);       // 外层滚动容器
    const canvasRef = useRef(null);          // canvas
    const textLayerRef = useRef(null);       // 文本层容器

    const pdfDocRef = useRef(null);          // PDFDocumentProxy
    const renderTaskRef = useRef(null);      // 当前 RenderTask（用于取消）
    const textLayerInstanceRef = useRef(null);

    const [numPages, setNumPages] = useState(0);
    const [currentPage, setCurrentPage] = useState(1);
    const [scale, setScale] = useState(1);
    const [fitMode, setFitMode] = useState('page'); // 'page' | 'width' | 'none'
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    // 记录当前页原始尺寸（PDF 单位，scale=1）
    const pageViewportBaseRef = useRef({ width: 0, height: 0 });

    // ============================================================
    // 加载 PDF
    // ============================================================
    useEffect(() => {
        if (!blobUrl) return;

        let cancelled = false;
        setLoading(true);
        setError('');

        const load = async () => {
            try {
                const loadingTask = pdfjsLib.getDocument({
                    url: blobUrl,
                    // 🔥 关闭一些会拉远程资源的特性，避免 Electron 里离线报错
                    cMapUrl: undefined,
                    cMapPacked: false,
                    disableFontFace: false,
                });

                const pdfDoc = await loadingTask.promise;
                if (cancelled) {
                    pdfDoc.destroy();
                    return;
                }

                pdfDocRef.current = pdfDoc;
                setNumPages(pdfDoc.numPages);
                setCurrentPage(1);
                setLoading(false);
            } catch (e) {
                if (!cancelled) {
                    console.error('❌ [PdfJsViewer] 加载失败:', e);
                    setError(e.message || t('fileViewerMore.pdfLoadFailed'));
                    setLoading(false);
                }
            }
        };

        load();

        return () => {
            cancelled = true;
            // 取消当前渲染
            if (renderTaskRef.current) {
                try { renderTaskRef.current.cancel(); } catch (_) {}
                renderTaskRef.current = null;
            }
            if (pdfDocRef.current) {
                try { pdfDocRef.current.destroy(); } catch (_) {}
                pdfDocRef.current = null;
            }
        };
    }, [blobUrl]);

    // ============================================================
    // 计算"{t('fileViewerMore.fit')}"缩放
    // ============================================================
    const computeFitScale = useCallback((mode, baseW, baseH) => {
        const el = containerRef.current;
        if (!el || !baseW || !baseH) return 1;

        // 减去 padding
        const PADDING = 24;
        const availW = el.clientWidth - PADDING;
        const availH = el.clientHeight - PADDING;

        if (mode === 'width') {
            return clampZoom(availW / baseW);
        }
        if (mode === 'page') {
            return clampZoom(Math.min(availW / baseW, availH / baseH));
        }
        return 1;
    }, []);

    // ============================================================
    // 渲染当前页
    // ============================================================
    const renderPage = useCallback(async (pageNum, zoom) => {
        const pdfDoc = pdfDocRef.current;
        if (!pdfDoc) return;

        // 取消上一次渲染
        if (renderTaskRef.current) {
            try { renderTaskRef.current.cancel(); } catch (_) {}
            renderTaskRef.current = null;
        }

        const canvas = canvasRef.current;
        if (!canvas) return;

        try {
            const page = await pdfDoc.getPage(pageNum);

            // 🔥 DPR 处理：高分屏清晰
            const dpr = window.devicePixelRatio || 1;
            const viewport = page.getViewport({ scale: zoom });

            pageViewportBaseRef.current = {
                width: viewport.width / zoom,
                height: viewport.height / zoom,
            };

            // CSS 尺寸按逻辑像素
            canvas.style.width = `${viewport.width}px`;
            canvas.style.height = `${viewport.height}px`;
            // 内部像素按 DPR 放大
            canvas.width = Math.floor(viewport.width * dpr);
            canvas.height = Math.floor(viewport.height * dpr);

            const ctx = canvas.getContext('2d');
            const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;

            const renderTask = page.render({
                canvasContext: ctx,
                viewport,
                transform,
            });
            renderTaskRef.current = renderTask;

            await renderTask.promise;
            renderTaskRef.current = null;

            // ============ 文本层 ============
            const textLayerDiv = textLayerRef.current;
            if (textLayerDiv) {
                // 清空旧文本层
                textLayerDiv.innerHTML = '';
                textLayerDiv.style.width = `${viewport.width}px`;
                textLayerDiv.style.height = `${viewport.height}px`;
                // PDF.js 4.x 文本层定位基准
                textLayerDiv.style.setProperty('--scale-factor', String(zoom));

                try {
                    const textContent = await page.getTextContent();
                    const textLayer = new pdfjsLib.TextLayer({
                        textContentSource: textContent,
                        container: textLayerDiv,
                        viewport,
                    });
                    textLayerInstanceRef.current = textLayer;
                    await textLayer.render();
                } catch (e) {
                    // 文本层失败不影响阅读
                    console.warn('⚠️ [PdfJsViewer] 文本层渲染失败:', e.message);
                }
            }
        } catch (e) {
            if (e?.name === 'RenderingCancelledException') {
                return;
            }
            console.error('❌ [PdfJsViewer] 渲染失败:', e);
            setError(e.message || t('fileViewerMore.renderFailed'));
        }
    }, []);

    // ============================================================
    // currentPage / scale 变化 → 重渲染
    // ============================================================
    useEffect(() => {
        if (loading || error || !pdfDocRef.current) return;
        renderPage(currentPage, scale);
    }, [currentPage, scale, loading, error, renderPage]);

    // ============================================================
    // 窗口尺寸变化：fit 模式下重算 scale
    // ============================================================
    useEffect(() => {
        if (loading || error || !pdfDocRef.current) return;
        if (fitMode === 'none') return;

        const el = containerRef.current;
        if (!el) return;

        let raf = null;
        const handleResize = () => {
            if (raf) cancelAnimationFrame(raf);
            raf = requestAnimationFrame(async () => {
                raf = null;
                const pdfDoc = pdfDocRef.current;
                if (!pdfDoc) return;
                try {
                    const page = await pdfDoc.getPage(currentPage);
                    const base = page.getViewport({ scale: 1 });
                    const next = computeFitScale(fitMode, base.width, base.height);
                    setScale(next);
                } catch (_) {}
            });
        };

        const ro = new ResizeObserver(handleResize);
        ro.observe(el);
        return () => {
            ro.disconnect();
            if (raf) cancelAnimationFrame(raf);
        };
    }, [fitMode, currentPage, loading, error, computeFitScale]);

    // ============================================================
    // 首次加载后：按 fitMode 初始化 scale
    // ============================================================
    useEffect(() => {
        if (loading || error || !pdfDocRef.current) return;

        let cancelled = false;
        (async () => {
            try {
                const page = await pdfDocRef.current.getPage(1);
                const base = page.getViewport({ scale: 1 });
                if (cancelled) return;
                const next = computeFitScale(fitMode, base.width, base.height);
                setScale(next);
            } catch (_) {}
        })();

        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading]);

    // ============================================================
    // Ctrl + 滚轮缩放
    // ============================================================
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const onWheel = (e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            e.stopPropagation();
            setFitMode('none');
            setScale((s) => {
                const next = e.deltaY > 0 ? s - ZOOM_STEP : s + ZOOM_STEP;
                return clampZoom(next);
            });
        };

        el.addEventListener('wheel', onWheel, { passive: false });
        return () => el.removeEventListener('wheel', onWheel);
    }, []);

    // ============================================================
    // 键盘快捷键（仅当焦点在查看器内）
    // ============================================================
    useEffect(() => {
        const el = containerRef.current;
        if (!el) return;

        const onKey = (e) => {
            if (e.target.closest('input, textarea')) return;

            if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
                e.preventDefault();
                setCurrentPage((p) => Math.max(1, p - 1));
            } else if (e.key === 'ArrowRight' || e.key === 'PageDown') {
                e.preventDefault();
                setCurrentPage((p) => Math.min(numPages, p + 1));
            } else if (e.key === 'Home') {
                e.preventDefault();
                setCurrentPage(1);
            } else if (e.key === 'End') {
                e.preventDefault();
                setCurrentPage(numPages);
            } else if ((e.ctrlKey || e.metaKey) && (e.key === '+' || e.key === '=')) {
                e.preventDefault();
                setFitMode('none');
                setScale((s) => clampZoom(s + ZOOM_STEP));
            } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
                e.preventDefault();
                setFitMode('none');
                setScale((s) => clampZoom(s - ZOOM_STEP));
            } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
                e.preventDefault();
                setFitMode('page');
            }
        };

        el.addEventListener('keydown', onKey);
        return () => el.removeEventListener('keydown', onKey);
    }, [numPages]);

    // ============================================================
    // 翻页 / 缩放按钮逻辑
    // ============================================================
    const goPrev = useCallback(() => setCurrentPage((p) => Math.max(1, p - 1)), []);
    const goNext = useCallback(
        () => setCurrentPage((p) => Math.min(numPages, p + 1)),
        [numPages]
    );

    const handleZoomIn = useCallback(() => {
        setFitMode('none');
        setScale((s) => clampZoom(s + ZOOM_STEP));
    }, []);
    const handleZoomOut = useCallback(() => {
        setFitMode('none');
        setScale((s) => clampZoom(s - ZOOM_STEP));
    }, []);
    const handleFitPage = useCallback(() => setFitMode('page'), []);
    const handleFitWidth = useCallback(() => setFitMode('width'), []);
    const handleActualSize = useCallback(() => {
        setFitMode('none');
        setScale(1);
    }, []);

    // 页码输入
    const [pageInput, setPageInput] = useState('1');
    useEffect(() => {
        setPageInput(String(currentPage));
    }, [currentPage]);

    const commitPageInput = () => {
        const n = parseInt(pageInput, 10);
        if (isNaN(n)) {
            setPageInput(String(currentPage));
            return;
        }
        const clamped = Math.max(1, Math.min(numPages, n));
        setCurrentPage(clamped);
        setPageInput(String(clamped));
    };

    const displayZoom = Math.round(scale * 100);

    // ============================================================
    // 渲染
    // ============================================================
    return (
        <div className="flex flex-col w-full h-full bg-[#f0f0f0]">
            {/* 工具栏 */}
            <div className="flex items-center justify-center gap-2 h-9 px-3
                            bg-[#e8e8e8] border-b border-[#d0d0d0] flex-shrink-0 select-none">
                {/* 翻页 */}
                <button
                    onClick={goPrev}
                    disabled={currentPage <= 1}
                    className="px-2 h-6 text-xs rounded text-[#555555]
                               hover:bg-[#d0d0d0] disabled:text-[#bbbbbb]
                               disabled:cursor-not-allowed transition-colors"
                    title={t('fileViewerMore.prevPage')}
                >
                    ‹ {t('fileViewerMore.prevPage').replace(' (←)', '')}
                </button>

                <div className="flex items-center gap-1 text-xs text-[#555555]">
                    <input
                        type="text"
                        value={pageInput}
                        onChange={(e) => setPageInput(e.target.value)}
                        onBlur={commitPageInput}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                e.preventDefault();
                                commitPageInput();
                                e.currentTarget.blur();
                            }
                        }}
                        className="w-10 px-1 py-0.5 text-center text-xs bg-white
                                   border border-[#d0d0d0] rounded
                                   focus:outline-none focus:border-[#4a90d9]"
                    />
                    <span>/ {numPages}</span>
                </div>

                <button
                    onClick={goNext}
                    disabled={currentPage >= numPages}
                    className="px-2 h-6 text-xs rounded text-[#555555]
                               hover:bg-[#d0d0d0] disabled:text-[#bbbbbb]
                               disabled:cursor-not-allowed transition-colors"
                    title={t('fileViewerMore.nextPage')}
                >
                    {t('fileViewerMore.nextPage').replace(' (→)', '')} ›
                </button>

                <div className="w-px h-4 bg-[#c0c0c0] mx-1" />

                {/* 缩放 */}
                <button
                    onClick={handleZoomOut}
                    className="w-6 h-6 flex items-center justify-center rounded
                               text-[#555555] hover:bg-[#d0d0d0] transition-colors"
                    title={t('fileViewerMore.zoomOut')}
                >
                    −
                </button>
                <span className="text-xs text-[#555555] w-10 text-center tabular-nums">
                    {displayZoom}%
                </span>
                <button
                    onClick={handleZoomIn}
                    className="w-6 h-6 flex items-center justify-center rounded
                               text-[#555555] hover:bg-[#d0d0d0] transition-colors"
                    title={t('fileViewerMore.zoomIn')}
                >
                    +
                </button>

                <div className="w-px h-4 bg-[#c0c0c0] mx-1" />

                <button
                    onClick={handleFitPage}
                    className={`px-2 h-6 text-xs rounded transition-colors ${
                        fitMode === 'page'
                            ? 'bg-[#4a90d9] text-white'
                            : 'text-[#555555] hover:bg-[#d0d0d0]'
                    }`}
                    title={t('fileViewerMore.fitPage')}
                >
                    {t('fileViewerMore.fit')}
                </button>
                <button
                    onClick={handleFitWidth}
                    className={`px-2 h-6 text-xs rounded transition-colors ${
                        fitMode === 'width'
                            ? 'bg-[#4a90d9] text-white'
                            : 'text-[#555555] hover:bg-[#d0d0d0]'
                    }`}
                    title="{t('fileViewerMore.fit')}{t('fileViewerMore.width')}"
                >
                    {t('fileViewerMore.width')}
                </button>
                <button
                    onClick={handleActualSize}
                    className={`px-2 h-6 text-xs rounded transition-colors ${
                        fitMode === 'none' && scale === 1
                            ? 'bg-[#4a90d9] text-white'
                            : 'text-[#555555] hover:bg-[#d0d0d0]'
                    }`}
                    title={t('fileViewerMore.originalSize')}
                >
                    1:1
                </button>
            </div>

            {/* 内容区 */}
            <div
                ref={containerRef}
                tabIndex={0}
                className="flex-1 min-h-0 overflow-auto bg-[#f0f0f0]
                           outline-none relative
                           [&::-webkit-scrollbar]:w-2
                           [&::-webkit-scrollbar]:h-2
                           [&::-webkit-scrollbar-track]:bg-transparent
                           [&::-webkit-scrollbar-thumb]:bg-[#c0c0c0]
                           [&::-webkit-scrollbar-thumb]:rounded-full
                           [&::-webkit-scrollbar-thumb:hover]:bg-[#a0a0a0]
                           [scrollbar-width:thin]
                           [scrollbar-color:#c0c0c0_transparent]"
            >
                {loading && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#f0f0f0] z-10">
                        <div className="flex flex-col items-center gap-3">
                            <svg className="animate-spin h-6 w-6 text-blue-500"
                                 viewBox="0 0 24 24" fill="none">
                                <circle className="opacity-25" cx="12" cy="12" r="10"
                                        stroke="currentColor" strokeWidth="4" />
                                <path className="opacity-75" fill="currentColor"
                                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                            </svg>
                            <span className="text-sm text-[#666666]">{t('fileViewerMore.loadingPdf')}</span>
                        </div>
                    </div>
                )}

                {error && (
                    <div className="absolute inset-0 flex items-center justify-center bg-[#f0f0f0] z-10">
                        <div className="text-center max-w-[420px] px-6">
                            <div className="text-3xl mb-2">⚠️</div>
                            <p className="text-sm text-red-500 break-words">{error}</p>
                        </div>
                    </div>
                )}

                {!loading && !error && (
                    <div className="inline-block p-3">
                        <div className="relative shadow-md bg-white inline-block">
                            <canvas
                                ref={canvasRef}
                                className="block"
                            />
                            {/* 文本层：绝对定位覆盖在 canvas 上，用于选中文字 */}
                            <div
                                ref={textLayerRef}
                                className="absolute top-0 left-0 pdf-text-layer"
                            />
                        </div>
                    </div>
                )}
            </div>

            {/* 文本层样式（PDF.js 需要这些 class） */}
            <style>{`
                .pdf-text-layer {
                    overflow: hidden;
                    line-height: 1;
                    opacity: 1;
                    pointer-events: auto;
                    user-select: text;
                }
                .pdf-text-layer > span,
                .pdf-text-layer > br {
                    color: transparent;
                    position: absolute;
                    white-space: pre;
                    cursor: text;
                    transform-origin: 0% 0%;
                }
                .pdf-text-layer ::selection {
                    background: rgba(74, 144, 217, 0.35);
                }
            `}</style>
        </div>
    );
}

export default PdfJsViewer;