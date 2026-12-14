// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/utils/normalize.js
import { recomputeVarNames, recomputePlaceholderNames } from './naming';
import {
    PLACEHOLDER_MODE,
    normalizePlaceholderMode,
} from './placeholderMode';
import { normalizeDefaultValue } from './index';

export function normalizeTag(t) {
    if (t && t.type === 'executor') {
        // Main commands are independent from text positions.
        return { ...t, start: -1, end: -1, manual: true };
    }
    if (!t || t.type !== 'param_var') return t;
    const { referenceValues, referenceValue, notes, ...rest } = t;
    return {
        ...rest,
        note: t.note || '',
        defaultValue: normalizeDefaultValue(t.defaultValue),
    };
}

function normalizeColorValue(color) {
    if (typeof color === 'number' && !isNaN(color)) {
        return { h: ((color % 360) + 360) % 360, s: 95, l: 50 };
    }
    if (color && typeof color === 'object' && typeof color.h === 'number' && !isNaN(color.h)) {
        const s = (typeof color.s === 'number' && !isNaN(color.s))
            ? Math.max(0, Math.min(100, color.s)) : 95;
        const l = (typeof color.l === 'number' && !isNaN(color.l))
            ? Math.max(0, Math.min(100, color.l)) : 50;
        return { h: ((color.h % 360) + 360) % 360, s, l };
    }
    return { h: Math.floor(Math.random() * 360), s: 95, l: 30 + Math.random() * 25 };
}

function splitChoices(input) {
    return String(input || '')
        .split(/[\/,，、|]/)
        .map(s => s.trim())
        .filter(Boolean);
}

function normalizePlaceholder(p) {
    if (!p || typeof p !== 'object') {
        return {
            id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name: '', value: '', display: '',
            color: normalizeColorValue(null),
            mode: PLACEHOLDER_MODE.FREE,
            choices: [],
        };
    }
    const mode = normalizePlaceholderMode(p.mode);
    // 注意：空字符串是合法的“空值”选项，不能过滤掉（只丢弃 null/undefined）
    let choices = Array.isArray(p.choices)
        ? p.choices.filter((s) => s !== null && s !== undefined).map((s) => String(s))
        : null;
    if (mode !== PLACEHOLDER_MODE.FREE && !choices) choices = splitChoices(p.value);
    if (!choices) choices = [];

    const { start, end, ...rest } = p;

    return {
        ...rest,
        value: p.value == null ? '' : String(p.value),
        display: p.display == null ? '' : String(p.display),
        color: normalizeColorValue(p.color),
        mode, choices,
    };
}

function normalizeListItem(item, fallbackShape = 'path') {
    if (!item || typeof item !== 'object') {
        return {
            type: 'literal',
            name: '',
            value: { text: typeof item === 'string' ? item : '', ranges: [] },
            shape: fallbackShape,
            ...(item?.cleanup ? { cleanup: true } : {}),
        };
    }

    const shape = (item.shape === 'path' || item.shape === 'dir' || item.shape === 'scalar') ? item.shape : fallbackShape;

    if (item.type === 'var') {
        return {
            type: 'var',
            name: typeof item.name === 'string' ? item.name : '',
            slotId: item.slotId,
            shape,
            ...(item.cleanup ? { cleanup: true } : {}),
        };
    }

    const v = item.value;
    if (v && typeof v === 'object' && typeof v.text === 'string') {
        return {
            type: 'literal',
            name: typeof item.name === 'string' ? item.name : '',
            slotId: item.slotId,
            value: {
                text: v.text,
                ranges: Array.isArray(v.ranges)
                    ? v.ranges
                        .filter(r => r && typeof r.name === 'string' && typeof r.start === 'number' && typeof r.end === 'number')
                        .map(r => ({ name: r.name, start: r.start, end: r.end }))
                    : [],
            },
            shape,
            ...(item.cleanup ? { cleanup: true } : {}),
        };
    }

    return {
        type: 'literal',
        name: typeof item.name === 'string' ? item.name : '',
        slotId: item.slotId,
        value: { text: typeof v === 'string' ? v : '', ranges: [] },
        shape,
        ...(item.cleanup ? { cleanup: true } : {}),
    };
}

export function normalizeInitialContent(initialData) {
    const c = initialData?.content_json || initialData || {};

    if (initialData?.command_type === 'custom') {
        const scripts = [];
        if (c.script_content || c.script_filename) {
            scripts.push({
                id: `s_${Date.now()}_0`,
                name: c.script_filename || 'script.py',
                content: c.script_content || '',
            });
        }
        return normalizeResult({
            raw_command: c.args || '',
            tags: Array.isArray(c.tags) ? c.tags.map(normalizeTag) : [],
            inputList: Array.isArray(c.inputList) ? c.inputList.map(normalizeListItem) : [],
            outputList: Array.isArray(c.outputList) ? c.outputList.map(normalizeListItem) : [],
            note: c.note || '',
            scripts,
            placeholders: Array.isArray(c.placeholders) ? c.placeholders : [],
            resources: c.resources && typeof c.resources === 'object' ? c.resources : {},
            resourceRanges: Array.isArray(c.resourceRanges) ? c.resourceRanges : undefined,
        });
    }

    return normalizeResult({
        raw_command: c.raw_command || '',
        tags: Array.isArray(c.tags) ? c.tags.map(normalizeTag) : [],
        inputList: Array.isArray(c.inputList) ? c.inputList.map(normalizeListItem) : [],
        outputList: Array.isArray(c.outputList) ? c.outputList.map(normalizeListItem) : [],
        note: c.note || '',
        scripts: Array.isArray(c.scripts) ? c.scripts : [],
        placeholders: Array.isArray(c.placeholders) ? c.placeholders : [],
        resources: c.resources && typeof c.resources === 'object' ? c.resources : {},
        resourceRanges: Array.isArray(c.resourceRanges) ? c.resourceRanges : undefined,
    });
}

function normalizeResult(data) {
    let text = data.raw_command || '';
    let tags = Array.isArray(data.tags) ? data.tags : [];
    let placeholders = Array.isArray(data.placeholders) ? data.placeholders : [];
    let inputList = Array.isArray(data.inputList) ? [...data.inputList] : [];
    let outputList = Array.isArray(data.outputList) ? [...data.outputList] : [];

    placeholders = placeholders.map(normalizePlaceholder);

    const varRes = recomputeVarNames(text, tags);
    tags = varRes.tags;

    const syncList = (list) =>
        list.map((x) => {
            if (x && x.type === 'var' && x.name && varRes.renameMap[x.name]) {
                return { ...x, name: varRes.renameMap[x.name] };
            }
            return x;
        });
    inputList = syncList(inputList);
    outputList = syncList(outputList);

    const phRes = recomputePlaceholderNames(text, placeholders);
    text = phRes.text;
    placeholders = phRes.placeholders;

    return { ...data, raw_command: text, tags, inputList, outputList, placeholders };
}