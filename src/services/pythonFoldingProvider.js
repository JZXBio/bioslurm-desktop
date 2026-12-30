// Python folding for Monaco that follows the indentation rules, but keeps
// blocks open while scanning inside multi-line strings or open brackets
// (the same idea as ACE's Python fold mode: a dedented line whose first token
// is part of a string, or an implicit continuation inside brackets, must not
// close the enclosing Python block). Multi-line lists/dicts also get a
// bracket folding range.
import { conf as pythonConf } from './pythonGrammar.js';

const STATE_NORMAL = 0;
const STATE_SINGLE = 1;
const STATE_DOUBLE = 2;
const STATE_TRIPLE_SINGLE = 3;
const STATE_TRIPLE_DOUBLE = 4;

function computeIndentLevel(line, tabSize) {
    let indent = 0;
    let i = 0;
    const len = line.length;
    while (i < len) {
        const chCode = line.charCodeAt(i);
        if (chCode === 32) {
            indent++;
        } else if (chCode === 9) {
            indent = indent - (indent % tabSize) + tabSize;
        } else {
            break;
        }
        i++;
    }
    if (i === len) return -1; // whitespace-only line
    return indent;
}

function isTripleQuoteAt(line, index, quote) {
    return line.charCodeAt(index) === quote.charCodeAt(0)
        && line.charCodeAt(index + 1) === quote.charCodeAt(0)
        && line.charCodeAt(index + 2) === quote.charCodeAt(0);
}

/**
 * Advance the lightweight scanner by one line.
 *
 * It tracks the information needed for folding only: string spans, implicit
 * line continuations inside brackets, and matching brackets for list/dict
 * folding. It intentionally does not try to be a full Python parser.
 */
function scanLine(line, row, state, rawIndent, baseIndent, bracketStack, bracketBaseIndent, bracketRanges) {
    let current = state;
    let base = baseIndent;
    let bracketBase = bracketBaseIndent;
    let continued = false;
    let lastCodeChar = '';
    let lastCodePos = -1;
    let i = 0;
    const length = line.length;

    while (i < length) {
        const ch = line[i];

        if (current === STATE_NORMAL) {
            if (ch === '#') break;
            if (ch === "'" || ch === '"') {
                lastCodeChar = ch;
                lastCodePos = i;
                if (isTripleQuoteAt(line, i, ch)) {
                    if (rawIndent >= 0) base = rawIndent;
                    current = ch === "'" ? STATE_TRIPLE_SINGLE : STATE_TRIPLE_DOUBLE;
                    i += 3;
                } else {
                    if (rawIndent >= 0) base = rawIndent;
                    current = ch === "'" ? STATE_SINGLE : STATE_DOUBLE;
                    i += 1;
                }
                continue;
            }
            if (ch === '(' || ch === '[' || ch === '{') {
                lastCodeChar = ch;
                lastCodePos = i;
                if (bracketStack.length === 0) {
                    bracketBase = rawIndent >= 0 ? rawIndent : 0;
                }
                bracketStack.push({ char: ch, row, col: i, foldCandidate: false });
                i += 1;
                continue;
            }
            if (ch === ')' || ch === ']' || ch === '}') {
                lastCodeChar = ch;
                lastCodePos = i;
                const open = ch === ')' ? '(' : (ch === ']' ? '[' : '{');
                let matchIndex = bracketStack.length - 1;
                while (matchIndex >= 0 && bracketStack[matchIndex].char !== open) {
                    matchIndex--;
                }
                if (matchIndex >= 0) {
                    const entry = bracketStack[matchIndex];
                    bracketStack.splice(matchIndex);
                    if (
                        entry.foldCandidate
                        && (entry.char === '[' || entry.char === '{')
                        && row > entry.row
                    ) {
                        bracketRanges.push({ start: entry.row, end: row });
                    }
                    if (bracketStack.length === 0) bracketBase = 0;
                }
                i += 1;
                continue;
            }
            if (ch === '\\') {
                lastCodeChar = ch;
                lastCodePos = i;
                i += 2;
                continue;
            }
            if (ch !== ' ' && ch !== '\t') {
                lastCodeChar = ch;
                lastCodePos = i;
            }
            i += 1;
            continue;
        }

        if (current === STATE_SINGLE || current === STATE_DOUBLE) {
            const quote = current === STATE_SINGLE ? "'" : '"';
            if (ch === '\\') {
                if (i === length - 1) {
                    // Backslash-newline continues the same single-line string.
                    continued = true;
                    break;
                }
                i += 2;
                continue;
            }
            if (ch === quote) {
                current = STATE_NORMAL;
                lastCodeChar = ch;
                lastCodePos = i;
                i += 1;
                continue;
            }
            i += 1;
            continue;
        }

        // Inside a triple-quoted string: only the matching triple delimiter
        // (outside an escape) ends the string.
        const quote = current === STATE_TRIPLE_SINGLE ? "'" : '"';
        if (ch === '\\') {
            i += 2;
            continue;
        }
        if (ch === quote && isTripleQuoteAt(line, i, quote)) {
            current = STATE_NORMAL;
            lastCodeChar = quote;
            lastCodePos = i;
            i += 3;
            continue;
        }
        i += 1;
    }

    if ((current === STATE_SINGLE || current === STATE_DOUBLE) && !continued) {
        // Unterminated single-line string: do not poison the remainder of
        // the file while the user is still typing.
        current = STATE_NORMAL;
    }

    if (
        state === STATE_NORMAL
        && current === STATE_NORMAL
        && (lastCodeChar === '[' || lastCodeChar === '{')
        && line.slice(lastCodePos + 1).trim() === ''
    ) {
        const entry = bracketStack.find((item) => item.row === row && item.col === lastCodePos);
        if (entry) entry.foldCandidate = true;
    }

    return { state: current, baseIndent: base, bracketBaseIndent: bracketBase };
}

