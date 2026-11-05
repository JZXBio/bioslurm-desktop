// src/components/SystemSetting/TerminalShellSelect.jsx
import { useEffect, useState, useCallback } from 'react';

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
    const [setting, setSetting] = useState({
        mode: 'auto',
        forcePath: '',
        forceType: '',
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
                setSetting(s.setting || { mode: 'auto', forcePath: '', forceType: '' });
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
                setError(res?.error || '保存失败');
            }
        } catch (e) {
            setError(e.message || '保存失败');
        } finally {
            setSaving(false);
        }
    }, []);

    const redetect = useCallback(async () => {
        setDetecting(true);
        try {
            const d = await window.electronAPI.configDetectUserShell?.();
            if (d?.success) {
                setDetected({ shell: d.shell || '', source: d.source || '' });
            }
        } catch (e) {
            setError(e.message || '检测失败');
        } finally {
            setDetecting(false);
        }
    }, []);

    const sourceLabel = {
        passwd: '系统默认',
        'bashrc-exec': '.bashrc 中的 exec',
        fallback: '回退',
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
                        自动检测（推荐）
                    </div>
                    {detected.shell && (
                        <div
                            className="mt-1 break-all"
                            style={{ fontSize: 12, color: C.textDim }}
                        >
                            当前：{detected.shell}
                            {sourceLabel && `（${sourceLabel}）`}
                            <button
                                type="button"
                                onClick={redetect}
                                disabled={detecting}
                                className="ml-2 hover:underline disabled:opacity-50"
                                style={{ color: C.accent }}
                            >
                                {detecting ? '检测中...' : '重新检测'}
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
                        save({ mode: 'force', forcePath: '/bin/bash', forceType: 'bash' })
                    }
                    disabled={saving}
                    style={{ accentColor: C.accent }}
                />
                <span style={{ color: C.text }}>强制 bash（/bin/bash）</span>
            </label>

            {/* 强制 zsh */}
            <label className="flex items-center gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={setting.mode === 'force' && setting.forcePath === '/bin/zsh'}
                    onChange={() =>
                        save({ mode: 'force', forcePath: '/bin/zsh', forceType: 'zsh' })
                    }
                    disabled={saving}
                    style={{ accentColor: C.accent }}
                />
                <span style={{ color: C.text }}>强制 zsh（/bin/zsh）</span>
            </label>

            {/* 自定义 */}
            <label className="flex items-start gap-2 cursor-pointer">
                <input
                    type="radio"
                    checked={isCustomActive}
                    onChange={() => {
                        const p = (customPath || '').trim();
                        if (!p) {
                            setError('请先填写自定义路径');
                            return;
                        }
                        if (!p.startsWith('/')) {
                            setError('必须是绝对路径');
                            return;
                        }
                        if (/\s/.test(p)) {
                            setError('路径不能含空格');
                            return;
                        }
                        const type = guessType(p);
                        if (!type) {
                            setError('仅支持 bash 或 zsh 路径');
                            return;
                        }
                        setError('');
                        save({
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
                    <div style={{ color: C.text, fontWeight: 500 }}>自定义路径</div>
                    <div
                        style={{
                            fontSize: 11,
                            color: C.textFaint,
                            marginTop: 1,
                        }}
                    >
                        仅支持 bash / zsh 的可执行路径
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
                                setError('必须是绝对路径');
                                return;
                            }
                            if (/\s/.test(p)) {
                                setError('路径不能含空格');
                                return;
                            }
                            const type = guessType(p);
                            if (!type) {
                                setError('仅支持 bash 或 zsh 路径');
                                return;
                            }
                            setError('');
                            save({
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
                <div style={{ fontSize: 12, color: C.textDim }}>保存中...</div>
            )}
            <div style={{ fontSize: 12, color: C.textFaint, paddingTop: 4 }}>
                修改后，<span style={{ color: C.accent }}>新打开的终端</span>生效；
                已打开的终端不受影响。
            </div>
        </div>
    );
}

export default TerminalShellSelect;