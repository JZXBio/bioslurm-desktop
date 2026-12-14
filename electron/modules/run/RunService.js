// electron/modules/run/RunService.js
import { runMetaFile, taskMetaFile } from './runLayout.js';
import crypto from 'crypto';
import path from 'path';
import { getSoftwareRun, saveSoftwareRun, deleteSoftwareRun, listAllSoftwareRuns } from '../../services/database/repositories/SoftwareRunRepository.js';
import { getCommandById } from '../../services/database/repositories/SoftwareCommandRepository.js';
import { getServerConnectId, getUserUuid } from '../../services/ssh/SSHConnectionPool.js';
import { execute as executeRunDb } from '../../services/runDatabase/connection.js';
import {
    createRunSession,
    getRunSession,
    getRunSessionBySource,
    listRunSessionsBySource,
    listRunSessions,
    getActiveRunSessions,
    deleteRunSession,
    pruneRunSessionsPerSource,
    resetRunForClean,
    findReusableRunSession,
    updateRunSession,
    createRunSamples,
    createRunTasks,
    createRunTaskDeps,
    listRunSamples,
    listRunTasks,
    deleteRunTaskDepsByRunId,
    deleteRunTasksByIds,
    updateRunSample,
    updateRunTask,
    getRunTask,
    listRunSlurmJobs,
    listRunEvents,
    addRunRevision,
    getLatestRevision,
    listRunRevisions,
} from '../../services/runDatabase/index.js';
import { buildRunSnapshot } from './RunSnapshot.js';
import { buildRunPlan } from './RunPlanner.js';
import { validatePlan, validateRunRecord } from './RunValidation.js';
import { ensureOrchestrator, startOrchestratorRun, cleanOrchestratorRun, getSchedulerDiagnostics } from './OrchestratorClient.js';
import { checkRunConsistency } from './RunConsistency.js';
import { refreshRun } from './RunMonitor.js';
import { readRemoteJson, runRemote, shQuote, tailRemoteFile, writeRemoteJson, ensureRemoteDir } from './RunSsh.js';
import { addRunEvent } from '../../services/runDatabase/RunEventRepository.js';
import { reportRunStage } from './RunStage.js';
import { getFirstSlurmResource } from '../../services/database/index.js';

