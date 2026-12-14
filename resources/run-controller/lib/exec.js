'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { taskMetaFile } = require('./layout');

function spawnOrphanWatchdog(child) {
    if (process.platform === 'win32') return null;
    const parentPid = process.pid;
    const taskPid = child.pid;
    if (!taskPid) return null;
    const script = [
        `while kill -0 ${parentPid} 2>/dev/null && kill -0 ${taskPid} 2>/dev/null; do sleep 1; done`,
        `if ! kill -0 ${parentPid} 2>/dev/null; then`,
        `  kill -TERM -${taskPid} 2>/dev/null || kill -TERM ${taskPid} 2>/dev/null || true`,
        'fi',
    ].join('\n');
    try {
        const watchdog = spawn('bash', ['-c', script], { detached: true, stdio: 'ignore' });
        watchdog.unref();
        return watchdog;
    } catch {
        return null;
    }
}

const MAX_TASK_LOG_BYTES = Math.max(1024, Number(process.env.BIOSLURM_MAX_TASK_LOG_BYTES) || 20 * 1024 * 1024);

function createTaskLogWriter(file) {
    let stream = fs.createWriteStream(file, { flags: 'a' });
    let size = 0;
    try { size = fs.statSync(file).size; } catch { size = 0; }
    const rotate = () => {
        try { stream.end(); } catch { /* ignore */ }
        try { fs.renameSync(file, `${file}.1`); } catch { /* ignore */ }
        stream = fs.createWriteStream(file, { flags: 'a' });
        const notice = Buffer.from('[BioSlurm] log rotated: previous log exceeded size limit\n');
        size = notice.length;
        stream.write(notice);
    };
    let ended = false;
    return {
        write(chunk) {
            if (ended) return;
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
            if (size > 0 && size + buffer.length > MAX_TASK_LOG_BYTES) rotate();
            size += buffer.length;
            try { stream.write(buffer); } catch { /* ignore */ }
        },
        end() {
            if (ended) return Promise.resolve();
            ended = true;
            return new Promise((resolve) => {
                try { stream.end(resolve); } catch { resolve(); }
            });
        },
    };
}

function runCommand({ command, cwd, stdoutPath, stderrPath, env, onChild }) {
    return new Promise((resolve) => {
        fs.mkdirSync(cwd, { recursive: true });
        fs.mkdirSync(path.dirname(stdoutPath), { recursive: true });
        fs.mkdirSync(path.dirname(stderrPath), { recursive: true });
        const stdout = createTaskLogWriter(stdoutPath);
        const stderr = createTaskLogWriter(stderrPath);
        let settled = false;
        const finish = (payload) => {
            if (settled) return;
            settled = true;
            void Promise.allSettled([stdout.end(), stderr.end()]).finally(() => resolve(payload));
        };
        let child;
        try {
            child = spawn('bash', ['-lc', command], {
                cwd,
                env: { ...process.env, ...env },
                stdio: ['ignore', 'pipe', 'pipe'],
                detached: true,
            });
        } catch (error) {
            finish({ exitCode: -1, error: error.message });
            return;
        }
        const watchdog = spawnOrphanWatchdog(child);
        if (onChild) onChild(child);
        child.stdout.on('data', (chunk) => stdout.write(chunk));
        child.stderr.on('data', (chunk) => stderr.write(chunk));
        child.on('error', (error) => {
            if (watchdog) { try { watchdog.kill(); } catch { /* ignore */ } }
            finish({ exitCode: -1, error: error.message });
        });
        child.on('close', (code, signal) => {
            if (watchdog) { try { watchdog.kill(); } catch { /* ignore */ } }
            const error = code === 0
                ? null
                : (signal ? `signal ${signal}` : `exit ${code == null ? 'null' : code}`);
            finish({
                exitCode: code == null ? -1 : code,
                signal: signal || null,
                error,
            });
        });
    });
}

function writeTaskScript(taskDir, command) {
    fs.mkdirSync(taskDir, { recursive: true });
    const file = taskMetaFile(taskDir, 'cmd.sh');
    fs.writeFileSync(file, `#!/usr/bin/env bash\nset -o pipefail\n${command}\n`, { mode: 0o755 });
    return file;
}

module.exports = { runCommand, writeTaskScript };
