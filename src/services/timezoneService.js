// src/services/timezoneService.js

// IANA 时区列表
export const TIMEZONES = [
    { value: 'UTC', label: 'UTC (协调世界时)' },
    { value: 'Asia/Shanghai', label: '北京时间 (UTC+8)' },
    { value: 'Asia/Hong_Kong', label: '香港时间 (UTC+8)' },
    { value: 'Asia/Taipei', label: '台北时间 (UTC+8)' },
    { value: 'Asia/Tokyo', label: '东京时间 (UTC+9)' },
    { value: 'Asia/Seoul', label: '首尔时间 (UTC+9)' },
    { value: 'Asia/Singapore', label: '新加坡时间 (UTC+8)' },
    { value: 'Asia/Dubai', label: '迪拜时间 (UTC+4)' },
    { value: 'Asia/Kolkata', label: '印度时间 (UTC+5:30)' },
    { value: 'America/New_York', label: '纽约时间 (UTC-5/UTC-4)' },
    { value: 'America/Los_Angeles', label: '洛杉矶时间 (UTC-8/UTC-7)' },
    { value: 'America/Chicago', label: '芝加哥时间 (UTC-6/UTC-5)' },
    { value: 'America/Denver', label: '丹佛时间 (UTC-7/UTC-6)' },
    { value: 'Europe/London', label: '伦敦时间 (UTC+0/UTC+1)' },
    { value: 'Europe/Paris', label: '巴黎时间 (UTC+1/UTC+2)' },
    { value: 'Europe/Berlin', label: '柏林时间 (UTC+1/UTC+2)' },
    { value: 'Australia/Sydney', label: '悉尼时间 (UTC+10/UTC+11)' },
    { value: 'Australia/Perth', label: '珀斯时间 (UTC+8)' },
    { value: 'Pacific/Auckland', label: '奥克兰时间 (UTC+12/UTC+13)' },
];

const DEFAULT_TIMEZONE = 'Asia/Shanghai';
const LS_KEY = 'bioslurm_timezone';

// ============================================================
// 🔥 模块加载时，同步从 localStorage 恢复时区
//    这样组件首次渲染就不会 fallback 到北京时间
// ============================================================
let cachedTimezone = (() => {
    try {
        const saved = localStorage.getItem(LS_KEY);
        if (saved) return saved;
    } catch (_) {}
    return null;   // 没缓存时才等异步读 config
})();

// ============================================================
// 读取时区（优先 localStorage，再 config）
// ============================================================
export async function getUserTimezone() {
    // localStorage 已有 → 直接返回，同时异步刷新一次 config 保证一致
    if (cachedTimezone) {
        try {
            const result = await window.electronAPI.configGetTimezone();
            if (result.success && result.timezone && result.timezone !== cachedTimezone) {
                cachedTimezone = result.timezone;
                try { localStorage.setItem(LS_KEY, cachedTimezone); } catch (_) {}
            }
        } catch (_) {}
        return cachedTimezone;
    }

    // localStorage 没有 → 从 config 读
    try {
        const result = await window.electronAPI.configGetTimezone();
        if (result.success && result.timezone) {
            cachedTimezone = result.timezone;
            try { localStorage.setItem(LS_KEY, cachedTimezone); } catch (_) {}
            return cachedTimezone;
        }
    } catch (error) {
        console.warn('⚠️ 读取时区配置失败:', error);
    }

    // 兜底
    cachedTimezone = DEFAULT_TIMEZONE;
    try { localStorage.setItem(LS_KEY, cachedTimezone); } catch (_) {}
    return cachedTimezone;
}

// ============================================================
// 同步获取当前时区（给不使用 hook 的场景兜底）
// ============================================================
export function getCachedTimezone() {
    return cachedTimezone || DEFAULT_TIMEZONE;
}

// ============================================================
// 保存时区
// ============================================================
export async function setUserTimezone(timezone) {
    try {
        const result = await window.electronAPI.configSetTimezone(timezone);
        if (result.success) {
            cachedTimezone = timezone;
            // 🔥 同步写 localStorage，重启后能立即恢复
            try { localStorage.setItem(LS_KEY, timezone); } catch (_) {}

            // 🔥 派发事件，让所有订阅的组件重新渲染
            window.dispatchEvent(new CustomEvent('bioslurm-timezone-change', {
                detail: { timezone },
            }));
            return true;
        }
        return false;
    } catch (error) {
        console.error('❌ 保存时区配置失败:', error);
        return false;
    }
}

