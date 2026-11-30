'use strict';

const { writeJsonAtomic, readJson } = require('./fsx');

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
    for (const sample of plan.samples || []) {
        if (!state.samples[sample.sampleKey]) {
            state.samples[sample.sampleKey] = createState({ samples: [sample] }).samples[sample.sampleKey];
        }
    }
    state.status = state.status === 'completed' ? 'completed' : 'running';
    state.updatedAt = Date.now();
    return state;
}

function saveState(file, state) {
    state.updatedAt = Date.now();
    writeJsonAtomic(file, state);
}

module.exports = { createState, loadState, saveState };
