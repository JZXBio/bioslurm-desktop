import assert from 'node:assert/strict';
import {
    getFoldedBlocks,
    planFoldAwareClipboard,
} from '../src/services/monacoFoldClipboard.js';

class FakeModel {
    constructor(text) {
        this.lines = text.split('\n');
        this.eol = '\n';
    }
    getLineCount() { return this.lines.length; }
    getLineMinColumn() { return 1; }
    getLineMaxColumn(lineNumber) { return this.lines[lineNumber - 1].length + 1; }
    getEOL() { return this.eol; }
    getValueInRange(range) {
        const { startLineNumber: sl, startColumn: sc, endLineNumber: el, endColumn: ec } = range;
        if (sl === el) return this.lines[sl - 1].slice(sc - 1, ec - 1);
        const parts = [this.lines[sl - 1].slice(sc - 1)];
        for (let line = sl + 1; line < el; line++) parts.push(this.lines[line - 1]);
        parts.push(this.lines[el - 1].slice(0, ec - 1));
        return parts.join(this.eol);
    }
}

const sel = (sl, sc, el, ec) => ({
    startLineNumber: sl, startColumn: sc, endLineNumber: el, endColumn: ec,
});
const hidden = (startLineNumber, endLineNumber) => ({ startLineNumber, endLineNumber });
const rangeOf = (r) => [r.startLineNumber, r.startColumn, r.endLineNumber, r.endColumn];

const text = [
    'import os',          // 1
    'def a():',           // 2  <- fold header
    '    x = 1',          // 3  hidden
    '    y = 2',          // 4  hidden
    '',                   // 5
    'def b():',           // 6  <- fold header
    '    z = 3',          // 7  hidden
    '',                   // 8
    'end = 1',            // 9
].join('\n');
const model = new FakeModel(text);
const hiddenAreas = [hidden(3, 4), hidden(7, 7)];

assert.deepEqual(getFoldedBlocks(hiddenAreas), [
    { header: 2, end: 4 },
    { header: 6, end: 7 },
]);

// 光标停在折叠标题行：复制整块 + 行尾换行，剪切删除整块（含尾部换行）。
{
    const plan = planFoldAwareClipboard({ selections: [sel(2, 1, 2, 1)], hiddenAreas, model });
    assert.ok(plan);
    assert.equal(plan.expanded, true);
    assert.equal(plan.copyText, 'def a():\n    x = 1\n    y = 2\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[2, 1, 5, 1]]);
}

// 光标停在非折叠行：快捷键不拦截；右键菜单（forceLineSelections）按整行处理。
{
    assert.equal(planFoldAwareClipboard({ selections: [sel(1, 1, 1, 1)], hiddenAreas, model }), null);
    const plan = planFoldAwareClipboard({
        selections: [sel(1, 1, 1, 1)],
        hiddenAreas,
        model,
        forceLineSelections: true,
    });
    assert.ok(plan);
    assert.equal(plan.expanded, false);
    assert.equal(plan.copyText, 'import os\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 1, 2, 1]]);
}

// 标题行内的局部选区不扩展到整块（保留普通复制行为）。
{
    assert.equal(
        planFoldAwareClipboard({ selections: [sel(2, 1, 2, 4)], hiddenAreas, model }),
        null,
    );
    assert.equal(
        planFoldAwareClipboard({ selections: [sel(2, 1, 2, 4)], hiddenAreas, model, forceLineSelections: true }),
        null,
    );
}

// 从标题行中间选到行尾：扩展到块尾，但不追加行尾换行。
{
    const plan = planFoldAwareClipboard({ selections: [sel(2, 5, 2, 9)], hiddenAreas, model });
    assert.ok(plan);
    assert.equal(plan.expanded, true);
    assert.equal(plan.copyText, 'a():\n    x = 1\n    y = 2');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[2, 5, 4, 10]]);
}

