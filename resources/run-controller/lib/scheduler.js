'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { appendLine, readJson, writeJsonAtomic } = require('./fsx');
const { runCommand, writeTaskScript } = require('./exec');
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
            taskState.error = '已取消';
        }
    }
    sampleState.status = 'canceled';
    sampleState.finishedAt = Date.now();
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `cancel sample ${sampleKey}`);
    if (ctx.slurmManager) void ctx.slurmManager.cancelSample(sampleKey).catch(() => {});
}

function taskPaths(runRoot, sample, task) {
    const dir = path.join(runRoot, 'samples', sample.dirName, 'tasks', task.dirName);
    return {
        dir,
        cmd: path.join(dir, 'cmd.sh'),
        stdout: path.join(dir, 'stdout.log'),
        stderr: path.join(dir, 'stderr.log'),
        status: path.join(dir, 'status.json'),
        placeholders: path.join(dir, 'placeholders.json'),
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
        link.sourceName || link.name
    );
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

function readBranchValue(ctx, sample, task) {
    const source = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const config = task.branchConfig || {};
    const branch = Array.isArray(config.branches) ? config.branches[0] : null;
    const extraction = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
    const sourceKey = String(branch?.sourceKey || config.sourceKey || 'stdout');
    const sourceDir = source ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', source.dirName) : '';
    let text = '';
    if (sourceKey === 'stdout' || sourceKey === 'stderr') {
        const fileName = sourceKey === 'stderr' ? 'stderr.log' : 'stdout.log';
        const file = sourceDir ? path.join(sourceDir, fileName) : '';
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

function branchJudgment(value, judgment, directoryCount) {
    const mode = String(judgment?.mode || '');
    if (mode === 'exists') return value !== '';
    if (mode === 'empty') return value === '';
    if (mode === 'mismatch') return value === '';
    if (mode === 'contains' || mode === 'notContains') {
        const needle = String(judgment?.value || judgment?.expr || '');
        const caseSensitive = judgment?.caseSensitive !== false;
        const source = caseSensitive ? value : value.toLowerCase();
        const target = caseSensitive ? needle : needle.toLowerCase();
        return mode === 'contains' ? source.includes(target) : !source.includes(target);
    }
    if (mode === 'count0') return directoryCount === 0;
    if (mode === 'count1') return directoryCount === 1;
    if (mode === 'formula') {
        const match = String(judgment?.expr || '').match(/^\s*<value>\s*(>=|<=|==|!=|>|<)\s*(.+?)\s*$/);
        if (!match) return false;
        const leftNumber = Number(value);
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

function extractorSourceText(ctx, sample, task, taskByNodeId) {
    const config = task.extractorConfig || {};
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName)
        : '';
    const sourceKey = String(config.sourceKey || 'stdout');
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
    const branch = Array.isArray(config.branches) ? config.branches[0] : null;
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

function extractorOutputs(task, text) {
    const config = task.extractorConfig || {};
    const branches = Array.isArray(config.branches) ? config.branches : [];
    const outputList = Array.isArray(task.outputList) ? task.outputList : [];
    const outputs = {};
    for (const branch of branches) {
        const branchText = text;
        const extractions = Array.isArray(branch.extractions) ? branch.extractions : [];
        for (const extraction of extractions) {
            const nameMode = String(branch.fileMode || '') === 'content';
            const parsed = extractorValue(branchText, extraction, nameMode);
            const judgments = Array.isArray(extraction.judgments) ? extraction.judgments : [];
            const matchingJudgments = judgments.filter((judgment) => String(judgment.mode || ''));
            if (matchingJudgments.length > 0 && !matchingJudgments.some((judgment) => branchJudgment(parsed, judgment, 0))) {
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
                else outputs[key] = parsed;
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
    return path.join(paths.dir, 'outputs.json');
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
    for (const [name, ref] of Object.entries(task.dynamicValues || {})) {
        const outputs = outputsOf(ref.extractorTaskKey);
        let value = outputs[ref.outputKey] !== undefined ? outputs[ref.outputKey] : (outputs[name] ?? '');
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
        }
        if (ref.token) command = command.split(String(ref.token)).join(String(value));
        command = command.split(`[${name}]`).join(String(value));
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
        if (!fs.existsSync(target)) continue;
        try { ensureSymlink(path.join(paths.dir, path.basename(target)), target); } catch { /* ignore */ }
    }
}

async function executeExtractorTask(ctx, sample, task, taskState, taskByNodeId) {
    const text = extractorSourceText(ctx, sample, task, taskByNodeId);
    const outputs = extractorOutputs(task, text);
    const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
    const sourceDir = sourceTask
        ? path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName)
        : '';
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
    writeJsonAtomic(path.join(paths.dir, 'outputs.json'), outputs);
    taskState.status = 'completed';
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = null;
    taskState.outputs = outputs;
    taskState.branchValue = text.trim();
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `extractor completed ${sample.sampleKey}/${task.taskKey}`);
    return 'completed';
}

async function executeBranchTask(ctx, sample, task, taskState) {
    const value = readBranchValue(ctx, sample, task);
    const config = task.branchConfig || {};
    const branch = Array.isArray(config.branches) ? config.branches[0] : null;
    const extraction = Array.isArray(branch?.extractions) ? branch.extractions[0] : null;
    const judgments = Array.isArray(extraction?.judgments) ? extraction.judgments : [];
    const directoryCount = String(branch?.sourceKey || '') === 'directory' ? value.split(/\r?\n/).filter(Boolean).length : 0;
    let branchNo = 1;
    const index = judgments.findIndex((judgment) => branchJudgment(value, judgment, directoryCount));
    if (index >= 0) branchNo = index + 1;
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
            const sourceTask = (sample.tasks || []).find((item) => item.taskKey === task.sourceTaskKey);
            if (sourceTask) {
                const sourceDir = path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName);
                const candidate = path.join(sourceDir, target);
                if (fs.existsSync(candidate)) target = candidate;
            }
        }
        outputs[key] = target;
    }
    writeJsonAtomic(path.join(paths.dir, 'outputs.json'), outputs);
    taskState.status = 'completed';
    taskState.branchNo = branchNo;
    taskState.branchValue = value;
    taskState.outputs = outputs;
    taskState.startedAt = Date.now();
    taskState.finishedAt = Date.now();
    taskState.error = null;
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `branch selected ${sample.sampleKey}/${task.taskKey} branch=${branchNo}`);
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
    if (active) {
        for (const detail of task.mergeIncoming || []) {
            const [splitNodeId, branchNo] = String(detail.branchKey || '').split(':');
            const branchTask = (sample.tasks || []).find((item) => item.kind === 'branch' && item.nodeId === splitNodeId);
            const branchState = branchTask ? ctx.state.samples?.[sample.sampleKey]?.tasks?.[branchTask.taskKey] : null;
            if (!branchState || Number(branchState.branchNo) !== Number(branchNo)) continue;
            let value = String(detail.sourceValue || '');
            if (value && !path.isAbsolute(value) && detail.sourceTaskKey) {
                const sourceTask = (sample.tasks || []).find((item) => item.taskKey === detail.sourceTaskKey);
                if (sourceTask) {
                    const candidate = path.join(ctx.runRoot, 'samples', sample.dirName, 'tasks', sourceTask.dirName, value);
                    if (fs.existsSync(candidate)) value = candidate;
                }
            }
            if (detail.outputKey) outputs[detail.outputKey] = value;
        }
    }
    writeJsonAtomic(path.join(paths.dir, 'outputs.json'), outputs);
    taskState.outputs = outputs;
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `merge ${active ? 'completed' : 'skipped'} ${sample.sampleKey}/${task.taskKey}`);
    return taskState.status;
}

