import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import EditorWindow from './editor';
import i18n from '../../../i18n';

function updateAtPath(content, path, snapshot) {
    if (path.length === 0) return snapshot;
    const [head, ...rest] = path;
    return {
        ...content,
        nodes: (content?.nodes || []).map((node) => (
            node.id === head
                ? { ...node, snapshot: updateAtPath(node.snapshot || {}, rest, snapshot) }
                : node
        )),
    };
}

function snapshotAtPath(content, path) {
    let current = content;
    for (const nodeId of path) {
        const node = (current?.nodes || []).find((item) => item.id === nodeId);
        if (!node?.snapshot) return null;
        current = node.snapshot;
    }
    return current;
}

function buildInitialTabs(content, name, initialPath) {
    const rootKind = Array.isArray(content?.nodes) ? 'flow' : 'command';
    const rootName = name || content?.name || i18n.t('softwareRunMisc.untitled');
    const rootTab = {
        id: 'root',
        kind: rootKind,
        title: rootName,
        name: rootName,
        segments: [{ name: rootName, kind: rootKind }],
        editData: { ...(content || {}), name: name || content?.name || '' },
        rootFlowId: null,
        nodeId: null,
        path: [],
        dirty: false,
    };
    const tabs = [rootTab];
    let current = content;
    const path = [];
    let segments = [...rootTab.segments];
    for (const nodeId of initialPath || []) {
        const node = (current?.nodes || []).find((item) => item.id === nodeId);
        if (!node?.snapshot) break;
        path.push(nodeId);
        const kind = Array.isArray(node.snapshot.nodes) ? 'flow' : 'command';
        const childName = node.snapshot.name || node.source?.name || i18n.t('softwareRunMisc.untitled');
        segments = [...segments, { name: childName, kind }];
        current = node.snapshot;
    }
    if (path.length > 0) {
        const target = snapshotAtPath(content, path);
        if (target) {
            const targetId = `node_${path.join('_')}`;
            return {
                tabs: [{
                    id: targetId,
                    kind: Array.isArray(target.nodes) ? 'flow' : 'command',
                    title: target.name || i18n.t('softwareRunMisc.untitled'),
                    name: target.name || i18n.t('softwareRunMisc.untitled'),
                    segments,
                    editData: target,
                    rootFlowId: null,
                    nodeId: null,
                    path: [...path],
                    dirty: false,
                }],
                activeId: targetId,
            };
        }
    }
    return { tabs, activeId: tabs[tabs.length - 1].id };
}

