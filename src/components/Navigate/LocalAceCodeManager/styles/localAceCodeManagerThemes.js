import i18n from '../../../../i18n';
// src/components/Navigate/LocalAceCodeManager/styles/localAceCodeManagerThemes.js

// ============================================================
// 🔥 本地 ACE 代码编辑器 UI 主题色板
//   4 套主题：default / dark / centos / eye-care
//   变量名和远程保持一致（--cm-xxx），方便直接复用样式
// ============================================================

export const CM_THEME_LIST = [
    { value: 'default',  get label() { return i18n.t('codeManagerMisc.themeDefault'); } },
    { value: 'dark',     get label() { return i18n.t('codeManagerMisc.themeDark'); } },
    { value: 'centos',   label: 'CentOS' },
    { value: 'eye-care', get label() { return i18n.t('codeManagerMisc.themeEyeCare'); } },
];

export const DEFAULT_CM_THEME = 'dark';

// ============================================================
// 默认（比 dark 稍亮的深色）
// ============================================================
const DEFAULT = {
    '--cm-toolbar-bg': '#3a3a3f',
    '--cm-toolbar-text': '#e0e0e0',
    '--cm-toolbar-text-dim': '#999999',
    '--cm-toolbar-btn-text': '#d0d0d0',
    '--cm-toolbar-btn-hover-bg': '#4a4a50',
    '--cm-toolbar-btn-hover-text': '#ffffff',
    '--cm-toolbar-btn-disabled': '#666666',

    '--cm-tabbar-bg': '#323236',
    '--cm-tab-bg': '#3a3a3f',
    '--cm-tab-bg-active': '#2a2a2e',
    '--cm-tab-text': '#a0a0a0',
    '--cm-tab-text-active': '#6ab0ff',
    '--cm-tab-hover-bg': '#38383d',

    '--cm-panel-bg': '#323236',
    '--cm-panel-border': '#4a4a50',
    '--cm-filetree-bg': '#323236',

    '--cm-node-text': '#d0d0d0',
    '--cm-node-hover-bg': '#38383d',
    '--cm-node-selected-bg': '#3a4a5a',
    '--cm-node-selected-text': '#d0d0d0',
    '--cm-node-active-text': '#6ab0ff',
    '--cm-node-opened-text': '#ffb454',
    '--cm-node-arrow': '#999999',
    '--cm-node-arrow-hover': '#d0d0d0',

    '--cm-tree-toolbar-bg': '#5a5a60',
    '--cm-tree-toolbar-btn-text': '#ffffff',
    '--cm-tree-toolbar-btn-hover-bg': '#3a3a3f',
    '--cm-tree-toolbar-btn-disabled': '#777777',
    '--cm-pathbar-bg': '#323236',
    '--cm-pathbar-text': '#a0a0a0',
    '--cm-pathbar-input-bg': '#2a2a2e',
    '--cm-pathbar-input-text': '#e0e0e0',

    '--cm-border': '#4a4a50',
    '--cm-border-soft': '#3a3a3f',

    '--cm-accent': '#4a90d9',
    '--cm-accent-hover': '#3a7bc8',

    '--cm-placeholder-bg': '#ffffff',
    '--cm-placeholder-text': '#1a1a1a',
    '--cm-placeholder-border': '#4a90d9',

    '--cm-scrollbar-thumb': '#5a5a60',
    '--cm-scrollbar-thumb-hover': '#6a6a70',

    '--cm-menu-bg': '#f5f5f5',
    '--cm-menu-text': '#333333',
    '--cm-menu-border': '#d0d0d0',
    '--cm-menu-hover-bg': '#4a90d9',
    '--cm-menu-hover-text': '#ffffff',
};

