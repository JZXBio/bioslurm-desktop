'use strict';

const fs = require('fs');
const path = require('path');
const { appendLine, readJson, writeJsonAtomic } = require('./fsx');
const { runCommand, writeTaskScript } = require('./exec');
const { saveState } = require('./state');

function readControl(file) {
    return readJson(file, { action: '', revision: 0 });
}

function taskPaths(runRoot, sample, task) {
    const dir = path.join(runRoot, 'samples', sample.dirName, 'tasks', task.dirName);
    return {
        dir,
        cmd: path.join(dir, 'cmd.sh'),
        stdout: path.join(dir, 'stdout.log'),
        stderr: path.join(dir, 'stderr.log'),
        status: path.join(dir, 'status.json'),
    };
}

async function runSample(ctx, sample) {
    const sampleState = ctx.state.samples[sample.sampleKey];
    sampleState.status = 'running';
    sampleState.startedAt = Date.now();
    const sampleDir = path.join(ctx.runRoot, 'samples', sample.dirName);
    fs.mkdirSync(sampleDir, { recursive: true });
    writeJsonAtomic(path.join(sampleDir, 'sample.json'), {
        sampleKey: sample.sampleKey,
        sampleIndex: sample.sampleIndex,
        inputs: sample.inputs || {},
        startedAt: sampleState.startedAt,
    });
    saveState(ctx.stateFile, ctx.state);
    for (const task of sample.tasks) {
        if (ctx.cancelled) {
            sampleState.status = 'canceled';
            sampleState.finishedAt = Date.now();
            saveState(ctx.stateFile, ctx.state);
            return;
        }
        const taskState = sampleState.tasks[task.taskKey];
        if (taskState.status === 'completed') continue;
        const paths = taskPaths(ctx.runRoot, sample, task);
        writeTaskScript(paths.dir, task.command);
        taskState.status = 'running';
        taskState.startedAt = Date.now();
        taskState.exitCode = null;
        taskState.error = null;
        writeJsonAtomic(paths.status, taskState);
        saveState(ctx.stateFile, ctx.state);
        appendLine(path.join(ctx.runRoot, 'controller.log'), `task start ${sample.sampleKey}/${task.taskKey}`);
        const result = await runCommand({
            command: task.command,
            cwd: paths.dir,
            stdoutPath: paths.stdout,
            stderrPath: paths.stderr,
            env: {
                BIOSLURM_RUN_ID: ctx.plan.runId,
                BIOSLURM_SAMPLE: sample.dirName,
                BIOSLURM_TASK: task.taskKey,
            },
            onChild: (child) => ctx.children.set(task.taskKey, child),
        });
        ctx.children.delete(task.taskKey);
        taskState.exitCode = result.exitCode;
        taskState.finishedAt = Date.now();
        taskState.error = result.error;
        taskState.status = result.exitCode === 0 ? 'completed' : 'failed';
        writeJsonAtomic(paths.status, taskState);
        saveState(ctx.stateFile, ctx.state);
        appendLine(path.join(ctx.runRoot, 'controller.log'), `task ${taskState.status} ${sample.sampleKey}/${task.taskKey} exit=${result.exitCode}`);
        if (taskState.status !== 'completed') {
            sampleState.status = 'failed';
            sampleState.finishedAt = Date.now();
            sampleState.error = result.error || `任务失败: ${task.logicalPath || task.taskKey}`;
            saveState(ctx.stateFile, ctx.state);
            return;
        }
    }
    sampleState.status = 'completed';
    sampleState.finishedAt = Date.now();
    saveState(ctx.stateFile, ctx.state);
}

async function runScheduler(ctx) {
    const maxParallel = Math.max(1, Number(ctx.plan.maxParallelSamples) || 1);
    const pending = () => Object.entries(ctx.state.samples)
        .filter(([, sample]) => sample.status === 'pending')
        .map(([key]) => key);
    const running = new Map();
    let paused = false;

    while (true) {
        const control = readControl(ctx.controlFile);
        if (control.action === 'cancel') {
            ctx.cancelled = true;
            for (const child of ctx.children.values()) {
                try { child.kill('SIGTERM'); } catch { /* ignore */ }
            }
            ctx.state.status = 'canceled';
            ctx.state.finishedAt = Date.now();
            saveState(ctx.stateFile, ctx.state);
            return;
        }
        if (control.action === 'pause') paused = true;
        if (control.action === 'resume') paused = false;

        if (paused && running.size === 0) {
            ctx.state.status = 'paused';
            saveState(ctx.stateFile, ctx.state);
            await new Promise((resolve) => setTimeout(resolve, 1000));
            continue;
        }
        if (!paused) {
            ctx.state.status = 'running';
            while (running.size < maxParallel) {
                const key = pending()[0];
                if (!key) break;
                const sample = ctx.plan.samples.find((item) => item.sampleKey === key);
                if (!sample) break;
                ctx.state.samples[key].status = 'starting';
                saveState(ctx.stateFile, ctx.state);
                const promise = runSample(ctx, sample)
                    .catch((error) => {
                        const state = ctx.state.samples[key];
                        state.status = 'failed';
                        state.finishedAt = Date.now();
                        state.error = error.message;
                        saveState(ctx.stateFile, ctx.state);
                    })
                    .finally(() => running.delete(key));
                running.set(key, promise);
            }
        }

        if (running.size === 0) {
            const remaining = Object.values(ctx.state.samples).some((sample) => ['pending', 'starting', 'running'].includes(sample.status));
            if (!remaining) {
                const failed = Object.values(ctx.state.samples).some((sample) => sample.status === 'failed');
                ctx.state.status = failed ? 'failed' : 'completed';
                ctx.state.finishedAt = Date.now();
                saveState(ctx.stateFile, ctx.state);
                return;
            }
        }
        if (running.size > 0) {
            await Promise.race(running.values());
        } else {
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    }
}

module.exports = { runScheduler };