function makeRunId() {
    return `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
}

function makeSampleId(runId, index) {
    return `smp_${runId}_${index}`;
}

async function applySlurmPreferences(config = {}, userUuid = '') {
    if ((config.run_mode || 'direct') !== 'slurm') return config;
    const key = userUuid || getUserUuid() || '';
    const [cpuResource, gpuResource] = await Promise.all([
        getFirstSlurmResource(key, 'cpu').catch(() => null),
        getFirstSlurmResource(key, 'gpu').catch(() => null),
    ]);
    if (!cpuResource && !gpuResource) return config;
    return {
        ...config,
        slurm: {
            ...(config.slurm || {}),
            partition: cpuResource?.partition || config.slurm?.partition || '',
            preferredPartition: cpuResource?.partition || '',
            preferredNodes: cpuResource?.nodes || '',
            gpuPartition: gpuResource?.partition || '',
            gpuNodes: gpuResource?.nodes || '',
            gpuPerNode: Number(gpuResource?.gpus_per_node) || 0,
        },
    };
}

function buildRunRevisionSnapshot(session = {}) {
    const plan = session.plan_json || {};
    const samples = Array.isArray(plan.samples) ? plan.samples : [];
    const taskCount = samples.reduce((sum, sample) => sum + (sample.tasks?.length || 0), 0);
    return {
        plan,
        config: session.config_json || {},
        snapshot: session.snapshot_json || {},
        signature: session.signature || '',
        inputFingerprint: session.input_fingerprint || '',
        sampleCount: samples.length,
        taskCount,
    };
}

async function appendRunRevision(session, note) {
    if (!session?.id || !session.plan_json) return null;
    try {
        const latest = await getLatestRevision(session.id);
        const revision = (Number(latest?.revision) || 0) + 1;
        await addRunRevision({
            runId: session.id,
            revision,
            note,
            snapshot: buildRunRevisionSnapshot(session),
        });
        return revision;
    } catch {
        return null;
    }
}

async function appendRunRevisionIfChanged(session, note) {
    if (!session?.id || !session.plan_json) return null;
    try {
        const latest = await getLatestRevision(session.id);
        const currentSignature = session.signature || '';
        if (latest?.snapshot_json?.signature && latest.snapshot_json.signature === currentSignature) {
            return null;
        }
        return appendRunRevision(session, note);
    } catch {
        return null;
    }
}

function buildRunSignature(plan = {}, inputFingerprint = '') {
    const canonical = {
        mode: plan.mode || 'direct',
        inputFingerprint,
        sampleCpus: plan.sampleCpus || 0,
        samples: (plan.samples || []).map((sample) => ({
            sampleKey: sample.sampleKey,
            inputs: sample.inputs || {},
            tasks: (sample.tasks || []).map((task) => ({
                command: task.command,
                links: task.links || [],
                placeholders: task.placeholders || {},
                dependsOn: task.dependsOn || [],
                cpu: task.cpu || 1,
                gpu: task.gpu || 0,
                memoryGb: task.memoryGb || 0,
            })),
        })),
    };
    return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

async function buildInputFingerprint(plan = {}) {
    const paths = new Set();
    for (const sample of plan.samples || []) {
        for (const value of Object.values(sample.inputs || {})) {
            const text = String(value || '');
            if (text.startsWith('/')) paths.add(text);
        }
        for (const task of sample.tasks || []) {
            for (const link of task.links || []) {
                if (link.target && String(link.target).startsWith('/')) {
                    paths.add(String(link.target));
                }
            }
        }
    }
    const list = [...paths].slice(0, 1000);
    if (list.length === 0) return '';
    try {
        const result = await runRemote(
            `stat -c '%n|%s|%Y' -- ${list.map(shQuote).join(' ')} 2>/dev/null || true`,
            { timeout: 30000 }
        );
        return String(result?.stdout || '').trim();
    } catch {
        return list.join('\n');
    }
}

export function collectFlowScripts(content, out = new Map()) {
    if (!content || typeof content !== 'object') return out;
    for (const node of content.nodes || []) {
        if (node?.id && Array.isArray(node.snapshot?.scripts) && node.snapshot.scripts.length > 0) {
            out.set(node.id, node.snapshot.scripts
                .filter((script) => script?.name)
                .map((script) => ({ name: String(script.name), content: String(script.content || '') })));
        }
        if (node?.snapshot) collectFlowScripts(node.snapshot, out);
    }
    return out;
}

async function clearIncompleteTaskDirs(root, plan, state) {
    if (!root || !plan || !state?.samples) return;
    for (const sample of plan.samples || []) {
        const sampleState = state.samples[sample.sampleKey];
        for (const task of sample.tasks || []) {
            if (task.kind === 'reference') continue;
            const taskState = sampleState?.tasks?.[task.taskKey]
            || Object.entries(sampleState?.tasks || {}).find(([key]) => {
                const parts = String(key).split(':');
                return parts.length > 1 && parts[1] === task.nodeId;
            })?.[1];
            if (taskState?.status === 'completed' || taskState?.status === 'skipped') continue;
            const dir = `${root}/samples/${sample.dirName}/tasks/${task.dirName}`;
            await runRemote(`rm -rf ${shQuote(dir)}`).catch(() => {});
        }
    }
}

async function resumeRunSession(session) {
    const config = session.config_json || {};
    const root = session.remote_root || config.intermediate_dir || '';
    if (!root) throw new Error('运行缺少恢复目录');
    reportRunStage(session.source_run_id, session.id, '恢复运行状态', root);
    const statePath = runMetaFile(root, 'state.json');
    const controlPath = runMetaFile(root, 'control.json');
    let state = await readRemoteJson(statePath, null).catch(() => null);
    let plan = session.plan_json;
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Array.isArray(plan.samples)) {
        plan = buildRunPlan({ runId: session.id, config, snapshot: session.snapshot_json || {} });
    }
    if (Array.isArray(plan.samples) && plan.samples.length > 0) {
        plan.maxParallelSamples = Math.min(
            plan.samples.length,
            Math.max(1, Number(config.max_parallel_samples) || 1)
        );
        const sourceSample = plan.samples[0];
        for (const sample of plan.samples.slice(1)) {
            for (const task of sample.tasks || []) {
                if (task.kind !== 'reference' || task.referenceTaskKey) continue;
                const sourceTask = (sourceSample.tasks || []).find((item) => (
                    item.nodeId === task.nodeId && item.kind !== 'reference'
                ));
                if (sourceTask) task.referenceTaskKey = sourceTask.taskKey;
            }
        }
        for (const sample of plan.samples) {
            for (const task of sample.tasks || []) {
                if (task.kind !== 'branch' || task.sourceValue) continue;
                const sourceKey = String(
                    task.branchConfig?.sourceKey
                    || task.branchConfig?.branches?.[0]?.sourceKey
                    || ''
                );
                if (!sourceKey.startsWith('in:')) continue;
                const slotId = sourceKey.slice(3);
                const value = config.inputs?.[`input:${slotId}`] || config.inputs?.[slotId];
                if (value) {
                    task.sourceValue = String(value);
                    task.sourceSlotId = task.sourceSlotId || slotId;
                }
            }
        }
        const scriptsByNode = collectFlowScripts(session.snapshot_json?.flow || {});
        if (scriptsByNode.size > 0) {
            for (const sample of plan.samples) {
                for (const task of sample.tasks || []) {
                    if (Array.isArray(task.scripts) && task.scripts.length > 0) continue;
                    const scripts = scriptsByNode.get(task.nodeId);
                    if (scripts) task.scripts = scripts;
                }
            }
        }
    }
    if ((!state?.samples || state.runId !== plan.runId) && Array.isArray(plan.samples) && plan.samples.length > 0) {
        const [dbSamples, dbTasks] = await Promise.all([
            listRunSamples(session.id),
            listRunTasks(session.id),
        ]);
        const sampleStates = {};
        for (const sample of plan.samples) {
            const dbSample = dbSamples.find((item) => item.sample_key === sample.sampleKey);
            const tasks = {};
            for (const task of sample.tasks || []) {
                const dbTask = dbTasks.find((item) => item.task_key === task.taskKey);
                const taskStatus = ['completed', 'skipped'].includes(dbTask?.status)
                    ? dbTask.status
                    : 'pending';
                tasks[task.taskKey] = {
                    status: taskStatus,
                    exitCode: dbTask?.exit_code ?? null,
                    pid: null,
                    attempt: dbTask?.attempt || 0,
                    startedAt: dbTask?.started_at || null,
                    finishedAt: dbTask?.finished_at || null,
                    error: taskStatus === 'pending' ? null : (dbTask?.error || null),
                };
            }
            sampleStates[sample.sampleKey] = {
                status: dbSample?.status === 'completed' ? 'completed' : 'pending',
                startedAt: dbSample?.started_at || null,
                finishedAt: dbSample?.finished_at || null,
                tasks,
            };
        }
        state = {
            version: 1,
            runId: plan.runId,
            samples: sampleStates,
            status: 'pending',
            finishedAt: null,
            error: null,
        };
    }
    if (state?.samples) {
        for (const sample of Object.values(state.samples)) {
            if (sample.status === 'completed') continue;
            sample.status = 'pending';
            sample.startedAt = null;
            sample.finishedAt = null;
            sample.error = null;
            for (const task of Object.values(sample.tasks || {})) {
                if (task.status === 'completed' || task.status === 'skipped') continue;
                task.status = 'pending';
                task.exitCode = null;
                task.startedAt = null;
                task.finishedAt = null;
                task.error = null;
            }
        }
        state.status = 'pending';
        state.finishedAt = null;
        state.error = null;
        await writeRemoteJson(statePath, state);
    }
    await writeRemoteJson(controlPath, { action: '', revision: 0 });
    for (const sample of await listRunSamples(session.id)) {
        if (sample.status === 'completed') continue;
        await updateRunSample(sample.id, {
            status: 'pending',
            started_at: null,
            finished_at: null,
            error: null,
        });
    }
    for (const task of await listRunTasks(session.id)) {
        if (task.status === 'completed') continue;
        await updateRunTask(task.id, {
            status: 'pending',
            exit_code: null,
            started_at: null,
            finished_at: null,
            error: null,
        });
    }
    reportRunStage(session.source_run_id, session.id, '清理未完成步骤目录');
    await clearIncompleteTaskDirs(root, plan, state);
    await updateRunSession(session.id, {
        status: 'preparing',
        remote_root: root,
        plan_json: plan,
        max_parallel_samples: plan.maxParallelSamples || 1,
        error: null,
        finished_at: null,
    });
    reportRunStage(session.source_run_id, session.id, '启动 Orchestrator');
    return restartRunController(session.id);
}

function assertCleanableRunRoot(root) {
    const clean = String(root || '').trim().replace(/\/+$/, '');
    const parts = clean.split('/').filter(Boolean);
    if (!clean.startsWith('/') || parts.length < 3) {
        throw new Error(`拒绝清理不安全的运行目录: ${root}`);
    }
    const last = parts[parts.length - 1];
    if (last === '.bioslurm' || last === 'run' || last === 'home') {
        throw new Error(`拒绝清理不安全的运行目录: ${root}`);
    }
    return clean;
}

async function killRemotePids(pids, signal = 'SIGTERM') {
    const list = [...new Set(pids.map(Number).filter((pid) => pid > 0))];
    if (list.length === 0) return;
    const script = list.map((pid) => `kill -${signal} ${pid} 2>/dev/null || true`).join('\n');
    await runRemote(script).catch(() => {});
}

async function stopLegacySession(session, root) {
    if (session.controller_instance === 'orchestrator') {
        await cleanOrchestratorRun(session.id).catch(() => null);
        if (root) {
            const state = await readRemoteJson(runMetaFile(root, 'state.json'), null).catch(() => null);
            const pids = [];
            for (const sample of Object.values(state?.samples || {})) {
                for (const task of Object.values(sample?.tasks || {})) {
                    const pid = Number(task?.pid);
                    if (pid > 0) pids.push(pid);
                }
            }
            if (pids.length > 0) {
                await killRemotePids(pids, 'SIGTERM');
                await new Promise((resolve) => setTimeout(resolve, 800));
                await killRemotePids(pids, 'SIGKILL');
            }
        }
        return;
    }
    const pids = new Set();
    if (Number(session.controller_pid) > 0) pids.add(Number(session.controller_pid));
    if (root) {
        const lock = await readRemoteJson(runMetaFile(root, 'controller.lock'), null).catch(() => null);
        if (Number(lock?.pid) > 0) pids.add(Number(lock.pid));
        const state = await readRemoteJson(runMetaFile(root, 'state.json'), null).catch(() => null);
        for (const sample of Object.values(state?.samples || {})) {
            for (const task of Object.values(sample?.tasks || {})) {
                const pid = Number(task?.pid);
                if (pid > 0) pids.add(pid);
            }
        }
        if (session.mode === 'slurm') {
            const jobs = await readRemoteJson(runMetaFile(root, 'slurm/jobs.json'), {}).catch(() => ({}));
            const jobIds = Object.values(jobs || {}).map((job) => String(job?.jobId || '')).filter(Boolean);
            if (jobIds.length > 0) {
                await runRemote(jobIds.map((jobId) => `scancel ${shQuote(jobId)} 2>/dev/null || true`).join('\n')).catch(() => {});
            }
        }
    }
    await killRemotePids([...pids], 'SIGTERM');
    if (pids.size > 0) {
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await killRemotePids([...pids], 'SIGKILL');
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
}

function runFolderRoots(sessions, record) {
    const roots = new Set();
    for (const session of sessions) {
        const root = String(session.remote_root || session.config_json?.intermediate_dir || '').replace(/\/+$/, '');
        if (root) roots.add(root);
    }
    const fallback = String(record?.config?.intermediate_dir || '').replace(/\/+$/, '');
    if (fallback) roots.add(fallback);
    return [...roots];
}

export async function getRunFolderInfo(sourceRunId) {
    if (!sourceRunId) return { success: false, error: 'Job not found' };
    const record = await getSoftwareRun(sourceRunId);
    const sessions = await listRunSessionsBySource(sourceRunId).catch(() => []);
    const roots = runFolderRoots(sessions, record);
    if (roots.length === 0) return { success: true, roots, bytes: 0 };
    try {
        const script = roots
            .map((root) => `if [ -d ${shQuote(root)} ]; then du -sk -- ${shQuote(root)} 2>/dev/null; fi`)
            .join('\n');
        const result = await runRemote(script, { timeout: 30000 });
        let kb = 0;
        for (const line of String(result?.stdout || '').split(/\r?\n/)) {
            const value = Number(String(line).trim().split(/\s+/)[0]);
            if (Number.isFinite(value) && value > 0) kb += value;
        }
        return { success: true, roots, bytes: Math.round(kb * 1024) };
    } catch (error) {
        return { success: true, roots, bytes: 0, error: error.message || 'Unable to read folder size' };
    }
}

export async function getRunOrphanFolders() {
    const sessions = await listRunSessions('', 100000).catch(() => []);
    const knownRoots = new Set();
    for (const session of sessions) {
        const root = String(session.remote_root || session.config_json?.intermediate_dir || '').replace(/\/+$/, '');
        if (root) knownRoots.add(root);
    }
    const records = await listAllSoftwareRuns().catch(() => []);
    const jobByRoot = new Map();
    for (const record of records) {
        const root = String(record.config?.intermediate_dir || '').replace(/\/+$/, '');
        if (root && record.name) jobByRoot.set(root, record.name);
    }
    const homeResult = await runRemote('printf %s "$HOME"');
    const home = String(homeResult?.stdout || '').trim();
    if (!home) throw new Error('Unable to read remote HOME');
    const base = `${home.replace(/\/+$/, '')}/.bioslurm/run`;
    const otherCandidates = [...new Set([...jobByRoot.keys()].filter((root) => (
        root !== base
        && !root.startsWith(`${base}/`)
        && !knownRoots.has(root)
    )))];
    const script = [
        `if [ -d ${shQuote(base)} ]; then`,
        `  for d in ${shQuote(base)}/*; do`,
        '    [ -d "$d" ] || continue',
        '    du -sk -- "$d" 2>/dev/null',
        '  done',
        'fi',
        ...otherCandidates.map((root) => `if [ -d ${shQuote(root)} ]; then du -sk -- ${shQuote(root)} 2>/dev/null; fi`),
    ].join('\n');
    const result = await runRemote(script, { timeout: 60000 });
    const sizes = new Map();
    for (const line of String(result?.stdout || '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const match = trimmed.match(/^(\d+)\s+(.+)$/);
        if (!match) continue;
        sizes.set(match[2].replace(/\/+$/, ''), Number(match[1]) * 1024);
    }
    const folders = [];
    for (const [folderPath, bytes] of sizes.entries()) {
        const underBase = folderPath.startsWith(`${base}/`);
        if (!underBase && !jobByRoot.has(folderPath)) continue;
        if (knownRoots.has(folderPath)) continue;
        const name = folderPath.split('/').pop() || folderPath;
        folders.push({
            path: folderPath,
            name,
            jobName: jobByRoot.get(folderPath) || '',
            bytes,
            category: underBase ? 'default' : 'other',
            deletable: underBase,
            orphan: true,
        });
    }
    const orphans = folders;
    const categories = {
        default: orphans.filter((item) => item.category === 'default'),
        other: orphans.filter((item) => item.category === 'other'),
    };
    return {
        base,
        folders,
        categories,
        orphans,
        orphanCount: orphans.length,
        orphanBytes: orphans.reduce((sum, item) => sum + item.bytes, 0),
        jobNames: [...new Set(orphans.map((item) => item.jobName).filter(Boolean))],
    };
}

export async function getRunStorageInfo(sourceRunId) {
    if (!sourceRunId) throw new Error('Job not found');
    let sessions = await listRunSessionsBySource(sourceRunId).catch(() => []);
    if (!sessions.some((item) => item.remote_root)) {
        const direct = await getRunSession(sourceRunId).catch(() => null);
        if (direct) {
            const bySource = await listRunSessionsBySource(direct.source_run_id).catch(() => []);
            sessions = bySource.length > 0 ? bySource : [direct];
        }
    }
    const session = sessions.find((item) => item.remote_root) || sessions[0];
    if (!session?.remote_root) return { success: true, sessionId: session?.id || '', root: '', totalBytes: 0, samples: [] };
    const root = String(session.remote_root).replace(/\/+$/, '');
    const plan = session.plan_json || {};
    const entries = [];
    for (const sample of plan.samples || []) {
        const samplePath = `${root}/samples/${sample.dirName}`;
        entries.push({ kind: 'sample', sampleKey: sample.sampleKey, path: samplePath, value: sample });
        for (const task of sample.tasks || []) {
            if (task.kind === 'reference') continue;
            entries.push({
                kind: 'task',
                sampleKey: sample.sampleKey,
                path: `${samplePath}/tasks/${task.dirName}`,
                value: task,
            });
        }
    }
    const paths = [...new Set(entries.map((item) => item.path))];
    const sizes = new Map();
    const placeholderByTask = new Map();
    if (paths.length > 0) {
        const taskPaths = entries.filter((item) => item.kind === 'task').map((item) => item.path);
        const script = [
            `if [ -d ${shQuote(root)} ]; then du -sk -- ${shQuote(root)} 2>/dev/null; fi`,
            ...paths.map((p) => `if [ -d ${shQuote(p)} ]; then du -sk -- ${shQuote(p)} 2>/dev/null; fi`),
            ...taskPaths.map((p) => `if [ -f ${shQuote(`${p}/.placeholders.json`)} ]; then printf '===%s\\t' ${shQuote(p)}; cat ${shQuote(`${p}/.placeholders.json`)}; printf '\\n'; fi`),
        ].join('\n');
        const result = await runRemote(script, { timeout: 60000 });
        for (const line of String(result?.stdout || '').split(/\r?\n/)) {
            const placeholderMatch = line.match(/^===(.+)\t(\{.*\})$/);
            if (placeholderMatch) {
                try {
                    const parsed = JSON.parse(placeholderMatch[2]);
                    if (parsed && typeof parsed === 'object') placeholderByTask.set(placeholderMatch[1], parsed);
                } catch { /* ignore malformed metadata */ }
                continue;
            }
            const match = line.trim().match(/^(\d+)\s+(.+)$/);
            if (!match) continue;
            sizes.set(match[2].replace(/\/+$/, ''), Number(match[1]) * 1024);
        }
    }
    const samples = (plan.samples || []).map((sample) => {
        const samplePath = `${root}/samples/${sample.dirName}`;
        return {
            sampleKey: sample.sampleKey,
            path: samplePath,
            bytes: sizes.get(samplePath) || 0,
            inputs: sample.inputs || {},
            tasks: (sample.tasks || []).map((task) => {
                    const taskPath = `${samplePath}/tasks/${task.dirName}`;
                    return {
                        taskKey: task.taskKey,
                        nodeId: task.nodeId,
                        logicalPath: task.logicalPath,
                        kind: task.kind || 'command',
                        placeholders: { ...(task.placeholders || {}), ...(placeholderByTask.get(taskPath) || {}) },
                        path: taskPath,
                        bytes: sizes.get(taskPath) || 0,
                    };
                }),
        };
    });
    return {
        success: true,
        sessionId: session.id,
        jobName: session.name || '',
        root,
        totalBytes: sizes.get(root) || 0,
        samples,
    };
}

