// electron/modules/scanner/scanners/pythonScanner.js
import { shellQuote } from '../common/shellQuote.js';
import { mergePathConfig } from '../common/pathConfig.js';
import { makeResult, safeScan } from '../common/resultMerger.js';
import { commandExists } from '../common/detectChain.js';

const DEFAULT_INTERPRETERS = ['python3', 'python'];

// 获取真实解释器路径和版本
async function getInterpInfo(sshExec, interp) {
    const exists = await commandExists(sshExec, interp);
    if (!exists) return null;

    const cmd = [
        `echo "===WHICH==="`,
        `which ${shellQuote(interp)} 2>/dev/null || echo ""`,
        `echo "===VER==="`,
        `${interp} --version 2>&1 || echo ""`,
        `echo "===END==="`
    ].join('\n');

    const res = await sshExec(cmd);
    const out = res.stdout || '';

    const section = (name) => {
        const re = new RegExp(`===${name}===\\r?\\n([\\s\\S]*?)(?=\\r?\\n===|$)`);
        const m = out.match(re);
        return m ? m[1].trim() : '';
    };

    const realPath = section('WHICH');
    const version = section('VER').replace(/^Python\s+/i, '').trim();

    return { realPath, version };
}

async function scanPython(sshExec, config = {}) {
    const errors = [];
    const interps = mergePathConfig({
        defaults: config.defaults && config.defaults.length ? config.defaults : DEFAULT_INTERPRETERS,
        extra: config.extra || [],
    });

    const items = [];
    let anyAvailable = false;

    for (const interp of interps) {
        const r = await safeScan(() => getInterpInfo(sshExec, interp), `python:${interp}`, errors);
        if (!r || !r.realPath) continue;

        // 检查是否已经存在相同的真实路径（比如 python 和 python3 指向同一个文件）
        if (items.some(it => it.env_path === r.realPath)) continue;

        anyAvailable = true;
        const rootId = `root::${r.realPath}`;

        items.push({
            id: rootId,
            item_type: 'root',
            source_type: 'python',
            source_root: r.realPath, // 真实路径
            parent_id: null,
            name: r.realPath,
            info: {
                env_name: interp, // 原本调用的名称 python3
                python_version: r.version || '未知',
                env_path: r.realPath,
                env_count: 1, // 虽然只有一个，但为了 UI 统一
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

export { scanPython };