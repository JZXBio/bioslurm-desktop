// electron/modules/scanner/common/detectChain.js
import { shellQuote } from './shellQuote.js';

async function commandExists(sshExec, cmd) {
    try {
        const res = await sshExec(`command -v ${shellQuote(cmd)} >/dev/null 2>&1 && echo yes || echo no`);
        return (res.stdout || '').trim() === 'yes';
    } catch (e) {
        return false;
    }
}

async function pathReadable(sshExec, p) {
    try {
        const res = await sshExec(`test -r ${shellQuote(p)} && echo yes || echo no`);
        return (res.stdout || '').trim() === 'yes';
    } catch (e) {
        return false;
    }
}

async function pathIsDir(sshExec, p) {
    try {
        const res = await sshExec(`test -d ${shellQuote(p)} && echo yes || echo no`);
        return (res.stdout || '').trim() === 'yes';
    } catch (e) {
        return false;
    }
}

async function pathExists(sshExec, p) {
    try {
        const res = await sshExec(`test -e ${shellQuote(p)} && echo yes || echo no`);
        return (res.stdout || '').trim() === 'yes';
    } catch (e) {
        return false;
    }
}

async function expandHome(sshExec, p) {
    if (!p || !p.startsWith('~')) return p;
    try {
        const res = await sshExec('echo $HOME');
        const home = (res.stdout || '').trim();
        if (!home) return p;
        return home + p.slice(1);
    } catch (e) {
        return p;
    }
}

async function detectRootsByCommand(sshExec, cmd, extraRoots = []) {
    const roots = new Set(extraRoots);

    try {
        const res = await sshExec(`command -v ${shellQuote(cmd)} 2>/dev/null`);
        const bin = (res.stdout || '').trim();
        if (bin) {
            const idx = bin.lastIndexOf('/bin/');
            if (idx > 0) roots.add(bin.slice(0, idx));
        }
    } catch (e) {}

    try {
        const res = await sshExec(`bash -lic 'command -v ${cmd.replace(/'/g, "'\\''")}' 2>/dev/null`);
        const bin = (res.stdout || '').trim().split('\n').pop();
        if (bin) {
            const idx = bin.lastIndexOf('/bin/');
            if (idx > 0) roots.add(bin.slice(0, idx));
        }
    } catch (e) {}

    return Array.from(roots);
}

export {
    commandExists,
    pathReadable,
    pathIsDir,
    pathExists,
    expandHome,
    detectRootsByCommand,
};