export default function RunFlowViewer({ content, name, titleBarSlot, initialRect, initialPath, onRectChange, onClose, onSaveSnapshot, slurmMode = false, resourceOverrides = {}, onResourceOverrideChange }) {
    const hostRef = useRef(null);
    const initialViewer = useState(() => buildInitialTabs(content, name, initialPath))[0];
    const [rootContent, setRootContent] = useState(content || {});
    const [activeId, setActiveId] = useState(initialViewer.activeId);
    const [minimized, setMinimized] = useState(false);
    const [maximized, setMaximized] = useState(false);
    const [tabs, setTabs] = useState(initialViewer.tabs);

    const openChild = (tab, detail, node) => {
        const path = [...tab.path, detail.nodeId];
        const child = node?.snapshot;
        if (!child) return;
        const tabId = `node_${path.join('_')}`;
        const kind = detail.kind === 'flow' ? 'flow' : 'command';
        const childName = child.name || i18n.t('softwareRunMisc.untitled');
        setTabs((prev) => (
            prev.some((item) => item.id === tabId)
                ? prev
                : [...prev, {
                    id: tabId,
                    kind,
                    title: childName,
                    name: childName,
                    segments: [...(tab.segments || []), { name: childName, kind }],
                    editData: child,
                    rootFlowId: null,
                    nodeId: null,
                    path,
                    dirty: false,
                }]
        ));
        setActiveId(tabId);
    };

    const saveSnapshot = (tab, snapshot) => {
        if (tab.id === 'root') {
            setRootContent(snapshot);
            setTabs((prev) => prev.map((item) => (
                item.id === 'root'
                    ? { ...item, title: snapshot.name || item.title, name: snapshot.name || item.name, editData: snapshot }
                    : item
            )));
            onSaveSnapshot?.(snapshot);
            return;
        }
        const next = updateAtPath(rootContent, tab.path, snapshot);
        setRootContent(next);
        setTabs((prev) => prev.map((item) => {
            if (item.id === tab.id) {
                return { ...item, title: snapshot.name || item.title, name: snapshot.name || item.name, editData: snapshot, dirty: false };
            }
            if (item.id === 'root') {
                return { ...item, editData: { ...next, _sync_v: Date.now() } };
            }
            return item;
        }));
        onSaveSnapshot?.(next);
    };

    const closeTab = (tabId) => {
        const remaining = tabs.filter((item) => item.id !== tabId);
        if (remaining.length === 0) {
            onClose();
            return;
        }
        setTabs(remaining);
        if (activeId === tabId) setActiveId(remaining[remaining.length - 1].id);
    };

    const openSegment = (tabId, segmentIndex) => {
        const tab = tabs.find((item) => item.id === tabId);
        if (!tab) return;
        const targetPath = (tab.path || []).slice(0, segmentIndex);
        const targetId = segmentIndex === 0 ? 'root' : `node_${targetPath.join('_')}`;
        if (!tabs.some((item) => item.id === targetId)) {
            const target = snapshotAtPath(rootContent, targetPath);
            if (!target) return;
            setTabs((prev) => [...prev, {
                id: targetId,
                kind: Array.isArray(target.nodes) ? 'flow' : 'command',
                title: target.name || i18n.t('softwareRunMisc.untitled'),
                name: target.name || i18n.t('softwareRunMisc.untitled'),
                segments: (tab.segments || []).slice(0, segmentIndex + 1),
                editData: target,
                rootFlowId: null,
                nodeId: null,
                path: [...targetPath],
                dirty: false,
            }]);
        }
        setActiveId(targetId);
        setMinimized(false);
    };

    useEffect(() => {
        const onOpenPath = (event) => {
            const path = Array.isArray(event.detail?.path) ? event.detail.path : [];
            const built = buildInitialTabs(rootContent, rootContent?.name || name, path);
            setTabs(built.tabs);
            setActiveId(built.activeId);
            setMinimized(false);
            setMaximized(false);
        };
        window.addEventListener('bioslurm-run-flow-open-path', onOpenPath);
        return () => window.removeEventListener('bioslurm-run-flow-open-path', onOpenPath);
    }, [rootContent, name]);

    const renameTab = (tabId, nextName) => {
        setTabs((prev) => prev.map((tab) => {
            if (tab.id !== tabId) return tab;
            const segments = [...(tab.segments || [])];
            if (segments.length > 0) segments[segments.length - 1] = { ...segments[segments.length - 1], name: nextName };
            return {
                ...tab,
                title: nextName,
                name: nextName,
                segments,
                editData: { ...(tab.editData || {}), name: nextName },
            };
        }));
    };

    const handleTabDirtyChange = useCallback((tabId, dirty) => {
        setTabs((prev) => {
            const target = prev.find((tab) => tab.id === tabId);
            if (!target || !!target.dirty === !!dirty) return prev;
            return prev.map((tab) => (tab.id === tabId ? { ...tab, dirty: !!dirty } : tab));
        });
    }, []);

    return (
        <>
            <div ref={hostRef} className="absolute inset-0 z-[250] pointer-events-none" />
            <EditorWindow
                visible
                hostRef={hostRef}
                tabs={tabs}
                activeTabId={activeId}
                onSelectTab={setActiveId}
                onCloseTab={closeTab}
                onOpenSegment={openSegment}
                onTabNameChange={renameTab}
                onTabDirtyChange={handleTabDirtyChange}
                minimized={minimized}
                maximized={maximized}
                onMinimize={() => setMinimized(true)}
                onToggleMaximize={() => setMaximized((value) => !value)}
                onCloseWindow={onClose}
                runMode
                slurmMode={slurmMode}
                resourceOverrides={resourceOverrides}
                onResourceOverrideChange={onResourceOverrideChange}
                onSaveSnapshot={saveSnapshot}
                onOpenChild={openChild}
                initialRect={initialRect}
                onRectChange={onRectChange}
            />
            {minimized && (() => {
                const pill = (
                    <button
                        type="button"
                        onClick={() => setMinimized(false)}
                        className={`h-6 px-3 rounded-full bg-[#4a90d9] text-white text-[11px] leading-none shadow hover:bg-[#3a7bc8] whitespace-nowrap ${titleBarSlot ? '' : 'absolute top-1.5 left-1/2 -translate-x-1/2 z-[80001]'}`}
                    >
                        {i18n.t('softwareRunMisc.flowViewTitle')} · {tabs[0]?.name}
                    </button>
                );
                return titleBarSlot ? createPortal(pill, titleBarSlot) : pill;
            })()}
        </>
    );
}
