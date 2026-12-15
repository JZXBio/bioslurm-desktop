// src/components/SystemSetting/Settings.jsx
import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import DatabaseSetting from './DatabaseSetting';
import TimezoneSetting from './TimezoneSetting';
import TerminalShellSelect from './TerminalShellSelect';
import LanguageSetting from './LanguageSetting';
import { getUsageSeconds } from '../../services/usageTracker';
import { LayoutIcon, LanguageIcon, TimezoneIcon, DatabaseIcon, UpdateIcon, TerminalSettingIcon } from '../icons/System';

// 🔥 固定高度（像素）
const PANEL_HEIGHT = 560;
const PANEL_WIDTH = 750;
const DEFAULT_UPDATE_URL = 'https://github.com/JZXBio/bioslurm-desktop/releases/latest/download';

function AboutIcon({ className = 'w-4 h-4' }) {
    return (
        <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 11v5" />
            <circle cx="12" cy="7.5" r="0.9" fill="currentColor" stroke="none" />
        </svg>
    );
}

function AboutInfoRow({ label, children }) {
    return (
        <div className="flex gap-3 text-xs leading-5">
            <span className="w-20 shrink-0 text-gray-500">{label}</span>
            <span className="min-w-0 text-gray-300 break-words">{children}</span>
        </div>
    );
}

