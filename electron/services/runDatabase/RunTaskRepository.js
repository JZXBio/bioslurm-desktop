// electron/services/runDatabase/RunTaskRepository.js
import { execute, queryAll, queryOne } from './connection.js';

export async function createRunTasks(tasks = []) {
    for (const task of tasks) {
        await execute(
            `INSERT INTO run_task
                (id, run_id, sample_id, task_key, seq, node_id, logical_path, workdir, status,
                 attempt, exit_code, command_hash, stdout_path, stderr_path, started_at, finished_at, error)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
                task.id,
                task.run_id,
                task.sample_id,
                task.task_key,
                task.seq || 0,
                task.node_id || '',
                task.logical_path || '',
                task.workdir || '',
                task.status || 'pending',
                task.attempt || 0,
                task.exit_code ?? null,
                task.command_hash || '',
                task.stdout_path || '',
                task.stderr_path || '',
                task.started_at || null,
                task.finished_at || null,
                task.error || null,
            ]
        );
    }
}

export async function createRunTaskDeps(deps = []) {
    for (const dep of deps) {
        await execute(
            'INSERT OR IGNORE INTO run_task_dep(task_id, depends_on_task_id) VALUES (?, ?)',
            [dep.task_id, dep.depends_on_task_id]
        );
    }
}

export async function updateRunTask(id, patch = {}) {
    const entries = Object.entries(patch);
    if (entries.length === 0) return getRunTask(id);
    await execute(
        `UPDATE run_task SET ${entries.map(([key]) => `${key} = ?`).join(', ')} WHERE id = ?`,
        [...entries.map(([, value]) => value ?? null), id]
    );
    return getRunTask(id);
}

export async function deleteRunTaskDepsByRunId(runId) {
    await execute(
        'DELETE FROM run_task_dep WHERE task_id IN (SELECT id FROM run_task WHERE run_id = ?) OR depends_on_task_id IN (SELECT id FROM run_task WHERE run_id = ?)',
        [runId, runId]
    );
}

export async function deleteRunTasksByIds(ids = []) {
    const list = [...new Set(ids.filter(Boolean))];
    if (list.length === 0) return;
    await execute(
        `DELETE FROM run_task WHERE id IN (${list.map(() => '?').join(', ')})`,
        list
    );
}

export async function getRunTask(id) {
    return queryOne('SELECT * FROM run_task WHERE id = ?', [id]);
}

export async function getRunTaskByKey(runId, taskKey) {
    return queryOne('SELECT * FROM run_task WHERE run_id = ? AND task_key = ?', [runId, taskKey]);
}

export async function listRunTasks(runId, sampleId = '') {
    return sampleId
        ? queryAll('SELECT * FROM run_task WHERE run_id = ? AND sample_id = ? ORDER BY seq ASC', [runId, sampleId])
        : queryAll('SELECT * FROM run_task WHERE run_id = ? ORDER BY sample_id ASC, seq ASC', [runId]);
}

export async function countRunTasks(runId) {
    const rows = await queryAll(
        `SELECT status, COUNT(*) AS count FROM run_task WHERE run_id = ? GROUP BY status`,
        [runId]
    );
    return Object.fromEntries(rows.map((row) => [row.status, row.count]));
}
