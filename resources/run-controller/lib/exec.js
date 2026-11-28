'use strict';

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

function runCommand({ command, cwd, stdoutPath, stderrPath, env, onChild }) {
    return new Promise((resolve) => {
        fs.mkdirSync(cwd, { recursive: true });
        const stdout = fs.createWriteStream(stdoutPath, { flags: 'a' });
        const stderr = fs.createWriteStream(stderrPath, { flags: 'a' });
        let child;
        try {
            child = spawn('bash', ['-lc', command], {
                cwd,
                env: { ...process.env, ...env },
                stdio: ['ignore', 'pipe', 'pipe'],
                detached: true,
            });
        } catch (error) {
            try { stdout.end(); stderr.end(); } catch { /* ignore */ }
            resolve({ exitCode: -1, error: error.message });
            return;
        }
        if (onChild) onChild(child);
        child.stdout.pipe(stdout);
        child.stderr.pipe(stderr);
        child.on('error', (error) => {
            try { stdout.end(); stderr.end(); } catch { /* ignore */ }
            resolve({ exitCode: -1, error: error.message });
        });
        child.on('close', (code) => {
            try { stdout.end(); stderr.end(); } catch { /* ignore */ }
            resolve({ exitCode: code == null ? -1 : code, error: code === 0 ? null : `exit ${code}` });
        });
    });
}

function writeTaskScript(taskDir, command) {
    fs.mkdirSync(taskDir, { recursive: true });
    const file = path.join(taskDir, 'cmd.sh');
    fs.writeFileSync(file, `#!/usr/bin/env bash\nset -o pipefail\n${command}\n`, { mode: 0o755 });
    return file;
}

module.exports = { runCommand, writeTaskScript };
