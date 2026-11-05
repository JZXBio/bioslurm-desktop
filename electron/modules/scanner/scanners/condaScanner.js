// electron/modules/scanner/scanners/condaScanner.js
import { shellQuote } from '../common/shellQuote.js';
import { mergePathConfig } from '../common/pathConfig.js';
import { makeResult, safeScan } from '../common/resultMerger.js';
import { pathIsDir, expandHome } from '../common/detectChain.js';

const DEFAULT_CONDA_ROOTS = ['~/miniconda3', '~/anaconda3', '/opt/conda'];

// ============================================================
// 扫描单个 conda root
//   返回 { root, info, envs, error }
//   info: { conda_version, conda_bin, python_version, env_count }
//   envs: [{ name, prefix, is_base }]
// ============================================================
async function scanOneRoot(sshExec, root) {
    const realRoot = await expandHome(sshExec, root);
    const isDir = await pathIsDir(sshExec, realRoot);
    if (!isDir) {
        return { root: realRoot, info: null, envs: [], error: '目录不存在' };
    }

    const condaBin = `${realRoot}/bin/conda`;

    // ---------- 1. env list --json ----------
    const envRes = await sshExec(`${shellQuote(condaBin)} env list --json`);
    const envExit = typeof envRes.code === 'number' ? envRes.code : 0;
    if (envExit !== 0) {
        return {
            root: realRoot,
            info: null,
            envs: [],
            error: (envRes.stderr || '').trim() || `conda env list 退出码 ${envExit}`,
        };
    }

    let envData;
    try {
        envData = JSON.parse(envRes.stdout || '{}');
    } catch (e) {
        return { root: realRoot, info: null, envs: [], error: 'env list JSON 解析失败' };
    }

    // 🔥 关键修复：判断是否是 base，并将 name 设为 'base'
    const envs = (envData.envs || []).map((prefix) => {
        const isBase = prefix === realRoot;
        return {
            name: isBase ? 'base' : (prefix.split('/').pop() || prefix),
            prefix,
            is_base: isBase,
        };
    });

    // ---------- 2. 基本信息（合并成一条命令，少开 channel） ----------
    const infoCmd = [
        `echo "===CONDA_VER==="`,
        `${shellQuote(condaBin)} --version 2>/dev/null || echo ""`,
        `echo "===PY_VER==="`,
        `${shellQuote(realRoot + '/bin/python')} --version 2>&1 || echo ""`,
        `echo "===END==="`,
    ].join('\n');

    let condaVersion = '';
    let pythonVersion = '';

    try {
        const infoRes = await sshExec(infoCmd);
        const out = infoRes.stdout || '';

        const section = (name) => {
            const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
            const m = out.match(re);
            return m ? m[1].trim() : '';
        };

        const cv = section('CONDA_VER');
        condaVersion = cv.replace(/^conda\s+/i, '').trim();

        const pv = section('PY_VER');
        pythonVersion = pv.replace(/^Python\s+/i, '').trim();
    } catch (e) {
        // 基本信息拿不到不影响 env 展示
    }

    return {
        root: realRoot,
        info: {
            conda_version: condaVersion || '未知',
            conda_bin: condaBin,
            python_version: pythonVersion || '未知',
            env_count: envs.length,
        },
        envs,
    };
}

// ============================================================
// 扫描全部 root
// ============================================================
async function scanConda(sshExec, config = {}) {
    const errors = [];
    const roots = mergePathConfig({
        defaults:
            config.defaults && config.defaults.length
                ? config.defaults
                : DEFAULT_CONDA_ROOTS,
        extra: config.extra || [],
    });

    const items = [];
    let anyAvailable = false;

    for (const root of roots) {
        const r = await safeScan(() => scanOneRoot(sshExec, root), `conda:${root}`, errors);
        if (!r) continue;

        if (r.error && !r.info) {
            errors.push({ label: `conda:${r.root}`, message: r.error });
            continue;
        }

        if (r.envs.length > 0) anyAvailable = true;

        const rootId = `root::${r.root}`;

        // ---------- root 基本信息 item ----------
        items.push({
            id: rootId,
            item_type: 'root',
            source_type: 'conda',
            source_root: r.root,
            parent_id: null,
            name: r.root,
            info: r.info,
            env_count: r.envs.length,
        });

        // ---------- 子环境 item ----------
        for (const env of r.envs) {
            items.push({
                id: `env::${env.prefix}`,
                item_type: 'env',
                source_type: 'conda',
                source_root: r.root,
                parent_id: rootId,
                name: env.name,
                env_name: env.name,
                env_path: env.prefix,
                is_base: env.is_base,
                // 🔥 这里的 env.name 在 base 时已经是 'base' 了
                prefix_cmd: `source "${r.root}/etc/profile.d/conda.sh" && conda activate "${env.name}"`,
            });
        }
    }

    return makeResult({
        available: anyAvailable || items.length > 0,
        items,
        errors,
    });
}

export { scanConda };