// ============================================================
// 格式化时间为用户时区
// ============================================================
export async function formatTimeWithTimezone(isoString, timezone = null) {
    if (!isoString) return '—';
    try {
        const tz = timezone || cachedTimezone || DEFAULT_TIMEZONE;
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return isoString;

        return date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tz,
        });
    } catch (e) {
        return isoString;
    }
}

// ============================================================
// 格式化时间为用户时区（带毫秒）
// ============================================================
export async function formatTimeWithTimezoneMs(isoString, timezone = null) {
    if (!isoString) return '—';
    try {
        const tz = timezone || cachedTimezone || DEFAULT_TIMEZONE;
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return isoString;

        return date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tz,
        }) + '.' + String(date.getMilliseconds()).padStart(3, '0');
    } catch (e) {
        return isoString;
    }
}

// ============================================================
// 同步版本
// ============================================================
export function formatTimeWithTimezoneSync(isoString, timezone = null) {
    if (!isoString) return '—';
    try {
        const tz = timezone || cachedTimezone || DEFAULT_TIMEZONE;
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return isoString;

        return date.toLocaleString('zh-CN', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false,
            timeZone: tz,
        });
    } catch (e) {
        return isoString;
    }
}

// ============================================================
// 获取时区信息
// ============================================================
export async function getTimezoneInfo(timezone = null) {
    const tz = timezone || cachedTimezone || DEFAULT_TIMEZONE;
    const now = new Date();
    try {
        const formatter = new Intl.DateTimeFormat('zh-CN', {
            timeZone: tz,
            timeZoneName: 'longOffset',
        });
        const parts = formatter.formatToParts(now);
        const offsetPart = parts.find(p => p.type === 'timeZoneName');
        const offset = offsetPart ? offsetPart.value : '';

        const utcDate = new Date(now.toUTCString());
        const localDate = new Date(now.toLocaleString('en-US', { timeZone: tz }));
        const offsetHours = (localDate - utcDate) / 3600000;
        const offsetStr = offsetHours >= 0 ? `+${offsetHours}` : `${offsetHours}`;

        return {
            timezone: tz,
            offset: offsetStr,
            offsetDisplay: offset,
            offsetHours: offsetHours,
        };
    } catch (e) {
        return {
            timezone: tz,
            offset: 'Unknown',
            offsetDisplay: 'Unknown',
            offsetHours: 0,
        };
    }
}

// ============================================================
// 监听时区变化
// ============================================================
export function onTimezoneChange(callback) {
    const handler = (e) => callback(e.detail.timezone);
    window.addEventListener('bioslurm-timezone-change', handler);
    return () => window.removeEventListener('bioslurm-timezone-change', handler);
}

// ============================================================
// 格式化相对时间
// ============================================================
export async function formatRelativeTime(isoString, timezone = null) {
    if (!isoString) return '—';
    try {
        const tz = timezone || cachedTimezone || DEFAULT_TIMEZONE;
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return isoString;

        const localStr = date.toLocaleString('en-US', { timeZone: tz });
        const localDate = new Date(localStr);
        const now = new Date();
        const nowLocalStr = now.toLocaleString('en-US', { timeZone: tz });
        const nowLocal = new Date(nowLocalStr);

        const diff = Math.floor((nowLocal - localDate) / 1000);

        if (diff < 60) return '刚刚';
        if (diff < 3600) return `${Math.floor(diff / 60)}分钟前`;
        if (diff < 86400) return `${Math.floor(diff / 3600)}小时前`;
        if (diff < 604800) return `${Math.floor(diff / 86400)}天前`;

        return await formatTimeWithTimezone(isoString, tz);
    } catch (e) {
        return isoString;
    }
}

// ============================================================
// 初始化时区服务（预加载）
// ============================================================
let initPromise = null;

export function initTimezoneService() {
    if (initPromise) return initPromise;
    initPromise = getUserTimezone().then(tz => {
        cachedTimezone = tz;
        console.log('🕐 时区服务初始化完成:', tz);
        return tz;
    }).catch(err => {
        console.warn('⚠️ 时区服务初始化失败:', err);
        cachedTimezone = DEFAULT_TIMEZONE;
        return DEFAULT_TIMEZONE;
    });
    return initPromise;
}