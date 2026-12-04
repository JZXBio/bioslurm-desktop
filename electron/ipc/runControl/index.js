// electron/ipc/runControl/index.js
import { ipcMain } from 'electron';
import {
    startRun,
    getRunDetail,
    listRunDetails,
    refreshRun,
    cancelRun,
    cancelSampleRun,
    retrySample,
    rerunSample,
    rerunTask,
    getTaskLogs,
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
    ipcMain.handle('run:rerun-task', async (_event, id, sampleKey, taskKey) => {
        try { return ok({ session: await rerunTask(id, sampleKey, taskKey) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:refresh', async (_event, id) => {
        try { return ok({ session: await refreshRun(id) }); } catch (error) { return fail(error); }
    });
    ipcMain.handle('run:logs', async (_event, runId, taskId) => {
        try { return ok({ logs: await getTaskLogs(runId, taskId) }); } catch (error) { return fail(error); }
    });
}
