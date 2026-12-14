import i18n from '../../../i18n';
import { reidentifyContent } from './EditorWindow/FlowEditor/utils/snapshot';

export function normalizeBundleItems(parsed) {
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

export function markImportedSource(value) {
    if (Array.isArray(value)) {
        value.forEach(markImportedSource);
        return;
    }
    if (!value || typeof value !== 'object') return;
    if (value.source && typeof value.source === 'object') {
        value.source = { ...value.source, imported: true };
    }
    Object.values(value).forEach(markImportedSource);
}

export async function importFlowBundleItems(items, fetchCommands, { nameSuffix = '' } = {}) {
    let imported = 0;
    const errors = [];
    for (const item of items) {
        let nextContent = item.content_json || {};
        try {
            nextContent = reidentifyContent(JSON.parse(JSON.stringify(nextContent)), null);
            markImportedSource(nextContent);
        } catch (_) {
            nextContent = item.content_json || {};
        }
        const result = await window.electronAPI?.softwareCommandSave?.({
            name: nameSuffix ? `${item.name}${nameSuffix}` : item.name,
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
    if (imported > 0) await fetchCommands?.();
    return { imported, errors };
}

export async function loadBuiltInSampleItems() {
    const loadSample = window.electronAPI?.dialogLoadFlowSample;
    if (typeof loadSample !== 'function') {
        throw new Error(i18n.t('flowSample.sampleLoadFailed'));
    }
    const result = await loadSample();
    if (!result?.success) {
        throw new Error(result?.error || i18n.t('flowSample.sampleNotFound'));
    }
    let parsed;
    try {
        parsed = JSON.parse(result.content || '{}');
    } catch (_) {
        throw new Error(i18n.t('flowFileWindow.invalidFile'));
    }
    const items = normalizeBundleItems(parsed);
    if (items.length === 0) throw new Error(i18n.t('flowFileWindow.noFlowsInFile'));
    return items;
}
