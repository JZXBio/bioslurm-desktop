// electron/ipc/softwareInterface/index.js
import { ipcMain } from 'electron';
import {
    listSoftwareInterfaces,
    getSoftwareInterface,
    saveSoftwareInterface,
    deleteSoftwareInterface,
} from '../../services/database/repositories/SoftwareInterfaceRepository.js';
import { checkSoftwareInterface, probeSoftwareAddress, probeToolAddress } from '../../services/softwareInterface/checker.js';
import {
    listSoftwareManuals,
    getSoftwareManual,
    saveSoftwareManual,
    deleteSoftwareManual,
} from '../../services/database/repositories/SoftwareManualRepository.js';
import {
    listSoftwareEnvPaths,
    addSoftwareEnvPath,
    removeSoftwareEnvPath,
} from '../../services/database/repositories/SoftwareEnvPathRepository.js';

export function registerSoftwareInterfaceIpc() {
    ipcMain.handle('software-interface:list', async (_e, search, userUuid) => {
        try { return { success: true, records: await listSoftwareInterfaces(search, userUuid || '') }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-interface:get', async (_e, id) => {
        try { return { success: true, record: await getSoftwareInterface(id) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-interface:save', async (_e, data) => {
        try { return { success: true, record: await saveSoftwareInterface(data) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-interface:delete', async (_e, id) => {
        try { return { success: true, ...(await deleteSoftwareInterface(id)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-interface:check', async (_e, id) => {
        try { return { success: true, record: await checkSoftwareInterface(id) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-interface:probe-address', async (_e, payload) => {
        try {
            const result = await probeSoftwareAddress(payload);
            return { success: true, ...result };
        } catch (e) { return { success: false, found: false, message: e.message }; }
    });
    ipcMain.handle('software-interface:probe-tool', async (_e, payload) => {
        try { return { success: true, ...(await probeToolAddress(payload)) }; }
        catch (e) { return { success: false, found: false, message: e.message }; }
    });

    ipcMain.handle('software-manual:list', async (_e, userUuid, search) => {
        try { return { success: true, records: await listSoftwareManuals(userUuid, search) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:get', async (_e, id) => {
        try { return { success: true, record: await getSoftwareManual(id) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:save', async (_e, data) => {
        try { return { success: true, record: await saveSoftwareManual(data) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:delete', async (_e, id) => {
        try { return { success: true, ...(await deleteSoftwareManual(id)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    ipcMain.handle('software-envpath:list', async (_e, userUuid, source) => {
        try { return { success: true, records: await listSoftwareEnvPaths(userUuid, source) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-envpath:add', async (_e, payload) => {
        try { return { success: true, ...(await addSoftwareEnvPath(payload)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-envpath:remove', async (_e, payload) => {
        try { return { success: true, ...(await removeSoftwareEnvPath(payload)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
}
