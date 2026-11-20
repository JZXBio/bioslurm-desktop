const HISTORY_LS_KEY = 'bioslurm_softwarebase_history';
const HISTORY_LS_VERSION = 3;
const MAX_GROUPS = 5;
const MAX_PER_GROUP = 5;

export function addExtractedHistory({ id, name, kind = 'flow' }) {
    if (!id || !name) return;
    try {
        const raw = localStorage.getItem(HISTORY_LS_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        const groups = parsed && parsed._v === HISTORY_LS_VERSION && Array.isArray(parsed.groups)
            ? parsed.groups
            : [];
        const record = {
            id: `hist_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            rootId: id,
            path: [name],
            segments: [{ name, nodeId: null, kind }],
            kind: 'root',
            nodeId: null,
            title: name,
            at: Date.now(),
        };
        const rootKey = id;
        const existingIndex = groups.findIndex((group) => group.rootId === rootKey);
        let nextGroups;
        if (existingIndex >= 0) {
            const group = groups[existingIndex];
            const records = [record, ...(group.records || [])]
                .sort((a, b) => b.at - a.at)
                .slice(0, MAX_PER_GROUP);
            nextGroups = groups.map((item, index) => (
                index === existingIndex
                    ? { ...item, rootName: name, records, latestAt: record.at }
                    : item
            ));
        } else {
            nextGroups = [...groups, {
                rootId: rootKey,
                rootName: name,
                rootKind: kind,
                records: [record],
                latestAt: record.at,
            }];
        }
        nextGroups.sort((a, b) => (b.latestAt || 0) - (a.latestAt || 0));
        const result = nextGroups.slice(0, MAX_GROUPS);
        localStorage.setItem(HISTORY_LS_KEY, JSON.stringify({ _v: HISTORY_LS_VERSION, groups: result }));
        window.dispatchEvent(new CustomEvent('bioslurm-softwarebase-history-changed'));
    } catch { /* ignore */ }
}