async function resolveRunStorageRoot(sourceRunId) {
    let sessions = await listRunSessionsBySource(sourceRunId).catch(() => []);
    if (!sessions.some((item) => item.remote_root)) {
        const direct = await getRunSession(sourceRunId).catch(() => null);
        if (direct) {
            const bySource = await listRunSessionsBySource(direct.source_run_id).catch(() => []);
            sessions = bySource.length > 0 ? bySource : [direct];
        }
    }
    const session = sessions.find((item) => item.remote_root) || sessions[0];
    return {
        session,
        root: String(session?.remote_root || '').replace(/\/+$/, ''),
    };
}

function assertRunFilePath(root, filePath) {
    const normalized = path.posix.normalize(String(filePath || ''));
    if (!root || normalized === root || !normalized.startsWith(`${root}/`)) {
        throw new Error('File is outside the run directory');
    }
    const relative = normalized.slice(root.length + 1);
    if (relative === '.run' || relative.startsWith('.run/')) {
        throw new Error('Cannot modify controller metadata');
    }
    return { absolute: normalized, relative };
}

export async function getRunFileList(sourceRunId, scope = '') {
    const { session, root } = await resolveRunStorageRoot(sourceRunId);
    if (!root) return { success: true, sessionId: session?.id || '', root: '', scope: '', files: [] };
    let scopePath = root;
    let scopeLabel = '';
    if (String(scope || '').trim()) {
        const candidate = path.isAbsolute(String(scope))
            ? path.posix.normalize(String(scope))
            : path.posix.join(root, String(scope).replace(/^\/+/, ''));
        if (candidate !== root && !candidate.startsWith(`${root}/`)) {
            throw new Error('Scope is outside the run directory');
        }
        scopePath = candidate;
        scopeLabel = candidate === root ? '' : candidate.slice(root.length + 1);
    }
    const script = [
        `if [ -d ${shQuote(scopePath)} ]; then`,
        `  find ${shQuote(scopePath)} -path ${shQuote(`${root}/.run`)} -prune -o -printf '%y\\t%s\\t%p\\n' 2>/dev/null`,
        'fi',
    ].join('\n');
    const result = await runRemote(script, { timeout: 60000 });
    const files = [];
    for (const line of String(result?.stdout || '').split(/\r?\n/)) {
        const match = line.match(/^([a-zA-Z-])\t(\d+)\t(.+)$/);
        if (!match) continue;
        if (match[1] !== 'f') continue;
        const absolute = match[3];
        if (!absolute.startsWith(`${root}/`)) continue;
        const relative = absolute.slice(root.length + 1);
        if (relative === '.run' || relative.startsWith('.run/')) continue;
        if (!relative.includes('/data/')) continue;
        files.push({ path: absolute, relative, size: Number(match[2]) || 0 });
    }
    files.sort((a, b) => a.relative.localeCompare(b.relative));
    return {
        success: true,
        sessionId: session?.id || '',
        root,
        scope: scopeLabel,
        files,
    };
}

export async function deleteRunFiles(sourceRunId, paths) {
    const { root } = await resolveRunStorageRoot(sourceRunId);
    if (!root) throw new Error('Run directory does not exist');
    const targets = [...new Set((paths || []).map((item) => assertRunFilePath(root, item).absolute))];
    if (targets.length === 0) return { success: true, deleted: 0 };
    const script = targets.map((item) => `rm -f -- ${shQuote(item)}`).join('\n');
    await runRemote(script, { timeout: 60000 });
    return { success: true, deleted: targets.length };
}

export async function keepRunFiles(sourceRunId, keepPaths, scope = '') {
    const listing = await getRunFileList(sourceRunId, scope);
    const keep = new Set((keepPaths || []).map((item) => String(item || '')));
    const remove = listing.files.filter((file) => !keep.has(file.path)).map((file) => file.path);
    await deleteRunFiles(sourceRunId, remove);
    return { success: true, deleted: remove.length, kept: listing.files.length - remove.length };
}

export async function moveRunFiles(sourceRunId, paths, targetDir, options = {}) {
    const { root, session: moveSession } = await resolveRunStorageRoot(sourceRunId);
    if (!root) throw new Error('Run directory does not exist');
    const planSamples = Array.isArray(moveSession?.plan_json?.samples) ? moveSession.plan_json.samples : [];
    const sampleByDir = new Map(planSamples.map((sample) => [String(sample.dirName || ''), sample]));
    const inferSampleName = (dirName) => {
        const planSample = sampleByDir.get(String(dirName || ''));
        const direct = String(sampleNames[dirName] || (planSample ? sampleNames[planSample.sampleKey] : '') || '').trim();
        if (direct) return direct.replace(/[\\/\0]/g, '_');
        if (!planSample) return '';
        const allInputs = planSamples.map((sample) => sample.inputs || {});
        const keys = [...new Set(allInputs.flatMap((inputs) => Object.keys(inputs)))];
        const varying = keys.filter((key) => new Set(allInputs.map((inputs) => String(inputs[key] ?? ''))).size > 1);
        const key = varying[0] || keys[0];
        const raw = key ? planSample.inputs?.[key] : '';
        const base = String(raw || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
        return base.replace(/\.(?:fastq|fq|fastq\.gz|fq\.gz|bam|sam|sra|fa|fasta|fna|gff3?|gtf|txt|csv|tsv)$/i, '').replace(/[\\/\0]/g, '_');
    };
    const target = path.isAbsolute(String(targetDir || ''))
        ? path.posix.normalize(String(targetDir))
        : path.posix.join(root, String(targetDir || '').replace(/^\/+/, ''));
    if (!target || target === root || target === '/') {
        throw new Error('Choose a target directory other than the run root');
    }
    if (target.startsWith(`${root}/`)) {
        const targetRelative = target.slice(root.length + 1);
        if (targetRelative === '.run' || targetRelative.startsWith('.run/')) {
            throw new Error('Cannot move files into controller metadata');
        }
    }
    const mergeSamples = options.mergeSamples === true;
    const mergeSteps = options.mergeSteps === true;
    const copyOnly = options.copyOnly === true;
    const useSampleNames = options.useSampleNames === true && !mergeSamples;
    const sampleNames = options.sampleNames && typeof options.sampleNames === 'object' ? options.sampleNames : {};
    const onConflict = ['rename', 'skip', 'abort'].includes(options.onConflict) ? options.onConflict : 'rename';
    const entries = [];
    for (const item of paths || []) {
        const source = assertRunFilePath(root, item);
        if (source.absolute === target || target.startsWith(`${source.absolute}/`)) continue;
        const match = source.relative.match(/^samples\/([^/]+)\/tasks\/([^/]+)\/data\/(.+)$/);
        let destination;
        if (match) {
            const parts = [];
            if (!mergeSamples) {
                const sampleName = useSampleNames ? inferSampleName(match[1]) : '';
                parts.push(sampleName || match[1]);
            }
            if (!mergeSteps) parts.push(`tasks/${match[2]}`, 'data');
            parts.push(match[3]);
            destination = path.posix.join(target, ...parts);
        } else {
            destination = path.posix.join(target, source.relative);
        }
        if (destination === source.absolute) continue;
        entries.push({ source: source.absolute, destination });
    }
    if (entries.length === 0) return { success: true, moved: [], skipped: 0, renamed: 0 };

    const existingResult = await runRemote(
        `if [ -d ${shQuote(target)} ]; then find ${shQuote(target)} -type f -printf '%p\\n' 2>/dev/null; fi`,
        { timeout: 60000 }
    );
    const used = new Set(String(existingResult?.stdout || '').split(/\r?\n/).filter(Boolean));
    const planned = [];
    const conflicts = [];
    const skippedEntries = [];
    for (const entry of entries) {
        let destination = entry.destination;
        if (used.has(destination)) {
            if (onConflict === 'abort') {
                conflicts.push(destination);
                continue;
            }
            if (onConflict === 'skip') {
                skippedEntries.push(entry);
                continue;
            }
            const ext = path.posix.extname(destination);
            const base = ext ? destination.slice(0, -ext.length) : destination;
            let index = 2;
            while (used.has(`${base}_${index}${ext}`)) index += 1;
            destination = `${base}_${index}${ext}`;
        }
        used.add(destination);
        planned.push({ ...entry, originalDestination: entry.destination, destination });
    }
    if (onConflict === 'abort' && conflicts.length > 0) {
        return { success: false, error: 'Conflict', conflicts: [...new Set(conflicts)] };
    }
    if (planned.length > 0) {
        const commands = planned
            .map((entry) => `mkdir -p -- ${shQuote(path.posix.dirname(entry.destination))}\n${copyOnly ? 'cp -a' : 'mv -n'} -- ${shQuote(entry.source)} ${shQuote(entry.destination)}`)
            .join('\n');
        await runRemote(commands, { timeout: 60000 });
    }
    return {
        success: true,
        moved: copyOnly ? [] : planned.map((entry) => ({ from: entry.source, to: entry.destination })),
        copied: copyOnly ? planned.map((entry) => ({ from: entry.source, to: entry.destination })) : [],
        copyOnly,
        skipped: skippedEntries.length,
        renamed: planned.filter((entry) => entry.destination !== entry.originalDestination).length,
    };
}

export async function deleteRunOrphanFolders(paths) {
    const requested = [...new Set((Array.isArray(paths) ? paths : []).map((item) => String(item || '').replace(/\/+$/, '')).filter(Boolean))];
    if (requested.length === 0) return { success: true, deleted: [] };
    const homeResult = await runRemote('printf %s "$HOME"');
    const home = String(homeResult?.stdout || '').trim().replace(/\/+$/, '');
    if (!home) throw new Error('Unable to read remote HOME');
    const base = `${home}/.bioslurm/run`;
    const sessions = await listRunSessions('', 100000).catch(() => []);
    const known = new Set(sessions.map((session) => String(session.remote_root || '').replace(/\/+$/, '')).filter(Boolean));
    const safe = [];
    for (const item of requested) {
        if (item === base || !item.startsWith(`${base}/`)) continue;
        if (known.has(item)) continue;
        safe.push(item);
    }
    if (safe.length === 0) return { success: true, deleted: [] };
    const script = safe.map((item) => `rm -rf -- ${shQuote(item)}`).join('\n');
    await runRemote(script, { timeout: 120000 });
    return { success: true, deleted: safe };
}

export async function restoreRunRecord(sourceRunId) {
    const record = await getSoftwareRun(sourceRunId);
    if (!record) throw new Error('Job not found');
    const config = { ...(record.config || {}) };
    delete config.hidden;
    delete config.hidden_at;
    await saveSoftwareRun({
        id: record.id,
        user_uuid: record.user_uuid,
        name: record.name,
        status: record.status,
        command_flow_id: record.command_flow_id,
        command_flow_name: record.command_flow_name,
        result: record.result,
        error_message: record.error_message,
        started_at: record.started_at,
        finished_at: record.finished_at,
        config,
    });
    return { success: true, hidden: false };
}

export async function hideRunRecord(sourceRunId) {
    const record = await getSoftwareRun(sourceRunId);
    if (!record) throw new Error('Job not found');
    await saveSoftwareRun({
        id: record.id,
        user_uuid: record.user_uuid,
        name: record.name,
        status: record.status,
        command_flow_id: record.command_flow_id,
        command_flow_name: record.command_flow_name,
        result: record.result,
        error_message: record.error_message,
        started_at: record.started_at,
        finished_at: record.finished_at,
        config: {
            ...(record.config || {}),
            hidden: true,
            hidden_at: new Date().toISOString(),
        },
    });
    return { success: true, hidden: true, deletedSessions: 0 };
}

export async function deleteRunRecord(sourceRunId, options = {}) {
    if (!sourceRunId) throw new Error('Job not found');
    if (!options.deleteFiles) return hideRunRecord(sourceRunId);
    const record = await getSoftwareRun(sourceRunId);
    const sessions = await listRunSessionsBySource(sourceRunId).catch(() => []);
    const active = sessions.some((session) => ['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown'].includes(session.status));
    if (active) throw new Error('Run is still active and cannot be deleted');
    if (options.deleteFiles) {
        const roots = runFolderRoots(sessions, record);
        const safeRoots = [...new Set(roots.map((root) => assertCleanableRunRoot(root)))];
        if (safeRoots.length > 0) {
            const script = safeRoots.map((root) => `rm -rf -- ${shQuote(root)}`).join('\n');
            try {
                await runRemote(script, { timeout: 60000 });
            } catch (error) {
                throw new Error(`Failed to delete run folders: ${error.message}`);
            }
        }
    }
    const runIds = [...new Set(sessions.map((session) => session.id).filter(Boolean))];
    if (runIds.length > 0) {
        const placeholders = runIds.map(() => '?').join(', ');
        // Remove child rows first so no run task/sample/session data is orphaned.
        await executeRunDb(
            `DELETE FROM run_task_dep
             WHERE task_id IN (SELECT id FROM run_task WHERE run_id IN (${placeholders}))
                OR depends_on_task_id IN (SELECT id FROM run_task WHERE run_id IN (${placeholders}))`,
            [...runIds, ...runIds]
        );
        for (const table of ['run_event', 'run_job_attempt', 'run_slurm_job', 'run_revision', 'run_task', 'run_sample']) {
            await executeRunDb(`DELETE FROM ${table} WHERE run_id IN (${placeholders})`, runIds);
        }
        await executeRunDb(`DELETE FROM run_session WHERE id IN (${placeholders})`, runIds);
    }
    await deleteSoftwareRun(sourceRunId);
    return { success: true, deletedSessions: runIds.length };
}

export async function cleanRun(sourceRunId, keepRunId = '') {
    const record = await getSoftwareRun(sourceRunId);
    if (!record) throw new Error('作业记录不存在');
    const sessions = await listRunSessionsBySource(sourceRunId);
    const keepId = sessions.some((session) => session.id === keepRunId) ? keepRunId : '';
    const roots = new Set();
    for (const session of sessions) {
        const root = session.remote_root || session.config_json?.intermediate_dir || record.config?.intermediate_dir || '';
        reportRunStage(sourceRunId, session.id, '清理旧运行', root);
        if (['preparing', 'running', 'unknown'].includes(session.status)) {
            await updateRunSession(session.id, { status: 'canceling', error: '正在清理' }).catch(() => {});
        }
        try {
            await stopLegacySession(session, root);
            if (root) roots.add(root);
        } catch (error) {
            throw new Error(`停止旧运行失败: ${error.message}`);
        }
    }
    if (record.config?.intermediate_dir) roots.add(record.config.intermediate_dir);
    for (const root of roots) {
        if (!root) continue;
        const jobs = await readRemoteJson(runMetaFile(root, 'slurm/jobs.json'), {}).catch(() => ({}));
        const gpuJobs = await readRemoteJson(runMetaFile(root, 'slurm/gpu-jobs.json'), {}).catch(() => ({}));
        const jobIds = [
            ...Object.values(jobs || {}),
            ...Object.values(gpuJobs || {}),
        ].map((job) => String(job?.jobId || '')).filter(Boolean);
        if (jobIds.length > 0) {
            await runRemote(jobIds.map((jobId) => `scancel ${shQuote(jobId)} 2>/dev/null || true`).join('\n')).catch(() => {});
        }
    }
    for (const root of roots) {
        const safeRoot = assertCleanableRunRoot(root);
        reportRunStage(sourceRunId, '', '删除远端运行目录', safeRoot);
        try {
            await runRemote(`rm -rf -- ${shQuote(safeRoot)}`);
        } catch (error) {
            throw new Error(`删除远端运行目录失败 ${safeRoot}: ${error.message}`);
        }
    }
    for (const session of sessions) {
        if (session.id !== keepId) await deleteRunSession(session.id).catch(() => {});
    }
    let resetSession = null;
    if (keepId) {
        resetSession = await resetRunForClean(keepId);
        if (resetSession?.plan_json?.samples) {
            for (const sample of resetSession.plan_json.samples) {
                for (const task of sample.tasks || []) {
                    delete task.stepChanged;
                    delete task.previousStepHash;
                }
            }
            await updateRunSession(keepId, { plan_json: resetSession.plan_json }).catch(() => {});
        }
        await addRunEvent({
            runId: keepId,
            type: 'run_cleaned',
            payload: { message: '已清理远端运行目录，等待开始执行' },
        }).catch(() => {});
        await updateRunSession(keepId, { status: 'failed', error: '已清理远端运行目录，点击开始执行重新运行' }).catch(() => {});
    }
    reportRunStage(sourceRunId, keepId, '清理完成', '点击开始执行重新运行');
    return resetSession;
}

async function launchSlurmRun({ id, record, config, plan }) {
    try {
        const root = await ensureRemoteDir(config.intermediate_dir);
        await updateRunSession(id, {
            mode: 'slurm',
            remote_root: root,
            controller_instance: 'orchestrator',
            controller_version: '1.84.0',
            last_heartbeat_at: Date.now(),
        });
        reportRunStage(record?.id || '', id, '启动 Orchestrator', 'Slurm 模式');
        await startOrchestratorRun({
            runId: id,
            runRoot: root,
            stateFile: runMetaFile(root, 'state.json'),
            plan,
            config,
            mode: 'slurm',
            sampleCpus: Math.max(1, Number(config.slurm?.cpusPerSample) || 1),
            sourceRunId: record?.id || '',
        });
        const updated = await updateRunSession(id, {
            status: 'running',
            mode: 'slurm',
            remote_root: root,
            controller_instance: 'orchestrator',
            controller_version: '1.84.0',
            started_at: Date.now(),
            last_heartbeat_at: Date.now(),
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'running',
                started_at: new Date().toISOString(),
            }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'run_started', payload: { engine: 'orchestrator', mode: 'slurm' } });
        return updated;
    } catch (error) {
        reportRunStage(record?.id || '', id, 'startFailed', error.message || '未知错误');
        const now = Date.now();
        for (const sample of await listRunSamples(id)) {
            if (['completed', 'failed', 'canceled'].includes(sample.status)) continue;
            await updateRunSample(sample.id, {
                status: 'failed',
                finished_at: now,
                error: error.message,
            }).catch(() => {});
        }
        for (const task of await listRunTasks(id)) {
            if (['completed', 'failed', 'canceled'].includes(task.status)) continue;
            await updateRunTask(task.id, {
                status: 'failed',
                finished_at: now,
                error: error.message,
            }).catch(() => {});
        }
        await updateRunSession(id, {
            status: 'failed',
            error: error.message,
            finished_at: now,
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'failed',
                error_message: error.message,
            }).catch(() => {});
        }
        await addRunEvent({
            runId: id,
            type: 'run_failed',
            payload: {
                error: error.message,
                intermediateDir: config.intermediate_dir || '',
            },
        }).catch(() => {});
        throw error;
    }
}

