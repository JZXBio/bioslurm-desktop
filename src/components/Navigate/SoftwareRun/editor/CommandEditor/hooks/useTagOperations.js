// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/hooks/useTagOperations.js
import { useCallback } from 'react';
import i18n from '../../../../../../i18n';
import {
    computeDiff, updateTagRange, validateSingleField, validateArgGroup,
    recomputeVarNames, recomputePlaceholderNames,
    normalizeDefaultValue, updatePlaceholderRanges, updateResourceRanges,
} from '../utils';

function applyNaming({ text, tags, placeholders, inputList, outputList }) {
    const varRes = recomputeVarNames(text, tags);
    let nextTags = varRes.tags;

    const syncList = (list) =>
        (list || []).map((x) => {
            if (x && x.type === 'var' && x.name && varRes.renameMap[x.name]) {
                return { ...x, name: varRes.renameMap[x.name] };
            }
            return x;
        });
    let nextInput = syncList(inputList);
    let nextOutput = syncList(outputList);

    const phRes = recomputePlaceholderNames(text, placeholders || []);

    return {
        text: phRes.text,
        tags: nextTags,
        placeholders: phRes.placeholders,
        inputList: nextInput,
        outputList: nextOutput,
    };
}

function filterListByLiveVars(list, liveVarNames) {
    return (list || []).filter((x) => {
        if (!x) return false;
        if (x.type !== 'var') return true;
        if (!x.name) return true;
        return liveVarNames.has(x.name);
    });
}