/**
 * Monaco's folding model requires ranges to be properly nested (or disjoint).
 * Endpoint-touching ranges are allowed in practice and are kept as-is (e.g. a
 * bracket range ending on the line where an indentation block starts).
 * Malformed Python while editing can produce ranges that partially overlap;
 * drop those crossings instead of handing an invalid region tree to Monaco.
 */
function dropCrossingRanges(sortedRanges) {
    const kept = [];
    const active = [];
    for (const range of sortedRanges) {
        if (!range || range.start < 1 || range.end <= range.start) continue;

        while (active.length > 0 && active[active.length - 1].end <= range.start) {
            active.pop();
        }

        if (active.length > 0) {
            const top = active[active.length - 1];
            // Same start: the earlier (longer, due to sort order) range wins.
            if (range.start === top.start) continue;
            // Starts inside the innermost active range but ends outside it.
            if (range.end > top.end) continue;
        }

        kept.push(range);
        active.push(range);
    }
    return kept;
}

/**
 * Compute Monaco-compatible folding ranges for Python lines.
 *
 * The indentation algorithm mirrors Monaco's IndentRangeProvider (including
 * offSide blank-line handling and #region markers), with one addition:
 * lines that begin inside a multi-line string or inside an open bracket use
 * the indentation of the line that opened it, so dedented string/list content
 * cannot close an outer Python block. Multi-line lists and dicts ending with
 * `[` / `{` also get a bracket folding range.
 */
