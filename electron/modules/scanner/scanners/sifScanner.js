// electron/modules/scanner/scanners/sifScanner.js
import { shellQuote } from '../common/shellQuote.js';
import { mergePathConfig } from '../common/pathConfig.js';
import { makeResult, safeScan } from '../common/resultMerger.js';
import { pathIsDir, expandHome } from '../common/detectChain.js';

const DEFAULT_SIF_DIRS = ['/opt/images', '~/images', '~/containers', '/shared/images'];

function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

async function findSifsInDir(sshExec, dir) {
    const realDir = await expandHome(sshExec, dir);
    const isDir = await pathIsDir(sshExec, realDir);
    if (!isDir) {
        // 用户也可以直接添加单个 .sif 文件
        if (!/\.sif$/i.test(realDir)) {
            return { dir: realDir, lines: [], error: '目录不存在' };
        }
        const fileRes = await sshExec(`ls -l ${shellQuote(realDir)} 2>/dev/null`);
        return {
            dir: realDir,
            lines: (fileRes.stdout || '').split('\n').map((s) => s.trim()).filter(Boolean),
        };
    }

    // 用 ls -l 可以一次性拿到大小和时间
    const res = await sshExec(`find ${shellQuote(realDir)} -maxdepth 3 -type f -name "*.sif" -exec ls -l {} \\; 2>/dev/null`);
    const lines = (res.stdout || '').split('\n').map((s) => s.trim()).filter(Boolean);
    
    return { dir: realDir, lines };
}

async function scanSif(sshExec, config = {}) {
    const errors = [];
    const dirs = mergePathConfig({
        defaults: config.defaults && config.defaults.length ? config.defaults : DEFAULT_SIF_DIRS,
        extra: config.extra || [],
    });

    const allLines = [];
    for (const dir of dirs) {
        const r = await safeScan(() => findSifsInDir(sshExec, dir), `sif:${dir}`, errors);
        if (!r) continue;
        if (r.error) errors.push({ label: `sif:${r.dir}`, message: r.error });
        for (const f of r.lines) allLines.push(f);
    }

    const uniqLines = Array.from(new Set(allLines));
    const items = [];

    for (const line of uniqLines) {
        // 解析 ls -l 的结果：-rw-r--r-- 1 user group 1073741824 Dec 14 10:00 /path/to/file.sif
        const parts = line.split(/\s+/);
        if (parts.length >= 9) {
            const sizeBytes = parseInt(parts[4], 10) || 0;
            const month = parts[5];
            const day = parts[6];
            const timeOrYear = parts[7];
            const fullPath = parts.slice(8).join(' ');
            
            // 简易时间组合（因为 ls 给出的没有年份或只有时间）
            let dateStr = `${month} ${day}`;
            if (timeOrYear.includes(':')) {
                // 如果是时间，说明是今年的文件
                dateStr += ` ${timeOrYear}`;
            } else {
                dateStr += ` ${timeOrYear}`;
            }

            items.push({
                id: `root::${fullPath}`,
                item_type: 'root',
                source_type: 'sif',
                source_root: fullPath,
                parent_id: null,
                name: fullPath.split('/').pop() || fullPath,
                info: {
                    env_path: fullPath,
                    size: formatBytes(sizeBytes),
                    time: dateStr,
                },
                env_count: 1,
            });
        }
    }

    return makeResult({
        available: items.length > 0,
        items,
        errors,
    });
}

export { scanSif };