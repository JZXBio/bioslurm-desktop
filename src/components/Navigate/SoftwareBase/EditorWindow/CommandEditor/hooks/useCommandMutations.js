// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/hooks/useCommandMutations.js
import { useCallback, startTransition } from 'react';
import i18n from '../../../../../../i18n';
import {
    deriveVariables,
    recomputePlaceholderNames,
    randomSaturatedColor,
} from '../utils';
import {
    PLACEHOLDER_MODE,
    normalizePlaceholderMode,
} from '../utils/placeholderMode';
import { phNumber, makeUniquePlaceholderName } from '../utils/naming';
import { renamePlaceholder } from '../utils/placeholderIndex';
import { ensureSlotId } from '../utils/slots';

function pickDistinctColor(existingColors) {
    const usedHues = (existingColors || [])
        .map(c => (c && typeof c.h === 'number' && !isNaN(c.h)) ? c.h : null)
        .filter(h => h !== null);

    if (usedHues.length === 0) {
        return randomSaturatedColor();
    }

    let last = null;
    for (let attempt = 0; attempt < 5; attempt++) {
        const c = randomSaturatedColor();
        last = c;
        const tooClose = usedHues.some(h => {
            const d = Math.abs(h - c.h);
            return Math.min(d, 360 - d) < 25;
        });
        if (!tooClose) return c;
    }
    return last || randomSaturatedColor();
}

function applyPlaceholderNaming(prev, textKey) {
    const text = prev[textKey] || '';
    const res = recomputePlaceholderNames(text, prev.placeholders || []);
    if (res.placeholders === prev.placeholders) return prev;
    return {
        ...prev,
        placeholders: res.placeholders,
    };
}

function splitChoices(input) {
    return String(input || '')
        .split(/[\/,，、|]/)
        .map(s => s.trim())
        .filter(Boolean);
}

function stripPlaceholderFromValue(defaultValue, phName) {
    if (!defaultValue || typeof defaultValue !== 'object') return defaultValue;
    const text = typeof defaultValue.text === 'string' ? defaultValue.text : '';
    const ranges = Array.isArray(defaultValue.ranges) ? defaultValue.ranges : [];

    const hits = ranges
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => r && r.name === phName);
    if (hits.length === 0) return defaultValue;

    hits.sort((a, b) => b.r.start - a.r.start);

    let newText = text;
    const removedRanges = [];
    for (const { r } of hits) {
        removedRanges.push({ start: r.start, end: r.end });
    }
    for (const { start, end } of removedRanges) {
        newText = newText.slice(0, start) + newText.slice(end);
    }

    const newRanges = ranges
        .filter(r => !(r && r.name === phName))
        .map(r => {
            let s = r.start;
            let e = r.end;
            for (const del of removedRanges) {
                if (s >= del.end) {
                    s -= (del.end - del.start);
                    e -= (del.end - del.start);
                } else if (e > del.start) {
                    if (s > del.start) s = del.start;
                    e -= Math.min(e, del.end) - del.start;
                }
            }
            return { ...r, start: s, end: e };
        });

    return { ...defaultValue, text: newText, ranges: newRanges };
}

function stripPlaceholderFromListItem(item, phName) {
    if (!item || typeof item !== 'object') return item;
    if (item.type !== 'literal') return item;

    const v = item.value;
    if (!v || typeof v !== 'object') return item;

    const text = typeof v.text === 'string' ? v.text : '';
    const ranges = Array.isArray(v.ranges) ? v.ranges : [];

    const hits = ranges
        .map((r, i) => ({ r, i }))
        .filter(({ r }) => r && r.name === phName);
    if (hits.length === 0) return item;

    hits.sort((a, b) => b.r.start - a.r.start);

    const removedRanges = hits.map(({ r }) => ({ start: r.start, end: r.end }));
    let newText = text;
    for (const { start, end } of removedRanges) {
        newText = newText.slice(0, start) + newText.slice(end);
    }

    const newRanges = ranges
        .filter(r => !(r && r.name === phName))
        .map(r => {
            let s = r.start;
            let e = r.end;
            for (const del of removedRanges) {
                if (s >= del.end) {
                    s -= (del.end - del.start);
                    e -= (del.end - del.start);
                } else if (e > del.start) {
                    if (s > del.start) s = del.start;
                    e -= Math.min(e, del.end) - del.start;
                }
            }
            return { ...r, start: s, end: e };
        });

    return {
        ...item,
        value: { text: newText, ranges: newRanges },
    };
}

