// electron/ipc/runControl/index.js
import { ipcMain, dialog } from 'electron';
import fs from 'fs';
import {
    startRun,
    reloadRunPlan,
    getRunPlanStatus,
    deleteStaleTaskDir,
    getRunDetail,
    listRunDetails,
    refreshRun,
    cancelRun,
    cancelSampleRun,
    retrySample,
    rerunSample,
    rerunTask,
    rerunFlow,
    cancelFlow,
    cancelTask,
    clearTaskDir,
    getTaskLogs,
    getSchedulerStatus,
    getSchedulerLogs,
    getSchedulerDiagnosticsBundle,
    repairRecentRunConsistency,
    getSchedulerConfig,
    saveSchedulerConfig,
    restartScheduler,
} from '../../modules/run/index.js';

function ok(data) {
    return { success: true, ...data };
}

function fail(error) {
    return { success: false, error: error?.message || String(error) };
}

export function registerRunControlIpc() {
    ipcMain.handle('run:list', async (_event, userUuid) => {
        try { return ok({ runs: await listRunDetails(userUuid || '') }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:get', async (_event, id) => {
        try { return ok({ detail: await getRunDetail(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:start', async (_event, id) => {
        try { return ok({ session: await startRun(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:reload-plan', async (_event, id) => {
        try { return ok({ session: await reloadRunPlan(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:plan-status', async (_event, id) => {
        try { return ok({ planStatus: await getRunPlanStatus(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:delete-stale-task-dir', async (_event, id, taskKey) => {
        try { return ok({ session: await deleteStaleTaskDir(id, taskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:cancel', async (_event, id) => {
        try { return ok({ session: await cancelRun(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:cancel-sample', async (_event, id, sampleKey) => {
        try { return ok({ session: await cancelSampleRun(id, sampleKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:retry-sample', async (_event, id, sampleKey) => {
        try { return ok({ session: await retrySample(id, sampleKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:rerun-sample', async (_event, id, sampleKey) => {
        try { return ok({ session: await rerunSample(id, sampleKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:rerun-task', async (_event, id, sampleKey, taskKey, includeDownstream) => {
        try { return ok({ session: await rerunTask(id, sampleKey, taskKey, includeDownstream === true) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:rerun-flow', async (_event, id, sampleKey, flowTaskKey) => {
        try { return ok({ session: await rerunFlow(id, sampleKey, flowTaskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:cancel-flow', async (_event, id, sampleKey, flowTaskKey) => {
        try { return ok({ session: await cancelFlow(id, sampleKey, flowTaskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:cancel-task', async (_event, id, sampleKey, taskKey) => {
        try { return ok({ session: await cancelTask(id, sampleKey, taskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:clear-task-dir', async (_event, id, sampleKey, taskKey) => {
        try { return ok({ session: await clearTaskDir(id, sampleKey, taskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-status', async () => {
        try { return ok({ scheduler: await getSchedulerStatus() }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-logs', async (_event, lines) => {
        try { return ok({ logs: await getSchedulerLogs(lines) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-diagnostics', async () => {
        try { return ok({ diagnostics: await getSchedulerDiagnosticsBundle() }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:consistency-repair', async () => {
        try { return ok({ result: await repairRecentRunConsistency() }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-config', async () => {
        try { return ok({ config: await getSchedulerConfig() }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-config-save', async (_event, patch) => {
        try { return ok({ config: await saveSchedulerConfig(patch) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-diagnostics-save', async () => {
        try {
            const diagnostics = await getSchedulerDiagnosticsBundle();
            const picked = await dialog.showSaveDialog({
                title: 'Save BioSlurm diagnostics',
                defaultPath: `bioslurm-diagnostics-${Date.now()}.json`,
                filters: [{ name: 'JSON', extensions: ['json'] }],
            });
            if (picked.canceled || !picked.filePath) return ok({ saved: false });
            await fs.promises.writeFile(picked.filePath, diagnostics.text || '', 'utf8');
            return ok({ saved: true, path: picked.filePath });
        } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:scheduler-restart', async () => {
        try { return ok({ scheduler: await restartScheduler() }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:refresh', async (_event, id) => {
        try { return ok({ session: await refreshRun(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:logs', async (_event, runId, taskId) => {
        try { return ok({ logs: await getTaskLogs(runId, taskId) }); } catch (error) { return fail(error); }
    });
}
