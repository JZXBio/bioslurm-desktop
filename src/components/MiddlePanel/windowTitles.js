// Window titles are stored when a window is created so they can be used in
// notifications and window state. For rendering (titlebar, taskbar, preview)
// derive the title from the current i18n language instead, so switching the
// language updates already-open windows without mutating stored state.
export function localizeWindowTitle(windowOrItem, t) {
    if (!windowOrItem) return '';
    const { type, title, displayNumber } = windowOrItem;
    switch (type) {
        case 'file':
            return displayNumber != null
                ? t('desktopManager.fileManagerTitle', { id: displayNumber })
                : (title || t('desktopManager.fileManagerDefault'));
        case 'terminal':
            return displayNumber != null
                ? t('desktopManager.terminalTitle', { id: displayNumber })
                : (title || '');
        case 'conda':
            return t('desktopManager.conda');
        case 'python':
            return t('desktopManager.python');
        case 'r':
            return t('desktopManager.r');
        case 'module':
            return t('desktopManager.module');
        case 'docker':
            return t('desktopManager.docker');
        case 'sif':
            return title || 'Apptainer (.sif)';
        case 'desktopConfig':
            return t('desktopManager.desktopConfig');
        case 'commandHistory':
            return t('desktopManager.commandHistory');
        case 'code':
            return t('desktopManager.monacoEditor');
        case 'aceCode':
            return t('desktopManager.aceEditor');
        case 'fileView':
            return title || t('desktopManager.fileTitle');
        default:
            return title || t('desktopManager.unknownWindow');
    }
}

export default localizeWindowTitle;
