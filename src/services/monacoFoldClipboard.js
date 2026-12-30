// src/services/monacoFoldClipboard.js
//
// Monaco 折叠块的复制 / 剪切范围计算。
//
// 折叠后，隐藏行不属于可见选区：光标停在折叠标题行（或只选中标题行）时，
// 原生复制 / 剪切只会处理标题行。这里根据 ViewModel 的 hidden areas（隐藏行
// 范围）把选区扩展到整个折叠块，并给出：
//   - copyText:     写入剪贴板的文本
//   - deleteRanges: 剪切时要删除的范围（按行/块处理尾部换行）
//   - expanded:     是否真的扩展了折叠块（用于决定是否拦截原生快捷键）
//
// 该模块不依赖 DOM，便于单测。

function cmpPos(aLine, aCol, bLine, bCol) {
    return (aLine - bLine) || (aCol - bCol);
}

function cmpRange(a, b) {
    return cmpPos(a.startLineNumber, a.startColumn, b.startLineNumber, b.startColumn)
        || cmpPos(a.endLineNumber, a.endColumn, b.endLineNumber, b.endColumn);
}

function startsBeforeEnd(startLine, startColumn, range) {
    return cmpPos(startLine, startColumn, range.endLineNumber, range.endColumn) < 0;
}

function copyRange(range) {
    return {
        startLineNumber: range.startLineNumber,
        startColumn: range.startColumn,
        endLineNumber: range.endLineNumber,
        endColumn: range.endColumn,
    };
}

function mergeRange(a, b) {
    const end = cmpPos(b.endLineNumber, b.endColumn, a.endLineNumber, a.endColumn) > 0 ? b : a;
    return {
        startLineNumber: a.startLineNumber,
        startColumn: a.startColumn,
        endLineNumber: end.endLineNumber,
        endColumn: end.endColumn,
    };
}

// 合并互相重叠的条目；首尾相接（a.end === b.start）不算重叠。
function mergeEntries(entries) {
    const sorted = entries
        .map((entry) => ({ range: copyRange(entry.range), lineLike: !!entry.lineLike }))
        .sort((a, b) => cmpRange(a.range, b.range));
    const out = [];
    for (const entry of sorted) {
        const last = out[out.length - 1];
        if (last && startsBeforeEnd(entry.range.startLineNumber, entry.range.startColumn, last.range)) {
            last.range = mergeRange(last.range, entry.range);
            // 只有所有参与合并的选区都是整行语义时才保留整行语义。
            last.lineLike = last.lineLike && entry.lineLike;
        } else {
            out.push(entry);
        }
    }
    return out;
}

function mergeRanges(ranges) {
    const sorted = ranges.map(copyRange).sort(cmpRange);
    const out = [];
    for (const range of sorted) {
        const last = out[out.length - 1];
        // 删除时，首尾相接的区间等价于合并后的区间，可以顺手合并。
        if (last && cmpPos(range.startLineNumber, range.startColumn, last.endLineNumber, last.endColumn) <= 0) {
            out[out.length - 1] = mergeRange(last, range);
        } else {
            out.push(range);
        }
    }
    return out;
}

/**
 * 将 ViewModel 的 hidden areas 合并成“折叠块”：
 *   header = 首个隐藏行的上一行（折叠箭头所在行），end = 隐藏范围最后一行。
 * 相邻/嵌套的 hidden areas 会合并成同一个块（折叠全部时常见）。
 */
export function getFoldedBlocks(hiddenAreas) {
    const items = (Array.isArray(hiddenAreas) ? hiddenAreas : [])
        .map((area) => ({
            header: (area?.startLineNumber ?? 0) - 1,
            end: area?.endLineNumber ?? 0,
        }))
        .filter((block) => block.header >= 1 && block.end > block.header)
        .sort((a, b) => (a.header - b.header) || (b.end - a.end));

    const blocks = [];
    for (const item of items) {
        const last = blocks[blocks.length - 1];
        if (last && item.header <= last.end) {
            if (item.end > last.end) last.end = item.end;
        } else if (!last || item.header > last.header) {
            blocks.push({ header: item.header, end: item.end });
        }
    }
    return blocks;
}

function isSelectionEmpty(sel) {
    return sel.startLineNumber === sel.endLineNumber && sel.startColumn === sel.endColumn;
}

function findFoldBlockForSelection(blocks, selection, model) {
    const { startLineNumber: sL, endLineNumber: eL, endColumn: eC } = selection;
    for (const block of blocks) {
        if (sL > block.header || eL < block.header || eL > block.end) continue;
        if (eL === block.header) {
            // 选中到折叠标题行末尾（从标题行内或更早的行开始），才视为选中该块。
            if (eC === model.getLineMaxColumn(block.header)) return block;
        } else if (eL < block.end || eC < model.getLineMaxColumn(block.end)) {
            // 选区结束在隐藏区域内（正常情况下 Monaco 会调整到标题行末尾）。
            return block;
        }
    }
    return null;
}

