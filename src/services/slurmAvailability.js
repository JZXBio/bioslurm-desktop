import { getCurrentConnectId, getCurrentUserUuid } from './userService';

const SUCCESS_TTL = 60 * 1000;
const FAILURE_TTL = 15 * 1000;

let cache = { key: '', value: null, checkedAt: 0 };
let inFlight = null;

function currentServerKey() {
    return String(getCurrentConnectId() || getCurrentUserUuid() || 'current');
}

async function checkSlurm() {
    const res = await window.electronAPI?.sshExec?.(
        '(command -v sinfo >/dev/null 2>&1 && sinfo --version 2>&1) || (command -v scontrol >/dev/null 2>&1 && scontrol --version 2>&1) || true'
    );
    return !!String(res?.stdout || '').trim();
}

export function resetSlurmAvailability() {
    cache = { key: '', value: null, checkedAt: 0 };
    inFlight = null;
}

export async function detectSlurmAvailability({ force = false } = {}) {
    const key = currentServerKey();
    const ttl = cache.value === false ? FAILURE_TTL : SUCCESS_TTL;
    if (!force && cache.key === key && cache.value !== null && Date.now() - cache.checkedAt < ttl) {
        return cache.value;
    }
    if (!force && inFlight?.key === key) return inFlight.promise;

    const promise = (async () => {
        let available = false;
        try {
            available = await checkSlurm();
        } catch {
            available = false;
        }
        cache = { key, value: available, checkedAt: Date.now() };
        return available;
    })();
    inFlight = { key, promise };
    try {
        return await promise;
    } finally {
        if (inFlight?.promise === promise) inFlight = null;
    }
}