async function executeTask(ctx, sample, task, taskState, taskByNodeId) {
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
                taskState.error = '已取消';
                saveState(ctx.stateFile, ctx.state);
                return 'canceled';
            }
            const referenceTask = ctx.state.samples?.[referenceSampleKey]?.tasks?.[referenceTaskKey];
            const referenceStatus = referenceTask?.status;
            if (referenceStatus === 'completed' || referenceStatus === 'skipped') {
                taskState.status = 'completed';
                taskState.finishedAt = Date.now();
                taskState.error = null;
                saveState(ctx.stateFile, ctx.state);
                appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `task reference ready ${sample.sampleKey}/${task.taskKey}`);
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
    if (ctx.cancelled || ctx.cancelledSamples?.has(sample.sampleKey)) return 'canceled';
    const taskDir = taskPaths(ctx.runRoot, sample, task).dir;
    const samplesRoot = path.join(ctx.runRoot, 'samples');
    if (taskDir.startsWith(`${samplesRoot}${path.sep}`)) {
        fs.rmSync(taskDir, { recursive: true, force: true });
        fs.mkdirSync(taskDir, { recursive: true });
    }
    applyDynamicInputs(ctx, sample, task, taskByNodeId);
    const paths = prepareTaskFiles(ctx, sample, task, taskByNodeId);
    writeTaskScript(paths.dir, task.command);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `task links ready ${sample.sampleKey}/${task.taskKey}`);
    taskState.status = 'running';
    taskState.attempt = Number(taskState.attempt || 0) + 1;
    taskState.pid = null;
    taskState.startedAt = Date.now();
    taskState.exitCode = null;
    taskState.error = null;
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `task start ${sample.sampleKey}/${task.taskKey}`);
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
        taskState.error = '已取消';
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
    writeJsonAtomic(paths.status, taskState);
    saveState(ctx.stateFile, ctx.state);
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `task ${taskState.status} ${sample.sampleKey}/${task.taskKey} exit=${result.exitCode}`);
    return taskState.status;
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
    const completed = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'completed').map((task) => task.taskKey));
    const skipped = new Set(tasks.filter((task) => sampleState.tasks?.[task.taskKey]?.status === 'skipped').map((task) => task.taskKey));
    const running = new Map();
    let usedCpu = 0;
    let sampleFailed = false;
    const cpuLimit = Math.max(
        1,
        Number(ctx.sampleCpus) || Number(process.env.SLURM_CPUS_PER_TASK) || Number(process.env.BIOSLURM_SAMPLE_CPUS) || os.cpus().length || 1
    );
    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `sample ${sample.sampleKey} cpuLimit=${cpuLimit} tasks=${tasks.length}`);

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

        if (!sampleFailed) {
            for (const task of tasks) {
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
                        continue;
                    }
                }
                if (task.kind !== 'merge' && deps.some((key) => skipped.has(key))) {
                    taskState.status = 'skipped';
                    taskState.finishedAt = Date.now();
                    taskState.error = '上游分支未选中';
                    skipped.add(task.taskKey);
                    saveState(ctx.stateFile, ctx.state);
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
            const unresolved = tasks.filter((task) => !completed.has(task.taskKey)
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
            sampleState.status = 'completed';
            sampleState.finishedAt = Date.now();
            saveState(ctx.stateFile, ctx.state);
            return;
        }

        await Promise.race(running.values());
    }
}

