'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { readJson, writeJsonAtomic, appendLine } = require('./fsx');
const { runMetaFile, runMetaDir } = require('./layout');

const execFileAsync = promisify(execFile);
const VERSION = '1.72.0';
const TERMINAL_STATE = /COMPLETED|FAILED|CANCELLED|TIMEOUT|NODE_FAIL|BOOT_FAIL|OUT_OF_MEMORY|PREEMPTED/i;

function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeKey(value) {
    return String(value || 'sample').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80) || 'sample';
}

function requestId(prefix) {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

async function command(cmd, args, options = {}) {
    try {
        const result = await execFileAsync(cmd, args, { timeout: 30000, ...options });
        return { ok: true, stdout: result.stdout || '', stderr: result.stderr || '' };
    } catch (error) {
        return {
            ok: false,
            stdout: String(error.stdout || ''),
            stderr: String(error.stderr || ''),
            error: error.message,
        };
    }
}

class SlurmManager {
    constructor(runRoot, config = {}, plan = {}) {
        this.runRoot = path.resolve(runRoot);
        this.config = config || {};
        this.plan = plan || {};
        this.slurm = this.config.slurm || {};
        this.baseDir = path.join(runMetaDir(this.runRoot), 'slurm');
        this.jobsFile = path.join(this.baseDir, 'jobs.json');
        this.jobs = readJson(this.jobsFile, {}) || {};
        this.gpuJobsFile = path.join(this.baseDir, 'gpu-jobs.json');
        this.gpuJobs = readJson(this.gpuJobsFile, {}) || {};
        this.workerPath = path.join(__dirname, '..', 'sample-worker.cjs');
        this.ensurePromises = new Map();
        this.stopping = false;
    }

    saveJobs() {
        fs.mkdirSync(this.baseDir, { recursive: true });
        writeJsonAtomic(this.jobsFile, this.jobs);
    }

    saveGpuJobs() {
        fs.mkdirSync(this.baseDir, { recursive: true });
        writeJsonAtomic(this.gpuJobsFile, this.gpuJobs);
    }

    jobDir(sample) {
        return path.join(this.baseDir, safeKey(sample.dirName || sample.sampleKey));
    }

    async recover() {
        // Orchestrator 重启后不能假设旧 Worker 还和当前调度一致：
        // 取消旧 allocation，由调度器按 state 中的 pending 任务重新提交。
        await Promise.all([
            ...Object.values(this.jobs || {}).map((job) => this.scancel(job?.jobId)),
            ...Object.values(this.gpuJobs || {}).map((job) => this.scancel(job?.jobId)),
        ]);
        this.jobs = {};
        this.gpuJobs = {};
        this.saveJobs();
        this.saveGpuJobs();
    }

    sampleCpus() {
        return Math.max(1, Number(this.slurm.cpusPerSample) || 1);
    }

    async queryJobState(jobId) {
        if (!jobId) return '';
        const squeue = await command('squeue', ['-h', '-j', String(jobId), '-o', '%T']);
        if (squeue.ok) {
            const text = squeue.stdout.trim().split(/\r?\n/).filter(Boolean)[0] || '';
            if (text) return text;
        }
        const sacct = await command('sacct', ['-n', '-X', '-P', '-j', String(jobId), '--format=State']);
        if (sacct.ok) {
            return sacct.stdout.trim().split(/\r?\n/).filter(Boolean)[0] || '';
        }
        return '';
    }

    async scancel(jobId) {
        if (!jobId) return;
        await command('scancel', [String(jobId)]).catch(() => {});
    }

    jobScript(sample, dir, token) {
        const node = process.execPath;
        const output = path.join(dir, 'slurm-%j.out');
        const normalizeNodes = (value) => String(value || '')
            .split(/[\s,]+/)
            .map((item) => item.trim())
            .filter(Boolean)
            .join(',');
        const preferredNodes = normalizeNodes(this.slurm.preferredNodes);
        const preferredPartition = this.slurm.preferredPartition || this.slurm.partition || '';
        const lines = [
            '#!/usr/bin/env bash',
            `#SBATCH --job-name=bioslurm-${safeKey(this.plan.runId || 'run')}-${safeKey(sample.sampleKey)}`,
            `#SBATCH --output=${output}`,
            `#SBATCH --error=${output}`,
            `#SBATCH --cpus-per-task=${this.sampleCpus()}`,
            preferredPartition ? `#SBATCH --partition=${preferredPartition}` : '',
            preferredNodes ? `#SBATCH --nodelist=${preferredNodes}` : '',
            this.slurm.memory ? `#SBATCH --mem=${this.slurm.memory}` : '',
            this.slurm.time ? `#SBATCH --time=${this.slurm.time}` : '',
            '',
            'set -euo pipefail',
            `NODE_BIN=${JSON.stringify(node)}`,
            'if [ ! -x "$NODE_BIN" ]; then NODE_BIN="$(command -v node || command -v nodejs || true)"; fi',
            'if [ -z "$NODE_BIN" ]; then echo "BioSlurm: node not found on compute node" >&2; exit 127; fi',
            `"$NODE_BIN" ${JSON.stringify(this.workerPath)} --run-root ${JSON.stringify(this.runRoot)} --sample ${JSON.stringify(sample.sampleKey)} --job-dir ${JSON.stringify(dir)} --token ${JSON.stringify(token)}`,
            '',
        ];
        return lines.filter((line) => line !== '').join('\n');
    }

    async ensureSample(sample) {
        if (this.stopping) throw new Error('Orchestrator 正在停止');
        const key = String(sample.sampleKey);
        const existing = this.jobs[key];
        if (existing?.ready) {
            const state = await this.queryJobState(existing.jobId);
            if (state && TERMINAL_STATE.test(state)) {
                delete this.jobs[key];
                this.saveJobs();
            } else {
                return existing;
            }
        }
        if (this.ensurePromises.has(key)) return this.ensurePromises.get(key);
        const promise = this._ensureSample(sample);
        this.ensurePromises.set(key, promise);
        promise.finally(() => {
            if (this.ensurePromises.get(key) === promise) this.ensurePromises.delete(key);
        }).catch(() => {});
        return promise;
    }

    async _ensureSample(sample) {
        const key = String(sample.sampleKey);
        const dir = this.jobDir(sample);
        fs.mkdirSync(path.join(dir, 'commands'), { recursive: true });
        fs.mkdirSync(path.join(dir, 'results'), { recursive: true });
        try { fs.unlinkSync(path.join(dir, 'worker.ready.json')); } catch { /* ignore */ }
        try { fs.unlinkSync(path.join(dir, 'worker.heartbeat.json')); } catch { /* ignore */ }
        const token = requestId('job');
        const job = { key, sampleKey: key, token, jobId: null, dir, ready: false, submittedAt: Date.now() };
        this.jobs[key] = job;
        this.saveJobs();
        const scriptPath = path.join(dir, 'job.sh');
        fs.writeFileSync(scriptPath, this.jobScript(sample, dir, token), { mode: 0o755 });
        const extraArgs = String(this.slurm.extra || '').trim().split(/\s+/).filter(Boolean);
        const submitted = await command('sbatch', ['--parsable', ...extraArgs, scriptPath], { cwd: this.runRoot });
        if (!submitted.ok) {
            delete this.jobs[key];
            this.saveJobs();
            throw new Error(`sbatch 提交失败: ${submitted.error || submitted.stderr}`);
        }
        const jobId = String(submitted.stdout || '').trim().split(/[;\s]/)[0];
        if (!jobId) {
            delete this.jobs[key];
            this.saveJobs();
            throw new Error('sbatch 未返回作业号');
        }
        job.jobId = jobId;
        this.saveJobs();
        appendLine(runMetaFile(this.runRoot, 'controller.log'), `slurm submit ${key} job=${jobId}`);
        try {
            await this.waitWorker(job, sample);
            job.ready = true;
            this.saveJobs();
            return job;
        } catch (error) {
            await this.scancel(jobId).catch(() => {});
            delete this.jobs[key];
            this.saveJobs();
            throw error;
        }
    }

    async waitWorker(job, sample) {
        const deadline = Date.now() + 24 * 60 * 60 * 1000;
        while (Date.now() < deadline && !this.stopping) {
            const ready = readJson(path.join(job.dir, 'worker.ready.json'), null);
            const heartbeat = readJson(path.join(job.dir, 'worker.heartbeat.json'), null);
            if (ready?.token === job.token
                && ready?.pid
                && heartbeat?.token === job.token
                && heartbeat?.pid
                && Date.now() - Number(heartbeat.updatedAt || 0) < 15000) {
                return job;
            }
            const state = await this.queryJobState(job.jobId);
            if (state && /COMPLETED|FAILED|CANCELLED|TIMEOUT|NODE_FAIL|BOOT_FAIL|OUT_OF_MEMORY|PREEMPTED/i.test(state)) {
                const log = await this.tail(path.join(job.dir, `slurm-${job.jobId}.out`));
                throw new Error(`Slurm 作业 ${job.jobId} 在 Worker 就绪前结束: ${state}${log ? `\n${log.slice(-800)}` : ''}`);
            }
            await sleep(800);
        }
        throw new Error(`Slurm 作业 ${job.jobId} 启动超时`);
    }

    async tail(file) {
        try {
            const text = fs.readFileSync(file, 'utf8');
            return text.slice(-4000);
        } catch {
            return '';
        }
    }

    gpuKey(sampleKey, taskKey) {
        return `${sampleKey}::${taskKey}`;
    }

    gpuJobDir(sample, task) {
        return path.join(this.baseDir, 'gpu', safeKey(sample.dirName || sample.sampleKey), safeKey(task.dirName || task.taskKey));
    }

    gpuJobScript(sample, task, dir, paths) {
        const normalizeNodes = (value) => String(value || '')
            .split(/[\s,]+/)
            .map((item) => item.trim())
            .filter(Boolean)
            .join(',');
        const gpuNodes = normalizeNodes(this.slurm.gpuNodes);
        if (!gpuNodes) throw new Error('GPU 步骤需要先在服务器配置中设置 GPU 节点');
        const gpuPartition = task.slurmPartition || this.slurm.gpuPartition || this.slurm.partition || '';
        const gpuCount = Math.max(1, Number(task.gpu) || 1);
        const cpus = Math.min(Math.max(1, Number(task.cpu) || 1), this.sampleCpus());
        const memory = Number(task.memoryGb) > 0 ? `${Number(task.memoryGb)}G` : (this.slurm.memory || '');
        const time = task.slurmTime || this.slurm.time || '';
        const output = path.join(dir, 'slurm-%j.out');
        const lines = [
            '#!/usr/bin/env bash',
            `#SBATCH --job-name=bioslurm-${safeKey(this.plan.runId || 'run')}-${safeKey(sample.sampleKey)}-${safeKey(task.logicalPath || task.taskKey)}`,
            `#SBATCH --output=${output}`,
            `#SBATCH --error=${output}`,
            `#SBATCH --cpus-per-task=${cpus}`,
            gpuPartition ? `#SBATCH --partition=${gpuPartition}` : '',
            `#SBATCH --nodelist=${gpuNodes}`,
            `#SBATCH --gres=gpu:${gpuCount}`,
            memory ? `#SBATCH --mem=${memory}` : '',
            time ? `#SBATCH --time=${time}` : '',
            '',
            'set +e',
            `cd ${JSON.stringify(paths.dir)}`,
            `bash ${JSON.stringify(paths.cmd)} > ${JSON.stringify(paths.stdout)} 2> ${JSON.stringify(paths.stderr)}`,
            'code=$?',
            `printf "%s" "$code" > ${JSON.stringify(path.join(dir, 'exit_code'))}`,
            'exit "$code"',
            '',
        ];
        return lines.filter((line) => line !== '').join('\n');
    }

    async runGpuTask(ctx, sample, task, taskState, paths) {
        if (this.stopping || ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
            return { exitCode: -1, error: 'canceled', signal: 'SIGTERM', pid: null };
        }
        const key = this.gpuKey(sample.sampleKey, task.taskKey);
        const dir = this.gpuJobDir(sample, task);
        fs.mkdirSync(dir, { recursive: true });
        const exitFile = path.join(dir, 'exit_code');
        try { fs.unlinkSync(exitFile); } catch { /* ignore */ }
        const scriptPath = path.join(dir, 'job.sh');
        fs.writeFileSync(scriptPath, this.gpuJobScript(sample, task, dir, paths), { mode: 0o755 });
        const extraArgs = String(this.slurm.extra || '').trim().split(/\s+/).filter(Boolean);
        const submitted = await command('sbatch', ['--parsable', ...extraArgs, scriptPath], { cwd: this.runRoot });
        if (!submitted.ok) throw new Error(`GPU 步骤 sbatch 提交失败: ${submitted.error || submitted.stderr}`);
        const jobId = String(submitted.stdout || '').trim().split(/[;\s]/)[0];
        if (!jobId) throw new Error('GPU 步骤 sbatch 未返回作业号');
        const job = { key, sampleKey: sample.sampleKey, taskKey: task.taskKey, jobId, dir };
        this.gpuJobs[key] = job;
        this.saveGpuJobs();
        appendLine(runMetaFile(this.runRoot, 'controller.log'), `gpu submit ${sample.sampleKey}/${task.taskKey} job=${jobId}`);

        let lastStateCheck = 0;
        while (true) {
            if (this.stopping || ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
                await this.scancel(jobId);
                delete this.gpuJobs[key];
                this.saveGpuJobs();
                return { exitCode: -1, error: 'canceled', signal: 'SIGTERM', pid: null };
            }
            if (fs.existsSync(exitFile)) {
                const code = Number(String(fs.readFileSync(exitFile, 'utf8')).trim());
                delete this.gpuJobs[key];
                this.saveGpuJobs();
                return {
                    exitCode: Number.isFinite(code) ? code : -1,
                    error: Number.isFinite(code) && code === 0 ? null : `GPU 步骤退出码 ${code}`,
                    signal: null,
                    pid: null,
                };
            }
            if (Date.now() - lastStateCheck > 2000) {
                lastStateCheck = Date.now();
                const state = await this.queryJobState(jobId);
                if (state && /FAILED|CANCELLED|TIMEOUT|NODE_FAIL|BOOT_FAIL|OUT_OF_MEMORY|PREEMPTED/i.test(state)) {
                    delete this.gpuJobs[key];
                    this.saveGpuJobs();
                    return { exitCode: -1, error: `GPU 步骤 Slurm 作业 ${jobId} 失败: ${state}`, signal: null, pid: null };
                }
                if (state && /COMPLETED/i.test(state) && !fs.existsSync(exitFile)) {
                    delete this.gpuJobs[key];
                    this.saveGpuJobs();
                    return { exitCode: -1, error: `GPU 步骤 Slurm 作业 ${jobId} 已完成但没有退出码文件`, signal: null, pid: null };
                }
            }
            await sleep(500);
        }
    }

    async cancelGpuTask(sampleKey, taskKey) {
        const key = this.gpuKey(sampleKey, taskKey);
        const job = this.gpuJobs[key];
        if (!job) return;
        await this.scancel(job.jobId);
        delete this.gpuJobs[key];
        this.saveGpuJobs();
    }

    async runTask(ctx, sample, task, taskState, paths) {
        if (this.stopping || ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
            return { exitCode: -1, error: 'canceled', signal: 'SIGTERM', pid: null };
        }
        const job = await this.ensureSample(sample);
        const rid = requestId(`task_${safeKey(task.taskKey)}`);
        const commandPath = path.join(job.dir, 'commands', `${rid}.json`);
        const resultPath = path.join(job.dir, 'results', `${rid}.json`);
        const payload = {
            action: 'run-task',
            requestId: rid,
            taskKey: task.taskKey,
            attempt: Number(taskState.attempt || 1),
            command: task.command,
            cwd: paths.dir,
            stdoutPath: paths.stdout,
            stderrPath: paths.stderr,
            env: {
                BIOSLURM_RUN_ID: this.plan.runId || '',
                BIOSLURM_SAMPLE: sample.dirName,
                BIOSLURM_TASK: task.taskKey,
            },
        };
        writeJsonAtomic(commandPath, payload);
        appendLine(runMetaFile(this.runRoot, 'controller.log'), `slurm task dispatch ${sample.sampleKey}/${task.taskKey} job=${job.jobId}`);
        let lastStateCheck = 0;
        while (true) {
            if (this.stopping || ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
                await this.cancelTask(job, task.taskKey);
                return { exitCode: -1, error: 'canceled', signal: 'SIGTERM', pid: null };
            }
            if (Date.now() - lastStateCheck > 5000) {
                lastStateCheck = Date.now();
                const state = await this.queryJobState(job.jobId);
                if (state && TERMINAL_STATE.test(state)) {
                    delete this.jobs[sample.sampleKey];
                    this.saveJobs();
                    return {
                        exitCode: -1,
                        error: `Slurm Worker 作业 ${job.jobId} 已结束: ${state}`,
                        signal: null,
                        pid: null,
                    };
                }
            }
            const result = readJson(resultPath, null);
            if (result) {
                try { fs.unlinkSync(resultPath); } catch { /* ignore */ }
                return {
                    exitCode: Number.isFinite(Number(result.exitCode)) ? Number(result.exitCode) : -1,
                    error: result.error || null,
                    signal: result.signal || null,
                    pid: result.pid || null,
                };
            }
            const heartbeat = readJson(path.join(job.dir, 'worker.heartbeat.json'), null);
            if (!heartbeat || heartbeat.token !== job.token || Date.now() - Number(heartbeat.updatedAt || 0) > 30000) {
                const state = await this.queryJobState(job.jobId);
                delete this.jobs[sample.sampleKey];
                this.saveJobs();
                return {
                    exitCode: -1,
                    error: `Slurm Worker 无响应 (${state || 'unknown'})`,
                    signal: null,
                    pid: null,
                };
            }
            await sleep(500);
        }
    }

    async cancelTask(job, taskKey) {
        if (!job) return;
        writeJsonAtomic(path.join(job.dir, 'commands', `${requestId('cancel')}.json`), {
            action: 'cancel-task',
            taskKey,
        });
    }

    async cancelSample(sampleKey) {
        const job = this.jobs[sampleKey];
        if (job) {
            await this.scancel(job.jobId);
            delete this.jobs[sampleKey];
            this.saveJobs();
        }
        const gpuKeys = Object.keys(this.gpuJobs).filter((key) => key.startsWith(`${sampleKey}::`));
        await Promise.all(gpuKeys.map(async (key) => {
            await this.scancel(this.gpuJobs[key]?.jobId);
            delete this.gpuJobs[key];
        }));
        if (gpuKeys.length > 0) this.saveGpuJobs();
    }

    async stopSample(sampleKey) {
        const job = this.jobs[sampleKey];
        if (!job) return;
        try {
            writeJsonAtomic(path.join(job.dir, 'commands', `${requestId('stop')}.json`), { action: 'stop' });
        } catch {
            /* ignore */
        }
        await this.scancel(job.jobId);
        delete this.jobs[sampleKey];
        this.saveJobs();
    }

    async shutdown() {
        this.stopping = true;
        const sampleKeys = new Set([
            ...Object.keys(this.jobs),
            ...Object.keys(this.gpuJobs).map((key) => key.split('::')[0]),
        ]);
        await Promise.all([...sampleKeys].map((sampleKey) => this.cancelSample(sampleKey).catch(() => {})));
    }
}

module.exports = { SlurmManager, VERSION };
