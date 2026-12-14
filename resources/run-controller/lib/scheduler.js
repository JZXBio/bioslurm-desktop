'use strict';

const fs = require('fs');
const crypto = require('crypto');
const os = require('os');
const path = require('path');
const { appendLine, readJson, writeJsonAtomic } = require('./fsx');
const { runCommand, writeTaskScript } = require('./exec');
const { runMetaFile, taskDataDir, taskMetaFile } = require('./layout');
const { saveState } = require('./state');

function readControl(file) {
    return readJson(file, { action: '', revision: 0 });
}

function wakeScheduler(ctx) {
    if (!ctx) return;
    ctx.wakeRequested = true;
    if (!ctx.schedulerWake) return;
    const resolve = ctx.schedulerWake;
    ctx.schedulerWake = null;
    resolve();
}

function killTaskGroup(child) {
    if (!child?.pid) return;
    try {
        process.kill(-child.pid, 'SIGTERM');
    } catch {
        try { child.kill('SIGTERM'); } catch { /* ignore */ }
    }
}

function killTaskStatePid(taskState) {
    const pid = Number(taskState?.pid);
    if (!pid || pid <= 0) return;
    try { process.kill(-pid, 'SIGKILL'); } catch {
        try { process.kill(pid, 'SIGKILL'); } catch { /* ignore */ }
    }
    taskState.pid = null;
}

function cancelChildren(ctx) {
    for (const child of ctx.children.values()) {
        killTaskGroup(child);
    }
    if (ctx.slurmManager) void ctx.slurmManager.shutdown().catch(() => {});
}

function cancelSampleTasks(ctx, sampleKey) {
    const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === sampleKey);
    const sampleState = ctx.state.samples?.[sampleKey];
    if (!sample || !sampleState || sampleState.status === 'completed') return;
    ctx.cancelledSamples.add(sampleKey);
    for (const task of sample.tasks || []) {
        const child = ctx.children.get(task.taskKey);
        if (child) killTaskGroup(child);
        const taskState = sampleState.tasks?.[task.taskKey];
        if (taskState && taskState.status !== 'completed') {
            taskState.status = 'canceled';
            taskState.finishedAt = Date.now();
            taskState.error = 'Cancelled';
        }
    }
    sampleState.status = 'canceled';
    sampleState.finishedAt = Date.now();
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `cancel sample ${sampleKey}`);
    if (ctx.slurmManager) void ctx.slurmManager.cancelSample(sampleKey).catch(() => {});
}


function writeTaskStepFiles(ctx, sample, task, taskState) {
    try {
        const paths = taskPaths(ctx.runRoot, sample, task);
        fs.mkdirSync(paths.dir, { recursive: true });
        const now = Date.now();
        const startedAt = Number(taskState.startedAt) || null;
        const finishedAt = Number(taskState.finishedAt) || null;
        const step = {
            version: 1,
            runId: ctx.plan?.runId || '',
            sampleKey: sample.sampleKey,
            sampleDir: sample.dirName,
            taskKey: task.taskKey,
            stepKey: task.stepKey || '',
            nodeId: task.nodeId || '',
            kind: task.kind || 'command',
            logicalPath: task.logicalPath || '',
            status: taskState.status || 'pending',
            attempt: Number(taskState.attempt) || 0,
            backend: ctx.mode || ctx.plan?.mode || 'direct',
            startedAt,
            finishedAt,
            durationMs: startedAt && finishedAt ? Math.max(0, finishedAt - startedAt) : null,
            pid: taskState.pid ?? null,
            exitCode: taskState.exitCode ?? null,
            command: task.command || '',
            dependsOn: task.dependsOn || [],
            resources: {
                cpu: Number(task.cpu) || 1,
                gpu: Number(task.gpu) || 0,
                memoryGb: Number(task.memoryGb) || 0,
            },
            scripts: Array.isArray(task.scripts) ? task.scripts.map((script) => script.name || '') : [],
            outputs: taskState.outputs || {},
            decision: taskState.decision || null,
            stepHash: taskState.stepHash || '',
            inputHash: taskState.inputHash || '',
            error: taskState.error || null,
            updatedAt: now,
        };
        writeJsonAtomic(paths.meta('step.json'), step);
        writeJsonAtomic(paths.meta('inputs.json'), {
            version: 1,
            sampleKey: sample.sampleKey,
            taskKey: task.taskKey,
            sampleInputs: sample.inputs || {},
            placeholders: task.placeholders || {},
            links: task.links || [],
        });
        if (taskState.decision) {
            writeJsonAtomic(paths.meta('decision.json'), taskState.decision);
        }
    } catch { /* metadata is best-effort */ }
}


function hashText(value) {
    return crypto.createHash('sha256').update(String(value ?? '')).digest('hex');
}

function hashFileContent(file) {
    return new Promise((resolve, reject) => {
        const hash = crypto.createHash('sha256');
        const stream = fs.createReadStream(file);
        stream.on('data', (chunk) => hash.update(chunk));
        stream.on('end', () => resolve(hash.digest('hex')));
        stream.on('error', reject);
    });
}

async function hashPathContent(target, memo) {
    if (!target) return 'missing';
    const key = path.resolve(String(target));
    if (memo.has(key)) return memo.get(key);
    const promise = (async () => {
        let stat;
        try { stat = fs.statSync(key); } catch { return 'missing'; }
        if (stat.isDirectory()) {
            const entries = [];
            const names = fs.readdirSync(key).sort();
            for (const name of names) {
                const child = path.join(key, name);
                entries.push([name, await hashPathContent(child, memo)]);
            }
            return hashText(JSON.stringify(entries));
        }
        if (!stat.isFile()) return hashText(`${stat.size}:${stat.mtimeMs}`);
        return hashFileContent(key);
    })();
    memo.set(key, promise);
    return promise;
}

function taskByNodeId(sample, nodeId) {
    return (sample.tasks || []).find((item) => item.nodeId === nodeId && item.kind !== 'reference') || null;
}

function taskInputTargets(ctx, sample, task) {
    const targets = new Set();
    for (const link of task.links || []) {
        if (link.target) {
            targets.add(String(link.target));
            continue;
        }
        if (link.sourceNodeId) {
            const sourceTask = taskByNodeId(sample, link.sourceNodeId);
            if (sourceTask && link.sourceName) {
                const clean = String(link.sourceName).replace(/^\.\//, '');
                targets.add(path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName, clean));
            }
        }
    }
    const sourceKeys = new Set();
    if (task.sourceTaskKey) sourceKeys.add(task.sourceTaskKey);
    for (const incoming of task.mergeIncoming || []) {
        if (incoming.sourceTaskKey) sourceKeys.add(incoming.sourceTaskKey);
    }
    for (const key of sourceKeys) {
        const sourceTask = (sample.tasks || []).find((item) => item.taskKey === key);
        if (sourceTask) {
            targets.add(path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName));
        }
    }
    if (targets.size === 0 && sample.inputs) {
        for (const value of Object.values(sample.inputs)) {
            const text = String(value || '');
            if (text.startsWith('/')) targets.add(text);
        }
    }
    return [...targets].map((item) => path.resolve(item)).sort();
}

async function computeTaskInputHash(ctx, sample, task, memo = new Map()) {
    const entries = [];
    for (const target of taskInputTargets(ctx, sample, task)) {
        const relative = target.startsWith(ctx.runRoot + path.sep)
            ? path.relative(ctx.runRoot, target).split(path.sep).join('/')
            : target;
        entries.push([relative, await hashPathContent(target, memo)]);
    }
    return hashText(JSON.stringify(entries));
}

function resetTaskState(taskState) {
    taskState.status = 'pending';
    taskState.pid = null;
    taskState.exitCode = null;
    taskState.startedAt = null;
    taskState.finishedAt = null;
    taskState.error = null;
    taskState.decision = null;
    taskState.outputs = null;
    taskState.branchNo = null;
    taskState.branchValue = '';
    taskState.stepHash = '';
    taskState.inputHash = '';
}

async function invalidateChangedSteps(ctx) {
    // 已完成步骤不允许被输入变化自动重置；只有用户手动重跑才会改变。
    return;
    const memo = new Map();
    const reset = new Set();
    for (const sample of ctx.plan.samples || []) {
        const sampleState = ctx.state.samples?.[sample.sampleKey];
        if (!sampleState) continue;
        for (const task of sample.tasks || []) {
            if (task.kind === 'flow') continue;
            const taskState = sampleState.tasks?.[task.taskKey];
            if (!taskState || !['completed', 'skipped'].includes(taskState.status)) continue;
            // 旧版本没有记录步骤指纹：先用旧计划算出的定义指纹判断内容是否变化，再采用当前输入指纹作为基线。
            if (task.previousStepHash && String(task.previousStepHash) !== String(task.stepHash || '')) {
                reset.add(task.taskKey);
                continue;
            }
            if (!taskState.stepHash || !taskState.inputHash) {
                if (ctx.plan.forceResetMissingHashes) {
                    reset.add(task.taskKey);
                    continue;
                }
                taskState.stepHash = String(task.stepHash || '');
                taskState.inputHash = await computeTaskInputHash(ctx, sample, task, memo).catch(() => '');
                continue;
            }
            let changed = !task.stepHash || String(task.stepHash) !== String(taskState.stepHash);
            if (!changed) {
                const current = await computeTaskInputHash(ctx, sample, task, memo).catch(() => 'error');
                changed = current !== String(taskState.inputHash || '');
            }
            if (changed) reset.add(task.taskKey);
        }
    }
    if (reset.size === 0) {
        saveState(ctx.stateFile, ctx.state);
        return;
    }
    let changed = true;
    while (changed) {
        changed = false;
        for (const sample of ctx.plan.samples || []) {
            for (const task of sample.tasks || []) {
                if (reset.has(task.taskKey)) continue;
                if ((task.dependsOn || []).some((key) => reset.has(key))) {
                    reset.add(task.taskKey);
                    changed = true;
                }
            }
        }
    }
    for (const sample of ctx.plan.samples || []) {
        const sampleState = ctx.state.samples?.[sample.sampleKey];
        if (!sampleState) continue;
        let sampleChanged = false;
        for (const task of sample.tasks || []) {
            if (!reset.has(task.taskKey)) continue;
            const taskState = sampleState.tasks?.[task.taskKey];
            if (taskState) resetTaskState(taskState);
            const taskDir = path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', task.dirName);
            try { fs.rmSync(taskDir, { recursive: true, force: true }); } catch { /* ignore */ }
            sampleChanged = true;
            appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `step invalidated: ${sample.sampleKey}/${task.taskKey}`);
        }
        if (sampleChanged) {
            sampleState.status = 'pending';
            sampleState.startedAt = null;
            sampleState.finishedAt = null;
            sampleState.error = null;
        }
    }
    ctx.state.status = 'pending';
    ctx.state.finishedAt = null;
    ctx.state.error = null;
    saveState(ctx.stateFile, ctx.state);
}


function flowChildStates(sample, flowTask, state) {
    const byKey = new Map((sample.tasks || []).map((task) => [task.taskKey, task]));
    return (flowTask.childTaskKeys || [])
        .map((key) => ({ task: byKey.get(key), state: state.tasks?.[key] }))
        .filter((item) => item.task);
}

function writeFlowStepFiles(ctx, sample, task, taskState, sampleState) {
    try {
        const paths = taskPaths(ctx.runRoot, sample, task);
        fs.mkdirSync(paths.dir, { recursive: true });
        const children = (task.childTaskKeys || []).map((key) => {
            const childTask = (sample.tasks || []).find((item) => item.taskKey === key);
            const childState = sampleState.tasks?.[key];
            return {
                taskKey: key,
                kind: childTask?.kind || '',
                logicalPath: childTask?.logicalPath || '',
                status: childState?.status || 'pending',
                startedAt: childState?.startedAt || null,
                finishedAt: childState?.finishedAt || null,
            };
        });
        const step = {
            version: 1,
            runId: ctx.plan?.runId || '',
            sampleKey: sample.sampleKey,
            taskKey: task.taskKey,
            stepKey: task.stepKey || '',
            nodeId: task.nodeId || '',
            kind: 'flow',
            flowName: task.flowName || '',
            logicalPath: task.logicalPath || '',
            parentTaskKey: task.parentTaskKey || '',
            childTaskKeys: task.childTaskKeys || [],
            childCount: (task.childTaskKeys || []).length,
            status: taskState.status || 'pending',
            startedAt: taskState.startedAt || null,
            finishedAt: taskState.finishedAt || null,
            durationMs: taskState.startedAt && taskState.finishedAt ? Math.max(0, taskState.finishedAt - taskState.startedAt) : null,
            stepHash: task.stepHash || '',
            inputHash: taskState.inputHash || '',
            outputs: taskState.outputs || {},
            error: taskState.error || null,
            updatedAt: Date.now(),
        };
        writeJsonAtomic(paths.meta('step.json'), step);
        writeJsonAtomic(paths.meta('inputs.json'), {
            version: 1,
            sampleKey: sample.sampleKey,
            taskKey: task.taskKey,
            sampleInputs: sample.inputs || {},
        });
        writeJsonAtomic(paths.meta('outputs.json'), taskState.outputs || {});
        writeJsonAtomic(paths.meta('status.json'), taskState);
        writeJsonAtomic(paths.meta('children.json'), {
            taskKey: task.taskKey,
            status: taskState.status || 'pending',
            children,
        });
        writeJsonAtomic(paths.meta('flow.json'), {
            nodeId: task.nodeId || '',
            flowName: task.flowName || '',
            logicalPath: task.logicalPath || '',
            parentTaskKey: task.parentTaskKey || '',
            childTaskKeys: task.childTaskKeys || [],
        });
    } catch { /* metadata is best-effort */ }
}