// ============================================================
// 深色
// ============================================================
const DARK = {
    '--cm-toolbar-bg': '#2d2d30',
    '--cm-toolbar-text': '#d4d4d4',
    '--cm-toolbar-text-dim': '#888888',
    '--cm-toolbar-btn-text': '#cccccc',
    '--cm-toolbar-btn-hover-bg': '#3d3d3d',
    '--cm-toolbar-btn-hover-text': '#ffffff',
    '--cm-toolbar-btn-disabled': '#555555',

    '--cm-tabbar-bg': '#252526',
    '--cm-tab-bg': '#2d2d30',
    '--cm-tab-bg-active': '#1e1e1e',
    '--cm-tab-text': '#999999',
    '--cm-tab-text-active': '#6ab0ff',
    '--cm-tab-hover-bg': '#2a2a2d',

    '--cm-panel-bg': '#252526',
    '--cm-panel-border': '#3d3d3d',
    '--cm-filetree-bg': '#252526',

    '--cm-node-text': '#cccccc',
    '--cm-node-hover-bg': '#2a2a2d',
    '--cm-node-selected-bg': '#2d3d4d',
    '--cm-node-selected-text': '#cccccc',
    '--cm-node-active-text': '#6ab0ff',
    '--cm-node-opened-text': '#ffb454',
    '--cm-node-arrow': '#888888',
    '--cm-node-arrow-hover': '#cccccc',

    '--cm-tree-toolbar-bg': '#565656',
    '--cm-tree-toolbar-btn-text': '#ffffff',
    '--cm-tree-toolbar-btn-hover-bg': '#000000',
    '--cm-tree-toolbar-btn-disabled': '#666666',
    '--cm-pathbar-bg': '#252526',
    '--cm-pathbar-text': '#999999',
    '--cm-pathbar-input-bg': '#1e1e1e',
    '--cm-pathbar-input-text': '#e0e0e0',

    '--cm-border': '#3d3d3d',
    '--cm-border-soft': '#2d2d2d',

    '--cm-accent': '#4a90d9',
    '--cm-accent-hover': '#3a7bc8',

    '--cm-placeholder-bg': '#ffffff',
    '--cm-placeholder-text': '#1a1a1a',
    '--cm-placeholder-border': '#4a90d9',

    '--cm-scrollbar-thumb': '#4a4a4a',
    '--cm-scrollbar-thumb-hover': '#5a5a5a',

    '--cm-menu-bg': '#f5f5f5',
    '--cm-menu-text': '#333333',
    '--cm-menu-border': '#d0d0d0',
    '--cm-menu-hover-bg': '#4a90d9',
    '--cm-menu-hover-text': '#ffffff',
};

// ============================================================
// CentOS（浅灰）
// ============================================================
const CENTOS = {
    '--cm-toolbar-bg': '#f0f0f0',
    '--cm-toolbar-text': '#1a1a1a',
    '--cm-toolbar-text-dim': '#888888',
    '--cm-toolbar-btn-text': '#555555',
    '--cm-toolbar-btn-hover-bg': '#d0d0d0',
    '--cm-toolbar-btn-hover-text': '#1a1a1a',
    '--cm-toolbar-btn-disabled': '#bbbbbb',

    '--cm-tabbar-bg': '#e8e8e8',
    '--cm-tab-bg': '#f0f0f0',
    '--cm-tab-bg-active': '#fafafa',
    '--cm-tab-text': '#666666',
    '--cm-tab-text-active': '#4a90d9',
    '--cm-tab-hover-bg': '#e0e0e0',

    '--cm-panel-bg': '#f5f5f5',
    '--cm-panel-border': '#d0d0d0',
    '--cm-filetree-bg': '#f5f5f5',

    '--cm-node-text': '#333333',
    '--cm-node-hover-bg': '#e8e8e8',
    '--cm-node-selected-bg': '#e5f0fa',
    '--cm-node-selected-text': '#1a1a1a',
    '--cm-node-active-text': '#4a90d9',
    '--cm-node-opened-text': '#d68910',
    '--cm-node-arrow': '#888888',
    '--cm-node-arrow-hover': '#333333',

    '--cm-tree-toolbar-bg': '#e8e8e8',
    '--cm-tree-toolbar-btn-text': '#555555',
    '--cm-tree-toolbar-btn-hover-bg': '#d0d0d0',
    '--cm-tree-toolbar-btn-disabled': '#bbbbbb',
    '--cm-pathbar-bg': '#f0f0f0',
    '--cm-pathbar-text': '#666666',
    '--cm-pathbar-input-bg': '#ffffff',
    '--cm-pathbar-input-text': '#1a1a1a',

    '--cm-border': '#d0d0d0',
    '--cm-border-soft': '#e0e0e0',

    '--cm-accent': '#4a90d9',
    '--cm-accent-hover': '#3a7bc8',

    '--cm-placeholder-bg': '#ffffff',
    '--cm-placeholder-text': '#1a1a1a',
    '--cm-placeholder-border': '#4a90d9',

    '--cm-scrollbar-thumb': '#c0c0c0',
    '--cm-scrollbar-thumb-hover': '#a0a0a0',

    '--cm-menu-bg': '#f5f5f5',
    '--cm-menu-text': '#333333',
    '--cm-menu-border': '#d0d0d0',
    '--cm-menu-hover-bg': '#4a90d9',
    '--cm-menu-hover-text': '#ffffff',
};

