'use strict';

const path = require('path');

const RUN_META_DIR = '.run';
const TASK_DATA_DIR = 'data';

function runMetaDir(runRoot) {
    return path.join(runRoot, RUN_META_DIR);
}

function runMetaFile(runRoot, name) {
    return path.join(runMetaDir(runRoot), name);
}

function taskDataDir(taskDir) {
    return path.join(taskDir, TASK_DATA_DIR);
}

function taskMetaFile(taskDir, name) {
    return path.join(taskDir, `.${name}`);
}

module.exports = {
    RUN_META_DIR,
    TASK_DATA_DIR,
    runMetaDir,
    runMetaFile,
    taskDataDir,
    taskMetaFile,
};
