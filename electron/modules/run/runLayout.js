import path from 'path';

export const RUN_META_DIR = '.run';
export const TASK_DATA_DIR = 'data';

export function runMetaDir(runRoot) {
    return path.posix.join(String(runRoot || ''), RUN_META_DIR);
}

export function runMetaFile(runRoot, name) {
    return path.posix.join(runMetaDir(runRoot), name);
}

export function taskDataDir(taskDir) {
    return path.posix.join(String(taskDir || ''), TASK_DATA_DIR);
}

export function taskMetaFile(taskDir, name) {
    return path.posix.join(String(taskDir || ''), `.${name}`);
}
