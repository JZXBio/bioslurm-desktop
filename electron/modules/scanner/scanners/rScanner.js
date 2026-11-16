// electron/modules/scanner/scanners/rScanner.js
import { shellQuote } from '../common/shellQuote.js';
import { mergePathConfig } from '../common/pathConfig.js';
import { makeResult, safeScan } from '../common/resultMerger.js';

const DEFAULT_RSCRIPTS = ['Rscript'];

async function scanOneRscript(sshExec, rscript) {
    // 用 bash -lc 去探测，这样能加载用户环境变量（找到 conda 里的 Rscript）
    const checkCmd = `bash -lc "command -v ${shellQuote(rscript)}" 2>/dev/null`;
    const chkRes = await sshExec(checkCmd);
    const realPath = (chkRes.stdout || '').trim();

    if (!realPath) {
        return { rscript, realPath: '', version: '', error: 'Rscript 不存在' };
    }

    // 获取版本
    const cmd = `${shellQuote(realPath)} --version 2>&1 | head -n 1 || echo ""`;
    const infoRes = await sshExec(cmd);
    const versionText = (infoRes.stdout || '').trim();
    // "R scripting front-end version 4.2.2" / "R version 4.3.1" -> "4.2.2"
    const version = versionText.replace(/^(?:R scripting front-end|R) version\s+/i, '').trim() || '未知';

    return { rscript, realPath, version };
}

async function scanR(sshExec, config = {}) {
    const errors = [];
    const rscripts = mergePathConfig({
        defaults: config.defaults && config.defaults.length ? config.defaults : DEFAULT_RSCRIPTS,
        extra: config.extra || [],
    });

    const items = [];
    let anyAvailable = false;

    for (const rs of rscripts) {
        const r = await safeScan(() => scanOneRscript(sshExec, rs), `r:${rs}`, errors);
        if (!r || !r.realPath) continue;

        // 去重
        if (items.some(it => it.source_root === r.realPath)) continue;

        anyAvailable = true;
        items.push({
            id: `root::${r.realPath}`,
            item_type: 'root',
            source_type: 'r',
            source_root: r.realPath,
            parent_id: null,
            name: r.realPath,
            info: {
                env_name: r.rscript,
                r_version: r.version,
                env_path: r.realPath,
            },
            env_count: 1,
        });
    }

    return makeResult({
        available: anyAvailable,
        items,
        errors,
    });
}

export { scanR };