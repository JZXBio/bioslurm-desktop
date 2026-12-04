import { ipcMain } from 'electron';
import {
    listSoftwareRuns,
    getSoftwareRun,
    saveSoftwareRun,
    deleteSoftwareRun,
} from '../../services/database/repositories/SoftwareRunRepository.js';
import { cleanRun } from '../../modules/run/RunService.js';

export function registerSoftwareRunIpc() {
    ipcMain.handle('software-run:list', async (_e, userUuid) => {
        try { return { success: true, records: await listSoftwareRuns(userUuid || '') }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:get', async (_e, id) => {
        try { return { success: true, record: await getSoftwareRun(id) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:save', async (_e, data) => {
        try { return { success: true, record: await saveSoftwareRun(data) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:delete', async (_e, id) => {
        try { return { success: true, ...(await deleteSoftwareRun(id)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:clean', async (_e, sourceRunId, runId) => {
        try {
            const session = await cleanRun(sourceRunId, runId || '');
            return { success: true, session };
        } catch (e) {
            return { success: false, error: e.message };
        }
    });
}