/**
 * @param {object} params
 * @param {Array} params.selections   editor.getSelections()
 * @param {Array} params.hiddenAreas  editor._getViewModel().getHiddenAreas()
 * @param {object} params.model       Monaco text model
 * @param {boolean} [params.forceLineSelections]
 *        为 true 时，非折叠行上的空光标也按“整行复制/剪切”处理（右键菜单用）。
 *        快捷键路径保持 false，普通情况交给 Monaco 原生处理。
 * @returns {{ copyText: string, deleteRanges: Array, expanded: boolean } | null}
 */
export function planFoldAwareClipboard({ selections, hiddenAreas, model, forceLineSelections = false }) {
    if (!model || !Array.isArray(selections) || selections.length === 0) return null;

    const blocks = getFoldedBlocks(hiddenAreas);
    const lineCount = model.getLineCount();
    const eol = model.getEOL ? model.getEOL() : '\n';
    const entries = [];
    let expanded = false;
    let hasEmptySelection = false;

    for (const rawSel of selections) {
        if (!rawSel) continue;
        const sel = {
            startLineNumber: rawSel.startLineNumber,
            startColumn: rawSel.startColumn,
            endLineNumber: rawSel.endLineNumber,
            endColumn: rawSel.endColumn,
        };
        const empty = isSelectionEmpty(sel);
        if (empty) {
            hasEmptySelection = true;
            const block = blocks.find((b) => b.header === sel.startLineNumber);
            if (block) {
                entries.push({
                    range: {
                        startLineNumber: sel.startLineNumber,
                        startColumn: model.getLineMinColumn(sel.startLineNumber),
                        endLineNumber: block.end,
                        endColumn: model.getLineMaxColumn(block.end),
                    },
                    lineLike: true,
                });
                expanded = true;
            } else {
                entries.push({
                    range: {
                        startLineNumber: sel.startLineNumber,
                        startColumn: model.getLineMinColumn(sel.startLineNumber),
                        endLineNumber: sel.startLineNumber,
                        endColumn: model.getLineMaxColumn(sel.startLineNumber),
                    },
                    lineLike: true,
                });
            }
            continue;
        }

        const block = findFoldBlockForSelection(blocks, sel, model);
        if (block) {
            const wholeHeaderLine = sel.startLineNumber === block.header
                && sel.startColumn === model.getLineMinColumn(block.header)
                && sel.endLineNumber === block.header
                && sel.endColumn === model.getLineMaxColumn(block.header);
            entries.push({
                range: {
                    startLineNumber: sel.startLineNumber,
                    startColumn: sel.startColumn,
                    endLineNumber: block.end,
                    endColumn: model.getLineMaxColumn(block.end),
                },
                lineLike: wholeHeaderLine,
            });
            expanded = true;
        } else {
            entries.push({ range: copyRange(sel), lineLike: false });
        }
    }

    if (entries.length === 0) return null;
    if (!expanded && !(forceLineSelections && hasEmptySelection)) return null;

    const copyEntries = mergeEntries(entries);
    const endsAtLineEnd = (range) => range.endColumn === model.getLineMaxColumn(range.endLineNumber);

    const copyParts = copyEntries.map((entry) => model.getValueInRange(entry.range));
    // 整行/整块复制在末尾保留一个换行（与编辑器原生“复制整行”一致）；
    // 多光标时统一用 EOL 连接，避免出现多余空行。
    const lastCopyEntry = copyEntries[copyEntries.length - 1];
    const appendTrailingEol = lastCopyEntry.lineLike && endsAtLineEnd(lastCopyEntry.range);
    const copyText = copyParts.join(eol) + (appendTrailingEol ? eol : '');

    const rawDeletes = copyEntries.map((entry) => {
        const range = entry.range;
        if (entry.lineLike && endsAtLineEnd(range)) {
            if (range.endLineNumber < lineCount) {
                return {
                    startLineNumber: range.startLineNumber,
                    startColumn: model.getLineMinColumn(range.startLineNumber),
                    endLineNumber: range.endLineNumber + 1,
                    endColumn: 1,
                };
            }
            if (range.startLineNumber > 1) {
                // 文件最后一行/最后一块：向前吃掉上一行行尾换行，避免留下空行。
                return {
                    startLineNumber: range.startLineNumber - 1,
                    startColumn: model.getLineMaxColumn(range.startLineNumber - 1),
                    endLineNumber: range.endLineNumber,
                    endColumn: range.endColumn,
                };
            }
            return {
                startLineNumber: range.startLineNumber,
                startColumn: model.getLineMinColumn(range.startLineNumber),
                endLineNumber: range.endLineNumber,
                endColumn: range.endColumn,
            };
        }
        return copyRange(range);
    });

    return {
        copyText,
        deleteRanges: mergeRanges(rawDeletes),
        expanded,
    };
}
