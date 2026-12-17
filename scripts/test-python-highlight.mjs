// Lightweight regression test for the custom Python Monarch grammar.
// It simulates the small state-transition subset used by the tokenizer:
// regex matching, includes, state push/pop and popall.
import assert from 'node:assert/strict';
import { pythonLanguage } from '../src/services/pythonLanguage.js';

const tokenizer = pythonLanguage.tokenizer;

function expandRules(stateName, visited = new Set()) {
    if (visited.has(stateName)) return [];
    visited.add(stateName);
    const rules = tokenizer[stateName] || [];
    const out = [];
    for (const rule of rules) {
        if (!rule || typeof rule !== 'object') continue;
        if (rule.include) {
            const target = String(rule.include).replace(/^@/, '');
            out.push(...expandRules(target, new Set(visited)));
        } else if (Array.isArray(rule)) {
            out.push(rule);
        }
    }
    return out;
}

const ruleCache = new Map();
function rulesFor(stateName) {
    if (!ruleCache.has(stateName)) ruleCache.set(stateName, expandRules(stateName));
    return ruleCache.get(stateName);
}

function applyAction(stack, action) {
    if (!action) return;
    if (action === '@popall') {
        stack.length = 0;
        stack.push('root');
        return;
    }
    if (action === '@pop') {
        if (stack.length > 1) stack.pop();
        return;
    }
    if (action === '@push') {
        stack.push(stack[stack.length - 1]);
        return;
    }
    if (typeof action === 'string' && action.startsWith('@')) {
        const target = action.slice(1);
        if (target === 'brackets') return;
        if (target && target !== 'push') stack.push(target);
    }
}

function tokenizeLine(line, stack) {
    let pos = 0;
    const tokens = [];
    let guard = 0;
    while (pos < line.length) {
        if (++guard > 10000) throw new Error('tokenizer loop');
        const state = stack[stack.length - 1];
        const rules = rulesFor(state);
        let matched = false;
        for (const rule of rules) {
            const [regex, action, nextState] = rule;
            const remaining = line.slice(pos);
            const match = regex.exec(remaining);
            if (!match || match.index !== 0) continue;
            matched = true;
            const raw = match[0];
            const currentState = stack[stack.length - 1];
            tokens.push({
                text: raw,
                state: currentState,
                token: typeof action === 'string' ? action : 'plain',
            });
            if (nextState) applyAction(stack, nextState);
            pos += Math.max(1, raw.length);
            break;
        }
        if (!matched) {
            tokens.push({ text: line[pos], state, token: 'plain' });
            pos += 1;
        }
    }
    return tokens;
}

function tokenize(lines) {
    const stack = ['root'];
    const result = [];
    for (const line of lines) {
        result.push(tokenizeLine(line, stack));
    }
    return { stack, result };
}

function assertRootAfter(lines, label) {
    const { stack } = tokenize(lines);
    assert.deepEqual(stack, ['root'], `${label}: tokenizer did not return to root`);
}

assertRootAfter([
    "x = f'''#!/bin/bash",
    '#SBATCH --job-name=demo',
    "'''",
    'print("after")',
], 'multiline f-single');

const fSingle = tokenize([
    "x = f'''{data[\"key\"]} and {{literal}}",
    "'''",
    'print("after")',
]);
assert.equal(fSingle.result[2].find((t) => t.text === 'print')?.token === 'string', false, 'print after f-single must not be string');
const expressionTokens = fSingle.result[0].filter((t) => String(t.state).startsWith('fExpr'));
assert.ok(expressionTokens.some((t) => t.text.includes('data')), 'f-string expression should be tokenized separately');
assert.ok(expressionTokens.some((t) => t.text.includes('key')), 'nested quotes inside f-string expression should not close outer string');
assert.ok(fSingle.result[0].some((t) => t.text.includes('{{')), 'double braces should be treated as string');

assertRootAfter([
    "x = rf'''raw {value}",
    "'''",
    'print("after")',
], 'rf triple');

assertRootAfter([
    'x = f"""value {data["key"]}',
    '"""',
    'print("after")',
], 'f-double nested quotes');

assertRootAfter([
    'x = f"""',
    'value: {item["name"]}',
    '"""',
    'print("after")',
], 'multiline f-double');

assertRootAfter([
    "x = r'''raw text",
    "with ' single quote",
    "'''",
    'print("after")',
], 'r triple');

assertRootAfter([
    'x = b"""bytes',
    'content',
    '"""',
    'print("after")',
], 'b triple');

assertRootAfter([
    "x = '''plain",
    'docstring',
    "'''",
    'print("after")',
], 'plain triple');

assertRootAfter([
    "x = f'{name}'",
    'print("after")',
], 'single-line f-string');

assertRootAfter([
    "x = 'single quoted'",
    'print("after")',
], 'single quoted');

// Escape sequences must get their own token type so the editor theme can
// color them differently from the rest of the string (like ACE's Python mode).
const normalEscapes = tokenize(['x = "a\\nb\\r\\t\\\\c\\x41"']).result[0];
assert.ok(
    normalEscapes.some((t) => t.text === '\\n' && t.token === 'constant.character.escape'),
    'normal string escape should be constant.character.escape',
);
assert.ok(
    normalEscapes.some((t) => t.text === 'a' && t.token === 'string'),
    'normal string text should stay string',
);

const docEscapes = tokenize(["x = '''a\\nb'''"]).result[0];
assert.ok(
    docEscapes.some((t) => t.text === '\\n' && t.token === 'constant.character.escape'),
    'triple-quoted string escape should be constant.character.escape',
);

const fEscapes = tokenize(['x = f"v={x}\\n{LIRSAT1[1]}"']).result[0];
assert.ok(
    fEscapes.some((t) => t.text === '\\n' && t.token === 'constant.character.escape'),
    'f-string escape should be constant.character.escape',
);

const fTripleEscapes = tokenize(["x = f'''a\\nb'''"]).result[0];
assert.ok(
    fTripleEscapes.some((t) => t.text === '\\n' && t.token === 'constant.character.escape'),
    'f-triple escape should be constant.character.escape',
);

const rawTriple = tokenize(["x = r'''a\\nb'''"]).result[0];
assert.ok(
    !rawTriple.some((t) => t.token === 'constant.character.escape'),
    'raw triple string must not color backslashes as escapes',
);

const rawSingle = tokenize(['x = r"a\\nb"']).result[0];
assert.ok(
    !rawSingle.some((t) => t.token === 'constant.character.escape'),
    'raw single string must not color backslashes as escapes',
);

console.log('python highlight tests passed');
