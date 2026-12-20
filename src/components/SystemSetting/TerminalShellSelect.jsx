// src/components/SystemSetting/TerminalShellSelect.jsx
import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';

function guessType(p) {
    if (!p) return '';
    if (/\bzsh\b/.test(p)) return 'zsh';
    if (/\bbash\b/.test(p)) return 'bash';
    return '';
}

// 深色面板配色（跟 Settings 一致）
const C = {
    text: '#d4d4d4',
    textDim: '#9a9a9a',
    textFaint: '#777777',
    accent: '#6ab0ff',
    border: '#3d3d3d',
    inputBg: '#1e1e1e',
    error: '#f87171',
};

function TerminalShellSelect() {
    const { t } = useTranslation();
    const [setting, setSetting] = useState({
        mode: 'auto',
        forcePath: '',
        forceType: '',
        launchMode: 'agent',
    });
    const [detected, setDetected] = useState({ shell: '', source: '' });
    const [customPath, setCustomPath] = useState('');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [detecting, setDetecting] = useState(false);

    useEffect(() => {
        Promise.all([
            window.electronAPI.configGetTerminalShell?.(),
            window.electronAPI.configDetectUserShell?.(),
        ]).then(([s, d]) => {
            if (s?.success) {
                setSetting({
                    mode: 'auto',
                    forcePath: '',
                    forceType: '',
                    launchMode: 'agent',
                    ...(s.setting || {}),
                });
            }
            if (d?.success) {
                setDetected({ shell: d.shell || '', source: d.source || '' });
            }
        }).catch(() => {});
    }, []);

    const save = useCallback(async (next) => {
        setSaving(true);
        setError('');
        try {
            const res = await window.electronAPI.configSetTerminalShell?.(next);
            if (res?.success) {
                setSetting(next);
            } else {
                setError(res?.error || t('settingsSubpages.shell.saveFailed'));
            }
        } catch (e) {
            setError(e.message || t('settingsSubpages.shell.saveFailed'));
        } finally {
            setSaving(false);
        }
    }, [t]);

    const redetect = useCallback(async () => {
        setDetecting(true);
        try {
            const d = await window.electronAPI.configDetectUserShell?.();
            if (d?.success) {
                setDetected({ shell: d.shell || '', source: d.source || '' });
            }
        } catch (e) {
            setError(e.message || t('settingsSubpages.shell.detectFailed'));
        } finally {
            setDetecting(false);
        }
    }, []);

    const sourceLabel = {
        passwd: t('settingsSubpages.shell.sources.passwd'),
        'bashrc-exec': t('settingsSubpages.shell.sources.bashrc-exec'),
        fallback: t('settingsSubpages.shell.sources.fallback'),
    }[detected.source] || '';

    const isCustomActive =
        setting.mode === 'force' &&
        !!setting.forcePath &&
        !['/bin/bash', '/bin/zsh'].includes(setting.forcePath);

    return (
        <div className="space-y-3" style={{ fontSize: 13 }}>
            {/* 自动检测 */}
            <label className="flex items-start gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={setting.mode === 'auto'}
                    onChange={() =>
                        save({ ...setting, mode: 'auto', forcePath: '', forceType: '' })
                    }
                    disabled={saving}
                    className="mt-1"
                    style={{ accentColor: C.accent }}
                />
                <div className="flex-1 min-w-0">
                    <div style={{ color: C.text, fontWeight: 500 }}>
                        {t('settingsSubpages.shell.auto')}
                    </div>
                    {detected.shell && (
                        <div
                            className="mt-1 break-all"
                            style={{ fontSize: 12, color: C.textDim }}
                        >
                            {t('settingsSubpages.shell.current', { shell: detected.shell })}
                            {sourceLabel && t('settingsSubpages.shell.source', { source: sourceLabel })}
                            <button
                                type="button"
                                onClick={redetect}
                                disabled={detecting}
                                className="ml-2 hover:underline disabled:opacity-50"
                                style={{ color: C.accent }}
                            >
                                {detecting ? t('settingsSubpages.shell.detecting') : t('settingsSubpages.shell.redetect')}
                            </button>
                        </div>
                    )}
                </div>
            </label>

            {/* 强制 bash */}
            <label className="flex items-center gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={setting.mode === 'force' && setting.forcePath === '/bin/bash'}
                    onChange={() =>
                        save({ ...setting, mode: 'force', forcePath: '/bin/bash', forceType: 'bash' })
                    }
                    disabled={saving}
                    style={{ accentColor: C.accent }}
                />
                <span style={{ color: C.text }}>{t('settingsSubpages.shell.forceBash')}</span>
            </label>

            {/* 强制 zsh */}
            <label className="flex items-center gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={setting.mode === 'force' && setting.forcePath === '/bin/zsh'}
                    onChange={() =>
                        save({ ...setting, mode: 'force', forcePath: '/bin/zsh', forceType: 'zsh' })
                    }
                    disabled={saving}
                    style={{ accentColor: C.accent }}
                />
                <span style={{ color: C.text }}>{t('settingsSubpages.shell.forceZsh')}</span>
            </label>

            {/* 自定义 */}
            <label className="flex items-start gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={isCustomActive}
                    onChange={() => {
                        const p = (customPath || '').trim();
                        if (!p) {
                            setError(t('settingsSubpages.shell.pathRequired'));
                            return;
                        }
                        if (!p.startsWith('/')) {
                            setError(t('settingsSubpages.shell.absolute'));
                            return;
                        }
                        if (/\s/.test(p)) {
                            setError(t('settingsSubpages.shell.noSpaces'));
                            return;
                        }
                        const type = guessType(p);
                        if (!type) {
                            setError(t('settingsSubpages.shell.onlyBashZsh'));
                            return;
                        }
                        setError('');
                        save({
                            ...setting,
                            mode: 'force',
                            forcePath: p,
                            forceType: type,
                        });
                    }}
                    disabled={saving}
                    className="mt-1"
                    style={{ accentColor: C.accent }}
                />
                <div className="flex-1 min-w-0">
                    <div style={{ color: C.text, fontWeight: 500 }}>{t('settingsSubpages.shell.custom')}</div>
                    <div
                        style={{
                            fontSize: 11,
                            color: C.textFaint,
                            marginTop: 1,
                        }}
                    >
                        {t('settingsSubpages.shell.customHint')}
                    </div>
                    <input
                        type="text"
                        placeholder="/usr/local/bin/zsh"
                        value={
                            customPath ||
                            (isCustomActive ? setting.forcePath : '')
                        }
                        onChange={(e) => setCustomPath(e.target.value)}
                        onBlur={() => {
                            if (!isCustomActive) return;
                            const p = (customPath || '').trim();
                            if (!p) return;
                            if (!p.startsWith('/')) {
                                setError(t('settingsSubpages.shell.absolute'));
                                return;
                            }
                            if (/\s/.test(p)) {
                                setError(t('settingsSubpages.shell.noSpaces'));
                                return;
                            }
                            const type = guessType(p);
                            if (!type) {
                                setError(t('settingsSubpages.shell.onlyBashZsh'));
                                return;
                            }
                            setError('');
                            save({
                                ...setting,
                                mode: 'force',
                                forcePath: p,
                                forceType: type,
                            });
                        }}
                        disabled={saving}
                        className="mt-1 w-full px-2 py-1 rounded focus:outline-none"
                        style={{
                            background: C.inputBg,
                            color: C.text,
                            border: `1px solid ${C.border}`,
                            fontSize: 12,
                        }}
                        spellCheck={false}
                    />
                </div>
            </label>

            {error && (
                <div style={{ fontSize: 12, color: C.error }}>{error}</div>
            )}
            {saving && (
                <div style={{ fontSize: 12, color: C.textDim }}>{t('settingsSubpages.shell.saving')}</div>
            )}
            <div style={{ fontSize: 12, color: C.textFaint, paddingTop: 4 }}>
                {t('settingsSubpages.shell.footerPrefix')}<span style={{ color: C.accent }}>{t('settingsSubpages.shell.newTerminals')}</span>{t('settingsSubpages.shell.footerSuffix')}
            </div>

            {/* 终端启动方式：Agent PTY / 原生 SSH 登录 Shell */}
            <div
                className="pt-3"
                style={{ borderTop: `1px solid ${C.border}`, marginTop: 12 }}
            >
                <div style={{ color: C.text, fontWeight: 600, fontSize: 13 }}>
                    {t('settingsSubpages.shell.launchTitle')}
                </div>
                <div style={{ color: C.textDim, fontSize: 12, lineHeight: 1.6, marginTop: 3, marginBottom: 8 }}>
                    {t('settingsSubpages.shell.launchHint')}
                </div>
                <div className="space-y-3">
                    <label className="flex items-start gap-2 cursor-pointer">
                        <input
                            type="radio"
                            checked={setting.launchMode !== 'native'}
                            onChange={() => save({ ...setting, launchMode: 'agent' })}
                            disabled={saving}
                            className="mt-1"
                            style={{ accentColor: C.accent }}
                        />
                        <div className="flex-1 min-w-0">
                            <div style={{ color: C.text, fontWeight: 500 }}>
                                {t('settingsSubpages.shell.launchAgent')}
                            </div>
                            <div style={{ fontSize: 12, color: C.textDim, lineHeight: 1.55, marginTop: 2 }}>
                                {t('settingsSubpages.shell.launchAgentDesc')}
                            </div>
                        </div>
                    </label>
                    <label className="flex items-start gap-2 cursor-pointer">
                        <input
                            type="radio"
                            checked={setting.launchMode === 'native'}
                            onChange={() => save({ ...setting, launchMode: 'native' })}
                            disabled={saving}
                            className="mt-1"
                            style={{ accentColor: C.accent }}
                        />
                        <div className="flex-1 min-w-0">
                            <div style={{ color: C.text, fontWeight: 500 }}>
                                {t('settingsSubpages.shell.launchNative')}
                            </div>
                            <div style={{ fontSize: 12, color: C.textDim, lineHeight: 1.55, marginTop: 2 }}>
                                {t('settingsSubpages.shell.launchNativeDesc')}
                            </div>
                        </div>
                    </label>
                </div>
                <div style={{ fontSize: 12, color: C.textFaint, paddingTop: 8, lineHeight: 1.55 }}>
                    {t('settingsSubpages.shell.launchFooter')}
                </div>
            </div>
        </div>
    );
}

export default TerminalShellSelect;
