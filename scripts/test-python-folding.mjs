import assert from 'node:assert/strict';
import { conf as pythonConf } from '../src/services/pythonGrammar.js';
import {
    computePythonFoldingRanges,
    registerPythonFoldingProvider,
} from '../src/services/pythonFoldingProvider.js';

function computeIndentLevel(line, tabSize) {
    let indent = 0;
    let i = 0;
    while (i < line.length) {
        const code = line.charCodeAt(i);
        if (code === 32) indent++;
        else if (code === 9) indent = indent - (indent % tabSize) + tabSize;
        else break;
        i++;
    }
    return i === line.length ? -1 : indent;
}

// Reference copy of Monaco's IndentRangeProvider algorithm, used to make sure
// ordinary Python files fold exactly like before.
function computeReferenceRanges(lines, tabSize = 4) {
    const markers = pythonConf.folding?.markers || {};
    const offSide = pythonConf.folding?.offSide !== false;
    const ranges = [];
    const previousRegions = [{ indent: -1, endAbove: lines.length + 1, line: lines.length + 1 }];

    for (let row = lines.length; row > 0; row--) {
        const indent = computeIndentLevel(lines[row - 1], tabSize);
        let previous = previousRegions[previousRegions.length - 1];
        if (indent === -1) {
            if (offSide) previous.endAbove = row;
            continue;
        }
        let isStartMatch = false;
        let isEndMatch = false;
        if (markers.start) {
            markers.start.lastIndex = 0;
            isStartMatch = markers.start.test(lines[row - 1]);
        }
        if (!isStartMatch && markers.end) {
            markers.end.lastIndex = 0;
            isEndMatch = markers.end.test(lines[row - 1]);
        }
        if (isStartMatch || isEndMatch) {
            if (isStartMatch) {
                let i = previousRegions.length - 1;
                while (i > 0 && previousRegions[i].indent !== -2) i--;
                if (i > 0) {
                    previousRegions.length = i + 1;
                    previous = previousRegions[i];
                    ranges.push({ start: row, end: previous.line });
                    previous.line = row;
                    previous.indent = indent;
                    previous.endAbove = row;
                    continue;
                }
            } else {
                previousRegions.push({ indent: -2, endAbove: row, line: row });
                continue;
            }
        }
        if (previous.indent > indent) {
            do {
                previousRegions.pop();
                previous = previousRegions[previousRegions.length - 1];
            } while (previous.indent > indent);
            const endLineNumber = previous.endAbove - 1;
            if (endLineNumber - row >= 1) ranges.push({ start: row, end: endLineNumber });
        }
        if (previous.indent === indent) previous.endAbove = row;
        else previousRegions.push({ indent, endAbove: row, line: row });
    }
    return ranges.reverse();
}

function check(label, lines, expected, tabSize = 4) {
    const actual = computePythonFoldingRanges(lines, tabSize);
    assert.deepEqual(actual, expected, `${label}\nactual: ${JSON.stringify(actual)}\nexpected: ${JSON.stringify(expected)}`);
    console.log(`PASS ${label}`);
}

function checkParity(label, lines, tabSize = 4) {
    const actual = computePythonFoldingRanges(lines, tabSize);
    const expected = computeReferenceRanges(lines, tabSize);
    assert.deepEqual(actual, expected, `${label}\nactual: ${JSON.stringify(actual)}\nreference: ${JSON.stringify(expected)}`);
    console.log(`PASS ${label} (parity)`);
}

checkParity('ordinary nested blocks + blank lines', [
    'def f():',
    '    if x:',
    '        a = 1',
    '',
    '    b = 2',
    'c = 3',
]);

checkParity('if / elif / else', [
    'if a:',
    '    x = 1',
    'elif b:',
    '    x = 2',
    'else:',
    '    x = 3',
    'done()',
]);

checkParity('tab indentation', [
    'def f():',
    '\tif x:',
    '\t\ta = 1',
    '\tb = 2',
    'c = 3',
], 4);

checkParity('region markers', [
    '#region A',
    'x = 1',
    'if y:',
    '    z = 2',
    '#endregion',
    'done()',
]);

checkParity('single-line strings and comments containing triple quotes', [
    'x = "\'\'\'"',
    '# """',
    'if z:',
    '    a = 1',
    'done()',
]);

check('triple-quoted content at column 0 stays inside if', [
    'if argv1 == "stepall":',
    '    r = """',
    'library(ggplot2)',
    'library(dplyr)',
    '"""',
    '    after = 1',
    'done = 2',
], [{ start: 1, end: 6 }]);

