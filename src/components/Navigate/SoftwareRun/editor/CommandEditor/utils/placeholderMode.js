import i18n from '../../../../../../i18n';
// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/utils/placeholderMode.js

export const PLACEHOLDER_MODE = {
    FREE: 'free',              // 自由字符串
    PRE_SELECT: 'pre_select',  // 执行前手动选择参数
    AUTO_MATCH: 'auto_match',  // 执行时自动匹配扩展名
};

export const PLACEHOLDER_MODE_OPTIONS = [
    { value: PLACEHOLDER_MODE.FREE,       get label() { return i18n.t('editorCommon.freeString'); } },
    { value: PLACEHOLDER_MODE.PRE_SELECT, get label() { return i18n.t('editorCommon.preSelect'); } },
    { value: PLACEHOLDER_MODE.AUTO_MATCH, get label() { return i18n.t('editorCommon.autoMatch'); } },
];

// 🔥 老数据兼容：'choice' / 'pre' → PRE_SELECT；'auto' → AUTO_MATCH
export function normalizePlaceholderMode(mode) {
    if (mode === PLACEHOLDER_MODE.PRE_SELECT) return PLACEHOLDER_MODE.PRE_SELECT;
    if (mode === PLACEHOLDER_MODE.AUTO_MATCH) return PLACEHOLDER_MODE.AUTO_MATCH;
    if (mode === 'choice' || mode === 'pre') return PLACEHOLDER_MODE.PRE_SELECT;
    if (mode === 'auto') return PLACEHOLDER_MODE.AUTO_MATCH;
    return PLACEHOLDER_MODE.FREE;
}

export function isChoiceMode(mode) {
    return mode === PLACEHOLDER_MODE.PRE_SELECT || mode === PLACEHOLDER_MODE.AUTO_MATCH;
}