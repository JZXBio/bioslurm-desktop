import assert from 'node:assert/strict';
import {
    decodeAnchorHref,
    findAnchorTarget,
    normalizeAnchorText,
    stripLeadingIndex,
} from '../src/components/MiddlePanel/FileViewer/markdownAnchors.js';

const heading = (id, text) => ({ id, tagName: 'H2', textContent: text });
const anchorNode = (id, text) => ({ id, tagName: 'A', textContent: text });
const container = (nodes) => ({ querySelectorAll: () => nodes });

// ---- href decoding -------------------------------------------------------
assert.equal(decodeAnchorHref('#%E6%A0%87%E9%A2%98%E5%B1%82%E7%BA%A7'), '标题层级');
assert.equal(decodeAnchorHref(' #标题层级 '), '标题层级');
assert.equal(decodeAnchorHref('#1-%E6%A0%87%E9%A2%98%E5%B1%82%E7%BA%A7'), '1-标题层级');
assert.equal(decodeAnchorHref('https://example.com/#foo'), '');
assert.equal(decodeAnchorHref('#'), '');

// Malformed escapes must not throw.
assert.doesNotThrow(() => decodeAnchorHref('#%E0%A4%A'));

// ---- text normalisation / numbering -------------------------------------
assert.equal(normalizeAnchorText('  Markdown   Heading  '), 'markdown heading');
assert.equal(stripLeadingIndex('1. 标题层级'), '标题层级');
assert.equal(stripLeadingIndex('一、标题层级'), '标题层级');
assert.equal(stripLeadingIndex('第2章 标题层级'), '标题层级');
assert.equal(stripLeadingIndex('1.5 倍速度'), '1.5 倍速度');
assert.equal(stripLeadingIndex('2024年总结'), '2024年总结');
assert.equal(stripLeadingIndex('标题层级'), '标题层级');

// ---- exact / case / compact id matches ----------------------------------
{
    const c = container([
        heading('markdown-功能全览示例', 'Markdown 功能全览示例'),
        heading('目录', '目录'),
        heading('标题层级', '标题层级'),
        heading('段落与换行', '段落与换行'),
    ]);
    assert.equal(findAnchorTarget(c, '#%E6%A0%87%E9%A2%98%E5%B1%82%E7%BA%A7').id, '标题层级');
    assert.equal(findAnchorTarget(c, '#标题层级').id, '标题层级');
    assert.equal(findAnchorTarget(c, '#标题层级', '1. 标题层级').id, '标题层级');
}

{
    const c = container([heading('Heading', 'Heading')]);
    assert.equal(findAnchorTarget(c, '#heading').id, 'Heading');
}

{
    // TOC uses a dot, rehype-slug's id uses a hyphen.
    const c = container([heading('1-标题层级', '1. 标题层级')]);
    assert.equal(findAnchorTarget(c, '#1.标题层级').id, '1-标题层级');
}

{
    // GitHub slugging removes the Chinese enumeration comma.
    const c = container([heading('一标题层级', '一、标题层级')]);
    assert.equal(findAnchorTarget(c, '#一、标题层级').id, '一标题层级');
}

// ---- numbering mismatch fallbacks ---------------------------------------
{
    // TOC href has no numbering, heading does.
    const c = container([heading('1-标题层级', '1. 标题层级')]);
    assert.equal(findAnchorTarget(c, '#标题层级', '标题层级').id, '1-标题层级');
}

{
    // TOC href has numbering, heading does not.
    const c = container([heading('标题层级', '标题层级')]);
    assert.equal(findAnchorTarget(c, '#1-标题层级', '1. 标题层级').id, '标题层级');
}

{
    // Completely different id, but the visible link text matches a heading.
    const c = container([
        heading('section-2', '段落与换行'),
        anchorNode('some-anchor', '段落与换行'),
    ]);
    assert.equal(findAnchorTarget(c, '#old-anchor', '段落与换行').id, 'section-2');
}

// Duplicate heading slugs keep their suffix.
{
    const c = container([
        heading('标题层级', '标题层级'),
        heading('标题层级-1', '标题层级'),
    ]);
    assert.equal(findAnchorTarget(c, '#标题层级-1').id, '标题层级-1');
    assert.equal(findAnchorTarget(c, '#标题层级').id, '标题层级');
}

// Link text matching must only match headings, not arbitrary elements.
{
    const c = container([
        anchorNode('a1', '标题层级'),
        heading('real', 'Other'),
    ]);
    assert.equal(findAnchorTarget(c, '#not-there', '标题层级'), null);
}

// Unknown anchors and empty input.
{
    const c = container([heading('标题层级', '标题层级')]);
    assert.equal(findAnchorTarget(c, '#不存在', '也不存在'), null);
    assert.equal(findAnchorTarget(c, '#', '标题层级'), null);
    assert.equal(findAnchorTarget(null, '#标题层级'), null);
    assert.equal(findAnchorTarget({ querySelectorAll: () => [] }, '#标题层级'), null);
}

console.log('All markdown anchor tests passed.');