// ============================================================
// Eye-care（护眼）
// ============================================================
const EYE_CARE = {
    '--cm-toolbar-bg': '#f4ecd8',
    '--cm-toolbar-text': '#3a3226',
    '--cm-toolbar-text-dim': '#8a7c62',
    '--cm-toolbar-btn-text': '#5a4f3d',
    '--cm-toolbar-btn-hover-bg': '#e8dcc0',
    '--cm-toolbar-btn-hover-text': '#3a3226',
    '--cm-toolbar-btn-disabled': '#b8ab8e',

    '--cm-tabbar-bg': '#f0e8d2',
    '--cm-tab-bg': '#f4ecd8',
    '--cm-tab-bg-active': '#faf5e8',
    '--cm-tab-text': '#7a6c52',
    '--cm-tab-text-active': '#1e5b9e',
    '--cm-tab-hover-bg': '#ede4cc',

    '--cm-panel-bg': '#f6efdd',
    '--cm-panel-border': '#d5c7a8',
    '--cm-filetree-bg': '#f6efdd',

    '--cm-node-text': '#3a3226',
    '--cm-node-hover-bg': '#ede4cc',
    '--cm-node-selected-bg': '#fbeec7',
    '--cm-node-selected-text': '#3a3226',
    '--cm-node-active-text': '#1e5b9e',
    '--cm-node-opened-text': '#e0a04a',
    '--cm-node-arrow': '#a89a7a',
    '--cm-node-arrow-hover': '#5a4f3d',

    '--cm-tree-toolbar-bg': '#f0e8d2',
    '--cm-tree-toolbar-btn-text': '#5a4f3d',
    '--cm-tree-toolbar-btn-hover-bg': '#e5d9b8',
    '--cm-tree-toolbar-btn-disabled': '#b8ab8e',
    '--cm-pathbar-bg': '#f4ecd8',
    '--cm-pathbar-text': '#7a6c52',
    '--cm-pathbar-input-bg': '#faf5e8',
    '--cm-pathbar-input-text': '#3a3226',

    '--cm-border': '#d5c7a8',
    '--cm-border-soft': '#e2d7bc',

    '--cm-accent': '#b8860b',
    '--cm-accent-hover': '#9a6f08',

    '--cm-placeholder-bg': '#faf5e8',
    '--cm-placeholder-text': '#3a3226',
    '--cm-placeholder-border': '#b8860b',

    '--cm-scrollbar-thumb': '#c8bb98',
    '--cm-scrollbar-thumb-hover': '#b0a37e',

    '--cm-menu-bg': '#f5ecd8',
    '--cm-menu-text': '#3a3226',
    '--cm-menu-border': '#cdbd97',
    '--cm-menu-hover-bg': '#b8860b',
    '--cm-menu-hover-text': '#ffffff',
};

export const CM_THEMES = {
    default: DEFAULT,
    dark: DARK,
    centos: CENTOS,
    'eye-care': EYE_CARE,
};

export function getCMTheme(name) {
    return CM_THEMES[name] || CM_THEMES[DEFAULT_CM_THEME];
}