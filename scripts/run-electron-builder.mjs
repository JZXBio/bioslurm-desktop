#!/usr/bin/env node
// Run electron-builder with optional native modules that are not needed at
// runtime temporarily hidden from @electron/rebuild. canvas (pdfjs-dist
// optional dependency) and cpu-features (ssh2 optional dependency) are
// installed by npm but require Visual Studio to rebuild from source; the app
// does not use them, and the previous release did not include them either.
// They are restored afterwards so dev/node_modules stays intact.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const nodeModules = path.join(root, 'node_modules');
const stashRoot = path.join(root, '.electron-builder-skip');
const SKIP_MODULES = ['canvas', 'cpu-features'];

function restoreStashed() {
    if (!fs.existsSync(stashRoot)) return;
    for (const name of fs.readdirSync(stashRoot)) {
        const src = path.join(stashRoot, name);
        const dst = path.join(nodeModules, name);
        if (!fs.existsSync(dst)) {
            try {
                fs.renameSync(src, dst);
                console.log(`[dist] 已恢复可选模块: ${name}`);
            } catch (e) {
                console.warn(`[dist] 恢复可选模块失败 (${name}):`, e.message);
            }
        }
    }
    try { fs.rmSync(stashRoot, { recursive: true, force: true }); } catch { /* ignore */ }
}

restoreStashed();

const moved = [];
try {
    fs.mkdirSync(stashRoot, { recursive: true });
    for (const name of SKIP_MODULES) {
        const src = path.join(nodeModules, name);
        if (!fs.existsSync(src)) continue;
        const dst = path.join(stashRoot, name);
        fs.renameSync(src, dst);
        moved.push({ name, src, dst });
        console.log(`[dist] 构建期间跳过可选原生模块重建: ${name}`);
    }

    const cli = path.join(nodeModules, 'electron-builder', 'cli.js');
    if (!fs.existsSync(cli)) {
        throw new Error('未找到 node_modules/electron-builder/cli.js，请先执行 npm install');
    }
    const result = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], {
        cwd: root,
        stdio: 'inherit',
        env: process.env,
    });
    if (result.error) throw result.error;
    process.exitCode = typeof result.status === 'number' ? result.status : 1;
} catch (error) {
    console.error('[dist] electron-builder 运行失败:', error?.message || error);
    process.exitCode = 1;
} finally {
    for (const item of moved) {
        try {
            if (fs.existsSync(item.dst) && !fs.existsSync(item.src)) {
                fs.renameSync(item.dst, item.src);
                console.log(`[dist] 已恢复可选模块: ${item.name}`);
            }
        } catch (e) {
            console.warn(`[dist] 恢复可选模块失败 (${item.name}):`, e.message);
        }
    }
    try {
        if (fs.existsSync(stashRoot) && fs.readdirSync(stashRoot).length === 0) {
            fs.rmdirSync(stashRoot);
        }
    } catch { /* ignore */ }
}
