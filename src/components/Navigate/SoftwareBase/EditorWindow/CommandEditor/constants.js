// src/components/Navigate/softwareBase/EditorWindow/CommandEditor/constants.js

export const SOFT_TAG_TYPES = [
    {
        type: 'executor',
        label: '主命令',
        color: '#000000',
        bg: 'rgba(74, 144, 217, 0.22)',
        fontWeight: 400,
        textColor: 'inherit',
        hint: '标记启动引擎（如 samtools、bwa、python 等）',
    },
    {
        type: 'param_var',
        label: '参数变量',
        color: '#e74c3c',
        bg: 'rgba(231, 76, 60, 0.18)',
        fontWeight: 400,
        textColor: '#c62828',
        hint:
            '把选中内容变成参数变量。变量名自动按「行号 + 大写字母」生成：' +
            'v_1A、v_1B、v_2A…（A..Z 之后为 AA、AB…）。' +
            '同一行内按出现顺序递增字母，换行后行号更新，实时生效。',
    },
];

export const ALL_NORMAL_TAG_TYPES = [...SOFT_TAG_TYPES];

export const ARG_GROUP_CONFIG = {
    type: 'arg_group',
    label: '划线备注',
    color: '#006699',
    borderBottom: '3px solid #006699',
    borderBottomHover: '3px solid #004d73',
    hint: '标记一段连续的单行文本（可单字段或多字段），显示下划线；点击下划线可编辑备注',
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
    { value: 'custom', label: '自定义…' },
];