function Settings({ onClose }) {
    const { t, i18n } = useTranslation();
    // Funding/institution/contact contents only have Chinese and English
    // variants; other UI languages fall back to English.
    const aboutValueLng = String(i18n.language || '').toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
    const [activeTab, setActiveTab] = useState('language');
    const [layoutReset, setLayoutReset] = useState(false);
    const [railMode, setRailMode] = useState(() => {
        try { return localStorage.getItem('bioslurm_left_rail_mode') === 'labeled' ? 'labeled' : 'compact'; } catch { return 'compact'; }
    });
    const [railIconScope, setRailIconScope] = useState(() => {
        try { return localStorage.getItem('bioslurm_left_rail_icon_scope') === 'open' ? 'open' : 'all'; } catch { return 'all'; }
    });
    const [railHidden, setRailHidden] = useState(() => {
        try { return localStorage.getItem('bioslurm_left_rail_hidden') === '1'; } catch { return false; }
    });
    const [updaterState, setUpdaterState] = useState({
        version: '',
        feedUrl: '',
        status: 'idle',
        packaged: false,
        progress: null,
        info: null,
        error: '',
    });
    const [feedUrlInput, setFeedUrlInput] = useState('');
    const [updateMessage, setUpdateMessage] = useState('');

    const applyUpdaterState = (next) => {
        if (!next) return;
        setUpdaterState(next);
        if (next.feedUrl) setFeedUrlInput(next.feedUrl);
        if (next.error) setUpdateMessage(next.error);
    };

    useEffect(() => {
        let disposed = false;
        const unsubscribe = window.electronAPI?.onUpdaterStatus?.((next) => {
            if (!disposed) applyUpdaterState(next);
        });
        window.electronAPI?.updaterGetState?.().then((next) => {
            if (!disposed) applyUpdaterState(next);
        }).catch((error) => {
            if (!disposed) setUpdateMessage(error.message || t('settingsPage.readUpdateFailed'));
        });
        return () => {
            disposed = true;
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, []);

    const changeRailMode = (mode) => {
        setRailMode(mode);
        try { localStorage.setItem('bioslurm_left_rail_mode', mode); } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('bioslurm-layout-changed', { detail: { railMode: mode } }));
    };

    const changeRailIconScope = (scope) => {
        setRailIconScope(scope);
        try { localStorage.setItem('bioslurm_left_rail_icon_scope', scope); } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('bioslurm-layout-changed', { detail: { railIconScope: scope } }));
    };

    const changeRailHidden = (hidden) => {
        setRailHidden(hidden);
        try {
            if (hidden) localStorage.setItem('bioslurm_left_rail_hidden', '1');
            else localStorage.removeItem('bioslurm_left_rail_hidden');
        } catch { /* ignore */ }
        window.dispatchEvent(new CustomEvent('bioslurm-layout-changed', { detail: { railHidden: hidden } }));
    };

    useEffect(() => {
        const handleKeyDown = (e) => {
            if (e.key === 'Escape') {
                onClose();
            }
        };
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [onClose]);

    const usageSeconds = getUsageSeconds();
    const usageDays = Math.floor(usageSeconds / 86400);
    const usageHours = Math.floor(usageSeconds / 3600);
    const usageMinutes = Math.floor(usageSeconds / 60);
    const usageText = usageDays >= 1
        ? t('settingsPage.about.usageDays', { days: usageDays })
        : usageHours >= 1
            ? t('settingsPage.about.usageHours', { hours: usageHours })
            : usageMinutes >= 1
                ? t('settingsPage.about.usageMinutes', { minutes: usageMinutes })
                : t('settingsPage.about.usageLessThanMinute');

    const menuGroups = [
        [
            { id: 'language', label: t('settings.menu.language'), icon: LanguageIcon },
            { id: 'timezone', label: t('settings.menu.timezone'), icon: TimezoneIcon },
        ],
        [
            { id: 'layout', label: t('settings.menu.layout'), icon: LayoutIcon },
            { id: 'terminal', label: t('settings.menu.terminal'), icon: TerminalSettingIcon },
            { id: 'database', label: t('settings.menu.database'), icon: DatabaseIcon },
        ],
        [
            { id: 'update', label: t('settings.menu.update'), icon: UpdateIcon },
            { id: 'about', label: t('settings.menu.about'), icon: AboutIcon },
        ],
    ];

    return (
        <div
            className="fixed inset-0 bg-black/60 flex items-center justify-center"
            style={{ zIndex: 99999 }}
            onClick={(e) => {
                if (e.target === e.currentTarget) {
                    onClose();
                }
            }}
        >
            {/* 🔥 统一滚动条样式（深灰细条，跟深色面板一致） */}
            <style>{`
                .settings-scroll {
                    scrollbar-width: thin;
                    scrollbar-color: #4a4a4a transparent;
                }
                .settings-scroll::-webkit-scrollbar {
                    width: 8px;
                    height: 8px;
                }
                .settings-scroll::-webkit-scrollbar-track {
                    background: transparent;
                }
                .settings-scroll::-webkit-scrollbar-thumb {
                    background: #4a4a4a;
                    border-radius: 4px;
                }
                .settings-scroll::-webkit-scrollbar-thumb:hover {
                    background: #5a5a5a;
                }
                .settings-scroll::-webkit-scrollbar-corner {
                    background: transparent;
                }
            `}</style>

            <div
                className="bg-[#2d2d30] rounded-lg shadow-2xl flex flex-col overflow-hidden"
                style={{
                    width: `${PANEL_WIDTH}px`,
                    height: `${PANEL_HEIGHT}px`,
                }}
            >
                {/* 标题栏（固定高度） */}
                <div className="flex items-center justify-between px-5 py-3 border-b border-[#3d3d3d] flex-shrink-0">
                    <h2 className="text-lg font-semibold text-gray-300">{t('settings.title')}</h2>
                    <button
                        onClick={onClose}
                        className="w-7 h-7 flex items-center justify-center rounded hover:bg-[#3d3d3d] text-gray-400 hover:text-white transition-colors"
                    >
                        ✕
                    </button>
                </div>

                {/* 主体：撑满剩余高度 */}
                <div className="flex flex-1 overflow-hidden min-h-0">
                    {/* 左侧菜单（固定宽度，可滚动） */}
                    <div className="settings-scroll w-44 bg-[#252526] border-r border-[#3d3d3d] flex-shrink-0 p-2 overflow-y-auto">
                        {menuGroups.map((group, groupIndex) => (
                            <div key={`group-${groupIndex}`} className={groupIndex > 0 ? 'mt-2 pt-2 border-t border-[#3d3d3d]' : ''}>
                                {group.map((item) => (
                                    <button
                                        key={item.id}
                                        onClick={() => setActiveTab(item.id)}
                                        className={`w-full text-left px-3 py-2.5 rounded text-sm transition-colors flex items-center gap-2 ${
                                            activeTab === item.id
                                                ? 'bg-[#4a90d9] text-white'
                                                : 'text-gray-400 hover:text-gray-200 hover:bg-[#333333]'
                                        }`}
                                    >
                                        {item.icon && <item.icon className="w-4 h-4 flex-shrink-0" active={activeTab === item.id} />}
                                        <span>{item.label}</span>
                                    </button>
                                ))}
                            </div>
                        ))}
                    </div>

                    {/* 🔥 右侧内容（撑满，可滚动） */}
                    <div className="settings-scroll flex-1 overflow-y-auto p-5 min-h-0">
                        {activeTab === 'database' && <DatabaseSetting />}
                        {activeTab === 'timezone' && <TimezoneSetting />}
                        {activeTab === 'language' && <LanguageSetting />}

                        {/* 🔥 终端 Shell 设置 */}
                        {activeTab === 'terminal' && (
                            <div>
                                <h3
                                    className="text-base font-semibold mb-1"
                                    style={{ color: '#d4d4d4' }}
                                >
                                    {t('settingsPage.terminal.title')}
                                </h3>
                                <p
                                    className="text-xs mb-4"
                                    style={{ color: '#9a9a9a', lineHeight: 1.6 }}
                                >
                                    {t('settingsPage.terminal.desc1')}<span style={{ color: '#6ab0ff' }}>bash</span>{t('settingsPage.terminal.descAnd')}
                                    <span style={{ color: '#6ab0ff' }}>zsh</span>{t('settingsPage.terminal.desc2')}
                                    <span style={{ color: '#6ab0ff', margin: '0 4px' }}>
                                        {t('settingsPage.terminal.newTerminals')}
                                    </span>
                                    {t('settingsPage.terminal.desc3')}
                                </p>
                                <TerminalShellSelect />
                            </div>
                        )}

                        {activeTab === 'update' && (
                            <div>
                                <h3 className="text-base font-semibold mb-1" style={{ color: '#d4d4d4' }}>
                                    {t('settingsPage.update.title')}
                                </h3>
                                <p className="text-xs mb-4" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    {t('settingsPage.update.desc')}
                                </p>

                                <div className="rounded border border-[#3d3d3d] bg-[#252526] p-3 mb-4">
                                    <div className="flex items-center gap-2 text-xs">
                                        <span className="text-gray-400">{t('settingsPage.update.currentVersion')}</span>
                                        <span className="font-mono text-gray-200">{updaterState.version || '—'}</span>
                                    </div>
                                    <div className="mt-1 text-[10px] text-gray-500">
                                        {updaterState.packaged ? t('settingsPage.update.installed') : t('settingsPage.update.dev')}
                                    </div>
                                </div>

                                <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>{t('settingsPage.update.feedTitle')}</h4>
                                <p className="text-xs mb-2" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    {t('settingsPage.update.feedDesc')}
                                </p>
                                <div className="flex gap-2 mb-4">
                                    <input
                                        type="text"
                                        value={feedUrlInput}
                                        onChange={(event) => setFeedUrlInput(event.target.value)}
                                        placeholder="https://github.com/owner/repo/releases/latest/download"
                                        className="flex-1 min-w-0 h-8 px-2 rounded border border-[#4a4a4a] bg-[#1e1e1e] text-[11px] text-gray-200 outline-none focus:border-[#4a90d9]"
                                    />
                                    <button
                                        type="button"
                                        onClick={async () => {
                                            const result = await window.electronAPI?.updaterSetFeedUrl?.(feedUrlInput);
                                            if (result?.success) {
                                                applyUpdaterState(result.state);
                                                setUpdateMessage(t('settingsPage.update.saved'));
                                            } else {
                                                setUpdateMessage(result?.error || t('settingsPage.update.saveFailed'));
                                            }
                                        }}
                                        className="px-3 h-8 rounded border border-[#4a4a4a] bg-[#333333] text-[11px] text-gray-300 hover:bg-[#3d3d3d]"
                                    >{t('settingsPage.update.save')}</button>
                                    {feedUrlInput !== (updaterState.defaultFeedUrl || DEFAULT_UPDATE_URL) && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                const defaultUrl = updaterState.defaultFeedUrl || DEFAULT_UPDATE_URL;
                                                setFeedUrlInput(defaultUrl);
                                                const result = await window.electronAPI?.updaterSetFeedUrl?.(defaultUrl);
                                                if (result?.success) {
                                                    applyUpdaterState(result.state);
                                                    setUpdateMessage(t('settingsPage.update.restored'));
                                                } else {
                                                    setUpdateMessage(result?.error || t('settingsPage.update.restoreFailed'));
                                                }
                                            }}
                                            className="px-3 h-8 rounded border border-[#4a4a4a] bg-[#333333] text-[11px] text-gray-300 hover:bg-[#3d3d3d] whitespace-nowrap"
                                        >{t('settingsPage.update.restore')}</button>
                                    )}
                                </div>

                                <div className="rounded border border-[#3d3d3d] bg-[#252526] p-3 mb-4">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-gray-400">{t('settingsPage.update.status')}</span>
                                        <span className="text-xs text-gray-200">
                                            {{
                                                idle: t('settingsPage.update.statuses.idle'),
                                                checking: t('settingsPage.update.statuses.checking'),
                                                available: t('settingsPage.update.statuses.available'),
                                                'up-to-date': t('settingsPage.update.statuses.upToDate'),
                                                downloading: t('settingsPage.update.statuses.downloading'),
                                                downloaded: t('settingsPage.update.statuses.downloaded'),
                                                error: t('settingsPage.update.statuses.error'),
                                            }[updaterState.status] || updaterState.status}
                                        </span>
                                    </div>
                                    {updaterState.info?.version && (
                                        <div className="mt-2 text-[11px] text-gray-300">
                                            {t('settingsPage.update.newVersion', { version: updaterState.info.version })}
                                        </div>
                                    )}
                                    {updaterState.status === 'downloading' && (
                                        <div className="mt-2">
                                            <div className="h-1.5 rounded bg-[#3a3a3a] overflow-hidden">
                                                <div className="h-full bg-[#4a90d9] transition-all" style={{ width: `${Math.max(0, Math.min(100, Number(updaterState.progress?.percent) || 0))}%` }} />
                                            </div>
                                            <div className="mt-1 text-right text-[10px] text-gray-500">{Math.round(Number(updaterState.progress?.percent) || 0)}%</div>
                                        </div>
                                    )}
                                    {updateMessage && (
                                        <div className={`mt-2 text-[11px] ${updaterState.status === 'error' ? 'text-red-400' : 'text-gray-400'}`}>{updateMessage}</div>
                                    )}
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        disabled={!updaterState.packaged || updaterState.status === 'checking' || updaterState.status === 'downloading'}
                                        onClick={async () => {
                                            setUpdateMessage('');
                                            const result = await window.electronAPI?.updaterCheck?.();
                                            if (result?.state) applyUpdaterState(result.state);
                                            if (!result?.success) setUpdateMessage(result?.error || t('settingsPage.update.checkFailed'));
                                        }}
                                        className="px-3 py-2 rounded text-xs bg-[#4a90d9] text-white hover:bg-[#3a7bc8] disabled:opacity-50 disabled:cursor-not-allowed"
                                    >{t('settingsPage.update.check')}</button>
                                    {updaterState.status === 'available' && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                setUpdateMessage('');
                                                const result = await window.electronAPI?.updaterDownload?.();
                                                if (result?.state) applyUpdaterState(result.state);
                                                if (!result?.success) setUpdateMessage(result?.error || t('settingsPage.update.downloadFailed'));
                                            }}
                                            className="px-3 py-2 rounded text-xs bg-[#2f7d4a] text-white hover:bg-[#276b3f]"
                                        >{t('settingsPage.update.confirmUpdate')}</button>
                                    )}
                                    {updaterState.status === 'downloaded' && (
                                        <button
                                            type="button"
                                            onClick={() => window.electronAPI?.updaterInstall?.()}
                                            className="px-3 py-2 rounded text-xs bg-[#2f7d4a] text-white hover:bg-[#276b3f]"
                                        >{t('settingsPage.update.restartInstall')}</button>
                                    )}
                                </div>
                            </div>
                        )}

                        {activeTab === 'about' && (
                            <div>
                                <div className="flex items-center gap-3">
                                    <img src="./favicon.png" alt="BioSlurm" className="w-14 h-14 rounded-xl shadow" />
                                    <div className="min-w-0">
                                        <div className="text-lg font-semibold text-[#d4d4d4]">BioSlurm</div>
                                        <div className="text-[11px] text-gray-500">
                                            {t('settingsPage.about.version', { version: updaterState.version || t('settingsPage.about.unknown') })}
                                        </div>
                                    </div>
                                </div>

                                <div className="mt-4 rounded border border-[#3d3d3d] bg-[#252526] px-3 py-2.5 text-xs text-gray-300">
                                    {t('settingsPage.about.usage', { duration: usageText })}
                                </div>

                                <div className="mt-5 flex flex-col gap-2.5">
                                    <AboutInfoRow label={t('settingsPage.about.fundingLabel')}>
                                        {t('settingsPage.about.fundingValue', { lng: aboutValueLng })}
                                    </AboutInfoRow>
                                    <AboutInfoRow label={t('settingsPage.about.institutionLabel')}>
                                        {t('settingsPage.about.institutionValue', { lng: aboutValueLng })}
                                    </AboutInfoRow>
                                    <AboutInfoRow label={t('settingsPage.about.contactLabel')}>
                                        <a href="mailto:429362103@qq.com" className="text-[#6ab0ff] hover:underline">
                                            {t('settingsPage.about.contactValue', { lng: aboutValueLng })}
                                        </a>
                                    </AboutInfoRow>
                                    <AboutInfoRow label={t('settingsPage.about.githubLabel')}>
                                        <a href="https://github.com/JZXBio/bioslurm-desktop" target="_blank" rel="noreferrer" className="text-[#6ab0ff] hover:underline">https://github.com/JZXBio/bioslurm-desktop</a>
                                    </AboutInfoRow>
                                    <AboutInfoRow label={t('settingsPage.about.citationLabel')}>
                                        {t('settingsPage.about.none')}
                                    </AboutInfoRow>
                                </div>
                            </div>
                        )}

                        {activeTab === 'layout' && (
                            <div>
                                <h3 className="text-base font-semibold mb-1" style={{ color: '#d4d4d4' }}>
                                    {t('settingsPage.layout.title')}
                                </h3>
                                <p className="text-xs mb-4" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    {t('settingsPage.layout.resetDesc')}
                                </p>
                                <button
                                    type="button"
                                    onClick={() => {
                                        changeRailMode('compact');
                                        changeRailIconScope('all');
                                        changeRailHidden(false);
                                        window.dispatchEvent(new CustomEvent('bioslurm-reset-layout'));
                                        setLayoutReset(true);
                                    }}
                                    className="px-4 py-2 rounded text-sm text-white bg-[#4a90d9] hover:bg-[#3a7bc8] transition-colors"
                                >{t('settingsPage.layout.reset')}</button>
                                {layoutReset && (
                                    <span className="ml-3 text-xs" style={{ color: '#7fc98a' }}>{t('settingsPage.layout.resetDone')}</span>
                                )}

                                <div className="mt-6">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>{t('settingsPage.layout.railTitle')}</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        {t('settingsPage.layout.railDesc')}
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailHidden(false)}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${!railHidden ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.show')}</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailHidden(true)}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railHidden ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.hide')}</button>
                                    </div>
                                </div>

                                {!railHidden && (
                                    <>
                                <div className="mt-8">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>{t('settingsPage.layout.iconSizeTitle')}</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        {t('settingsPage.layout.iconSizeDesc')}
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailMode('compact')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railMode === 'compact' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.compact')}</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailMode('labeled')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railMode === 'labeled' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.large')}</button>
                                    </div>
                                </div>

                                <div className="mt-8">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>{t('settingsPage.layout.iconDisplayTitle')}</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        {t('settingsPage.layout.iconDisplayDesc')}
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailIconScope('open')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railIconScope === 'open' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.onlyOpen')}</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailIconScope('all')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railIconScope === 'all' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >{t('settingsPage.layout.allIcons')}</button>
                                    </div>
                                </div>
                                    </>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default Settings;