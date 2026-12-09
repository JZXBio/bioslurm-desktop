// src/components/Navigate/softwareBase/constants.js

import i18n from '../../../i18n';

export const DEFAULT_COL_WIDTHS = {
    kind:   90,
    name:   300,
    category: 100,
    detail: 90,
    size:   80,
    time:   120,
    source: 80,
    quick:  40,
};

export const MIN_COL_WIDTH = 50;
export const ROW_HEIGHT = 37;

export const VIEW_MODES = ['card', 'list'];

export const FILTER_TABS = [
    { value: 'all',           get label() { return i18n.t('commandFlowFilters.allWithInternal'); } },
    { value: 'all-no-inside', get label() { return i18n.t('commandFlowFilters.allNoInternal'); } },
    { value: 'unit',          get label() { return i18n.t('softwareRunMisc.filterUnit'); } },
    { value: 'flow',          get label() { return i18n.t('softwareRunMisc.filterFlow'); } },
    { value: 'inside-unit',   get label() { return i18n.t('softwareRunMisc.filterInsideUnit'); } },
    { value: 'inside-flow',   get label() { return i18n.t('softwareRunMisc.filterInsideFlow'); } },
];

export const DEPTH_MODES = ['shallow', 'deep'];

export const TYPE_BADGE_CLS = {
    flow:       'bg-[#e2d9ff] text-[#7B61FF] border-[#cdb8ff]',
    unit:       'bg-[#d1fae5] text-[#047857] border-[#6ee7b7]',
    insideFlow: 'bg-[#d4e8fb] text-[#1B73E8] border-[#aed1f5]',
    insideUnit: 'bg-[#f0fdfa] text-[#0f766e] border-[#99f6e4]',
};

export const TYPE_BADGE_LABEL = {
    flow:       'flow',
    unit:       'unit',
    insideFlow: 'inside flow',
    insideUnit: 'inside unit',
};

export const SOURCE_BADGE_CLS = {
    origin:     'bg-[#f3f4f6] text-[#111111] border-[#d1d5db]',
    directCopy: 'bg-[#eff6ff] text-[#2563eb] border-[#bfdbfe]',
    derived:    'bg-[#f5f3ff] text-[#7c3aed] border-[#ddd6fe]',
};

export const SOURCE_BADGE_LABEL = {
    origin:     i18n.t('softwareRunMisc.originOriginal'),
    directCopy: i18n.t('softwareRunMisc.originCopy'),
    derived:    i18n.t('softwareRunMisc.originDerived'),
};