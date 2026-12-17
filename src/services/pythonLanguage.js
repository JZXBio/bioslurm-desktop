// Monaco 0.56 的 Python grammar 对多行 f-string 处理不完整：
//   f'''...\n...''' 会在第一行末尾被错误 pop 出字符串状态。
// 这里使用项目内的 Python grammar，并补充多行 f-string、r/b/u 三引号前缀、
// 花括号表达式、转义和双花括号规则。
import { language as pythonLanguage, conf as pythonConf } from './pythonGrammar.js';

const F_TRIPLE_SINGLE = [
    [/[fF][rR]?'''/, 'string', '@fDocStringSingle'],
    [/[rR][fF]'''/, 'string', '@fDocStringSingle'],
];
const F_TRIPLE_DOUBLE = [
    [/[fF][rR]?"""/, 'string', '@fDocStringDouble'],
    [/[rR][fF]"""/, 'string', '@fDocStringDouble'],
];
const RAW_TRIPLE = [
    [/[rRbBuU]{1,2}'''/, 'string', '@rawDocStringSingle'],
    [/[rRbBuU]{1,2}"""/, 'string', '@rawDocStringDouble'],
];
const RAW_SINGLE = [
    [/[rR][bB]?'/, 'string', '@rawStringSingle'],
    [/[rR][bB]?"/, 'string', '@rawStringDouble'],
    [/[bB][rR]'/, 'string', '@rawStringSingle'],
    [/[bB][rR]"/, 'string', '@rawStringDouble'],
];

function patchPythonTokenizer() {
    const tokenizer = pythonLanguage?.tokenizer;
    if (!tokenizer) return;
    const existingStrings = Array.isArray(tokenizer.strings) ? tokenizer.strings : [];
    tokenizer.strings = [
        ...F_TRIPLE_SINGLE,
        ...F_TRIPLE_DOUBLE,
        ...RAW_TRIPLE,
        ...RAW_SINGLE,
        ...existingStrings,
    ];

    // 多行 f-string：字符串状态一直保持到对应三引号。
    tokenizer.fDocStringSingle = [
        [/[^'\\{}]+/, 'string'],
        [/\\./, 'constant.character.escape'],
        [/\{\{/, 'string'],
        [/\}\}/, 'string'],
        [/\{/, 'string.escape', '@fExpr'],
        [/'''/, 'string', '@popall'],
        [/'/, 'string'],
    ];
    tokenizer.fDocStringDouble = [
        [/[^"\\{}]+/, 'string'],
        [/\\./, 'constant.character.escape'],
        [/\{\{/, 'string'],
        [/\}\}/, 'string'],
        [/\{/, 'string.escape', '@fExpr'],
        [/"""/, 'string', '@popall'],
        [/"/, 'string'],
    ];

    // f-string 中的 {表达式}。嵌套花括号通过状态栈处理；
    // 表达式内的引号不会影响外层三引号。
    tokenizer.fExpr = [
        [/[^}"'{}]+/, 'identifier'],
        [/"/, 'string', '@fExprDblString'],
        [/'/, 'string', '@fExprSglString'],
        [/\{/, 'string.escape', '@push'],
        [/\}/, 'string.escape', '@pop'],
    ];
    tokenizer.fExprDblString = [
        [/[^"\\]+/, 'string'],
        [/\\./, 'constant.character.escape'],
        [/"/, 'string', '@pop'],
    ];
    tokenizer.fExprSglString = [
        [/[^'\\]+/, 'string'],
        [/\\./, 'constant.character.escape'],
        [/'/, 'string', '@pop'],
    ];

    // 普通 r''' / b''' / rb''' 三引号字符串。
    tokenizer.rawDocStringSingle = [
        [/[^']+/, 'string'],
        [/'''/, 'string', '@popall'],
        [/'/, 'string'],
    ];
    tokenizer.rawDocStringDouble = [
        [/[^"]+/, 'string'],
        [/"""/, 'string', '@popall'],
        [/"/, 'string'],
    ];

    // Raw single/double-quoted strings: backslashes are literal, so they must
    // not be highlighted as escape sequences.
    tokenizer.rawStringSingle = [
        [/[^']+$/, 'string', '@popall'],
        [/[^']+/, 'string'],
        [/'/, 'string', '@popall'],
    ];
    tokenizer.rawStringDouble = [
        [/[^"]+$/, 'string', '@popall'],
        [/[^"]+/, 'string'],
        [/"/, 'string', '@popall'],
    ];
}

patchPythonTokenizer();

export function applyPythonTokenizerOverride(monaco) {
    try {
        // Set a synchronous Monarch fallback first. Shiki is loaded async;
        // without this a newly opened Python file can render before the Shiki
        // provider is installed and stay unstyled until the editor is reloaded.
        monaco?.languages?.setMonarchTokensProvider?.('python', pythonLanguage);
        monaco?.languages?.setLanguageConfiguration?.('python', pythonConf);
    } catch (error) {
        console.warn('Python tokenizer override failed:', error);
    }
}

export { pythonLanguage };
