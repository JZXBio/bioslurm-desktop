// electron/modules/scanner/scanners/moduleScanner.js
import { makeResult, dedupeBy } from '../common/resultMerger.js';
import { commandExists } from '../common/detectChain.js';

function parseModuleAvail(stdout) {
    const lines = (stdout || '').split('\n');
    const items = [];
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) continue;
        if (line.startsWith('/') || line.startsWith('-') || line.startsWith('Where:')
            || line.startsWith('No module') || line.startsWith('Modules based on')
            || line.includes('Module:') || line.startsWith('Lmod')) continue;

        const tokens = line.split(/\s+/).filter(Boolean);
        for (const t of tokens) {
            if (/^[A-Za-z0-9_.+-]+(\/[A-Za-z0-9_.+-]+)?$/.test(t)) {
                const [name, version] = t.split('/');
                items.push({
                    source_type: 'module',
                    source_root: 'module',
                    name: name,
                    version: version || '',
                    prefix_cmd: `module load ${t}`,
                });
            }
        }
    }
    return items;
}

async function scanModule(sshExec, _config = {}) {
    const errors = [];
    const has = await commandExists(sshExec, 'module');
    if (!has) {
        return makeResult({ available: false, items: [], errors: [{ label: 'module', message: 'module 命令不存在' }] });
    }

    let availOut = '';
    try {
        const res = await sshExec('bash -lc "module avail 2>&1"');
        availOut = res.stdout || '';
    } catch (e) {
        errors.push({ label: 'module avail', message: e.message });
    }

    const items = dedupeBy(parseModuleAvail(availOut), (it) => `${it.name}/${it.version}`);
    return makeResult({ available: items.length > 0, items, errors });
}

export { scanModule };