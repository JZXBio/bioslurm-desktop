const ANSI_RE = new RegExp('\\x1B\\[[0-?]*[ -/]*[@-~]', 'g'); // eslint-disable-line no-control-regex

export function collectFlowMainCommands(content, out = new Set()) {
    if (!content || typeof content !== 'object') return out;
    if (Array.isArray(content.tags)) {
        content.tags.forEach((tag) => {
            if (tag?.type === 'executor' && String(tag.text || '').trim()) {
                out.add(String(tag.text).trim());
            }
        });
    }
    if (Array.isArray(content.nodes)) {
        content.nodes.forEach((node) => collectFlowMainCommands(node?.snapshot, out));
    }
    if (Array.isArray(content.children)) {
        content.children.forEach((child) => collectFlowMainCommands(child?.snapshot || child, out));
    }
    return out;
}

export function stripAnsi(text) {
    return String(text || '').replace(ANSI_RE, '');
}

export function detectHelpHeadings(lines) {
    const known = /^(usage|options?|commands?|arguments?|flags?|parameters?|examples?|description|synopsis|notes?|environment|files?)\b/i;
    const candidates = [];
    (lines || []).forEach((line, index) => {
        const raw = line.trim();
        if (!raw || raw.length > 160) return;
        if (/^[-]/.test(raw)) return;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        const decorated = /^[*#=]{2,}\s+/.test(raw);
        const label = raw.replace(/^[*#=]+\s*/, '').replace(/[:：]\s*$/, '').trim();
        if (!label) return;
        const isCaps = /^[A-Z][A-Z0-9 _/&()+-]{2,}$/.test(label) && (label.includes(' ') || label.length >= 6);
        const isColonTitle = label.length >= 6 && /^[A-Z][A-Za-z0-9 _/&()+-]{2,}:\s*$/.test(raw);
        const isKnown = known.test(label) && /^[A-Z]/.test(label);
        const titleCase = /^[A-Z][A-Za-z0-9 _/&()+-]{2,59}$/.test(label)
            && !/[.,;]$/.test(label)
            && label.split(/\s+/).length <= 5;
        if (isKnown || isCaps || decorated || isColonTitle || titleCase) {
            const isUsageHeading = /^usage\b/i.test(label);
            const isSectionHeading = isKnown || isCaps || decorated || isColonTitle;
            candidates.push({
                text: label,
                index,
                indent,
                decorated,
                kind: isUsageHeading ? 'usage' : (isSectionHeading ? 'section' : 'text'),
            });
        }
    });
    const minIndent = candidates.length ? Math.min(...candidates.map((item) => item.indent)) : 0;
    // 主要参数的缩进层级：比它还深的文字通常是参数说明，不再放进导航
    const parameterIndent = (lines || []).reduce((min, line) => {
        const raw = line.trim();
        if (!raw || !/^-{1,2}\S/.test(raw)) return min;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        return Math.min(min, indent);
    }, Number.POSITIVE_INFINITY);
    const navigableCandidates = Number.isFinite(parameterIndent)
        ? candidates.filter((item) => item.indent <= parameterIndent)
        : candidates;
    // 独立成段、无标点结束的基线下句子也可能是分组标题
    const knownIndexes = new Set(candidates.map((item) => item.index));
    (lines || []).forEach((line, index) => {
        if (knownIndexes.has(index)) return;
        const raw = line.trim();
        if (!raw || raw.length < 8 || raw.length > 80) return;
        const indent = (line.match(/^\s*/) || [''])[0].length;
        if (indent !== minIndent) return;
        if (Number.isFinite(parameterIndent) && indent > parameterIndent) return;
        if (/^[-*#=]/.test(raw) || /[.,;:]$/.test(raw)) return;
        const prevBlank = index === 0 || !String(lines[index - 1] || '').trim();
        const nextBlank = index === lines.length - 1 || !String(lines[index + 1] || '').trim();
        if (!prevBlank || !nextBlank) return;
        navigableCandidates.push({ text: raw, index, indent, decorated: false, implicit: true, kind: 'text' });
    });
    const countByIndent = new Map();
    const numbered = navigableCandidates.filter((item) => /^\d+[.、)]\s+/.test(item.text));
    const numberedValues = Array.from(new Set(numbered.map((item) => Number(item.text.match(/^(\d+)/)?.[1])))).sort((a, b) => a - b);
    const numberingComplete = numberedValues.length === 0
        || numberedValues.every((value, index) => value === index + 1);
    const finalCandidates = numberingComplete
        ? navigableCandidates
        : navigableCandidates.filter((item) => !/^\d+[.、)]\s+/.test(item.text));
    finalCandidates.forEach((item) => {
        countByIndent.set(item.indent, (countByIndent.get(item.indent) || 0) + 1);
    });
    const indents = Array.from(countByIndent.keys()).sort((a, b) => a - b);
    const includeIndents = new Set();
    const primaryIndents = new Set();
    let total = 0;
    let primaryTotal = 0;
    for (const indent of indents) {
        if (total >= 30) break;
        const count = countByIndent.get(indent) || 0;
        includeIndents.add(indent);
        total += count;
        if (primaryTotal <= 10) {
            primaryIndents.add(indent);
            primaryTotal += count;
        }
    }
    const minIncludedIndent = indents.find((indent) => includeIndents.has(indent)) || 0;
    const seen = new Set();
    return finalCandidates
        .filter((item) => includeIndents.has(item.indent))
        .filter((item) => {
            const key = `${item.text}::${item.index}`;
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
        })
        .map((item) => ({
            text: item.text,
            index: item.index,
            primary: primaryIndents.has(item.indent),
            level: Math.min(3, Math.max(0, Math.floor((item.indent - minIncludedIndent) / 2))),
        }));
}
