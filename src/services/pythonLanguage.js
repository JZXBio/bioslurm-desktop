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

function patchPythonTokenizer() {
    const tokenizer = pythonLanguage?.tokenizer;
    if (!tokenizer) return;
    const existingStrings = Array.isArray(tokenizer.strings) ? tokenizer.strings : [];
    tokenizer.strings = [
        ...F_TRIPLE_SINGLE,
        ...F_TRIPLE_DOUBLE,
        ...RAW_TRIPLE,
        ...existingStrings,
    ];

    // 多行 f-string：字符串状态一直保持到对应三引号。
    tokenizer.fDocStringSingle = [
        [/[^'\\{}]+/, 'string'],
        [/\\./, 'string'],
        [/\{\{/, 'string'],
        [/\}\}/, 'string'],
        [/\{/, 'string.escape', '@fExpr'],
        [/'''/, 'string', '@popall'],
        [/'/, 'string'],
    ];
    tokenizer.fDocStringDouble = [
        [/[^"\\{}]+/, 'string'],
        [/\\./, 'string'],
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
        [/\\./, 'string'],
        [/"/, 'string', '@pop'],
    ];
    tokenizer.fExprSglString = [
        [/[^'\\]+/, 'string'],
        [/\\./, 'string'],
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
}

patchPythonTokenizer();

export function applyPythonTokenizerOverride(monaco) {
    try {
        // Force the patched grammar to be used even when Monaco's lazy Python
        // loader runs later. The factory replaces the built-in factory.
        monaco?.languages?.registerTokensProviderFactory?.('python', {
            create: async () => pythonLanguage,
        });
        monaco?.languages?.setMonarchTokensProvider?.('python', pythonLanguage);
        monaco?.languages?.setLanguageConfiguration?.('python', pythonConf);
    } catch (error) {
        console.warn('Python tokenizer override failed:', error);
    }
}

export { pythonLanguage };
