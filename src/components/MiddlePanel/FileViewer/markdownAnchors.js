// src/components/MiddlePanel/FileViewer/markdownAnchors.js
//
// 目录锚点解析。
//
// rehype-slug 生成的标题 id 与手写目录里的 href 可能存在差异：
//   - href 是百分号编码的（#%E6%A0%87%E9%A2%98...）
//   - 标题带序号而目录链接没带，或反之（"1. 标题层级" ↔ "标题层级"）
//   - 标点/空格处理不同（"一、标题层级" 的 id 是 "一标题层级"）
// 这里按“精确 id → 忽略大小写 → 压缩标点 → 链接文字匹配标题”逐级兜底。

export function decodeAnchorHref(href) {
    const raw = String(href || '').trim();
    if (!raw.startsWith('#')) return '';
    let id = raw.slice(1);
    try {
        id = decodeURIComponent(id);
    } catch {
        // Keep the raw fragment if it contains malformed percent escapes.
    }
    return id.trim();
}

export function normalizeAnchorText(value) {
    return String(value || '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s\u3000]+/g, ' ')
        .trim();
}

// 只保留文字/数字（含中文），忽略空格、标点、连字符等差异。
function compactKey(value) {
    return normalizeAnchorText(value).replace(/[^\p{L}\p{N}]+/gu, '');
}

export function stripLeadingIndex(value) {
    return String(value || '')
        .replace(
            /^\s*(?:\d{1,3}(?:[、)）:：]|\.(?!\d))\s*|\d{1,3}\s+(?=\S)|[一二三四五六七八九十百]+[、.)）:：]\s*|第[一二三四五六七八九十百\d]+[章节部分篇]\s*[:：、.\-]?\s*)/,
            '',
        )
        .trim();
}

function headingNodesOf(nodes) {
    return nodes.filter((node) => /^H[1-6]$/i.test(String(node.tagName || '')));
}

/**
 * 在 Markdown 容器里找到锚点对应目标。
 * @param {{querySelectorAll: Function}} container
 * @param {string} href
 * @param {string} [linkText] 被点击链接的可见文字（用于 id 对不上时的兜底）
 */
export function findAnchorTarget(container, href, linkText = '') {
    if (!container || typeof container.querySelectorAll !== 'function') return null;
    const decoded = decodeAnchorHref(href);
    if (!decoded) return null;

    const nodes = Array.from(container.querySelectorAll('[id]'));
    if (nodes.length === 0) return null;

    // 1) exact id
    let target = nodes.find((node) => node.id === decoded);
    if (target) return target;

    // 2) case-insensitive id
    const normalized = normalizeAnchorText(decoded);
    target = nodes.find((node) => normalizeAnchorText(node.id) === normalized);
    if (target) return target;

    // 3) ignore punctuation/whitespace/separator differences
    const compact = compactKey(decoded);
    if (compact) {
        target = nodes.find((node) => compactKey(node.id) === compact);
        if (target) return target;
    }

    const headings = headingNodesOf(nodes);

    // 4) compare the clicked link text with heading text, tolerating a leading
    //    numbering prefix on either side ("1. 标题层级" vs "标题层级").
    const rawLabel = normalizeAnchorText(linkText);
    if (rawLabel) {
        const strippedLabel = normalizeAnchorText(stripLeadingIndex(rawLabel));
        const labelKeys = [...new Set([rawLabel, strippedLabel].filter(Boolean).map(compactKey).filter(Boolean))];
        for (const key of labelKeys) {
            target = headings.find((node) => compactKey(node.textContent) === key);
            if (target) return target;
        }
        for (const key of labelKeys) {
            target = headings.find((node) => compactKey(stripLeadingIndex(node.textContent)) === key);
            if (target) return target;
        }
    }

    // 5) the fragment itself may already be a textual slug that only differs
    //    from the heading by a numbering prefix.
    if (compact) {
        target = headings.find((node) => compactKey(stripLeadingIndex(node.textContent)) === compact);
        if (target) return target;
    }

    return null;
}
