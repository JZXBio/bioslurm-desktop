// src/components/SystemSetting/Settings.jsx
import { useState, useEffect } from 'react';
import DatabaseSetting from './DatabaseSetting';
import TimezoneSetting from './TimezoneSetting';
import TerminalShellSelect from './TerminalShellSelect';

// 🔥 固定高度（像素）
const PANEL_HEIGHT = 560;
const PANEL_WIDTH = 750;
const DEFAULT_UPDATE_URL = 'https://github.com/JZXBio/bioslurm-desktop/releases/latest/download';

function Settings({ onClose }) {
    const [activeTab, setActiveTab] = useState('layout');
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
            if (!disposed) setUpdateMessage(error.message || '读取更新状态失败');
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

    const menuItems = [
        { id: 'database', label: '数据库' },
        { id: 'timezone', label: '时区' },
        { id: 'terminal', label: '终端' },   // 🔥 新增
        { id: 'layout', label: '布局' },
        { id: 'update', label: '更新' },
    ].sort((a, b) => a.label.localeCompare(b.label, 'zh-Hans-CN'));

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
                    <h2 className="text-lg font-semibold text-gray-300">设置</h2>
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
                        {menuItems.map(item => (
                            <button
                                key={item.id}
                                onClick={() => setActiveTab(item.id)}
                                className={`w-full text-left px-3 py-2.5 rounded text-sm transition-colors ${
                                    activeTab === item.id
                                        ? 'bg-[#4a90d9] text-white'
                                        : 'text-gray-400 hover:text-gray-200 hover:bg-[#333333]'
                                }`}
                            >
                                {item.label}
                            </button>
                        ))}
                    </div>

                    {/* 🔥 右侧内容（撑满，可滚动） */}
                    <div className="settings-scroll flex-1 overflow-y-auto p-5 min-h-0">
                        {activeTab === 'database' && <DatabaseSetting />}
                        {activeTab === 'timezone' && <TimezoneSetting />}

                        {/* 🔥 终端 Shell 设置 */}
                        {activeTab === 'terminal' && (
                            <div>
                                <h3
                                    className="text-base font-semibold mb-1"
                                    style={{ color: '#d4d4d4' }}
                                >
                                    终端 Shell
                                </h3>
                                <p
                                    className="text-xs mb-4"
                                    style={{ color: '#9a9a9a', lineHeight: 1.6 }}
                                >
                                    当前仅支持 <span style={{ color: '#6ab0ff' }}>bash</span> 和{' '}
                                    <span style={{ color: '#6ab0ff' }}>zsh</span>。
                                    其他 shell（fish、nushell 等）会自动回退到 bash。
                                    修改后仅对
                                    <span style={{ color: '#6ab0ff', margin: '0 4px' }}>
                                        新打开的终端
                                    </span>
                                    生效，已打开的终端不受影响。
                                </p>
                                <TerminalShellSelect />
                            </div>
                        )}

                        {activeTab === 'update' && (
                            <div>
                                <h3 className="text-base font-semibold mb-1" style={{ color: '#d4d4d4' }}>
                                    更新
                                </h3>
                                <p className="text-xs mb-4" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    从 GitHub Releases 或自定义更新地址检查新版本。下载完成后需要确认重启安装。
                                </p>

                                <div className="rounded border border-[#3d3d3d] bg-[#252526] p-3 mb-4">
                                    <div className="flex items-center gap-2 text-xs">
                                        <span className="text-gray-400">当前版本</span>
                                        <span className="font-mono text-gray-200">{updaterState.version || '—'}</span>
                                    </div>
                                    <div className="mt-1 text-[10px] text-gray-500">
                                        {updaterState.packaged ? '安装版支持自动更新' : '开发模式不支持实际更新检查'}
                                    </div>
                                </div>

                                <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>更新地址</h4>
                                <p className="text-xs mb-2" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    默认使用当前 GitHub 仓库的 Releases 地址，也可以改成自己的 HTTPS 更新目录。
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
                                                setUpdateMessage('更新地址已保存');
                                            } else {
                                                setUpdateMessage(result?.error || '更新地址保存失败');
                                            }
                                        }}
                                        className="px-3 h-8 rounded border border-[#4a4a4a] bg-[#333333] text-[11px] text-gray-300 hover:bg-[#3d3d3d]"
                                    >保存地址</button>
                                    {feedUrlInput !== (updaterState.defaultFeedUrl || DEFAULT_UPDATE_URL) && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                const defaultUrl = updaterState.defaultFeedUrl || DEFAULT_UPDATE_URL;
                                                setFeedUrlInput(defaultUrl);
                                                const result = await window.electronAPI?.updaterSetFeedUrl?.(defaultUrl);
                                                if (result?.success) {
                                                    applyUpdaterState(result.state);
                                                    setUpdateMessage('已恢复默认更新地址');
                                                } else {
                                                    setUpdateMessage(result?.error || '恢复默认地址失败');
                                                }
                                            }}
                                            className="px-3 h-8 rounded border border-[#4a4a4a] bg-[#333333] text-[11px] text-gray-300 hover:bg-[#3d3d3d] whitespace-nowrap"
                                        >恢复默认</button>
                                    )}
                                </div>

                                <div className="rounded border border-[#3d3d3d] bg-[#252526] p-3 mb-4">
                                    <div className="flex items-center justify-between">
                                        <span className="text-xs text-gray-400">更新状态</span>
                                        <span className="text-xs text-gray-200">
                                            {{
                                                idle: '未检查',
                                                checking: '正在检查...',
                                                available: '发现新版本',
                                                'up-to-date': '已是最新版本',
                                                downloading: '正在下载...',
                                                downloaded: '下载完成，等待安装',
                                                error: '更新失败',
                                            }[updaterState.status] || updaterState.status}
                                        </span>
                                    </div>
                                    {updaterState.info?.version && (
                                        <div className="mt-2 text-[11px] text-gray-300">
                                            新版本：<span className="font-mono">{updaterState.info.version}</span>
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
                                            if (!result?.success) setUpdateMessage(result?.error || '检查更新失败');
                                        }}
                                        className="px-3 py-2 rounded text-xs bg-[#4a90d9] text-white hover:bg-[#3a7bc8] disabled:opacity-50 disabled:cursor-not-allowed"
                                    >检测更新</button>
                                    {updaterState.status === 'available' && (
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                setUpdateMessage('');
                                                const result = await window.electronAPI?.updaterDownload?.();
                                                if (result?.state) applyUpdaterState(result.state);
                                                if (!result?.success) setUpdateMessage(result?.error || '下载更新失败');
                                            }}
                                            className="px-3 py-2 rounded text-xs bg-[#2f7d4a] text-white hover:bg-[#276b3f]"
                                        >确认更新</button>
                                    )}
                                    {updaterState.status === 'downloaded' && (
                                        <button
                                            type="button"
                                            onClick={() => window.electronAPI?.updaterInstall?.()}
                                            className="px-3 py-2 rounded text-xs bg-[#2f7d4a] text-white hover:bg-[#276b3f]"
                                        >重启并安装</button>
                                    )}
                                </div>
                            </div>
                        )}

                        {activeTab === 'layout' && (
                            <div>
                                <h3 className="text-base font-semibold mb-1" style={{ color: '#d4d4d4' }}>
                                    布局
                                </h3>
                                <p className="text-xs mb-4" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                    重置当前布局。当前布局只控制左侧功能侧栏的显示与隐藏，重置后会恢复显示左侧侧栏。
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
                                >重置布局</button>
                                {layoutReset && (
                                    <span className="ml-3 text-xs" style={{ color: '#7fc98a' }}>布局已重置</span>
                                )}

                                <div className="mt-6">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>左侧栏</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        选择显示或隐藏左侧功能栏；隐藏时其他左侧栏选项不显示。
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailHidden(false)}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${!railHidden ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >显示左侧栏</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailHidden(true)}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railHidden ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >隐藏左侧栏</button>
                                    </div>
                                </div>

                                {!railHidden && (
                                    <>
                                <div className="mt-8">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>左侧栏图标大小</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        紧凑模式只显示图标；大图标模式会加宽左侧栏并显示名称。
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailMode('compact')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railMode === 'compact' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >紧凑（仅图标）</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailMode('labeled')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railMode === 'labeled' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >大图标 + 名称</button>
                                    </div>
                                </div>

                                <div className="mt-8">
                                    <h4 className="text-sm font-semibold mb-1" style={{ color: '#d4d4d4' }}>左侧栏图标显示</h4>
                                    <p className="text-xs mb-3" style={{ color: '#9a9a9a', lineHeight: 1.6 }}>
                                        选择左侧栏只显示已打开的窗口，或始终显示所有功能图标；关闭状态的图标也可直接点击打开。
                                    </p>
                                    <div className="flex gap-2">
                                        <button
                                            type="button"
                                            onClick={() => changeRailIconScope('open')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railIconScope === 'open' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >仅显示当前打开</button>
                                        <button
                                            type="button"
                                            onClick={() => changeRailIconScope('all')}
                                            className={`px-3 py-2 rounded text-xs border transition-colors ${railIconScope === 'all' ? 'bg-[#4a90d9] border-[#4a90d9] text-white' : 'bg-[#333333] border-[#4a4a4a] text-gray-300 hover:bg-[#3d3d3d]'}`}
                                        >显示所有图标</button>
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