check('triple-quoted content ending the if block', [
    'if x:',
    '    s = """',
    'column zero text',
    '"""',
    'done()',
], [{ start: 1, end: 4 }]);

check('nested block after a triple-quoted string', [
    'if x:',
    '    s = """',
    'column zero text',
    '"""',
    '    if y:',
    '        z = 1',
    'done()',
], [{ start: 1, end: 6 }, { start: 5, end: 6 }]);

check('raw and f-string triple quotes', [
    'if x:',
    '    s = rf"""',
    'column zero text',
    '"""',
    '    y = 1',
    'done()',
], [{ start: 1, end: 5 }]);

check('triple-quoted content with a blank column-zero line', [
    'if x:',
    '    s = """',
    'line',
    '',
    'more',
    '"""',
    'done()',
], [{ start: 1, end: 6 }]);

check('region marker text inside a triple-quoted string is ignored', [
    'if x:',
    '    s = """',
    '#region fake',
    '"""',
    'done()',
], [{ start: 1, end: 4 }]);

check('backslash-continued single-line string', [
    'if x:',
    '    s = "abc\\',
    'def"',
    '    y = 1',
    'done()',
], [{ start: 1, end: 4 }]);

check('column-zero list items and list folding', [
    'if os.path.exists("./samples_satellite/14_chr_image/15_ChrXX") == False:',
    '    used_samples = [',
    '"Baimunage_hap1",',
    '"Baimunage_hap2",',
    '"BlackMonukka_hap1",',
    ']',
    '    after = 1',
    'done()',
], [{ start: 1, end: 7 }, { start: 2, end: 6 }]);

check('numeric column-zero list items', [
    'if x:',
    '    nums = [',
    '1,',
    '2,',
    ']',
    '    y = 1',
    'done()',
], [{ start: 1, end: 6 }, { start: 2, end: 5 }]);

check('column-zero dict items', [
    'if x:',
    '    data = {',
    '"a": 1,',
    '"b": 2,',
    '}',
    'done()',
], [{ start: 1, end: 5 }, { start: 2, end: 5 }]);

check('column-zero parenthesized continuation without bracket fold', [
    'if x:',
    '    foo(',
    '1,',
    '2,',
    ')',
    '    y = 1',
    'done()',
], [{ start: 1, end: 6 }]);

check('nested list folding', [
    'data = [',
    '    [',
    '1,',
    '    ],',
    ']',
    'done()',
], [{ start: 1, end: 5 }, { start: 2, end: 4 }]);

checkParity('brackets inside strings do not affect folding', [
    'if x:',
    '    s = "[[[{{{",',
    '    t = "]]]}}}"',
    '    y = 1',
    'done()',
]);

// Provider registration + model cache.
globalThis.window = {};
{
    let registered = null;
    let registrations = 0;
    let version = 1;
    let lines = ['if x:', '    a = 1', 'done()'];
    const model = {
        getLanguageId: () => 'python',
        getOptions: () => ({ tabSize: 4 }),
        getVersionId: () => version,
        getLinesContent: () => lines,
    };
    const monaco = {
        languages: {
            registerFoldingRangeProvider(selector, provider) {
                registrations++;
                registered = { selector, provider };
                return { dispose() {} };
            },
        },
    };

    const disposable = registerPythonFoldingProvider(monaco);
    assert.ok(disposable);
    assert.equal(registrations, 1);
    assert.equal(registered.selector, 'python');
    assert.deepEqual(
        registered.provider.provideFoldingRanges(model, {}, { isCancellationRequested: false }),
        [{ start: 1, end: 2 }]
    );

    // Same model version reuses the cache; a new version recomputes.
    lines = ['if x:', '    s = """', 'column zero', '"""', 'done()'];
    version = 2;
    assert.deepEqual(
        registered.provider.provideFoldingRanges(model, {}, { isCancellationRequested: false }),
        [{ start: 1, end: 4 }]
    );
    assert.equal(registerPythonFoldingProvider(monaco), disposable);
    assert.equal(registrations, 1);

    const otherLanguageModel = { ...model, getLanguageId: () => 'r' };
    assert.equal(registered.provider.provideFoldingRanges(otherLanguageModel, {}, {}), null);
    console.log('PASS provider registration and model cache');
}

console.log('All Python folding tests passed.');