function updateFlowTasks(ctx, sample, sampleState) {
    const byKey = new Map((sample.tasks || []).map((task) => [task.taskKey, task]));
    const resolving = new Set();
    const resolve = (taskKey) => {
        const task = byKey.get(taskKey);
        if (!task) return null;
        const taskState = sampleState.tasks?.[taskKey];
        if (!taskState) return null;
        if (task.kind !== 'flow') return taskState;
        if (resolving.has(taskKey)) return taskState;
        resolving.add(taskKey);
        const children = (task.childTaskKeys || []).map((key) => resolve(key)).filter(Boolean);
        resolving.delete(taskKey);
        const statuses = children.map((child) => child.status).filter(Boolean);
        let status = 'pending';
        if (statuses.some((value) => value === 'failed')) status = 'failed';
        else if (statuses.some((value) => value === 'running' || value === 'starting')) status = 'running';
        else if (statuses.length > 0 && statuses.every((value) => value === 'completed' || value === 'skipped')) status = 'completed';
        else if (statuses.length > 0 && statuses.every((value) => ['completed', 'skipped', 'canceled', 'failed'].includes(value)) && statuses.some((value) => value === 'canceled')) status = 'canceled';
        const starts = children.map((child) => Number(child.startedAt)).filter((value) => value > 0);
        const finishes = children.map((child) => Number(child.finishedAt)).filter((value) => value > 0);
        const terminal = statuses.every((value) => ['completed', 'skipped', 'failed', 'canceled'].includes(value));
        const ended = ['completed', 'failed', 'canceled'].includes(status) && finishes.length > 0;
        const next = {
            status,
            startedAt: starts.length ? Math.min(...starts) : null,
            finishedAt: (terminal || ended) && finishes.length ? Math.max(...finishes) : null,
            error: status === 'failed' ? (children.find((child) => child.status === 'failed')?.error || '子任务失败') : null,
        };
        const previous = taskState.status + '|' + taskState.startedAt + '|' + taskState.finishedAt;
        const current = next.status + '|' + next.startedAt + '|' + next.finishedAt;
        taskState.stepHash = task.stepHash || taskState.stepHash || '';
        taskState.status = next.status;
        taskState.startedAt = next.startedAt;
        taskState.finishedAt = next.finishedAt;
        taskState.error = next.error;
        if (!taskState.outputs) taskState.outputs = {};
        for (const child of children) {
            if (child.outputs && typeof child.outputs === 'object') Object.assign(taskState.outputs, child.outputs);
        }
        const flowStepPath = taskPaths(ctx.runRoot, sample, task).taskDir;
        if (previous !== current || !fs.existsSync(taskMetaFile(flowStepPath, 'step.json'))) {
            writeFlowStepFiles(ctx, sample, task, taskState, sampleState);
        }
        return taskState;
    };
    for (const task of sample.tasks || []) {
        if (task.kind === 'flow') resolve(task.taskKey);
    }
}


function reconcileTaskDirectories(ctx) {
    let changed = false;
    for (const sample of ctx.plan.samples || []) {
        const sampleState = ctx.state.samples?.[sample.sampleKey];
        if (!sampleState) continue;
        for (const task of sample.tasks || []) {
            const taskState = sampleState.tasks?.[task.taskKey];
            if (!taskState) continue;
            if (task.kind === 'reference') continue;
            if (['completed', 'skipped'].includes(taskState.status)) {
                const dir = taskPaths(ctx.runRoot, sample, task).dir;
                if (!fs.existsSync(dir)) {
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `reconcile: missing step dir kept completed ${sample.sampleKey}/${task.taskKey}`);
                }
            } else if (['running', 'starting'].includes(taskState.status)) {
                taskState.status = 'pending';
                taskState.pid = null;
                taskState.startedAt = null;
                taskState.finishedAt = null;
                taskState.error = null;
                sampleState.status = 'pending';
                sampleState.finishedAt = null;
                changed = true;
            }
        }
    }
    if (changed) {
        ctx.state.status = 'pending';
        ctx.state.finishedAt = null;
        ctx.state.error = null;
        saveState(ctx.stateFile, ctx.state);
    }
}

function cleanupOrphanTaskProcesses(ctx) {
    const known = new Set();
    for (const sample of Object.values(ctx.state.samples || {})) {
        for (const task of Object.values(sample.tasks || {})) {
            const pid = Number(task?.pid);
            if (pid > 0) known.add(pid);
        }
    }
    const marker = `BIOSLURM_RUN_ID=${ctx.plan?.runId || ''}`;
    if (!marker.endsWith('=')) {
        let killed = 0;
        let names = [];
        try { names = fs.readdirSync('/proc').filter((name) => /^\d+$/.test(name)); } catch { names = []; }
        for (const name of names) {
            const pid = Number(name);
            if (!pid || pid === process.pid || known.has(pid)) continue;
            try {
                const env = fs.readFileSync(`/proc/${pid}/environ`);
                if (!env.includes(marker)) continue;
                const cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
                if (cwd !== ctx.runRoot && !cwd.startsWith(`${ctx.runRoot}/`)) continue;
                try { process.kill(-pid, 'SIGTERM'); } catch { try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ } }
                killed += 1;
            } catch { /* process may disappear */ }
        }
        if (killed > 0) appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `reconcile: terminated ${killed} orphan task process(es)`);
    }
}


async function executeCleanupTask(ctx, sample, task, taskState) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    const rootPrefix = `${ctx.runRoot}${path.sep}`;
    const removed = [];
    const targets = [];
    const placeholderCache = new Map();
    try {
        fs.mkdirSync(paths.taskDir, { recursive: true });
        let sourceTask = null;
        for (const item of task.cleanupOutputs || []) {
            let raw = String(item?.path || '');
            if (!raw) continue;
            sourceTask = (sample.tasks || []).find((entry) => entry.taskKey === item.taskKey) || sourceTask;
            let placeholders = {};
            if (sourceTask) {
                if (!placeholderCache.has(sourceTask.taskKey)) {
                    try {
                        placeholderCache.set(sourceTask.taskKey, JSON.parse(fs.readFileSync(taskPaths(ctx.runRoot, sample, sourceTask).placeholders, 'utf8')));
                    } catch { placeholderCache.set(sourceTask.taskKey, {}); }
                }
                placeholders = placeholderCache.get(sourceTask.taskKey);
            }
            for (const [name, value] of Object.entries(sourceTask?.placeholders || {})) {
                const actual = placeholders?.[name];
                if (actual === undefined) continue;
                const actualText = String(actual ?? '');
                const replacement = actualText.replace(/\\/g, '/').split('/').filter(Boolean).pop() || actualText;
                raw = raw.split(`[${name}]`).join(replacement);
                if (value) raw = raw.split(String(value)).join(replacement);
            }
            const target = path.isAbsolute(raw) ? raw : path.join(ctx.runRoot, raw);
            const sourceDataDir = sourceTask ? taskPaths(ctx.runRoot, sample, sourceTask).dir : '';
            const exactExists = target.startsWith(rootPrefix) && !target.includes(`${path.sep}.run${path.sep}`) && fs.existsSync(target);
            if (exactExists) {
                targets.push(target);
                try { fs.rmSync(target, { force: true }); removed.push(target); } catch { /* cleanup is best-effort */ }
                continue;
            }
            // Placeholder values can be absolute paths while the output file name only
            // uses the basename. Fall back to matching the unresolved output pattern
            // (for example *.sam) inside the source task data directory.
            const patternName = raw.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
            const wildcard = patternName.replace(/\[[^\]]+\]/g, '*');
            if (sourceDataDir && fs.existsSync(sourceDataDir) && wildcard.includes('*')) {
                const matcher = wildcardRegExp(wildcard);
                const matches = fs.readdirSync(sourceDataDir).filter((name) => matcher.test(name));
                for (const name of matches) {
                    const matched = path.join(sourceDataDir, name);
                    targets.push(matched);
                    try { fs.rmSync(matched, { force: true }); removed.push(matched); } catch { /* ignore */ }
                }
            }
        }
        taskState.status = 'completed';
        taskState.startedAt = Date.now();
        taskState.finishedAt = taskState.startedAt;
        taskState.exitCode = 0;
        taskState.error = null;
        taskState.outputs = { files: targets };
        writeJsonAtomic(paths.meta('cleanup.json'), { files: targets, removed });
        writeJsonAtomic(paths.status, taskState);
        writeTaskStepFiles(ctx, sample, task, taskState);
        saveState(ctx.stateFile, ctx.state);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `flow cleanup ${sample.sampleKey}/${task.taskKey}: removed ${removed.length} output file(s)`);
        return 'completed';
    } catch (error) {
        taskState.status = 'failed';
        taskState.finishedAt = Date.now();
        taskState.error = error.message || 'cleanup failed';
        writeJsonAtomic(paths.status, taskState);
        writeTaskStepFiles(ctx, sample, task, taskState);
        saveState(ctx.stateFile, ctx.state);
        return 'failed';
    }
}

function taskPaths(runRoot, sample, task) {
    const taskDir = path.join(runRoot, 'samples', sample.dirName, 'tasks', task.dirName);
    const dir = taskDataDir(taskDir);
    return {
        taskDir,
        dir,
        meta: (name) => taskMetaFile(taskDir, name),
        cmd: taskMetaFile(taskDir, 'cmd.sh'),
        stdout: taskMetaFile(taskDir, 'stdout.log'),
        stderr: taskMetaFile(taskDir, 'stderr.log'),
        status: taskMetaFile(taskDir, 'status.json'),
        placeholders: taskMetaFile(taskDir, 'placeholders.json'),
    };
}

function pathExists(target) {
    try {
        fs.lstatSync(target);
        return true;
    } catch {
        return false;
    }
}

function ensureSymlink(linkPath, target) {
    const absoluteTarget = path.isAbsolute(target) ? target : path.resolve(target);
    try {
        const stat = fs.lstatSync(linkPath);
        if (stat.isSymbolicLink()) {
            const current = fs.readlinkSync(linkPath);
            const currentAbsolute = path.isAbsolute(current)
                ? current
                : path.resolve(path.dirname(linkPath), current);
            if (currentAbsolute === absoluteTarget) return;
            fs.unlinkSync(linkPath);
        } else {
            return;
        }
    } catch {
        /* link does not exist */
    }
    fs.symlinkSync(absoluteTarget, linkPath);
}

function linkSourcePath(ctx, sample, task, taskByNodeId, link) {
    if (link.target) return link.target;
    const sourceTask = taskByNodeId.get(link.sourceNodeId);
    if (!sourceTask) return '';
    return path.join(
        ctx.runRoot,
        'samples',
        sample.dirName,
        'tasks',
        sourceTask.dirName,
        'data',
        link.sourceName || link.name
    );
}

function linkUpstreamTaskFiles(ctx, sample, task) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    const skip = new Set([
        'cmd.sh', 'stdout.log', 'stderr.log', 'status.json', 'step.json',
        'inputs.json', 'outputs.json', 'placeholders.json', 'decision.json',
        'logs.json', 'children.json', 'flow.json', 'inputs.lock.json',
    ]);
    for (const depKey of task.dependsOn || []) {
        const dep = (sample.tasks || []).find((item) => item.taskKey === depKey);
        if (!dep) continue;
        const depDir = taskPaths(ctx.runRoot, sample, dep).dir;
        if (!fs.existsSync(depDir)) continue;
        let entries = [];
        try { entries = fs.readdirSync(depDir, { withFileTypes: true }); } catch { continue; }
        for (const entry of entries) {
            if (!entry.isFile() || skip.has(entry.name)) continue;
            const target = path.join(depDir, entry.name);
            try { ensureSymlink(path.join(paths.dir, entry.name), target); } catch { /* ignore */ }
        }
    }
}

function prepareTaskFiles(ctx, sample, task, taskByNodeId) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    for (const script of task.scripts || []) {
        const name = path.basename(String(script?.name || '')).trim();
        if (!name || name === '.' || name === '..') continue;
        fs.writeFileSync(path.join(paths.dir, name), String(script?.content || ''), { mode: 0o755 });
    }
    for (const link of task.links || []) {
        const rawTarget = linkSourcePath(ctx, sample, task, taskByNodeId, link);
        if (!rawTarget) {
            throw new Error(`任务 ${task.taskKey} 的输入链接 ${link.name} 找不到来源`);
        }
        // 相对 target 必须相对运行根目录解析，不能相对任务目录，否则链接会指向错误位置
        const target = path.isAbsolute(rawTarget) ? rawTarget : path.join(ctx.runRoot, rawTarget);
        if (pathExists(target)) {
            ensureSymlink(path.join(paths.dir, link.name), target);
            continue;
        }
        // hisat2 索引这类“前缀”输出会生成多个 .ht2 文件
        const targetDir = path.dirname(target);
        const prefix = path.basename(target);
        const tokenMatch = prefix.match(/^\[__EXTRACTOR_[^\]]+\](.*)$/);
        if (tokenMatch && fs.existsSync(targetDir)) {
            const suffix = tokenMatch[1] || '';
            const found = suffix ? findLatestFileBySuffix(targetDir, suffix) : '';
            if (found) {
                ensureSymlink(path.join(paths.dir, path.basename(found)), found);
                continue;
            }
        }
        if (fs.existsSync(targetDir)) {
            const matches = fs.readdirSync(targetDir)
                .filter((name) => name === prefix || name.startsWith(`${prefix}.`));
            for (const name of matches) {
                ensureSymlink(path.join(paths.dir, name), path.join(targetDir, name));
            }
            if (matches.length > 0) continue;
        }
        throw new Error(`任务 ${task.taskKey} 的输入链接目标不存在: ${target}`);
    }
    writeJsonAtomic(paths.placeholders, task.placeholders || {});
    return paths;
}

