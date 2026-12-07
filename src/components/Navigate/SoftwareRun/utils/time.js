import i18n from '../../../../i18n';
// src/components/Navigate/softwareBase/utils/time.js

export function formatRelativeTime(ts) {
    if (!ts) return '';
    const time = typeof ts === 'number' ? ts : new Date(ts).getTime();
    if (!Number.isFinite(time)) return '';
    const diff = Date.now() - time;
    if (diff < 0) return i18n.t('servicesCommon.justNow');
    if (diff < 60_000) return i18n.t('servicesCommon.justNow');
    if (diff < 3600_000) return i18n.t('servicesCommon.minutesAgo', { count: Math.floor(diff / 60_000) });
    if (diff < 86400_000) return i18n.t('servicesCommon.hoursAgo', { count: Math.floor(diff / 3600_000) });
    return i18n.t('servicesCommon.daysAgo', { count: Math.floor(diff / 86400_000) });
}

export function formatCompactDateTime(isoString) {
    if (!isoString) return '—';
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return '—';
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function pad(n) { return String(n).padStart(2, '0'); }

export function formatDateTime(isoString) {    if (!isoString) return '—';
    try {
        const date = new Date(isoString);
        if (isNaN(date.getTime())) return '—';
        const now = new Date();
        if (date.getFullYear() === now.getFullYear()) {
            return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
        }
        return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    } catch {
        return '—';
    }
}