// src/components/Navigate/SoftwareBase/FlowFileWindow/index.jsx
import { useEffect, useMemo, useRef, useState } from 'react';
import i18n from '../../../../i18n';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { FlowFileIcon } from '../../../icons/Function';
import useSoftwareCommandStore from '../../../../store/softwareCommandStore';
import { reidentifyContent } from '../EditorWindow/FlowEditor/utils/snapshot';

const TITLE_HEIGHT = 34;
const MIN_WIDTH = 560;
const MIN_HEIGHT = 380;
const BUNDLE_FORMAT = 'bioslurm-flow-bundle';
const BUNDLE_VERSION = 1;

const RESIZE_HANDLES = [
    { dir: 'n', cls: 'top-0 left-3 right-3 h-1.5 cursor-ns-resize' },
    { dir: 's', cls: 'bottom-0 left-3 right-3 h-1.5 cursor-ns-resize' },
    { dir: 'w', cls: 'top-3 bottom-3 left-0 w-1.5 cursor-ew-resize' },
    { dir: 'e', cls: 'top-3 bottom-3 right-0 w-1.5 cursor-ew-resize' },
    { dir: 'nw', cls: 'top-0 left-0 w-3 h-3 cursor-nwse-resize' },
    { dir: 'ne', cls: 'top-0 right-0 w-3 h-3 cursor-nesw-resize' },
    { dir: 'sw', cls: 'bottom-0 left-0 w-3 h-3 cursor-nesw-resize' },
    { dir: 'se', cls: 'bottom-0 right-0 w-3 h-3 cursor-nwse-resize' },
];

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), Math.max(min, max));
}

function initialRect(hostRect) {
    const bounds = hostRect || { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const width = Math.min(820, Math.max(MIN_WIDTH, bounds.width - 80));
    const height = Math.min(560, Math.max(MIN_HEIGHT, bounds.height - 80));
    return {
        x: Math.round(bounds.left + Math.max(0, (bounds.width - width) / 2)),
        y: Math.round(bounds.top + Math.max(0, (bounds.height - height) / 2)),
        width,
        height,
    };
}

function ImportIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 3v12" />
            <path d="M7 10l5 5 5-5" />
            <path d="M5 19h14" />
        </svg>
    );
}

function ExportIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 15V3" />
            <path d="M7 8l5-5 5 5" />
            <path d="M5 19h14" />
        </svg>
    );
}

function isFlowRecord(record) {
    const content = record?.content_json || {};
    return record?.command_type === 'flow' || content.kind === 'flow' || Array.isArray(content.nodes);
}

function bundleItemFromRecord(record) {
    const flow = isFlowRecord(record);
    return {
        name: record.name || i18n.t('flowFileWindow.untitledFlow'),
        category: record.category || '',
        // 数据库里 flow 记录也可能存成 command_type=software，
        // 以 content_json.kind/nodes 为准，避免导出后再导入被识别成 unit。
        command_type: flow ? 'flow' : (record.command_type || 'software'),
        source_id: record.source_id || null,
        root_source_id: record.root_source_id || null,
        data_source: record.data_source || (record.source_id || record.root_source_id ? 'copy' : 'new'),
        content_json: record.content_json || {},
    };
}

function normalizeBundleItems(parsed) {
    if (!parsed || typeof parsed !== 'object') return [];
    const raw = Array.isArray(parsed.items)
        ? parsed.items
        : (Array.isArray(parsed.flows) ? parsed.flows : []);
    return raw
        .filter((item) => item && typeof item === 'object')
        .map((item, index) => {
            const content = item.content_json && typeof item.content_json === 'object' ? item.content_json : {};
            const flow = item.command_type === 'flow'
                || content.kind === 'flow'
                || Array.isArray(content.nodes);
            return {
                ...item,
                key: item.id || `import-${index}-${item.name || ''}`,
                name: item.name || i18n.t('flowFileWindow.untitledFlow'),
                category: item.category || '',
                command_type: flow ? 'flow' : (item.command_type || 'software'),
                content_json: content,
            };
        });
}

