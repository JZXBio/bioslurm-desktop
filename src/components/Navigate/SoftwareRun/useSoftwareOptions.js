import { useCallback, useEffect, useMemo, useState } from 'react';
import useSoftwareCommandStore from '../../../store/softwareCommandStore';
import {
    compareSoftwareOptions,
    collectFlowCommandEntries,
    collectFlowInputFields,
    collectPreSelectPlaceholders,
    isFlowRecord,
} from './runModel';

export default function useSoftwareOptions({
    visible,
    userUuid,
    flowSearch,
    selectedFlowRecord,
    draftFlowId,
    draftFlowName = '',
    flowSnapshot,
    flowPickerOpen = false,
}) {
    const [softwareInterfaces, setSoftwareInterfaces] = useState([]);
    const commandRecords = useSoftwareCommandStore((state) => state.commands);
    const fetchCommands = useSoftwareCommandStore((state) => state.fetchCommands);

    useEffect(() => {
        if (visible) fetchCommands?.();
    }, [visible, fetchCommands]);

    // 每次打开命令流程选择器都刷新，避免新建 unit/flow 后看到旧列表。
    useEffect(() => {
        if (visible && flowPickerOpen) fetchCommands?.();
    }, [visible, flowPickerOpen, fetchCommands]);

    const loadSoftwareInterfaces = useCallback(async () => {
        if (!visible || !userUuid || !window.electronAPI?.softwareInterfaceList) return [];
        try {
            const res = await window.electronAPI.softwareInterfaceList('', userUuid);
            if (res?.success) {
                const records = res.records || [];
                setSoftwareInterfaces(records);
                return records;
            }
        } catch { /* ignore */ }
        return [];
    }, [visible, userUuid]);

    useEffect(() => {
        loadSoftwareInterfaces();
    }, [loadSoftwareInterfaces]);

    const flowOptions = useMemo(
        () => (commandRecords || []).filter((record) => record?.id),
        [commandRecords]
    );

    const visibleFlows = useMemo(() => {
        const keyword = flowSearch.trim().toLowerCase();
        if (!keyword) return flowOptions;
        return flowOptions.filter((record) => String(record.name || '').toLowerCase().includes(keyword));
    }, [flowOptions, flowSearch]);

    const interfacesByName = useMemo(() => {
        const map = new Map();
        for (const record of softwareInterfaces || []) {
            if (!record?.name) continue;
            if (!map.has(record.name)) map.set(record.name, []);
            map.get(record.name).push(record);
        }
        return map;
    }, [softwareInterfaces]);

    const liveActiveFlow = selectedFlowRecord || flowOptions.find((record) => record.id === draftFlowId) || null;
    const snapshotIsFlow = !!flowSnapshot && (flowSnapshot.kind === 'flow' || Array.isArray(flowSnapshot.nodes));
    const snapshotActiveFlow = useMemo(() => (snapshotIsFlow
        ? {
            id: draftFlowId || liveActiveFlow?.id || '',
            name: flowSnapshot.name || draftFlowName || liveActiveFlow?.name || '',
            command_type: 'flow',
            content_json: flowSnapshot,
        }
        : null), [snapshotIsFlow, draftFlowId, draftFlowName, flowSnapshot, liveActiveFlow?.id, liveActiveFlow?.name]);
    // A saved job owns a snapshot. The live command record may have been edited,
    // changed to a unit, or deleted; it must not change the job's flow identity.
    const activeFlow = snapshotActiveFlow || liveActiveFlow || null;
    const flowContent = useMemo(
        () => flowSnapshot || activeFlow?.content_json || {},
        [flowSnapshot, activeFlow]
    );

    const commandItems = useMemo(() => {
        const flow = isFlowRecord(activeFlow);
        const entries = collectFlowCommandEntries(
            flowContent,
            [],
            flow && activeFlow?.name ? [activeFlow.name] : []
        );
        return entries.map((entry, index) => {
            const options = [...(interfacesByName.get(entry.name) || [])].sort(compareSoftwareOptions);
            return {
                key: entry.nodeId || `${index}:${entry.name}`,
                nodeId: entry.nodeId || '',
                name: entry.name,
                hierarchy: entry.hierarchy,
                parentHierarchy: entry.parentHierarchy,
                options,
                configured: options.length > 0,
            };
        });
    }, [activeFlow, flowContent, interfacesByName]);

    const inputFields = useMemo(
        () => collectFlowInputFields(flowContent),
        [flowContent]
    );

    const placeholderHints = useMemo(() => Object.fromEntries(
        (flowContent?.placeholders || [])
            .filter((placeholder) => placeholder?.name)
            .map((placeholder) => [placeholder.name, {
                value: String(placeholder.value || ''),
                display: String(placeholder.display || ''),
                mode: placeholder.mode || 'free',
                color: placeholder.color,
                choices: Array.isArray(placeholder.choices) ? placeholder.choices : [],
            }])
    ), [flowContent]);

    const preSelectFields = useMemo(() => {
        const rootType = isFlowRecord(activeFlow) ? 'flow' : 'unit';
        return collectPreSelectPlaceholders(
            flowContent,
            [],
            activeFlow?.name ? [activeFlow.name] : []
        ).map((field) => ({
            ...field,
            context: field.hierarchy.includes(' / ')
                ? (rootType === 'flow' ? 'inside-flow' : 'inside-unit')
                : rootType,
        }));
    }, [activeFlow, flowContent]);

    return {
        flowOptions,
        visibleFlows,
        activeFlow,
        commandItems,
        inputFields,
        placeholderHints,
        preSelectFields,
        refreshSoftwareInterfaces: loadSoftwareInterfaces,
    };
}
