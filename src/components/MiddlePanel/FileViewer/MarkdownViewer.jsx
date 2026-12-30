import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGemoji from 'remark-gemoji';
import rehypeHighlight from 'rehype-highlight';
import rehypeSlug from 'rehype-slug';
import rehypeKatex from 'rehype-katex';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { visit } from 'unist-util-visit';
import 'github-markdown-css/github-markdown.css';
import 'highlight.js/styles/github.css';
import 'katex/dist/katex.min.css';
import { findAnchorTarget } from './markdownAnchors.js';

let mermaidLoader = null;
let mermaidCounter = 0;
const mermaidCache = new Map();

const markdownSanitizeSchema = {
    ...defaultSchema,
    tagNames: [...(defaultSchema.tagNames || []), 'u', 'mark'],
};

function escapeHtml(value) {
    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function remarkHighlightMark() {
    return (tree) => {
        visit(tree, 'text', (node, index, parent) => {
            if (!parent || index == null || !node.value?.includes('==')) return;
            const parts = [];
            const regex = /==([^=\n]+)==/g;
            let last = 0;
            let match = regex.exec(node.value);
            while (match) {
                if (match.index > last) parts.push({ type: 'text', value: node.value.slice(last, match.index) });
                parts.push({ type: 'html', value: `<mark>${escapeHtml(match[1])}</mark>` });
                last = match.index + match[0].length;
                match = regex.exec(node.value);
            }
            if (parts.length === 0) return;
            if (last < node.value.length) parts.push({ type: 'text', value: node.value.slice(last) });
            parent.children.splice(index, 1, ...parts);
            return index + parts.length;
        });
    };
}

async function renderMermaid(code) {
    if (mermaidCache.has(code)) return mermaidCache.get(code);
    if (!mermaidLoader) {
        mermaidLoader = import('mermaid').then((module) => {
            const mermaid = module.default;
            mermaid.initialize({
                startOnLoad: false,
                securityLevel: 'strict',
                theme: 'neutral',
                flowchart: { htmlLabels: true },
            });
            return mermaid;
        });
    }
    const mermaid = await mermaidLoader;
    mermaidCounter += 1;
    const result = await mermaid.render(`bioslurm-mermaid-${Date.now()}-${mermaidCounter}`, code);
    mermaidCache.set(code, result.svg);
    return result.svg;
}

function hastText(node) {
    if (!node) return '';
    if (node.type === 'text') return node.value || '';
    if (Array.isArray(node.children)) return node.children.map(hastText).join('');
    return '';
}

function codeInfoFromNode(node) {
    const codeNode = node?.children?.find?.((child) => child?.tagName === 'code')
        || node?.children?.[0];
    const className = codeNode?.properties?.className;
    const classes = Array.isArray(className) ? className : String(className || '').split(/\s+/);
    const language = classes
        .find((item) => String(item).startsWith('language-'))
        ?.replace('language-', '') || '';
    return { code: hastText(codeNode).replace(/\n$/, ''), language };
}

function MarkdownImage({ src = '', alt = '', ...props }) {
    const [failed, setFailed] = useState(false);
    const isInlineSource = /^(https?:|data:|blob:|file:)/i.test(String(src || ''));
    if (!src || !isInlineSource || failed) {
        return (
            <span className="my-1 inline-flex max-w-full items-start gap-1.5 rounded border border-[#d8dee4] bg-[#f6f8fa] px-2 py-1 align-middle text-[12px] leading-5 text-[#57606a]">
                <span className="shrink-0 font-medium text-[#8c959f]">{alt || 'Image'}</span>
                <span className="min-w-0 break-all font-mono text-[11px] text-[#0969da]">{src || '—'}</span>
            </span>
        );
    }
    return (
        <img
            {...props}
            src={src}
            alt={alt}
            className="max-w-full rounded border border-[#e5e7eb]"
            onError={() => setFailed(true)}
        />
    );
}

function CodeBlock({ node, children, ...props }) {
    const { t } = useTranslation();
    const { code, language } = codeInfoFromNode(node);
    const [copied, setCopied] = useState(false);
    const [renderedSvg, setRenderedSvg] = useState('');
    const [rendering, setRendering] = useState(false);
    const [mermaidError, setMermaidError] = useState('');
    const copiedTimerRef = useRef(null);

    const copyCode = useCallback(async () => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
            copiedTimerRef.current = setTimeout(() => setCopied(false), 1500);
        } catch { /* ignore */ }
    }, [code]);

    const renderDiagram = useCallback(async () => {
        if (renderedSvg) {
            setRenderedSvg('');
            return;
        }
        setRendering(true);
        setMermaidError('');
        try {
            setRenderedSvg(await renderMermaid(code));
        } catch (error) {
            setMermaidError(error?.message || 'Mermaid render failed');
        } finally {
            setRendering(false);
        }
    }, [code, renderedSvg]);

    if (language === 'mermaid') {
        return (
            <div className="md-mermaid-block">
                <div className="md-mermaid-toolbar">
                    <span className="md-mermaid-label">Mermaid</span>
                    <button type="button" className="md-block-button" onClick={renderDiagram} disabled={rendering}>
                        {rendering
                            ? t('fileViewer.markdownRendering', { defaultValue: 'Rendering…' })
                            : renderedSvg
                                ? t('fileViewer.markdownShowSource', { defaultValue: 'Show source' })
                                : t('fileViewer.markdownRenderDiagram', { defaultValue: 'Render diagram' })}
                    </button>
                </div>
                {mermaidError && <div className="md-mermaid-error">{mermaidError}</div>}
                {renderedSvg ? (
                    <div
                        className="md-mermaid-output"
                        dangerouslySetInnerHTML={{ __html: renderedSvg }}
                    />
                ) : (
                    <pre className="md-mermaid-source"><code>{code}</code></pre>
                )}
            </div>
        );
    }

    return (
        <div className="md-code-block">
            <button type="button" className="md-code-copy" onClick={copyCode}>
                {copied
                    ? t('fileViewer.markdownCopied', { defaultValue: 'Copied' })
                    : t('fileViewer.markdownCopy', { defaultValue: 'Copy' })}
            </button>
            <pre {...props}>{children}</pre>
        </div>
    );
}