// 选中整个标题行：与整行语义一致（复制带换行，剪切带走尾部换行）。
{
    const plan = planFoldAwareClipboard({ selections: [sel(2, 1, 2, 9)], hiddenAreas, model });
    assert.ok(plan);
    assert.equal(plan.copyText, 'def a():\n    x = 1\n    y = 2\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[2, 1, 5, 1]]);
}

// 从上一行选到标题行末尾：扩展块尾，但不是整行语义。
{
    const plan = planFoldAwareClipboard({ selections: [sel(1, 1, 2, 9)], hiddenAreas, model });
    assert.ok(plan);
    assert.equal(plan.copyText, 'import os\ndef a():\n    x = 1\n    y = 2');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 1, 4, 10]]);
}

// 已经跨过整个折叠块的选区：不拦截（原生处理已包含隐藏行）。
{
    assert.equal(
        planFoldAwareClipboard({ selections: [sel(1, 1, 5, 1)], hiddenAreas, model }),
        null,
    );
}

// 第二个折叠块。
{
    const plan = planFoldAwareClipboard({ selections: [sel(6, 1, 6, 1)], hiddenAreas, model });
    assert.ok(plan);
    assert.equal(plan.copyText, 'def b():\n    z = 3\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[6, 1, 8, 1]]);
}

// 折叠块正好到文件末尾：剪切时向前吃掉上一行行尾换行。
{
    const eofModel = new FakeModel('a = 1\ndef f():\n    x = 1\n    return x');
    const plan = planFoldAwareClipboard({
        selections: [sel(2, 1, 2, 1)],
        hiddenAreas: [hidden(3, 4)],
        model: eofModel,
    });
    assert.ok(plan);
    assert.equal(plan.copyText, 'def f():\n    x = 1\n    return x\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 6, 4, 13]]);
}

// 整个文件就是一个折叠块。
{
    const wholeModel = new FakeModel('def f():\n    x = 1\n    return x');
    const wholeText = wholeModel.getLineCount();
    const plan = planFoldAwareClipboard({
        selections: [sel(1, 1, 1, 1)],
        hiddenAreas: [hidden(2, wholeText)],
        model: wholeModel,
    });
    assert.ok(plan);
    assert.equal(plan.copyText, 'def f():\n    x = 1\n    return x\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 1, 3, 13]]);
}

// hidden areas 相邻/重叠时合并成一个折叠块（折叠全部时可能出现的形态）。
{
    const chainModel = new FakeModel([
        'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i',
    ].join('\n'));
    assert.deepEqual(
        getFoldedBlocks([hidden(2, 3), hidden(4, 6)]),
        [{ header: 1, end: 6 }],
    );
    assert.deepEqual(
        getFoldedBlocks([hidden(2, 3), hidden(5, 8)]),
        [{ header: 1, end: 3 }, { header: 4, end: 8 }],
    );
    const plan = planFoldAwareClipboard({
        selections: [sel(1, 1, 1, 1)],
        hiddenAreas: [hidden(2, 3), hidden(4, 6)],
        model: chainModel,
    });
    assert.ok(plan);
    assert.equal(plan.copyText, 'a\nb\nc\nd\ne\nf\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 1, 7, 1]]);
}

// 多光标：两个折叠块都按块处理，EOL 连接，不产生多余空行。
{
    const plan = planFoldAwareClipboard({
        selections: [sel(6, 1, 6, 1), sel(2, 1, 2, 1)],
        hiddenAreas,
        model,
    });
    assert.ok(plan);
    assert.equal(plan.copyText, 'def a():\n    x = 1\n    y = 2\ndef b():\n    z = 3\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[2, 1, 5, 1], [6, 1, 8, 1]]);
}

// 右键菜单：空光标 + 折叠块混合时，非折叠行也按整行处理。
{
    const plan = planFoldAwareClipboard({
        selections: [sel(1, 1, 1, 1), sel(2, 1, 2, 1)],
        hiddenAreas,
        model,
        forceLineSelections: true,
    });
    assert.ok(plan);
    assert.equal(plan.copyText, 'import os\ndef a():\n    x = 1\n    y = 2\n');
    assert.deepEqual(plan.deleteRanges.map(rangeOf), [[1, 1, 5, 1]]);
}

console.log('All Monaco fold clipboard tests passed.');