async function markMissingSamplesDeleted(runId, plan) {
    const samples = await listRunSamples(runId);
    const desired = new Set((plan?.samples || []).map((sample) => sample.sampleKey));
    const deleted = [];
    for (const sample of samples) {
        if (desired.has(sample.sample_key) || sample.status === 'deleted') continue;
        await updateRunSample(sample.id, { status: 'deleted', finished_at: Date.now() }).catch(() => {});
        deleted.push(sample.sample_key);
    }
    return deleted;
}

async function reconcileRunTasksForPlan(runId, plan) {
    const dbSamples = await listRunSamples(runId);
    const dbTasks = await listRunTasks(runId);
    const sampleByKey = new Map(dbSamples.map((sample) => [sample.sample_key, sample]));
    const sampleKeyById = new Map(dbSamples.map((sample) => [sample.id, sample.sample_key]));
    const deletedSampleIds = new Set(dbSamples.filter((sample) => sample.status === 'deleted').map((sample) => sample.id));
    const desired = new Map();
    for (const sample of plan.samples || []) {
        for (const task of sample.tasks || []) {
            desired.set(task.stepKey || `${sample.sampleIndex}:${task.nodeId}`, { sample, task });
        }
    }
    const matched = new Map();
    const stale = [];
    const staleTasks = [];
    for (const dbTask of dbTasks) {
        if (deletedSampleIds.has(dbTask.sample_id)) continue;
        const sampleKey = sampleKeyById.get(dbTask.sample_id);
        const planKey = sampleKey ? `${plan.samples.findIndex((sample) => sample.sampleKey === sampleKey)}:${dbTask.node_id}` : '';
        const target = desired.get(planKey);
        if (target) matched.set(planKey, dbTask);
        else {
            stale.push(dbTask.id);
            if (dbTask.status !== 'pending' || Number(dbTask.attempt) > 0) {
                staleTasks.push({
                    taskKey: dbTask.task_key,
                    sampleKey,
                    nodeId: dbTask.node_id,
                    logicalPath: dbTask.logical_path || '',
                    workdir: dbTask.workdir || '',
                    status: dbTask.status || 'completed',
                    attempt: Number(dbTask.attempt) || 0,
                    finishedAt: dbTask.finished_at || null,
                    error: dbTask.error || '',
                });
            }
        }
    }
    await deleteRunTaskDepsByRunId(runId);
    if (stale.length > 0) await deleteRunTasksByIds(stale);

    for (const [planKey, dbTask] of matched) {
        const { task } = desired.get(planKey);
        if (dbTask.task_key !== task.taskKey) {
            await updateRunTask(dbTask.id, { task_key: `__tmp__${dbTask.id}` });
        }
    }
    const taskIdByTaskKey = new Map();
    for (const [planKey, dbTask] of matched) {
        const { sample, task } = desired.get(planKey);
        const oldDirName = String(dbTask.workdir || '').split('/').filter(Boolean).pop();
        if (oldDirName && task.dirName) task.dirName = oldDirName;
        const patch = {};
        if (dbTask.task_key !== task.taskKey) patch.task_key = task.taskKey;
        if (Number(dbTask.seq) !== Number(task.seq)) patch.seq = task.seq;
        if (String(dbTask.logical_path || '') !== String(task.logicalPath || '')) patch.logical_path = task.logicalPath;
        if (Object.keys(patch).length > 0) await updateRunTask(dbTask.id, patch);
        taskIdByTaskKey.set(task.taskKey, dbTask.id);
        if (!sampleByKey.get(sample.sampleKey)) {
            throw new Error('运行样本记录不完整');
        }
    }

    const missing = [];
    for (const [planKey, { sample, task }] of desired) {
        if (matched.has(planKey)) continue;
        const sampleRow = sampleByKey.get(sample.sampleKey);
        if (!sampleRow) continue;
        missing.push({
            id: task.id,
            run_id: runId,
            sample_id: sampleRow.id,
            task_key: task.taskKey,
            seq: task.seq,
            node_id: task.nodeId,
            logical_path: task.logicalPath,
            workdir: `samples/${sample.dirName}/tasks/${task.dirName}`,
            status: 'pending',
            attempt: 0,
            command_hash: crypto.createHash('sha256').update(String(task.command || '')).digest('hex'),
        });
    }
    if (missing.length > 0) await createRunTasks(missing);
    for (const row of missing) taskIdByTaskKey.set(row.task_key, row.id);

    const deps = [];
    for (const sample of plan.samples || []) {
        for (const task of sample.tasks || []) {
            const id = taskIdByTaskKey.get(task.taskKey);
            if (!id) continue;
            for (const dependencyKey of task.dependsOn || []) {
                const dependencyId = taskIdByTaskKey.get(dependencyKey);
                if (dependencyId) deps.push({ task_id: id, depends_on_task_id: dependencyId });
            }
        }
    }
    if (deps.length > 0) await createRunTaskDeps(deps);
    return staleTasks;
}

