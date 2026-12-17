// Derived from monaco-editor@0.56.0 Python language definition (MIT License).
// Kept in-project so the tokenizer patch does not depend on Monaco internal paths.
const conf = {
  comments: {
    lineComment: "#",
    blockComment: ["'''", "'''"]
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"]
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"', notIn: ["string"] },
    { open: "'", close: "'", notIn: ["string", "comment"] }
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"' },
    { open: "'", close: "'" }
  ],
  onEnterRules: [
    {
      beforeText: new RegExp(
        "^\\s*(?:def|class|for|if|elif|else|while|try|with|finally|except|async|match|case).*?:\\s*$"
      ),
      action: { indentAction: 1 }
    }
  ],
  folding: {
    offSide: true,
    markers: {
      start: new RegExp("^\\s*#region\\b"),
      end: new RegExp("^\\s*#endregion\\b")
    }
  }
};
const language = {
  defaultToken: "",
  tokenPostfix: ".python",
  keywords: [
    // This section is the result of running
    // `import keyword; for k in sorted(keyword.kwlist + keyword.softkwlist): print("  '" + k + "',")`
    // in a Python REPL,
    // though note that the output from Python 3 is not a strict superset of the
    // output from Python 2.
    "False",
    // promoted to keyword.kwlist in Python 3
    "None",
    // promoted to keyword.kwlist in Python 3
    "True",
    // promoted to keyword.kwlist in Python 3
    "_",
    // new in Python 3.10
    "and",
    "as",
    "assert",
    "async",
    // new in Python 3
    "await",
    // new in Python 3
    "break",
    "case",
    // new in Python 3.10
    "class",
    "continue",
    "def",
    "del",
    "elif",
    "else",
    "except",
    "exec",
    // Python 2, but not 3.
    "finally",
    "for",
    "from",
    "global",
    "if",
    "import",
    "in",
    "is",
    "lambda",
    "match",
    // new in Python 3.10
    "nonlocal",
    // new in Python 3
    "not",
    "or",
    "pass",
    "print",
    // Python 2, but not 3.
    "raise",
    "return",
    "try",
    "type",
    // new in Python 3.12
    "while",
    "with",
    "yield",
    "int",
    "float",
    "long",
    "complex",
    "hex",
    "abs",
    "all",
    "any",
    "apply",
    "basestring",
    "bin",
    "bool",
    "buffer",
    "bytearray",
    "callable",
    "chr",
    "classmethod",
    "cmp",
    "coerce",
    "compile",
    "complex",
    "delattr",
    "dict",
    "dir",
    "divmod",
    "enumerate",
    "eval",
    "execfile",
    "file",
    "filter",
    "format",
    "frozenset",
    "getattr",
    "globals",
    "hasattr",
    "hash",
    "help",
    "id",
    "input",
    "intern",
    "isinstance",
    "issubclass",
    "iter",
    "len",
    "locals",
    "list",
    "map",
    "max",
    "memoryview",
    "min",
    "next",
    "object",
    "oct",
    "open",
    "ord",
    "pow",
    "print",
    "property",
    "reversed",
    "range",
    "raw_input",
    "reduce",
    "reload",
    "repr",
    "reversed",
    "round",
    "self",
    "set",
    "setattr",
    "slice",
    "sorted",
    "staticmethod",
    "str",
    "sum",
    "super",
    "tuple",
    "type",
    "unichr",
    "unicode",
    "vars",
    "xrange",
    "zip",
    "__dict__",
    "__methods__",
    "__members__",
    "__class__",
    "__bases__",
    "__name__",
    "__mro__",
    "__subclasses__",
    "__init__",
    "__import__"
  ],
  brackets: [
    { open: "{", close: "}", token: "delimiter.curly" },
    { open: "[", close: "]", token: "delimiter.bracket" },
    { open: "(", close: ")", token: "delimiter.parenthesis" }
  ],
  tokenizer: {
    root: [
      { include: "@whitespace" },
      { include: "@numbers" },
      { include: "@strings" },
      [/[,:;]/, "delimiter"],
      [/[{}\[\]()]/, "@brackets"],
      [/@[a-zA-Z_]\w*/, "tag"],

      // Method/attribute access: f.write(...), os.path.exists(...)
      [/(\.)([a-zA-Z_]\w*)(?=\s*\()/, ["delimiter", "support.function"]],
      [/(\.)([a-zA-Z_]\w*)/, ["delimiter", "variable.other.property"]],

      // Function and class definition names
      [/(\bdef)(\s+)([a-zA-Z_]\w*)/, ["keyword", "white", "entity.name.function"]],
      [/(\bclass)(\s+)([a-zA-Z_]\w*)/, ["keyword", "white", "entity.name.class"]],

      [/\b(True|False|None)\b/, "constant.language"],
      [/[A-Z][A-Za-z0-9_]*/, "type"],

      [/\bsubprocess\b/, "module.subprocess"],

      // Function call names
      [
        /[a-zA-Z_]\w*(?=\s*\()/,
        {
          cases: {
            "@controlKeywords": "keyword.control",
            "@keywords": "keyword",
            "@builtinFunctions": "support.function",
            "@default": "support.function"
          }
        }
      ],

      // Operators
      [/[=!<>+\-*/%&|^~]+/, "keyword.operator"],
      [/\./, "delimiter"],

      [
        /[a-zA-Z_]\w*/,
        {
          cases: {
            "@controlKeywords": "keyword.control",
            "@modules": "namespace",
            "@builtinFunctions": "support.function",
            "@keywords": "keyword",
            "@default": "variable"
          }
        }
      ]
    ],
    // Deal with white space, including single and multi-line comments
    whitespace: [
      [/\s+/, "white"],
      [/(^#.*$)/, "comment"],
      [/'''/, "string", "@endDocString"],
      [/"""/, "string", "@endDblDocString"]
    ],
    endDocString: [
      [/[^'\\]+/, "string"],
      [/\\./, "constant.character.escape"],
      [/'''/, "string", "@popall"],
      [/'/, "string"]
    ],
    endDblDocString: [
      [/[^"\\]+/, "string"],
      [/\\./, "constant.character.escape"],
      [/"""/, "string", "@popall"],
      [/"/, "string"]
    ],
    // Recognize hex, negatives, decimals, imaginaries, longs, and scientific notation
    numbers: [
      [/-?0x([abcdef]|[ABCDEF]|\d)+[lL]?/, "number.hex"],
      [/-?(\d*\.)?\d+([eE][+\-]?\d+)?[jJ]?[lL]?/, "number"]
    ],
    // Recognize strings, including those broken across lines with \ (but not without)
    strings: [
      [/'$/, "string.escape", "@popall"],
      [/f'{1,3}/, "string.escape", "@fStringBody"],
      [/'/, "string.escape", "@stringBody"],
      [/"$/, "string.escape", "@popall"],
      [/f"{1,3}/, "string.escape", "@fDblStringBody"],
      [/"/, "string.escape", "@dblStringBody"]
    ],
    fStringBody: [
      [/[^\\'\{\}]+$/, "string", "@popall"],
      [/[^\\'\{\}]+/, "string"],
      [/\{[^\}':!=]+/, "identifier", "@fStringDetail"],
      [/\\./, "constant.character.escape"],
      [/'/, "string.escape", "@popall"],
      [/\\$/, "string"]
    ],
    stringBody: [
      [/[^\\']+$/, "string", "@popall"],
      [/[^\\']+/, "string"],
      [/\\./, "constant.character.escape"],
      [/'/, "string.escape", "@popall"],
      [/\\$/, "string"]
    ],
    fDblStringBody: [
      [/[^\\"\{\}]+$/, "string", "@popall"],
      [/[^\\"\{\}]+/, "string"],
      [/\{[^\}':!=]+/, "identifier", "@fStringDetail"],
      [/\\./, "constant.character.escape"],
      [/"/, "string.escape", "@popall"],
      [/\\$/, "string"]
    ],
    dblStringBody: [
      [/[^\\"]+$/, "string", "@popall"],
      [/[^\\"]+/, "string"],
      [/\\./, "constant.character.escape"],
      [/"/, "string.escape", "@popall"],
      [/\\$/, "string"]
    ],
    fStringDetail: [
      [/[:][^}]+/, "string"],
      [/[!][ars]/, "string"],
      // only !a, !r, !s are supported by f-strings: https://docs.python.org/3/tutorial/inputoutput.html#formatted-string-literals
      [/=/, "string"],
      [/\}/, "identifier", "@pop"]
    ]
  }
};

// Control-flow keywords use VS Code Dark+ purple (keyword.control) rather
// than the plain blue keyword color used by def/class.
language.controlKeywords = [
  'if','elif','else','for','while','try','except','finally','with','as',
  'return','yield','break','continue','pass','raise','assert','import','from',
  'global','nonlocal','lambda','async','await','in','is','not','and','or','match','case',
];

// Common Python modules: color as namespace so they differ from ordinary variables.
language.modules = [
  'os','sys','re','json','math','time','timeit','datetime','subprocess','csv','shutil','glob',
  'argparse','logging','collections','itertools','functools','pathlib','tempfile','random',
  'statistics','hashlib','base64','pickle','struct','io','codecs','locale','getpass','platform',
  'socket','urllib','requests','numpy','pandas','scipy','matplotlib','Bio','pysam','gzip',
  'tarfile','zipfile','sqlite3','yaml','psutil','tqdm','typing','dataclasses','asyncio',
  'multiprocessing','threading','ctypes','inspect','traceback','warnings','unittest','pytest',
];

// Split Python builtins from reserved keywords so the Monarch fallback can
// render them as support.function instead of keyword.
{
  const builtinStart = language.keywords.indexOf('int');
  if (builtinStart > 0) {
    language.builtinFunctions = language.keywords.slice(builtinStart);
    language.keywords = language.keywords.slice(0, builtinStart);
  }
}

export { conf, language };
