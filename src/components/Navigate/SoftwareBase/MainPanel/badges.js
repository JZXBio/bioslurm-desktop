// src/components/Navigate/softwareBase/MainPanel/badges.js
import {
    TYPE_BADGE_CLS,
    TYPE_BADGE_LABEL,
    SOURCE_BADGE_CLS,
    SOURCE_BADGE_LABEL,
} from '../constants';

export function pickTypeBadgeKey(row) {
    const isFlow = row.kind === 'flow';
    const isInside = row.isInside;
    if (isInside) return isFlow ? 'insideFlow' : 'insideUnit';
    return isFlow ? 'flow' : 'unit';
}

export function getTypeBadge(row) {
    const key = pickTypeBadgeKey(row);
    return { key, className: TYPE_BADGE_CLS[key], label: TYPE_BADGE_LABEL[key] };
}

export function getSourceBadgeStyle(row) {
    if (!row) return null;
    const { sourceId, rootSourceId } = row;

    if (!sourceId && !rootSourceId) {
        return {
            kind: 'origin',
            className: SOURCE_BADGE_CLS.origin,
            label: SOURCE_BADGE_LABEL.origin,
            tooltip: '原创记录，无来源',
        };
    }
    if (sourceId && rootSourceId && sourceId === rootSourceId) {
        return {
            kind: 'directCopy',
            className: SOURCE_BADGE_CLS.directCopy,
            label: SOURCE_BADGE_LABEL.directCopy,
            tooltip: `复制自 ${sourceId}`,
        };
    }
    return {
        kind: 'derived',
        className: SOURCE_BADGE_CLS.derived,
        label: SOURCE_BADGE_LABEL.derived,
        tooltip: `直接来源 ${sourceId}\n根源 ${rootSourceId}`,
    };
}