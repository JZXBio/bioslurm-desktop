import { ipcMain } from 'electron';
import {
    listSoftwareRuns,
    listHiddenSoftwareRuns,
    getSoftwareRun,
    saveSoftwareRun,
} from '../../services/database/repositories/SoftwareRunRepository.js';
import { cleanRun, deleteRunRecord, deleteRunOrphanFolders, deleteRunFiles, getRunFileList, getRunFolderInfo, getRunOrphanFolders, getRunStorageInfo, keepRunFiles, moveRunFiles, restoreRunRecord } from '../../modules/run/RunService.js';

export function registerSoftwareRunIpc() {
    ipcMain.handle('software-run:list', async (_e, userUuid) => {
        try { return { success: true, records: await listSoftwareRuns(userUuid || '') }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:list-hidden', async (_e, userUuid) => {
        try { return { success: true, records: await listHiddenSoftwareRuns(userUuid || '') }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:restore', async (_e, id) => {
        try { return { success: true, ...(await restoreRunRecord(id)) }; }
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
    ipcMain.handle('software-run:delete', async (_e, id, options = {}) => {
        try { return { success: true, ...(await deleteRunRecord(id, options)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:folder-info', async (_e, id) => {
        try { return { success: true, ...(await getRunFolderInfo(id)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:orphan-folders', async () => {
        try { return { success: true, ...(await getRunOrphanFolders()) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:storage-info', async (_e, id) => {
        try { return { success: true, ...(await getRunStorageInfo(id)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:file-list', async (_e, id, scope = '') => {
        try { return { success: true, ...(await getRunFileList(id, scope)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:files-delete', async (_e, id, paths) => {
        try { return { success: true, ...(await deleteRunFiles(id, paths)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:files-keep', async (_e, id, keepPaths, scope = '') => {
        try { return { success: true, ...(await keepRunFiles(id, keepPaths, scope)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:files-move', async (_e, id, paths, targetDir, options = {}) => {
        try { return { success: true, ...(await moveRunFiles(id, paths, targetDir, options)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-run:delete-orphan-folders', async (_e, paths) => {
        try { return { success: true, ...(await deleteRunOrphanFolders(paths)) }; }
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