function readBranchValue(ctx, sample, task, branchOverride = null) {
    const source = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const config = task.branchConfig || {};
    const branch = branchOverride || (Array.isArray(config.branches) ? config.branches[0] : null);
    const extraction = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
    const sourceKey = String(branch?.sourceKey || config.sourceKey || 'stdout');
    const sourceTaskDir = source
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', source.dirName)
        : '';
    const sourceDir = source ? taskPaths(ctx.runRoot, sample, source).dir : '';
    let text = '';
    if (sourceKey === 'stdout' || sourceKey === 'stderr') {
        const fileName = sourceKey === 'stderr' ? 'stderr.log' : 'stdout.log';
        const file = sourceTaskDir ? path.join(sourceTaskDir, fileName) : '';
        text = file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    } else if (sourceKey === 'directory' && sourceDir && fs.existsSync(sourceDir)) {
        text = fs.readdirSync(sourceDir).join('\n');
    } else if (task.sourceValue) {
        let target = String(task.sourceValue);
        if (!path.isAbsolute(target) && sourceDir) target = path.join(sourceDir, target);
        if (fs.existsSync(target)) {
            const mode = String(branch?.fileMode || task.fileMode || 'content');
            text = mode === 'read' ? fs.readFileSync(target, 'utf8') : path.basename(target);
        }
    }
    if (!extraction) return text.trim();
    const method = String(extraction.method || 'all');
    if (method === 'rowcol') {
        const nameMode = String(branch?.fileMode || task.fileMode || '') === 'content';
        const row = nameMode ? 0 : (Math.max(1, Number(extraction.row) || 1) - 1);
        const col = Math.max(1, Number(extraction.col) || 1) - 1;
        const separator = extraction.separator === 'comma' ? ',' : extraction.separator === 'tab' ? '\t' : /\s+/;
        const line = String(text).split(/\r?\n/)[row] || '';
        const cells = separator instanceof RegExp ? line.split(separator) : line.split(separator);
        return String(cells[col] || '').trim();
    }
    if (method === 'regex') {
        try {
            return String(new RegExp(String(extraction.pattern || '')).exec(text)?.[0] || '').trim();
        } catch {
            return '';
        }
    }
    return String(text).trim();
}

function listDirectoryNames(dir) {
    try {
        return fs.readdirSync(dir).sort();
    } catch {
        return [];
    }
}

function wildcardRegExp(pattern) {
    const source = String(pattern || '*').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.');
    return new RegExp(`^${source}$`, 'i');
}

function directorySelection(sourceDir, extraction) {
    const method = String(extraction?.method || '');
    const base = String(sourceDir || '');
    if (!base) return { dir: '', names: [], value: '', count: 0, patternResults: [] };
    if (method === 'root_dir') {
        const names = listDirectoryNames(base);
        return { dir: base, names, value: base, count: names.length, patternResults: [] };
    }
    if (method === 'sub_dir') {
        const subPath = String(extraction?.subPath || '').trim();
        const dir = subPath ? path.join(base, subPath) : base;
        const names = listDirectoryNames(dir);
        return { dir, names, value: dir, count: names.length, patternResults: [] };
    }
    if (method === 'specific_file') {
        const patterns = Array.isArray(extraction?.filePatterns) && extraction.filePatterns.length > 0
            ? extraction.filePatterns.map((item) => String(item || '').trim()).filter(Boolean)
            : [String(extraction?.filePattern || '*').trim() || '*'];
        const allNames = listDirectoryNames(base);
        const patternResults = patterns.map((pattern) => ({
            pattern,
            matches: allNames.filter((name) => wildcardRegExp(pattern).test(name)),
        }));
        const names = [...new Set(patternResults.flatMap((result) => result.matches))];
        return { dir: base, names, value: names.join('\n'), count: names.length, patternResults };
    }
    const names = listDirectoryNames(base);
    return { dir: base, names, value: names.join('\n'), count: names.length, patternResults: [] };
}

function branchJudgment(value, judgment, directoryCount, isDirectory = false, directoryInfo = null) {
    const mode = String(judgment?.mode || '');
    if (mode === 'exists') return value !== '';
    if (mode === 'empty') return value === '';
    if (mode === 'mismatch') return value === '';
    if (mode === 'other') return true;
    if (mode === 'empty_dir') return isDirectory && directoryCount === 0;
    if (mode === 'not_empty_dir') return isDirectory && directoryCount > 0;
    if (mode === 'all_exist') {
        const results = Array.isArray(directoryInfo?.patternResults) ? directoryInfo.patternResults : [];
        return isDirectory && results.length > 0 && results.every((result) => result.matches.length > 0);
    }
    if (mode === 'not_all_exist') {
        const results = Array.isArray(directoryInfo?.patternResults) ? directoryInfo.patternResults : [];
        return isDirectory && results.length > 0 && results.some((result) => result.matches.length === 0);
    }
    if (mode === 'count0') return directoryCount === 0;
    if (mode === 'count1') return directoryCount === 1;
    if (mode === 'contains' || mode === 'notContains') {
        const needle = String(judgment?.value || judgment?.expr || '');
        const caseSensitive = judgment?.caseSensitive !== false;
        const source = caseSensitive ? value : value.toLowerCase();
        const target = caseSensitive ? needle : needle.toLowerCase();
        return mode === 'contains' ? source.includes(target) : !source.includes(target);
    }
    if (mode === 'formula') {
        const match = String(judgment?.expr || '').match(/^\s*<value>\s*(>=|<=|==|!=|>|<)\s*(.+?)\s*$/);
        if (!match) return false;
        const leftNumber = isDirectory ? directoryCount : Number(value);
        const rightNumber = Number(match[2]);
        if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
            if (match[1] === '>') return leftNumber > rightNumber;
            if (match[1] === '<') return leftNumber < rightNumber;
            if (match[1] === '>=') return leftNumber >= rightNumber;
            if (match[1] === '<=') return leftNumber <= rightNumber;
            if (match[1] === '==') return leftNumber === rightNumber;
            if (match[1] === '!=') return leftNumber !== rightNumber;
        }
        if (match[1] === '==') return value === String(match[2]);
        if (match[1] === '!=') return value !== String(match[2]);
        return false;
    }
    return false;
}

function extractorSourceText(ctx, sample, task, taskByNodeId, branchOverride = null) {
    const config = task.extractorConfig || {};
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName)
        : '';
    const branch = branchOverride || (Array.isArray(config.branches) ? config.branches[0] : null);
    const sourceKey = String(branch?.sourceKey || config.sourceKey || 'stdout');
    const fileName = sourceKey === 'stderr' ? 'stderr.log' : 'stdout.log';

    if (sourceKey === 'stdout' || sourceKey === 'stderr') {
        const file = sourceDir ? path.join(sourceDir, fileName) : '';
        return file && fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    }
    if (sourceKey === 'directory') {
        return sourceDir && fs.existsSync(sourceDir) ? fs.readdirSync(sourceDir).join('\n') : '';
    }

    let target = String(task.sourceValue || '');
    if (!target) return '';
    if (!path.isAbsolute(target) && sourceDir) target = path.join(sourceDir, target);
    if (!fs.existsSync(target)) return '';
    let mode = String(task.fileMode || 'content');
    if (branch?.fileMode) mode = String(branch.fileMode);
    if (mode === 'read') {
        try {
            return fs.readFileSync(target, 'utf8');
        } catch {
            return '';
        }
    }
    return path.basename(target);
}

function extractorValue(text, extraction, nameMode = false) {
    const content = String(text || '');
    const method = String(extraction?.method || 'all');
    if (method === 'rowcol') {
        const row = nameMode ? 0 : (Math.max(1, Number(extraction.row) || 1) - 1);
        const col = Math.max(1, Number(extraction.col) || 1) - 1;
        const separator = extraction.separator === 'comma' ? ',' : extraction.separator === 'tab' ? '\t' : /\s+/;
        const line = content.split(/\r?\n/)[row] || '';
        const cells = line.split(separator);
        return String(cells[col] || '').trim();
    }
    if (method === 'regex') {
        try {
            return String(new RegExp(String(extraction.pattern || '')).exec(content)?.[0] || '').trim();
        } catch {
            return '';
        }
    }
    return content.trim();
}

function extractorOutputs(task, text, sourceDir = '', textForBranch = null) {
    const config = task.extractorConfig || {};
    const branches = Array.isArray(config.branches) ? config.branches : [];
    const outputList = Array.isArray(task.outputList) ? task.outputList : [];
    const outputs = {};
    for (const branch of branches) {
        const sourceKey = String(branch?.sourceKey || config.sourceKey || 'stdout');
        const isDirectorySource = sourceKey === 'directory';
        const branchText = typeof textForBranch === 'function' ? textForBranch(branch) : text;
        const extractions = Array.isArray(branch.extractions) ? branch.extractions : [];
        for (const extraction of extractions) {
            const nameMode = String(branch.fileMode || '') === 'content';
            const directoryInfo = isDirectorySource ? directorySelection(sourceDir, extraction) : null;
            const parsed = isDirectorySource ? '' : extractorValue(branchText, extraction, nameMode);
            const judgments = Array.isArray(extraction.judgments) ? extraction.judgments : [];
            const matchingJudgments = judgments.filter((judgment) => String(judgment.mode || ''));
            if (matchingJudgments.length > 0 && !matchingJudgments.some((judgment) => branchJudgment(
                directoryInfo ? directoryInfo.value : parsed,
                judgment,
                directoryInfo ? directoryInfo.count : 0,
                !!directoryInfo,
                directoryInfo
            ))) {
                continue;
            }
            for (const judgment of judgments) {
                const key = String(judgment.outputParamId || '');
                if (!key) continue;
                const param = outputList.find((item) => String(item.slotId || item.name) === key);
                if (!param || outputs[key] !== undefined) continue;
                const mode = String(judgment.content || 'parsed');
                if (mode === 'empty') outputs[key] = '';
                else if (mode === 'manual') outputs[key] = String(judgment.manualValue || '');
                else outputs[key] = isDirectorySource ? '' : parsed;
            }
        }
    }
    for (const param of outputList) {
        const key = String(param.slotId || param.name || '');
        if (!key) continue;
        if (outputs[key] === undefined) outputs[key] = '';
        if (param.name && outputs[param.name] === undefined) outputs[param.name] = outputs[key];
    }
    return outputs;
}

function extractorOutputsFile(ctx, sample, task) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    return paths.meta('outputs.json');
}

function readExtractorOutputs(ctx, sample, taskKey) {
    const task = (sample.tasks || []).find((item) => item.taskKey === taskKey);
    if (!task) return {};
    const file = extractorOutputsFile(ctx, sample, task);
    try {
        return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    } catch {
        return {};
    }
}