export default function MarkdownViewer({ text }) {
    const { t } = useTranslation();
    const containerRef = useRef(null);
    // Handle in-document TOC links in one capture handler so both Markdown
    // links and raw HTML anchors go through the same tolerant id matching.
    const handleMarkdownClickCapture = useCallback((event) => {
        if (event.button !== 0) return;
        const container = containerRef.current;
        const anchor = event.target?.closest?.('a[href]');
        if (!container || !anchor || !container.contains(anchor)) return;
        const href = anchor.getAttribute('href') || '';
        if (!href.startsWith('#')) return;
        event.preventDefault();

        const target = findAnchorTarget(container, href, anchor.textContent || '');
        if (!target) {
            console.warn('⚠️ [MarkdownViewer] 未找到目录锚点:', href, anchor.textContent || '');
            return;
        }

        // Scroll this Markdown container directly; scrollIntoView can be
        // affected by ancestor layouts and scroll the wrong element.
        const containerRect = container.getBoundingClientRect();
        const targetRect = target.getBoundingClientRect();
        const top = Math.max(0, container.scrollTop + targetRect.top - containerRect.top);
        if (typeof container.scrollTo === 'function') {
            container.scrollTo({ top, behavior: 'smooth' });
        } else if (target.scrollIntoView) {
            target.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
    }, []);

    return (
        <div
            ref={containerRef}
            data-text-container="true"
            data-text-content="true"
            onClickCapture={handleMarkdownClickCapture}
            className="fv-scrollbar-cursor select-text h-full w-full overflow-auto
                       [&::-webkit-scrollbar]:w-3
                       [&::-webkit-scrollbar]:h-3
                       [&::-webkit-scrollbar-track]:bg-transparent
                       [&::-webkit-scrollbar-thumb]:bg-[#b8b8b8]
                       [&::-webkit-scrollbar-thumb]:rounded-none
                       [&::-webkit-scrollbar-thumb:hover]:bg-[#989898]
                       [&::-webkit-scrollbar-corner]:bg-transparent"
        >
            <div className="markdown-body file-viewer-markdown select-text">
                <ReactMarkdown
                    remarkPlugins={[remarkFrontmatter, remarkMath, remarkGfm, remarkGemoji, remarkHighlightMark]}
                    rehypePlugins={[rehypeRaw, [rehypeSanitize, markdownSanitizeSchema], rehypeSlug, rehypeKatex, rehypeHighlight]}
                    components={{
                        pre: ({ node, children, ...props }) => (
                            <CodeBlock node={node} {...props}>{children}</CodeBlock>
                        ),
                        img: ({ node, ...props }) => (
                            <MarkdownImage key={props.src || props.alt || 'image'} {...props} />
                        ),
                        a: ({ node, href, ...props }) => (
                            <a
                                {...props}
                                href={href}
                                target={href?.startsWith('#') ? undefined : '_blank'}
                                rel={href?.startsWith('#') ? undefined : 'noreferrer noopener'}
                            />
                        ),
                    }}
                >
                    {String(text || '')}
                </ReactMarkdown>
            </div>
        </div>
    );
}
