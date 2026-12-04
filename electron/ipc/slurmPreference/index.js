// electron/ipc/slurmPreference/index.js
import { ipcMain } from 'electron';
import {
    getSlurmPreference,
    saveSlurmPreference,
    listSlurmResources,
    addSlurmResource,
    removeSlurmResource,
    reorderSlurmResources,
} from '../../services/database/index.js';
import { runRemote, shQuote } from '../../modules/run/RunSsh.js';

function normalizeType(value) {
    return String(value || '').toLowerCase() === 'gpu' ? 'gpu' : 'cpu';
}

async function validateSlurmResource(payload = {}) {
    const resourceType = normalizeType(payload.resourceType);
    const partition = String(payload.partition || '').trim().replace(/\*$/, '');
    const requestedNodes = String(payload.nodes || '').trim();
    if (!partition) throw new Error('分区不能为空');
    if (!requestedNodes) throw new Error('节点不能为空');

    const nodeResult = await runRemote(
        `sinfo -h -p ${shQuote(partition)} -N -o '%N|%G'`
    );
    const nodeLines = String(nodeResult?.stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (nodeLines.length === 0) throw new Error(`分区 ${partition} 不存在或没有节点`);

    const gresByNode = new Map();
    for (const line of nodeLines) {
        const [name, gres] = line.split('|');
        if (!name) continue;
        gresByNode.set(name.replace(/\*$/, ''), gres || '');
    }

    const expandedResult = await runRemote(`scontrol show hostnames ${shQuote(requestedNodes)}`);
    const expandedNodes = String(expandedResult?.stdout || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);
    if (expandedNodes.length === 0) throw new Error('无法解析节点名');
    if (expandedNodes.length > 2000) throw new Error('节点数量过多');

    const missing = expandedNodes.filter((name) => !gresByNode.has(name));
    if (missing.length > 0) {
        throw new Error(`以下节点不属于分区 ${partition}: ${missing.slice(0, 10).join(', ')}`);
    }

    let gpusPerNode = 0;
    if (resourceType === 'gpu') {
        const noGpu = expandedNodes.filter((name) => !/gpu/i.test(gresByNode.get(name) || ''));
        if (noGpu.length > 0) {
            throw new Error(`以下节点不是 GPU 节点: ${noGpu.slice(0, 10).join(', ')}`);
        }
        for (const name of expandedNodes) {
            const match = String(gresByNode.get(name) || '').match(/gpu(?::[^:,]+)?:(\d+)/i);
            if (match) gpusPerNode = Math.max(gpusPerNode, Number(match[1]) || 0);
        }
    }

    return {
        resourceType,
        partition,
        nodes: expandedNodes.join(','),
        gpusPerNode,
    };
}

export function registerSlurmPreferenceIpc() {
    ipcMain.handle('slurm-preference:get', async (_event, serverUserUuid) => {
        try {
            return { success: true, preference: await getSlurmPreference(serverUserUuid || '') };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
    ipcMain.handle('slurm-preference:save', async (_event, payload) => {
        try {
            const preference = await saveSlurmPreference(payload?.serverUserUuid || '', {
                preferredNodes: payload?.preferredNodes || '',
                gpuNodes: payload?.gpuNodes || '',
                useGpuNodes: !!payload?.useGpuNodes,
            });
            return { success: true, preference };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('slurm-resource:list', async (_event, serverUserUuid) => {
        try {
            return { success: true, resources: await listSlurmResources(serverUserUuid || '') };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
    ipcMain.handle('slurm-resource:validate', async (_event, payload) => {
        try {
            return { success: true, resource: await validateSlurmResource(payload || {}) };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
    ipcMain.handle('slurm-resource:add', async (_event, serverUserUuid, payload) => {
        try {
            const validated = await validateSlurmResource(payload || {});
            const resource = await addSlurmResource(serverUserUuid || '', validated);
            return { success: true, resource };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
    ipcMain.handle('slurm-resource:remove', async (_event, serverUserUuid, id) => {
        try {
            return { success: true, ...(await removeSlurmResource(serverUserUuid || '', id)) };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
    ipcMain.handle('slurm-resource:reorder', async (_event, serverUserUuid, resourceType, orderedIds) => {
        try {
            return { success: true, ...(await reorderSlurmResources(serverUserUuid || '', resourceType, orderedIds)) };
        } catch (error) {
            return { success: false, error: error.message };
        }
    });
}