async function refreshReferenceLinksForPlan(root, plan) {
    if (!root || !plan) return;
    for (const sample of plan.samples || []) {
        for (const task of sample.tasks || []) {
            if (task.kind !== 'reference' || !task.referenceSampleKey || !task.referenceTaskKey) continue;
            const sourceSample = (plan.samples || []).find((item) => item.sampleKey === task.referenceSampleKey);
            const sourceTask = (sourceSample?.tasks || []).find((item) => item.taskKey === task.referenceTaskKey);
            if (!sourceSample || !sourceTask) continue;
            const sourceDir = `${root}/samples/${sourceSample.dirName}/tasks/${sourceTask.dirName}/data`;
            const targetDir = `${root}/samples/${sample.dirName}/tasks/${task.dirName}/data`;
            const script = [
                'set -e',
                `if [ -d ${shQuote(sourceDir)} ]; then`,
                `  mkdir -p ${shQuote(targetDir)}`,
                `  for f in ${shQuote(targetDir)}/*; do`,
                '    [ -e "$f" ] || continue',
                '    rm -rf "$f"',
                '  done',
                `  for f in ${shQuote(sourceDir)}/*; do`,
                '    [ -e "$f" ] || continue',
                '    base=$(basename "$f")',
                `    ln -sfn "$f" ${shQuote(targetDir)}/"$base"`,
                '  done',
                'fi',
            ].join('\n');
            await runRemote(script, { timeout: 30000 }).catch(() => {});
        }
    }
}

export async function deleteStaleTaskDir(id, taskKey) {
    const session = await getRunSession(id);
    if (!session) throw new Error('运行记录不存在');
    const plan = session.plan_json || {};
    const staleTasks = Array.isArray(plan.staleTasks) ? plan.staleTasks : [];
    const target = staleTasks.find((task) => task.taskKey === taskKey);
    if (!target) throw new Error('找不到该残留步骤');
    const root = String(session.remote_root || session.config_json?.intermediate_dir || '').replace(/\/+$/, '');
    if (!root || !target.workdir) throw new Error('找不到该步骤目录');
    const dir = `${root}/${target.workdir}`;
    if (!dir.startsWith(`${root}/samples/`)) throw new Error('拒绝删除不安全路径');
    await runRemote(`rm -rf ${shQuote(dir)}`);
    plan.staleTasks = staleTasks.filter((task) => task.taskKey !== taskKey);
    await updateRunSession(id, { plan_json: plan });
    await addRunEvent({ runId: id, type: 'stale_task_dir_deleted', payload: { taskKey } }).catch(() => {});
    return getRunSession(id);
}

export async function reloadRunPlan(id) {
    const session = await getRunSession(id);
    if (!session) throw new Error('运行记录不存在');
    if (['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling'].includes(session.status)) {
        throw new Error('运行仍在执行中，不能重载计划');
    }
    const record = session.source_run_id ? await getSoftwareRun(session.source_run_id) : null;
    let config = await applySlurmPreferences(record?.config || session.config_json || {}, record?.user_uuid || session.user_uuid || getUserUuid() || '');
    if (!config.flow_snapshot && record?.command_flow_id) {
        const flowRecord = await getCommandById(record.command_flow_id);
        const content = typeof flowRecord?.content_json === 'string'
            ? (() => { try { return JSON.parse(flowRecord.content_json); } catch { return null; } })()
            : flowRecord?.content_json;
        if (content) config.flow_snapshot = content;
    }
    const oldPlan = session.plan_json;
    const oldStale = new Map((oldPlan?.staleTasks || []).map((task) => [`${task.sampleKey}:${task.taskKey}`, task]));
    const oldHashes = new Map();
    const oldTasks = new Map();
    for (const sample of oldPlan?.samples || []) {
        for (const task of sample.tasks || []) {
            const key = task.stepKey || `${sample.sampleIndex}:${task.nodeId}`;
            oldHashes.set(key, task.stepHash || '');
            oldTasks.set(key, task);
        }
    }
    const snapshot = buildRunSnapshot({ ...(record || {}), config });
    const plan = buildRunPlan({ runId: session.id, config, snapshot });
    plan.runId = session.id;
    const restoredNodes = new Set();
    for (const sample of plan.samples || []) {
        for (const task of sample.tasks || []) {
            restoredNodes.add(`${sample.sampleKey}:${task.nodeId}`);
            const stepKey = task.stepKey || `${sample.sampleIndex}:${task.nodeId}`;
            const oldHash = oldHashes.get(stepKey);
            const oldTask = oldTasks.get(stepKey);
            if (oldHash && task.stepHash && oldHash !== task.stepHash) {
                task.stepChanged = true;
            } else if (oldTask?.stepChanged) {
                // A reload must not clear an existing "step changed" warning.
                // It stays until the step is actually rerun.
                task.stepChanged = true;
            }
        }
    }
    for (const [key, task] of oldStale) {
        if (restoredNodes.has(`${task.sampleKey}:${task.nodeId}`)) oldStale.delete(key);
    }
    const planErrors = validatePlan(plan);
    if (planErrors.length > 0) throw new Error(planErrors.join('；'));
    const inputFingerprint = await buildInputFingerprint(plan);
    const signature = buildRunSignature(plan, inputFingerprint);
    await markMissingSamplesDeleted(session.id, plan);
    await refreshReferenceLinksForPlan(session.remote_root || config.intermediate_dir || '', plan);
    const staleTasks = await reconcileRunTasksForPlan(session.id, plan);
    for (const task of staleTasks) oldStale.set(`${task.sampleKey}:${task.taskKey}`, task);
    plan.staleTasks = [...oldStale.values()];
    const updated = await updateRunSession(session.id, {
        config_json: config,
        snapshot_json: snapshot,
        plan_json: plan,
        signature,
        input_fingerprint: inputFingerprint,
        total_samples: plan.samples.length,
        max_parallel_samples: plan.maxParallelSamples || 1,
        output_root: config.intermediate_dir || session.output_root || '',
        updated_at: Date.now(),
    });
    await appendRunRevision(updated, 'run_plan_reloaded');
    await addRunEvent({ runId: session.id, type: 'run_plan_reloaded', payload: { status: session.status } }).catch(() => {});
    return updated;
}

async function createPendingRunForRecord(record) {
    const sourceRunId = record?.id || '';
    if (!sourceRunId) throw new Error('作业记录不存在');
    const existing = await getRunSessionBySource(sourceRunId);
    if (existing) return existing;
    const errors = validateRunRecord(record);
    if (errors.length > 0) throw new Error(errors.join('；'));
    let config = record.config || {};
    const runMode = config.run_mode || 'direct';
    config = await applySlurmPreferences(config, record.user_uuid || getUserUuid() || '');
    if (!config.flow_snapshot && record.command_flow_id) {
        const flowRecord = await getCommandById(record.command_flow_id);
        const content = typeof flowRecord?.content_json === 'string'
            ? (() => { try { return JSON.parse(flowRecord.content_json); } catch { return null; } })()
            : flowRecord?.content_json;
        if (content) config.flow_snapshot = content;
    }
    const id = makeRunId();
    const snapshot = buildRunSnapshot({ ...record, config });
    const plan = buildRunPlan({ runId: id, config, snapshot });
    const planErrors = validatePlan(plan);
    if (planErrors.length > 0) throw new Error(planErrors.join('；'));
    const signature = buildRunSignature(plan, '');
    const now = Date.now();
    await createRunSession({
        id,
        user_uuid: record.user_uuid || getUserUuid() || '',
        server_connect_id: getServerConnectId() || '',
        server_name: '',
        root_flow_id: record.command_flow_id || '',
        source_run_id: sourceRunId,
        name: record.name || '未命名作业',
        mode: runMode,
        status: 'pending',
        config_json: config,
        snapshot_json: snapshot,
        plan_json: plan,
        signature,
        input_fingerprint: '',
        total_samples: plan.samples.length,
        max_parallel_samples: plan.maxParallelSamples || 1,
        output_root: config.intermediate_dir || '',
        created_at: now,
        updated_at: now,
    });
    await appendRunRevision({
        id,
        plan_json: plan,
        config_json: config,
        snapshot_json: snapshot,
        signature,
        input_fingerprint: '',
    }, 'run_prepared');
    await createRunSamples(plan.samples.map((sample) => ({
        id: makeSampleId(id, sample.sampleIndex),
        run_id: id,
        sample_index: sample.sampleIndex,
        sample_key: sample.sampleKey,
        status: 'pending',
        workdir: `samples/${sample.dirName}`,
        input_json: sample.inputs,
        snapshot_revision: 1,
    })));
    const taskRows = [];
    for (const sample of plan.samples) {
        const sampleId = makeSampleId(id, sample.sampleIndex);
        for (const task of sample.tasks) {
            taskRows.push({
                id: task.id,
                run_id: id,
                sample_id: sampleId,
                task_key: task.taskKey,
                seq: task.seq,
                node_id: task.nodeId,
                logical_path: task.logicalPath,
                workdir: `samples/${sample.dirName}/tasks/${task.dirName}`,
                status: 'pending',
                command_hash: crypto.createHash('sha256').update(String(task.command || '')).digest('hex'),
            });
        }
    }
    await createRunTasks(taskRows);
    const taskIdByKey = new Map(taskRows.map((row) => [row.task_key, row.id]));
    const taskDeps = [];
    for (const sample of plan.samples) {
        for (const task of sample.tasks || []) {
            for (const depKey of task.dependsOn || []) {
                const depId = taskIdByKey.get(depKey);
                const taskId = taskIdByKey.get(task.taskKey);
                if (depId && taskId) taskDeps.push({ task_id: taskId, depends_on_task_id: depId });
            }
        }
    }
    await createRunTaskDeps(taskDeps);
    await addRunEvent({ runId: id, type: 'run_prepared', payload: { samples: plan.samples.length } }).catch(() => {});
    return getRunSession(id);
}

export async function prepareRun(recordOrId) {
    const record = typeof recordOrId === 'string' ? await getSoftwareRun(recordOrId) : recordOrId;
    if (!record) throw new Error('作业记录不存在');
    return createPendingRunForRecord(record);
}

function planTaskMap(plan) {
    const map = new Map();
    for (const sample of plan?.samples || []) {
        for (const task of sample.tasks || []) {
            map.set(`${sample.sampleKey}:${task.nodeId}`, { sample, task });
        }
    }
    return map;
}

