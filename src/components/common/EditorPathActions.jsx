import { useTranslation } from 'react-i18next';
import { FileManagerIcon, TerminalIcon } from '../icons/System';

export function getDirectoryPath(filePath) {
    const raw = String(filePath || '').trim();
    if (!raw) return '';
    const normalized = raw.replace(/[\\/]+$/, '');
    if (!normalized) return raw.startsWith('/') ? '/' : '';
    const index = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
    if (index < 0) return '';
    if (index === 0) return normalized.slice(0, 1);
    return normalized.slice(0, index);
}

export default function EditorPathActions({ filePath }) {
    const { t } = useTranslation();
    const dirPath = getDirectoryPath(filePath);
    if (!dirPath) return null;

    const openFolder = () => {
        window.dispatchEvent(new CustomEvent('bioslurm-open-new-filemanager', {
            detail: { cwd: dirPath },
        }));
    };

    const openTerminal = () => {
        window.dispatchEvent(new CustomEvent('bioslurm-open-terminal', {
            detail: { cwd: dirPath },
        }));
    };

    const buttonClass = 'flex-shrink-0 p-1 rounded hover:bg-white/15 transition-colors flex items-center justify-center';

    return (
        <>
            <button
                type="button"
                onClick={openFolder}
                title={`${t('codeEditorStatusBar.openFolder')}\n${dirPath}`}
                aria-label={t('codeEditorStatusBar.openFolder')}
                className={buttonClass}
            >
                <FileManagerIcon className="w-4 h-4" />
            </button>
            <button
                type="button"
                onClick={openTerminal}
                title={`${t('codeEditorStatusBar.openTerminal')}\n${dirPath}`}
                aria-label={t('codeEditorStatusBar.openTerminal')}
                className={buttonClass}
            >
                <TerminalIcon className="w-4 h-4" />
            </button>
        </>
    );
}