function escapeRegExp(value) {
    return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readTextTail(filePath, maxBytes = 2000) {
    try {
        const stat = fs.statSync(filePath);
        const size = Math.min(Number(stat.size) || 0, Math.max(1, maxBytes));
        if (size <= 0) return '';
        const fd = fs.openSync(filePath, 'r');
        try {
            const buffer = Buffer.alloc(size);
            fs.readSync(fd, buffer, 0, size, Math.max(0, stat.size - size));
            return buffer.toString('utf8').trim();
        } finally {
            fs.closeSync(fd);
        }
    } catch {
        return '';
    }
}

function splitDynamicValue(template, rawValue, refs) {
    const text = String(template || '').trim();
    const value = String(rawValue ?? '').trim();
    const tokens = [...text.matchAll(/\[([A-Za-z0-9_]+)\]/g)];
    if (tokens.length === 0) return null;
    const meta = new Map(Object.entries(refs || {}).map(([name, ref]) => [name, ref]));
    const autoNames = [...new Set(tokens
        .map((token) => token[1])
        .filter((name) => name.startsWith('a_') || refs?.[name]?.placeholderMode === 'auto_match'))];

    const buildPattern = (fixed) => {
        let pattern = '^';
        let last = 0;
        const groups = [];
        for (const token of tokens) {
            pattern += escapeRegExp(text.slice(last, token.index));
            const name = token[1];
            if (fixed.has(name)) {
                pattern += escapeRegExp(fixed.get(name));
            } else {
                pattern += groups.length === 0 ? '(.*)' : '(.*?)';
                groups.push(name);
            }
            last = token.index + token[0].length;
        }
        pattern += escapeRegExp(text.slice(last)) + '$';
        return { pattern, groups };
    };

    const locked = new Map();
    for (const name of autoNames) {
        const rawChoices = Array.isArray(meta.get(name)?.placeholderChoices) ? meta.get(name).placeholderChoices : [];
        const choices = rawChoices
            .filter((choice) => choice !== '__UNSELECTED__')
            .map((choice) => (choice === '__EMPTY__' ? '' : String(choice)));
        const ordered = [
            ...choices.filter((choice) => choice !== ''),
            ...choices.filter((choice) => choice === ''),
        ];
        let matched = null;
        if (choices.length === 0) {
            const token = tokens.find((item) => item[1] === name);
            const literalSuffix = token ? text.slice(token.index + token[0].length).split(/\[/)[0] : '';
            let base = value;
            if (literalSuffix && base.endsWith(literalSuffix)) base = base.slice(0, -literalSuffix.length);
            const dot = base.lastIndexOf('.');
            const derived = dot >= 0 ? base.slice(dot) : '';
            if (derived) {
                const trial = new Map(locked);
                trial.set(name, derived);
                if (new RegExp(buildPattern(trial).pattern).test(value)) matched = derived;
            }
        }
        for (const choice of ordered) {
            const trial = new Map(locked);
            trial.set(name, choice);
            if (new RegExp(buildPattern(trial).pattern).test(value)) {
                matched = choice;
                break;
            }
        }
        locked.set(name, matched === null ? '' : matched);
    }

    const { pattern, groups } = buildPattern(locked);
    const match = value.match(new RegExp(pattern));
    if (!match) return Object.fromEntries(locked);
    const values = Object.fromEntries(locked);
    groups.forEach((name, index) => {
        values[name] = match[index + 1] ?? '';
    });
    return values;
}

function applyDynamicInputs(ctx, sample, task, taskByNodeId) {
    if (!task.dynamicValues && !task.dynamicLinks) return;
    const cache = new Map();
    const outputsOf = (taskKey) => {
        if (!cache.has(taskKey)) cache.set(taskKey, readExtractorOutputs(ctx, sample, taskKey));
        return cache.get(taskKey);
    };
    let command = String(task.command || '');
    const splitCache = new Map();
    const commandSplitCache = new Map();
    const tokenRefCount = new Map();
    for (const dynamicRef of Object.values(task.dynamicValues || {})) {
        const tokenTexts = Array.isArray(dynamicRef?.tokens) && dynamicRef.tokens.length > 0
            ? dynamicRef.tokens
            : [dynamicRef?.token];
        for (const tokenText of tokenTexts) {
            if (!tokenText) continue;
            tokenRefCount.set(String(tokenText), (tokenRefCount.get(String(tokenText)) || 0) + 1);
        }
    }
    for (const [name, ref] of Object.entries(task.dynamicValues || {})) {
        let value = '';
        if (ref.commandTaskKey) {
            const sourceTask = (sample.tasks || []).find((item) => item.taskKey === ref.commandTaskKey);
            const sourceDir = sourceTask ? taskPaths(ctx.runRoot, sample, sourceTask).dir : '';
            const template = String(ref.inputTemplate || '');
            const group = Object.fromEntries(Object.entries(task.dynamicValues || {})
                .filter(([, item]) => item.commandTaskKey === ref.commandTaskKey
                    && item.inputTemplate === template));
            const cacheKey = `${ref.commandTaskKey}|${template}`;
            let resolution = commandSplitCache.get(cacheKey);
            if (!resolution) {
                let best = null;
                if (sourceDir && fs.existsSync(sourceDir)) {
                    const candidates = fs.readdirSync(sourceDir, { withFileTypes: true })
                        .filter((entry) => entry.isFile() || entry.isSymbolicLink())
                        .map((entry) => entry.name)
                        .sort();
                    for (const fileName of candidates) {
                        const split = splitDynamicValue(template, fileName, group);
                        if (!split) continue;
                        const groupNames = Object.keys(group);
                        if (groupNames.some((groupName) => split[groupName] === undefined)) continue;
                        const score = groupNames.filter((groupName) => String(split[groupName] ?? '') !== '').length;
                        if (!best || score > best.score) best = { chosen: fileName, split, score };
                    }
                }
                if (best?.chosen) {
                    const taskDir = taskPaths(ctx.runRoot, sample, task).dir;
                    fs.mkdirSync(taskDir, { recursive: true });
                    try { ensureSymlink(path.join(taskDir, best.chosen), path.join(sourceDir, best.chosen)); } catch { /* ignore */ }
                    const tokenTexts = Array.isArray(ref.tokens) && ref.tokens.length > 0 ? ref.tokens : [ref.token];
                    for (const refToken of tokenTexts) {
                        const tokenText = String(refToken || '');
                        if (!tokenText) continue;
                        const escaped = tokenText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                        const suffixPattern = new RegExp(`${escaped}([^\\s]*)`, 'g');
                        const suffixes = new Set();
                        for (const match of command.matchAll(suffixPattern)) suffixes.add(match[1]);
                        const sourceNames = fs.readdirSync(sourceDir);
                        for (const suffix of suffixes) {
                            if (!suffix) continue;
                            for (const fileName of sourceNames.filter((item) => item.endsWith(suffix))) {
                                try { ensureSymlink(path.join(taskDir, fileName), path.join(sourceDir, fileName)); } catch { /* ignore */ }
                            }
                        }
                    }
                }
                resolution = best || { chosen: '', split: null };
                commandSplitCache.set(cacheKey, resolution);
            }
            const split = resolution.split;
            const value = split && split[name] !== undefined ? split[name] : '';
            const tokenTexts = Array.isArray(ref.tokens) && ref.tokens.length > 0 ? ref.tokens : [ref.token];
            for (const refToken of tokenTexts) {
                const tokenText = String(refToken || '');
                if (!tokenText) continue;
                const groupRefs = Object.entries(task.dynamicValues || {}).filter(([, item]) => item.inCommand !== false
                    && ((item.tokens || [item.token]).map(String).includes(tokenText)));
                const hasAutoLiteral = groupRefs.some(([, item]) => item.placeholderMode === 'auto_match'
                    && (item.placeholderChoices || []).some((choice) => choice && choice !== '__EMPTY__' && command.includes(tokenText + String(choice))));
                if (hasAutoLiteral && ref.placeholderMode === 'auto_match') {
                    // The auto suffix is already present literally in the command.
                } else if (hasAutoLiteral) {
                    command = command.split(tokenText).join(String(value));
                } else {
                    const shared = (tokenRefCount.get(tokenText) || 1) > 1;
                    command = shared
                        ? command.replace(tokenText, String(value))
                        : command.split(tokenText).join(String(value));
                }
            }
            command = command.split(`[${name}]`).join(String(value));
            if (value !== '' && value !== undefined && value !== null) {
                task.placeholders = { ...(task.placeholders || {}), [name]: String(value) };
            }
            continue;
        }
        const outputs = outputsOf(ref.extractorTaskKey);
        value = outputs[ref.outputKey] !== undefined ? outputs[ref.outputKey] : (outputs[name] ?? '');
        if (ref.inputTemplate) {
            const cacheKey = `${ref.extractorTaskKey}|${ref.outputKey}|${ref.inputTemplate}`;
            if (!splitCache.has(cacheKey)) {
                const group = Object.fromEntries(Object.entries(task.dynamicValues || {})
                    .filter(([, item]) => item.extractorTaskKey === ref.extractorTaskKey
                        && item.outputKey === ref.outputKey
                        && item.inputTemplate === ref.inputTemplate));
                splitCache.set(cacheKey, splitDynamicValue(ref.inputTemplate, value, group));
            }
            const split = splitCache.get(cacheKey);
            if (split && Object.prototype.hasOwnProperty.call(split, name)) {
                value = split[name];
            }
            // The source value may be a complete path while the target template
            // appends a literal suffix again (for example .sam -> [p_1].sam).
            // Strip the template suffix so the placeholder is a prefix, not a
            // second copy of the extension.
            const templateText = String(ref.inputTemplate);
            const tokenIndex = templateText.indexOf(`[${name}]`);
            if (tokenIndex >= 0) {
                const suffix = templateText.slice(tokenIndex + name.length + 2);
                if (suffix && !suffix.includes('[') && String(value).endsWith(suffix)) {
                    value = String(value).slice(0, -suffix.length);
                }
            }
        }
        if (path.isAbsolute(String(value))) value = path.basename(String(value));
        const tokenList = Array.isArray(ref.tokens) && ref.tokens.length > 0 ? ref.tokens : [ref.token];
        for (const tokenText of tokenList) {
            if (!tokenText) continue;
            command = command.split(String(tokenText)).join(String(value));
        }
        command = command.split(`[${name}]`).join(String(value));
        if (value !== '' && value !== undefined && value !== null) {
            task.placeholders = { ...(task.placeholders || {}), [name]: String(value) };
        }
    }
    task.command = command;
    // 防御性修复：模板里已经带扩展名，占位符值又自带同名扩展名时，避免 .gtf.gtf 这类重复后缀
    task.command = task.command.replace(
        /(\.(?:gtf|gff3?|fasta?|fa|fna|bam|sam))(?:\1)+/gi,
        '$1'
    );

    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    for (const ref of task.dynamicLinks || []) {
        const outputs = outputsOf(ref.extractorTaskKey);
        const value = outputs[ref.outputKey];
        if (!value) continue;
        let target = String(value);
        if (!path.isAbsolute(target)) {
            const sourceTask = (sample.tasks || []).find((item) => item.taskKey === ref.extractorTaskKey);
            if (sourceTask) target = path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName, target);
        }
        if (!fs.existsSync(target)) {
            const sourceTask = (sample.tasks || []).find((item) => item.taskKey === ref.extractorTaskKey);
            const sourceDir = sourceTask ? taskPaths(ctx.runRoot, sample, sourceTask).dir : '';
            const found = findLatestFileBySuffix(sourceDir, path.basename(target))
                || findFileInTaskChain(ctx, sample, sourceTask, path.basename(target));
            if (found) target = found;
        }
        if (!fs.existsSync(target)) continue;
        try { ensureSymlink(path.join(paths.dir, path.basename(target)), target); } catch { /* ignore */ }
    }
}

function extractorPathMatcher(pattern) {
    const source = String(pattern || '*').trim() || '*';
    return new RegExp(`^${escapeRegExp(source).replace(/\\\*/g, '.*').replace(/\\\?/g, '.')}$`, 'i');
}

function findMatchingPaths(dir, matcher, wantDirectory = false, depth = 0) {    if (!dir || !fs.existsSync(dir) || depth > 2) return [];
    let result = [];
    try {
        const entries = fs.readdirSync(dir, { withFileTypes: true });
        for (const entry of entries) {
            if (String(entry.name || '').startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (wantDirectory ? entry.isDirectory() : entry.isFile()) {
                if (matcher.test(entry.name)) result.push(full);
                continue;
            }
            if (entry.isDirectory() && depth < 2) {
                result = result.concat(findMatchingPaths(full, matcher, wantDirectory, depth + 1));
            }
        }
    } catch {
        return [];
    }
    return result.sort((a, b) => a.localeCompare(b));
}

function findLatestFileBySuffix(dir, suffix, depth = 0) {    if (!dir || !suffix || !fs.existsSync(dir) || depth > 4) return '';
    let best = null;
    try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            if (String(entry.name || '').startsWith('.')) continue;
            const full = path.join(dir, entry.name);
            if (entry.isFile() && entry.name.endsWith(suffix)) {
                const stat = fs.statSync(full);
                if (!best || stat.mtimeMs > best.mtimeMs) best = { path: full, mtimeMs: stat.mtimeMs };
            } else if (entry.isDirectory() && depth < 4) {
                const found = findLatestFileBySuffix(full, suffix, depth + 1);
                if (found) {
                    const stat = fs.statSync(found);
                    if (!best || stat.mtimeMs > best.mtimeMs) best = { path: found, mtimeMs: stat.mtimeMs };
                }
            }
        }
    } catch {
        return '';
    }
    return best?.path || '';
}

function findFileInTaskChain(ctx, sample, task, fileName, seen = new Set()) {
    if (!ctx || !sample || !task || !fileName || seen.has(task.taskKey)) return '';
    seen.add(task.taskKey);
    const dir = taskPaths(ctx.runRoot, sample, task).dir;
    const direct = path.join(dir, fileName);
    if (fs.existsSync(direct)) return direct;
    for (const depKey of task.dependsOn || []) {
        const dep = (sample.tasks || []).find((item) => item.taskKey === depKey);
        const found = findFileInTaskChain(ctx, sample, dep, fileName, seen);
        if (found) return found;
    }
    return '';
}

function applyTypedExtractorOutputs(task, outputs, sourceDir) {
    const outputList = Array.isArray(task.outputList) ? task.outputList : [];
    const patternByOutput = new Map();
    const orderedPatterns = [];
    for (const branch of task.extractorConfig?.branches || []) {
        for (const extraction of branch.extractions || []) {
            const patterns = Array.isArray(extraction.filePatterns)
                ? extraction.filePatterns
                : (extraction.filePattern ? [extraction.filePattern] : []);
            const firstPattern = patterns[0] || '';
            if (firstPattern) orderedPatterns.push(firstPattern);
            for (const judgment of extraction.judgments || []) {
                const key = String(judgment.outputParamId || '');
                if (key && firstPattern && !patternByOutput.has(key)) {
                    patternByOutput.set(key, firstPattern);
                }
            }
        }
    }
    let filePatternIndex = 0;
    for (const output of outputList) {
        const shape = String(output.shape || '');
        if (shape !== 'file' && shape !== 'dir') continue;
        const key = String(output.slotId || output.name || '');
        if (!key || !sourceDir || !fs.existsSync(sourceDir)) continue;
        const pattern = output.extract?.pattern || patternByOutput.get(key) || orderedPatterns[filePatternIndex] || '*';
        if (shape === 'file') filePatternIndex += 1;
        const matcher = extractorPathMatcher(pattern);
        const entries = findMatchingPaths(sourceDir, matcher, shape === 'dir');
        outputs[key] = entries[0] || '';
    }
}