function buildPlanChanges(oldPlan, newPlan, oldConfig = {}, newConfig = {}) {
    const changes = [];
    if (!oldPlan || !newPlan) return changes;
    const oldSamples = new Map((oldPlan.samples || []).map((sample) => [sample.sampleKey, sample]));
    const newSamples = new Map((newPlan.samples || []).map((sample) => [sample.sampleKey, sample]));
    const addedSamples = new Set();
    const removedSamples = new Set();
    const inputChangedSamples = new Set();
    for (const [sampleKey, sample] of newSamples) {
        const previous = oldSamples.get(sampleKey);
        if (!previous) {
            addedSamples.add(sampleKey);
            changes.push({ type: 'added', category: 'inputs', label: '样本 ' + sampleKey });
            continue;
        }
        if (JSON.stringify(previous.inputs || {}) !== JSON.stringify(sample.inputs || {})) {
            inputChangedSamples.add(sampleKey);
            changes.push({ type: 'config', category: 'inputs', label: '样本 ' + sampleKey + ' 输入参数', fields: ['inputs'] });
        }
    }
    for (const sampleKey of oldSamples.keys()) {
        if (!newSamples.has(sampleKey)) {
            removedSamples.add(sampleKey);
            changes.push({ type: 'removed', category: 'inputs', label: '样本 ' + sampleKey });
        }
    }

    function inputVariants(sample) {
        const variants = [];
        for (const value of Object.values(sample?.inputs || {})) {
            const text = String(value || '').trim();
            if (!text) continue;
            variants.push(text);
            const base = text.replace(/^.*[\\/]/, '');
            if (base && base !== text) variants.push(base);
        }
        return [...new Set(variants)].filter((item) => item.length > 1).sort((a, b) => b.length - a.length);
    }

    function normalizeText(value, sample, variants) {
        let text = String(value ?? '');
        for (const variant of variants) text = text.split(variant).join('<input>');
        return text;
    }

    function normalizePlaceholders(placeholders, sample) {
        const variants = inputVariants(sample);
        const normalized = {};
        for (const key of Object.keys(placeholders || {}).sort()) {
            normalized[key] = normalizeText(placeholders[key], sample, variants);
        }
        return JSON.stringify(normalized);
    }

    function dependencyNodeIds(task) {
        return (task.dependsOn || [])
            .map((key) => String(key).split(':').slice(1, -1).join(':'))
            .sort();
    }

    function taskDefinition(task, sample) {
        const variants = inputVariants(sample);
        return {
            kind: String(task.kind || ''),
            command: normalizeText(task.command, sample, variants),
            placeholders: normalizePlaceholders(task.placeholders, sample),
            dependsOn: dependencyNodeIds(task),
            cpu: task.cpu === undefined || task.cpu === null || task.cpu === '' ? null : Number(task.cpu),
            gpu: task.gpu === undefined || task.gpu === null || task.gpu === '' ? null : Number(task.gpu),
            memoryGb: task.memoryGb === undefined || task.memoryGb === null || task.memoryGb === '' ? null : Number(task.memoryGb),
            linkNames: (task.links || []).map((link) => String(link.name || '')).sort(),
            extractor: JSON.stringify(task.extractorConfig || null),
            branch: JSON.stringify(task.branchConfig || null),
        };
    }

    for (const [sampleKey, sample] of newSamples) {
        if (addedSamples.has(sampleKey) || removedSamples.has(sampleKey)) continue;
        const previousSample = oldSamples.get(sampleKey);
        const oldTasks = new Map((previousSample?.tasks || []).map((task) => [task.nodeId, task]));
        const newTasks = new Map((sample.tasks || []).map((task) => [task.nodeId, task]));
        for (const [nodeId, task] of newTasks) {
            const previous = oldTasks.get(nodeId);
            if (!previous) {
                changes.push({ type: 'added', category: 'flow', sampleKey, label: task.logicalPath || nodeId });
                continue;
            }
            const before = taskDefinition(previous, previousSample);
            const after = taskDefinition(task, sample);
            const fields = [];
            if (before.command !== after.command) fields.push('command');
            if (before.placeholders !== after.placeholders) fields.push('placeholders');
            if (JSON.stringify(before.dependsOn) !== JSON.stringify(after.dependsOn)) fields.push('dependencies');
            if (before.kind !== after.kind) fields.push('type');
            if (before.extractor !== after.extractor) fields.push('extractor');
            if (before.branch !== after.branch) fields.push('branch');
            if (!inputChangedSamples.has(sampleKey)
                && JSON.stringify(before.linkNames) !== JSON.stringify(after.linkNames)) fields.push('input_files');
            const resourcesChanged = (before.cpu !== null && after.cpu !== null && before.cpu !== after.cpu)
                || (before.gpu !== null && after.gpu !== null && before.gpu !== after.gpu)
                || (before.memoryGb !== null && after.memoryGb !== null && before.memoryGb !== after.memoryGb);
            if (resourcesChanged) fields.push('resources');
            if (fields.length > 0) {
                changes.push({ type: 'changed', category: 'flow', sampleKey, label: task.logicalPath || nodeId, fields });
            }
        }
        for (const [nodeId, task] of oldTasks) {
            if (!newTasks.has(nodeId)) {
                changes.push({ type: 'removed', category: 'flow', sampleKey, label: task.logicalPath || nodeId });
            }
        }
    }

    const configLabels = [
        ['intermediate_dir', 'intermediate_dir'],
        ['run_mode', 'run_mode'],
        ['max_parallel_samples', 'max_parallel_samples'],
        ['direct', 'direct'],
        ['slurm', 'slurm'],
        ['pre_selections', 'pre_selections'],
        ['pre_selection_values', 'pre_selection_values'],
    ];
    const configCategory = {
        intermediate_dir: 'runmode', run_mode: 'runmode', max_parallel_samples: 'runmode',
        direct: 'runmode', slurm: 'runmode',
        pre_selections: 'inputs', pre_selection_values: 'inputs', input_meta: 'inputs', input_files: 'inputs',
    };
    for (const [key, label] of configLabels) {
        if (JSON.stringify(oldConfig?.[key] ?? null) !== JSON.stringify(newConfig?.[key] ?? null)) {
            changes.push({ type: 'config', category: configCategory[key] || 'runmode', label, fields: [label] });
        }
    }
    const commandMap = (commands) => {
        const map = new Map();
        for (const item of Array.isArray(commands) ? commands : []) {
            const key = item.hierarchy || item.name || '';
            if (key) map.set(key, item);
        }
        return map;
    };
    const oldCommands = commandMap(oldConfig?.commands);
    const newCommands = commandMap(newConfig?.commands);
    for (const [key, next] of newCommands) {
        const previous = oldCommands.get(key);
        if (!previous) {
            changes.push({ type: 'config', category: 'software', label: 'commands.' + key, fields: ['software_interface'] });
            continue;
        }
        const fields = [];
        if (String(previous.software_interface_id || '') !== String(next.software_interface_id || '')) fields.push('software_interface');
        if (String(previous.path || '') !== String(next.path || '')) fields.push('path');
        if (String(previous.activation_type || '') !== String(next.activation_type || '')) fields.push('activation_type');
        if (JSON.stringify(previous.activation_config || {}) !== JSON.stringify(next.activation_config || {})) fields.push('activation_config');
        if (fields.length > 0) changes.push({ type: 'config', category: 'software', label: 'commands.' + key, fields });
    }
    for (const key of oldCommands.keys()) {
        if (!newCommands.has(key)) changes.push({ type: 'config', category: 'software', label: 'commands.' + key, fields: ['software_interface'] });
    }
    return changes;
}


export async function getRunPlanStatus(id) {
    let session = await getRunSession(id);
    if (!session) session = await getRunSessionBySource(id);
    const sourceRunId = session?.source_run_id || id;
    const record = sourceRunId ? await getSoftwareRun(sourceRunId) : null;
    if (!record) {
        return { valid: false, errors: ['作业记录不存在'], sourcePlanVersion: 0, loadedPlanVersion: 0, changed: false };
    }
    const errors = [...validateRunRecord(record)];
    let latestPlan = null;
    let latestConfig = record.config || {};
    try {
        let config = await applySlurmPreferences(record.config || {}, record.user_uuid || getUserUuid() || '');
        if (!config.flow_snapshot && record.command_flow_id) {
            const flowRecord = await getCommandById(record.command_flow_id);
            const content = typeof flowRecord?.content_json === 'string'
                ? (() => { try { return JSON.parse(flowRecord.content_json); } catch { return null; } })()
                : flowRecord?.content_json;
            if (content) config.flow_snapshot = content;
        }
        latestConfig = config;
        const snapshot = buildRunSnapshot({ ...record, config });
        const plan = buildRunPlan({ runId: session?.id || id, config, snapshot });
        latestPlan = plan;
        errors.push(...validatePlan(plan));
    } catch (error) {
        errors.push(error.message || '生成计划失败');
    }
    const sourcePlanVersion = Number(record.config?.plan_version) || 0;
    const loadedPlanVersion = Number(session?.plan_json?.planVersion ?? session?.config_json?.plan_version) || 0;
    const uniqueErrors = [...new Set(errors.filter(Boolean))];
    const changes = session ? buildPlanChanges(session.plan_json, latestPlan, session.config_json || {}, latestConfig) : [];
    return {
        valid: uniqueErrors.length === 0,
        errors: uniqueErrors,
        sourcePlanVersion,
        loadedPlanVersion,
        changed: changes.length > 0,
        changes,
    };
}