// 导入后的节点没有对应的本地记录，但保留原 source 链用于溯源；
// 用 imported 标记避免以后把这个外部记录当成可刷新的本地记录。
function markImportedSource(value) {
    if (Array.isArray(value)) {
        value.forEach(markImportedSource);
        return;
    }
    if (!value || typeof value !== 'object') return;
    if (value.source && typeof value.source === 'object') {
        value.source = {
            ...value.source,
            imported: true,
        };
    }
    Object.values(value).forEach(markImportedSource);
}

function KindBadge({ flow }) {
    return (
        <span className={`px-1.5 py-0.5 rounded text-[10px] flex-shrink-0 ${flow ? 'bg-[#f0eaff] text-[#7B61FF]' : 'bg-[#e6f7ef] text-[#2f8f5b]'}`}>
            {flow ? 'flow' : 'unit'}
        </span>
    );
}

const OPTIONS = [
    { key: 'import', get label() { return i18n.t('flowFileWindow.importFromFile'); }, icon: ImportIcon },
    { key: 'export', get label() { return i18n.t('flowFileWindow.exportToFile'); }, icon: ExportIcon },
];

export default function FlowFileWindow({ open, onClose, hostRef }) {
    const { t } = useTranslation();
    const getWorkspaceRect = () => {
        const host = hostRef?.current;
        if (host?.getBoundingClientRect) {
            const hostRect = host.getBoundingClientRect();
            if (hostRect.width > 0 && hostRect.height > 0) {
                let left = hostRect.left;
                // 只能压住软件页自己的侧栏，不能盖住 BioSlurm 最外层图标栏。
                const rail = host.querySelector?.('[data-bioslurm-left-rail]')
                    || document.querySelector('[data-bioslurm-left-rail]');
                const railRect = rail?.getBoundingClientRect?.();
                if (railRect && railRect.width > 0) {
                    left = Math.max(left, railRect.right);
                }
                left = Math.min(hostRect.right, left);
                return {
                    left,
                    top: hostRect.top,
                    width: Math.max(0, hostRect.right - left),
                    height: hostRect.height,
                    right: hostRect.right,
                    bottom: hostRect.bottom,
                };
            }
        }
        return {
            left: 0,
            top: 0,
            width: window.innerWidth,
            height: window.innerHeight,
            right: window.innerWidth,
            bottom: window.innerHeight,
        };
    };

    const [rect, setRect] = useState(() => initialRect());
    const [maximized, setMaximized] = useState(false);
    const [minimized, setMinimized] = useState(false);
    const [active, setActive] = useState('import');
    const restoreRectRef = useRef(null);
    const windowRef = useRef(null);

    const commands = useSoftwareCommandStore((state) => state.commands);
    const fetchCommands = useSoftwareCommandStore((state) => state.fetchCommands);

    const [exportSearch, setExportSearch] = useState('');
    const [selectedExportIds, setSelectedExportIds] = useState([]);
    const [importFileName, setImportFileName] = useState('');
    const [importItems, setImportItems] = useState([]);
    const [selectedImportKeys, setSelectedImportKeys] = useState([]);
    const [importSearch, setImportSearch] = useState('');
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState(null);

    useEffect(() => {
        if (!open) return undefined;
        const onKeyDown = (event) => {
            if (event.key === 'Escape') onClose?.();
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [open, onClose]);

    useEffect(() => {
        if (!open || !maximized) return undefined;
        const syncToHost = () => {
            const hostRect = getWorkspaceRect();
            setRect({
                x: hostRect.left,
                y: hostRect.top,
                width: Math.max(320, hostRect.width),
                height: Math.max(240, hostRect.height),
            });
        };
        window.addEventListener('resize', syncToHost);
        return () => window.removeEventListener('resize', syncToHost);
    }, [open, maximized]);

    useEffect(() => {
        if (open) {
            setRect(initialRect(getWorkspaceRect()));
            setMaximized(false);
            setMinimized(false);
            setActive('import');
            setExportSearch('');
            setSelectedExportIds([]);
            setImportFileName('');
            setImportItems([]);
            setSelectedImportKeys([]);
            setImportSearch('');
            setNotice(null);
            fetchCommands?.();
        }
    }, [open, fetchCommands]);

    const exportCandidates = useMemo(() => {
        const keyword = exportSearch.trim().toLowerCase();
        if (!keyword) return commands;
        return commands.filter((record) => `${record.name || ''} ${record.category || ''}`.toLowerCase().includes(keyword));
    }, [commands, exportSearch]);

    const visibleImportItems = useMemo(() => {
        const keyword = importSearch.trim().toLowerCase();
        if (!keyword) return importItems;
        return importItems.filter((item) => `${item.name || ''} ${item.category || ''}`.toLowerCase().includes(keyword));
    }, [importItems, importSearch]);

    if (!open) return null;

    const startDrag = (event) => {
        if (event.button !== 0 || maximized) return;
        event.preventDefault();
        const startX = event.clientX;
        const startY = event.clientY;
        const startRect = rect;
        const bounds = getWorkspaceRect();
        const latest = { x: startRect.x, y: startRect.y };
        let frame = 0;
        const apply = () => {
            frame = 0;
            if (!windowRef.current) return;
            windowRef.current.style.left = `${latest.x}px`;
            windowRef.current.style.top = `${latest.y}px`;
            windowRef.current.style.width = `${startRect.width}px`;
            windowRef.current.style.height = `${startRect.height}px`;
        };
        const onMove = (moveEvent) => {
            latest.x = clamp(startRect.x + moveEvent.clientX - startX, bounds.left, window.innerWidth - 120);
            latest.y = clamp(startRect.y + moveEvent.clientY - startY, bounds.top, window.innerHeight - TITLE_HEIGHT);
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            document.body.style.userSelect = '';
            document.body.style.cursor = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setRect((prev) => ({ ...prev, x: latest.x, y: latest.y }));
        };
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'move';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const startResize = (direction) => (event) => {
        if (event.button !== 0 || maximized || minimized) return;
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startY = event.clientY;
        const startRect = rect;
        const bounds = getWorkspaceRect();
        const latest = { ...startRect };
        let frame = 0;
        const apply = () => {
            frame = 0;
            if (!windowRef.current) return;
            windowRef.current.style.left = `${latest.x}px`;
            windowRef.current.style.top = `${latest.y}px`;
            windowRef.current.style.width = `${latest.width}px`;
            windowRef.current.style.height = `${latest.height}px`;
        };
        const onMove = (moveEvent) => {
            const dx = moveEvent.clientX - startX;
            const dy = moveEvent.clientY - startY;
            let { x, y, width, height } = startRect;
            if (direction.includes('e')) width = Math.max(MIN_WIDTH, startRect.width + dx);
            if (direction.includes('s')) height = Math.max(MIN_HEIGHT, startRect.height + dy);
            if (direction.includes('w')) {
                width = Math.max(MIN_WIDTH, startRect.width - dx);
                x = startRect.x + startRect.width - width;
            }
            if (direction.includes('n')) {
                height = Math.max(MIN_HEIGHT, startRect.height - dy);
                y = startRect.y + startRect.height - height;
            }
            x = clamp(x, bounds.left, window.innerWidth - 120);
            y = clamp(y, bounds.top, window.innerHeight - TITLE_HEIGHT);
            width = Math.min(width, window.innerWidth - x);
            height = Math.min(height, window.innerHeight - y);
            latest.x = x;
            latest.y = y;
            latest.width = width;
            latest.height = height;
            if (!frame) frame = requestAnimationFrame(apply);
        };
        const onUp = () => {
            if (frame) cancelAnimationFrame(frame);
            document.body.style.userSelect = '';
            window.removeEventListener('mousemove', onMove);
            window.removeEventListener('mouseup', onUp);
            setRect({ x: latest.x, y: latest.y, width: latest.width, height: latest.height });
        };
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
    };

    const toggleMaximize = () => {
        if (maximized) {
            setRect(restoreRectRef.current || initialRect(getWorkspaceRect()));
            setMaximized(false);
            return;
        }
        restoreRectRef.current = rect;
        const hostRect = getWorkspaceRect();
        setRect({
            x: hostRect.left,
            y: hostRect.top,
            width: Math.max(320, hostRect.width),
            height: Math.max(240, hostRect.height),
        });
        setMaximized(true);
        setMinimized(false);
    };

    const toggleExportId = (id) => {
        setSelectedExportIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
    };

    const toggleImportKey = (key) => {
        setSelectedImportKeys((prev) => (prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]));
    };

    const handleExport = async () => {
        const selected = commands.filter((record) => selectedExportIds.includes(record.id));
        if (selected.length === 0) {
            setNotice({ type: 'error', text: t('flowFileWindow.selectExportFirst') });
            return;
        }
        const bundle = {
            format: BUNDLE_FORMAT,
            version: BUNDLE_VERSION,
            exported_at: new Date().toISOString(),
            items: selected.map(bundleItemFromRecord),
        };
        const stamp = new Date().toISOString().slice(0, 10);
        const saveDialog = window.electronAPI?.dialogSaveFlowFile;
        if (typeof saveDialog !== 'function') {
            setNotice({ type: 'error', text: t('flowFileWindow.saveDialogMissing') });
            return;
        }
        setBusy(true);
        try {
            const result = await saveDialog({
                defaultName: `BioSlurm-flows-${stamp}.bsflow`,
                content: JSON.stringify(bundle, null, 2),
            });
            if (result?.success) {
                setNotice({ type: 'success', text: t('flowFileWindow.exportedCount', { count: selected.length }) });
            } else if (result?.error) {
                setNotice({ type: 'error', text: result.error });
            }
        } finally {
            setBusy(false);
        }
    };

    const applyImportContent = (content, fileName, nameSuffix = '') => {
        let parsed;
        try {
            parsed = JSON.parse(content || '{}');
        } catch (_) {
            setNotice({ type: 'error', text: t('flowFileWindow.invalidFile') });
            return false;
        }
        let items = normalizeBundleItems(parsed);
        if (items.length === 0) {
            setNotice({ type: 'error', text: t('flowFileWindow.noFlowsInFile') });
            return false;
        }
        if (nameSuffix) {
            items = items.map((item) => ({ ...item, name: `${item.name}${nameSuffix}` }));
        }
        setImportFileName(fileName || t('flowFileWindow.flowFile'));
        setImportItems(items);
        setSelectedImportKeys(items.map((item) => item.key));
        setImportSearch('');
        setNotice({ type: 'success', text: t('flowFileWindow.readCount', { count: items.length }) });
        return true;
    };

    const handleLoadSample = async () => {
        const loadSample = window.electronAPI?.dialogLoadFlowSample;
        if (typeof loadSample !== 'function') {
            setNotice({ type: 'error', text: t('flowSample.sampleLoadFailed') });
            return;
        }
        setBusy(true);
        setNotice(null);
        try {
            const result = await loadSample();
            if (!result?.success) {
                setNotice({
                    type: 'error',
                    text: result?.error || t('flowSample.sampleNotFound'),
                });
                return;
            }
            applyImportContent(result.content, result.name || result.path?.split(/[\\/]/).pop(), '(sample)');
        } finally {
            setBusy(false);
        }
    };

    const handleChooseImportFile = async () => {
        const openDialog = window.electronAPI?.dialogOpenFlowFile;
        if (typeof openDialog !== 'function') {
            setNotice({ type: 'error', text: t('flowFileWindow.openDialogMissing') });
            return;
        }
        setBusy(true);
        setNotice(null);
        try {
            const result = await openDialog();
            if (!result?.success) {
                if (result?.error) setNotice({ type: 'error', text: result.error });
                return;
            }
            applyImportContent(result.content, result.path?.split(/[\\/]/).pop() || t('flowFileWindow.flowFile'));
        } finally {
            setBusy(false);
        }
    };

    const handleImport = async () => {
        const selected = importItems.filter((item) => selectedImportKeys.includes(item.key));
        if (selected.length === 0) {
            setNotice({ type: 'error', text: t('flowFileWindow.selectImportFirst') });
            return;
        }
        setBusy(true);
        let imported = 0;
        const errors = [];
        try {
            for (const item of selected) {
                // 导入等同一次深拷贝：节点、连线、edge_meta 全部重新生成 ID，
                // 不能沿用文件里原有的节点 id，否则会和本地已有流程冲突。
                let nextContent = item.content_json || {};
                try {
                    nextContent = reidentifyContent(JSON.parse(JSON.stringify(nextContent)), null);
                    markImportedSource(nextContent);
                } catch (_) {
                    nextContent = item.content_json || {};
                }
                const result = await window.electronAPI?.softwareCommandSave?.({
                    name: item.name,
                    category: item.category,
                    command_type: item.command_type,
                    content_json: nextContent,
                    data_source: 'import',
                    source_id: item.source_id || null,
                    root_source_id: item.root_source_id || null,
                });
                if (result?.success) imported += 1;
                else errors.push(result?.error || item.name);
            }
            await fetchCommands?.();
            if (imported > 0) {
                setNotice({
                    type: 'success',
                    text: errors.length > 0
                        ? t('flowFileWindow.importedWithErrors', { imported, failed: errors.length })
                        : t('flowFileWindow.importedCount', { count: imported }),
                });
                setImportItems((prev) => prev.filter((item) => !selectedImportKeys.includes(item.key)));
                setSelectedImportKeys([]);
            } else {
                setNotice({ type: 'error', text: errors[0] || t('flowFileWindow.importFailed') });
            }
        } finally {
            setBusy(false);
        }
    };

    const windowStyle = minimized
        ? { left: rect.x, top: rect.y, width: Math.min(360, rect.width), height: TITLE_HEIGHT }
        : { left: rect.x, top: rect.y, width: rect.width, height: rect.height };

    return createPortal(
        <div className="fixed inset-0 z-[90000] pointer-events-none">
            <div
                ref={windowRef}
                className="pointer-events-auto absolute flex flex-col bg-[#f7f7f7] border border-[#a8a8a8] shadow-2xl overflow-hidden"
                style={windowStyle}
                role="dialog"
                aria-label={t('flowFileWindow.flowFiles')}
            >
                <div
                    className="h-[34px] flex-shrink-0 flex items-center gap-2 px-2.5 bg-[#e8e8e8] border-b border-[#c8c8c8] select-none cursor-move"
                    onMouseDown={startDrag}
                    onDoubleClick={toggleMaximize}
                >
                    <FlowFileIcon className="w-4 h-4 text-[#03b8c4]" />
                    <span className="text-[12px] font-semibold text-[#444]">{t('flowFileWindow.flowFiles')}</span>
                    <div className="ml-auto flex items-center gap-1 px-2 flex-shrink-0" onMouseDown={(event) => event.stopPropagation()}>
                        <button
                            type="button"
                            onClick={() => setMinimized((value) => !value)}
                            className="w-6 h-6 flex items-center justify-center rounded text-[#555] hover:bg-[#d0d0d0]"
                            title={minimized ? t('flowFileWindow.restore') : t('flowFileWindow.minimize')}
                        >
                            {minimized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" fill="currentColor"><rect width="10" height="1" y="4.5" /></svg>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={toggleMaximize}
                            className="w-6 h-6 flex items-center justify-center rounded text-[#555] hover:bg-[#d0d0d0]"
                            title={maximized ? t('flowFileWindow.restore') : t('flowFileWindow.maximize')}
                        >
                            {maximized ? (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="1" y="1" width="8" height="8" /><rect x="0.5" y="0.5" width="6" height="6" /></svg>
                            ) : (
                                <svg viewBox="0 0 10 10" className="w-3 h-3" stroke="currentColor" strokeWidth="1.2" fill="none"><rect x="0.5" y="0.5" width="9" height="9" /></svg>
                            )}
                        </button>
                        <button
                            type="button"
                            onClick={onClose}
                            className="w-6 h-6 flex items-center justify-center rounded text-[#555] hover:bg-red-500 hover:text-white"
                            title={t('flowFileWindow.close')}
                        >✕</button>
                    </div>
                </div>

                {!minimized && (
                    <div className="flex-1 min-h-0 flex">
                        <aside className="w-40 flex-shrink-0 bg-[#efefef] border-r border-[#d0d0d0] p-2 flex flex-col gap-1">
                            <div className="px-2 pb-1 text-[10px] font-semibold tracking-wide text-[#999] uppercase">{t('flowFileWindow.flowFiles')}</div>
                            {OPTIONS.map(({ key, label, icon: Icon }) => (
                                <button
                                    key={key}
                                    type="button"
                                    onClick={() => { setActive(key); setNotice(null); }}
                                    className={`w-full flex items-center gap-2 px-2 py-2 rounded text-left text-[12px] transition-colors ${active === key
                                        ? 'bg-white text-[#2f6fd0] shadow-sm font-medium'
                                        : 'text-[#555] hover:bg-white/70'}`}
                                >
                                    <Icon className="w-4 h-4 flex-shrink-0" />
                                    <span className="truncate">{label}</span>
                                </button>
                            ))}
                            <div className="mt-auto px-2 py-1 text-[10px] leading-4 text-[#aaa]">
                                {t('flowFileWindow.offlineShare')}
                            </div>
                        </aside>

                        <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#fafafa]">
                            <div className="px-5 pt-4 pb-2 flex items-center gap-3 flex-shrink-0 overflow-hidden">
                                <div className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${active === 'import' ? 'bg-[#e6f7f8] text-[#03a9b5]' : 'bg-[#eef1ff] text-[#5c6bc0]'}`}>
                                    {active === 'import' ? <ImportIcon className="w-5 h-5" /> : <ExportIcon className="w-5 h-5" />}
                                </div>
                                <div className="flex-1 min-w-0 overflow-hidden">
                                    <div className="text-[14px] font-semibold text-[#333] whitespace-nowrap">{active === 'import' ? t('flowFileWindow.importTitle') : t('flowFileWindow.exportTitle')}</div>
                                    <div className="text-[11px] text-[#888] mt-0.5 truncate whitespace-nowrap">
                                        {active === 'import' ? t('flowFileWindow.importSubtitle') : t('flowFileWindow.exportSubtitle')}
                                    </div>
                                </div>
                                {active === 'import' && (
                                    <div className="ml-auto flex items-center gap-2 min-w-0 max-w-[55%] flex-shrink-0">
                                        {importFileName && (
                                            <span className="min-w-0 max-w-[130px] truncate text-[11px] text-[#888]" title={importFileName}>
                                                {t('flowFileWindow.fileItems', { name: importFileName, count: importItems.length })}
                                            </span>
                                        )}
                                        <button
                                            type="button"
                                            onClick={handleChooseImportFile}
                                            disabled={busy}
                                            className="px-3 h-8 rounded bg-[#03a9b5] text-white text-[11px] hover:bg-[#02939d] disabled:opacity-50 flex-shrink-0 whitespace-nowrap"
                                        >{importItems.length > 0 ? t('flowFileWindow.reselect') : t('flowFileWindow.selectFile')}</button>
                                    </div>
                                )}
                            </div>

                            {active === 'export' ? (
                                <div className="flex-1 min-h-0 flex flex-col px-5 pb-4">
                                    <div className="mt-2 flex items-center gap-2 flex-shrink-0">
                                        <input
                                            value={exportSearch}
                                            onChange={(event) => setExportSearch(event.target.value)}
                                            placeholder={t('flowFileWindow.searchLocal')}
                                            className="flex-1 h-8 bg-white border border-[#d0d0d0] rounded px-2 text-[12px] outline-none focus:border-[#4a90d9]"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setSelectedExportIds(exportCandidates.map((record) => record.id))}
                                            className="px-2.5 h-8 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#555] hover:bg-[#f0f0f0]"
                                        >{t('flowFileWindow.selectAll')}</button>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedExportIds([])}
                                            className="px-2.5 h-8 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#555] hover:bg-[#f0f0f0]"
                                        >{t('flowFileWindow.clear')}</button>
                                    </div>
                                    <div className="mt-2 flex-1 min-h-0 overflow-y-auto thin-scrollbar border border-[#e0e0e0] rounded bg-white p-2">
                                        {exportCandidates.length === 0 ? (
                                            <div className="h-full min-h-[180px] flex items-center justify-center text-[12px] text-[#999]">{t('flowFileWindow.noExportTop')}</div>
                                        ) : (
                                            <div className="grid grid-cols-2 gap-2">
                                                {exportCandidates.map((record) => {
                                                    const checked = selectedExportIds.includes(record.id);
                                                    return (
                                                        <label
                                                            key={record.id}
                                                            className={`flex items-center gap-2 min-w-0 px-2.5 py-2 rounded border cursor-pointer transition-colors ${checked ? 'border-[#9ec7ee] bg-[#f3f8ff]' : 'border-[#e4e4e4] hover:bg-[#f8f8f8]'}`}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                checked={checked}
                                                                onChange={() => toggleExportId(record.id)}
                                                                className="w-3.5 h-3.5 accent-[#4a90d9] flex-shrink-0"
                                                            />
                                                            <span className="flex-1 min-w-0 truncate text-[12px] text-[#444]">{record.name || t('flowFileWindow.untitled')}</span>
                                                            <KindBadge flow={isFlowRecord(record)} />
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                    <div className="mt-3 flex items-center justify-between gap-3 flex-shrink-0">
                                        <div className="flex items-center gap-2 min-w-0">
                                            {notice && (
                                                <span className={`truncate text-[11px] ${notice.type === 'error' ? 'text-[#b03030]' : 'text-[#2f7d4a]'}`}>{notice.text}</span>
                                            )}
                                            <span className="flex-shrink-0 text-[11px] text-[#888]">{t('flowFileWindow.selectedCount', { selected: selectedExportIds.length, total: commands.length })}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleExport}
                                            disabled={busy || selectedExportIds.length === 0}
                                            className="px-4 py-1.5 rounded bg-[#4a90d9] text-white text-[12px] hover:bg-[#3a7bc8] disabled:opacity-50 disabled:cursor-not-allowed"
                                        >{busy ? t('flowFileWindow.exporting') : t('flowFileWindow.exportSelected')}</button>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex-1 min-h-0 flex flex-col px-5 pb-4">
                                    <div className="mt-2 flex items-center gap-2 flex-shrink-0">
                                        <input
                                            value={importSearch}
                                            onChange={(event) => setImportSearch(event.target.value)}
                                            placeholder={t('flowFileWindow.searchFileFlows')}
                                            disabled={importItems.length === 0}
                                            className="flex-1 h-8 bg-white border border-[#d0d0d0] rounded px-2 text-[12px] outline-none focus:border-[#4a90d9] disabled:bg-[#f5f5f5] disabled:text-[#aaa]"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => setSelectedImportKeys(visibleImportItems.map((item) => item.key))}
                                            disabled={importItems.length === 0}
                                            className="px-2 h-8 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#555] hover:bg-[#f0f0f0] disabled:opacity-50 disabled:cursor-not-allowed"
                                        >{t('flowFileWindow.selectAll')}</button>
                                        <button
                                            type="button"
                                            onClick={() => setSelectedImportKeys([])}
                                            disabled={importItems.length === 0}
                                            className="px-2 h-8 rounded border border-[#d0d0d0] bg-white text-[11px] text-[#555] hover:bg-[#f0f0f0] disabled:opacity-50 disabled:cursor-not-allowed"
                                        >{t('flowFileWindow.clear')}</button>
                                    </div>

                                    {importItems.length === 0 ? (
                                        <div className="mt-3 flex-1 min-h-0 rounded border border-dashed border-[#c8d4dc] bg-white flex flex-col items-center justify-center px-4 text-center">
                                            <FlowFileIcon className="w-12 h-12 text-[#9adfe3]" />
                                            <div className="mt-3 text-[12px] text-[#555]">{t('flowFileWindow.notSelectedFile')}</div>
                                            <div className="mt-1 text-[11px] text-[#999]">{t('flowFileWindow.supportedFile')}</div>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="mt-1 flex-1 min-h-0 overflow-y-auto thin-scrollbar border border-[#e0e0e0] rounded bg-white p-2">
                                                <div className="grid grid-cols-2 gap-2">
                                                    {visibleImportItems.map((item) => {
                                                        const checked = selectedImportKeys.includes(item.key);
                                                        return (
                                                            <label
                                                                key={item.key}
                                                                className={`flex items-center gap-2 min-w-0 px-2.5 py-2 rounded border cursor-pointer transition-colors ${checked ? 'border-[#9ec7ee] bg-[#f3f8ff]' : 'border-[#e4e4e4] hover:bg-[#f8f8f8]'}`}
                                                            >
                                                                <input
                                                                    type="checkbox"
                                                                    checked={checked}
                                                                    onChange={() => toggleImportKey(item.key)}
                                                                    className="w-3.5 h-3.5 accent-[#4a90d9] flex-shrink-0"
                                                                />
                                                                <span className="flex-1 min-w-0 truncate text-[12px] text-[#444]">{item.name}</span>
                                                                <KindBadge flow={item.command_type === 'flow' || item.content_json?.kind === 'flow' || Array.isArray(item.content_json?.nodes)} />
                                                            </label>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        </>
                                    )}

                                    <div className="mt-3 flex items-center justify-between gap-3 flex-shrink-0">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <button
                                                type="button"
                                                onClick={handleLoadSample}
                                                disabled={busy}
                                                className="flex-shrink-0 px-2.5 py-1 rounded border border-[#c8d4dc] bg-white text-[#4a90d9] text-[11px] hover:bg-[#eef7ff] disabled:opacity-50 disabled:cursor-not-allowed"
                                            >{t('flowSample.loadSample')}</button>
                                            {notice && (
                                                <span className={`truncate text-[11px] ${notice.type === 'error' ? 'text-[#b03030]' : 'text-[#2f7d4a]'}`}>{notice.text}</span>
                                            )}
                                            <span className="flex-shrink-0 text-[11px] text-[#888]">{t('flowFileWindow.selectedKeys', { count: selectedImportKeys.length })}</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleImport}
                                            disabled={busy || selectedImportKeys.length === 0}
                                            className="px-4 py-1.5 rounded bg-[#4a90d9] text-white text-[12px] hover:bg-[#3a7bc8] disabled:opacity-50 disabled:cursor-not-allowed"
                                        >{busy ? t('flowFileWindow.importing') : t('flowFileWindow.importSelected')}</button>
                                    </div>
                                </div>
                            )}
                        </main>
                    </div>
                )}

                {!maximized && !minimized && RESIZE_HANDLES.map((handle) => (
                    <div
                        key={handle.dir}
                        onMouseDown={startResize(handle.dir)}
                        className={`absolute z-20 ${handle.cls}`}
                    />
                ))}
            </div>
        </div>,
        document.body
    );
}
