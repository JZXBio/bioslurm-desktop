// electron/modules/run/RunRecovery.js
import { getActiveRunSessions, updateRunSession } from '../../services/runDatabase/index.js';
import { refreshRun } from './RunMonitor.js';
import { restartRunController } from './RunService.js';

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
        return { success: true, refreshed, restarted };
    } catch (error) {
        console.error('[run] 启动恢复失败:', error.message);
        return { success: false, error: error.message };
    }
}
