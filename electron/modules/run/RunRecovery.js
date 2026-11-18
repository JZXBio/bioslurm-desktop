// electron/modules/run/RunRecovery.js
import { refreshActiveRuns } from './RunMonitor.js';

export async function recoverRunsOnStartup() {
    try {
        const results = await refreshActiveRuns();
        return { success: true, refreshed: results.length };
    } catch (error) {
        console.error('[run] 启动恢复失败:', error.message);
        return { success: false, error: error.message };
    }
}
