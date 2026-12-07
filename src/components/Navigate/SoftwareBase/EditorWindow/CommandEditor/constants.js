import i18n from '../../../../../i18n';
// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/constants.js

export const SOFT_TAG_TYPES = [
    {
        type: 'executor',
        get label() { return i18n.t('editorCommon.tagMainCommand'); },
        color: '#000000',
        bg: 'rgba(74, 144, 217, 0.22)',
        fontWeight: 400,
        textColor: 'inherit',
        get hint() { return i18n.t('editorCommon.tagMainHint'); },
    },
    {
        type: 'param_var',
        get label() { return i18n.t('editorCommon.tagParamVar'); },
        color: '#e74c3c',
        bg: 'rgba(231, 76, 60, 0.18)',
        fontWeight: 400,
        textColor: '#c62828',
            get hint() { return i18n.t('editorCommon.tagParamVarHint'); },
    },
];

export const ALL_NORMAL_TAG_TYPES = [...SOFT_TAG_TYPES];

export const ARG_GROUP_CONFIG = {
    type: 'arg_group',
    get label() { return i18n.t('editorCommon.tagNote'); },
    color: '#006699',
    borderBottom: '3px solid #006699',
    borderBottomHover: '3px solid #004d73',
    get hint() { return i18n.t('editorCommon.tagNoteHint'); },
};

export const EDITOR_LINE_HEIGHT = '60px';
export const EDITOR_PADDING_TOP = 12;
export const EDITOR_PADDING_X = 12;
export const EDITOR_PADDING_BOTTOM = 16;
export const EDITOR_PADDING = `${EDITOR_PADDING_TOP}px ${EDITOR_PADDING_X}px ${EDITOR_PADDING_BOTTOM}px ${EDITOR_PADDING_X}px`;

export const BADGE_HEIGHT = 16;
export const BADGE_GAP = 4;

export const SELECTION_ACTIVE = 'rgba(74, 144, 217, 0.30)';
export const SELECTION_INACTIVE = 'rgba(160, 160, 160, 0.25)';
export const COMMENT_COLOR = '#999999';
export const HOVER_OVERLAY = 'rgba(0, 0, 0, 0.10)';

export const ARG_GROUP_NOTE_COLOR = '#006699';
export const ARG_GROUP_NOTE_TOP_OFFSET = 22;
export const ARG_GROUP_NOTE_FONT_SIZE = 11;
export const ARG_GROUP_NOTE_ALWAYS_MAX_WIDTH = 160;
export const ARG_GROUP_NOTE_TOOLTIP_MAX_WIDTH = 400;

export const HISTORY_MAX = 200;
export const TYPING_DEBOUNCE_MS = 500;

export const ENGINE_OPTIONS = [
    { value: 'python', label: 'python' },
    { value: 'python3', label: 'python3' },
    { value: 'Rscript', label: 'Rscript' },
    { value: 'bash', label: 'bash' },
    { value: 'sh', label: 'sh' },
    { value: 'zsh', label: 'zsh' },
    { value: 'perl', label: 'perl' },
    { value: 'custom', get label() { return i18n.t('editorCommon.custom'); } },
];