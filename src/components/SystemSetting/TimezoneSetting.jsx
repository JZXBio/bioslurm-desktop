// src/components/SystemSetting/TimezoneSetting.jsx
import { useState, useEffect } from 'react';
import {
    TIMEZONES,
    getUserTimezone,
    setUserTimezone,
    getTimezoneInfo,
} from '../../services/timezoneService';

function TimezoneSetting() {
    const [selectedTimezone, setSelectedTimezone] = useState('Asia/Shanghai');
    const [originalTimezone, setOriginalTimezone] = useState('Asia/Shanghai');
    const [timezoneInfo, setTimezoneInfo] = useState(null);
    const [currentTime, setCurrentTime] = useState('');
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');

    // 加载当前时区
    useEffect(() => {
        getUserTimezone().then((tz) => {
            setSelectedTimezone(tz);
            setOriginalTimezone(tz);
            setLoading(false);
            updateInfo(tz);
        });
    }, []);

    // 每秒更新当前时间预览
    useEffect(() => {
        const timer = setInterval(() => {
            if (selectedTimezone) {
                const now = new Date();
                try {
                    const formatted = now.toLocaleString('zh-CN', {
                        year: 'numeric',
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: false,
                        timeZone: selectedTimezone,
                    });
                    setCurrentTime(formatted);
                } catch (e) {
                    // ignore
                }
            }
        }, 1000);
        
        return () => clearInterval(timer);
    }, [selectedTimezone]);

    const updateInfo = async (tz) => {
        const info = await getTimezoneInfo(tz);
        setTimezoneInfo(info);
    };

    const handleTimezoneChange = (e) => {
        const newTz = e.target.value;
        setSelectedTimezone(newTz);
        updateInfo(newTz);
        setMessage('');
    };

    const handleSave = async () => {
        if (selectedTimezone === originalTimezone) {
            setMessage('时区未发生变化');
            setTimeout(() => setMessage(''), 2000);
            return;
        }

        setSaving(true);
        setMessage('');
        
        const success = await setUserTimezone(selectedTimezone);
        
        if (success) {
            setOriginalTimezone(selectedTimezone);
            setMessage('时区已更新');
            setTimeout(() => setMessage(''), 2000);
        } else {
            setMessage('保存失败，请重试');
        }
        setSaving(false);
    };

    const handleCancel = () => {
        setSelectedTimezone(originalTimezone);
        updateInfo(originalTimezone);
        setMessage('');
    };

    const hasChanged = selectedTimezone !== originalTimezone;

    // 根据消息内容判断颜色
    const isSuccessMessage = message && message.includes('已更新');
    const isInfoMessage = message && message.includes('未发生变化');

    if (loading) {
        return (
            <div className="flex items-center justify-center py-8 text-gray-500">
                <svg className="animate-spin h-5 w-5 mr-2 text-blue-400" viewBox="0 0 24 24" fill="none">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
                </svg>
                加载时区配置...
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <h3 className="text-base font-medium text-gray-300">时区设置</h3>
            <p className="text-sm text-gray-500">选择你所在时区，所有时间显示将自动调整</p>

            <div>
                <label className="block text-sm text-gray-400 mb-1">选择时区</label>
                <select
                    value={selectedTimezone}
                    onChange={handleTimezoneChange}
                    className="w-full max-w-md px-3 py-2 bg-[#1e1e1e] text-gray-300 border border-[#3d3d3d] rounded focus:outline-none focus:border-blue-500"
                >
                    {TIMEZONES.map(tz => (
                        <option key={tz.value} value={tz.value}>
                            {tz.label}
                        </option>
                    ))}
                </select>
            </div>

            {timezoneInfo && (
                <div className="bg-[#252526] rounded-lg p-3 space-y-1 text-sm max-w-md">
                    <div className="flex justify-between">
                        <span className="text-gray-500">时区标识</span>
                        <span className="text-gray-300 font-mono">{timezoneInfo.timezone}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">UTC 偏移</span>
                        <span className="text-gray-300">{timezoneInfo.offsetDisplay || timezoneInfo.offset}</span>
                    </div>
                    <div className="flex justify-between">
                        <span className="text-gray-500">当前时间</span>
                        <span className="text-green-400 font-mono">{currentTime}</span>
                    </div>
                </div>
            )}

            <div className="flex items-center gap-3">
                <button
                    onClick={handleSave}
                    disabled={saving || !hasChanged}
                    className={`px-5 py-2 rounded text-sm transition-colors ${
                        saving || !hasChanged
                            ? 'bg-gray-600 cursor-not-allowed text-gray-400'
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                    }`}
                >
                    {saving ? '保存中...' : '确定'}
                </button>
                <button
                    onClick={handleCancel}
                    disabled={saving || !hasChanged}
                    className={`px-5 py-2 rounded text-sm transition-colors ${
                        saving || !hasChanged
                            ? 'bg-gray-700 cursor-not-allowed text-gray-500'
                            : 'bg-[#3d3d3d] hover:bg-[#4d4d4d] text-gray-300'
                    }`}
                >
                    取消
                </button>
                {message && (
                    <span className={`text-sm ${
                        isSuccessMessage ? 'text-green-400'
                        : isInfoMessage ? 'text-yellow-400'
                        : 'text-red-400'
                    }`}>
                        {message}
                    </span>
                )}
            </div>

            {hasChanged && (
                <div className="text-xs text-yellow-400">
                    时区已更改，点击「确定」保存生效
                </div>
            )}
        </div>
    );
}

export default TimezoneSetting;