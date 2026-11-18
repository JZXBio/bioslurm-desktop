import { useEffect, useMemo, useState } from 'react';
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
    flowSnapshot,
}) {
    const [softwareInterfaces, setSoftwareInterfaces] = useState([]);
    const commandRecords = useSoftwareCommandStore((state) => state.commands);
    const fetchCommands = useSoftwareCommandStore((state) => state.fetchCommands);

    useEffect(() => {
        if (visible) fetchCommands?.();
    }, [visible, fetchCommands]);

    useEffect(() => {
        if (!visible || !userUuid || !window.electronAPI?.softwareInterfaceList) return undefined;
        let cancelled = false;
        window.electronAPI.softwareInterfaceList('', userUuid)
            .then((res) => {
                if (!cancelled && res?.success) setSoftwareInterfaces(res.records || []);
            })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [visible, userUuid]);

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

    const activeFlow = selectedFlowRecord || flowOptions.find((record) => record.id === draftFlowId) || null;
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
        const hasFlowNodes = Array.isArray(flowContent?.nodes) && flowContent.nodes.length > 0;
        if (entries.length === 0 && activeFlow?.name && hasFlowNodes) {
            entries.push({ name: activeFlow.name, hierarchy: activeFlow.name, parentHierarchy: '' });
        }
        return entries.map((entry, index) => {
            const options = [...(interfacesByName.get(entry.name) || [])].sort(compareSoftwareOptions);
            return {
                key: `${index}:${entry.name}`,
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
    };
}