async function executeFileExtractorTask(ctx, sample, task, taskState) {
    const config = task.extractorConfig || {};
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName)
        : '';
    let baseDir = sourceDir;
    const sourceValue = String(task.sourceValue || '');
    if (sourceValue && fs.existsSync(sourceValue) && fs.statSync(sourceValue).isDirectory()) {
        baseDir = sourceValue;
    }
    const pattern = String(config.pattern || '*').trim() || '*';
    const matcher = extractorPathMatcher(pattern);
    const files = findMatchingPaths(baseDir, matcher, false);
    const outputList = Array.isArray(task.outputList) ? task.outputList : [];
    const limit = Math.min(outputList.length, Math.max(1, Number(config.limit) || outputList.length || 1));
    const outputs = {};
    outputList.forEach((output, index) => {
        const key = String(output.slotId || output.name || '');
        if (!key) return;
        outputs[key] = index < limit && files[index] ? files[index] : '';
    });
    writeJsonAtomic(paths.meta('outputs.json'), outputs);
    taskState.status = 'completed';
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = null;
    taskState.outputs = outputs;
    taskState.branchValue = '';
    taskState.decision = {
        kind: 'file_extractor',
        sourceDir: baseDir,
        pattern,
        limit,
        files,
        outputs: Object.fromEntries(
            Object.entries(outputs).map(([key, value]) => [key, String(value || '')])
        ),
    };
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    writeTaskStepFiles(ctx, sample, task, taskState);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `file extractor completed ${sample.sampleKey}/${task.taskKey} files=${files.length}`);
    return 'completed';
}

