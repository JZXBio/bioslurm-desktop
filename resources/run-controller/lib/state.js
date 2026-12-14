'use strict';

const { writeJsonAtomic, readJson } = require('./fsx');

let stateSavedListener = null;

function setStateSavedListener(listener) {
    stateSavedListener = typeof listener === 'function' ? listener : null;
}

function createState(plan) {
    const samples = {};
    for (const sample of plan.samples || []) {
        samples[sample.sampleKey] = {
            status: 'pending',
            startedAt: null,
            finishedAt: null,
            tasks: Object.fromEntries((sample.tasks || []).map((task) => [task.taskKey, {
                status: 'pending',
                exitCode: null,
                pid: null,
                attempt: 0,
                startedAt: null,
                finishedAt: null,
                error: null,
            }])),
        };
    }
    return {
        version: 1,
        runId: plan.runId,
        status: 'running',
        startedAt: Date.now(),
        updatedAt: Date.now(),
        finishedAt: null,
        samples,
    };
}

function loadState(file, plan) {
    const previous = readJson(file, null);
    const state = previous && previous.runId === plan.runId ? previous : createState(plan);
    for (const [key, sample] of Object.entries(state.samples || {})) {
        if (sample.status === 'running' || sample.status === 'starting') sample.status = 'pending';
        for (const task of Object.values(sample.tasks || {})) {
            if (task.status === 'running' || task.status === 'starting') task.status = 'pending';
        }
        if (!plan.samples.find((item) => item.sampleKey === key)) delete state.samples[key];
    }
    // 以 nodeId 为稳定身份，把旧 seq/taskKey 迁移到新计划，新增节点补 pending。
    for (const sample of plan.samples || []) {
        const sampleState = state.samples[sample.sampleKey];
        if (!sampleState) continue;
        const previousTasks = sampleState.tasks || {};
        const tasks = {};
        for (const task of sample.tasks || []) {
            let previous = previousTasks[task.taskKey];
            if (!previous) {
                // Old plans used a seq suffix in the task key. Match the node id
                // only when the exact task key is absent, so compound node ids
                // such as "<flowId>:cleanup" keep their own state.
                for (const [taskKey, taskState] of Object.entries(previousTasks)) {
                    const parts = String(taskKey).split(':');
                    const nodeId = parts.length > 1 ? parts[1] : String(taskKey);
                    if (nodeId === task.nodeId) { previous = taskState; break; }
                }
            }
            tasks[task.taskKey] = previous || {
                status: 'pending',
                exitCode: null,
                pid: null,
                attempt: 0,
                startedAt: null,
                finishedAt: null,
                error: null,
            };
        }
        sampleState.tasks = tasks;
        const statuses = Object.values(tasks).map((task) => task.status);
        if (statuses.some((status) => ['pending', 'running', 'starting', 'queued'].includes(status))) {
            sampleState.status = 'pending';
            sampleState.finishedAt = null;
        } else if (statuses.length > 0 && statuses.every((status) => ['completed', 'skipped'].includes(status))) {
            sampleState.status = 'completed';
        } else if (statuses.includes('failed')) {
            sampleState.status = 'failed';
        } else if (statuses.includes('canceled')) {
            sampleState.status = 'canceled';
        }
    }
    for (const sample of plan.samples || []) {
        if (!state.samples[sample.sampleKey]) {
            state.samples[sample.sampleKey] = createState({ samples: [sample] }).samples[sample.sampleKey];
        }
    }
    const sampleStatuses = Object.values(state.samples || {}).map((sample) => sample.status);
    if (sampleStatuses.includes('failed')) state.status = 'failed';
    else if (sampleStatuses.some((status) => ['pending', 'running', 'starting', 'queued'].includes(status))) state.status = 'running';
    else if (sampleStatuses.includes('canceled')) state.status = 'canceled';
    else state.status = 'completed';
    state.updatedAt = Date.now();
    return state;
}

function saveState(file, state) {
    state.updatedAt = Date.now();
    writeJsonAtomic(file, state);
    if (stateSavedListener) {
        try { stateSavedListener(file, state); } catch { /* ignore */ }
    }
}

module.exports = { createState, loadState, saveState, setStateSavedListener };