export function useTagOperations({
    formData,
    formDataRef,
    setFormData,
    textKey,
    lines,
    textareaRef,
    pushHistory,
    pushHistoryIfChanged,
    prevValueRef,
    scheduleSelectionSync,
    typingTimerRef,
    isTypingRef,
    TYPING_DEBOUNCE_MS,
    setHoveredTagId,
    hoveredTagId,
    editingArgGroupId,
    setEditingArgGroupId,
    showToast,
}) {
    const handleTextChange = useCallback((newValue, rangePatch = null, resourcePatch = null, patches = null) => {
        const snapshotBefore = formDataRef.current;
        if (!snapshotBefore) return;

        const oldValue = prevValueRef.current;
        if (oldValue === newValue) return;
        prevValueRef.current = newValue;

        pushHistoryIfChanged(snapshotBefore);

        const diff = computeDiff(oldValue, newValue);

        setFormData(prev => {
            const updatedTags = [];
            for (const tag of prev.tags) {
                if (tag.type === 'executor') {
                    updatedTags.push({ ...tag, start: -1, end: -1 });
                    continue;
                }
                const r = updateTagRange(tag, diff);
                if (r && r.end > r.start) {
                    updatedTags.push({
                        ...tag,
                        start: r.start,
                        end: r.end,
                        text: newValue.slice(r.start, r.end),
                    });
                }
            }

            const named = applyNaming({
                text: newValue,
                tags: updatedTags,
                placeholders: prev.placeholders || [],
                inputList: prev.inputList || [],
                outputList: prev.outputList || [],
            });

            let nextPlaceholders = updatePlaceholderRanges(named.placeholders, diff, named.text);
            if (rangePatch) {
                nextPlaceholders = nextPlaceholders.map((p) => {
                    const hit = rangePatch.id ? p.id === rangePatch.id : p.name === rangePatch.name;
                    if (!hit) return p;
                    const ranges = Array.isArray(p.ranges) ? p.ranges : [];
                    return { ...p, ranges: [...ranges, { start: rangePatch.start, end: rangePatch.end }] };
                });
            }

            let nextResourceRanges = updateResourceRanges(prev.resourceRanges, diff, named.text);
            if (resourcePatch) {
                nextResourceRanges = [
                    ...(Array.isArray(nextResourceRanges) ? nextResourceRanges : []),
                    { name: resourcePatch.name, start: resourcePatch.start, end: resourcePatch.end },
                ];
            }

            if (patches) {
                if (Array.isArray(patches.placeholders) && patches.placeholders.length > 0) {
                    nextPlaceholders = nextPlaceholders.map((p) => {
                        const add = patches.placeholders.filter((r) => r.name === p.name);
                        if (add.length === 0) return p;
                        return { ...p, ranges: [...(Array.isArray(p.ranges) ? p.ranges : []), ...add.map((r) => ({ start: r.start, end: r.end }))] };
                    });
                }
                if (Array.isArray(patches.resources) && patches.resources.length > 0) {
                    nextResourceRanges = [
                        ...(Array.isArray(nextResourceRanges) ? nextResourceRanges : []),
                        ...patches.resources.map((r) => ({ name: r.name, start: r.start, end: r.end })),
                    ];
                }
            }

            const liveVarNames = new Set(
                named.tags
                    .filter(t => t.type === 'param_var' && t.var_name)
                    .map(t => t.var_name)
            );

            const nextInput = filterListByLiveVars(named.inputList, liveVarNames);
            const nextOutput = filterListByLiveVars(named.outputList, liveVarNames);

            return {
                ...prev,
                [textKey]: named.text,
                tags: named.tags,
                placeholders: nextPlaceholders,
                resourceRanges: nextResourceRanges,
                inputList: nextInput,
                outputList: nextOutput,
            };
        });
    }, [pushHistoryIfChanged, textKey, prevValueRef, setFormData, formDataRef]);

    // 🔥 标记主命令（executor）
    const createNormalTag = useCallback((type) => {
        if (type === 'executor') {
            const textarea = textareaRef.current;
            if (!textarea) return;
            const currentText = formData[textKey] || '';
            const text = currentText.slice(textarea.selectionStart, textarea.selectionEnd).trim();
            if (!text) {
                showToast?.(i18n.t('editorCommon.selectTextFirst'));
                return;
            }
            const placeholderNames = new Set((formData.placeholders || []).map((p) => p.name));
            const selectedTokens = text.match(/\[([A-Za-z0-9_]+)\]/g) || [];
            if (selectedTokens.some((token) => placeholderNames.has(token.slice(1, -1)))) {
                showToast?.(i18n.t('editorCommon.mainNoPlaceholder'));
                return;
            }
            if (/\{\{(CPU|RAM|GPU)\}\}/.test(text)) {
                showToast?.(i18n.t('editorCommon.mainNoResource'));
                return;
            }
            if (formData.tags.some(t => t.type === 'executor' && (t.text || '').trim() === text)) {
                showToast?.(i18n.t('editorCommon.textExists', { text }));
                return;
            }
            pushHistory(formData);
            setFormData(prev => ({
                ...prev,
                tags: [
                    ...prev.tags,
                    {
                        id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                        type: 'executor',
                        start: -1,
                        end: -1,
                        text,
                        var_name: '',
                        note: '',
                        versionRequirement: { mode: 'any', value: '' },
                        manual: true,
                    },
                ],
            }));
            textarea.focus();
            return;
        }
        const textarea = textareaRef.current;
        if (!textarea) return;
        const currentText = formData[textKey] || '';
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;

        if (!validateSingleField({ text: currentText, start, end, lines })) return;

        const raw = currentText.substring(start, end);
        const leading = raw.match(/^\s*/)[0].length;
        const trailing = raw.match(/\s*$/)[0].length;
        const realStart = start + leading;
        const realEnd = end - trailing;
        const text = currentText.substring(realStart, realEnd);

        // 🔥 互斥校验：检查是否与参数变量(param_var)重叠
        const overlapParamVar = formData.tags.some(
            t => t.type === 'param_var' && realStart < t.end && realEnd > t.start
        );
        if (overlapParamVar) {
            showToast?.(i18n.t('editorCommon.regionParamVar'));
            return;
        }

        // 检查是否已存在相同类型标记
        const isDuplicate = formData.tags.some(
            t => t.type === type && t.start === realStart && t.end === realEnd
        );
        if (isDuplicate) {
            showToast?.(i18n.t('editorCommon.regionSameTag'));
            return;
        }

        pushHistory(formData);

        const newTag = {
            id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type,
            start: realStart,
            end: realEnd,
            text,
            var_name: '',
            note: '',
            ...(type === 'executor' ? { versionRequirement: { mode: 'any', value: '' } } : {}),
        };

        setFormData(prev => {
            const named = applyNaming({
                text: prev[textKey] || '',
                tags: [...prev.tags, newTag],
                placeholders: prev.placeholders || [],
                inputList: prev.inputList || [],
                outputList: prev.outputList || [],
            });
            return {
                ...prev,
                [textKey]: named.text,
                tags: named.tags,
                placeholders: named.placeholders,
                inputList: named.inputList,
                outputList: named.outputList,
            };
        });

        setTimeout(() => {
            textarea.setSelectionRange(realEnd, realEnd);
            scheduleSelectionSync();
        }, 0);
    }, [formData, textKey, lines, pushHistory, scheduleSelectionSync, setFormData, textareaRef, showToast]);

    // 🔥 标记参数变量（param_var）
    const handleAddParamVar = useCallback(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const currentText = formData[textKey] || '';
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;

        if (!validateSingleField({ text: currentText, start, end, lines })) return;

        const raw = currentText.substring(start, end);
        const leading = raw.match(/^\s*/)[0].length;
        const trailing = raw.match(/\s*$/)[0].length;
        const realStart = start + leading;
        const realEnd = end - trailing;
        const originalText = currentText.substring(realStart, realEnd);
        if (!originalText) return;

        // 🔥 互斥校验：检查是否与主命令(executor)重叠
        const overlapExecutor = formData.tags.some(
            t => t.type === 'executor' && realStart < t.end && realEnd > t.start
        );
        if (overlapExecutor) {
            showToast?.(i18n.t('editorCommon.regionMainCommand'));
            return;
        }

        // 检查是否已有参数变量
        const isDuplicate = formData.tags.some(
            t => t.type === 'param_var' && t.start === realStart && t.end === realEnd
        );
        if (isDuplicate) {
            showToast?.(i18n.t('editorCommon.regionHasParamVar'));
            return;
        }

        pushHistory(formData);

        const newTag = {
            id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'param_var',
            start: realStart,
            end: realEnd,
            text: originalText,
            var_name: '',
            defaultValue: { text: originalText, ranges: [] },
            options: [],
            note: '',
        };

        setFormData(prev => {
            const named = applyNaming({
                text: prev[textKey] || '',
                tags: [...prev.tags, newTag],
                placeholders: prev.placeholders || [],
                inputList: prev.inputList || [],
                outputList: prev.outputList || [],
            });
            return {
                ...prev,
                [textKey]: named.text,
                tags: named.tags,
                placeholders: named.placeholders,
                inputList: named.inputList,
                outputList: named.outputList,
            };
        });

        setTimeout(() => {
            textarea.setSelectionRange(realEnd, realEnd);
            scheduleSelectionSync();
        }, 0);
    }, [formData, textKey, lines, pushHistory, scheduleSelectionSync, setFormData, textareaRef, showToast]);

    const handleAddArgGroup = useCallback(() => {
        const textarea = textareaRef.current;
        if (!textarea) return;
        const currentText = formData[textKey] || '';
        const start = textarea.selectionStart;
        const end = textarea.selectionEnd;

        if (!validateArgGroup({ text: currentText, start, end, lines, tags: formData.tags })) return;

        const raw = currentText.substring(start, end);
        const leading = raw.match(/^\s*/)[0].length;
        const trailing = raw.match(/\s*$/)[0].length;
        const realStart = start + leading;
        const realEnd = end - trailing;
        const text = currentText.substring(realStart, realEnd);

        const isDuplicate = formData.tags.some(
            t => t.type === 'arg_group' && t.start === realStart && t.end === realEnd
        );
        if (isDuplicate) {
            showToast?.(i18n.t('editorCommon.regionHasArgGroup'));
            return;
        }

        pushHistory(formData);

        const newTag = {
            id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            type: 'arg_group',
            start: realStart,
            end: realEnd,
            text,
            note: '',
            noteMode: 'always',
        };

        setFormData(prev => {
            const named = applyNaming({
                text: prev[textKey] || '',
                tags: [...prev.tags, newTag],
                placeholders: prev.placeholders || [],
                inputList: prev.inputList || [],
                outputList: prev.outputList || [],
            });
            return {
                ...prev,
                [textKey]: named.text,
                tags: named.tags,
                placeholders: named.placeholders,
                inputList: named.inputList,
                outputList: named.outputList,
            };
        });

        setTimeout(() => {
            textarea.setSelectionRange(realEnd, realEnd);
            scheduleSelectionSync();
        }, 0);
    }, [formData, textKey, lines, pushHistory, scheduleSelectionSync, setFormData, textareaRef, showToast]);

    const updateParamVarDefault = useCallback((tagId, newDefaultValue, opts = {}) => {
        const { focusEditor = true } = opts;
        const currentText = formData[textKey] || '';
        const tag = formData.tags.find(t => t.id === tagId);
        if (!tag || tag.type !== 'param_var') return;

        const oldValue = normalizeDefaultValue(tag.defaultValue);
        const nextValue = normalizeDefaultValue(newDefaultValue);

        const sameText = oldValue.text === nextValue.text;
        const sameRanges = JSON.stringify(oldValue.ranges) === JSON.stringify(nextValue.ranges);
        if (sameText && sameRanges) return;

        pushHistory(formData);

        const { start, end } = tag;
        const oldTagText = tag.text || '';

        const textChanged = oldTagText !== nextValue.text;
        const newCommandText = textChanged
            ? currentText.slice(0, start) + nextValue.text + currentText.slice(end)
            : currentText;

        setFormData(prev => {
            const updatedTags = prev.tags.map(t => {
                if (t.id === tagId) {
                    return {
                        ...t,
                        text: nextValue.text,
                        defaultValue: nextValue,
                        end: textChanged ? start + nextValue.text.length : t.end,
                    };
                }
                if (!textChanged) return t;

                if (t.start >= end) {
                    const delta = nextValue.text.length - oldTagText.length;
                    return {
                        ...t,
                        start: t.start + delta,
                        end: t.end + delta,
                    };
                }
                if (t.start < end && t.end > start) {
                    const delta = nextValue.text.length - oldTagText.length;
                    const newStart = Math.min(t.start, start);
                    const newEnd = Math.max(t.end + delta, start + nextValue.text.length);
                    return {
                        ...t,
                        start: newStart,
                        end: newEnd,
                        text: newCommandText.slice(newStart, newEnd),
                    };
                }
                return t;
            });

            const named = applyNaming({
                text: newCommandText,
                tags: updatedTags,
                placeholders: prev.placeholders || [],
                inputList: prev.inputList || [],
                outputList: prev.outputList || [],
            });

            return {
                ...prev,
                [textKey]: named.text,
                tags: named.tags,
                placeholders: named.placeholders,
                inputList: named.inputList,
                outputList: named.outputList,
            };
        });

        prevValueRef.current = newCommandText;

        if (focusEditor && textChanged) {
            setTimeout(() => {
                const ta = textareaRef.current;
                if (!ta) return;
                try {
                    ta.focus();
                    const pos = start + nextValue.text.length;
                    ta.setSelectionRange(pos, pos);
                } catch (e) {}
                scheduleSelectionSync();
            }, 0);
        }
    }, [formData, textKey, pushHistory, setFormData, textareaRef, scheduleSelectionSync, prevValueRef]);

    const removeTag = useCallback((tagId) => {
        pushHistory(formData);
        setFormData(prev => {
            const tag = prev.tags.find(t => t.id === tagId);
            if (!tag) return prev;
    
            const nextTags = prev.tags.filter(t => t.id !== tagId);
    
            let nextInput = prev.inputList || [];
            let nextOutput = prev.outputList || [];
    
            if (tag.type === 'param_var' && tag.var_name) {
                const stillUsed = nextTags.some(
                    t => t.type === 'param_var' && t.var_name === tag.var_name
                );
                if (!stillUsed) {
                    nextInput = nextInput.filter(
                        x => !(x.type === 'var' && x.name === tag.var_name)
                    );
                    nextOutput = nextOutput.filter(
                        x => !(x.type === 'var' && x.name === tag.var_name)
                    );
                }
            }
    
            const named = applyNaming({
                text: prev[textKey] || '',
                tags: nextTags,
                placeholders: prev.placeholders || [],
                inputList: nextInput,
                outputList: nextOutput,
            });
    
            return {
                ...prev,
                tags: named.tags,
                placeholders: named.placeholders,
                inputList: named.inputList,
                outputList: named.outputList,
            };
        });
    
        if (hoveredTagId === tagId) setHoveredTagId(null);
        if (editingArgGroupId === tagId) setEditingArgGroupId(null);
    }, [formData, pushHistory, setFormData, textKey, hoveredTagId, setHoveredTagId, editingArgGroupId, setEditingArgGroupId]);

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

    const updateVersionRequirement = useCallback((tagId, patch) => {
        pushHistory(formData);
        setFormData(prev => ({
            ...prev,
            tags: prev.tags.map(t => (
                t.id === tagId
                    ? { ...t, versionRequirement: { ...(t.versionRequirement || {}), ...patch } }
                    : t
            )),
        }));
    }, [formData, pushHistory, setFormData]);

    const addListItem = useCallback((listKey, item) => {
        pushHistory(formData);
        setFormData(prev => ({ ...prev, [listKey]: [...(prev[listKey] || []), item] }));
    }, [formData, pushHistory, setFormData]);

    const removeListItem = useCallback((listKey, index) => {
        pushHistory(formData);
        setFormData(prev => {
            const next = [...(prev[listKey] || [])];
            next.splice(index, 1);
            return { ...prev, [listKey]: next };
        });
    }, [formData, pushHistory, setFormData]);

    return {
        handleTextChange,
        createNormalTag,
        handleAddParamVar,
        handleAddArgGroup,
        updateParamVarDefault,
        removeTag,
        updateTagField,
        updateVersionRequirement,
        addListItem,
        removeListItem,
    };
}