export function computePythonFoldingRanges(lines, tabSize = 4) {
    if (!Array.isArray(lines) || lines.length === 0) return [];

    const lineCount = lines.length;
    const effectiveIndent = new Int32Array(lineCount + 1);
    const startsInString = new Uint8Array(lineCount + 1);
    const folding = pythonConf?.folding || {};
    const offSide = folding.offSide !== false;
    const markers = folding.markers || {};
    const tab = tabSize > 0 ? tabSize : 4;

    let state = STATE_NORMAL;
    let stringBaseIndent = 0;
    let bracketBaseIndent = 0;
    const bracketStack = [];
    const bracketRanges = [];

    for (let row = 1; row <= lineCount; row++) {
        const content = lines[row - 1] || '';
        const rawIndent = computeIndentLevel(content, tab);
        const startsInsideString = state !== STATE_NORMAL;
        const startsInsideBracket = bracketStack.length > 0;

        startsInString[row] = startsInsideString ? 1 : 0;
        if (startsInsideString) {
            effectiveIndent[row] = stringBaseIndent;
        } else if (startsInsideBracket) {
            effectiveIndent[row] = bracketBaseIndent;
        } else {
            effectiveIndent[row] = rawIndent;
        }

        const next = scanLine(
            content,
            row,
            state,
            rawIndent,
            stringBaseIndent,
            bracketStack,
            bracketBaseIndent,
            bracketRanges
        );
        state = next.state;
        stringBaseIndent = next.baseIndent;
        bracketBaseIndent = next.bracketBaseIndent;
    }

    const ranges = [];
    const previousRegions = [];
    previousRegions.push({ indent: -1, endAbove: lineCount + 1, line: lineCount + 1 });

    for (let row = lineCount; row > 0; row--) {
        const indent = effectiveIndent[row];
        let previous = previousRegions[previousRegions.length - 1];

        if (indent === -1) {
            if (offSide) previous.endAbove = row;
            continue;
        }

        let isStartMatch = false;
        let isEndMatch = false;
        if (!startsInString[row]) {
            const content = lines[row - 1] || '';
            if (markers.start) {
                markers.start.lastIndex = 0;
                isStartMatch = markers.start.test(content);
            }
            if (!isStartMatch && markers.end) {
                markers.end.lastIndex = 0;
                isEndMatch = markers.end.test(content);
            }
        }

        if (isStartMatch || isEndMatch) {
            if (isStartMatch) {
                let i = previousRegions.length - 1;
                while (i > 0 && previousRegions[i].indent !== -2) {
                    i--;
                }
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
            if (endLineNumber - row >= 1) {
                ranges.push({ start: row, end: endLineNumber });
            }
        }

        if (previous.indent === indent) {
            previous.endAbove = row;
        } else {
            previousRegions.push({ indent, endAbove: row, line: row });
        }
    }

    ranges.reverse();
    const allRanges = ranges.concat(bracketRanges);
    allRanges.sort((a, b) => (a.start - b.start) || (b.end - a.end));
    return dropCrossingRanges(allRanges);
}

const foldingCache = new WeakMap();
const REGISTERED_PROVIDER_KEY = '__bioslurmPythonFoldingProvider';

function computeFoldingRangesForModel(model) {
    const tabSize = model.getOptions?.().tabSize || 4;
    const version = model.getVersionId?.() ?? -1;
    const cached = foldingCache.get(model);
    if (cached && cached.version === version && cached.tabSize === tabSize) {
        return cached.ranges;
    }

    const lines = model.getLinesContent?.() || [];
    const ranges = computePythonFoldingRanges(lines, tabSize);
    foldingCache.set(model, { version, tabSize, ranges });
    return ranges;
}

/**
 * Register the Python folding provider once on a Monaco instance.
 */
export function registerPythonFoldingProvider(monaco) {
    if (!monaco?.languages?.registerFoldingRangeProvider) return null;
    if (typeof window !== 'undefined' && window[REGISTERED_PROVIDER_KEY]) {
        return window[REGISTERED_PROVIDER_KEY];
    }

    try {
        const disposable = monaco.languages.registerFoldingRangeProvider('python', {
            provideFoldingRanges(model, _context, token) {
                if (!model || model.getLanguageId?.() !== 'python') return null;
                if (token?.isCancellationRequested) return [];
                try {
                    return computeFoldingRangesForModel(model);
                } catch (error) {
                    console.warn('Python folding provider failed, falling back to indentation:', error);
                    return null;
                }
            },
        });
        if (typeof window !== 'undefined') {
            window[REGISTERED_PROVIDER_KEY] = disposable;
        }
        return disposable;
    } catch (error) {
        console.warn('Failed to register Python folding provider:', error);
        return null;
    }
}

if (import.meta.hot) {
    import.meta.hot.dispose(() => {
        if (typeof window === 'undefined') return;
        const disposable = window[REGISTERED_PROVIDER_KEY];
        try { disposable?.dispose?.(); } catch { /* ignore */ }
        delete window[REGISTERED_PROVIDER_KEY];
    });
}
