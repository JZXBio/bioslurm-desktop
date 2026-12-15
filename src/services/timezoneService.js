// src/services/timezoneService.js
import i18n from '../i18n';

// IANA 时区列表
export const TIMEZONES = [
    { value: 'UTC', get label() { return i18n.t('servicesCommon.tzUtc'); } },
    { value: 'Asia/Shanghai', get label() { return i18n.t('servicesCommon.tzShanghai'); } },
    { value: 'Asia/Hong_Kong', get label() { return i18n.t('servicesCommon.tzHongKong'); } },
    { value: 'Asia/Taipei', get label() { return i18n.t('servicesCommon.tzTaipei'); } },
    { value: 'Asia/Tokyo', get label() { return i18n.t('servicesCommon.tzTokyo'); } },
    { value: 'Asia/Seoul', get label() { return i18n.t('servicesCommon.tzSeoul'); } },
    { value: 'Asia/Singapore', get label() { return i18n.t('servicesCommon.tzSingapore'); } },
    { value: 'Asia/Dubai', get label() { return i18n.t('servicesCommon.tzDubai'); } },
    { value: 'Asia/Kolkata', get label() { return i18n.t('servicesCommon.tzKolkata'); } },
    { value: 'America/New_York', get label() { return i18n.t('servicesCommon.tzNewYork'); } },
    { value: 'America/Los_Angeles', get label() { return i18n.t('servicesCommon.tzLosAngeles'); } },
    { value: 'America/Chicago', get label() { return i18n.t('servicesCommon.tzChicago'); } },
    { value: 'America/Denver', get label() { return i18n.t('servicesCommon.tzDenver'); } },
    { value: 'Europe/London', get label() { return i18n.t('servicesCommon.tzLondon'); } },
    { value: 'Europe/Paris', get label() { return i18n.t('servicesCommon.tzParis'); } },
    { value: 'Europe/Berlin', get label() { return i18n.t('servicesCommon.tzBerlin'); } },
    { value: 'Australia/Sydney', get label() { return i18n.t('servicesCommon.tzSydney'); } },
    { value: 'Australia/Perth', get label() { return i18n.t('servicesCommon.tzPerth'); } },
    { value: 'Pacific/Auckland', get label() { return i18n.t('servicesCommon.tzAuckland'); } },
];

const detectSystemTimezone = () => {
    try {
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        if (tz) return tz;
    } catch { /* ignore */ }
    return 'Asia/Shanghai';
};

const DEFAULT_TIMEZONE = detectSystemTimezone();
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

        if (diff < 60) return i18n.t('servicesCommon.justNow');
        if (diff < 3600) return i18n.t('servicesCommon.minutesAgo', { count: Math.floor(diff / 60) });
        if (diff < 86400) return i18n.t('servicesCommon.hoursAgo', { count: Math.floor(diff / 3600) });
        if (diff < 604800) return i18n.t('servicesCommon.daysAgo', { count: Math.floor(diff / 86400) });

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