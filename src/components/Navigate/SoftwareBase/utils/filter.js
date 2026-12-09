// src/components/Navigate/softwareBase/utils/filter.js
import { FILTER_TABS } from '../constants';

export { FILTER_TABS };

export function filterRowsByTab(rows, filterTab) {
    if (!Array.isArray(rows)) return [];
    if (!filterTab || filterTab === 'all') return rows;
    if (filterTab === 'all-no-inside') return rows.filter((r) => !r.isInside);

    return rows.filter((r) => {
        const isFlow = r.kind === 'flow';
        switch (filterTab) {
            case 'unit':        return !r.isInside && !isFlow;
            case 'flow':        return !r.isInside && isFlow;
            case 'inside-unit': return r.isInside && !isFlow;
            case 'inside-flow': return r.isInside && isFlow;
            default:            return true;
        }
    });
}

export function filterRowsBySearch(rows, { keyword, depthMode = 'deep' }) {
    if (!Array.isArray(rows)) return [];
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return rows;

    const shallow = depthMode === 'shallow';

    return rows.filter((r) => {
        if (shallow && r.depth > 1) return false;
        const name = String(r.name || '').toLowerCase();
        const category = String(r.category || '').toLowerCase();
        if (name.includes(kw)) return true;
        if (category.includes(kw)) return true;
        if (Array.isArray(r.hierarchy)) {
            return r.hierarchy.some((seg) => String(seg || '').toLowerCase().includes(kw));
        }
        return false;
    });
}