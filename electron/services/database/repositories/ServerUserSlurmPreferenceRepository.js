// electron/services/database/repositories/ServerUserSlurmPreferenceRepository.js
import { getDb } from '../connection.js';

function genId() {
    return `slurm_pref_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export function getSlurmPreference(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return resolve(null);
        db.get(
            'SELECT * FROM server_user_slurm_preference WHERE server_user_uuid = ?',
            [serverUserUuid],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

export function saveSlurmPreference(serverUserUuid, data = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        const now = new Date().toISOString();
        const preferredNodes = String(data.preferredNodes || '').trim();
        const gpuNodes = String(data.gpuNodes || '').trim();
        const useGpuNodes = data.useGpuNodes ? 1 : 0;
        db.run(
            `INSERT INTO server_user_slurm_preference
                (id, server_user_uuid, preferred_nodes, gpu_nodes, use_gpu_nodes, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(server_user_uuid) DO UPDATE SET
                preferred_nodes = excluded.preferred_nodes,
                gpu_nodes = excluded.gpu_nodes,
                use_gpu_nodes = excluded.use_gpu_nodes,
                updated_at = excluded.updated_at`,
            [genId(), serverUserUuid, preferredNodes, gpuNodes, useGpuNodes, now, now],
            (err) => {
                if (err) return reject(new Error(err.message));
                getSlurmPreference(serverUserUuid).then(resolve).catch(reject);
            }
        );
    });
}
