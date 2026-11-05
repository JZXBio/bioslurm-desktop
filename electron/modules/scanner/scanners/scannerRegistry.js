// electron/modules/scanner/scannerRegistry.js
import { scanConda } from './condaScanner.js';
import { scanSif } from './sifScanner.js';
import { scanModule } from './moduleScanner.js';
import { scanPython } from './pythonScanner.js';
import { scanR } from './rScanner.js';
import { scanDocker } from './dockerScanner.js';

const SCANNERS = {
    conda: scanConda,
    sif: scanSif,
    module: scanModule,
    python: scanPython,
    r: scanR,
    docker: scanDocker,
};

async function runScanSource(sshExec, source, config) {
    const fn = SCANNERS[source];
    if (!fn) {
        return { available: false, items: [], errors: [{ label: source, message: '未知来源' }] };
    }
    return fn(sshExec, config || {});
}

async function runScanAll(sshExec, allConfig = {}) {
    const sources = Object.keys(SCANNERS);
    const results = {};
    await Promise.all(
        sources.map(async (src) => {
            try {
                results[src] = await SCANNERS[src](sshExec, allConfig[src] || {});
            } catch (e) {
                results[src] = {
                    available: false,
                    items: [],
                    errors: [{ label: src, message: e.message }],
                };
            }
        })
    );
    return results;
}

export { runScanSource, runScanAll, SCANNERS };