export async function startRun(recordOrId) {
    const record = typeof recordOrId === 'string' ? await getSoftwareRun(recordOrId) : recordOrId;
    const sourceRunId = record?.id || '';
    const errors = validateRunRecord(record);
    if (errors.length > 0) throw new Error(errors.join('；'));
    let config = record.config || {};
    const runMode = config.run_mode || 'direct';
    config = await applySlurmPreferences(config, record.user_uuid || getUserUuid() || '');
    const previous = record.id ? await getRunSessionBySource(record.id) : null;
    if (previous && ['preparing', 'running', 'pausing', 'paused', 'resuming', 'unknown'].includes(previous.status)) {
        if (previous.controller_instance !== 'orchestrator') {
            // 旧版 controller 已经不再启动。历史 session 不能直接返回，否则“开始执行”
            // 会一直停在旧记录上，看起来像卡死。Direct 旧 session 直接迁到 Orchestrator。
            if (previous.mode !== 'slurm') {
                reportRunStage(sourceRunId, previous.id, '迁移旧运行到 Orchestrator');
                return restartRunController(previous.id);
            }
            await updateRunSession(previous.id, {
                status: 'failed',
                error: '旧版 Slurm 调度运行已失效，请重新创建运行',
                finished_at: Date.now(),
            }).catch(() => {});
        } else {
            if (previous.status === 'unknown' && (previous.mode !== 'slurm' || previous.controller_instance === 'orchestrator')) {
                return restartRunController(previous.id);
            }
            await ensureOrchestrator().catch(() => null);
            return previous;
        }
    }

    const id = makeRunId();
    reportRunStage(sourceRunId, '', '生成运行计划');
    if (!config.flow_snapshot && record.command_flow_id) {
        const flowRecord = await getCommandById(record.command_flow_id);
        const content = typeof flowRecord?.content_json === 'string'
            ? (() => { try { return JSON.parse(flowRecord.content_json); } catch { return null; } })()
            : flowRecord?.content_json;
        if (content) config.flow_snapshot = content;
    }
    const snapshot = buildRunSnapshot({ ...record, config });
    const plan = buildRunPlan({ runId: id, config, snapshot });
    const planErrors = validatePlan(plan);
    if (planErrors.length > 0) throw new Error(planErrors.join('；'));
    reportRunStage(sourceRunId, '', '计算输入指纹', `检查 ${plan.samples.reduce((sum, sample) => sum + (sample.tasks?.length || 0), 0)} 个计划任务`);
    const inputFingerprint = await buildInputFingerprint(plan);
    const signature = buildRunSignature(plan, inputFingerprint);

    reportRunStage(sourceRunId, '', '检查可复用运行');
    const previousSessions = record.id ? await listRunSessionsBySource(record.id) : [];
    const latest = previousSessions[0] || null;
    let reusable = null;
    if (latest && ['completed', 'failed', 'canceled', 'pending', 'queued'].includes(latest.status)) {
        const previousRoot = String(latest.remote_root || latest.config_json?.intermediate_dir || '').replace(/\/+$/, '');
        const nextRoot = String(config.intermediate_dir || '').replace(/\/+$/, '');
        const previousSamples = latest.plan_json?.samples;
        const sameSamples = Array.isArray(previousSamples)
            && previousSamples.length === plan.samples.length
            && previousSamples.every((sample, index) => sample.sampleKey === plan.samples[index].sampleKey);
        const canReuseController = latest.controller_instance === 'orchestrator' || latest.mode !== 'slurm';
        if (sameSamples && canReuseController && (!previousRoot || !nextRoot || previousRoot === nextRoot)) reusable = latest;
    }
    if (reusable) {
        const previousHashes = new Map();
        try {
            const previousPlan = buildRunPlan({
                runId: reusable.id,
                config: reusable.config_json || {},
                snapshot: reusable.snapshot_json || {},
            });
            for (const sample of previousPlan.samples || []) {
                for (const task of sample.tasks || []) {
                    if (task.stepHash) previousHashes.set(task.stepKey || task.taskKey, task.stepHash);
                }
            }
        } catch { /* old snapshot may be incompatible; fall back to one-time baseline */ }
        for (const sample of plan.samples || []) {
            for (const task of sample.tasks || []) {
                task.previousStepHash = previousHashes.get(task.stepKey || task.taskKey) || '';
            }
        }
        plan.forceResetMissingHashes = Boolean(
            latest.input_fingerprint
            && inputFingerprint
            && latest.input_fingerprint !== inputFingerprint
        );
        plan.runId = reusable.id;
        await markMissingSamplesDeleted(reusable.id, plan);
        const staleTasks = await reconcileRunTasksForPlan(reusable.id, plan);
        const staleMap = new Map((reusable.plan_json?.staleTasks || []).map((task) => [`${task.sampleKey}:${task.taskKey}`, task]));
        for (const task of staleTasks) staleMap.set(`${task.sampleKey}:${task.taskKey}`, task);
        plan.staleTasks = [...staleMap.values()];
        await updateRunSession(reusable.id, {
            mode: runMode,
            config_json: config,
            snapshot_json: snapshot,
            plan_json: plan,
            signature,
            input_fingerprint: inputFingerprint,
            max_parallel_samples: plan.maxParallelSamples || 1,
            total_samples: plan.samples.length,
            output_root: config.intermediate_dir || reusable.output_root || '',
            error: null,
            finished_at: null,
        });
        reportRunStage(sourceRunId, reusable.id, '恢复已有运行', '按步骤判断是否需要重跑');
        await appendRunRevisionIfChanged(await getRunSession(reusable.id), 'run_started');
        return resumeRunSession(await getRunSession(reusable.id));
    }

    const now = Date.now();
    reportRunStage(sourceRunId, id, '创建运行记录', `${plan.samples.length} 个样本`);
    await createRunSession({
        id,
        user_uuid: record.user_uuid || getUserUuid() || '',
        server_connect_id: getServerConnectId() || '',
        server_name: '',
        root_flow_id: record.command_flow_id || '',
        source_run_id: record.id || '',
        name: record.name || '未命名作业',
        mode: runMode,
        status: 'preparing',
        config_json: config,
        snapshot_json: snapshot,
        plan_json: plan,
        signature,
        input_fingerprint: inputFingerprint,
        total_samples: plan.samples.length,
        max_parallel_samples: plan.maxParallelSamples,
        output_root: config.intermediate_dir || '',
        created_at: now,
        updated_at: now,
    });
    await pruneRunSessionsPerSource(5).catch(() => ({}));
    await appendRunRevision({
        id,
        plan_json: plan,
        config_json: config,
        snapshot_json: snapshot,
        signature,
        input_fingerprint: inputFingerprint,
    }, 'run_created');

    await createRunSamples(plan.samples.map((sample) => ({
        id: makeSampleId(id, sample.sampleIndex),
        run_id: id,
        sample_index: sample.sampleIndex,
        sample_key: sample.sampleKey,
        status: 'pending',
        workdir: `samples/${sample.dirName}`,
        input_json: sample.inputs,
        snapshot_revision: 1,
    })));

    reportRunStage(sourceRunId, id, '创建任务列表', `${plan.samples.reduce((sum, sample) => sum + (sample.tasks?.length || 0), 0)} 个任务`);
    const taskRows = [];
    for (const sample of plan.samples) {
        const sampleId = makeSampleId(id, sample.sampleIndex);
        for (const task of sample.tasks) {
            taskRows.push({
                id: task.id,
                run_id: id,
                sample_id: sampleId,
                task_key: task.taskKey,
                seq: task.seq,
                node_id: task.nodeId,
                logical_path: task.logicalPath,
                workdir: `samples/${sample.dirName}/tasks/${task.dirName}`,
                status: 'pending',
                command_hash: crypto.createHash('sha256').update(String(task.command || '')).digest('hex'),
            });
        }
    }
    await createRunTasks(taskRows);
    const taskIdByKey = new Map(taskRows.map((row) => [row.task_key, row.id]));
    const taskDeps = [];
    for (const sample of plan.samples) {
        for (const task of sample.tasks || []) {
            for (const depKey of task.dependsOn || []) {
                const depId = taskIdByKey.get(depKey);
                const taskId = taskIdByKey.get(task.taskKey);
                if (depId && taskId) taskDeps.push({ task_id: taskId, depends_on_task_id: depId });
            }
        }
    }
    await createRunTaskDeps(taskDeps);
    await addRunEvent({ runId: id, type: 'run_created', payload: { samples: plan.samples.length } });

    if (runMode === 'slurm') {
        reportRunStage(sourceRunId, id, '提交 Slurm 作业');
        return launchSlurmRun({ id, record, config, plan });
    }

    try {
        reportRunStage(sourceRunId, id, '准备远程目录', config.intermediate_dir || '');
        const root = await ensureRemoteDir(config.intermediate_dir);
        await updateRunSession(id, {
            controller_instance: 'orchestrator',
            controller_version: '1.84.0',
            remote_root: root,
        });
        reportRunStage(sourceRunId, id, '启动 Orchestrator');
        await startOrchestratorRun({
            runId: id,
            runRoot: root,
            stateFile: runMetaFile(root, 'state.json'),
            plan,
            mode: 'direct',
            sampleCpus: Number(config.direct?.cpusPerSample) || 0,
            cpuBudgetTotal: Math.max(0, Number(config.direct?.globalCpuBudget) || 0),
            sourceRunId: sourceRunId,
        });
        const updated = await updateRunSession(id, {
            status: 'running',
            remote_root: root,
            controller_pid: null,
            controller_instance: 'orchestrator',
            controller_version: '1.84.0',
            started_at: now,
            last_heartbeat_at: now,
        });
        if (record.id) {
            await saveSoftwareRun({
                id: record.id,
                status: 'running',
                started_at: new Date(now).toISOString(),
            }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'run_started', payload: { engine: 'orchestrator' } });
        reportRunStage(sourceRunId, id, 'started');
        return updated;
    } catch (error) {
        reportRunStage(sourceRunId, id, 'startFailed', error.message || '未知错误');
        await updateRunSession(id, { status: 'failed', error: error.message, finished_at: Date.now() });
        if (record.id) {
            await saveSoftwareRun({ id: record.id, status: 'failed', error_message: error.message }).catch(() => {});
        }
        await addRunEvent({ runId: id, type: 'run_failed', payload: { error: error.message } });
        throw error;
    }
}

export async function getRunDetail(id) {
    let session = await getRunSession(id);
    if (!session) {
        const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
        session = await getRunSessionBySource(id);
    }
    if (!session) {
        const record = await getSoftwareRun(id);
        if (record) {
            try { session = await prepareRun(record); } catch { session = null; }
        }
    }
    if (!session) return null;
    if (session.status === 'canceling' && !session.remote_root && !session.controller_instance) {
        const { forceCancelRun } = await import('./RunControl.js');
        await forceCancelRun(session.id).catch(() => false);
        session = await getRunSession(session.id);
    }
    await refreshRun(session.id).catch(() => {});
    session = await getRunSession(session.id);
    // The source job record is the source of truth for the display name.
    // run_session.name is a creation-time snapshot, so a rename in the job
    // editor must be reflected here without rewriting historical sessions.
    if (session?.source_run_id) {
        const sourceRecord = await getSoftwareRun(session.source_run_id).catch(() => null);
        if (sourceRecord?.name) session = { ...session, name: sourceRecord.name };
    }
    const [samples, dbTasks, slurmJobs, events, storedRevisions] = await Promise.all([
        listRunSamples(session.id),
        listRunTasks(session.id),
        listRunSlurmJobs(session.id),
        listRunEvents(session.id),
        listRunRevisions(session.id).catch(() => []),
    ]);
    let revisions = storedRevisions;
    if (revisions.length === 0 && session.plan_json) {
        await appendRunRevision(session, 'run_revision_baseline');
        revisions = await listRunRevisions(session.id).catch(() => []);
    }
    const planTaskByKey = new Map();
    const previousSessions = session.source_run_id
        ? await listRunSessionsBySource(session.source_run_id).catch(() => [])
        : [];
    const previousSession = previousSessions.find((item) => item.id !== session.id) || null;
    const previousPlanTaskByStep = new Map();
    for (const sample of previousSession?.plan_json?.samples || []) {
        for (const task of sample.tasks || []) {
            const key = task.stepKey || `${sample.sampleIndex}:${task.nodeId}`;
            previousPlanTaskByStep.set(key, task);
        }
    }
    const dbTaskByKey = new Map(dbTasks.map((task) => [task.task_key, task]));
    for (const sample of session.plan_json?.samples || []) {
        for (const task of sample.tasks || []) {
            const key = task.stepKey || `${sample.sampleIndex}:${task.nodeId}`;
            const previous = previousPlanTaskByStep.get(key);
            const warningCleared = task.stepChanged !== true && dbTaskByKey.get(task.taskKey)?.status === 'completed';
            if (!warningCleared && previous?.stepChanged) {
                task.stepChanged = true;
            } else if (!warningCleared && previous?.stepHash && task.stepHash && previous.stepHash !== task.stepHash) {
                task.stepChanged = true;
            }
            if (task.taskKey) planTaskByKey.set(task.taskKey, task);
        }
    }
    const sampleKeyById = new Map(samples.map((sample) => [sample.id, sample.sample_key]));
    const cleanupFilesByTask = new Map();
    const cleanupRemovedByTask = new Map();
    const cleanupFileStatesByTask = new Map();
    if (session.remote_root) {
        const root = String(session.remote_root).replace(/\/+$/, '');
        const dbTaskByKey = new Map(dbTasks.map((task) => [task.task_key, task]));
        const cleanupTasks = dbTasks.filter((task) => task.workdir && planTaskByKey.get(task.task_key)?.kind === 'cleanup');
        const annotate = async (task, files, removed = []) => {
            const unique = [...new Set(files.filter(Boolean))];
            if (unique.length === 0) return;
            let exists = unique.map(() => false);
            try {
                const script = unique.map((file) => `if [ -e ${shQuote(file)} ]; then echo 1; else echo 0; fi`).join('\n');
                const result = await runRemote(script, { timeout: 30000 });
                const lines = String(result?.stdout || '').split(/\r?\n/);
                exists = unique.map((_, index) => lines[index] === '1');
            } catch { /* existence is best-effort */ }
            cleanupFilesByTask.set(task.task_key, unique);
            cleanupRemovedByTask.set(task.task_key, removed);
            cleanupFileStatesByTask.set(task.task_key, unique.map((file, index) => ({ path: file, exists: exists[index] === true })));
        };
        await Promise.all(cleanupTasks.map(async (task) => {
            try {
                const metaPath = taskMetaFile(`${root}/${String(task.workdir).replace(/^\/+/, '')}`, 'cleanup.json');
                const data = await readRemoteJson(metaPath, null);
                if (data && Array.isArray(data.files) && data.files.length > 0) {
                    await annotate(task, data.files, Array.isArray(data.removed) ? data.removed : []);
                    return;
                }
                const planTask = planTaskByKey.get(task.task_key);
                const files = new Set();
                const patternCommands = [];
                for (const item of planTask?.cleanupOutputs || []) {
                    let raw = String(item?.path || '');
                    if (!raw || !item.taskKey) continue;
                    const sourceTask = dbTaskByKey.get(item.taskKey);
                    const sourcePlan = planTaskByKey.get(item.taskKey);
                    let placeholders = {};
                    if (sourceTask?.workdir) {
                        try {
                            placeholders = await readRemoteJson(
                                taskMetaFile(`${root}/${String(sourceTask.workdir).replace(/^\/+/, '')}`, 'placeholders.json'),
                                {}
                            );
                        } catch { placeholders = {}; }
                    }
                    for (const [name, value] of Object.entries(sourcePlan?.placeholders || {})) {
                        const actual = placeholders?.[name];
                        if (actual === undefined) continue;
                        const actualText = String(actual ?? '');
                        const replacement = actualText.replace(/\\/g, '/').split('/').filter(Boolean).pop() || actualText;
                        raw = raw.split(`[${name}]`).join(replacement);
                        if (value) raw = raw.split(String(value)).join(replacement);
                    }
                    if (!raw.includes('[')) files.add(raw.startsWith('/') ? raw : `${root}/${raw}`);
                    const patternName = raw.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
                    const wildcard = patternName.replace(/\[[^\]]+\]/g, '*');
                    if (sourceTask?.workdir && wildcard.includes('*')) {
                        const dataDir = `${root}/${String(sourceTask.workdir).replace(/^\/+/, '')}/data`;
                        patternCommands.push(`find ${shQuote(dataDir)} -maxdepth 1 -type f -name ${shQuote(wildcard)} -printf '%p\\n' 2>/dev/null`);
                    }
                }
                if (patternCommands.length > 0) {
                    const foundResult = await runRemote(patternCommands.join('\n'), { timeout: 30000 }).catch(() => null);
                    const found = String(foundResult?.stdout || '').split(/\r?\n/).filter((line) => line.startsWith(`${root}/`));
                    for (const file of found) files.add(file);
                }
                await annotate(task, [...files], []);
            } catch { /* cleanup metadata is optional */ }
        }));
    }
    const staleTasks = (session.plan_json?.staleTasks || []).map((task) => ({
        id: `stale:${task.sampleKey}:${task.taskKey}`,
        run_id: session.id,
        sample_id: samples.find((sample) => sample.sample_key === task.sampleKey)?.id || '',
        task_key: task.taskKey,
        node_id: task.nodeId,
        logical_path: task.logicalPath,
        workdir: task.workdir,
        status: 'stale',
        attempt: task.attempt,
        stale: true,
        stale_status: task.status,
        error: task.error || '',
        finished_at: task.finishedAt,
        kind: 'stale',
    }));
    const tasks = [...dbTasks.map((task) => {
        const planTask = planTaskByKey.get(task.task_key);
        return {
            ...task,
            kind: planTask?.kind || '',
            command: planTask?.command || '',
            parentTaskKey: planTask?.parentTaskKey || '',
            childTaskKeys: planTask?.childTaskKeys || [],
            flowName: planTask?.flowName || '',
            stepChanged: planTask?.stepChanged === true,
            referenceBroken: planTask?.kind === 'reference' && String(task.error || '').startsWith('参考目录软链接失效'),
            referenceSampleKey: planTask?.referenceSampleKey || '',
            cleanupOutputs: planTask?.cleanupOutputs || [],
            cleanupFiles: cleanupFilesByTask.get(task.task_key) || [],
            cleanupRemoved: cleanupRemovedByTask.get(task.task_key) || [],
            cleanupFileStates: cleanupFileStatesByTask.get(task.task_key) || [],
        };
    }), ...staleTasks];
    return { session, samples, tasks, slurmJobs, events, revisions };
}

