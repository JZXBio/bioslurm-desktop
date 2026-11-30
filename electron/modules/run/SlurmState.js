// Pure Slurm state normalization, kept free of Electron/SSH dependencies for tests.
export function normalizeSlurmState(raw) {
    const state = String(raw || '').trim().toUpperCase().split(/\s+/)[0];
    if (!state) return { status: '', raw: '' };
    if (['PENDING', 'CONFIGURING', 'REQUEUED', 'RESV_DEL_HOLD', 'SUSPENDED'].includes(state)) {
        return { status: 'submitted', raw: state };
    }
    if (['RUNNING', 'COMPLETING', 'STAGE_OUT'].includes(state)) {
        return { status: 'running', raw: state };
    }
    if (state === 'COMPLETED') return { status: 'completed', raw: state };
    if (state === 'CANCELLED' || state === 'CANCELLED+') return { status: 'canceled', raw: state };
    if (['FAILED', 'TIMEOUT', 'OUT_OF_MEMORY', 'NODE_FAIL', 'PREEMPTED', 'BOOT_FAIL', 'DEADLINE'].includes(state)) {
        return { status: 'failed', raw: state };
    }
    return { status: 'submitted', raw: state };
}
