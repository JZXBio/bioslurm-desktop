// electron/modules/scanner/scanners/dockerScanner.js
import { makeResult } from '../common/resultMerger.js';

async function scanDocker(sshExec, config = {}) {
    const errors = [];
    try {
        const configured = [...(config.defaults || []), ...(config.extra || [])]
            .filter((p) => p && p.startsWith('/'));
        // 找出系统里所有的 docker 可执行文件路径（可能有多个）
        const res = configured.length ? null : await sshExec(`which -a docker 2>/dev/null || true`);
        const paths = configured.length
            ? configured
            : (res.stdout || '').split('\n').map(s => s.trim()).filter(Boolean);
        
        // 去重
        const uniquePaths = Array.from(new Set(paths));
        
        if (uniquePaths.length === 0) {
            return makeResult({
                available: false,
                items: [],
                errors: [{ label: 'docker', message: '未找到 docker 命令' }],
            });
        }

        const items = uniquePaths.map(p => ({
            id: `root::${p}`,
            item_type: 'root',
            source_type: 'docker',
            source_root: p,
            parent_id: null,
            name: p,
            info: {
                env_path: p,
            },
            env_count: 1,
        }));

        return makeResult({
            available: true,
            items,
            errors,
        });
    } catch (e) {
        return makeResult({
            available: false,
            items: [],
            errors: [{ label: 'docker', message: e.message }],
        });
    }
}

export { scanDocker };