export async function restartRunController(id, options = {}) {
    const session = await getRunSession(id);
    if (!session) throw new Error('运行记录不存在');
    if (!session.remote_root || !session.plan_json) throw new Error('运行缺少恢复所需的计划信息');
    if (session.mode !== 'slurm' || session.controller_instance === 'orchestrator') {
        const root = await ensureRemoteDir(session.remote_root);
        const mode = session.mode || 'direct';
        const config = await applySlurmPreferences(session.config_json || {}, session.user_uuid || getUserUuid() || '');
        reportRunStage(session.source_run_id, session.id, '启动 Orchestrator');
        try {
            await startOrchestratorRun({
                runId: session.id,
                runRoot: root,
                stateFile: runMetaFile(root, 'state.json'),
                plan: session.plan_json,
                config,
                mode,
                sampleCpus: mode === 'slurm'
                    ? Math.max(1, Number(config?.slurm?.cpusPerSample) || 1)
                    : Number(session.plan_json?.sampleCpus) || Number(config?.direct?.cpusPerSample) || 0,
                cpuBudgetTotal: mode === 'direct'
                    ? Math.max(0, Number(config?.direct?.globalCpuBudget) || 0)
                    : 0,
                sourceRunId: session.source_run_id,
                ...(Array.isArray(options.onlySampleKeys) && options.onlySampleKeys.length > 0 ? { onlySampleKeys: options.onlySampleKeys } : {}),
                ...(Array.isArray(options.onlyTaskKeys) && options.onlyTaskKeys.length > 0 ? { onlyTaskKeys: options.onlyTaskKeys } : {}),
            });
        } catch (error) {
            reportRunStage(session.source_run_id, session.id, 'startFailed', error.message);
            throw error;
        }
        const updated = await updateRunSession(id, {
            status: 'running',
            remote_root: root,
            controller_pid: null,
            controller_instance: 'orchestrator',
            controller_version: '1.84.0',
            config_json: config,
            last_heartbeat_at: Date.now(),
            error: '',
        });
        reportRunStage(session.source_run_id, session.id, 'started', '调度器已启动');
        return updated;
    }
    return updateRunSession(id, {
        status: 'failed',
        error: '旧版 Slurm 运行不再支持，请重新创建运行',
        finished_at: Date.now(),
    });
}

const listRefreshAt = new Map();

export async function getSchedulerDiagnosticsBundle() {
    const base = await getSchedulerDiagnostics();
    let consistency = [];
    try {
        const sessions = await listRunSessions('');
        const targets = sessions
            .filter((session) => ['running', 'preparing', 'pausing', 'paused', 'resuming', 'canceling', 'unknown', 'failed'].includes(session.status))
            .slice(0, 5);
        consistency = await Promise.all(targets.map((session) => checkRunConsistency(session.id).catch((error) => ({
            runId: session.id,
            error: error.message,
            text: `Consistency check failed for ${session.id}: ${error.message}`,
        }))));
    } catch { /* diagnostics is best-effort */ }
    const text = [
        base.text || '',
        ...consistency.map((item) => `\n--- consistency ${item.runId || ''} ---\n${item.text || ''}`),
    ].join('\n');
    return { ...base, consistency, text };
}

export async function repairRecentRunConsistency() {
    const sessions = await listRunSessions('');
    const targets = sessions
        .filter((session) => ['running', 'preparing', 'pausing', 'paused', 'resuming', 'canceling', 'unknown', 'failed'].includes(session.status))
        .slice(0, 5);
    const reports = [];
    for (const session of targets) {
        try {
            reports.push(await checkRunConsistency(session.id, { repair: true }));
        } catch (error) {
            reports.push({ runId: session.id, error: error.message, repairs: [] });
        }
    }
    return { repairedAt: new Date().toISOString(), reports };
}

export async function listRunDetails(userUuid = '') {
    const { listRunSessions } = await import('../../services/runDatabase/RunSessionRepository.js');
    const { queryAll } = await import('../../services/runDatabase/connection.js');
    let sessions = await listRunSessions(userUuid);
    const now = Date.now();
    const active = sessions.filter((session) => ['preparing', 'running', 'pausing', 'paused', 'resuming', 'canceling', 'unknown'].includes(session.status));
    let inconsistentTerminal = new Set();
    if (sessions.length > 0) {
        const ids = sessions.map((session) => session.id).filter(Boolean);
        const placeholders = ids.map(() => '?').join(', ');
        const rows = await queryAll(
            `SELECT run_id, status FROM run_sample WHERE run_id IN (${placeholders})`,
            ids
        ).catch(() => []);
        const nonTerminalByRun = new Map();
        for (const row of rows) {
            if (['completed', 'failed', 'canceled', 'skipped'].includes(row.status)) continue;
            if (!nonTerminalByRun.has(row.run_id)) nonTerminalByRun.set(row.run_id, true);
        }
        inconsistentTerminal = new Set(
            sessions
                .filter((session) => ['completed', 'failed', 'canceled'].includes(session.status) && nonTerminalByRun.has(session.id))
                .map((session) => session.id)
        );
    }
    const refreshTargets = sessions.filter((session) => active.includes(session) || inconsistentTerminal.has(session.id));
    await Promise.all(refreshTargets.map(async (session) => {
        const last = Number(listRefreshAt.get(session.id) || 0);
        if (now - last < 4000) return;
        listRefreshAt.set(session.id, now);
        await refreshRun(session.id).catch(() => {});
    }));
    if (refreshTargets.length > 0) {
        sessions = await listRunSessions(userUuid);
        void import('./RunEventStream.js').then((module) => module.ensureRunEventStream()).catch(() => {});
    }
    const ids = sessions.map((session) => session.id).filter(Boolean);
    if (ids.length === 0) return sessions;

    const placeholders = ids.map(() => '?').join(', ');
    const [sampleRows, taskRows, runningRows] = await Promise.all([
        queryAll(
            `SELECT run_id, status, COUNT(*) AS count FROM run_sample WHERE run_id IN (${placeholders}) GROUP BY run_id, status`,
            ids
        ),
        queryAll(
            `SELECT run_id, status, COUNT(*) AS count FROM run_task WHERE run_id IN (${placeholders}) GROUP BY run_id, status`,
            ids
        ),
        queryAll(
            `SELECT run_id, logical_path FROM run_task WHERE run_id IN (${placeholders}) AND status = 'running'`,
            ids
        ),
    ]);

    const sampleCounts = new Map();
    for (const row of sampleRows) {
        if (!sampleCounts.has(row.run_id)) sampleCounts.set(row.run_id, {});
        sampleCounts.get(row.run_id)[row.status] = Number(row.count) || 0;
    }
    const taskCounts = new Map();
    for (const row of taskRows) {
        if (!taskCounts.has(row.run_id)) taskCounts.set(row.run_id, {});
        taskCounts.get(row.run_id)[row.status] = Number(row.count) || 0;
    }
    const currentTasks = new Map();
    for (const row of runningRows) {
        if (!currentTasks.has(row.run_id) && row.logical_path) {
            currentTasks.set(row.run_id, row.logical_path);
        }
    }

    return sessions.map((session) => {
        const samples = sampleCounts.get(session.id) || {};
        const tasks = taskCounts.get(session.id) || {};
        const totalSamples = Object.values(samples).reduce((sum, count) => sum + count, 0);
        const totalTasks = Object.values(tasks).reduce((sum, count) => sum + count, 0);
        return {
            ...session,
            progress: {
                totalSamples,
                completedSamples: samples.completed || 0,
                failedSamples: samples.failed || 0,
                runningSamples: (samples.running || 0) + (samples.starting || 0),
                totalTasks,
                completedTasks: (tasks.completed || 0) + (tasks.skipped || 0),
                failedTasks: tasks.failed || 0,
                currentTask: currentTasks.get(session.id) || '',
            },
        };
    });
}

export async function getTaskLogs(runId, taskId) {
    let session = await getRunSession(runId);
    if (!session) {
        const { getRunSessionBySource } = await import('../../services/runDatabase/RunSessionRepository.js');
        session = await getRunSessionBySource(runId);
    }
    if (!session) throw new Error('运行记录不存在');
    const task = await getRunTask(taskId);
    if (!task || task.run_id !== session.id) throw new Error('任务不存在');
    if (!session.remote_root || !task.workdir) return { stdout: '', stderr: '' };
    const base = `${session.remote_root}/${task.workdir}`;
    const [stdout, stderr] = await Promise.all([
        tailRemoteFile(taskMetaFile(base, 'stdout.log')),
        tailRemoteFile(taskMetaFile(base, 'stderr.log')),
    ]);
    return { stdout, stderr };
}
