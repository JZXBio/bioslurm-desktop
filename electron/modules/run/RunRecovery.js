// electron/modules/run/RunRecovery.js
import { getActiveRunSessions, updateRunSession, pruneRunSessionsPerSource } from '../../services/runDatabase/index.js';
import { refreshRun } from './RunMonitor.js';
import { restartRunController } from './RunService.js';
import { checkRunConsistency } from './RunConsistency.js';

let consistencyWatchdog = null;

async function repairActiveRunConsistency() {
    let repaired = 0;
    try {
        const sessions = await getActiveRunSessions();
        for (const session of sessions) {
            try {
                const report = await checkRunConsistency(session.id, { repair: true });
                repaired += report?.repairs?.length || 0;
            } catch { /* remote may be offline */ }
        }
    } catch { /* ignore */ }
    return repaired;
}

function startConsistencyWatchdog() {
    if (consistencyWatchdog) return;
    consistencyWatchdog = setInterval(() => { void repairActiveRunConsistency(); }, 5 * 60 * 1000);
    consistencyWatchdog.unref?.();
}

export async function recoverRunsOnStartup() {
    try {
        const sessions = await getActiveRunSessions();
        let refreshed = 0;
        let restarted = 0;
        for (const session of sessions) {
            try {
                const current = await refreshRun(session.id);
                refreshed += 1;
                if (current?.status === 'unknown' && current.remote_root && current.plan_json && current.mode !== 'slurm') {
                    await restartRunController(session.id);
                    restarted += 1;
                } else if (current?.status === 'unknown' && current.mode === 'slurm') {
                    // Slurm 作业的 Controller 无法像直接运行一样重启；保留 unknown
                    // 会让运行永久卡住，标记失败后允许用户重试样本。
                    await updateRunSession(session.id, {
                        status: 'failed',
                        error: '应用恢复时 Slurm Controller 状态未知',
                        finished_at: Date.now(),
                    });
                }
            } catch (error) {
                console.error(`[run] 恢复运行 ${session.id} 失败:`, error.message);
            }
        }
        await repairActiveRunConsistency();
        await pruneRunSessionsPerSource(5).catch(() => ({}));
        startConsistencyWatchdog();
        return { success: true, refreshed, restarted };
    } catch (error) {
        console.error('[run] 启动恢复失败:', error.message);
        return { success: false, error: error.message };
    }
}
