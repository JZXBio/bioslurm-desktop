// electron/modules/run/RunLauncher.js
import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import { ensureRemoteDir, readRemoteJson, runRemote, shQuote, uploadRemoteFile, writeRemoteJson } from './RunSsh.js';

export const CONTROLLER_VERSION = '1.10.0';

function controllerSourceRoot() {
    return app.isPackaged
        ? path.join(process.resourcesPath, 'run-controller')
        : path.join(process.cwd(), 'resources', 'run-controller');
}

function listFiles(dir, base = dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) listFiles(full, base, out);
        else if (entry.isFile()) out.push(path.relative(base, full).replace(/\\/g, '/'));
    }
    return out;
}

async function remoteHome() {
    const result = await runRemote('printf %s "$HOME"');
    return String(result?.stdout || '').trim();
}

export async function resolveRemoteNode() {    const result = await runRemote(
        `bash -lc 'found=$(ls -1 "$HOME/.bioslurm/runtime"/node-*/node 2>/dev/null | head -n 1); if [ -n "$found" ]; then printf %s "$found"; else command -v node 2>/dev/null || command -v nodejs 2>/dev/null || true; fi'`
    );
    let nodeBin = String(result?.stdout || '').trim().split(/\r?\n/).pop();
    if (!nodeBin) {
        const legacy = await runRemote(
            `bash -lc 'test -x "$HOME/.bioslurm/node" && printf %s "$HOME/.bioslurm/node" || true'`
        );
        nodeBin = String(legacy?.stdout || '').trim().split(/\r?\n/).pop();
    }
    if (!nodeBin) {
        throw new Error('远端未找到 node；Agent 运行时目录中也没有可用的 node');
    }
    return nodeBin;
}

export async function deployController() {
    const source = controllerSourceRoot();
    if (!fs.existsSync(source)) throw new Error(`Controller 源目录不存在: ${source}`);
    const home = await remoteHome();
    if (!home) throw new Error('无法获取远端 HOME');
    const target = `${home}/.bioslurm/run-controller/${CONTROLLER_VERSION}`;
    await ensureRemoteDir(target);
    for (const relative of listFiles(source)) {
        const content = fs.readFileSync(path.join(source, relative), 'utf8');
        await uploadRemoteFile(`${target}/${relative}`, content);
    }
    return target;
}

export async function launchRunController({ runRoot, plan, runMeta, controllerDir, sampleCpus = 0 }) {
    const home = await remoteHome();
    const expanded = String(runRoot || '');
    const resolvedRoot = expanded === '~'
        ? home
        : expanded.startsWith('~/')
            ? `${home}/${expanded.slice(2)}`
            : expanded;
    const root = await ensureRemoteDir(resolvedRoot || `${home}/.bioslurm/run`);
    await writeRemoteJson(`${root}/plan.json`, plan);
    await writeRemoteJson(`${root}/run.json`, {
        ...runMeta,
        controllerVersion: CONTROLLER_VERSION,
        planVersion: plan.version || 1,
        sampleCpus: Number(sampleCpus) || 0,
    });
    await writeRemoteJson(`${root}/control.json`, { action: '', revision: 0 });
    const nodeBin = await resolveRemoteNode();
    const cpuArg = Number(sampleCpus) > 0 ? ` --sample-cpus ${Number(sampleCpus)}` : '';
    const command = `cd ${shQuote(root)} && setsid nohup ${shQuote(nodeBin)} ${shQuote(`${controllerDir}/controller.cjs`)} --root ${shQuote(root)}${cpuArg} > ${shQuote(`${root}/controller.boot.log`)} 2>&1 < /dev/null & echo $!`;
    try {
        const result = await runRemote(command);
        const pid = Number(String(result?.stdout || '').trim().split(/\s+/).pop()) || null;
        return { root, pid };
    } catch (error) {
        // Agent 可能会等到后台进程的 stdio 关闭才返回。只要目标 run 的状态文件
        // 已经由新 Controller 写出，就说明启动成功，不能把这次超时当成失败。
        const state = await readRemoteJson(path.posix.join(root, 'state.json'), null).catch(() => null);
        if (state?.runId === runMeta.runId) return { root, pid: null };
        throw error;
    }
}
