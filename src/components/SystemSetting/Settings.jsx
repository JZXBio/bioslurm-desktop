// src/components/SystemSetting/Settings.jsx
import { useState, useEffect } from 'react';
import DatabaseSetting from './DatabaseSetting';
import TimezoneSetting from './TimezoneSetting';
import TerminalShellSelect from './TerminalShellSelect';

// 🔥 固定高度（像素）
const PANEL_HEIGHT = 560;
const PANEL_WIDTH = 750;

function Settings({ onClose }) {
    const [activeTab, setActiveTab] = useState('database');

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
                    </div>
                </div>
            </div>
        </div>
    );
}

export default Settings;