function shiftRangesAfterDeletions(ranges, deletions) {
    const sorted = [...deletions].sort((a, b) => a.start - b.start);
    return (ranges || []).map((range) => {
        let start = range.start;
        let end = range.end;
        for (const del of sorted) {
            const len = del.end - del.start;
            if (end <= del.start) break;
            if (start >= del.end) {
                start -= len;
                end -= len;
                continue;
            }
            if (start <= del.start && end >= del.end) {
                end -= len;
                continue;
            }
            if (start >= del.start && end <= del.end) {
                start = del.start;
                end = del.start;
                continue;
            }
            end -= Math.min(end, del.end) - del.start;
        }
        return { ...range, start, end };
    }).filter((range) => range.end > range.start);
}

export function useCommandMutations({
    formData,
    setFormData,
    pushHistory,
    saveCommand,
    onClose,
}) {
    const addScript = useCallback(() => {
        pushHistory(formData);
        setFormData(prev => {
            const idx = prev.scripts.length + 1;
            return {
                ...prev,
                scripts: [
                    ...prev.scripts,
                    {
                        id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        name: `script_${idx}.py`,
                        content: '',
                    },
                ],
            };
        });
    }, [formData, pushHistory, setFormData]);

    const updateScript = useCallback((id, patch) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            scripts: prev.scripts.map(s => (s.id === id ? { ...s, ...patch } : s)),
        }));
    }, [formData, pushHistory, setFormData]);

    const removeScript = useCallback((id) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            scripts: prev.scripts.filter(s => s.id !== id),
        }));
    }, [formData, pushHistory, setFormData]);

    const updateListItem = useCallback((listKey, index, item) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = [...(prev[listKey] || [])];
            next[index] = item;
            return { ...prev, [listKey]: next };
        });
    }, [formData, pushHistory, setFormData]);

    const addListItem = useCallback((listKey, item) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            [listKey]: [
                ...(prev[listKey] || []),
                ensureSlotId({
                    // 默认文件，用户可切换成文字
                    shape: 'path',
                    ...item,
                }, listKey === 'outputList' ? 'out' : 'in'),
            ],
        }));
    }, [formData, pushHistory, setFormData]);

    const removeListItem = useCallback((listKey, index) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = [...(prev[listKey] || [])];
            next.splice(index, 1);
            return { ...prev, [listKey]: next };
        });
    }, [formData, pushHistory, setFormData]);

    const addPlaceholder = useCallback(() => {
        pushHistory(formData);
        setFormData(prev => {
            const list = prev.placeholders || [];
            const color = pickDistinctColor(list.map(p => p.color));

            const newItem = {
                id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: makeUniquePlaceholderName(list, PLACEHOLDER_MODE.FREE),
                value: '',
                display: '_____',
                color,
                mode: PLACEHOLDER_MODE.FREE,
                choices: [],
            };
            const next = { ...prev, placeholders: [...list, newItem] };
            return applyPlaceholderNaming(next, 'raw_command');
        });
    }, [formData, pushHistory, setFormData]);

    const updatePlaceholder = useCallback((id, value) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = {
                ...prev,
                placeholders: (prev.placeholders || []).map(p =>
                    p.id === id ? { ...p, value } : p
                ),
            };
            return applyPlaceholderNaming(next, 'raw_command');
        });
    }, [formData, pushHistory, setFormData]);

    const updatePlaceholderDisplay = useCallback((id, display) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            placeholders: (prev.placeholders || []).map(p =>
                p.id === id ? { ...p, display: String(display ?? '') } : p
            ),
        }));
    }, [formData, pushHistory, setFormData]);

    const removePlaceholder = useCallback((id) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = {
                ...prev,
                placeholders: (prev.placeholders || []).filter(p => p.id !== id),
            };
            return applyPlaceholderNaming(next, 'raw_command');
        });
    }, [formData, pushHistory, setFormData]);

    const updatePlaceholderMode = useCallback((id, mode) => {
        const nextMode = normalizePlaceholderMode(mode);
        pushHistory(formData);
        startTransition(() => setFormData(prev => {
            const target = (prev.placeholders || []).find((p) => p.id === id);
            const oldName = target && target.name ? String(target.name) : '';
            const num = phNumber(oldName);
            // 数字不变，只换类型字母；如果目标数字已被别的占位符占用，才补最小空号
            const newName = oldName
                ? makeUniquePlaceholderName(prev.placeholders || [], nextMode, num, id)
                : oldName;

            let next = {
                ...prev,
                placeholders: (prev.placeholders || []).map(p => {
                    if (p.id !== id) return p;
                    let nextChoices = Array.isArray(p.choices) ? p.choices : null;
                    if (nextMode !== PLACEHOLDER_MODE.FREE && !nextChoices) {
                        nextChoices = splitChoices(p.value);
                    }
                    return {
                        ...p,
                        name: newName || p.name,
                        mode: nextMode,
                        // 自由字符串默认显示下划线占位；手动选择/自动匹配仍走未选择
                        display: nextMode === PLACEHOLDER_MODE.FREE && !String(p.display || '').trim()
                            ? '_____'
                            : p.display,
                        // 自由字符串清空；手动选择/自动匹配默认未选择
                        choices: [],
                    };
                }),
            };

            // 名字变了：内容里的 [旧名] 一并改成 [新名]
            if (oldName && newName && oldName !== newName) {
                // 走索引：只重写真正引用了旧名字的 owner
                next = renamePlaceholder(next, oldName, newName).content;
            }
            return next;
        }));
    }, [formData, pushHistory, setFormData]);

    const updatePlaceholderChoices = useCallback((id, choices) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            placeholders: (prev.placeholders || []).map(p =>
                p.id === id
                    ? { ...p, choices: Array.isArray(choices) ? [...choices] : [] }
                    : p
            ),
        }));
    }, [formData, pushHistory, setFormData]);

    const setPlaceholderColor = useCallback((id, color) => {
        setFormData(prev => {
            const next = {
                ...prev,
                placeholders: (prev.placeholders || []).map(p =>
                    p.id === id ? { ...p, color } : p
                ),
            };
            return next;
        });
    }, [setFormData]);

    const commitPlaceholderColor = useCallback((id, color, prevColor) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = {
                ...prev,
                placeholders: (prev.placeholders || []).map(p =>
                    p.id === id ? { ...p, color } : p
                ),
            };
            return next;
        });
    }, [formData, pushHistory, setFormData]);

    const removePlaceholderCascade = useCallback((phId) => {
        const target = (formData.placeholders || []).find(p => p.id === phId);
        if (!target || !target.name) {
            removePlaceholder(phId);
            return;
        }

        const phName = target.name;

        pushHistory(formData);

        setFormData(prev => {
            const oldRaw = prev.raw_command || '';

            const patchedPvs = [];
            const nextTags = prev.tags.map(t => {
                if (t.type !== 'param_var') return t;
                const dv = t.defaultValue;
                if (!dv || typeof dv !== 'object') return t;

                const ranges = Array.isArray(dv.ranges) ? dv.ranges : [];

                const hits = ranges
                    .map((r, i) => ({ r, i }))
                    .filter(({ r }) => r && r.name === phName);
                if (hits.length === 0) return t;

                hits.sort((a, b) => b.r.start - a.r.start);

                const removedRanges = hits.map(({ r }) => ({
                    start: r.start,
                    end: r.end,
                }));

                let newDvText = typeof dv.text === 'string' ? dv.text : '';
                for (const { start, end } of removedRanges) {
                    newDvText =
                        newDvText.slice(0, start) + newDvText.slice(end);
                }

                const newRanges = ranges
                    .filter(r => !(r && r.name === phName))
                    .map(r => {
                        let s = r.start;
                        let e = r.end;
                        for (const del of removedRanges) {
                            if (s >= del.end) {
                                s -= (del.end - del.start);
                                e -= (del.end - del.start);
                            } else if (e > del.start) {
                                if (s > del.start) s = del.start;
                                e -= Math.min(e, del.end) - del.start;
                            }
                        }
                        return { ...r, start: s, end: e };
                    });

                if (t.start >= 0 && t.end > t.start) {
                    patchedPvs.push({
                        oldStart: t.start,
                        oldEnd: t.end,
                        newText: newDvText,
                    });
                }

                return {
                    ...t,
                    text: newDvText,
                    defaultValue: { text: newDvText, ranges: newRanges },
                };
            });

            const tokenText = `[${phName}]`;
            const rawPatches = [];
            let tokenPos = oldRaw.indexOf(tokenText);
            while (tokenPos !== -1) {
                const patch = {
                    oldStart: tokenPos,
                    oldEnd: tokenPos + tokenText.length,
                    newText: '',
                };
                patchedPvs.push(patch);
                rawPatches.push({ start: patch.oldStart, end: patch.oldEnd });
                tokenPos = oldRaw.indexOf(tokenText, tokenPos + tokenText.length);
            }

            const sortedPvsDesc = [...patchedPvs].sort(
                (a, b) => b.oldStart - a.oldStart
            );

            let newCommandText = oldRaw;
            for (const pv of sortedPvsDesc) {
                newCommandText =
                    newCommandText.slice(0, pv.oldStart) +
                    pv.newText +
                    newCommandText.slice(pv.oldEnd);
            }

            // 直接 token 已加入 patchedPvs，newCommandText 会统一删除并同步 tag 范围。

            const sortedPvsAsc = [...patchedPvs].sort(
                (a, b) => a.oldStart - b.oldStart
            );

            const shiftedTags = nextTags.map(t => {
                if (t.start < 0 || t.end <= t.start) return t;

                let start = t.start;
                let end = t.end;

                for (const pv of sortedPvsAsc) {
                    const oldLen = pv.oldEnd - pv.oldStart;
                    const newLen = pv.newText.length;
                    const delta = newLen - oldLen;

                    if (end <= pv.oldStart) break;

                    if (start >= pv.oldEnd) {
                        start += delta;
                        end += delta;
                        continue;
                    }

                    if (start <= pv.oldStart && end >= pv.oldEnd) {
                        end += delta;
                        continue;
                    }

                    if (start >= pv.oldStart && end <= pv.oldEnd) {
                        const offsetStart = start - pv.oldStart;
                        const offsetEnd = end - pv.oldStart;
                        const clampedStart = Math.min(offsetStart, newLen);
                        const clampedEnd = Math.min(offsetEnd, newLen);
                        start = pv.oldStart + clampedStart;
                        end = pv.oldStart + clampedEnd;
                        continue;
                    }

                    end += delta;
                }

                if (start === t.start && end === t.end) return t;

                return {
                    ...t,
                    start,
                    end,
                    text: newCommandText.slice(start, end),
                };
            });

            const cleanList = (list) =>
                (list || []).map(item =>
                    stripPlaceholderFromListItem(item, phName)
                );

            return {
                ...prev,
                raw_command: newCommandText,
                tags: shiftedTags,
                inputList: cleanList(prev.inputList),
                outputList: cleanList(prev.outputList),
                placeholders: (prev.placeholders || [])
                    .filter(p => p.id !== phId)
                    .map(p => ({
                        ...p,
                        ranges: shiftRangesAfterDeletions(p.ranges, rawPatches),
                    })),
            };
        });
    }, [formData, setFormData, pushHistory, removePlaceholder]);

    const updateTagField = useCallback((tagId, field, value) => {
        pushHistory(formData);
        setFormData(prev => {
            const nextTags = prev.tags.map(t => {
                if (t.id === tagId) {
                    return { ...t, [field]: value };
                }
                return t;
            });
            return { ...prev, tags: nextTags };
        });
    }, [formData, pushHistory, setFormData]);

    const saveCurrentCommand = useCallback(async () => {
        if (!formData.name.trim()) return { ok: false, error: i18n.t('finalUi.commandNameRequired') };

        const usedPlaceholderNames = new Set();

        const collectTokens = (text) => {
            const re = /\[([A-Za-z0-9_]+)\]/g;
            let m;
            while ((m = re.exec(String(text || ''))) !== null) {
                usedPlaceholderNames.add(m[1]);
            }
        };

        collectTokens(formData.raw_command);

        for (const t of formData.tags || []) {
            if (t.type !== 'param_var') continue;
            const ranges = t.defaultValue?.ranges;
            if (Array.isArray(ranges)) {
                for (const r of ranges) {
                    if (r && r.name) usedPlaceholderNames.add(r.name);
                }
            }
        }

        const collectFromList = (list) => {
            for (const item of list || []) {
                if (!item || item.type !== 'literal') continue;
                collectTokens(item.value?.text);
                const ranges = item.value?.ranges;
                if (Array.isArray(ranges)) {
                    for (const r of ranges) {
                        if (r && r.name) usedPlaceholderNames.add(r.name);
                    }
                }
            }
        };
        collectFromList(formData.inputList);
        collectFromList(formData.outputList);

        const finalPlaceholders = (formData.placeholders || []).filter(
            p => p && p.name && usedPlaceholderNames.has(p.name)
        );

        const droppedPlaceholderIds = (formData.placeholders || [])
            .filter(p => p && p.name && !usedPlaceholderNames.has(p.name))
            .map(p => p.id);

        if (droppedPlaceholderIds.length > 0) {
            console.log(
                `🧹 [saveCurrentCommand] 丢弃 ${droppedPlaceholderIds.length} 个未使用的占位符:`,
                droppedPlaceholderIds
            );
        }

        const contentJson = {
            raw_command: formData.raw_command,
            resources: formData.resources || { cpu: 1, memoryGb: 0, gpu: 0 },
            resourceRanges: Array.isArray(formData.resourceRanges)
                ? formData.resourceRanges.map(r => ({ name: r.name, start: r.start, end: r.end }))
                : [],
            tags: formData.tags.map(t => {
                if (t.type !== 'param_var') return t;
                const { referenceValues, referenceValue, notes, ...cleanTag } = t;
                const dv = cleanTag.defaultValue;
                const safeDefaultValue = (dv && typeof dv === 'object' && typeof dv.text === 'string')
                    ? {
                        text: dv.text,
                        ranges: Array.isArray(dv.ranges)
                            ? dv.ranges.map(r => ({ name: r.name, start: r.start, end: r.end }))
                            : [],
                    }
                    : { text: typeof dv === 'string' ? dv : '', ranges: [] };
                return {
                    ...cleanTag,
                    note: t.note || '',
                    defaultValue: safeDefaultValue,
                };
            }),
            variables: deriveVariables(formData.tags),
            inputList: (formData.inputList || []).map(item => ({
                type: item.type,
                value: item.value,
                name: item.name,
                slotId: item.slotId,
                // 🔥 输入列表保留用户的文件/值选择
                shape: item.shape === 'dir' ? 'dir' : (item.shape === 'scalar' ? 'scalar' : 'path'),
            })),
            outputList: (formData.outputList || []).map(item => ({
                type: item.type,
                value: item.value,
                name: item.name,
                slotId: item.slotId,
                // 输出列表也保留用户的文件/文字选择
                shape: item.shape === 'dir' ? 'dir' : (item.shape === 'scalar' ? 'scalar' : 'path'),
                ...(item.cleanup ? { cleanup: true } : {}),
            })),
            note: formData.note || '',
            scripts: formData.scripts.map(s => ({
                id: s.id,
                name: (s.name || '').trim(),
                content: s.content || '',
            })),
            placeholders: finalPlaceholders.map(p => {
                const c = p.color;
                const safeColor = (
                    c && typeof c === 'object' && typeof c.h === 'number' && !isNaN(c.h)
                ) ? {
                    h: ((c.h % 360) + 360) % 360,
                    s: (typeof c.s === 'number' && !isNaN(c.s)) ? c.s : 95,
                    l: (typeof c.l === 'number' && !isNaN(c.l)) ? c.l : 50,
                } : { h: 0, s: 95, l: 50 };
                return {
                    id: p.id,
                    name: p.name,
                    value: p.value || '',
                    display: p.display || '',
                    color: safeColor,
                    mode: normalizePlaceholderMode(p.mode),
                    choices: Array.isArray(p.choices) ? [...p.choices] : [],
                    ranges: Array.isArray(p.ranges)
                        ? p.ranges.map((r) => ({ start: r.start, end: r.end }))
                        : [],
                };
            }),
        };

        const res = await saveCommand({
            id: formData.id || undefined,
            name: formData.name,
            category: formData.category,
            command_type: 'software',
            content_json: contentJson,
        });

        if (res.success) {
            return {
                ok: true,
                id: res.id || formData.id,
                droppedPlaceholderIds,
            };
        }
        return { ok: false, error: res.error || i18n.t('finalUi.saveFailed') };
    }, [formData, saveCommand]);

    return {
        addScript, updateScript, removeScript, updateListItem, addListItem,
        removeListItem, addPlaceholder, updatePlaceholder, updatePlaceholderDisplay, updatePlaceholderMode,
        updatePlaceholderChoices, removePlaceholder, setPlaceholderColor,
        commitPlaceholderColor, saveCurrentCommand,
        updateTagField,
        removePlaceholderCascade,
    };
}