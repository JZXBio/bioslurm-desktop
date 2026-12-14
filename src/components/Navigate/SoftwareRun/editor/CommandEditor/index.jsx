// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/index.jsx
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import useSoftwareCommandStore from '../../../../../store/softwareCommandStore';
import useQuickUseStore from '../../../../../store/quickUseStore';
import { WarningIcon } from '../../../../icons/System';

import { TYPING_DEBOUNCE_MS } from './constants';
import { deriveVariables, normalizeInitialContent, ensurePlaceholderRanges, ensureResourceRanges } from './utils';
import { normalizeResources } from './utils/resources';
import {
    normalizeColor,
    colorToCss,
    nextPlaceholderNumber,
    makeUniquePlaceholderName,
    randomSaturatedColor,
} from './utils/naming';
import { useCommandHistory } from './hooks/useCommandHistory';
import { useSelectionSync } from './hooks/useSelectionSync';
import { useTagOperations } from './hooks/useTagOperations';
import { useSplitLayout, DIVIDER_HEIGHT } from './hooks/useSplitLayout';
import { useCommandMutations } from './hooks/useCommandMutations';
import { useDeleteInEditor } from '../../hooks/useDeleteInEditor';
import { registerSave } from '../saveRegistry';
import { ExtractRecordIcon } from '../../../../icons/Navigate';
import { addExtractedHistory } from '../../history';

import Toolbar from './components/Toolbar';
import EditorCanvas from './components/TokenEditor';
import ListEditor from './components/ListEditor';
import MainCommandList from './components/MainCommandList';
import SectionBox from './components/SectionBox';
import ScriptListEditor from './components/ScriptListEditor';
import PlaceholderList from './components/ParamVarList/PlaceholderList';
import PlaceholderRow from './components/ParamVarList/PlaceholderRow';

import ConfirmDialog from '../../shared/ConfirmDialog';

// ============================================================
// 递归查找 node
// ============================================================
function findNodeById(nodes, nodeId) {
    if (!Array.isArray(nodes)) return null;
    for (const n of nodes) {
        if (n.id === nodeId) return n;
        if (n.snapshot?.nodes) {
            const found = findNodeById(n.snapshot.nodes, nodeId);
            if (found) return found;
        }
    }
    return null;
}

const EXECUTOR_KEY_PREFIX = 'executorKey:';
const MIN_COL_WIDTH = 150;

function parseCategoryLabel(raw) {
    if (!raw) return '';
    if (typeof raw === 'string') {
        const text = raw.trim();
        if (!text) return '';
        try {
            const parsed = JSON.parse(text);
            // 兼容旧格式：category 列里存的是 {"category":"xxx", ...}
            if (parsed && typeof parsed === 'object' && parsed.category) {
                return String(parsed.category);
            }
        } catch (e) {
            // 不是 JSON，本身就是分类名
        }
        // 🔥 关键：像 "2222" / "123" 这种分类名本身是合法 JSON（会解析成数字），
        //    以前这里直接走到 return ''，导致列表有分类、编辑器分类却显示空。原样返回即可。
        return raw;
    }
    if (typeof raw === 'object' && raw.category) {
        return String(raw.category);
    }
    return '';
}

