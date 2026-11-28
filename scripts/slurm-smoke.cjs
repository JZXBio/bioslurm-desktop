// Repeatable Slurm smoke test.
// Run with: electron scripts/slurm-smoke.cjs
// Requires BIOSLURM_TEST_HOST (or the latest saved SSH connection if omitted).
const { app } = require('electron');
const path = require('path');
const sqlite3 = require('sqlite3');

async function main() {
    await app.whenReady();
    app.setPath('userData', path.join(process.env.APPDATA, 'BioSlurm'));
    const { initDatabase } = await import('../electron/services/database/index.js');
    await initDatabase();
    const dbFile = path.join(app.getPath('userData'), 'bioslurm.db');
    const db = new sqlite3.Database(dbFile, sqlite3.OPEN_READONLY);
    const host = String(process.env.BIOSLURM_TEST_HOST || '');
    const row = await new Promise((resolve, reject) => db.get(
        host
            ? "SELECT * FROM server_connect WHERE host=? ORDER BY updatedAt DESC LIMIT 1"
            : "SELECT * FROM server_connect ORDER BY updatedAt DESC LIMIT 1",
        host ? [host] : [],
        (error, data) => (error ? reject(error) : resolve(data))
    ));
    db.close();
    if (!row) throw new Error('没有可用的 SSH 连接');

    const { connectSsh, disconnectSsh } = await import('../electron/services/ssh/SSHConnectionPool.js');
    await connectSsh(row);
    const { deployController, resolveRemoteNode } = await import('../electron/modules/run/RunLauncher.js');
    const { submitSampleJob } = await import('../electron/modules/run/RunSlurm.js');
    const { ensureRemoteDir, readRemoteJson, runRemote, shQuote } = await import('../electron/modules/run/RunSsh.js');
    const root = await ensureRemoteDir(`/home/${row.username}/bioslurm-smoke-${Date.now()}`);
    const controllerDir = await deployController();
    const nodeBin = await resolveRemoteNode();
    const sample = {
        sampleIndex: 0,
        sampleKey: 'sample_1',
        dirName: '0001',
        inputs: {},
        tasks: [{ id: 'task_smoke', taskKey: '0:smoke:0', seq: 0, nodeId: 'smoke', logicalPath: 'smoke', dirName: '0001__smoke', command: 'echo SLURM_SMOKE_OK > out.txt', links: [], placeholders: {}, dependsOn: [], cpu: 1 }],
    };
    const plan = { version: 1, runId: 'slurm-smoke', mode: 'slurm', maxParallelSamples: 1, samples: [sample] };
    const submitted = await submitSampleJob({
        session: { id: 'slurm-smoke', name: 'slurm-smoke' },
        sample,
        sampleId: 'sample_smoke',
        plan,
        config: { slurm: { partition: process.env.BIOSLURM_TEST_PARTITION || 'test', cpusPerSample: 1, time: '00:10:00' } },
        runRoot: root,
        controllerDir,
        nodeBin,
    });
    let state = null;
    for (let i = 0; i < 120; i += 1) {
        state = await readRemoteJson(submitted.state_file, null).catch(() => null);
        if (state?.status === 'completed' || state?.status === 'failed') break;
        await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const output = (await runRemote(`cat ${shQuote(`${root}/samples/0001/tasks/0001__smoke/out.txt`)} 2>/dev/null || true`)).stdout.trim();
    console.log(JSON.stringify({ job: submitted.slurm_job_id, status: state?.status, output }));
    await runRemote(`rm -rf ${shQuote(root)}`).catch(() => {});
    disconnectSsh();
    const ok = state?.status === 'completed' && output === 'SLURM_SMOKE_OK';
    setTimeout(() => process.exit(ok ? 0 : 1), 100);
}
main().catch((error) => { console.error(error); process.exit(1); });
