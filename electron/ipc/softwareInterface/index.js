// electron/ipc/softwareInterface/index.js
import { ipcMain } from 'electron';
import {
    listSoftwareInterfaces,
    getSoftwareInterface,
    saveSoftwareInterface,
    deleteSoftwareInterface,
    updateSoftwareInterfaceHelpCommands,
    getSoftwareInterfaceHelpContent,
    saveSoftwareInterfaceHelpContent,
} from '../../services/database/repositories/SoftwareInterfaceRepository.js';
import { checkSoftwareInterface, probeSoftwareAddress, probeToolAddress, probeEnvironmentCommand, probeSoftwareVersion, probeSoftwareHelp, probeSoftwareBundle, detectDefaultEngines, detectHelpParameters } from '../../services/softwareInterface/checker.js';
import {
    listSoftwareEnvPaths,
    addSoftwareEnvPath,
    removeSoftwareEnvPath,
} from '../../services/database/repositories/SoftwareEnvPathRepository.js';
import {
    getSoftwareEngineProbe,
    saveSoftwareEngineProbe,
    clearSoftwareEngineProbes,
} from '../../services/database/repositories/SoftwareEngineProbeRepository.js';
import {
    getSoftwareSourceCache,
    saveSoftwareSourceCache,
    clearSoftwareSourceCache,
} from '../../services/database/repositories/SoftwareSourceCacheRepository.js';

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
    ipcMain.handle('software-interface:detect-default-engines', async (_e, payload = {}) => {
        try { return await detectDefaultEngines(payload); }
        catch (e) { return { success: false, engines: [], error: e.message }; }
    });
    ipcMain.handle('software-interface:probe-env-command', async (_e, payload) => {
        try { return { success: true, ...(await probeEnvironmentCommand(payload)) }; }
        catch (e) { return { success: false, found: false, message: e.message }; }
    });
    ipcMain.handle('software-interface:probe-version', async (_e, payload) => {
        try { return { success: true, ...(await probeSoftwareVersion(payload)) }; }
        catch (e) { return { success: false, found: false, version: '', message: e.message }; }
    });
    ipcMain.handle('software-interface:probe-bundle', async (_e, payload) => {
        try { return await probeSoftwareBundle(payload); }
        catch (e) { return { success: false, found: false, version: '', help_commands: [], help_contents: {}, message: e.message }; }
    });
    ipcMain.handle('software-interface:probe-help', async (_e, payload) => {
        try { return { success: true, ...(await probeSoftwareHelp(payload)) }; }
        catch (e) { return { success: false, found: false, output: '', message: e.message }; }
    });
    ipcMain.handle('software-interface:detect-help', async (_e, payload) => {
        try { return { success: true, ...(await detectHelpParameters(payload)) }; }
        catch (e) { return { success: false, found: false, commands: [], message: e.message }; }
    });

    ipcMain.handle('software-manual:list', async (_e, userUuid, search) => {
        try {
            const interfaces = await listSoftwareInterfaces(search || '', userUuid || '');
            const records = [];
            for (const item of interfaces) {
                for (const command of item.help_commands || []) {
                    const entry = item.help_contents?.[command] || {};
                    records.push({
                        id: `${item.id}::${command}`,
                        user_uuid: item.user_uuid,
                        software_interface_id: item.id,
                        name: item.name,
                        version: item.version,
                        help_command: command,
                        help_content: entry.content || '',
                        format: entry.format || 'text',
                        note: item.note || '',
                        created_at: item.created_at,
                        updated_at: entry.updated_at || item.updated_at,
                    });
                }
            }
            return { success: true, records };
        } catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:get', async (_e, id) => {
        try {
            const [interfaceId, command = ''] = String(id || '').split('::');
            const record = await getSoftwareInterfaceHelpContent(interfaceId, command);
            return { success: true, record };
        } catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:save', async () => ({ success: false, error: '已合并到软件接口，请编辑软件接口' }));
    ipcMain.handle('software-manual:delete', async () => ({ success: false, error: '已合并到软件接口，请编辑软件接口' }));
    ipcMain.handle('software-manual:sync', async (_e, data = {}) => {
        try {
            const interfaceId = data.software_interface_id || data.softwareInterfaceId;
            const commands = data.help_commands || data.commands || [];
            const record = await updateSoftwareInterfaceHelpCommands(interfaceId, commands);
            return { success: true, record };
        } catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:get-help', async (_e, payload = {}) => {
        try {
            const interfaceId = payload.software_interface_id || payload.softwareInterfaceId || payload.id;
            const record = await getSoftwareInterfaceHelpContent(interfaceId, payload.help_command || payload.helpCommand || '');
            return { success: true, record };
        } catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-manual:save-help-content', async (_e, payload = {}) => {
        try {
            const interfaceId = payload.software_interface_id || payload.softwareInterfaceId || payload.id;
            const command = payload.help_command || payload.helpCommand || '';
            const record = await saveSoftwareInterfaceHelpContent(
                interfaceId,
                command,
                payload.help_content ?? payload.content ?? '',
                payload.format || 'text'
            );
            return { success: true, record };
        } catch (e) { return { success: false, error: e.message }; }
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

    ipcMain.handle('software-engine-probe:get', async (_e, payload = {}) => {
        try { return { success: true, record: await getSoftwareEngineProbe(payload) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-engine-probe:save', async (_e, payload = {}) => {
        try { return { success: true, record: await saveSoftwareEngineProbe(payload) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-engine-probe:clear', async (_e, payload = {}) => {
        try { return { success: true, ...(await clearSoftwareEngineProbes(payload)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });

    ipcMain.handle('software-source-cache:get', async (_e, payload = {}) => {
        try { return { success: true, record: await getSoftwareSourceCache(payload) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-source-cache:save', async (_e, payload = {}) => {
        try { return { success: true, record: await saveSoftwareSourceCache(payload) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
    ipcMain.handle('software-source-cache:clear', async (_e, payload = {}) => {
        try { return { success: true, ...(await clearSoftwareSourceCache(payload)) }; }
        catch (e) { return { success: false, error: e.message }; }
    });
}