export default function CommandEditor({
    initialData,
    rootFlowId,
    nodeId,
    inlineMode = false,
    onClose,
    minimized = false,
    maximized = false,
    onMinimize,
    onToggleMaximize,
    onSaved,
    onNameChange,
    tabId,
    tabActive = true,
    onDirtyChange,
    onDraftChange,
    runMode = false,
    onSaveSnapshot,
}) {
    const { t } = useTranslation();
    const saveCommand = useSoftwareCommandStore(s => s.saveCommand);
    const deleteCommand = useSoftwareCommandStore(s => s.deleteCommand);
    const quickItems = useQuickUseStore(s => s.items);

    const initialFormData = useMemo(() => {
        const normalized = normalizeInitialContent(initialData);
        const normalizedPlaceholders = ensurePlaceholderRanges(normalized.raw_command || '', normalized.placeholders || []);
        return {
            id: initialData?.id || '',
            name: initialData?.name || '',
            category: parseCategoryLabel(initialData?.category),
            ...normalized,
            id: initialData?.id || normalized.id || '',
            name: initialData?.name || normalized.name || '',
            category: parseCategoryLabel(initialData?.category) || normalized.category || '',
            placeholders: normalizedPlaceholders,
            resourceRanges: ensureResourceRanges(normalized.raw_command || '', normalized.resourceRanges),
            resources: normalizeResources(initialData?.resources || normalized.resources),
        };
    }, []); // eslint-disable-line

    const [formData, setFormData] = useState(initialFormData);
    const [formError, setFormError] = useState('');
    const [noteOpen, setNoteOpen] = useState(false);
    const noteRef = useRef(null);
    useEffect(() => {
        if (!noteOpen) return undefined;
        const onDown = (e) => {
            if (noteRef.current && noteRef.current.contains(e.target)) return;
            setNoteOpen(false);
        };
        document.addEventListener('mousedown', onDown, true);
        return () => document.removeEventListener('mousedown', onDown, true);
    }, [noteOpen]);
    const [caretHint, setCaretHint] = useState(null);
    const [listPhPopover, setListPhPopover] = useState(null);

    // ---- 本层是否有未保存修改（子层内容不算；本层命令内容/名称/分类算） ----
    const dirtySignature = useMemo(() => JSON.stringify({
        name: formData.name || '',
        category: formData.category || '',
        raw_command: formData.raw_command || '',
        tags: formData.tags || [],
        placeholders: formData.placeholders || [],
        inputList: formData.inputList || [],
        outputList: formData.outputList || [],
        scripts: formData.scripts || [],
        note: formData.note || '',
        resources: formData.resources || {},
        resourceRanges: formData.resourceRanges || [],
    }), [formData]);

    const latestSignatureRef = useRef(dirtySignature);
    latestSignatureRef.current = dirtySignature;
    const cleanSignatureRef = useRef(dirtySignature);

    const [dirtyReady, setDirtyReady] = useState(false);
    const [isDirty, setIsDirty] = useState(false);

    // 等初始化（含异步规范化）稳定后再开始比较，避免刚打开就显示“未保存”
    useEffect(() => {
        const id = setTimeout(() => {
            cleanSignatureRef.current = latestSignatureRef.current;
            setIsDirty(false);
            setDirtyReady(true);
        }, 0);
        return () => clearTimeout(id);
    }, []);

    useEffect(() => {
        if (!dirtyReady) return;
        setIsDirty(dirtySignature !== cleanSignatureRef.current);
    }, [dirtySignature, dirtyReady]);

    // 只在真的脏了之后才上报，避免重挂载时把父级的 dirty 标记清掉
    const reportedDirtyRef = useRef(false);
    useEffect(() => {
        if (!dirtyReady) return;
        if (isDirty) {
            reportedDirtyRef.current = true;
            onDirtyChange?.(true);
        } else if (reportedDirtyRef.current) {
            reportedDirtyRef.current = false;
            onDirtyChange?.(false);
        }
    }, [isDirty, onDirtyChange, dirtyReady]);

    const markClean = useCallback(() => {
        cleanSignatureRef.current = latestSignatureRef.current;
        setIsDirty(false);
    }, []);

    // 草稿回写到 tab（防抖），这样切 tab 再回来内容还在
    const draftCbRef = useRef(onDraftChange);
    draftCbRef.current = onDraftChange;
    const draftTimerRef = useRef(null);
    useEffect(() => {
        if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        draftTimerRef.current = setTimeout(() => {
            draftCbRef.current?.({ ...formData });
        }, 400);
        return () => {
            if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
        };
    }, [formData]);

    const lastReportedNameRef = useRef(formData.name || '');
    useEffect(() => {
        const cur = formData.name || '';
        if (cur === lastReportedNameRef.current) return;
        lastReportedNameRef.current = cur;
        onNameChange?.(cur);
    }, [formData.name, onNameChange]);

    useEffect(() => {
        if (!formError) return;
        const t = setTimeout(() => setFormError(''), 3000);
        return () => clearTimeout(t);
    }, [formError]);

    const textareaRef = useRef(null);
    const prevValueRef = useRef(formData.raw_command);
    const typingTimerRef = useRef(null);
    const isTypingRef = useRef(false);

    const [hoveredTagId, setHoveredTagId] = useState(null);
    const [scrollToTagId, setScrollToTagId] = useState(null);
    const [executorOverlay, setExecutorOverlay] = useState(null);
    const [editingArgGroupId, setEditingArgGroupId] = useState(null);
    const [editingNoteValue, setEditingNoteValue] = useState('');
    const [mainAddOpen, setMainAddOpen] = useState(false);
    const [revealAll, setRevealAll] = useState(false);
    const [pendingDeleteInEditor, setPendingDeleteInEditor] = useState(null);

    const nameMeasureRef = useRef(null);
    const [nameInputWidth, setNameInputWidth] = useState(200);

    const [portalTarget, setPortalTarget] = useState(null);
    useEffect(() => {
        if (inlineMode) return;
        const el = document.querySelector('[data-software-command="true"]');
        setPortalTarget(el);
    }, [inlineMode]);

    useEffect(() => {
        if (nameMeasureRef.current) {
            const textWidth = nameMeasureRef.current.getBoundingClientRect().width;
            const finalWidth = Math.min(1000, Math.max(200, textWidth + 40));
            setNameInputWidth(finalWidth);
        }
    }, [formData.name]);

    const bodyRef = useRef(null);

    // 🔥 仅使用高度和拖拽方法
    const { topHeight, handleSplitMouseDown } = useSplitLayout({
        bodyRef,
        portalTarget,
    });

    // ============================================================
    // 五列宽度拖拽逻辑
    // ============================================================
    const [colWidths, setColWidths] = useState({
        col1: null, col2: null, col3: null, col4: null, col5: null,
    });
    const resizingRef = useRef(null);

    const handleColResizeStart = useCallback((colKey, e) => {
        e.preventDefault();
        e.stopPropagation();
        let startWidth = colWidths[colKey];
        if (startWidth === null) {
            const parentEl = e.target.parentElement;
            if (parentEl) {
                const colEl = parentEl.querySelector(`[data-col-key="${colKey}"]`);
                if (colEl) startWidth = colEl.getBoundingClientRect().width;
            }
        }
        if (!startWidth) startWidth = 200;

        const startX = e.clientX;
        resizingRef.current = { colKey, startX, startWidth };
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';

        let frame = 0;
        let latestWidth = startWidth;
        const flush = () => {
            frame = 0;
            if (!resizingRef.current) return;
            setColWidths(prev => ({ ...prev, [colKey]: latestWidth }));
        };
        const onMove = (ev) => {
            if (!resizingRef.current) return;
            const delta = ev.clientX - resizingRef.current.startX;
            latestWidth = Math.max(MIN_COL_WIDTH, resizingRef.current.startWidth + delta);
            if (!frame) frame = requestAnimationFrame(flush);
        };

        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            resizingRef.current = null;
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
    }, [colWidths]);

    const variables = useMemo(() => deriveVariables(formData.tags), [formData.tags]);

    const {
        pushHistory,
        pushHistoryIfChanged,
        applySnapshot,
        undo,
        redo,
        formDataRef,
        syncRef,
    } = useCommandHistory(initialFormData, 'raw_command');

    const setFormDataSafe = useCallback((arg) => {
        if (typeof arg === 'function') {
            setFormData((prev) => {
                const next = arg(prev);
                syncRef(next);
                return next;
            });
        } else {
            syncRef(arg);
            setFormData(arg);
        }
    }, [syncRef, setFormData]);

    const selection = useSelectionSync({
        textareaRef,
        text: formData.raw_command || '',
        tags: formData.tags,
    });

    const ops = useTagOperations({
        formData,
        formDataRef,
        setFormData: setFormDataSafe,
        textKey: 'raw_command',
        lines: selection.lines,
        textareaRef,
        pushHistory,
        pushHistoryIfChanged,
        prevValueRef,
        scheduleSelectionSync: selection.scheduleSelectionSync,
        typingTimerRef,
        isTypingRef,
        TYPING_DEBOUNCE_MS,
        setHoveredTagId,
        hoveredTagId,
        editingArgGroupId,
        setEditingArgGroupId,
        showToast: (msg) => setFormError(msg),
    });

    const mutations = useCommandMutations({
        formData,
        setFormData: setFormDataSafe,
        pushHistory,
        saveCommand,
        onClose,
    });

    const sortedPlaceholders = useMemo(() => {
        return [...(formData.placeholders || [])].sort((a, b) => {
            const numA = parseInt((a.name || '').replace(/\D/g, ''), 10) || 0;
            const numB = parseInt((b.name || '').replace(/\D/g, ''), 10) || 0;
            return numA - numB;
        });
    }, [formData.placeholders]);

    const hasPlaceholdersInCommand = useMemo(() => {
        return (formData.tags || []).some(
            (t) =>
                t.type === 'param_var' &&
                t.start >= 0 &&
                t.end > t.start &&
                Array.isArray(t.defaultValue?.ranges) &&
                t.defaultValue.ranges.length > 0
        );
    }, [formData.tags]);

    useEffect(() => {
        if (!hasPlaceholdersInCommand && revealAll) setRevealAll(false);
    }, [hasPlaceholdersInCommand, revealAll]);

    const missingInputPlaceholders = useMemo(() => {
        const usedInInput = new Set();
        const usedInCommand = new Set();

        for (const item of formData.inputList || []) {
            if (!item || item.type !== 'literal') continue;
            const ranges = item.value?.ranges;
            if (Array.isArray(ranges)) {
                for (const r of ranges) if (r && r.name) usedInInput.add(r.name);
            }
        }

        const text = String(formData.raw_command || '');
        const re = /\[([A-Za-z0-9_]+)\]/g;
        let m;
        while ((m = re.exec(text)) !== null) usedInCommand.add(m[1]);

        return (formData.placeholders || []).filter(p => {
            if (!p || !p.name) return false;
            if (p.mode !== 'free') return false;
            if (!usedInCommand.has(p.name)) return false;
            return !usedInInput.has(p.name);
        });
    }, [formData.inputList, formData.raw_command, formData.placeholders]);

    const handleRemovePlaceholder = useCallback((id) => {
        mutations.removePlaceholderCascade(id);
    }, [mutations]);

    const handlePlaceholderValueChange = useCallback((name, value) => {
        const ph = (formData.placeholders || []).find(p => p.name === name);
        if (!ph) return;
        mutations.updatePlaceholder(ph.id, value);
    }, [formData.placeholders, mutations]);

    const openListPlaceholder = useCallback((name, rect) => {
        const ph = (formData.placeholders || []).find(p => p.name === name);
        if (!ph) return;
        const width = 300;
        let left = rect.left;
        if (typeof window !== 'undefined' && left + width > window.innerWidth - 8) {
            left = Math.max(8, rect.right - width);
        }
        setListPhPopover({ ph, left, top: rect.bottom + 4 });
    }, [formData.placeholders]);

    const addPlaceholderAtCursor = useCallback((kind = 'free') => {
        if (!selection.selectionState?.active) {
            setFormError(t('commandEditor.cursorFirst'));
            return false;
        }
        const mode = kind === 'extension' ? 'auto_match' : (kind === 'variable' ? 'pre_select' : 'free');
        const list = formData.placeholders || [];
        const n = nextPlaceholderNumber(list);
        const name = makeUniquePlaceholderName(list, mode, n);
        const token = `[${name}]`;
        const text = formData.raw_command || '';
        const start = Math.max(0, Math.min(selection.selectionState.start ?? text.length, text.length));
        const end = Math.max(start, Math.min(selection.selectionState.end ?? start, text.length));
        const nextText = text.slice(0, start) + token + text.slice(end);

        const item = {
            id: `ph_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            name,
            value: '',
            display: mode === 'free' ? '_____' : '',
            color: randomSaturatedColor(),
            mode,
            choices: [],
        };

        setFormDataSafe(prev => ({
            ...prev,
            placeholders: [...(prev.placeholders || []), item],
        }));
        ops.handleTextChange(nextText, {
            id: item.id,
            start,
            end: start + token.length,
        });
        setCaretHint({ offset: start + token.length, nonce: Date.now() });
        return true;
    }, [formData, ops, selection.selectionState, setFormDataSafe, textareaRef]);

    const insertExistingPlaceholderAtCursor = useCallback((name) => {
        if (!selection.selectionState?.active) return false;
        const text = formData.raw_command || '';
        const start = Math.max(0, Math.min(selection.selectionState.start ?? text.length, text.length));
        const end = Math.max(start, Math.min(selection.selectionState.end ?? start, text.length));
        const token = `[${name}]`;
        ops.handleTextChange(text.slice(0, start) + token + text.slice(end), {
            name,
            start,
            end: start + token.length,
        });
        setCaretHint({ offset: start + token.length, nonce: Date.now() });
        return true;
    }, [formData.raw_command, ops, selection.selectionState, textareaRef]);

    const insertResourceAtCursor = useCallback((tokenName) => {
        if (!selection.selectionState?.active) {
            setFormError(t('commandEditor.cursorFirst'));
            return false;
        }
        const text = formData.raw_command || '';
        const start = Math.max(0, Math.min(selection.selectionState.start ?? text.length, text.length));
        const end = Math.max(start, Math.min(selection.selectionState.end ?? start, text.length));
        const token = `{{${tokenName}}}`;
        ops.handleTextChange(text.slice(0, start) + token + text.slice(end), null, {
            name: tokenName,
            start,
            end: start + token.length,
        });
        setCaretHint({ offset: start + token.length, nonce: Date.now() });
        return true;
    }, [formData.raw_command, ops, selection.selectionState]);

    const startEditArgGroupNote = useCallback((gid, currentNote) => {
        setEditingArgGroupId(gid);
        setEditingNoteValue(currentNote || '');
    }, []);

    const commitArgGroupNote = useCallback(() => {
        if (!editingArgGroupId) return;
        const gid = editingArgGroupId;
        const value = editingNoteValue;
        pushHistory(formData);
        setFormDataSafe(prev => ({
            ...prev,
            tags: prev.tags.map(t => (t.id === gid ? { ...t, note: value } : t)),
        }));
        setEditingArgGroupId(null);
        setEditingNoteValue('');
    }, [editingArgGroupId, editingNoteValue, formData, pushHistory, setFormDataSafe]);

    const cancelArgGroupNote = useCallback(() => {
        setEditingArgGroupId(null);
        setEditingNoteValue('');
    }, []);

    const deleteEditingArgGroup = useCallback(() => {
        if (!editingArgGroupId) return;
        const gid = editingArgGroupId;
        setEditingArgGroupId(null);
        setEditingNoteValue('');
        ops.removeTag(gid);
    }, [editingArgGroupId, ops]);

    useEffect(() => {
        if (!tabActive) return undefined;
        const applyFn = (snapshot) => applySnapshot(snapshot, {
            setFormData: setFormDataSafe,
            prevValueRef,
            setHoveredTagId,
            setEditingArgGroupId,
            setSelectionState: selection.setSelectionState,
            setSelectionInfo: selection.setSelectionInfo,
        });

        const handleKeyDown = (e) => {
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;

            const ctrl = e.ctrlKey || e.metaKey;
            if (!ctrl) return;
            const key = e.key.toLowerCase();

            if (key === 'z' && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                undo(applyFn);
                return;
            }
            if ((key === 'z' && e.shiftKey) || key === 'y') {
                e.preventDefault();
                e.stopPropagation();
                redo(applyFn);
                return;
            }
        };
        document.addEventListener('keydown', handleKeyDown, true);
        return () => document.removeEventListener('keydown', handleKeyDown, true);
    }, [tabActive, undo, redo, applySnapshot, setFormDataSafe, selection.setSelectionState, selection.setSelectionInfo]);

    const mainCommands = useMemo(() => {
        const map = new Map();
        for (const t of formData.tags) {
            if (t.type !== 'executor') continue;
            const text = (t.text || '').trim();
            if (!text) continue;
            const key = text;
            if (!map.has(key)) map.set(key, { key, text, tags: [] });
            map.get(key).tags.push(t);
        }
        const list = Array.from(map.values());
        list.sort((a, b) => a.text.localeCompare(b.text, 'en', { sensitivity: 'case' }));
        return list;
    }, [formData.tags]);

    const removeExecutorByKey = useCallback((key) => {
        const ids = formData.tags.filter(t => t.type === 'executor' && (t.text || '').trim() === key).map(t => t.id);
        if (ids.length === 0) return;

        pushHistory(formData);
        setFormDataSafe(prev => ({
            ...prev,
            tags: prev.tags.filter(t => !(t.type === 'executor' && ids.includes(t.id))),
        }));

        if (typeof hoveredTagId === 'string' && hoveredTagId.startsWith(EXECUTOR_KEY_PREFIX)) {
            const hk = hoveredTagId.slice(EXECUTOR_KEY_PREFIX.length);
            if (hk === key) setHoveredTagId(null);
        }
    }, [formData, pushHistory, setFormDataSafe, hoveredTagId]);

    const handleAddExecutorByText = useCallback((text) => {
        const trimmed = (text || '').trim();
        if (!trimmed) return;
        const placeholderNames = new Set((formData.placeholders || []).map((p) => p.name));
        const tokens = trimmed.match(/\[([A-Za-z0-9_]+)\]/g) || [];
        if (tokens.some((token) => placeholderNames.has(token.slice(1, -1)))) {
            setFormError(t('commandEditor.noPlaceholderInMain'));
            return;
        }
        if (/\{\{(CPU|RAM|GPU)\}\}/.test(trimmed)) {
            setFormError(t('commandEditor.noResourceTag'));
            return;
        }
        const exists = formData.tags.some(t => t.type === 'executor' && (t.text || '').trim() === trimmed);
        if (exists) {
            setFormError(t('commandEditor.nameExists', { name: trimmed }));
            return;
        }

        pushHistory(formData);
        setFormDataSafe(prev => ({
            ...prev,
            tags: [
                ...prev.tags,
                {
                    id: `tag_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                    type: 'executor',
                    start: -1, end: -1,
                    text: trimmed,
                    var_name: '', note: '',
                    versionRequirement: { mode: 'any', value: '' },
                    manual: true,
                },
            ],
        }));
    }, [formData, pushHistory, setFormDataSafe]);

    // 素材库 · 快速使用
    const quickRootId = nodeId ? rootFlowId : (formData.id || initialData?.id || '');
    const quickNodeId = nodeId || null;
    const quickKey = quickRootId ? `${quickRootId}::${quickNodeId || 'root'}` : '';
    const inQuickUse = !!quickKey && (quickItems || []).some((it) => it.key === quickKey);
    const handleAddToQuickUse = useCallback(() => {
        if (!quickRootId) return;
        useQuickUseStore.getState().toggle({
            key: quickKey,
            rootId: quickRootId,
            nodeId: quickNodeId,
            name: formData.name || t('commandEditor.untitled'),
            kind: 'command',
            category: formData.category || '',
            addedAt: Date.now(),
        });
    }, [formData.name, formData.category, quickKey, quickNodeId, quickRootId]);

    // 提取当前命令为一条独立记录（不改当前记录）
    const handleExtractRecord = useCallback(async () => {
        try {
            const snapshot = {
                kind: 'command',
                name: (formData.name || '').trim() || t('commandEditor.untitled'),
                category: formData.category || '',
                raw_command: formData.raw_command || '',
                resources: normalizeResources(formData.resources),
                resourceRanges: Array.isArray(formData.resourceRanges) ? formData.resourceRanges.map(r => ({ name: r.name, start: r.start, end: r.end })) : [],
                tags: formData.tags || [],
                variables: formData.variables || [],
                inputList: formData.inputList || [],
                outputList: formData.outputList || [],
                note: formData.note || '',
                scripts: formData.scripts || [],
                placeholders: formData.placeholders || [],
            };
            const res = await saveCommand({
                id: undefined,
                // 提取出来的是一条复制记录，名字带上“(复制)”
                name: `${snapshot.name || t('commandEditor.untitled')}${t('commandEditor.copiedName')}`,
                category: snapshot.category,
                command_type: 'software',
                content_json: snapshot,
                data_source: 'copy',
            });
            if (res?.success) {
                useSoftwareCommandStore.getState().fetchCommands?.();
                addExtractedHistory({
                    id: res.id || res.record?.id,
                    name: res.name || `${snapshot.name || t('commandEditor.untitled')}${t('commandEditor.copiedName')}`,
                    kind: 'command',
                });
                setFormError(t('commandEditor.extractedOk'));
            } else {
                setFormError(t('commandEditor.extractFailed', { error: res?.error || t('softwareCondaPython.unknown') }));
            }
        } catch (e) {
            setFormError(t('commandEditor.extractError', { error: e.message }));
        }
    }, [formData, saveCommand]);

    const handleSave = useCallback(async () => {
        if (!formData.name.trim()) {
            setFormError(t('commandEditor.nameRequired'));
            return;
        }

        const newSnapshot = {
            kind: 'command',
            name: formData.name,
            category: formData.category,
            raw_command: formData.raw_command,
            resources: normalizeResources(formData.resources),
            resourceRanges: Array.isArray(formData.resourceRanges) ? formData.resourceRanges.map(r => ({ name: r.name, start: r.start, end: r.end })) : [],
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
                ...item,
                shape: item.shape === 'dir' ? 'dir' : (item.shape === 'scalar' ? 'scalar' : 'path'),
            })),
            outputList: (formData.outputList || []).map(item => ({
                ...item,
                shape: item.shape === 'dir' ? 'dir' : (item.shape === 'scalar' ? 'scalar' : 'path'),
            })),
            note: formData.note || '',
            scripts: (formData.scripts || []).map(s => ({
                id: s.id,
                name: (s.name || '').trim(),
                content: s.content || '',
            })),
            placeholders: (formData.placeholders || []).map(p => {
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
                    mode: p.mode || 'free',
                    choices: Array.isArray(p.choices) ? [...p.choices] : [],
                    ranges: Array.isArray(p.ranges)
                        ? p.ranges.map((r) => ({ start: r.start, end: r.end }))
                        : [],
                };
            }),
        };

        if (runMode) {
            await onSaveSnapshot?.(newSnapshot);
            markClean();
            setFormError(t('commandEditor.savedToJob'));
            return;
        }

        if (rootFlowId && !nodeId) {
            try {
                const res = await saveCommand({
                    id: rootFlowId,
                    name: formData.name,
                    category: formData.category,
                    command_type: 'software',
                    content_json: newSnapshot,
                });

                if (!res.success) {
                    setFormError(t('commandEditor.saveFailed', { error: res.error || t('softwareCondaPython.unknown') }));
                    return;
                }

                markClean();
                setFormError(t('commandEditor.saved'));
                onSaved?.({ id: rootFlowId, name: formData.name, content_json: newSnapshot });
            } catch (e) {
                setFormError(t('commandEditor.saveError', { error: e.message }));
            }
            return;
        }

        if (rootFlowId && nodeId) {
            try {
                const resA = await window.electronAPI.softwareCommandGet(rootFlowId);
                if (!resA?.success || !resA.record) {
                    setFormError(t('commandEditor.rootDeleted'));
                    return;
                }

                const aRecord = resA.record;
                const aContent = aRecord.content_json || {};
                const targetNode = findNodeById(aContent.nodes, nodeId);

                if (!targetNode) {
                    setFormError(t('commandEditor.nodeRemoved'));
                    return;
                }

                targetNode.snapshot = { ...targetNode.snapshot, ...newSnapshot };

                const res = await window.electronAPI.softwareCommandSave({
                    id: rootFlowId,
                    name: aRecord.name,
                    category: aRecord.category,
                    command_type: 'software',
                    content_json: aContent,
                });

                if (!res?.success) {
                    setFormError(t('commandEditor.saveFailed', { error: res?.error || t('softwareCondaPython.unknown') }));
                    return;
                }

                markClean();
                setFormError(t('commandEditor.saved'));
                onSaved?.({
                    id: rootFlowId,
                    name: formData.name,
                    content_json: newSnapshot,
                    root_content_json: aContent,
                });
            } catch (e) {
                setFormError(t('commandEditor.saveError', { error: e.message }));
            }
            return;
        }

        const res = await mutations.saveCurrentCommand();
        if (res && !res.ok) {
            setFormError(res.error || t('commandEditor.saveFailedShort'));
            return;
        }
        setFormError('');

        const newId = res?.id || formData.id;
        const dropped = res?.droppedPlaceholderIds || [];

        if (dropped.length > 0) {
            setFormDataSafe(prev => ({
                ...prev,
                placeholders: (prev.placeholders || []).filter(
                    p => !dropped.includes(p.id)
                ),
            }));
        }

        if (newId && !formData.id) {
            setFormDataSafe(prev => ({ ...prev, id: newId }));
        }

        setFormError(dropped.length > 0
            ? t('commandEditor.autoCleaned', { count: dropped.length })
            : t('commandEditor.saved'));
        markClean();
        onSaved?.({ id: newId, name: formData.name, content_json: newSnapshot });
    }, [mutations, formData, rootFlowId, nodeId, onSaved, setFormDataSafe, saveCommand, markClean]);

    // 注册“保存”句柄，供关闭窗口时“保存全部”调用
    const saveRef = useRef(null);
    saveRef.current = handleSave;
    useEffect(() => {
        if (!tabId) return undefined;
        return registerSave(tabId, () => saveRef.current?.());
    }, [tabId]);

    const { doDelete: doDeleteInEditor } = useDeleteInEditor({
        rootFlowId,
        nodeId,
        formData,
        deleteCommand,
        onClose,
        setError: setFormError,
    });
    
    const handleDeleteInEditor = useCallback(() => {
        const canDelete = (rootFlowId && nodeId) || formData.id;
        if (!canDelete) return;
        setPendingDeleteInEditor({
            id: formData.id,
            name: formData.name || t('commandEditor.untitled'),
            isInside: !!(rootFlowId && nodeId),
        });
    }, [rootFlowId, nodeId, formData.id, formData.name]);
    
    const handleConfirmDeleteInEditor = useCallback(async () => {
        setPendingDeleteInEditor(null);
        await doDeleteInEditor();
    }, [doDeleteInEditor]);
    
    const handleCancelDeleteInEditor = useCallback(() => {
        setPendingDeleteInEditor(null);
    }, []);

    const outerStyle = inlineMode
        ? { position: 'absolute', inset: 0 }
        : maximized
            ? { position: 'absolute', inset: 0, zIndex: 50 }
            : {
                position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)',
                zIndex: 50, width: '1300px', maxWidth: 'calc(100vw - 40px)',
            };

    if (!inlineMode && !portalTarget) return null;
    if (minimized && !inlineMode) return null;

    const content = (
        <div
            className={inlineMode ? 'w-full h-full flex flex-col' : 'bg-black/40 flex items-center justify-center'}
            style={outerStyle}
        >
            <div
                className={`bg-[#ececec] shadow-2xl flex flex-col border border-[#c8c8c8] ${maximized && !inlineMode ? 'w-full h-full' : 'w-full rounded-sm'}`}
                style={inlineMode ? { flex: 1, minHeight: 0 } : (maximized ? { height: '100%' } : { height: '90vh', maxHeight: '95%' })}
            >
                <style>{`
                    .bioslurm-cmd-textarea::selection { background: transparent; }
                    .bioslurm-cmd-textarea::-moz-selection { background: transparent; }
                    @keyframes bioslurmFadeInOut {
                        0%   { opacity: 0; transform: translateY(-6px); }
                        10%  { opacity: 1; transform: translateY(0); }
                        85%  { opacity: 1; transform: translateY(0); }
                        100% { opacity: 0; transform: translateY(-6px); }
                    }
                `}</style>

                {/* 标题栏 */}
                <div className="h-8 px-3 border-b border-[#c8c8c8] flex justify-between items-center bg-[#e6e6e6] flex-shrink-0 gap-4">
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                        <span
                            ref={nameMeasureRef}
                            className="invisible absolute px-2 py-0.5 text-sm font-semibold whitespace-pre pointer-events-none"
                            style={{ fontFamily: 'inherit' }}
                        >
                            {formData.name || t('commandEditor.newCommandRequired')}
                        </span>

                        <div className="flex-shrink-0 flex items-center relative">
                            <input
                                type="text"
                                placeholder={t('commandEditor.newCommandRequired')}
                                value={formData.name}
                                onChange={(e) => {
                                    const val = e.target.value || '';
                                    if (val.length > 100) return;
                                    setFormDataSafe(prev => ({ ...prev, name: val }));
                                    onNameChange?.(val);
                                }}
                                style={{ width: `${nameInputWidth}px` }}
                                className={`bg-transparent rounded px-2 py-0.5 text-sm font-semibold text-[#1a1a1a] focus:outline-none transition-colors
                                    ${formData.name.trim() === ''
                                        ? 'bg-red-50 border-2 border-red-500 ring-2 ring-red-200'
                                        : 'border border-transparent hover:border-[#c8c8c8] focus:border-[#4a90d9] focus:bg-white'}`}
                            />
                        </div>

                        <div className="flex-shrink-0 flex items-center w-[120px] ml-2">
                            <input
                                type="text"
                                placeholder={t('commandEditor.addCategory')}
                                value={formData.category}
                                onChange={(e) => setFormDataSafe(prev => ({ ...prev, category: e.target.value }))}
                                className="w-full bg-transparent hover:bg-white/50 focus:bg-white border border-transparent hover:border-[#c8c8c8] focus:border-[#4a90d9] rounded px-2 py-0.5 text-xs text-[#666] focus:outline-none transition-colors"
                            />
                        </div>
                        <div ref={noteRef} className="relative flex-shrink-0 ml-2">
                            <button
                                type="button"
                                onClick={() => setNoteOpen((prev) => !prev)}
                                title={formData.note || t('commandEditor.addNote', { defaultValue: '备注信息...' })}
                                className={`w-[200px] truncate text-left bg-transparent hover:bg-white/50 border border-transparent hover:border-[#c8c8c8] rounded px-2 py-0.5 text-xs focus:outline-none ${formData.note ? 'text-[#666]' : 'text-[#aaa]'}`}
                            >
                                {formData.note || t('commandEditor.addNote', { defaultValue: '备注信息...' })}
                            </button>
                            {noteOpen && (
                                <div className="absolute left-0 top-full mt-1 z-[70] w-[200px] bg-white border border-[#c8c8c8] rounded shadow-xl p-2">
                                    <textarea
                                        autoFocus
                                        rows={4}
                                        maxLength={1000}
                                        value={formData.note}
                                        onChange={(e) => setFormDataSafe(prev => ({ ...prev, note: e.target.value.slice(0, 1000) }))}
                                        placeholder={t('commandEditor.notePlaceholder', { defaultValue: '输入备注，最多 1000 字' })}
                                        className="w-full resize-none rounded border border-[#d0d0d0] px-1.5 py-1 text-[11px] text-[#333] focus:outline-none focus:border-[#4a90d9]"
                                    />
                                    <div className="mt-1 flex items-center justify-between text-[10px] text-[#999]">
                                        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setFormDataSafe(prev => ({ ...prev, note: '' }))} className="hover:text-[#4a90d9]">清空</button>
                                        <span>{String(formData.note || '').length}/1000</span>
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-1 flex-shrink-0">
                        {!inlineMode && onMinimize && (
                            <button onClick={onMinimize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555555]">
                                <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                            </button>
                        )}
                        {!inlineMode && onToggleMaximize && (
                            <button onClick={onToggleMaximize} className="w-6 h-6 flex items-center justify-center rounded hover:bg-[#d0d0d0] text-[#555555]">
                                {maximized ? (
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                                ) : (
                                    <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                                )}
                            </button>
                        )}
                        <button onClick={onClose} className="w-6 h-6 flex items-center justify-center rounded hover:bg-red-500 hover:text-white text-[#555555]">✕</button>
                    </div>
                </div>

                {/* 主体容器 */}
                <div ref={bodyRef} className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[#f5f5f5] relative">
                    
                    {/* 🔥 顶部命令区：严格根据 topHeight 渲染 */}
                    <div 
                        className="flex flex-col flex-shrink-0 p-4 pb-2 overflow-hidden" 
                        style={{ height: `${topHeight}px` }}
                    >
                        <div className="flex-1 min-h-0 flex flex-col gap-2">
                            <div className="flex items-center gap-2">
                                <div className="flex-1 min-w-0">
                                    <Toolbar isScript={false} selectionInfo={selection.selectionInfo} onAddPlaceholder={addPlaceholderAtCursor} onAddArgGroup={ops.handleAddArgGroup} onAddMainCommand={() => ops.createNormalTag('executor')} placeholders={sortedPlaceholders} onInsertExistingPlaceholder={insertExistingPlaceholderAtCursor} resources={formData.resources} onResourceChange={(next) => setFormDataSafe((prev) => ({ ...prev, resources: next }))} onInsertResource={insertResourceAtCursor} />
                                </div>
                                {hasPlaceholdersInCommand && (
                                    <button
                                        type="button"
                                        onMouseDown={(e) => { e.preventDefault(); setRevealAll(true); }}
                                        onMouseUp={() => setRevealAll(false)}
                                        onMouseLeave={() => setRevealAll(false)}
                                        onTouchStart={(e) => { e.preventDefault(); setRevealAll(true); }}
                                        onTouchEnd={() => setRevealAll(false)}
                                        onTouchCancel={() => setRevealAll(false)}
                                        className={`flex-shrink-0 px-2 py-0.5 text-xs rounded border transition-colors select-none
                                            ${revealAll
                                                ? 'bg-[#4a90d9] border-[#4a90d9] text-white'
                                                : 'bg-white border-[#c8c8c8] text-[#555555] hover:bg-[#f0f0f0]'}`}
                                        title={t('commandEditor.placeholderAttrs')}
                                    >
                                        {t('commandEditor.placeholderEye')}
                                    </button>
                                )}
                            </div>
                            <div className="flex-1 min-h-0 relative">
                                <EditorCanvas
                                    textValue={formData.raw_command || ''} tags={formData.tags} placeholders={formData.placeholders || []} resourceRanges={formData.resourceRanges} resources={formData.resources} lines={selection.lines} isScript={false} maximized={false} placeholder="python train.py ..." fillHeight={true} showToast={(msg) => setFormError(msg)}
                                    selectionState={selection.selectionState} isFocused={selection.isFocused} hoveredTagId={hoveredTagId} setHoveredTagId={setHoveredTagId} onTagClick={(tagId) => setScrollToTagId(tagId)} executorOverlay={executorOverlay} setExecutorOverlay={setExecutorOverlay} updateExecutorVersionRequirement={ops.updateVersionRequirement} onRemoveExecutor={ops.removeTag}
                                    editingArgGroupId={editingArgGroupId} editingNoteValue={editingNoteValue} setEditingNoteValue={setEditingNoteValue} startEditArgGroupNote={startEditArgGroupNote} commitArgGroupNote={commitArgGroupNote} cancelArgGroupNote={cancelArgGroupNote} deleteEditingArgGroup={deleteEditingArgGroup} updateTagField={ops.updateTagField}
                                    onChangeText={ops.handleTextChange} onSelect={selection.handleSelect} onSelectOffsets={selection.applySelectionOffsets} onKeyUp={selection.handleSelect} onMouseUp={selection.handleSelect} onMouseDown={selection.handleMouseDown} onFocus={selection.handleFocus} onBlur={selection.handleBlur} textareaRef={textareaRef}
                                    revealAll={revealAll}
                                    onPlaceholderValueChange={handlePlaceholderValueChange}
                                    onPlaceholderChoicesChange={mutations.updatePlaceholderChoices}
                                    onPlaceholderDisplayChange={mutations.updatePlaceholderDisplay}
                                    onPlaceholderModeChange={mutations.updatePlaceholderMode}
                                    onPlaceholderColorChange={mutations.setPlaceholderColor}
                                    onRemovePlaceholder={mutations.removePlaceholderCascade}
                                    onUpdateTagField={ops.updateTagField}
                                    onRemoveTag={ops.removeTag}
                                    caretHint={caretHint}
                                    onCaretHintApplied={() => setCaretHint(null)}
                                />
                            </div>
                        </div>
                    </div>

                    {/* 拖拽条 */}
                    <div onMouseDown={handleSplitMouseDown} className="w-full bg-[#e0e0e0] hover:bg-[#4a90d9] cursor-row-resize flex-shrink-0 transition-colors relative z-10 border-y border-[#c8c8c8]" style={{ height: '8px' }} />

                    {/* 🔥 底部五列 */}
                    <div className="flex-1 flex min-h-0 overflow-hidden bg-[#f5f5f5]">
                        {/* 列 1 */}
                        <div className={`flex flex-col min-w-0 ${colWidths.col1 === null ? 'flex-1' : ''}`} style={{ width: colWidths.col1 !== null ? colWidths.col1 : undefined }} data-col-key="col1">
                            <div className="flex-[1] min-h-0 flex flex-col border-b border-[#c8c8c8]">
                                <SectionBox title={t('commandEditor.mainCommand')} count={mainCommands.length} onAdd={() => setMainAddOpen(true)} addTitle={t('commandEditor.addMainCommand')} className="flex-1 min-h-0 px-2 pt-2">
                                    <MainCommandList mainCommands={mainCommands} hoveredTagId={hoveredTagId} setHoveredTagId={setHoveredTagId} onRemoveCommand={removeExecutorByKey} onAddCustom={handleAddExecutorByText} onUpdateVersionCommand={(group, next) => group.tags.forEach(t => ops.updateVersionRequirement(t.id, next))} adding={mainAddOpen} onAddingChange={setMainAddOpen} />
                                </SectionBox>
                            </div>
                            <div className="flex-[1] min-h-0 flex flex-col">
                                <SectionBox title={t('commandEditor.subScripts')} count={formData.scripts.length} onAdd={mutations.addScript} addTitle={t('commandEditor.addScript')} className="flex-1 min-h-0 px-2 pt-2">
                                    <ScriptListEditor scripts={formData.scripts} onAdd={mutations.addScript} onUpdate={mutations.updateScript} onRemove={mutations.removeScript} />
                                </SectionBox>
                            </div>
                        </div>

                        <div onMouseDown={(e) => handleColResizeStart('col1', e)} className="w-px bg-[#c8c8c8] hover:bg-[#4a90d9] hover:w-[3px] cursor-col-resize flex-shrink-0 transition-all relative z-10" style={{ margin: '0 -1px' }} />

                        {/* 列 2 */}
                        <div className={`flex flex-col min-w-0 ${colWidths.col2 === null ? 'flex-1' : ''}`} style={{ width: colWidths.col2 !== null ? colWidths.col2 : undefined }} data-col-key="col2">
                            <SectionBox title={t('commandEditor.placeholders')} count={(formData.placeholders || []).length} onAdd={mutations.addPlaceholder} addTitle={t('commandEditor.addPlaceholder')} className="flex-1 min-h-0 px-2 pt-2">
                                <div className="h-full overflow-y-auto pr-1 thin-scrollbar">
                                    <PlaceholderList
                                        placeholders={sortedPlaceholders}
                                        onAddPlaceholder={mutations.addPlaceholder}
                                        onUpdatePlaceholderMode={mutations.updatePlaceholderMode}
                                        onUpdatePlaceholderChoices={mutations.updatePlaceholderChoices}
                                        onUpdatePlaceholderDisplay={mutations.updatePlaceholderDisplay}
                                        onRemovePlaceholder={handleRemovePlaceholder}
                                        onSetPlaceholderColor={mutations.setPlaceholderColor}
                                        onCommitPlaceholderColor={mutations.commitPlaceholderColor}
                                    />
                                </div>
                            </SectionBox>
                        </div>

                        <div onMouseDown={(e) => handleColResizeStart('col2', e)} className="w-px bg-[#c8c8c8] hover:bg-[#4a90d9] hover:w-[3px] cursor-col-resize flex-shrink-0 transition-all relative z-10" style={{ margin: '0 -1px' }} />

                        {/* 列 3：输入列表 */}
                        <div className={`flex flex-col min-w-0 ${colWidths.col4 === null ? 'flex-1' : ''}`} style={{ width: colWidths.col4 !== null ? colWidths.col4 : undefined }} data-col-key="col4">
                            <SectionBox
                                title={t('commandEditor.inputList')}
                                count={(formData.inputList || []).length}
                                onAdd={() => mutations.addListItem('inputList', { type: 'literal', value: '' })}
                                addTitle={t('commandEditor.addInput')}
                                className="flex-1 min-h-0 px-2 pt-2"
                                badge={
                                    missingInputPlaceholders.length > 0
                                        ? <UnusedPlaceholderBadge placeholders={missingInputPlaceholders} />
                                        : null
                                }
                            >
                                <div className="h-full overflow-y-auto pr-1 thin-scrollbar">
                                    <ListEditor listKey="inputList" list={formData.inputList || []} placeholders={formData.placeholders || []} onAdd={mutations.addListItem} onRemove={mutations.removeListItem} onUpdate={mutations.updateListItem} onPlaceholderValueChange={handlePlaceholderValueChange} onPlaceholderChoicesChange={mutations.updatePlaceholderChoices} onPlaceholderDisplayChange={mutations.updatePlaceholderDisplay} onPlaceholderModeChange={mutations.updatePlaceholderMode} onPlaceholderColorChange={mutations.setPlaceholderColor} onRemovePlaceholder={mutations.removePlaceholderCascade} />
                                </div>
                            </SectionBox>
                        </div>

                        <div onMouseDown={(e) => handleColResizeStart('col4', e)} className="w-px bg-[#c8c8c8] hover:bg-[#4a90d9] hover:w-[3px] cursor-col-resize flex-shrink-0 transition-all relative z-10" style={{ margin: '0 -1px' }} />

                        {/* 列 5 */}
                        <div className={`flex flex-col min-w-0 ${colWidths.col5 === null ? 'flex-1' : ''}`} style={{ width: colWidths.col5 !== null ? colWidths.col5 : undefined }} data-col-key="col5">
                            <SectionBox title={t('commandEditor.outputList')} count={(formData.outputList || []).length} onAdd={() => mutations.addListItem('outputList', { type: 'literal', value: '' })} addTitle={t('commandEditor.addOutput')} className="flex-1 min-h-0 px-2 pt-2">
                                <div className="h-full overflow-y-auto pr-1 thin-scrollbar">
                                    <ListEditor listKey="outputList" list={formData.outputList || []} placeholders={formData.placeholders || []} onAdd={mutations.addListItem} onRemove={mutations.removeListItem} onUpdate={mutations.updateListItem} onPlaceholderValueChange={handlePlaceholderValueChange} onPlaceholderChoicesChange={mutations.updatePlaceholderChoices} onPlaceholderDisplayChange={mutations.updatePlaceholderDisplay} onPlaceholderModeChange={mutations.updatePlaceholderMode} onPlaceholderColorChange={mutations.setPlaceholderColor} onRemovePlaceholder={mutations.removePlaceholderCascade} />
                                </div>
                            </SectionBox>
                        </div>
                    </div>
                </div>

                {/* 底部按钮 */}
                <div className="px-4 py-3 border-t border-[#c8c8c8] flex justify-between items-center gap-2 bg-[#e6e6e6] flex-shrink-0">
                    <div className="flex items-center gap-2">
                        {(!nodeId && formData.id) ? (
                            <button
                                onClick={handleDeleteInEditor}
                                className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] text-[#333] rounded hover:bg-[#f0f0f0] transition-colors"
                            >
                                {t('commandEditor.delete')}
                            </button>
                        ) : nodeId ? (
                            <button
                                type="button"
                                title={t('commandEditor.internalDeleteTitle')}
                                className="px-4 py-1.5 text-sm bg-[#eeeeee] border border-[#d8d8d8] text-[#9a9a9a] rounded cursor-not-allowed"
                                onClick={(e) => e.preventDefault()}
                            >
                                {t('commandEditor.delete')}
                            </button>
                        ) : null}
                        <button
                            onClick={handleExtractRecord}
                            className="px-3 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0] inline-flex items-center gap-1.5"
                            title={t('commandEditor.extractTitle')}
                        >
                            <ExtractRecordIcon className="w-3.5 h-3.5" />
                            {t('commandEditor.extractRecord')}
                        </button>
                        {!runMode && (
                        <button
                            onClick={handleAddToQuickUse}
                            disabled={!quickRootId}
                            className={`px-3 py-1.5 text-sm border rounded inline-flex items-center gap-1.5 ${
                                inQuickUse
                                    ? 'bg-white border-[#c8c8c8] text-[#333] hover:bg-[#f0f0f0]'
                                    : (!quickRootId
                                        ? 'bg-[#f5f5f5] border-[#d8d8d8] text-[#bbb] cursor-not-allowed'
                                        : 'bg-white border-[#c8c8c8] text-[#333] hover:bg-[#f0f0f0]')
                            }`}
                            title={!quickRootId ? t('commandEditor.quickSaveFirst') : (inQuickUse ? t('commandEditor.quickRemove') : t('commandEditor.quickAdd'))}
                        >
                            <span className={inQuickUse ? 'text-[#e8a33d]' : 'text-[#bbbbbb]'} style={{ fontSize: 13 }}>
                                {inQuickUse ? '★' : '☆'}
                            </span>
                            {inQuickUse ? t('commandEditor.addedToLibrary') : t('commandEditor.addToLibrary')}
                        </button>
                        )}
                    </div>

                    <div className="flex gap-2">
                        <button onClick={onClose} className="px-4 py-1.5 text-sm bg-white border border-[#c8c8c8] rounded hover:bg-[#f0f0f0]">{t('commandEditor.close')}</button>
                        <button
                            onClick={handleSave}
                            disabled={!formData.name.trim()}
                            className={`px-4 py-1.5 text-sm rounded transition-colors ${
                                !formData.name.trim()
                                    ? 'bg-[#c8c8c8] text-[#888888] cursor-not-allowed'
                                    : 'bg-[#4a90d9] text-white hover:bg-[#3a7bc8]'
                            }`}
                            title={!formData.name.trim() ? t('commandEditor.nameFirst') : t('commandEditor.save')}
                        >
                            {runMode ? t('commandEditor.saveSnapshot') : t('commandEditor.save')}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );

    return (
        <>
            {inlineMode
                ? content
                : createPortal(content, portalTarget)
            }

            {formError && (
                <div className="fixed inset-0 z-[3000000] flex items-center justify-center pointer-events-none" style={{ animation: 'bioslurmFadeInOut 3s ease-in-out forwards' }}>
                    <div
                        className={`px-4 py-2 rounded-lg shadow-2xl text-sm max-w-[420px] whitespace-pre-wrap break-words
                            ${formError.startsWith('✅')
                                ? 'bg-[#1e3a1e] border border-[#4a9d4a] text-[#a8e6a8]'
                                : 'bg-black/75 text-white'}`}
                        style={{ backdropFilter: 'blur(4px)' }}
                    >
                        {!formError.startsWith('✅') && '⚠️ '}
                        {formError}
                    </div>
                </div>
            )}

            {pendingDeleteInEditor && (
                <ConfirmDialog
                    title={pendingDeleteInEditor.isInside ? t('commandEditor.removeFromFlow') : t('commandEditor.deleteCommand')}
                    message={
                        pendingDeleteInEditor.isInside
                            ? t('commandEditor.removeNodeMessage', { name: pendingDeleteInEditor.name })
                            : t('commandEditor.deleteCommandMessage', { name: pendingDeleteInEditor.name })
                    }
                    onConfirm={handleConfirmDeleteInEditor}
                    onCancel={handleCancelDeleteInEditor}
                />
            )}
            {listPhPopover && createPortal(
                <div
                    data-list-ph-popover="true"
                    className="fixed z-[2000000] bg-white border border-[#c8c8c8] rounded shadow-xl p-1.5 min-w-[280px]"
                    style={{ left: listPhPopover.left, top: listPhPopover.top }}
                    onMouseDown={(e) => e.stopPropagation()}
                >
                    <div className="flex justify-end mb-1">
                        <button type="button" className="text-[11px] text-[#999]" onClick={() => setListPhPopover(null)}>{t('commandEditor.close')}</button>
                    </div>
                    <PlaceholderRow
                        item={listPhPopover.ph}
                        onUpdatePlaceholderMode={mutations.updatePlaceholderMode}
                        onUpdatePlaceholderChoices={mutations.updatePlaceholderChoices}
                        onUpdatePlaceholderDisplay={mutations.updatePlaceholderDisplay}
                        onRemovePlaceholder={(id) => { mutations.removePlaceholderCascade(id); setListPhPopover(null); }}
                        onSetPlaceholderColor={mutations.setPlaceholderColor}
                        onCommitPlaceholderColor={mutations.commitPlaceholderColor}
                        embeddedMenus
                    />
                </div>,
                document.body
            )}
        </>
    );
}

function UnusedPlaceholderBadge({ placeholders }) {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const timerRef = useRef(null);
    const rootRef = useRef(null);

    const show = () => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        setOpen(true);
    };
    const hide = () => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => setOpen(false), 120);
    };

    useEffect(() => {
        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
        };
    }, []);

    const rect = rootRef.current?.getBoundingClientRect();
    const popupTop = rect ? Math.max(8, rect.top - 4) : 0;
    const popupRight = typeof window !== 'undefined' && rect
        ? window.innerWidth - rect.left + 8
        : 0;

    return (
        <div
            ref={rootRef}
            className="relative flex items-center"
            onMouseEnter={show}
            onMouseLeave={hide}
        >
            <span
                className="inline-flex items-center justify-center cursor-help select-none"
                aria-label={t('commandEditor.freeStringMissing')}
            >
                <WarningIcon className="w-3.5 h-3.5" />
            </span>

            {open && rect && createPortal(
                <div
                    className="fixed z-[200000] pointer-events-none"
                    style={{ right: popupRight, top: popupTop }}
                >
                    <div className="bg-white border border-[#d0d0d0] rounded
                                    shadow-2xl px-3 py-2 text-[11px] text-[#333333]
                                    min-w-[200px] max-w-[300px]">
                        <div className="text-[#B8860B] font-medium mb-1.5">
                            {t('commandEditor.freeStringCount', { count: placeholders.length })}
                        </div>
                        <div className="flex flex-col gap-1">
                            {placeholders.map(p => {
                                const c = p && p.color ? normalizeColor(p.color) : { h: 0, s: 0, l: 50 };
                                const cCss = colorToCss(c);
                                return (
                                    <div key={p.id} className="flex items-center gap-1.5 min-w-0">
                                        <span
                                            className="inline-block flex-shrink-0"
                                            style={{
                                                width: 8, height: 8, background: cCss,
                                                border: '1px solid rgba(0,0,0,0.2)',
                                            }}
                                        />
                                        <span className="font-mono truncate text-[#333333]">
                                            {p.name}
                                        </span>
                                    </div>
                                );
                            })}
                        </div>
                        <div className="text-[10px] text-[#888888] mt-1.5 pt-1.5 border-t border-[#e0e0e0]">
                            {t('commandEditor.freeStringHint')}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
}