async function executeOutputTask(ctx, sample, task, taskState) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    try {
        const depStatuses = (task.dependsOn || []).map((key) => ctx.state.samples?.[sample.sampleKey]?.tasks?.[key]?.status);
        const liveLinks = [];
        let skippedLinks = 0;
        for (const link of task.links || []) {
            const rawTarget = String(link.target || '');
            const target = path.isAbsolute(rawTarget) ? rawTarget : path.join(ctx.runRoot, rawTarget);
            const targetDir = path.dirname(target);
            const prefix = path.basename(target);
            const prefixExists = fs.existsSync(targetDir)
                && fs.readdirSync(targetDir).some((name) => name === prefix || name.startsWith(`${prefix}.`));
            if (pathExists(target) || prefixExists) {
                liveLinks.push(link);
            } else if (depStatuses.includes('skipped')) {
                skippedLinks += 1;
            } else {
                liveLinks.push(link);
            }
        }
        if (liveLinks.length === 0 && skippedLinks > 0) {
            fs.rmSync(paths.dir, { recursive: true, force: true });
            fs.mkdirSync(paths.dir, { recursive: true });
            taskState.status = 'skipped';
            taskState.startedAt = Date.now();
            taskState.finishedAt = taskState.startedAt;
            taskState.exitCode = 0;
            taskState.error = null;
            taskState.outputs = {};
            writeJsonAtomic(paths.status, taskState);
            writeTaskStepFiles(ctx, sample, task, taskState);
            saveState(ctx.stateFile, ctx.state);
            appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task output skipped ${sample.sampleKey}/${task.taskKey}`);
            return 'skipped';
        }
        fs.rmSync(paths.dir, { recursive: true, force: true });
        fs.mkdirSync(paths.dir, { recursive: true });
        prepareTaskFiles(ctx, sample, { ...task, links: liveLinks }, null);
        const outputs = {};
        for (const link of liveLinks) {
            const rawTarget = String(link.target || '');
            outputs[link.name] = rawTarget
                ? (path.isAbsolute(rawTarget) ? rawTarget : path.join(ctx.runRoot, rawTarget))
                : '';
        }
        taskState.status = 'completed';
        taskState.startedAt = Date.now();
        taskState.finishedAt = taskState.startedAt;
        taskState.exitCode = 0;
        taskState.error = null;
        taskState.outputs = outputs;
        writeJsonAtomic(paths.meta('outputs.json'), outputs);
        writeJsonAtomic(paths.status, taskState);
        writeTaskStepFiles(ctx, sample, task, taskState);
        saveState(ctx.stateFile, ctx.state);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task output linked ${sample.sampleKey}/${task.taskKey} files=${Object.keys(outputs).length}`);
        return 'completed';
    } catch (error) {
        taskState.status = 'failed';
        taskState.startedAt = taskState.startedAt || Date.now();
        taskState.finishedAt = Date.now();
        taskState.error = error.message || 'output link failed';
        writeJsonAtomic(paths.status, taskState);
        writeTaskStepFiles(ctx, sample, task, taskState);
        saveState(ctx.stateFile, ctx.state);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task output failed ${sample.sampleKey}/${task.taskKey}: ${taskState.error}`);
        return 'failed';
    }
}

async function executeExtractorTask(ctx, sample, task, taskState, taskByNodeId) {
    const config = task.extractorConfig || {};
    if (String(config.mode || '') === 'file') {
        return executeFileExtractorTask(ctx, sample, task, taskState);
    }
    const text = extractorSourceText(ctx, sample, task, taskByNodeId);
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName)
        : '';
    const outputs = extractorOutputs(task, text, sourceDir, (branch) => extractorSourceText(ctx, sample, task, taskByNodeId, branch));
    applyTypedExtractorOutputs(task, outputs, sourceDir);
    const typedOutputs = (task.outputList || []).filter((output) => ['file', 'dir'].includes(String(output.shape || '')));
    const missingTyped = typedOutputs.filter((output) => !outputs[String(output.slotId || output.name || '')]);
    if (typedOutputs.length > 0 && missingTyped.length === typedOutputs.length) {
        const paths = taskPaths(ctx.runRoot, sample, task);
        fs.mkdirSync(paths.dir, { recursive: true });
        const patterns = [];
        for (const branch of task.extractorConfig?.branches || []) {
            for (const extraction of branch.extractions || []) {
                patterns.push(...(extraction.filePatterns || [extraction.filePattern || '*']));
            }
        }
        taskState.status = 'failed';
        taskState.startedAt = Date.now();
        taskState.finishedAt = Date.now();
        taskState.error = `文件提取未匹配到文件：${[...new Set(patterns)].join(', ')}`;
        writeJsonAtomic(paths.meta('outputs.json'), {});
        writeJsonAtomic(paths.status, taskState);
        saveState(ctx.stateFile, ctx.state);
        writeTaskStepFiles(ctx, sample, task, taskState);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `extractor failed ${sample.sampleKey}/${task.taskKey}: ${taskState.error}`);
        return 'failed';
    }
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    const branch = Array.isArray(task.extractorConfig?.branches) ? task.extractorConfig.branches[0] : null;
    const fileMode = String(branch?.fileMode || task.fileMode || 'content');
    for (const [key, rawValue] of Object.entries(outputs)) {
        const value = String(rawValue || '');
        if (!value) continue;
        const candidate = path.isAbsolute(value) ? value : (sourceDir ? path.join(sourceDir, value) : '');
        if (candidate && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            if (fileMode === 'read') {
                outputs[key] = candidate;
            } else {
                try { ensureSymlink(path.join(paths.dir, path.basename(value)), candidate); } catch { /* ignore */ }
            }
        }
    }
    writeJsonAtomic(paths.meta('outputs.json'), outputs);
    taskState.status = 'completed';
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = null;
    taskState.outputs = outputs;
    taskState.branchValue = text.trim();
    taskState.decision = {
        kind: 'extractor',
        sourceKey: String(task.extractorConfig?.sourceKey || 'stdout'),
        sourcePreview: String(text || '').trim().slice(0, 500),
        outputCount: Object.keys(outputs).length,
        outputs: Object.fromEntries(
            Object.entries(outputs).slice(0, 20).map(([key, value]) => [key, String(value || '').slice(0, 300)])
        ),
    };
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    writeTaskStepFiles(ctx, sample, task, taskState);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `extractor completed ${sample.sampleKey}/${task.taskKey}`);
    return 'completed';
}

async function executeBranchTask(ctx, sample, task, taskState) {
    const config = task.branchConfig || {};
    const branches = Array.isArray(config.branches) ? config.branches : [];
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask ? taskPaths(ctx.runRoot, sample, sourceTask).dir : '';
    const rules = [];
    for (const branch of branches) {
        const extraction = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
        const branchSourceKey = String(branch?.sourceKey || config.sourceKey || 'stdout');
        const directoryInfo = branchSourceKey === 'directory'
            ? directorySelection(sourceDir, extraction)
            : null;
        const branchValue = directoryInfo
            ? directoryInfo.value
            : readBranchValue(ctx, sample, task, branch);
        const directoryCount = directoryInfo
            ? directoryInfo.count
            : (branchSourceKey === 'directory' ? String(branchValue).split(/\r?\n/).filter(Boolean).length : 0);
        const judgments = Array.isArray(extraction?.judgments) ? extraction.judgments : [];
        for (const judgment of judgments) {
            rules.push({
                branch,
                extraction,
                judgment,
                value: branchValue,
                directoryCount,
                isDirectory: !!directoryInfo,
                directoryInfo,
                sourceKey: branchSourceKey,
            });
        }
    }
    let matchedRule = null;
    for (const rule of rules) {
        if (branchJudgment(rule.value, rule.judgment, rule.directoryCount, rule.isDirectory, rule.directoryInfo)) {
            matchedRule = rule;
            break;
        }
    }
    const selectedRule = matchedRule || rules[0] || null;
    const value = selectedRule ? selectedRule.value : '';
    const branchNo = matchedRule ? rules.indexOf(matchedRule) + 1 : 1;
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    const outputs = {};
    for (const [key, rawValue] of Object.entries(task.directOutputs || {})) {
        const outputValue = String(rawValue || '');
        if (!outputValue) {
            outputs[key] = '';
            continue;
        }
        let target = outputValue;
        if (!path.isAbsolute(target) && task.sourceTaskKey) {
            if (sourceDir) {
                const candidate = path.join(sourceDir, target);
                if (fs.existsSync(candidate)) target = candidate;
            }
        }
        outputs[key] = target;
    }
    writeJsonAtomic(paths.meta('outputs.json'), outputs);
    taskState.status = 'completed';
    taskState.branchNo = branchNo;
    taskState.branchValue = value;
    taskState.outputs = outputs;
    const matchedJudgment = matchedRule?.judgment || null;
    taskState.decision = {
        kind: 'branch',
        sourceKey: String(selectedRule?.sourceKey || config.sourceKey || ''),
        value: String(value || '').slice(0, 2000),
        branchNo,
        matched: !!matchedRule,
        totalJudgments: rules.length,
        judgment: matchedJudgment ? {
            mode: String(matchedJudgment.mode || ''),
            expr: String(matchedJudgment.expr || ''),
            value: String(matchedJudgment.value || ''),
            note: String(matchedJudgment.note || ''),
        } : null,
    };
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = null;
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    writeTaskStepFiles(ctx, sample, task, taskState);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `branch selected ${sample.sampleKey}/${task.taskKey} branch=${branchNo}`);
    return 'completed';
}

async function executeMergeTask(ctx, sample, task, taskState) {
    const mergeKeys = (Array.isArray(task.mergeKeys) && task.mergeKeys.length > 0)
        ? task.mergeKeys
        : (task.mergeKey ? [task.mergeKey] : []);
    let active = true;
    if (mergeKeys.length > 0) {
        active = mergeKeys.some((key) => {
            const [splitNodeId, branchNo] = String(key).split(':');
            const branchTask = (sample.tasks || []).find((item) => item.kind === 'branch' && item.nodeId === splitNodeId);
            const branchState = branchTask ? ctx.state.samples?.[sample.sampleKey]?.tasks?.[branchTask.taskKey] : null;
            return !!branchState && Number(branchState.branchNo) === Number(branchNo);
        });
    }
    taskState.status = active ? 'completed' : 'skipped';
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = active ? null : '分支未选中，汇合跳过';
    const paths = taskPaths(ctx.runRoot, sample, task);
    fs.mkdirSync(paths.dir, { recursive: true });
    const outputs = {};
    let selectedBranchNo = 0;
    let selectedValue = '';
    if (active) {
        for (const detail of task.mergeIncoming || []) {
            const [splitNodeId, branchNo] = String(detail.branchKey || '').split(':');
            const branchTask = (sample.tasks || []).find((item) => item.kind === 'branch' && item.nodeId === splitNodeId);
            const branchState = branchTask ? ctx.state.samples?.[sample.sampleKey]?.tasks?.[branchTask.taskKey] : null;
            if (detail.branchKey && (!branchState || Number(branchState.branchNo) !== Number(branchNo))) continue;
            if (branchState && Number(branchState.branchNo) === Number(branchNo)) {
                selectedBranchNo = Number(branchState.branchNo) || 0;
                selectedValue = String(branchState.branchValue || detail.sourceValue || '');
            }
            let value = String(detail.sourceValue || '');
            const sourceTask = detail.sourceTaskKey
                ? (sample.tasks || []).find((item) => item.taskKey === detail.sourceTaskKey)
                : null;
            if (!detail.branchKey && sourceTask) {
                const sourceState = ctx.state.samples?.[sample.sampleKey]?.tasks?.[sourceTask.taskKey];
                if (!sourceState || sourceState.status !== 'completed') continue;
                const sourceDir = taskPaths(ctx.runRoot, sample, sourceTask).dir;
                const dynamicEntry = Object.entries(sourceTask.dynamicValues || {})
                    .find(([, ref]) => ref?.token && value.includes(ref.token));
                if (dynamicEntry) {
                    const [name, ref] = dynamicEntry;
                    const extractorOutputs = readExtractorOutputs(ctx, sample, ref.extractorTaskKey);
                    const raw = extractorOutputs[ref.outputKey] ?? extractorOutputs[name] ?? '';
                    if (raw) {
                        const group = Object.fromEntries(Object.entries(sourceTask.dynamicValues || {})
                            .filter(([, item]) => item.extractorTaskKey === ref.extractorTaskKey
                                && item.outputKey === ref.outputKey
                                && item.inputTemplate === ref.inputTemplate));
                        const split = ref.inputTemplate ? splitDynamicValue(ref.inputTemplate, raw, group) : null;
                        const replaced = split?.[name] ?? raw;
                        value = value.split(String(ref.token)).join(String(replaced));
                    }
                }
                if (/\[__EXTRACTOR_[^\]]+\]/.test(value)) {
                    const suffix = value.replace(/\[__EXTRACTOR_[^\]]+\]/, '');
                    const sampleRoot = path.join(ctx.runRoot, 'samples', sample.dirName);
                    value = findLatestFileBySuffix(sourceDir, suffix)
                        || findLatestFileBySuffix(sampleRoot, suffix)
                        || '';
                }
                if (value && !path.isAbsolute(value) && sourceDir) {
                    const candidate = path.join(sourceDir, value);
                    if (fs.existsSync(candidate)) value = candidate;
                    if (!path.isAbsolute(String(value))) {
                        const found = findLatestFileBySuffix(sourceDir, path.basename(String(value)));
                        if (found) value = found;
                    }
                }
                if (!value) continue;
                selectedValue = value;
            } else if (value && !path.isAbsolute(value) && detail.sourceTaskKey) {
                const sourceDirTask = sourceTask || (sample.tasks || []).find((item) => item.taskKey === detail.sourceTaskKey);
                if (sourceDirTask) {
                    const sourceDataDir = taskPaths(ctx.runRoot, sample, sourceDirTask).dir;
                    const candidate = path.join(sourceDataDir, String(value).replace(/^\.\//, ''));
                    if (fs.existsSync(candidate)) value = candidate;
                    else {
                        const found = findLatestFileBySuffix(sourceDataDir, path.basename(String(value)));
                        if (found) value = found;
                    }
                }
            }
            if (detail.outputKey) outputs[detail.outputKey] = value;
        }
    }
    for (const value of Object.values(outputs)) {
        if (!value || !path.isAbsolute(String(value)) || !fs.existsSync(String(value)) || !fs.statSync(String(value)).isFile()) continue;
        try { ensureSymlink(path.join(paths.dir, path.basename(String(value))), String(value)); } catch { /* ignore */ }
    }
    writeJsonAtomic(paths.meta('outputs.json'), outputs);
    taskState.outputs = outputs;
    taskState.decision = {
        kind: 'merge',
        active,
        branchNo: selectedBranchNo,
        value: selectedValue.slice(0, 1000),
        incomingCount: Array.isArray(task.mergeIncoming) ? task.mergeIncoming.length : 0,
    };
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    writeTaskStepFiles(ctx, sample, task, taskState);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `merge ${active ? 'completed' : 'skipped'} ${sample.sampleKey}/${task.taskKey}`);
    return taskState.status;
}

function isTaskPidAlive(pid) {
    const value = Number(pid);
    if (!value || value <= 0) return false;
    try { process.kill(value, 0); return true; } catch { return false; }
}

async function acquireTaskRunLock(ctx, sample, task) {
    const lockDir = path.join(ctx.runRoot, '.task-locks');
    fs.mkdirSync(lockDir, { recursive: true });
    const lockFile = path.join(lockDir, `${sample.sampleKey}__${task.taskKey.replace(/[^a-zA-Z0-9_.-]/g, '_')}.json`);
    while (!ctx.cancelled && !ctx.cancelledSamples?.has(sample.sampleKey)) {
        try {
            const fd = fs.openSync(lockFile, 'wx');
            fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now(), sampleKey: sample.sampleKey, taskKey: task.taskKey }));
            fs.closeSync(fd);
            return async () => { try { fs.unlinkSync(lockFile); } catch { /* ignore */ } };
        } catch (error) {
            if (error.code !== 'EEXIST') return null;
            let owner = null;
            try { owner = JSON.parse(fs.readFileSync(lockFile, 'utf8')); } catch { /* ignore */ }
            const ownerPid = Number(owner?.pid) || 0;
            if (!ownerPid || ownerPid === process.pid || !isTaskPidAlive(ownerPid)) {
                try { fs.unlinkSync(lockFile); } catch { /* ignore */ }
                continue;
            }
            await new Promise((resolve) => setTimeout(resolve, 300));
        }
    }
    return null;
}

const REFERENCE_METADATA_FILES = new Set([
    'status.json', 'step.json', 'inputs.json', 'outputs.json', 'decision.json',
    'cmd.sh', 'stdout.log', 'stderr.log', 'logs.json', 'placeholders.json',
    'children.json', 'flow.json', 'inputs.lock.json',
]);

function linkReferenceDirectory(ctx, sample, task, referenceSampleKey, referenceTaskKey) {
    const sourceSamplePlan = (ctx.plan.samples || []).find((item) => item.sampleKey === referenceSampleKey);
    const sourceTaskPlan = (sourceSamplePlan?.tasks || []).find((item) => item.taskKey === referenceTaskKey);
    if (!sourceSamplePlan || !sourceTaskPlan) return false;
    const sourceDir = taskPaths(ctx.runRoot, sourceSamplePlan, sourceTaskPlan).dir;
    if (!fs.existsSync(sourceDir)) return false;
    const targetDir = taskPaths(ctx.runRoot, sample, task).dir;
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    const names = fs.readdirSync(sourceDir);
    for (const name of names) {
        if (REFERENCE_METADATA_FILES.has(name)) continue;
        ensureSymlink(path.join(targetDir, name), path.join(sourceDir, name));
    }
    return true;
}

function linkCommandOutputs(ctx, sample, task) {
    const paths = taskPaths(ctx.runRoot, sample, task);
    const placeholders = task.placeholders || {};
    for (const output of task.outputList || []) {
        let rendered = String(output?.value?.text || '');
        for (const [name, value] of Object.entries(placeholders)) {
            rendered = rendered.split(`[${name}]`).join(String(value ?? ''));
        }
        if (!rendered || /\[[A-Za-z0-9_]+\]/.test(rendered)) continue;
        const target = path.isAbsolute(rendered) ? rendered : path.join(paths.dir, rendered);
        if (!fs.existsSync(target) || !fs.statSync(target).isFile()) continue;
        try {
            ensureSymlink(path.join(paths.dir, path.basename(target)), target);
        } catch { /* ignore */ }
    }
}

async function executeTask(ctx, sample, task, taskState, taskByNodeId) {
    if (task.kind === 'flow') return 'completed';
    taskState.stepHash = String(task.stepHash || '');
    try {
        taskState.inputHash = await computeTaskInputHash(ctx, sample, task);
    } catch {
        taskState.inputHash = '';
    }
    if (task.kind === 'reference') {
        const referenceSampleKey = String(task.referenceSampleKey || '');
        const referenceTaskKey = String(task.referenceTaskKey || '');
        if (!referenceSampleKey || !referenceTaskKey) {
            taskState.status = 'failed';
            taskState.finishedAt = Date.now();
            taskState.error = '参考步骤信息缺失';
            saveState(ctx.stateFile, ctx.state);
            return 'failed';
        }
        taskState.status = 'running';
        taskState.startedAt = Date.now();
        taskState.error = null;
        saveState(ctx.stateFile, ctx.state);
        while (true) {
            if (ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
                taskState.status = 'canceled';
                taskState.finishedAt = Date.now();
                taskState.error = 'Cancelled';
                saveState(ctx.stateFile, ctx.state);
                return 'canceled';
            }
            const referenceTask = ctx.state.samples?.[referenceSampleKey]?.tasks?.[referenceTaskKey];
            const referenceStatus = referenceTask?.status;
            if (referenceStatus === 'completed' || referenceStatus === 'skipped') {
                try {
                    if (!linkReferenceDirectory(ctx, sample, task, referenceSampleKey, referenceTaskKey)) {
                        throw new Error('参考步骤目录不存在');
                    }
                } catch (error) {
                    taskState.status = 'failed';
                    taskState.finishedAt = Date.now();
                    taskState.error = error.message || '参考步骤目录链接失败';
                    writeJsonAtomic(taskPaths(ctx.runRoot, sample, task).status, taskState);
                    saveState(ctx.stateFile, ctx.state);
                    return 'failed';
                }
                taskState.status = 'completed';
                taskState.finishedAt = Date.now();
                taskState.error = null;
                writeJsonAtomic(taskPaths(ctx.runRoot, sample, task).status, taskState);
                writeTaskStepFiles(ctx, sample, task, taskState);
                saveState(ctx.stateFile, ctx.state);
                appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task reference linked ${sample.sampleKey}/${task.taskKey} -> ${referenceSampleKey}/${referenceTaskKey}`);
                return 'completed';
            }
            if (referenceStatus === 'failed' || referenceStatus === 'canceled') {
                taskState.status = 'failed';
                taskState.finishedAt = Date.now();
                taskState.error = `参考步骤 ${referenceSampleKey}/${referenceTaskKey} 未完成`;
                saveState(ctx.stateFile, ctx.state);
                return 'failed';
            }
            await new Promise((resolve) => setTimeout(resolve, 500));
        }
    }
    if (task.kind === 'merge') return executeMergeTask(ctx, sample, task, taskState);
    if (task.kind === 'branch') return executeBranchTask(ctx, sample, task, taskState);
    if (task.kind === 'extractor') return executeExtractorTask(ctx, sample, task, taskState, taskByNodeId);
    if (task.kind === 'output') return executeOutputTask(ctx, sample, task, taskState);
    if (task.kind === 'cleanup') return executeCleanupTask(ctx, sample, task, taskState);
    if (ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) return 'canceled';
    const releaseTaskLock = await acquireTaskRunLock(ctx, sample, task);
    if (!releaseTaskLock) return 'canceled';
    const runToken = `${Date.now()}_${Math.random().toString(16).slice(2)}`;
    try {
    taskState.runToken = runToken;
    const taskDir = taskPaths(ctx.runRoot, sample, task).dir;
    const samplesRoot = path.join(ctx.runRoot, 'samples');
    if (taskDir.startsWith(`${samplesRoot}${path.sep}`)) {
        fs.rmSync(taskDir, { recursive: true, force: true });
        fs.mkdirSync(taskDir, { recursive: true });
    }
    applyDynamicInputs(ctx, sample, task, taskByNodeId);
    const paths = prepareTaskFiles(ctx, sample, task, taskByNodeId);
    writeTaskScript(paths.taskDir, task.command);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task links ready ${sample.sampleKey}/${task.taskKey}`);
    taskState.status = 'running';
    taskState.attempt = Number(taskState.attempt || 0) + 1;
    taskState.pid = null;
    taskState.startedAt = Date.now();
    taskState.exitCode = null;
    taskState.error = null;
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task start ${sample.sampleKey}/${task.taskKey}`);
    let result;
    if (ctx.slurmManager) {
        result = Number(task.gpu) > 0
            ? await ctx.slurmManager.runGpuTask(ctx, sample, task, taskState, paths)
            : await ctx.slurmManager.runTask(ctx, sample, task, taskState, paths);
        taskState.pid = result.pid || null;
        writeJsonAtomic(paths.status, taskState);
        saveState(ctx.stateFile, ctx.state);
    } else {
        result = await runCommand({
            command: task.command,
            cwd: paths.dir,
            stdoutPath: paths.stdout,
            stderrPath: paths.stderr,
            env: {
                BIOSLURM_RUN_ID: ctx.plan.runId,
                BIOSLURM_SAMPLE: sample.dirName,
                BIOSLURM_TASK: task.taskKey,
            },
            onChild: (child) => {
                ctx.children.set(task.taskKey, child);
                taskState.pid = child.pid || null;
                writeJsonAtomic(paths.status, taskState);
                saveState(ctx.stateFile, ctx.state);
            },
        });
        ctx.children.delete(task.taskKey);
    }
    if (ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) {
        taskState.status = 'canceled';
        taskState.finishedAt = Date.now();
        taskState.error = 'Cancelled';
        writeJsonAtomic(paths.status, taskState);
        saveState(ctx.stateFile, ctx.state);
        return 'canceled';
    }
    taskState.exitCode = result.exitCode;
    taskState.finishedAt = Date.now();
    taskState.error = result.error;
    if (taskState.error && result.exitCode !== 0) {
        const stderrTail = readTextTail(paths.stderr);
        if (stderrTail) taskState.error = `${taskState.error}\n${stderrTail}`.slice(0, 4000);
    }
    taskState.status = result.exitCode === 0 ? 'completed' : 'failed';
    if (taskState.status === 'completed') linkCommandOutputs(ctx, sample, task);
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    writeTaskStepFiles(ctx, sample, task, taskState);
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task ${taskState.status} ${sample.sampleKey}/${task.taskKey} exit=${result.exitCode}`);
    return taskState.status;
    } finally {
        await releaseTaskLock();
    }
}

function invalidateCrossSampleReferences(ctx, sourceSampleKey, sourceTaskKeys) {
    const keys = sourceTaskKeys instanceof Set ? sourceTaskKeys : new Set(sourceTaskKeys || []);
    if (keys.size === 0) return;
    const changedSamples = new Set();
    for (const sample of ctx.plan.samples || []) {
        if (sample.sampleKey === sourceSampleKey) continue;
        const sampleState = ctx.state.samples?.[sample.sampleKey];
        if (!sampleState) continue;
        for (const task of sample.tasks || []) {
            if (task.kind !== 'reference') continue;
            if (String(task.referenceSampleKey || '') !== sourceSampleKey) continue;
            if (!keys.has(String(task.referenceTaskKey || ''))) continue;
            const taskState = sampleState.tasks?.[task.taskKey];
            if (!taskState || taskState.status === 'completed' || taskState.status === 'skipped') continue;
            if (!['pending', 'running'].includes(taskState.status)) continue;
            resetPendingTask(taskState, true);
            taskState.error = '上游参考步骤正在重新执行';
            for (const key of downstreamTaskKeys(sample, task.taskKey)) {
                const state = sampleState.tasks?.[key];
                if (!state || state.status === 'completed' || state.status === 'skipped') continue;
                const child = ctx.children.get(key);
                if (child) {
                    killTaskGroup(child);
                    ctx.children.delete(key);
                }
                resetPendingTask(state, true);
            }
            sampleState.status = 'pending';
            sampleState.startedAt = null;
            sampleState.finishedAt = null;
            sampleState.error = null;
            changedSamples.add(sample.sampleKey);
        }
    }
    if (changedSamples.size > 0) {
        ctx.state.status = 'running';
        ctx.state.finishedAt = null;
        ctx.state.error = null;
        saveState(ctx.stateFile, ctx.state);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `cross-sample references invalidated: source=${sourceSampleKey} samples=${[...changedSamples].join(',')}`);
    }
}

function checkReferenceDirectories(ctx) {
    let changed = false;
    for (const sample of ctx.plan.samples || []) {
        const sampleState = ctx.state.samples?.[sample.sampleKey];
        if (!sampleState) continue;
        for (const task of sample.tasks || []) {
            if (task.kind !== 'reference') continue;
            const taskState = sampleState.tasks?.[task.taskKey];
            if (!taskState || !['completed', 'skipped'].includes(taskState.status)) continue;
            let broken = false;
            try {
                const dir = taskPaths(ctx.runRoot, sample, task).dir;
                if (!fs.existsSync(dir)) broken = true;
                else {
                    for (const name of fs.readdirSync(dir)) {
                        if (REFERENCE_METADATA_FILES.has(name)) continue;
                        const entry = path.join(dir, name);
                        const stat = fs.lstatSync(entry);
                        if (!stat.isSymbolicLink() || !fs.existsSync(entry)) {
                            broken = true;
                            break;
                        }
                    }
                }
            } catch { broken = true; }
            const errorText = '参考目录软链接失效，请重跑该参考节点';
            if (broken && !taskState.referenceBroken) {
                taskState.referenceBroken = true;
                taskState.error = errorText;
                writeJsonAtomic(taskPaths(ctx.runRoot, sample, task).status, taskState);
                appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `reference link broken ${sample.sampleKey}/${task.taskKey}`);
                changed = true;
            } else if (!broken && taskState.referenceBroken) {
                taskState.referenceBroken = false;
                taskState.error = null;
                writeJsonAtomic(taskPaths(ctx.runRoot, sample, task).status, taskState);
                changed = true;
            }
        }
    }
    if (changed) saveState(ctx.stateFile, ctx.state);
}

function resetStaleReferenceTasks(ctx, sample, sampleState) {
    // 已完成任务保持完成；不因参考源状态变化自动重置。
    return new Set();
    const resetKeys = new Set();
    const sourceSamples = new Map((ctx.plan.samples || []).map((item) => [item.sampleKey, item]));
    for (const task of sample.tasks || []) {
        if (task.kind !== 'reference') continue;
        const taskState = sampleState.tasks?.[task.taskKey];
        if (!taskState || !['completed', 'skipped'].includes(taskState.status)) continue;
        const referenceSampleKey = String(task.referenceSampleKey || '');
        const referenceTaskKey = String(task.referenceTaskKey || '');
        if (!referenceSampleKey || !referenceTaskKey) continue;
        const sourceSample = sourceSamples.get(referenceSampleKey);
        const sourceTask = (sourceSample?.tasks || []).find((item) => item.taskKey === referenceTaskKey);
        const sourceState = ctx.state.samples?.[referenceSampleKey]?.tasks?.[referenceTaskKey];
        let ready = !!sourceState && ['completed', 'skipped'].includes(sourceState.status);
        if (ready && sourceTask && sourceSample) {
            try {
                const sourceDir = taskPaths(ctx.runRoot, sourceSample, sourceTask).dir;
                if (!fs.existsSync(sourceDir)) ready = false;
            } catch { ready = false; }
        }
        if (ready) continue;
        taskState.status = 'pending';
        taskState.pid = null;
        taskState.exitCode = null;
        taskState.startedAt = null;
        taskState.finishedAt = null;
        taskState.error = '参考步骤正在重新执行，等待其完成';
        resetKeys.add(task.taskKey);
        for (const key of downstreamTaskKeys(sample, task.taskKey)) {
            if (key === task.taskKey) continue;
            const child = ctx.children.get(key);
            if (child) {
                killTaskGroup(child);
                ctx.children.delete(key);
            }
            const state = sampleState.tasks?.[key];
            if (!state) continue;
            state.status = 'pending';
            state.pid = null;
            state.exitCode = null;
            state.startedAt = null;
            state.finishedAt = null;
            state.error = null;
            resetKeys.add(key);
        }
        sampleState.status = 'pending';
        sampleState.finishedAt = null;
        sampleState.error = null;
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `reference invalidated ${sample.sampleKey}/${task.taskKey} because ${referenceSampleKey}/${referenceTaskKey} is not ready`);
    }
    if (resetKeys.size > 0) saveState(ctx.stateFile, ctx.state);
    return resetKeys;
}

async function runSample(ctx, sample, taskByNodeId) {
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

    const tasks = sample.tasks || [];
    const legacy = !tasks.some((task) => Array.isArray(task.dependsOn));
    let completed = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'completed').map((task) => task.taskKey));
    let skipped = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'skipped').map((task) => task.taskKey));
    const running = new Map();
    let usedCpu = 0;
    let sampleFailed = false;
    const cpuLimit = Math.max(
        1,
        Number(ctx.sampleCpus) || Number(process.env.SLURM_CPUS_PER_TASK) || Number(process.env.BIOSLURM_SAMPLE_CPUS) || os.cpus().length || 1
    );
    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `sample ${sample.sampleKey} cpuLimit=${cpuLimit} tasks=${tasks.length}`);

    const depsOf = (task) => {
        if (legacy) {
            const index = tasks.findIndex((item) => item.taskKey === task.taskKey);
            return index > 0 ? [tasks[index - 1].taskKey] : [];
        }
        return Array.isArray(task.dependsOn) ? task.dependsOn : [];
    };

    while (true) {
        let budgetBlocked = false;
        if (running.size === 0 && ctx.restartSamples?.has(sample.sampleKey)) {
            ctx.restartSamples.delete(sample.sampleKey);
            sampleState.status = 'pending';
            sampleState.startedAt = null;
            sampleState.finishedAt = null;
            sampleState.error = null;
            saveState(ctx.stateFile, ctx.state);
            return;
        }
        if (ctx.cancelledSamples?.has(sample.sampleKey) || ctx.cancelled) {
            sampleState.status = 'canceled';
            sampleState.finishedAt = Date.now();
            saveState(ctx.stateFile, ctx.state);
            return;
        }

        const resetReferenceKeys = resetStaleReferenceTasks(ctx, sample, sampleState);
        for (const key of resetReferenceKeys) {
            completed.delete(key);
            skipped.delete(key);
        }
        updateFlowTasks(ctx, sample, sampleState);
        completed = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'completed').map((task) => task.taskKey));
        skipped = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'skipped').map((task) => task.taskKey));
        const taskScope = ctx.taskScope && ctx.taskScope.sampleKey === sample.sampleKey
            ? new Set(ctx.taskScope.keys)
            : null;
        // A pending cleanup task is intentional (flow rerun or downstream rerun)
        // even when the controller was restarted with an explicit task scope.
        if (taskScope) {
            for (const task of tasks) {
                if (task.kind !== 'cleanup') continue;
                if (sampleState.tasks?.[task.taskKey]?.status !== 'pending') continue;
                taskScope.add(task.taskKey);
                ctx.taskScope.keys.add(task.taskKey);
            }
        }
        const runnableTasks = taskScope
            ? tasks.filter((task) => task.kind !== 'flow' && taskScope.has(task.taskKey))
            : tasks;
        if (!sampleFailed) {
            for (const task of runnableTasks) {
                if (task.kind === 'flow') continue;
                if (completed.has(task.taskKey) || skipped.has(task.taskKey) || running.has(task.taskKey)) continue;
                const taskState = sampleState.tasks[task.taskKey];
                if (!taskState || taskState.status === 'canceled' || taskState.status === 'failed') continue;
                const deps = depsOf(task);
                if (!deps.every((key) => completed.has(key) || skipped.has(key))) continue;
                const gate = task.gate;
                if (gate) {
                    const branchState = sampleState.tasks[gate.branchTaskKey];
                    if (branchState?.status === 'completed' && Number(branchState.branchNo) !== Number(gate.branchNo)) {
                        taskState.status = 'skipped';
                        taskState.finishedAt = Date.now();
                        taskState.error = `分支未选中：${branchState.branchNo}`;
                        skipped.add(task.taskKey);
                        saveState(ctx.stateFile, ctx.state);
                        writeTaskStepFiles(ctx, sample, task, taskState);
                        continue;
                    }
                }
                if (task.kind !== 'merge' && task.kind !== 'cleanup' && deps.some((key) => skipped.has(key))) {
                    taskState.status = 'skipped';
                    taskState.finishedAt = Date.now();
                    taskState.error = '上游分支未选中';
                    skipped.add(task.taskKey);
                    saveState(ctx.stateFile, ctx.state);
                    writeTaskStepFiles(ctx, sample, task, taskState);
                    continue;
                }
                const cpu = Math.max(1, Number(task.cpu) || 1);
                if (running.size > 0 && usedCpu + cpu > cpuLimit) continue;
                const budget = ctx.runCpuBudget;
                const oversizeAlone = budget && budget.used === 0 && cpu > budget.total;
                if (budget && !oversizeAlone && budget.used + cpu > budget.total) {
                    budgetBlocked = true;
                    continue;
                }
                if (budget) budget.used += cpu;
                running.set(task.taskKey, executeTask(ctx, sample, task, taskState, taskByNodeId)
                    .then((status) => {
                        if (status === 'completed') completed.add(task.taskKey);
                        if (status === 'failed') sampleFailed = true;
                        return status;
                    })
                    .catch((error) => {
                        taskState.status = 'failed';
                        taskState.finishedAt = Date.now();
                        taskState.error = error.message || String(error);
                        sampleFailed = true;
                        saveState(ctx.stateFile, ctx.state);
                        return 'failed';
                    })
                    .finally(() => {
                        usedCpu -= cpu;
                        if (budget) budget.used -= cpu;
                        running.delete(task.taskKey);
                    }));
                usedCpu += cpu;
            }
        }

        if (running.size === 0 && budgetBlocked) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            continue;
        }

        if (running.size === 0) {
            updateFlowTasks(ctx, sample, sampleState);
            const unresolved = runnableTasks.filter((task) => task.kind !== 'flow' && !completed.has(task.taskKey)
                && !skipped.has(task.taskKey)
                && sampleState.tasks[task.taskKey]?.status !== 'canceled');
            if (sampleFailed) {
                sampleState.status = 'failed';
                sampleState.finishedAt = Date.now();
                sampleState.error = sampleState.error || '任务失败';
                saveState(ctx.stateFile, ctx.state);
                return;
            }
            if (unresolved.length > 0) {
                // 依赖环或依赖失败，避免死循环
                for (const task of unresolved) {
                    const taskState = sampleState.tasks[task.taskKey];
                    if (taskState && taskState.status === 'pending') {
                        taskState.status = 'failed';
                        taskState.error = '上游任务失败或依赖无法满足';
                        taskState.finishedAt = Date.now();
                    }
                }
                sampleState.status = 'failed';
                sampleState.finishedAt = Date.now();
                sampleState.error = '任务依赖无法满足';
                saveState(ctx.stateFile, ctx.state);
                return;
            }
            const outsidePending = !!taskScope && tasks.some((task) => task.kind !== 'flow'
                && !taskScope.has(task.taskKey)
                && ['pending', 'running', 'starting'].includes(sampleState.tasks?.[task.taskKey]?.status));
            const hasCanceled = tasks.some((task) => task.kind !== 'flow' && sampleState.tasks?.[task.taskKey]?.status === 'canceled');
            sampleState.status = outsidePending || hasCanceled ? 'canceled' : 'completed';
            sampleState.finishedAt = Date.now();
            saveState(ctx.stateFile, ctx.state);
            return;
        }

        await Promise.race(running.values());
    }
}

function resetPendingTask(taskState, pending) {
    if (!pending) return;
    taskState.runToken = null;
    taskState.status = 'pending';
    taskState.pid = null;
    taskState.exitCode = null;
    taskState.startedAt = null;
    taskState.finishedAt = null;
    taskState.error = null;
}

function flowScopedTaskKeys(sample, flowTaskKey) {
    const byKey = new Map((sample.tasks || []).map((task) => [task.taskKey, task]));
    const keys = [];
    const walk = (key) => {
        const task = byKey.get(key);
        if (!task) return;
        keys.push(key);
        for (const child of task.childTaskKeys || []) walk(child);
    };
    walk(flowTaskKey);
    return keys;
}

function downstreamTaskKeys(sample, startKey, includeCleanup = false) {
    const keys = new Set([startKey]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const task of sample.tasks || []) {
            if (keys.has(task.taskKey)) continue;
            // Cleanup runs only when its own flow is rerun or the cleanup step is
            // rerun explicitly. Rerunning an upstream step must not trigger it.
            if (task.kind === 'cleanup' && !includeCleanup && startKey !== task.taskKey) continue;
            if ((task.dependsOn || []).some((key) => keys.has(key))) {
                keys.add(task.taskKey);
                changed = true;
            }
        }
    }
    return keys;
}

async function runScheduler(ctx) {
    reconcileTaskDirectories(ctx);
    cleanupOrphanTaskProcesses(ctx);
    if (ctx.state.skipInvalidationOnce) {
        delete ctx.state.skipInvalidationOnce;
        saveState(ctx.stateFile, ctx.state);
        appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), 'skip step invalidation once for explicit single-step rerun');
    } else {
        await invalidateChangedSteps(ctx).catch((error) => {
            appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `step invalidation failed: ${error.message}`);
        });
    }
    ctx.schedulerWake = null;
    ctx.wakeRequested = false;
    ctx.lastRerunRevision = 0;
    ctx.restartSamples = new Set();
    const budgetTotal = Math.max(0, Number(ctx.cpuBudgetTotal) || 0);
    ctx.runCpuBudget = budgetTotal > 0 ? { total: budgetTotal, used: 0 } : null;
    const maxParallel = Math.max(1, Number(ctx.plan.maxParallelSamples) || 1);
    const scopedKeys = new Set(Array.isArray(ctx.onlySampleKeys) ? ctx.onlySampleKeys : []);
    const inScope = (key) => scopedKeys.size === 0 || scopedKeys.has(key);
    const pending = () => Object.entries(ctx.state.samples)
        .filter(([key, sample]) => sample.status === 'pending' && inScope(key))
        .map(([key]) => key);
    const running = new Map();

    const cancelWatcher = setInterval(() => {
        try {
            const control = readControl(ctx.controlFile);
            if (control.action === 'cancel') {
                if (ctx.cancelled) return;
                ctx.cancelled = true;
                cancelChildren(ctx);
                ctx.state.status = 'canceled';
                ctx.state.finishedAt = Date.now();
                saveState(ctx.stateFile, ctx.state);
                appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), 'cancel requested while task running');
                return;
            }
            if (control.action === 'cancel-sample' && control.sampleKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastSampleCancelRevision || 0)) return;
                ctx.lastSampleCancelRevision = revision;
                cancelSampleTasks(ctx, control.sampleKey);
            }
            if (control.action === 'retry-sample' && control.sampleKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastSampleRetryRevision || 0)) return;
                ctx.lastSampleRetryRevision = revision;
                if (control.scriptsByNode && typeof control.scriptsByNode === 'object') {
                    for (const sample of ctx.plan.samples || []) {
                        for (const task of sample.tasks || []) {
                            const scripts = control.scriptsByNode[task.nodeId];
                            if (Array.isArray(scripts)) task.scripts = scripts;
                        }
                    }
                }
                const sampleState = ctx.state.samples?.[control.sampleKey];
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const hasLiveChild = (sample?.tasks || []).some((task) => ctx.children.has(task.taskKey));
                // 取消后 App 可能已经强制把样本标记为 canceled，但 controller 内存里仍是 running；
                // 只要该样本已经没有存活的子进程，也允许重试重置。
                if (sampleState && (['failed', 'canceled'].includes(sampleState.status) || !hasLiveChild)) {
                    ctx.cancelledSamples.delete(control.sampleKey);
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    for (const taskState of Object.values(sampleState.tasks || {})) {
                        if (taskState.status === 'completed') continue;
                        killTaskStatePid(taskState);
                        taskState.status = 'pending';
                        taskState.pid = null;
                        taskState.exitCode = null;
                        taskState.startedAt = null;
                        taskState.finishedAt = null;
                        taskState.error = null;
                    }
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `sample retry requested ${control.sampleKey}`);
                    wakeScheduler(ctx);
                }
            }
            if (control.action === 'cancel-flow' && control.sampleKey && control.flowTaskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastFlowCancelRevision || 0)) return;
                ctx.lastFlowCancelRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                const keys = new Set(Array.isArray(control.taskKeys) && control.taskKeys.length > 0
                    ? control.taskKeys
                    : (sample ? flowScopedTaskKeys(sample, control.flowTaskKey) : []));
                const now = Date.now();
                for (const key of keys) {
                    const child = ctx.children.get(key);
                    if (child) {
                        killTaskGroup(child);
                        ctx.children.delete(key);
                    }
                    if (ctx.slurmManager) void ctx.slurmManager.cancelGpuTask(control.sampleKey, key).catch(() => {});
                    const taskState = sampleState?.tasks?.[key];
                    if (!taskState || taskState.status === 'completed') continue;
                    taskState.status = 'canceled';
                    taskState.finishedAt = now;
                    taskState.error = '已取消';
                }
                saveState(ctx.stateFile, ctx.state);
                wakeScheduler(ctx);
                appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `flow cancel requested ${control.sampleKey}/${control.flowTaskKey}`);
            }
            if (control.action === 'cancel-task' && control.sampleKey && control.taskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastTaskCancelRevision || 0)) return;
                ctx.lastTaskCancelRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                if (sample && sampleState) {
                    const keys = new Set([control.taskKey]);
                    for (const key of keys) {
                        killTaskStatePid(sampleState.tasks?.[key]);
                        const child = ctx.children.get(key);
                        if (child) {
                            killTaskGroup(child);
                            ctx.children.delete(key);
                        }
                        const planTask = (sample.tasks || []).find((task) => task.taskKey === key);
                        if (planTask?.gpu > 0 && ctx.slurmManager) void ctx.slurmManager.cancelGpuTask(sample.sampleKey, key).catch(() => {});
                        const taskState = sampleState.tasks?.[key];
                        if (!taskState || taskState.status === 'completed') continue;
                        taskState.status = 'canceled';
                        taskState.finishedAt = Date.now();
                        taskState.error = '已取消';
                    }
                    sampleState.status = 'canceled';
                    sampleState.finishedAt = Date.now();
                    saveState(ctx.stateFile, ctx.state);
                    wakeScheduler(ctx);
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task cancel requested ${control.sampleKey}/${control.taskKey}`);
                }
            }
            if (control.action === 'clear-task' && control.sampleKey && control.taskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastTaskClearRevision || 0)) return;
                ctx.lastTaskClearRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                const planTask = (sample?.tasks || []).find((task) => task.taskKey === control.taskKey);
                if (sample && sampleState && planTask) {
                    killTaskStatePid(sampleState.tasks?.[control.taskKey]);
                    try { fs.rmSync(taskPaths(ctx.runRoot, sample, planTask).taskDir, { recursive: true, force: true }); } catch { /* ignore */ }
                    const keys = downstreamTaskKeys(sample, control.taskKey);
                    for (const key of keys) {
                        const child = ctx.children.get(key);
                        if (child) {
                            killTaskGroup(child);
                            ctx.children.delete(key);
                        }
                        resetPendingTask(sampleState.tasks?.[key], true);
                    }
                    sampleState.status = 'pending';
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    ctx.state.status = 'running';
                    ctx.state.finishedAt = null;
                    ctx.state.error = null;
                    saveState(ctx.stateFile, ctx.state);
                    wakeScheduler(ctx);
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task dir clear requested ${control.sampleKey}/${control.taskKey}`);
                }
            }
            if (control.action === 'rerun-flow' && control.sampleKey && control.flowTaskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastFlowRerunRevision || 0)) return;
                ctx.lastFlowRerunRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                const keys = new Set(Array.isArray(control.taskKeys) && control.taskKeys.length > 0
                    ? control.taskKeys
                    : (sample ? flowScopedTaskKeys(sample, control.flowTaskKey) : []));
                const wasRunning = ['running', 'starting'].includes(sampleState?.status);
                ctx.cancelledSamples.delete(control.sampleKey);
                for (const key of keys) {
                    killTaskStatePid(sampleState?.tasks?.[key]);
                    resetPendingTask(sampleState?.tasks?.[key], true);
                }
                invalidateCrossSampleReferences(ctx, control.sampleKey, keys);
                if (sampleState) {
                    if (wasRunning) ctx.restartSamples.add(control.sampleKey);
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                }
                ctx.state.status = 'running';
                ctx.state.finishedAt = null;
                ctx.state.error = null;
                saveState(ctx.stateFile, ctx.state);
                wakeScheduler(ctx);
                appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `flow rerun requested ${control.sampleKey}/${control.flowTaskKey}`);
            }
            if (control.action === 'rerun-sample' && control.sampleKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastRerunRevision || 0)) return;
                ctx.lastRerunRevision = revision;
                const sampleState = ctx.state.samples?.[control.sampleKey];
                if (sampleState && sampleState.status === 'completed') {
                    ctx.cancelledSamples.delete(control.sampleKey);
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    for (const taskState of Object.values(sampleState.tasks || {})) {
                        resetPendingTask(taskState, true);
                    }
                    invalidateCrossSampleReferences(ctx, control.sampleKey, new Set(Object.keys(sampleState.tasks || {})));
                    ctx.state.status = 'running';
                    ctx.state.finishedAt = null;
                    ctx.state.error = null;
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `sample rerun requested ${control.sampleKey}`);
                    wakeScheduler(ctx);
                }
            }
            if (control.action === 'rerun-task' && control.sampleKey && control.taskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastRerunRevision || 0)) return;
                ctx.lastRerunRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                if (sample && sampleState && ['completed', 'running', 'starting', 'failed', 'canceled', 'paused', 'pausing'].includes(sampleState.status)) {
                    ctx.cancelledSamples.delete(control.sampleKey);
                    const wasRunning = ['running', 'starting'].includes(sampleState.status);
                    const keys = control.includeDownstream === false
                        ? new Set([control.taskKey])
                        : downstreamTaskKeys(sample, control.taskKey, true);
                    for (const key of keys) {
                        const child = ctx.children.get(key);
                        if (child) {
                            killTaskGroup(child);
                            ctx.children.delete(key);
                        }
                        const planTask = (sample.tasks || []).find((task) => task.taskKey === key);
                        if (planTask?.gpu > 0 && ctx.slurmManager) {
                            void ctx.slurmManager.cancelGpuTask(sample.sampleKey, key).catch(() => {});
                        }
                        resetPendingTask(sampleState.tasks?.[key], true);
                    }
                    invalidateCrossSampleReferences(ctx, control.sampleKey, keys);
                    if (!ctx.taskScope || ctx.taskScope.sampleKey !== control.sampleKey) {
                        ctx.taskScope = { sampleKey: control.sampleKey, keys: new Set() };
                    }
                    for (const key of keys) ctx.taskScope.keys.add(key);
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    ctx.state.status = 'running';
                    ctx.state.finishedAt = null;
                    ctx.state.error = null;
                    if (wasRunning) ctx.restartSamples.add(control.sampleKey);
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || runMetaFile(ctx.runRoot, 'controller.log'), `task rerun requested ${control.sampleKey}/${control.taskKey}`);
                    wakeScheduler(ctx);
                }
            }
        } catch { /* ignore */ }
    }, 300);

    try {
        while (true) {
            checkReferenceDirectories(ctx);
            if (ctx.cancelled) {
                if (ctx.state.status !== 'canceled') {
                    ctx.state.status = 'canceled';
                    ctx.state.finishedAt = Date.now();
                    saveState(ctx.stateFile, ctx.state);
                }
                return;
            }
            const control = readControl(ctx.controlFile);
            if (control.action === 'cancel') {
                ctx.cancelled = true;
                cancelChildren(ctx);
                ctx.state.status = 'canceled';
                ctx.state.finishedAt = Date.now();
                saveState(ctx.stateFile, ctx.state);
                return;
            }

            ctx.state.status = 'running';
            while (running.size < maxParallel) {
                const key = pending()[0];
                if (!key) break;
                const sample = ctx.plan.samples.find((item) => item.sampleKey === key);
                if (!sample) break;
                ctx.state.samples[key].status = 'starting';
                saveState(ctx.stateFile, ctx.state);
                const taskByNodeId = new Map((sample.tasks || []).map((task) => [task.nodeId, task]));
                const promise = runSample(ctx, sample, taskByNodeId)
                    .catch((error) => {
                        const state = ctx.state.samples[key];
                        if (ctx.cancelled || ctx.cancelledSamples?.has(key)) {
                            state.status = 'canceled';
                            state.error = 'Cancelled';
                        } else {
                            state.status = 'failed';
                            state.error = error.message;
                        }
                        state.finishedAt = Date.now();
                        saveState(ctx.stateFile, ctx.state);
                    })
                    .finally(() => {
                        running.delete(key);
                        if (ctx.slurmManager) void ctx.slurmManager.stopSample(key).catch(() => {});
                    });
                running.set(key, promise);
            }

            if (running.size === 0) {
                const remaining = Object.entries(ctx.state.samples).some(([key, sample]) => inScope(key) && ['pending', 'starting', 'running'].includes(sample.status));
                if (!remaining) {
                    const failed = Object.values(ctx.state.samples).some((sample) => sample.status === 'failed');
                    const canceled = Object.values(ctx.state.samples).some((sample) => sample.status === 'canceled');
                    ctx.state.status = failed ? 'failed' : (canceled ? 'canceled' : 'completed');
                    ctx.state.finishedAt = Date.now();
                    saveState(ctx.stateFile, ctx.state);
                    return;
                }
            }
            if (ctx.wakeRequested) {
                ctx.wakeRequested = false;
                continue;
            }
            if (running.size > 0) {
                await Promise.race([
                    ...running.values(),
                    new Promise((resolve) => { ctx.schedulerWake = resolve; }),
                ]);
                ctx.schedulerWake = null;
            } else {
                await new Promise((resolve) => setImmediate(resolve));
            }
        }
    } finally {
        clearInterval(cancelWatcher);
    }
}

module.exports = { runScheduler };