function resetPendingTask(taskState, pending) {
    if (!pending) return;
    taskState.status = 'pending';
    taskState.pid = null;
    taskState.exitCode = null;
    taskState.startedAt = null;
    taskState.finishedAt = null;
    taskState.error = null;
}

function downstreamTaskKeys(sample, startKey) {
    const keys = new Set([startKey]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const task of sample.tasks || []) {
            if (keys.has(task.taskKey)) continue;
            if ((task.dependsOn || []).some((key) => keys.has(key))) {
                keys.add(task.taskKey);
                changed = true;
            }
        }
    }
    return keys;
}

async function runScheduler(ctx) {
    ctx.schedulerWake = null;
    ctx.wakeRequested = false;
    ctx.lastRerunRevision = 0;
    ctx.restartSamples = new Set();
    const budgetTotal = Math.max(0, Number(ctx.cpuBudgetTotal) || 0);
    ctx.runCpuBudget = budgetTotal > 0 ? { total: budgetTotal, used: 0 } : null;
    const maxParallel = Math.max(1, Number(ctx.plan.maxParallelSamples) || 1);
    const pending = () => Object.entries(ctx.state.samples)
        .filter(([, sample]) => sample.status === 'pending')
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
                appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), 'cancel requested while task running');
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
                if (sampleState && ['failed', 'canceled'].includes(sampleState.status)) {
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    for (const taskState of Object.values(sampleState.tasks || {})) {
                        if (taskState.status === 'completed') continue;
                        taskState.status = 'pending';
                        taskState.pid = null;
                        taskState.exitCode = null;
                        taskState.startedAt = null;
                        taskState.finishedAt = null;
                        taskState.error = null;
                    }
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `sample retry requested ${control.sampleKey}`);
                    wakeScheduler(ctx);
                }
            }
            if (control.action === 'rerun-sample' && control.sampleKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastRerunRevision || 0)) return;
                ctx.lastRerunRevision = revision;
                const sampleState = ctx.state.samples?.[control.sampleKey];
                if (sampleState && sampleState.status === 'completed') {
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    for (const taskState of Object.values(sampleState.tasks || {})) {
                        resetPendingTask(taskState, true);
                    }
                    ctx.state.status = 'running';
                    ctx.state.finishedAt = null;
                    ctx.state.error = null;
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `sample rerun requested ${control.sampleKey}`);
                    wakeScheduler(ctx);
                }
            }
            if (control.action === 'rerun-task' && control.sampleKey && control.taskKey) {
                const revision = Number(control.revision) || 0;
                if (revision && revision <= (ctx.lastRerunRevision || 0)) return;
                ctx.lastRerunRevision = revision;
                const sample = (ctx.plan.samples || []).find((item) => item.sampleKey === control.sampleKey);
                const sampleState = ctx.state.samples?.[control.sampleKey];
                if (sample && sampleState && ['completed', 'running', 'starting'].includes(sampleState.status)) {
                    const wasRunning = ['running', 'starting'].includes(sampleState.status);
                    const keys = downstreamTaskKeys(sample, control.taskKey);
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
                    sampleState.status = 'pending';
                    sampleState.startedAt = null;
                    sampleState.finishedAt = null;
                    sampleState.error = null;
                    ctx.state.status = 'running';
                    ctx.state.finishedAt = null;
                    ctx.state.error = null;
                    if (wasRunning) ctx.restartSamples.add(control.sampleKey);
                    saveState(ctx.stateFile, ctx.state);
                    appendLine(ctx.logFile || path.join(ctx.runRoot, 'controller.log'), `task rerun requested ${control.sampleKey}/${control.taskKey}`);
                    wakeScheduler(ctx);
                }
            }
        } catch { /* ignore */ }
    }, 300);

    try {
        while (true) {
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
                            state.error = '已取消';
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
                const remaining = Object.values(ctx.state.samples).some((sample) => ['pending', 'starting', 'running'].includes(sample.status));
                if (!remaining) {
                    const failed = Object.values(ctx.state.samples).some((sample) => sample.status === 'failed');
                    ctx.state.status = failed ? 'failed' : 'completed';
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
