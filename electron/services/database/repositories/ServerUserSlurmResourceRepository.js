// electron/services/database/repositories/ServerUserSlurmResourceRepository.js
import { getDb } from '../connection.js';

function genId() {
    return `slurm_res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function normalizeType(value) {
    return String(value || '').toLowerCase() === 'gpu' ? 'gpu' : 'cpu';
}

export function listSlurmResources(serverUserUuid) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return resolve([]);
        db.all(
            `SELECT * FROM server_user_slurm_resource
             WHERE server_user_uuid = ?
             ORDER BY resource_type ASC, sort_order ASC, created_at ASC`,
            [serverUserUuid],
            (err, rows) => (err ? reject(new Error(err.message)) : resolve(rows || []))
        );
    });
}

export function getFirstSlurmResource(serverUserUuid, resourceType) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return resolve(null);
        db.get(
            `SELECT * FROM server_user_slurm_resource
             WHERE server_user_uuid = ? AND resource_type = ?
             ORDER BY sort_order ASC, created_at ASC LIMIT 1`,
            [serverUserUuid, normalizeType(resourceType)],
            (err, row) => (err ? reject(new Error(err.message)) : resolve(row || null))
        );
    });
}

export function addSlurmResource(serverUserUuid, data = {}) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        if (!serverUserUuid) return reject(new Error('serverUserUuid 不能为空'));
        const resourceType = normalizeType(data.resourceType);
        const partition = String(data.partition || '').trim();
        const nodes = String(data.nodes || '').trim();
        if (!partition) return reject(new Error('分区不能为空'));
        if (!nodes) return reject(new Error('节点不能为空'));
        db.get(
            `SELECT COALESCE(MAX(sort_order), -1) AS maxOrder FROM server_user_slurm_resource
             WHERE server_user_uuid = ? AND resource_type = ?`,
            [serverUserUuid, resourceType],
            (err, row) => {
                if (err) return reject(new Error(err.message));
                const now = new Date().toISOString();
                const id = genId();
                const sortOrder = (row?.maxOrder ?? -1) + 1;
                db.run(
                    `INSERT INTO server_user_slurm_resource
                        (id, server_user_uuid, resource_type, partition, nodes, gpus_per_node, sort_order, created_at, updated_at)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        id,
                        serverUserUuid,
                        resourceType,
                        partition,
                        nodes,
                        Math.max(0, Number(data.gpusPerNode) || 0),
                        sortOrder,
                        now,
                        now,
                    ],
                    (insertErr) => {
                        if (insertErr) return reject(new Error(insertErr.message));
                        db.get('SELECT * FROM server_user_slurm_resource WHERE id = ?', [id], (getErr, record) => {
                            if (getErr) return reject(new Error(getErr.message));
                            resolve(record);
                        });
                    }
                );
            }
        );
    });
}

export function removeSlurmResource(serverUserUuid, id) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        db.run(
            'DELETE FROM server_user_slurm_resource WHERE server_user_uuid = ? AND id = ?',
            [serverUserUuid, id],
            function (err) {
                if (err) return reject(new Error(err.message));
                resolve({ success: true, changes: this.changes });
            }
        );
    });
}

export function reorderSlurmResources(serverUserUuid, resourceType, orderedIds = []) {
    return new Promise((resolve, reject) => {
        const db = getDb();
        if (!db) return reject(new Error('数据库未初始化'));
        const type = normalizeType(resourceType);
        const ids = (Array.isArray(orderedIds) ? orderedIds : []).filter(Boolean);
        if (ids.length === 0) return resolve({ success: true });
        db.serialize(() => {
            db.run('BEGIN IMMEDIATE');
            let failed = null;
            ids.forEach((id, index) => {
                if (failed) return;
                db.run(
                    `UPDATE server_user_slurm_resource
                     SET sort_order = ?, updated_at = ?
                     WHERE server_user_uuid = ? AND resource_type = ? AND id = ?`,
                    [index, new Date().toISOString(), serverUserUuid, type, id],
                    (err) => { if (err && !failed) failed = err; }
                );
            });
            db.run(failed ? 'ROLLBACK' : 'COMMIT', (err) => {
                if (failed) return reject(new Error(failed.message));
                if (err) return reject(new Error(err.message));
                resolve({ success: true });
            });
        });
    });
}
