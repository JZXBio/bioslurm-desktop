const USAGE_SECONDS_KEY = 'bioslurm_total_usage_seconds';
const TICK_MS = 60 * 1000;
const MAX_TICK_SECONDS = 120;

let started = false;
let active = false;
let lastTickAt = 0;
let timer = null;
let flushBound = null;

function readSeconds() {
    try {
        return Math.max(0, Math.floor(Number(localStorage.getItem(USAGE_SECONDS_KEY)) || 0));
    } catch {
        return 0;
    }
}

function writeSeconds(value) {
    try {
        localStorage.setItem(USAGE_SECONDS_KEY, String(Math.max(0, Math.floor(value))));
    } catch { /* ignore */ }
}

function isActiveWindow() {
    return typeof document !== 'undefined'
        && document.visibilityState === 'visible'
        && document.hasFocus();
}

function flush() {
    if (!active || !lastTickAt) return;
    const now = Date.now();
    const seconds = (now - lastTickAt) / 1000;
    lastTickAt = now;
    if (seconds > 0 && seconds <= MAX_TICK_SECONDS) {
        writeSeconds(readSeconds() + seconds);
    }
}

function syncActiveState() {
    flush();
    active = isActiveWindow();
    lastTickAt = active ? Date.now() : 0;
}

export function initUsageTracking() {
    if (started || typeof window === 'undefined') return () => {};
    started = true;
    active = isActiveWindow();
    lastTickAt = active ? Date.now() : 0;
    flushBound = () => flush();
    timer = window.setInterval(flushBound, TICK_MS);
    document.addEventListener('visibilitychange', syncActiveState);
    window.addEventListener('focus', syncActiveState);
    window.addEventListener('blur', syncActiveState);
    window.addEventListener('pagehide', flushBound);
    window.addEventListener('beforeunload', flushBound);

    return () => {
        flush();
        started = false;
        if (timer) window.clearInterval(timer);
        timer = null;
        document.removeEventListener('visibilitychange', syncActiveState);
        window.removeEventListener('focus', syncActiveState);
        window.removeEventListener('blur', syncActiveState);
        window.removeEventListener('pagehide', flushBound);
        window.removeEventListener('beforeunload', flushBound);
    };
}

export function getUsageSeconds() {
    flush();
    return readSeconds();
}
